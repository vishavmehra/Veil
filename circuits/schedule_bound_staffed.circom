pragma circom 2.1.6;

// Staffing-aware schedule-bound circuit. Roadmap P1 item 3; design-doc §12 (staffing); D-15, D-16; threat-model S-T8.
// Draft and its review: docs/plans/agent-notes/p1-staffing-bound.md §5 (option B).
//
// Proves: the plan committed in `commitment` (tasks, estimates, blockers AND the person on each task) has a schedule in
// which every task starts after its blockers end, no person named in the plan works on two tasks at once, and task
// `milestoneIdx` (the milestone named by `milestoneRef`) ends within `boundDays` working days.
// It does NOT prove that the named people are right or real, or that every task names one: assignee 0 means "nobody",
// and a task with nobody waits only for its blockers, exactly as in schedule_bound.circom.
//
// A new circuit next to schedule_bound.circom, which is not edited (constraints P-12): its own vkey and circuitId
// (technical-doc §3.9, CLAUDE.md §4.5). The template is ScheduleBound with three changes, each marked CHANGED or NEW:
//   group 1 commits the assignee, packed with the duration (so the hash input count and order are unchanged; with every
//           assignee 0 the commitment is the same number as schedule_bound.circom's);
//   group 2 range-checks the assignee (< 2^7: MAX_TASKS = 64 tasks cannot name more than 64 people);
//   group 6 is new: one person, one task at a time.
// Groups 3 to 5 are copied unchanged. OneHot, Pick and PoseidonChain come from schedule_bound.circom.
// The fences use the P-12 marker text so the pre-commit guard protects them too; docs/constraints.md (owner-only) does
// not list this file yet.
//
// Public signal order is unchanged: [commitment, milestoneRef, milestoneIdx, boundDays].
// Production main (64 tasks / 128 edges): circuits/schedule_bound_staffed_main.circom.
include "schedule_bound.circom";

template ScheduleBoundStaffed(MAX_TASKS, MAX_EDGES) {
    // Public inputs. Order is part of the verification key; do not reorder.
    signal input commitment;
    signal input milestoneRef;
    signal input milestoneIdx;
    signal input boundDays;

    // Private inputs. `assignee` and `perm` are new.
    signal input duration[MAX_TASKS];
    signal input active[MAX_TASKS];
    signal input assignee[MAX_TASKS];
    signal input edgeFrom[MAX_EDGES];
    signal input edgeTo[MAX_EDGES];
    signal input edgeActive[MAX_EDGES];
    signal input finish[MAX_TASKS];
    signal input perm[MAX_TASKS];
    signal input salt;

    // >>> PROTECTED P-12 group 1: commitment preimage (CHANGED: assignee is committed)
    // commitment == Poseidon chain over (salt, milestoneRef, milestoneIdx, all task fields, all edge fields).
    // Values order: milestoneRef, milestoneIdx, then (duration[0] + 2^16 * assignee[0]), active[0], ...,
    // (duration[N-1] + 2^16 * assignee[N-1]), active[N-1], then from[0], to[0], active[0], ..., from[M-1], to[M-1],
    // active[M-1]. `finish` and `perm` are derived, not committed.
    component chain = PoseidonChain(2 + 2 * MAX_TASKS + 3 * MAX_EDGES);
    chain.salt <== salt;
    chain.values[0] <== milestoneRef;
    chain.values[1] <== milestoneIdx;
    for (var i = 0; i < MAX_TASKS; i++) {
        chain.values[2 + 2 * i] <== duration[i] + 65536 * assignee[i];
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
    // Per task: active boolean; duration, finish < 2^16; assignee < 2^7; finish >= duration * active.
    // (CHANGED: assignee < 2^7, so duration + 2^16 * assignee < 2^23 and the packing in group 1 is one-to-one.)
    component durationBits[MAX_TASKS];
    component finishBits[MAX_TASKS];
    component assigneeBits[MAX_TASKS];
    component finishCoversDuration[MAX_TASKS];
    signal activeDuration[MAX_TASKS];
    for (var i = 0; i < MAX_TASKS; i++) {
        active[i] * (active[i] - 1) === 0;
        durationBits[i] = Num2Bits(16);
        durationBits[i].in <== duration[i];
        finishBits[i] = Num2Bits(16);
        finishBits[i].in <== finish[i];
        assigneeBits[i] = Num2Bits(7);
        assigneeBits[i].in <== assignee[i];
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

    // >>> PROTECTED P-12 group 6: one person, one task at a time (NEW)
    // perm[k] is the task in position k. Each row is one-hot (so perm[k] < MAX_TASKS) and each task is used by exactly
    // one row, so `perm` is a permutation. The listed copies of assignee, finish and duration are read through the rows.
    component posHot[MAX_TASKS];
    component sAssignee[MAX_TASKS];
    component sFinish[MAX_TASKS];
    component sDuration[MAX_TASKS];
    for (var k = 0; k < MAX_TASKS; k++) {
        posHot[k] = OneHot(MAX_TASKS);
        posHot[k].idx <== perm[k];
        sAssignee[k] = Pick(MAX_TASKS);
        sAssignee[k].bits <== posHot[k].bits;
        sAssignee[k].arr <== assignee;
        sFinish[k] = Pick(MAX_TASKS);
        sFinish[k].bits <== posHot[k].bits;
        sFinish[k].arr <== finish;
        sDuration[k] = Pick(MAX_TASKS);
        sDuration[k].bits <== posHot[k].bits;
        sDuration[k].arr <== duration;
    }
    for (var i = 0; i < MAX_TASKS; i++) {
        var used = 0;
        for (var k = 0; k < MAX_TASKS; k++) {
            used += posHot[k].bits[i];
        }
        used === 1;
    }
    // Neighbours in the list: people never go down (so each person's tasks are one block), and inside a block of one
    // non-zero person each task starts no earlier than the previous one ends (finish - duration >= previous finish):
    // the edge inequality of group 3, with BIG making every other pair pass. Durations are never negative, so by
    // transitivity no two tasks of one person overlap. Assignee 0 means nobody, so unassigned tasks share no one.
    // Assignees < 2^7 (group 2), so the 7-bit comparator is sound; the 18-bit one is sound as in group 3.
    component grouped[MAX_TASKS - 1];
    component samePerson[MAX_TASKS - 1];
    component nobody[MAX_TASKS - 1];
    signal same[MAX_TASKS - 1];
    component apart[MAX_TASKS - 1];
    for (var k = 0; k < MAX_TASKS - 1; k++) {
        grouped[k] = LessEqThan(7);
        grouped[k].in[0] <== sAssignee[k].out;
        grouped[k].in[1] <== sAssignee[k + 1].out;
        grouped[k].out === 1;

        samePerson[k] = IsEqual();
        samePerson[k].in[0] <== sAssignee[k].out;
        samePerson[k].in[1] <== sAssignee[k + 1].out;
        nobody[k] = IsZero();
        nobody[k].in <== sAssignee[k].out;
        same[k] <== samePerson[k].out * (1 - nobody[k].out);

        apart[k] = GreaterEqThan(18);
        apart[k].in[0] <== sFinish[k + 1].out + (1 - same[k]) * BIG;
        apart[k].in[1] <== sFinish[k].out + sDuration[k + 1].out;
        apart[k].out === 1;
    }
    // <<< PROTECTED P-12 group 6
}
