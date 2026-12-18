// Stored values carry a format version `v` (CLAUDE.md §4.5). Readers hand the typed value on without it.
export function unversioned<T extends { v: 1 }>(stored: T): Omit<T, 'v'> {
  const copy: Partial<T> = { ...stored };
  delete copy.v;
  return copy as Omit<T, 'v'>;
}
