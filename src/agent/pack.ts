// The bundled probe packs (packs/*.json is data, not code: CLAUDE.md §4.2). One pack for the request-log demo and one for each
// support desk. `loadPack(schemaId)` is the one place the agent asks for a pack: the pack of the schema of the ticket's file.
import { PACK_SCHEMA_IDS, validatePack, type Pack } from '@veil/core';
// VERIFY IN FORGE: the Forge bundler includes a JSON file imported from the function (the circuit key relies on the same).
import demoPack from '../../packs/demo.pack.json';
import freshdeskPack from '../../packs/freshdesk.pack.json';
import servicenowPack from '../../packs/servicenow.pack.json';
import zendeskPack from '../../packs/zendesk.pack.json';

/** The pack the agent used before desks existed, and still uses when a call does not say which kind of file it is for. */
export const DEFAULT_PACK_SCHEMA = 'har/1';

const RAW: Readonly<Record<string, unknown>> = {
  [DEFAULT_PACK_SCHEMA]: demoPack,
  'zendesk-tickets/1': zendeskPack,
  'freshdesk-tickets/1': freshdeskPack,
  'servicenow-incidents/1': servicenowPack,
};

const cache = new Map<string, Pack>();

/** True when a pack exists for the schema (a schema id is the pack's `schema` without its `sch.` prefix). */
export const hasPack = (schemaId: string): boolean => Object.hasOwn(RAW, schemaId);

/** The validated pack for a schema (default: the demo pack). Throws a fixed message when there is none: the agent never guesses a pack. */
export function loadPack(schemaId: string = DEFAULT_PACK_SCHEMA): Pack {
  const known = cache.get(schemaId);
  if (known !== undefined) return known;
  if (!hasPack(schemaId)) throw new Error('agent: there is no question list for this kind of file');
  const res = validatePack(RAW[schemaId]);
  if (!res.ok) throw new Error(`pack: a bundled pack is invalid (${res.errors[0]?.code ?? 'unknown'})`);
  cache.set(schemaId, res.pack);
  return res.pack;
}

/** The pack and the schema id it is written for, from a request's optional `schemaId`: absent means the default; anything else must name a pack. */
export function packOf(schemaId: unknown): Pack {
  if (schemaId === undefined) return loadPack();
  if (typeof schemaId !== 'string') throw new Error('agent: there is no question list for this kind of file');
  return loadPack(schemaId);
}

/** The pack names its schema `sch.har/1`; the schema table and probe envelopes use `har/1` (DOC-GAP, reported). */
export const schemaIdOf = (pack: Pack): string => pack.schema.replace(/^sch\./, '');

/**
 * The schema a probe was written for, when it is one of the bundled questions (the agent's own); otherwise the default.
 * Reads the pack tables only: it never sees a file.
 */
export function schemaIdOfText(text: string): string {
  return PACK_SCHEMA_IDS.find((id) => loadPack(id).probes.some((p) => p.text === text)) ?? DEFAULT_PACK_SCHEMA;
}
