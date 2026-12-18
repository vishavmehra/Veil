// technical-doc §5.9: the bound is the smallest ladder value that covers the milestone's finish time.

/**
 * `ladder` is strictly increasing working days. Returns the smallest value >= `finishDays`, or 'beyond' when
 * the finish exceeds the top rung. 'beyond' has no numeric value (config.ts DOC-GAP): the circuit's `boundDays`
 * must be a number, so no proof is made for it. The caller tells the user the plan is beyond the ladder.
 */
export function pickBound(finishDays: number, ladder: readonly number[]): number | 'beyond' {
  for (const rung of ladder) {
    if (finishDays <= rung) return rung;
  }
  return 'beyond';
}
