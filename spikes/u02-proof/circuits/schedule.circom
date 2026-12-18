pragma circom 2.1.6;

// Schedule-bound circuit, technical-doc.md §5.10. Spike version for U-02.
// Proves: the committed plan reaches task `milestoneIdx` within `boundDays`.
// All five constraint groups are implemented so the constraint count is representative.

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/bitify.circom";

// One-hot encoding of `idx` over N slots: every bit boolean, exactly one bit set,
// and sum(i * bit[i]) == idx. This also enforces idx < N. Cost: N constraints.
template OneHot(N) {
    signal input idx;
    signal output bits[N];
    var count = 0;
    var weighted = 0;
    for (var i = 0; i < N; i++) {
        bits[i] <-- (idx == i) ? 1 : 0;
        bits[i] * (bits[i] - 1) === 0;
        count += bits[i];
        weighted += i * bits[i];
    }
    count === 1;
    weighted === idx;
}

// out = arr[idx] given the one-hot bits of idx. Cost: N constraints.
template Pick(N) {
    signal input bits[N];
    signal input arr[N];
    signal output out;
    signal prod[N];
    var sum = 0;
    for (var i = 0; i < N; i++) {
        prod[i] <== bits[i] * arr[i];
        sum += prod[i];
    }
    out <== sum;
}

// h0 = Poseidon(salt, v[0..14]); h(k+1) = Poseidon(h(k), v[15k..15k+14]).
// The last block is zero-padded. L is fixed per circuit, so padding is unambiguous.
template PoseidonChain(L) {
    signal input salt;
    signal input values[L];
    signal output out;
    var B = (L + 14) \ 15;
    component h[B];
    for (var k = 0; k < B; k++) {
        h[k] = Poseidon(16);
        if (k == 0) {
            h[k].inputs[0] <== salt;
        } else {
            h[k].inputs[0] <== h[k - 1].out;
        }
        for (var j = 0; j < 15; j++) {
            if (15 * k + j < L) {
                h[k].inputs[j + 1] <== values[15 * k + j];
            } else {
                h[k].inputs[j + 1] <== 0;
            }
        }
    }
    out <== h[B - 1].out;
}

template ScheduleBound(MAX_TASKS, MAX_EDGES) {
    // Public inputs
    signal input commitment;
    signal input milestoneIdx;
    signal input boundDays;

    // Private inputs
    signal input duration[MAX_TASKS];
    signal input active[MAX_TASKS];
    signal input edgeFrom[MAX_EDGES];
    signal input edgeTo[MAX_EDGES];
    signal input edgeActive[MAX_EDGES];
    signal input finish[MAX_TASKS];
    signal input salt;

    // 1. commitment == Poseidon chain over (salt, task fields, edge fields).
    //    Order: duration[0], active[0], ..., then from[0], to[0], active[0], ...
    component chain = PoseidonChain(2 * MAX_TASKS + 3 * MAX_EDGES);
    chain.salt <== salt;
    for (var i = 0; i < MAX_TASKS; i++) {
        chain.values[2 * i] <== duration[i];
        chain.values[2 * i + 1] <== active[i];
    }
    for (var e = 0; e < MAX_EDGES; e++) {
        chain.values[2 * MAX_TASKS + 3 * e] <== edgeFrom[e];
        chain.values[2 * MAX_TASKS + 3 * e + 1] <== edgeTo[e];
        chain.values[2 * MAX_TASKS + 3 * e + 2] <== edgeActive[e];
    }
    chain.out === commitment;

    // 2. Per task: active boolean; duration, finish < 2^16; finish >= duration * active.
    component durationBits[MAX_TASKS];
    component finishBits[MAX_TASKS];
    component finishCoversDuration[MAX_TASKS];
    signal activeDuration[MAX_TASKS];
    for (var i = 0; i < MAX_TASKS; i++) {
        active[i] * (active[i] - 1) === 0;
        durationBits[i] = Num2Bits(16);
        durationBits[i].in <== duration[i];
        finishBits[i] = Num2Bits(16);
        finishBits[i].in <== finish[i];
        activeDuration[i] <== duration[i] * active[i];
        finishCoversDuration[i] = GreaterEqThan(16);
        finishCoversDuration[i].in[0] <== finish[i];
        finishCoversDuration[i].in[1] <== activeDuration[i];
        finishCoversDuration[i].out === 1;
    }

    // 3. Per edge: active boolean; from, to < MAX_TASKS (enforced by OneHot);
    //    fv + (1 - active) * BIG >= fu + dv.
    //    fu, fv, dv < 2^16 (range-checked in group 2), so fu + dv <= 2^17 - 2.
    //    BIG = 2^17 makes an inactive edge always pass. Left side <= 2^16 - 1 + 2^17 < 2^18,
    //    so an 18-bit comparator sees both sides in range and cannot wrap.
    var BIG = 1 << 17;
    component fromHot[MAX_EDGES];
    component toHot[MAX_EDGES];
    component fu[MAX_EDGES];
    component fv[MAX_EDGES];
    component dv[MAX_EDGES];
    component precedes[MAX_EDGES];
    for (var e = 0; e < MAX_EDGES; e++) {
        edgeActive[e] * (edgeActive[e] - 1) === 0;
        fromHot[e] = OneHot(MAX_TASKS);
        fromHot[e].idx <== edgeFrom[e];
        toHot[e] = OneHot(MAX_TASKS);
        toHot[e].idx <== edgeTo[e];

        fu[e] = Pick(MAX_TASKS);
        fu[e].bits <== fromHot[e].bits;
        fu[e].arr <== finish;
        fv[e] = Pick(MAX_TASKS);
        fv[e].bits <== toHot[e].bits;
        fv[e].arr <== finish;
        dv[e] = Pick(MAX_TASKS);
        dv[e].bits <== toHot[e].bits;
        dv[e].arr <== duration;

        precedes[e] = GreaterEqThan(18);
        precedes[e].in[0] <== fv[e].out + (1 - edgeActive[e]) * BIG;
        precedes[e].in[1] <== fu[e].out + dv[e].out;
        precedes[e].out === 1;
    }

    // 4. select(finish, milestoneIdx) <= boundDays. boundDays is range-checked so the
    //    16-bit comparator is sound for any public value.
    component milestoneHot = OneHot(MAX_TASKS);
    milestoneHot.idx <== milestoneIdx;
    component milestoneFinish = Pick(MAX_TASKS);
    milestoneFinish.bits <== milestoneHot.bits;
    milestoneFinish.arr <== finish;
    component boundBits = Num2Bits(16);
    boundBits.in <== boundDays;
    component withinBound = LessEqThan(16);
    withinBound.in[0] <== milestoneFinish.out;
    withinBound.in[1] <== boundDays;
    withinBound.out === 1;

    // 5. select(active, milestoneIdx) == 1.
    component milestoneActive = Pick(MAX_TASKS);
    milestoneActive.bits <== milestoneHot.bits;
    milestoneActive.arr <== active;
    milestoneActive.out === 1;
}
