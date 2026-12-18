// technical-doc §3.5: Witness log.
import type { OrgId } from './partner';

/** technical-doc §3.5 */
export interface Leaf {
  seq: number; // 0-based position; equals the leaf index
  type:
    | 'issue.created'
    | 'issue.transitioned'
    | 'issue.estimate'
    | 'issue.link'
    | 'approval.added'
    | 'snapshot.schedule'
    | 'key.rotated'
    | 'transcript.closed';
  subject: string; // issue id, snapshot id, etc.
  actorHash: string; // Poseidon hash of account id and a site salt
  sourceAt: number; // epoch ms from the source event (not trusted for windows)
  sourceId: string; // changelog id or event id, for reconciliation
  digest: string; // field element: hash of the changed fields
  salt: string; // 128-bit random, hex
}

/** technical-doc §3.5 */
export interface Head {
  org: OrgId;
  size: number;
  root: string; // field element, decimal string
  at: string; // ISO timestamp
  sig: string; // Ed25519 over (org, size, root, at)
}

/** technical-doc §3.5 */
export interface InclusionProof {
  seq: number;
  size: number;
  path: string[];
}

/** technical-doc §3.5 */
export interface ConsistencyProof {
  from: number;
  to: number;
  path: string[];
}
