// Types for scripts/circuits.mjs, so the tests can import it under strict TypeScript.
export type CircuitName = 'parallel' | 'staffed';

export interface CircuitFiles {
  main: string;
  out: string;
  vkey: string;
  id: string;
  marker: string;
  pin: string;
  rehearsalMain: string;
}

export const CIRCUITS: Readonly<Record<CircuitName, Readonly<CircuitFiles>>>;
export function circuitFiles(name: string): Readonly<CircuitFiles>;
export function shippedCircuit(root: string): CircuitName;
