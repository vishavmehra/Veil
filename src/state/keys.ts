// Storage key patterns (technical-doc §7.2, constraints §4: protected). One place builds them; a module that is not
// the owner of a record reads it through the owner's functions, never by building a key (architecture §5).
// Platform key rule: up to 500 characters of [a-zA-Z0-9:._ -#] (spikes/u03-webtrigger/RESULTS.md).

/** `ticket:ACME-12` or `relationship`. No other shape, so a scope can never look like an entry index (`…:7`). */
const SCOPE_RE = /^(relationship|ticket:[A-Za-z][A-Za-z0-9_]{0,15}-[0-9]{1,9})$/;
const ORG_RE = /^[0-9a-f]{32}$/;
const ULID_RE = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

export const isScope = (s: unknown): s is string => typeof s === 'string' && SCOPE_RE.test(s);
export const isOrg = (s: unknown): s is string => typeof s === 'string' && ORG_RE.test(s);
export const isId = (s: unknown): s is string => typeof s === 'string' && ULID_RE.test(s);

/** Zero-padded so lexicographic key order equals numeric order (the platform lists keys in key order). */
export const pad = (n: number): string => String(n).padStart(10, '0');

export const K = {
  // Site identity: the three secrets live in the secret store, never in ordinary storage.
  signSecret: 'keys:sign',
  sealSecret: 'keys:seal',
  saltSecret: 'keys:salt',

  // Witness log (tech §7.2). `log:seq` of the doc is only a hint; the leaf key is the claim (D-45).
  leafPrefix: 'log:leaf:',
  leaf: (seq: number): string => `log:leaf:${seq}`,
  frontier: 'log:frontier',
  headLatest: 'log:head:latest',
  head: (size: number): string => `log:head:${size}`,

  // Ledger
  ledger: (partner: string, scope: string): string => `ledger:${partner}:${scope}`,
  ledgerEntry: (partner: string, scope: string, n: number): string => `ledger:${partner}:${scope}:${n}`,
  ledgerEntries: (partner: string, scope: string): string => `ledger:${partner}:${scope}:`,

  // Transcript and crossings
  tx: (scope: string, n: number): string => `tx:${scope}:${pad(n)}`,
  txPrefix: (scope: string): string => `tx:${scope}:`,
  crossing: (partner: string, n: number): string => `crossing:${partner}:${pad(n)}`,
  crossingPrefix: (partner: string): string => `crossing:${partner}:`,

  // Probes and answers
  probe: (id: string): string => `probe:${id}`, // received, with the decision and status
  probePrefix: 'probe:',
  inbox: (scope: string, id: string): string => `inbox:${scope}:${id}`,
  inboxPrefix: (scope: string): string => `inbox:${scope}:`,
  outProbe: (id: string): string => `outprobe:${id}`, // sent
  outProbePrefix: 'outprobe:',
  outScope: (scope: string, id: string): string => `outscope:${scope}:${id}`,
  outScopePrefix: (scope: string): string => `outscope:${scope}:`,
  answer: (probeId: string): string => `answer:${probeId}`,
  policy: (scope: string): string => `policy:${scope}`,
  ticketPartner: (scope: string): string => `bind:${scope}`, // SEC-02: the one partner a ticket answers
  ticketPartnerPrefix: 'bind:', // live check 3, N4: every ticket binding, to release a removed partner's

  // Partners, pairing, pins
  partner: (id: string): string => `partner:${id}`,
  partnerPrefix: 'partner:',
  flag: (partner: string): string => `flag:${partner}`,
  sentHead: (partner: string): string => `sent:head:${partner}`, // the last of our heads this partner was sent
  invite: 'pairing:invite', // secret
  join: (partner: string): string => `pairing:join:${partner}`, // secret
  domainCheck: (partner: string): string => `domaincheck:${partner}`, // P1: the domain whose file listed this partner's keys

  // Transport
  seen: (id: string): string => `env:${id}`,
  outbox: (partner: string, seq: number): string => `outbox:${partner}:${pad(seq)}`,
  outboxPrefix: (partner: string): string => `outbox:${partner}:`,
  // Rate limit: one short-lived key per accepted envelope, per sender, kind and minute; the count is the key count.
  rate: (partner: string, kind: 'env' | 'probe', minute: number, id: string): string =>
    `rate:${partner}:${kind}:${minute}:${id}`,
  ratePrefix: (partner: string, kind: 'env' | 'probe', minute: number): string =>
    `rate:${partner}:${kind}:${minute}:`,

  // Outside-agent sends (RV-08): one short-lived key per `veil-send-probe` attempt, per hour window; the count is the key count.
  mcpSend: (hour: number, id: string): string => `mcprate:${hour}:${id}`,
  mcpSendPrefix: (hour: number): string => `mcprate:${hour}:`,

  // Schedule
  snap: (id: string): string => `snap:${id}`,
  boundReqIn: (partner: string, milestoneRef: string): string => `breq:in:${partner}:${milestoneRef}`, // supplier side
  boundReqOut: (partner: string, milestoneRef: string): string => `breq:out:${partner}:${milestoneRef}`, // customer side
  proof: (id: string): string => `proof:${id}`,
  heartbeat: 'heartbeat:last',
  sourceSeen: (sourceId: string): string => `src:${sourceId}`, // a Jira event already turned into a leaf

  // Teamwork Graph (roadmap P1 item 5): the one connection an administrator made in Atlassian Administration.
  graphConnection: 'graph:connection',

  // Public anchoring (roadmap §2.2 #10): one record per head digest that a public time-stamp service has stamped, with the head and
  // the service's own reply. Written once (create if absent); never updated.
  anchor: (digest: string): string => `anchor:${digest}`,
  anchorPrefix: 'anchor:',

  // Agent
  spend: (provider: string, day: string): string => `spend:${provider}:${day}`,

  // Least-disclosure request (owner approval 2026-12-18): one per question, claimed with create-if-absent. `out` on the data
  // owner's site (a request was sent for this received probe), `in` on the asker's (one was accepted for this sent probe).
  // Two prefixes, so the guided demo's one site can play both sides.
  cheaperOut: (probeId: string): string => `cheaper:out:${probeId}`,
  cheaperIn: (probeId: string): string => `cheaper:in:${probeId}`,
} as const;
