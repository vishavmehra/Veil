pragma circom 2.1.6;

// Small instance of the staffed circuit for the soundness tests (8 tasks, 16 edges). Same template and public signals as
// the production main, circuits/schedule_bound_staffed_main.circom.
include "../../circuits/schedule_bound_staffed.circom";

component main {public [commitment, milestoneRef, milestoneIdx, boundDays]} = ScheduleBoundStaffed(8, 16);
