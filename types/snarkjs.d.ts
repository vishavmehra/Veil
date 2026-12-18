// snarkjs ships no types. One ambient declaration for the whole program: the backend verifies proofs
// (`src/resolvers/proof.ts`); the circuit tests also set up keys and prove.
declare module 'snarkjs' {
  export interface Groth16Proof {
    pi_a: string[];
    pi_b: string[][];
    pi_c: string[];
    protocol: string;
    curve: string;
  }
  export const zKey: {
    newZKey(r1cs: string, ptau: string, zkey: string): Promise<void>;
    contribute(oldZkey: string, newZkey: string, name: string, entropy: string): Promise<void>;
    exportVerificationKey(zkey: string): Promise<object>;
  };
  export const groth16: {
    fullProve(
      input: object,
      wasm: string,
      zkey: string,
    ): Promise<{ proof: Groth16Proof; publicSignals: string[] }>;
    verify(vkey: unknown, publicSignals: string[], proof: unknown): Promise<boolean>;
  };
  /** snarkjs's own curve lookup (`src/curves.js`); the backend builds bn128 on one thread with it (B-08). */
  export const curves: {
    getCurveFromName(name: string, options?: { singleThread?: boolean }): Promise<unknown>;
  };
}
