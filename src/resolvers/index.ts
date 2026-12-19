// Every resolver in `ResolverTable`, wired to its handler. `HANDLERS` is typed so a name added to the table without a
// handler here, or a handler whose request or response differs from the table, is a compile error (D-40).
import type { ResolverName, ResolverRequest, ResolverResponse } from '@veil/core';
import type { CallContext, Deps } from '../deps';
import { expireBefore } from '../state/expiry';
import { assertResolverLicensed } from '../store/licence';
import { agentNext } from './agent';
import { probeAskCheaper } from './cheaper';
import { agentClaim } from './claim';
import { logDisclose, logEvents, logExport } from './disclosure';
import { assertFrameScope } from './frame';
import { answersList, gateDecide, gateSetPolicy, probeInbox, probeSend } from './gate';
import { inspectorClose, inspectorExportSigned } from './closure';
import { scheduleExportDate } from './export-date';
import { inspectorEntry, inspectorExport, inspectorTimeline } from './inspector';
import { ledgerGet, ledgerSetBudget } from './ledger';
import { logHead } from './log';
import { gateGetPolicy, recordAnswerOrWithhold } from './owner';
import { partnerConfirm, partnerInvite, partnerJoin, partnerList, partnerRemove, partnerSetName } from './partner';
import { logProcessProof } from './process-proof';
import { scheduleSubmit } from './proof';
import { scheduleCommit, scheduleRefresh, scheduleRequest, scheduleSnapshot } from './schedule';

export type Handler<N extends ResolverName> = (
  deps: Deps,
  req: ResolverRequest<N>,
  ctx: CallContext,
) => Promise<ResolverResponse<N>>;

export const HANDLERS: { [N in ResolverName]: Handler<N> } = {
  'gate.decide': gateDecide,
  'gate.recordAnswer': recordAnswerOrWithhold,
  'probe.send': probeSend,
  'probe.inbox': probeInbox,
  'answers.list': answersList,
  'gate.setPolicy': gateSetPolicy,
  'gate.getPolicy': gateGetPolicy,
  'ledger.get': ledgerGet,
  'ledger.setBudget': ledgerSetBudget,
  'schedule.request': scheduleRequest,
  'schedule.commit': scheduleCommit,
  'schedule.refresh': scheduleRefresh,
  'inspector.export': inspectorExport,
  'inspector.entry': inspectorEntry,
  'inspector.exportSigned': inspectorExportSigned,
  'inspector.close': inspectorClose,
  'schedule.exportDate': scheduleExportDate,
  'log.head': logHead,
  'log.processProof': logProcessProof,
  'log.events': logEvents,
  'log.export': logExport,
  'log.disclose': logDisclose,
  'schedule.snapshot': scheduleSnapshot,
  'schedule.submit': scheduleSubmit,
  'partner.invite': partnerInvite,
  'partner.join': partnerJoin,
  'partner.confirm': partnerConfirm,
  'partner.list': partnerList,
  'partner.remove': partnerRemove,
  'partner.setName': partnerSetName,
  'inspector.timeline': inspectorTimeline,
  'agent.next': agentNext,
  'agent.claim': agentClaim,
  'probe.askCheaper': probeAskCheaper, // least-disclosure request (owner approval 2026-12-18)
};

/** Calls one resolver by name. The one place a name from the wire meets a handler. */
export async function callResolver<N extends ResolverName>(
  deps: Deps,
  name: N,
  req: ResolverRequest<N>,
  ctx: CallContext,
): Promise<ResolverResponse<N>> {
  assertResolverLicensed(name, ctx); // P2 billing: a paid feature needs its licence, checked before anything is read or written
  await assertFrameScope(deps, name, req, ctx); // SEC-04: a panel acts on its own ticket only, before anything is read or written
  await expireBefore(deps, name, req); // a probe past its lifetime is expired before it can be listed or answered
  return HANDLERS[name](deps, req, ctx);
}
