pragma circom 2.1.6;

// Small instance for the soundness tests (8 tasks, 16 edges). Same template and public signals as production.
include "../../circuits/schedule_bound.circom";

component main {public [commitment, milestoneRef, milestoneIdx, boundDays]} = ScheduleBound(8, 16);
