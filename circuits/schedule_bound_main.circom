pragma circom 2.1.6;

// Production instance (D-43): 64 tasks, 128 edges. The template is in schedule_bound.circom.
// Public signal order: [commitment, milestoneRef, milestoneIdx, boundDays].
include "schedule_bound.circom";

component main {public [commitment, milestoneRef, milestoneIdx, boundDays]} = ScheduleBound(64, 128);
