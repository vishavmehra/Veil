// Label order and join (technical-doc §5.2): public < secret < sealed; join is the maximum.
import { assertNever } from '../errors';
import type { Label } from '../types/labels';

export function rank(label: Label): number {
  switch (label) {
    case 'public':
      return 0;
    case 'secret':
      return 1;
    case 'sealed':
      return 2;
    default:
      return assertNever(label);
  }
}

/** The least label at least as high as every argument. `join()` is public. */
export function join(...labels: Label[]): Label {
  return labels.reduce<Label>((a, b) => (rank(b) > rank(a) ? b : a), 'public');
}
