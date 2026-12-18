// `schedule.exportDate`: a verified date this site holds, as the file the open verifier checks (`@veil/core` `DateFile`). Built
// only from what `handleProof` stored, never from the supplier again: the proof as it was verified here, the key its head is
// signed with, the consistency path the supplier gave, and the sub-supplier's proof when the date included one. Forwarding to
// this site's own customer is unchanged (`forwardable` still drops the consistency path and any sub-supplier of its own).
import { parseDateFile, type DateFile, type DateProof, type ResolverRequest, type ResolverResponse } from '@veil/core';
import type { Deps } from '../deps';
import { anchorOf } from '../state/anchor';
import { K, isId, isOrg } from '../state/keys';
import type { StoredProof, WireBoundProof } from './proof';

/** The wire proof as a file proof, with the consistency path when there is one. `parseDateFile` below keeps only file fields, so a sub-supplier nested in the wire proof is dropped there. */
function dateProofOf(p: WireBoundProof, consistency?: StoredProof['consistency']): DateProof {
  const path = consistency ?? p.consistency;
  return path === undefined ? p : { ...p, consistency: path };
}

export async function scheduleExportDate(
  deps: Deps,
  req: ResolverRequest<'schedule.exportDate'>,
): Promise<ResolverResponse<'schedule.exportDate'>> {
  if (!isOrg(req.partner) || !isId(req.proofId)) throw new Error('export: bad partner or date');
  const stored = await deps.store.get<StoredProof>(K.proof(req.proofId));
  if (stored === undefined || stored.partner !== req.partner) throw new Error('export: this site holds no such date from this partner');
  if (stored.forward === undefined) throw new Error('export: this date was kept before a file could be made from it');
  const { proof, signKey } = stored.forward;
  const stamped = await anchorOf(deps, proof.head); // a public timestamp of the head, when this site has one (`anchorBeat`)
  const file: DateFile = {
    v: 1,
    signKey,
    proof: dateProofOf(proof, stored.consistency),
    ...(stored.upstream === undefined ? {} : { upstream: { proof: dateProofOf(stored.upstream.proof), signKey: stored.upstream.signKey } }),
    ...(stamped === undefined ? {} : { anchor: stamped.record, anchorReceipt: stamped.receipt }),
  };
  // What is handed out must be what the verifier reads: the same parser, on the text a download would hold.
  const read = parseDateFile(JSON.parse(JSON.stringify(file)));
  if (read === undefined) throw new Error('export: the stored date is not in a form the verifier reads');
  return { file: read, ...(stored.earlier === undefined ? {} : { earlier: stored.earlier }) };
}
