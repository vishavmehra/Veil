pragma circom 2.1.6;

// Production instance of the staffing-aware circuit (P1 item 3): 64 tasks, 128 edges, as schedule_bound_main.circom.
// The template is in schedule_bound_staffed.circom. Public signal order: [commitment, milestoneRef, milestoneIdx, boundDays].
include "schedule_bound_staffed.circom";

component main {public [commitment, milestoneRef, milestoneIdx, boundDays]} = ScheduleBoundStaffed(64, 128);
