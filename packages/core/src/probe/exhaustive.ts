/** Exhaustiveness check for `switch` over a union (CLAUDE.md §4.1). Reaching it means a union gained a member. */
export function exhaustive(unreachable: never): never {
  throw new Error(`unreachable: union member not handled (${String(unreachable)})`);
}
