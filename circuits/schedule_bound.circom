pragma circom 2.1.6;

// Schedule-bound circuit. docs/technical-doc.md §5.10, decision D-31.
// Proves: the plan committed in `commitment` reaches task `milestoneIdx` (the milestone named by
// `milestoneRef`) within `boundDays` working days.
//
// This file is the template only (no main component) so tests can instantiate small sizes.
// The production main (64 tasks / 128 edges) is circuits/schedule_bound_main.circom.
//
// The five constraint groups are protected (docs/constraints.md P-12, §11). Do not edit between the
// markers without owner approval. Public signal order is the declaration order below:
//   [commitment, milestoneRef, milestoneIdx, boundDays]
// Any change here is a new circuit: new vkey.json, new circuitId (technical-doc §3.9).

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
    // Public inputs. Order is part of the verification key; do not reorder.
    signal input commitment;
    signal input milestoneRef;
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

    // >>> PROTECTED P-12 group 1: commitment preimage
    // commitment == Poseidon chain over (salt, milestoneRef, milestoneIdx, all task fields, all edge fields).
    // Values order: milestoneRef, milestoneIdx, then duration[0], active[0], ..., duration[N-1], active[N-1],
    // then from[0], to[0], active[0], ..., from[M-1], to[M-1], active[M-1]. `finish` is derived, not committed.
    component chain = PoseidonChain(2 + 2 * MAX_TASKS + 3 * MAX_EDGES);
    chain.salt <== salt;
    chain.values[0] <== milestoneRef;
    chain.values[1] <== milestoneIdx;
    for (var i = 0; i < MAX_TASKS; i++) {
        chain.values[2 + 2 * i] <== duration[i];
        chain.values[2 + 2 * i + 1] <== active[i];
    }
    for (var e = 0; e < MAX_EDGES; e++) {
        chain.values[2 + 2 * MAX_TASKS + 3 * e] <== edgeFrom[e];
        chain.values[2 + 2 * MAX_TASKS + 3 * e + 1] <== edgeTo[e];
        chain.values[2 + 2 * MAX_TASKS + 3 * e + 2] <== edgeActive[e];
    }
    chain.out === commitment;
    // <<< PROTECTED P-12 group 1

    // >>> PROTECTED P-12 group 2: task ranges
    // Per task: active boolean; duration, finish < 2^16; finish >= duration * active.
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
    // <<< PROTECTED P-12 group 2

    // >>> PROTECTED P-12 group 3: edge precedence
    // Per edge: active boolean; from, to < MAX_TASKS (enforced by OneHot);
    // fv + (1 - active) * BIG >= fu + dv.
    // fu, fv, dv < 2^16 (range-checked in group 2), so fu + dv <= 2^17 - 2.
    // BIG = 2^17 makes an inactive edge always pass. Left side <= 2^16 - 1 + 2^17 < 2^18,
    // so an 18-bit comparator sees both sides in range and cannot wrap.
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
    // <<< PROTECTED P-12 group 3

    // >>> PROTECTED P-12 group 4: milestone within bound
    // select(finish, milestoneIdx) <= boundDays. boundDays is range-checked so the
    // 16-bit comparator is sound for any public value.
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
    // <<< PROTECTED P-12 group 4

    // >>> PROTECTED P-12 group 5: milestone active
    // select(active, milestoneIdx) == 1 (uses milestoneHot from group 4).
    component milestoneActive = Pick(MAX_TASKS);
    milestoneActive.bits <== milestoneHot.bits;
    milestoneActive.arr <== active;
    milestoneActive.out === 1;
    // <<< PROTECTED P-12 group 5
}
