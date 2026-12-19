// Every user-facing string (CLAUDE.md §4.2). Ids follow docs/content.md §4 and §5; rows marked UI-GAP are new and
// need the owner's wording review. Claims here shorten the `gs.*` statements and never go beyond them
// (design-doc §22 rule 4, I-7). Numbers are interpolated, never typed: {b}, {c}, {n}, {t}.
// Banned wording (checked by test/ui/copy.test.ts): zero leakage, proves delivery, tamper-proof, never leaks, "guarantees",
// "secure" on its own (only "not production-secure" is allowed), "safe", "100%", "nothing has left". A string that describes
// a proof must carry "not production-secure".

export const COPY = {
  // ---- Portal panel: the data owner (content.md §4.1) ----
  'tx.portal.title': 'Share a file without sending it',
  'tx.portal.promise': 'This file stays in your browser. Only answers to approved questions leave.',
  'tx.portal.drop': 'Drop a browser trace or log file here',
  'tx.portal.parsing': 'Reading the file on this device…',
  // The card stays on screen while answers are released, so it says the file has not left, not that nothing has (I-7).
  'tx.portal.summary': '{n} records. {s} Secret values and {z} Sealed values detected. The file has not left your browser.',
  'tx.portal.summary.note': 'Detection is automatic and may miss things. Review the labels before continuing.',
  'tx.portal.policy': "Budget: up to {b} yes/no answers' worth about Secret values. Sealed values are never used.",
  'tx.portal.accept': 'Allow questions under this policy',
  'tx.portal.probe.incoming': '{partner} asked:',
  'tx.portal.probe.free': 'No cost: uses Public information only',
  'tx.portal.probe.cost': 'Cost: {c} of your {b} budget',
  'tx.portal.closed-tab': 'You closed the file. Drop it again to continue. What already left is listed in the Inspector.',
  // UI-GAP
  'tx.portal.choose': 'Choose a file',
  'tx.portal.drop.hint': 'You can also drag a file onto this box.',
  'tx.portal.file.meta': '{name} · {size} · SHA-256 {hash}',
  'tx.portal.file.toolarge': 'This file is larger than {max}. Choose a smaller one.',
  'tx.portal.file.failed': 'This file could not be read. {reason}',
  'tx.portal.file.waiting': 'Open a file to answer questions.',
  'tx.portal.policy.title': 'Policy',
  'tx.portal.policy.schema': 'Kind of file',
  'tx.portal.policy.budget': 'Budget in bits',
  'tx.portal.policy.auto': 'Answer allowed questions without asking each time',
  'tx.portal.policy.saved': 'Policy saved for this request.',
  'tx.portal.inbox.title': 'Questions',
  'tx.portal.inbox.empty': 'No questions yet.',
  'tx.portal.approve': 'Answer this question',
  'tx.portal.decline': 'Decline',
  'tx.portal.decline.note': 'Declining sends no answer. The cost still counts.',
  'tx.portal.decline.failed': 'This question could not be declined. It may already be answered or refused.',
  'tx.portal.sent.title': 'What you answered',
  'tx.portal.transcript.title': 'Transcript',
  'tx.portal.nopartner': 'Waiting for a partner to send a question.',
  'tx.portal.nokey': 'This request could not be identified. Enter its key to continue.',

  // ---- Question status, both sides (UI-GAP; D-30: a failure shows as "withheld") ----
  'tx.status.pending': 'Waiting for you',
  'tx.status.checking': 'Checking the question',
  'tx.status.evaluating': 'Evaluating locally',
  'tx.status.queued': 'Waiting for the next release',
  'tx.status.released': 'Answer sent',
  'tx.status.withheld': 'Withheld. No answer was sent. Its cost still counts.',
  'tx.status.declined': 'Withheld. You declined. Its cost still counts.',
  'tx.status.refused': 'Refused',

  // ---- Issue panel: the counterparty (content.md §4.2) ----
  'tx.panel.title': 'Diagnose without the file',
  'tx.panel.waiting-file': 'Waiting for the customer to open their file.',
  'tx.panel.run-agent': 'Diagnose',
  'tx.panel.write-probe': 'Ask your own question',
  'tx.panel.step.checking': 'Checking the question',
  'tx.panel.step.evaluating': "Being answered on the customer's device",
  'tx.panel.step.tick': 'Answers are released every {t} seconds',
  'tx.panel.answer.bool.true': 'Yes',
  'tx.panel.answer.bool.false': 'No',
  'tx.panel.answer.bucket': 'Between {lo} and {hi}',
  'tx.panel.answer.bucket.top': '{lo} or more',
  'tx.panel.budget': '{s} of {b} used',
  'tx.panel.budget.out': 'Budget used up. Questions about Public information still work.',
  'tx.panel.model': 'Model: {provider}',
  'tx.panel.model.external': 'Model: {provider} (outside Atlassian). Ticket text and answers are sent to it. The file is not.',
  'tx.panel.model.none': 'No model in use. Following the diagnostic checklist.',
  // p0-model-provider (UI-GAP): a model is set up and was not asked. The checklist leads; a model is asked only when it
  // has no question left, so a set key is not "in use" until then. True whether the model was idle or its call failed.
  'tx.panel.model.standby': 'No model answered this step. {provider} is set up and is asked only when the checklist has no question left.',
  'tx.provider.claude': 'Claude',
  'tx.provider.nebius': 'Nebius',
  'tx.provider.meta': 'Meta',
  'tx.provider.rovo': 'Rovo',
  'tx.panel.diagnosis.title': 'Likely cause',
  'tx.panel.diagnosis.undetermined': 'Not determined. The answers fit more than one cause, or none of the known ones.',
  'tx.panel.diagnosis.basis': 'Based on {n} answers. {c} of budget used.',
  // UI-GAP
  'tx.panel.partner': 'Partner',
  'tx.panel.partner.none': 'No partner connected yet. Pair one on the Veil page.',
  'tx.panel.partner.manual': 'Partner id',
  'tx.panel.schema': 'Kind of file',
  'tx.panel.compose.placeholder': 'from requests where status == 401 return count() in buckets [0, 1, 5, 20]',
  'tx.panel.draft.label': 'Label',
  'tx.panel.draft.cost': 'Cost',
  'tx.panel.draft.shape': 'Form of the answer',
  'tx.panel.draft.ok': 'This question would be released.',
  'tx.panel.draft.refused': 'This question would be refused.',
  'tx.panel.draft.empty': 'Write a question to see how it is checked.',
  // ---- Synthetic twin in the compose box (task p2-synthetic-twin). UI-GAP: all new wording, owner to review. ----
  // A run is made on a file built from the schema and a seed, in this browser. It is not a question to the customer: it is
  // not charged, sent or recorded, and its answer says nothing about their file. `tx.twin.label` is the owner's wording.
  'tx.twin.title': 'Try on a synthetic file',
  'tx.twin.note': 'Runs here, on a made-up file built from the kind of file and a seed. It costs no budget and is not recorded.',
  'tx.twin.run': 'Try on a synthetic file',
  'tx.twin.another': 'Try another synthetic file',
  'tx.twin.label': "Synthetic — not the customer's data, says nothing about their file.",
  'tx.twin.answer': 'On the synthetic file: {a}',
  'tx.twin.basis': 'Synthetic file {s}: {n} made-up records. The same number gives the same file.',
  'tx.twin.refused': 'Not run. The gate would refuse this question.',
  'tx.twin.failed': 'This question could not be run on the synthetic file.',
  // ---- English drafts, the plain-words read-back and "this asks for less" in the compose box (roadmap §2.2 #11) ----
  // UI-GAP: new wording, owner review needed. A draft is a suggestion for a person to read and send; it is never sent for
  // them, and it goes through the same gate as any question. These strings make no claim beyond that.
  'tx.claim.english': 'Or say it in English',
  'tx.claim.english.placeholder': 'is the 401 burst after token refresh?',
  'tx.claim.draft': 'Draft a question',
  'tx.claim.drafted': 'Drafted from your words. Read it, change it if you need to, then send it yourself.',
  'tx.claim.method': 'The draft is made from your words and the names this kind of file uses.',
  'tx.claim.unused': 'Words not used: {w}',
  'tx.claim.nothing': 'No question could be drafted. Name a status code, a kind of request or a header.',
  'tx.claim.unclear': 'No question was drafted, because some words could not be placed without guessing.',
  'tx.claim.read': 'In plain words',
  'tx.less.title': 'This asks for less',
  'tx.less.note': 'The same question with a smaller answer. Each costs fewer bits than the question you wrote.',
  'tx.less.answers': '{n} possible answers',
  'tx.less.use': 'Use this question',
  // The question read back from its own parsed form (static/shared/readback.ts). {src} is requests or log lines.
  'tx.read.src.requests': 'requests',
  'tx.read.src.lines': 'log lines',
  'tx.read.count': 'Counts {src}{where}{group}.',
  'tx.read.exists': 'Asks whether there are any {src}{where}{group}.',
  'tx.read.stat': 'Takes the {fn} of {what} over {src}{where}{group}.',
  'tx.read.same': 'Asks whether the first and the last {src}{where} have the same {what}.',
  'tx.read.same.other': 'Asks whether {a} and {b} are the same among {src}{where}.',
  'tx.read.pick': 'Names the {pick} {what} among {src}{where}.',
  'tx.read.pickof': 'the {pick} {what}',
  'tx.read.first': 'first',
  'tx.read.last': 'last',
  'tx.read.where': ' where {cond}',
  'tx.read.groupby': ', grouped by {by}',
  'tx.read.and': '{a} and {b}',
  'tx.read.or': '{a} or {b}',
  'tx.read.not': 'not ({a})',
  'tx.read.paren': '({a})',
  'tx.read.eq': '{l} is {r}',
  'tx.read.ne': '{l} is not {r}',
  'tx.read.lt': '{l} is under {r}',
  'tx.read.le': '{l} is at most {r}',
  'tx.read.gt': '{l} is over {r}',
  'tx.read.ge': '{l} is at least {r}',
  'tx.read.in': '{l} is one of {r}',
  'tx.read.after': 'started at most {ms} ms after another record where {cond}',
  'tx.read.before': 'started at most {ms} ms before another record where {cond}',
  'tx.read.hashdr': 'it has the {n} header',
  'tx.read.nohdr': 'it has no {n} header',
  'tx.read.hdrval': '{n} header value',
  'tx.read.qryval': '{n} query value',
  'tx.read.the': 'the {x}',
  'tx.panel.send': 'Send question',
  'tx.panel.sending': 'Sending…',
  'tx.panel.answers.title': 'Answers',
  'tx.panel.answers.empty': 'No answers yet.',
  'tx.panel.answer.exact': 'Exactly {v}',
  'tx.panel.answer.group': 'Group {i}: {a}',
  'tx.panel.answer.other': 'Other',
  'tx.panel.agent.next': 'Next question from the agent',
  'tx.panel.agent.auto': 'Keep going until the agent stops',
  'tx.panel.agent.working': 'Waiting for the answer to the last question',
  'tx.panel.agent.sent': 'The agent asked: {q}',
  'tx.panel.budget.ticket': 'This ticket',
  'tx.panel.budget.relationship': 'This partner',
  'tx.panel.budget.received': '{c} bits received in answers',
  'tx.panel.nokey': 'This issue could not be identified. Enter its key to continue.',

  // ---- Labels and shapes (UI-GAP) ----
  'tx.label.public': 'Public',
  'tx.label.secret': 'Secret',
  'tx.label.sealed': 'Sealed',
  'tx.shape.bool': 'Yes or no',
  'tx.shape.buckets': 'A range, from {k} ranges',
  'tx.shape.dict': 'A pick from a list',
  'tx.shape.grouped': 'One answer per group, {g} groups',
  'tx.cost.bits': '{c} bits',
  'tx.cost.free': 'No cost',
  'tx.cost.one': '1 bit',

  // ---- Refusals (content.md §4.3). Rules with a {placeholder} are shown without it plus the rule's own detail. ----
  'rf.parse-error': "This isn't a valid question.",
  'rf.no-output-shape': 'Say what form the answer should take: yes/no, ranges, or a pick from a list.',
  'rf.unknown-field': "A field in this question isn't in this kind of file.",
  'rf.too-many-outputs': 'Too many possible answers. Use at most {max} ranges or groups.',
  'rf.sealed-dependency': 'Refused: the answer would depend on a Sealed field.',
  'rf.no-declassifier':
    'Refused: this depends on a Secret value. Only yes/no, "same or different", or a ranged count can be asked about Secret values.',
  'rf.budget-exceeded': 'Refused: this would cost more than the budget that remains.',
  'rf.bad-signature': 'This question could not be verified as coming from your partner.',
  'rf.rate-limit': 'Too many questions at once. Try again shortly.',
  'rf.type-error': "This question doesn't fit the kind of file it asks about.",
  'rf.wrong-partner': 'Refused: this ticket is shared with a different partner.',
  'rf.failed': 'This question could not be answered. Its cost still counts.',

  // ---- Schedule bound (content.md §4.4) ----
  'tx.bound.request': 'Ask {partner} for a verified date',
  'tx.bound.verified': 'Within {b} working days — verified {when}',
  'tx.bound.beyond': 'More than {max} working days — verified {when}',
  'tx.bound.changed': 'Now within {b} working days (was {old})',
  'tx.bound.means': "A workable plan exists in {partner}'s recorded tasks. This is not a delivery guarantee.",
  'tx.bound.parallel': 'Assumes tasks can run in parallel.',
  'tx.bound.cadence': 'Checked {cadence}. Changes appear at the next check.',
  'tx.bound.ladder': 'Dates are given in steps: {ladder} working days.',
  'tx.bound.setup': 'Development setup — not production-secure.',
  'tx.bound.stale': 'Waiting for {partner} to refresh. Last verified {when}.',
  'tx.bound.rejected': 'This could not be verified ({step}).',
  'tx.bound.supplier.pending': 'A partner is waiting for a refreshed date. Open this page to send it.',
  'tx.bound.supplier.cycle': 'These tasks block each other in a loop: {keys}. Fix the links to continue.',
  // Written by the backend as the Jira comment on the customer's linked issue (`src/text.ts`). Claim string: owner review.
  // SEC-06: {d} is the day of the plan the proof is about (YYYY-MM-DD). The added words are "using its plan as of {d}".
  // A proof is described here, so the two lines that must travel with one are repeated unshortened (design-doc §22 rule 5,
  // §12.5): `tx.bound.parallel` and `tx.bound.setup`. test/ui/copy.test.ts keeps them identical.
  'tx.bound.comment':
    'Veil: the supplier proved that a feasible plan reaches the milestone within {b} working days, using its plan as of {d}. Assumes tasks can run in parallel. This is not a delivery guarantee. Development setup — not production-secure.',
  // UI-GAP
  'tx.bound.title': 'Verified dates',
  'tx.bound.partner': 'Partner',
  'tx.bound.requester.title': 'Ask for a date',
  'tx.bound.issue': 'Issue key',
  'tx.bound.milestone': 'Milestone (issue key)',
  'tx.bound.requested': 'Request sent to {partner}.',
  'tx.bound.supplier.title': 'Send a verified date',
  'tx.bound.start': 'Prepare and send',
  'tx.bound.step.snapshot': 'Reading your recorded plan',
  'tx.bound.step.planning': 'Finding the smallest step that fits',
  'tx.bound.step.proving': 'Building the check on this device',
  'tx.bound.step.submitting': 'Sending the check for verification',
  'tx.bound.step.sent': 'Sent. {partner} will verify it.',
  'tx.bound.sent.value': 'Sent: within {b} working days.',
  'tx.bound.notsent.beyond': 'The plan is longer than the largest step ({max} working days). Nothing was sent.',
  'tx.bound.notsent.plan': 'The plan could not be checked ({why}). Nothing was sent.',
  'tx.bound.failed': 'The check could not be built or sent. Nothing was sent.',
  'tx.bound.received.none': 'No verified date has arrived from this partner yet. Each one is also noted on its issue.',
  'tx.bound.received.title': 'Verified dates received',
  'tx.bound.assets': 'Proving files are loaded from {url}.',
  'tx.bound.what.title': 'What this shows',
  'tx.bound.cadence.daily': 'once a day',
  // ---- Two hops (task p1-two-hops, roadmap §2.2 #7). UI-GAP: the owner reviews the wording. ----
  // A supplier's date can include a sub-supplier's. The receiver checks that date the way it checks the supplier's own, but it is
  // not connected to the sub-supplier, so it knows it by its key only and the supplier vouches for who it is. What nobody can
  // check is that the supplier's plan uses the date (the check cannot see inside the plan), so these lines say "vouches" and
  // "cannot check", never that the plan includes it as a fact. No line says "proof" (that word needs the setup limit beside it).
  'tx.bound.upstream': 'Includes a date from a sub-supplier: within {u} working days.',
  'tx.bound.upstream.who':
    'The sub-supplier is known only by its key {key}. You are not connected to it. {partner} vouches for who it is.',
  'tx.bound.upstream.limit':
    "Veil checked the sub-supplier's date the same way, and that it is not later than {partner}'s. Veil cannot check that {partner}'s plan uses it.",
  // Added by the backend to the Jira comment on the customer's linked issue (`src/text.ts`), after the claim string.
  'tx.bound.comment.upstream':
    'It includes a date from a sub-supplier: within {u} working days. The supplier vouches for that link; Veil cannot check that its plan uses it.',
  'tx.insp.row.proof.upstream': 'Verified date sent, with a sub-supplier date',
  // ---- P1 item 1: slip propagation on the daily check (task p1-heartbeat-slip). UI-GAP: owner reviews the wording. ----
  // Written by the backend on the customer's linked issue when a refreshed date differs from the one held (`src/text.ts`).
  // Claim string: it is `tx.bound.comment` with "(was within {old})" added.
  'tx.bound.comment.changed':
    'Veil: the supplier proved that a feasible plan reaches the milestone within {b} working days (was within {old}), using its plan as of {d}. Assumes tasks can run in parallel. This is not a delivery guarantee. Development setup — not production-secure.',
  // Written by the backend on the supplier's own milestone issue, once, when the daily check finds the plan has moved.
  'tx.bound.supplier.note':
    'Veil: the plan behind the date you last sent has changed, so a refreshed date is due. Open Veil, then the Schedule tab, to prepare and send it.',
  'tx.bound.unchanged': 'Checked: the plan still fits within {b} working days. Nothing was sent.',
  // The customer cannot tell "unchanged" from "not refreshed yet" (nothing is sent for an unchanged step, flow §6.1), so this
  // says only what is known. `tx.bound.stale` ("Waiting for {partner} to refresh") says more than that, and is not used.
  'tx.bound.aged':
    'Last verified {when}. {partner} checks {cadence}; if its plan has moved, the new date has not arrived yet.',

  // ---- P1 item 5: Teamwork Graph object for a verified bound (task p1-teamwork-graph). UI-GAP: claim strings, owner reviews. ----
  // Written by the backend into the Teamwork Graph of the customer's own site (`src/text.ts`, `src/graph/publish.ts`). The
  // object's text is `tx.bound.comment` unchanged plus `graph.bound.supplier`, so the graph says what the issue comment says.
  // {issue} is the customer's own issue key, {partner} the supplier's name or short id, {fp} the key fingerprint people
  // compare out of band, {ref} the milestone reference the proof names.
  'graph.bound.name': 'Veil verified date for {issue}: within {b} working days',
  'graph.bound.supplier': 'Supplier: {partner}. Key fingerprint: {fp}. Milestone reference: {ref}.',

  // ---- P1 item 3: the "with staffing" figure on the Schedule tab (task p1-staffing-bound). UI-GAP: owner reviews the wording. ----
  // Shown to the supplier only and worked out in their browser; the figure itself is never sent. Which sentence says how it
  // relates to the dates this site sends depends on BOUND_CIRCUIT: `tx.staff.local` when dates assume tasks run in parallel,
  // `tx.staff.local.staffed` (task p1-staffed-switch) when dates are made from this very figure. None of them uses the date's
  // words ("verified", "proof").
  'tx.staff.title': 'With staffing',
  'tx.staff.intro':
    'Counts one person doing one task at a time, using the assignee on each issue. A task with no assignee is treated as having no one to wait for.',
  'tx.staff.button': 'Show with staffing',
  'tx.staff.local': 'Worked out on this device from your recorded plan. Not sent. Not part of what your partner can check.',
  'tx.staff.value': 'With one person on one task at a time: {b} working days (without counting people: {a}).',
  'tx.staff.same': 'Counting people changes nothing here: {b} working days either way.',
  'tx.staff.nobody': 'No assignees were found on these issues, so no one is counted: {b} working days.',
  'tx.staff.step': 'In the steps your partner sees, that falls in the {step}-day step.',
  'tx.staff.step.beyond': 'That is longer than the largest step ({max} working days).',
  'tx.staff.estimate': 'This is one feasible schedule, not necessarily the shortest.',
  'tx.staff.failed': 'The staffing figure could not be worked out. Nothing was sent.',

  // ---- P2: the what-if ladder on the Schedule tab (task p2-what-if). UI-GAP: the owner reviews the wording. ----
  // Shown to the supplier only, worked out in their browser from the plan already recorded. Nothing here is sent, so every
  // sentence about a figure sits beside `tx.whatif.local`, which says so. None of it uses the date's words ("verified",
  // "proof"), and none says the plan will move this way: it is a rehearsal, not a promise (design-doc §12.4, §22 rule 4).
  // {days}, {before}, {after} are filled with `tx.whatif.day.one` or `.many`; {task} and {by} are an issue key or `tx.whatif.task.n`.
  'tx.whatif.title': 'What if the plan moves?',
  'tx.whatif.intro':
    'Try a change on the plan recorded for the milestone above: a task takes more or fewer days, is taken out, or has to wait. See which step the milestone would fall in.',
  'tx.whatif.local':
    'Worked out on this device from your recorded plan. Nothing is sent, and your partner is told of a new step only when you send a date. Not something your partner can check.',
  'tx.whatif.load': 'Load the plan',
  'tx.whatif.loading': 'Reading the plan…',
  'tx.whatif.loaded': 'Plan loaded. Pick a change below and add it to the scenario.',
  'tx.whatif.failed': 'The plan could not be read. Nothing was sent.',
  'tx.whatif.kind': 'What changes',
  'tx.whatif.kind.slip': 'A task takes more or fewer days',
  'tx.whatif.kind.remove': 'A task is removed',
  'tx.whatif.kind.block': 'A task waits for another task',
  'tx.whatif.kind.wait': 'A task waits for something outside the plan',
  'tx.whatif.task': 'Task',
  'tx.whatif.by': 'Waits for',
  'tx.whatif.days.slip': 'Change in working days (a minus sign means fewer)',
  'tx.whatif.days.wait': 'Working days to wait',
  'tx.whatif.add': 'Add to the scenario',
  'tx.whatif.clear': 'Start over',
  'tx.whatif.drop': 'Drop this change',
  'tx.whatif.scenario': 'Scenario',
  'tx.whatif.scenario.none': 'No changes yet.',
  'tx.whatif.task.n': 'Task {n}',
  'tx.whatif.choice': '{task} ({days})',
  'tx.whatif.day.one': '1 working day',
  'tx.whatif.day.many': '{n} working days',
  'tx.whatif.change.more': '{task} takes {days} more',
  'tx.whatif.change.less': '{task} takes {days} fewer',
  'tx.whatif.change.remove': '{task} is removed, and what waited for it no longer does',
  'tx.whatif.change.block': '{task} waits for {by}',
  'tx.whatif.change.wait': '{task} waits {days} for something outside the plan',
  // Task p1-staffed-switch: the head figure is the one the dates you send are made from (BOUND_CIRCUIT), so it no longer names
  // a way of counting; `tx.whatif.staffed` or `tx.whatif.unstaffed` below gives the other figure.
  'tx.whatif.head.moved': 'With this scenario the milestone takes {after} (now {before}), counted as for the dates you send.',
  'tx.whatif.head.same': 'This scenario does not move the milestone: {after}, counted as for the dates you send.',
  'tx.whatif.stepname': 'the {n}-day step',
  'tx.whatif.stepname.beyond': 'beyond the largest step ({max} working days)',
  'tx.whatif.step.moved': 'In the steps your partner sees, that moves from {from} to {to}.',
  'tx.whatif.step.same': 'In the steps your partner sees, that stays in {to}.',
  'tx.whatif.staffed':
    'With one person on one task at a time: {before} now, {after} with this scenario. This is one feasible schedule, not necessarily the shortest.',
  'tx.whatif.error.cycle': 'That change would make two tasks wait for each other, so the plan would never end. It was not added.',
  'tx.whatif.error.bad-edge': 'A dependency in the plan does not fit it, so the plan cannot be worked out. Nothing was sent.',
  'tx.whatif.error.bad-milestone': 'The milestone cannot be removed from the plan.',
  'tx.whatif.error.bad-change': 'That change does not fit this plan. Pick a task that is in the plan, and a whole number of working days (at most 365).',
  'tx.whatif.error.no-room': 'The plan is full: there is no room for another wait or dependency.',

  // ---- Track record on the Partners page (task p1-track-record, roadmap P1 item 6; UI-GAP, needs the owner's review) ----
  // Compares verified dates with when the customer's own ticket was resolved. Never "on time" or "delivered": a verified
  // date is not a delivery guarantee (design-doc §12.5), and the ticket is the customer's own.
  'tx.track.title': 'Track record',
  'tx.track.none': 'No verified date has arrived from this partner yet, so there is nothing to compare.',
  'tx.track.none.ended': 'No verified date has run its course yet.',
  'tx.track.summary': 'Dates that have ended: {n}. Your ticket was resolved within the date: {k}.',
  'tx.track.running': 'Still running: {n}.',
  'tx.track.unscored': 'Not compared: {n}.',
  'tx.track.day.one': '1 working day',
  'tx.track.day.many': '{n} working days',
  'tx.track.row.within': '{issue}: verified date of {b} working days ({when}). Resolved after {taken}.',
  'tx.track.row.late': '{issue}: verified date of {b} working days ({when}). Resolved after {taken}, later than the date.',
  'tx.track.row.overdue': '{issue}: verified date of {b} working days ({when}). Still open after {taken}.',
  'tx.track.row.open': '{issue}: verified date of {b} working days ({when}). Still open.',
  'tx.track.row.unscored': '{issue}: verified date of {b} working days ({when}). Not compared.',
  'tx.track.note':
    'This compares verified dates with when your own tickets were resolved. A verified date is not a delivery guarantee. Days are counted Monday to Friday.',
  'tx.track.error': 'The track record could not load: {reason}',

  // ---- Inspector and pairing (content.md §4.5) ----
  'tx.insp.title': 'What has crossed',
  'tx.insp.subtitle': "Everything sent to or received from {partner}. If it isn't listed here, it didn't cross.",
  'tx.insp.row.probe': 'Question received',
  'tx.insp.row.answer': 'Answer sent',
  'tx.insp.row.refusal': 'Question refused',
  'tx.insp.row.head': 'History fingerprint exchanged',
  'tx.insp.row.proof': 'Verified date sent',
  'tx.insp.row.closed': 'Exchange closed',
  'tx.insp.export': 'Export transcript',
  'tx.insp.empty': 'Nothing has crossed yet.',
  'tx.pair.invite': 'Invite a partner',
  'tx.pair.code': 'Share this code and address with your partner. The code expires in {m} minutes.',
  'tx.pair.fingerprint': 'Check that both of you see the same two fingerprints. Confirm only if they match.',
  'tx.pair.active': 'Connected to {partner}',
  'tx.pair.flagged': "{partner}'s history does not continue from the version you hold. Verified dates from them are paused.",
  // UI-GAP
  'tx.insp.col.n': '#',
  'tx.insp.col.ticket': 'Ticket',
  'tx.insp.col.probe': 'Question',
  'tx.insp.col.decision': 'Decision',
  'tx.insp.col.answer': 'Answer',
  'tx.insp.col.hash': 'Hash',
  'tx.insp.dec.release': 'Released ({cost})',
  'tx.insp.dec.refuse': 'Refused ({rule})',
  'tx.insp.row.bound':'Verified date step disclosed',
  'tx.insp.row.undelivered': 'Not confirmed as received',
  'tx.insp.partner': 'Partner',
  'tx.insp.ticket': 'Ticket key (blank for all tickets)',
  'tx.insp.load': 'Show',
  'tx.insp.more': 'Show more',
  'tx.insp.time': 'Time',
  'tx.insp.type': 'Type',
  // Boundary lanes: which side of the line a row sits on (design-doc §20). Neutral = local, accent = crossed.
  'tx.cross.here': 'Local',
  'tx.cross.there': 'Crossed',
  'tx.insp.cost': 'Cost',
  'tx.insp.details': 'Details',
  'tx.insp.refusal.rule': 'Rule: {rule}',
  'tx.insp.drawer.title': 'Crossing {n}',
  'tx.insp.drawer.close': 'Close',
  'tx.insp.drawer.probe': 'Question, exactly as received',
  'tx.insp.drawer.derivation': 'How it was checked',
  'tx.insp.drawer.uses': 'Label of the answer: {label}. Form: {shape}. Cost: {cost}.',
  'tx.insp.drawer.answer': 'Answer',
  'tx.insp.drawer.noanswer': 'No answer left for this question.',
  'tx.insp.drawer.notfound': 'The question text for this row is not in the transcript for this ticket.',
  // Says what crossed, not that it "reveals nothing else": an answer about a Secret value tells something about it, up to its cost.
  'tx.insp.drawer.reveals': 'The answer above is what crossed. The file did not.',
  'tx.insp.budget': 'Budget',
  'tx.insp.verify.ok': 'Verified: chain intact ({n} entries)',
  'tx.insp.verify.bad': 'Chain broken at entry {n}. This transcript was changed or is incomplete.',
  'tx.insp.verify.file': 'Check a transcript file',
  'tx.insp.verify.invalid': 'This is not a transcript file.',
  'tx.insp.export.text': 'Transcript text (copy it if the download is blocked)',
  'tx.insp.export.json': 'Export transcript as a file',
  'tx.insp.export.html': 'Export a readable page',
  'tx.insp.export.page': 'What has crossed: {partner}',
  'tx.insp.export.none':'There is nothing to export for this selection.',
  'tx.insp.error': 'The Inspector could not load: {reason}',
  'tx.pair.title': 'Partners',
  'tx.pair.create': 'Create invitation',
  'tx.pair.address': 'Address',
  'tx.pair.join.title': 'Join with a code',
  'tx.pair.join.code': 'Code',
  'tx.pair.join.address': "Partner's address",
  'tx.pair.join': 'Join',
  'tx.pair.mine': 'This site',
  'tx.pair.theirs': 'Partner',
  'tx.pair.confirm': 'The fingerprints match',
  'tx.pair.state.pending': 'Waiting for both sides to confirm',
  'tx.pair.state.suspended': 'Removed', // live check 3, N4: `suspended` is only ever set by `partner.remove`
  'tx.pair.list': 'Partners of this site',
  'tx.pair.budget': 'Budget for this partner, all tickets together',
  'tx.pair.none': 'No partner yet.',
  'tx.pair.manual': 'Add a partner by id',

  // ---- Check a partner by domain (task p1-domain-identity, roadmap §2.2 #8). UI-GAP: all new wording, owner to review.
  // The claim is the smallest true one: a file on that domain's web site lists the partner's keys, at the time of the check.
  // Shown only when the backend says it can look a domain up (`partner.list` `domainLookup`); otherwise pairing is unchanged.
  'tx.pair.domain.own.title': 'Let a partner check you by domain',
  'tx.pair.domain.own.intro': 'Optional. Give your own domain and Veil signs a small file for it. Publish the file there, and a partner can check you by domain instead of comparing fingerprints.',
  'tx.pair.domain.own': 'Your domain',
  'tx.pair.domain.own.hint': 'A name like example.com, without https://, a port or a path.',
  'tx.pair.domain.own.publish': 'Publish this file at {url}. It must be served as it is, over https, with no redirect.',
  'tx.pair.domain.own.limit': 'A partner who finds it there learns that whoever runs that web site published your keys. That shows control of the site, nothing more.',
  'tx.pair.domain.their': "Partner's domain",
  'tx.pair.domain.their.hint': 'Optional. The domain your partner told you, such as example.com.',
  'tx.pair.domain.confirm': 'Check the domain and confirm',
  'tx.pair.domain.checked': 'Checked against {domain} on {when}. The file there lists this partner\'s keys. That shows control of that web site, nothing more.',
  'tx.pair.domain.skip': 'If you know that {domain} belongs to this partner, you do not need to compare fingerprints.',
  'tx.pair.domain.fallback': 'Without a domain, compare the fingerprints and confirm as before.',
  'tx.pair.domain.err.bad-domain': 'That is not a domain name. Use a name like example.com, without https://, a port or a path.',
  'tx.pair.domain.err.unavailable': 'This site cannot look up domains. Compare the fingerprints instead.',
  'tx.pair.domain.err.not-found': 'There is no identity file at {domain}. Ask your partner to publish it, or compare the fingerprints instead.',
  'tx.pair.domain.err.unreachable': 'Could not read {domain}. It did not answer, or it sends the request somewhere else. Try later, or compare the fingerprints.',
  'tx.pair.domain.err.too-large': 'The answer from {domain} is too long to be an identity file.',
  'tx.pair.domain.err.malformed': 'The file at {domain} is not a Veil identity file.',
  'tx.pair.domain.err.wrong-domain': 'The file at {domain} is for a different domain.',
  'tx.pair.domain.err.wrong-keys': 'The file at {domain} lists other keys than this partner holds. Do not confirm. Check the address and code you were given.',
  'tx.pair.domain.err.org-mismatch': 'The file at {domain} does not match itself. Do not confirm.',
  'tx.pair.domain.err.fingerprint-mismatch': 'The file at {domain} does not match itself. Do not confirm.',
  'tx.pair.domain.err.bad-signature': 'The file at {domain} was not signed by the keys it lists. Do not confirm.',

  // ---- Policy and budget settings (D-28) (UI-GAP) ----
  'tx.set.title': 'Policy and budget',
  'tx.set.ticket': 'Ticket key',
  'tx.set.save': 'Save policy',
  'tx.set.overrides': 'Label changes',
  'tx.set.overrides.note': 'A change can raise a label. A saved change stays until you reset it. Resetting is an owner action and needs a second click.',
  'tx.set.override.field': 'Field',
  'tx.set.override.label': 'Label',
  'tx.set.override.add': 'Add change',
  'tx.set.override.remove': 'Remove',
  'tx.set.override.lower': 'Lowers {field} from {from} to {to}.',
  'tx.set.confirm.lower': 'Confirm: lower this label',
  'tx.set.confirm.budget': 'Confirm: raise the budget',
  'tx.set.budget.partner': 'Partner budget for this ticket',
  'tx.set.budget.apply': 'Set budget',
  'tx.set.budget.raise': 'Raising the budget lets more out. Confirm to raise it.',
  'tx.set.saved': 'Saved.',
  'tx.set.loaded.saved': 'This is the policy saved for this ticket.',
  'tx.set.loaded.default': 'No policy is saved for this ticket yet. This is what applies until you save one.',
  'tx.set.error': 'Could not save: {reason}',

  // ---- Policy presets and dry run (task p1-policy-presets, roadmap §2.2 #4). UI-GAP: all new wording, owner to review ----
  'tx.preset.title': 'Start from a preset',
  'tx.preset.note': 'A preset fills in the budget and the label changes. Nothing is saved until you save.',
  'tx.preset.strict': 'Strict',
  'tx.preset.strict.note': 'Secret values are treated as Sealed, and the budget is {b} bits. Only questions about Public fields are answered.',
  'tx.preset.default': 'Standard',
  'tx.preset.default.note': 'The labels this kind of file comes with, and a budget of {b} bits.',
  'tx.preset.wide': 'Wide budget',
  'tx.preset.wide.note': 'The standard labels, and a budget of {b} bits. A higher budget than now needs a second click and an administrator.',
  'tx.preset.applied': '{name} filled in. Check the form, then save.',
  'tx.dry.title': 'Check before saving',
  'tx.dry.note': 'Runs sample questions through the same release rules, using only the question text and the field labels. No file is read and nothing is sent. Costs are counted from a budget with nothing spent yet.',
  'tx.dry.show': 'Preview sample questions',
  'tx.dry.hide': 'Hide preview',
  'tx.dry.none': 'There are no sample questions for this kind of file yet.',
  'tx.dry.summary': '{r} of {n} sample questions would be answered, using {s} of {b} bits.',
  'tx.dry.kept': 'Label changes already saved for this ticket stay in force.',
  'tx.dry.release': 'Would be answered',

  // ---- Guided demo (content.md §4.6) ----
  'tx.demo.start': 'Start guided demo',
  'tx.demo.badge': 'Demo',
  'tx.demo.preloaded': 'A sample file is loaded in this browser for the demo. It was not uploaded.',
  'tx.demo.hostile.token': 'Try to read the token',
  'tx.demo.hostile.email': 'Try to look up an email address',
  'tx.demo.heartbeat': 'Demo: run the daily check now',
  'tx.demo.partner': 'The supplier in this demo is this site itself, over a loopback link. Its messages are signed, checked and listed like any other.',
  // UI-GAP
  'tx.demo.title': 'Guided demo',
  'tx.demo.intro': 'This demo plays both sides of a support case on one site. You act as the customer and as the supplier.',
  'tx.demo.begin': 'Begin',
  'tx.demo.reset': 'Reset demo',
  'tx.demo.load': 'Load sample file',
  'tx.demo.customer': 'Customer view',
  'tx.demo.vendor': 'Supplier view',
  'tx.demo.step1': '1. In the customer view, load the sample file and allow questions.',
  'tx.demo.step2': '2. In the supplier view, press Diagnose and watch the answers arrive.',
  'tx.demo.step3': '3. Try the two blocked questions. Both are refused and listed.',
  'tx.demo.step4': '4. Ask for a verified date on the Schedule tab.',
  'tx.demo.step5': '5. Open the Inspector. Then read what this proves and what it does not.',
  'tx.demo.partner.self': 'Partner for this demo: this site, over a loopback link.',
  'tx.demo.hostile.note': 'These two questions are meant to be refused. The first is rejected on this side, before it leaves. The second is refused by the customer and listed in the Inspector.',
  'tx.demo.hostile.notsent': 'Rejected here, before it left. Nothing crossed, so the Inspector has no row for it. If software skipped this check, the customer would refuse the question and list the refusal.',
  'tx.demo.secret': 'Demo: ask a question about a Secret value',
  'tx.demo.loopback.name': 'Demo supplier (this site)',
  'tx.demo.setup.failed': 'The demo supplier could not be connected: {reason}',
  'tx.demo.plan': 'The supplier plan is the milestone issue and the issues that block it, read from Jira on this site. The demo seed script creates a sample plan.',
  'tx.demo.slip.how': 'To see the date change: {jira} Then press "{check}". The same check runs once a day on its own, and the customer does not need to ask again.',
  'tx.demo.supplier.failed': 'Check that you asked for the date first and that the milestone issue and its blockers exist in Jira on this site.',
  'tx.demo.nopartner': 'Could not read this site. Reload the page and try again.',
  // Guided steps (demo-script §3 to §6). {load}, {allow}, {keep} and {next} are the names of the real buttons.
  'tx.demo.steps.title': 'Steps',
  'tx.demo.s.file': 'Customer view: press "{load}", then "{allow}".',
  'tx.demo.s.ask': 'Supplier view: tick "{keep}", then press "{next}". Questions go out one at a time and small answers come back.',
  'tx.demo.s.refuse': 'Supplier view: press the two blocked-question buttons. The first is rejected as soon as it is checked. The second is refused by the customer.',
  'tx.demo.s.pair': 'Pair with the demo supplier. This is done for you when you press "{begin}": the site pairs with itself.',
  'tx.demo.s.date': 'Supplier card: press "{ask}", then "{send}". The verified date appears under the card.',
  'tx.demo.s.inspect': 'Open the Inspector. It lists everything that crossed. If it is not listed, it did not cross.',
  'tx.demo.s.limits': 'Read what this proves and what it does not.',
  'tx.demo.open.partners': 'Open the Partners tab',
  'tx.demo.open.schedule': 'Open the Schedule tab',
  'tx.demo.open.inspector': 'Open the Inspector',
  'tx.demo.open.proves': 'Open what this proves',
  'tx.demo.state.done': 'Done',
  'tx.demo.state.current': 'Next',
  'tx.demo.state.todo': 'Not yet',
  'tx.demo.hint.answers': '{n} answers received so far.',
  'tx.demo.hint.allow': 'Questions are waiting. If nothing is answered, press "{allow}" in the customer view.',
  'tx.demo.hint.refused': '{n} refused and listed. A refused question costs nothing.',
  'tx.demo.hint.budget': 'Budget for this request: {s} of {b} used. Questions that use only Public values cost nothing.',
  'tx.demo.hint.secret':
    'Budget for this request: {s} of {b} used. The agent needed no Secret value. To see the meter move, press "{secret}" in the supplier view.',
  'tx.demo.request': 'Request for this run: {ticket}.',
  'tx.demo.reset.note': 'Reset starts a new request with its own budget. Everything that already crossed stays in the Inspector.',
  'tx.demo.done': 'Every step is done. The Inspector and the limits page stay open for as long as you want them.',
  'tx.demo.supplier.title': 'Verified date: ask as the customer, send as the supplier',
  // ---- Guided demo scene 3: the date changes when the plan slips (task demo-scene3) ----
  // Instructions for the person playing the supplier. {summary}, {hours}, {days}, {key} and {what} come from demo/graph.slip.json and
  // demo/graph.fix.json, the sample plan the seed script creates. They describe that plan and make no claim about delivery.
  'tx.demo.slip.jira':
    'In Jira, create an issue "{summary}" with an original estimate of {hours}h ({days} working days). Link it so that it blocks {key} ("{what}"). It has to sit on the longest chain of work: an issue beside the plan does not change the date.',
  'tx.demo.s.slip':
    'Scene 3, supplier card: {jira} Then press "{check}". The date moves to the next step, with the old one shown beside it, and the customer is not asked again.',

  // ---- Paid plan (task p2-marketplace-billing; docs/plans/p2-marketplace-billing.md §5). UI-GAP: owner reviews the wording.
  // Shown only when the switch `LICENCE_GATING_ENABLED` is on and the site's licence is inactive. It makes no claim about the
  // guarantee: it says what is locked, what is not, and who can change it. No price, plan name or entitlement is written here. ----
  'tx.plan.needed': 'This feature needs a paid plan',
  'tx.plan.commitments':
    'Asking for verified dates and sending them needs a paid plan. Dates already received are still listed here, and nothing else in Veil is affected.',
  'tx.plan.choose': 'A site administrator can choose a plan for this app.',

  // ---- Navigation, page chrome, common (UI-GAP) ----
  'tx.nav.inspector': 'Inspector',
  'tx.nav.partners': 'Partners',
  'tx.nav.policy': 'Policy',
  'tx.nav.schedule': 'Schedule',
  'tx.nav.proves': 'What this proves',
  'tx.nav.demo': 'Guided demo',
  'tx.veil.title': 'Veil',
  'tx.common.loading': 'Loading…',
  'tx.common.error': 'Something did not load: {reason}',
  'tx.common.retry': 'Try again',
  'tx.common.copy': 'Copy',
  'tx.common.none': 'None',
  'tx.common.cancel': 'Cancel',

  // ---- Accessibility (task a11y-qa): names for repeated buttons and tables, and what a screen reader is told as things arrive ----
  // Names, positions and costs only. No new claim: every spoken fact is one the screen already shows (design-doc §21).
  'tx.a11y.tabs': 'Veil sections',
  'tx.a11y.details': 'Details of crossing {n}',
  'tx.a11y.remove': 'Remove {field}',
  'tx.a11y.timeline': 'Everything that crossed, in order. Each row sits under Local or Crossed.',
  'tx.a11y.transcript': 'Questions and decisions, in order',
  'tx.a11y.answer': 'Answer received: {answer}. {cost}.',
  'tx.a11y.question': 'New question from {partner}.',
  'tx.a11y.budget': '{title}: {used}.',
  'tx.panel.budget.low': 'Budget running low.',

  // ---- What this proves and does not prove (content.md §5, owner-approved wording, in this order) ----
  'tx.proves.title': 'What this proves — and what it does not',
  'tx.proves.guarantees': 'What Veil ensures',
  'tx.proves.limits': 'What Veil does not ensure',
  'gs.local': 'The file is read in your browser and is not uploaded.',
  'gs.gated':
    'Only answers to questions that pass the gate leave, and each has a fixed form: yes/no, a range, or a pick from an approved list.',
  'gs.public-noninterference': 'An answer marked "no cost" cannot be affected by Secret or Sealed values.',
  'gs.bounded':
    'Answers about Secret values are limited by your budget. With a budget of {b}, the chance of guessing a Secret value rises by at most a factor of 2^{b}.',
  'gs.sealed': 'Sealed values are never used in any answer.',
  'gs.decision': 'Whether a question is allowed, and what it costs, is decided from the question alone, before your file is looked at.',
  'gs.inspector': 'Everything that crossed is listed in the Inspector.',
  'gs.history': 'A partner who has received a fingerprint of your history can detect any later change to it.',
  'gs.bound': 'A verified date means a workable plan exists, within that many working days, in the tasks the supplier recorded.',
  'gs.agent': 'The agent and any model it uses never receive your file.',
  'gs.limit.labels': 'Protection depends on labels. Anything marked Public can be revealed. Automatic detection can miss things.',
  'gs.limit.low-entropy': 'Short or guessable values are protected only when Sealed.',
  'gs.limit.partners': 'Budgets apply per partner and per ticket.',
  'gs.limit.answers': 'The transcript shows what was asked and answered. It does not prove an answer is correct.',
  'gs.limit.history': 'History shows records were not changed afterwards. It cannot show they were accurate.',
  'gs.limit.views': 'Each partner checks only against the history fingerprints they themselves received.',
  'gs.limit.bound': 'A verified date is not a delivery guarantee. Estimates can be wrong, and the plan covers the tasks that were recorded.',
  // P1 item 3 (task p1-staffed-switch, owner 2026-12-18): this version proves with the staffing-aware circuit. The id keeps its
  // name; the text says what that circuit shows, what it does not, and that a partner's date from an earlier version is weaker.
  'gs.limit.parallel':
    'In this version, the plan behind a verified date uses the recorded assignees: every task starts after its blockers, and no assigned person works on two tasks at once. It does not show that the assignees are right, that unassigned tasks can run alongside other work, or that anyone will work to the plan. A date from a site on an earlier version of Veil assumes tasks can run in parallel.',
  'gs.limit.setup': 'The proof system in this build uses a development setup and is not production-secure.',
  'gs.limit.review': 'Veil has not been independently security-reviewed.',
  'gs.limit.model': 'When an outside model is used, ticket text and answers are sent to it.',
  // Residual channels named by D-30 and design-doc §5.5: said wherever answers are released.
  'gs.limit.withheld': 'A question that is declined or fails is shown as "withheld", and its cost still counts.',
  'gs.limit.timing': 'Answers leave at fixed release times. Which release time an answer used is visible.',

  // ---- Asker display (task p0-asker-display): the agent's conclusion in words, and a partner that always has a name ----
  'tx.panel.diagnosis.fix': 'What to check: {fix}',
  'tx.panel.diagnosis.possible': 'Causes that still fit:',
  'tx.panel.diagnosis.cited': 'The answers it rests on:',
  'tx.panel.diagnosis.unreadable': 'The agent stopped, but its conclusion could not be shown.',
  'tx.insp.partner.fallback': 'your partner',

  // ---- Partner query tools (task p1-rovo-mcp, roadmap P1 item 9): the two sentences the tools add to their replies ----
  // Everything else a tool says reuses approved statements (`gs.limit.*`, `tx.bound.received.none`), so no new claim is made.
  'tx.mcp.check.note':
    "Checked against the standard rules for questions. The data owner's gate decides for real, with its own labels and the budget it has left.",
  'tx.mcp.send.note':
    "The data owner's gate decides whether it may be answered, and what it costs. List the answers to see what came back.",
  // D-249 (owner, 2026-12-19 23:40 IST: "make such that it looks fascinating"). New wording, owner to review: who the question
  // went to and why, and what the message that left held (envelope body: scope and the signed probe, sealed; transport/body.ts).
  'tx.mcp.send.to.named': 'Sent to {partner}.',
  'tx.mcp.send.to.only': 'Sent to {partner}, the only partner paired with this site.',
  'tx.mcp.send.to.demo':
    "Sent to the guided demo's supplier, which is this site itself. Pair a partner site to ask across companies.",
  'tx.mcp.send.crossed':
    'What left this site: one message, sealed for the partner and signed, with the question, its schema, the ticket key and an id. No file and no record.',

  // ---- ui-gaps (B-13, B-19). UI-GAP: all new wording, owner to review. Also changed in place: `tx.set.overrides.note`, which
  // said lowering a label was a second click; a saved change is now lowered by resetting it to the field's own label. ----
  'tx.set.override.reset': 'Reset to default',
  'tx.set.override.undo': 'Undo',
  'tx.set.override.below': '{field} is {label} by default. A change can only raise a label.',
  // Singular forms (B-19): the plural strings read "1 answers" and "1 bits".
  'tx.panel.diagnosis.basis.one': 'Based on 1 answer. {c} of budget used.',
  'tx.panel.budget.received.one': '1 bit received in answers',
  'tx.demo.hint.answers.one': '1 answer received so far.',

  // ---- P2: process record (task p2-process-absence-proofs, docs/plans/p2-process-absence-proofs.md). UI-GAP: all new wording, the
  // owner reviews it. A file the data owner builds from this site's own history and hands to someone. It says what it shows and what
  // it does not, and that Veil neither sends it nor counts it against a budget. It is never called a "proof": that word needs the
  // development-setup line (test/ui/copy.test.ts), and this file is a hash check with no setup. No line says the events are true in
  // Jira, or that anything is known about events outside the stretch. ----
  'tx.nav.process': 'Process record',
  'tx.process.title': 'Process record',
  'tx.process.intro':
    "Build a file that lists a stretch of this site's work history. It shows that a rule held for every event in it. You give the file to whoever needs it. Veil does not send it anywhere.",
  'tx.process.size': 'This history has {n} events, numbered 0 to {last}.',
  'tx.process.size.none': 'This history has no events yet.',
  'tx.process.first': 'First event number',
  'tx.process.last': 'Last event number',
  'tx.process.count': '{n} events in this stretch. A file holds at most {max}.',
  'tx.process.rule': 'Rule',
  'tx.process.rule.needs': 'Every event of one kind has an earlier event of another kind',
  'tx.process.rule.never': 'No event of one kind',
  'tx.process.kind.trigger': 'Every event of this kind',
  'tx.process.kind.needs': 'has an earlier event of this kind',
  'tx.process.same': 'about the same item',
  'tx.process.kind.never': 'Kind with no events',
  'tx.process.type.issue.created': 'Issue created',
  'tx.process.type.issue.transitioned': 'Issue moved to another status',
  'tx.process.type.issue.estimate': 'Estimate or time changed',
  'tx.process.type.issue.link': 'Issue link changed',
  'tx.process.type.approval.added': 'Approval added',
  'tx.process.type.snapshot.schedule': 'Plan saved for a verified date',
  'tx.process.type.key.rotated': 'Signing key changed',
  'tx.process.type.transcript.closed': 'Transcript closed',
  'tx.process.sentence.needs.same': 'Every "{trigger}" event has an earlier "{needs}" event about the same item.',
  'tx.process.sentence.needs.any': 'Every "{trigger}" event has an earlier "{needs}" event.',
  'tx.process.sentence.never': 'There is no "{type}" event.',
  'tx.process.build': 'Build the file',
  'tx.process.bad.range': 'Choose a first and last event number inside this history, with the first not after the last.',
  'tx.process.bad.toomany': 'A file holds at most {max} events. Choose a shorter stretch.',
  'tx.process.bad.rule': 'This rule does not hold for this stretch: event {seq} breaks it. No file was made.',
  'tx.process.bad.log': "This site's stored history does not match its signed fingerprint. No file was made.",
  'tx.process.bad.other': 'No file was made.',
  'tx.process.ready': 'File ready: {n} events, number {from} to {last}.',
  'tx.process.checked':
    "Checked here with this site's own key. Every event below is in the signed history, none is missing from the stretch, and the rule holds.",
  'tx.process.checked.none':
    'No event in this stretch is of the kind the rule is about. So the rule holds without covering any event.',
  'tx.process.checked.failed': 'The file did not pass its own check, so it is not offered. ({why})',
  'tx.process.why.head': "the signed history does not match this site's key",
  'tx.process.why.log': 'the events do not match the signed history',
  'tx.process.why.rule': 'the rule does not hold',
  'tx.process.why.file': 'the file is malformed',
  'tx.process.shown': 'For every event in the stretch, the file shows:',
  'tx.process.f.n': 'its number',
  'tx.process.f.kind': 'its kind',
  'tx.process.f.item': 'the item it is about',
  'tx.process.f.time': 'the time the source gave',
  'tx.process.f.source': "the source's event id",
  'tx.process.f.actor': 'a fingerprint of who did it',
  'tx.process.f.digest': 'a fingerprint of what changed',
  'tx.process.f.salt': 'the random value that seals it',
  'tx.process.hidden': 'It does not show events outside the stretch, field values, names or ticket text.',
  'tx.process.not':
    'It does not show that the events are true in Jira, only that this site wrote them in its history. "Earlier" means earlier in this history, not by the clock.',
  'tx.process.handover':
    'Whoever gets the file sees every event listed here. Veil does not send it, and it is not counted against any budget.',
  'tx.process.ack': 'I understand that whoever gets this file sees every event listed here.',
  'tx.process.col.n': 'No.',
  'tx.process.col.kind': 'Kind',
  'tx.process.col.item': 'Item',
  'tx.process.col.time': 'Time the source gave',
  'tx.process.save': 'Save the file',
  'tx.process.text': 'Show the whole file',

  // ---- P2 evidence-backed completion (task p2-evidence-completion). UI-GAP: claim strings, the owner reviews the wording. ----
  // When a supplier resolves the milestone it sent a date for, its log records the day, and the customer's site checks that
  // record against the log history it already pinned. That shows what the supplier recorded and that the record was not changed
  // afterwards (design-doc §22). It does not show the work was done or delivered: no line below says so, the comment and the track
  // note each repeat the limit, and "not a delivery guarantee" is the only use of that word. None says "proof", "on time" or "kept".
  // Written by the backend as the Jira comment on the customer's linked issue (`src/text.ts`).
  'tx.completion.comment':
    "Veil: the supplier's log records completion of the milestone on {d}. History shows records were not changed afterwards. It cannot show they were accurate. This is not a delivery guarantee.",
  'tx.insp.row.completion': 'Completion date sent',
  // Customer side: the Schedule tab's list of received dates, and the track record.
  'tx.bound.completed': "The supplier's log records completion on {d}.",
  'tx.track.backed.summary': "Completion dates recorded in the supplier's log: {n}. Recorded within the verified date: {k}.",
  'tx.track.row.backed.within':
    "{issue}: verified date of {b} working days ({when}). The supplier's log records completion on {day}, after {taken}.",
  'tx.track.row.backed.late':
    "{issue}: verified date of {b} working days ({when}). The supplier's log records completion on {day}, after {taken}, later than the date.",
  'tx.track.row.backed.early':
    "{issue}: verified date of {b} working days ({when}). The supplier's log records completion on {day}, before this date was verified. Not compared.",
  'tx.track.note.backed':
    "Where the supplier's log records a completion date, that date is used for the row instead of your ticket. The log is the supplier's own record. A verified date is not a delivery guarantee.",
  // Supplier side: what became of the notice, on the Schedule tab beside the sent date.
  'tx.completion.sent': 'Your log records completion on {d}. {partner} was told.',
  'tx.completion.waiting':
    'Your log records completion on {d}. Not sent yet: the budget for this ticket is too small. It is tried again at the next daily check.',
  'tx.completion.late':
    'Your log records completion on {d}. That is outside the {max} days a notice can name, so nothing was sent.',

  // ---- Show one event from your history (task p1-disclosure-wiring, roadmap §2.2 #2, D-65). UI-GAP: all new wording, owner to review. ----
  // What one event reveals: its eight fields, the signed fingerprint of the history it sits in, and a short list of hashes.
  // Not the other events. What it does not show is said beside it: that the event is true in Jira, that no event was left out,
  // and that its time is right (the time is the source's). No line says "proof", "secure" or "safe" (copy.test.ts).
  'tx.nav.history': 'History',
  'tx.hist.title': 'Show one event from your history',
  'tx.hist.lead':
    'Your history lists the Jira events Veil has recorded on this site. You can show one event to a partner or to an auditor. The other events stay hidden.',
  'tx.hist.size': '{n} events recorded.',
  'tx.hist.empty': 'No events recorded yet.',
  'tx.hist.error': 'The history could not load: {reason}',
  'tx.hist.col.n': '#',
  'tx.hist.col.type': 'What happened',
  'tx.hist.col.subject': 'Subject',
  'tx.hist.col.time': 'Time',
  'tx.hist.choose': 'Choose',
  'tx.hist.choose.aria': 'Choose event {n}',
  'tx.hist.chosen': 'Event {n} chosen',
  'tx.hist.more': 'Show older events',
  'tx.hist.type.issue.created': 'Issue created',
  'tx.hist.type.issue.transitioned': 'Issue moved to another status',
  'tx.hist.type.issue.estimate': 'Estimate changed',
  'tx.hist.type.issue.link': 'Link added or changed',
  'tx.hist.type.approval.added': 'Approval added',
  'tx.hist.type.snapshot.schedule': 'Plan recorded',
  'tx.hist.type.key.rotated': 'Signing key changed',
  'tx.hist.type.transcript.closed': 'Transcript closed',
  'tx.hist.reveals.title': 'What the other side will see',
  'tx.hist.reveals.lead':
    'Every field below, the signed fingerprint of your history at {n} events, and a short list of hashes. It does not see any other event.',
  'tx.hist.f.seq': 'Position',
  'tx.hist.f.type': 'What happened',
  'tx.hist.f.subject': 'Subject',
  'tx.hist.f.actor': 'Who did it (a hash, not the account id)',
  'tx.hist.f.time': 'Time the source gave',
  'tx.hist.f.source': 'Source id',
  'tx.hist.f.digest': 'Hash of the changed fields',
  'tx.hist.f.salt': 'Random salt',
  'tx.hist.not':
    'This does not show that the event is true in Jira, that no event was left out, or that its time is right. The time is the one the source gave.',
  'tx.hist.file.button': 'Download as a file for an auditor',
  'tx.hist.file.note': 'Nothing is sent. Whoever you give this file to sees every field above.',
  'tx.hist.file.text': 'File text (copy it if the download is blocked)',
  'tx.hist.check.title': 'Check an event file',
  'tx.hist.check.file': 'Choose an event file',
  'tx.hist.check.note':
    'The check runs in this browser. It tells you whether the event is in the history the file says was signed. It cannot tell you whose history that is.',
  'tx.hist.check.ok': 'This event is in the history that site {org} signed, at {n} events.',
  'tx.hist.check.who': 'Site id {org}. It is the id of the key that signed. Ask the company for its site id and compare.',
  'tx.hist.check.invalid': 'This is not an event file.',
  'tx.hist.check.bad.wrong-key': 'The key in the file does not belong to the site id on its history fingerprint.',
  'tx.hist.check.bad.untrusted-head': 'The signature on the history fingerprint does not match the key in the file.',
  'tx.hist.check.bad.bad-head': 'The history fingerprint in the file is not valid.',
  'tx.hist.check.bad.inclusion-mismatch': 'The hashes in the file were made for a different event or a different history size.',
  'tx.hist.check.bad.bad-leaf': 'The event in the file cannot be read.',
  'tx.hist.check.bad.leaf-not-in-log': 'This event is not in the history the file names.',
  // Showing the chosen event to a paired partner (`log.disclose`, the held commit). This one is a crossing: it costs bits.
  'tx.hist.send.title': 'Show it to a partner',
  'tx.hist.send.lead':
    'The partner receives the event above and the hashes it needs to check it against the history fingerprint it already holds. It sees no other event.',
  'tx.hist.send.ticket': 'Ticket the cost counts against',
  'tx.hist.send.cost':
    'Showing an event costs {c} bits of that ticket\'s budget and of the relationship budget. The cost is the same for every event. It limits how often you show one, not what one event says.',
  'tx.hist.send.button': 'Show this event to the partner',
  'tx.hist.send.done': 'Event {n} was sent. Its row is in the Inspector.',
  'tx.hist.send.failed': 'The event was not sent: {reason}',
  'tx.hist.send.need': 'Choose a partner and enter the ticket key first.',
  // Inspector: one row for an event shown to a partner (sent by this site, or received from the partner).
  'tx.insp.row.disclosure': 'One event shown',
  'tx.insp.drawer.event': 'Event {n}: {type}. Subject {subject}. Time the source gave: {time}. Source id {source}.',
  'tx.insp.drawer.event.sent': 'The partner also holds this event\'s random salt, its hash of the changed fields and the hashed actor. It holds no other event.',
  'tx.insp.drawer.event.ok': 'It is in the history fingerprint you hold for this partner.',
  'tx.insp.drawer.event.bad.default': 'It could not be matched to the history fingerprint you hold for this partner.',
  'tx.insp.drawer.event.bad.inclusion-mismatch': 'It was made for a different version of their history than the one you hold.',
  'tx.insp.drawer.event.bad.leaf-not-in-log': 'It is not in the history fingerprint you hold for this partner.',
  'tx.insp.drawer.event.bad.flagged': 'Checks for this partner are paused.',
  'tx.insp.drawer.event.bad.no-pin': 'You hold no history fingerprint for this partner yet.',

  // ---- Agent Gate over Jira (task p2-agent-gate, roadmap P2). UI-GAP: all new wording, owner to review. Claims stay inside
  // gs.local, gs.gated and gs.sealed: issues are read in this browser; only answers that passed the gate leave, each charged
  // against a budget the owner sets. Summaries, descriptions and comments are Sealed, so no answer can depend on them. ----
  'tx.nav.agentgate': 'Agent Gate',
  'tx.ag.title': 'Let an agent ask about your issues',
  'tx.ag.promise':
    'An outside agent asks small typed questions about your Jira issues. It gets no read access. Your issues are read in this browser, and only answers to approved questions leave.',
  'tx.ag.anchor.title': 'Which issues',
  'tx.ag.anchor.label': 'An issue key from the project to answer about',
  'tx.ag.anchor.note':
    "Questions cover the issues of that issue's project that you can see in Jira. They are read as you, so what you cannot see is not read.",
  'tx.ag.read': 'Read the issues',
  'tx.ag.reading': 'Reading the issues on this device…',
  'tx.ag.read.summary': '{n} issues read. {s} Secret values and {z} Sealed values detected. The issues have not left your browser.',
  'tx.ag.read.truncated': 'The project has more issues than this page reads. Answers cover the first {n}, oldest first.',
  'tx.ag.read.waiting': 'No issues read yet. Questions wait here until you read them.',
  'tx.ag.read.badkey': 'Enter an issue key, such as ABC-12.',
  'tx.ag.read.denied': 'Jira did not let you read these issues, so no question about them can be answered.',
  'tx.ag.read.failed': 'The issues could not be read. Try again.',
  'tx.ag.read.toolarge': 'That project has more issue data than this page can hold. Try a smaller project.',
  'tx.ag.labels': 'Status, priority, type and ages are Public. Assignee and reporter are Secret and cost budget. Summaries, descriptions, comments, labels and custom fields are Sealed: no answer can depend on them.',
  'tx.ag.policy.title': 'Policy for this agent',
  'tx.ag.accept': 'Allow questions under this policy',
  'tx.ag.auto': 'Answer questions that pass the gate as they arrive, while this page is open',
  'tx.ag.inbox.title': 'Questions from the agent',
  'tx.ag.inbox.empty': 'No questions yet. A question asked while this page is closed waits here until it expires.',
  'tx.ag.inbox.needs-issues': 'Read the issues to answer this question.',
  'tx.ag.inbox.needs-policy': 'Allow questions under the policy to answer automatically.',
  // ---- Security follow-up RV-07. UI-GAP: new wording, the owner reviews it. ----
  // Shown instead of a list of verified dates when one partner's Inspector timeline is longer than a screen or tool will read
  // (INSPECTOR_READ_MAX_PAGES pages). It says only that: no date is listed from part of a timeline, so none can look current.
  'tx.timeline.toolong': 'The timeline with this partner is too long to read in full here ({n} rows or more), so no verified date is listed from it.',
  // ---- Signed transcript export and closing an exchange (task transcript-export, design-doc §14.2 and §15). UI-GAP: all new
  // wording, the owner reviews it. The export is signed with the data owner's site key and states where the chain ends. Closing
  // writes one record in each company's history, so a copy cut short can be told from the whole. Nothing here says the entries
  // are true, only that the file is whole, was signed by the company that holds the data, and (when closed) was recorded. ----
  'tx.insp.close': 'Close this exchange',
  'tx.insp.close.note': "Closing writes a record in each company's history: how many entries the exchange has and what the last one is. A copy cut short at the end can then be told from the whole.",
  'tx.insp.close.done': 'Closed at {n} entries. {partner} is sent a notice and records the same ending in its own history.',
  'tx.insp.close.failed': 'The exchange could not be closed: {reason}',
  'tx.insp.state.closed': 'Closed. The closing record is in the signed history of this company.',
  'tx.insp.state.open': 'Not closed. The file below is signed, but entries added later are not in it.',
  'tx.insp.verify.ending.ok': 'It ends where its signed count and last hash say.',
  'tx.insp.verify.ending.bad': 'This export does not end where its signed count and last hash say. It was cut short or extended.',
  'tx.insp.export.signed': 'The file is signed with this company\'s key. The open verifier page checks it, with no Veil site.',
  'tx.bound.export': 'Download verified-date file',
  'tx.bound.export.earlier': 'Download the earlier history fingerprint',
  'tx.bound.export.note': 'The open verifier page checks this file with no Veil site. The earlier fingerprint is optional. It lets the page also check that the history extends the one this site held before the date arrived.',
  'tx.bound.export.failed': 'The file could not be made: {reason}',

  // ---- Agent Gate over Confluence (task p2-agent-gate-confluence, roadmap P2). UI-GAP: all new wording, owner to review. The
  // same claims as the Jira block above (gs.local, gs.gated, gs.sealed): pages are read in this browser; only answers that
  // passed the gate leave, each charged against a budget the owner sets. Titles, page text and labels are Sealed. ----
  'tx.ag.source.label': 'Answer questions about',
  'tx.ag.source.jira': 'Jira issues',
  'tx.ag.source.confluence': 'Confluence pages',
  'tx.ag.cf.title': 'Let an agent ask about your pages',
  'tx.ag.cf.promise':
    'An outside agent asks small typed questions about your Confluence pages. It gets no read access. Your pages are read in this browser, and only answers to approved questions leave.',
  'tx.ag.cf.anchor.title': 'Which pages',
  'tx.ag.cf.anchor.label': 'An issue key to hold the budget for these questions',
  'tx.ag.cf.anchor.note':
    'The issue key names the ticket that holds the budget and the partner for these questions. Questions cover the pages you can see in Confluence, in the space below if you give one. They are read as you, so what you cannot see is not read.',
  'tx.ag.cf.space.label': 'Space ID (optional)',
  'tx.ag.cf.space.note': 'The number Confluence gives a space, not its key. Leave it empty to cover every page you can see on this site.',
  'tx.ag.cf.space.bad': 'A space ID is a number, such as 123456.',
  'tx.ag.cf.read': 'Read the pages',
  'tx.ag.cf.reading': 'Reading the pages on this device…',
  'tx.ag.cf.read.summary': '{n} pages read. {s} Secret values and {z} Sealed values detected. The pages have not left your browser.',
  'tx.ag.cf.read.truncated': 'There are more pages than this page reads. Answers cover the first {n}, oldest first.',
  'tx.ag.cf.read.waiting': 'No pages read yet. Questions wait here until you read them.',
  'tx.ag.cf.read.denied':
    'Confluence did not allow this read. You may not be able to see these pages, or the app may not yet be allowed to read Confluence pages on this site. No question about them can be answered.',
  'tx.ag.cf.read.failed': 'The pages could not be read. Try again.',
  'tx.ag.cf.read.toolarge': 'Those pages hold more data than this page can hold. Give a space ID to read fewer.',
  'tx.ag.cf.labels':
    'Page type, state, ages, version count and whether a page has a parent are Public. Space and author are Secret and cost budget. Titles, page text and labels are Sealed: no answer can depend on them.',
  'tx.ag.cf.inbox.needs-pages': 'Read the pages to answer this question.',

  // ---- English to a question through a model, and cheaper forms after a refusal or a decline (P1 item 11, 2026-12-18). UI-GAP:
  // all new wording, the owner reviews it. A model is asked only when the person presses the button, and the note beside the
  // button says what it is sent before they do. What it sends is the sentence and the schema's own names, labels and approved
  // words (core `buildClaimInput`); the line says no more than that, and no less. A draft is a suggestion the person reads and sends. ----
  'tx.claim.model.ask': 'Ask a model to draft it',
  'tx.claim.model.asking': 'Asking a model',
  'tx.claim.model.note': 'Your words could not be placed without guessing. A model outside Atlassian can try. It is sent your sentence and the names, labels and approved words of the {schema} schema. It is not sent a file or any answer. You read and send the question yourself.',
  'tx.claim.model.drafted': '{provider} drafted this question. It passed the same check as one you write, but it may not ask what you meant. Read it, change it if you need to, then send it yourself.',
  'tx.claim.model.none': 'No model is set up here, so there was no one to ask. Say it another way, or write the question yourself.',
  'tx.claim.model.dropped': 'The reply from {provider} did not give a question that passes the check, so it was dropped. Nothing was sent for you. Say it another way, or write the question yourself.',
  'tx.claim.model.failed': 'A model could not be asked: {reason}',
  'tx.less.after.withheld': 'The customer did not answer this question. A form that costs fewer bits may be easier to answer. Using one fills the question box, and you send it yourself.',
  'tx.less.after.budget': 'This question was refused for lack of budget. A form that costs fewer bits may fit. Using one fills the question box, and you send it yourself.',
  'tx.portal.less.title': 'The same question could cost fewer bits',
  'tx.portal.less.note': 'These are other forms of this question with a smaller answer. Declining this one does not refund its cost. If you decline, {partner} sees it as withheld, and its panel offers these forms to ask instead. Nothing here is sent or changed.',

  // ---- Task proof-rejected-row (owner decision 2026-12-18 on D-138, B-52). UI-GAP: all new wording, the owner reviews it. The row is
  // the customer's own record that its check refused a verified date; the sender is told nothing. The sentence under a row is
  // chosen by the reason code (closed list `ProofRejection`); a code with no sentence of its own gets the default, and the code
  // itself is always shown. None of these says anything is true of the date: they say only what this site did. ----
  'tx.insp.row.proof.rejected': 'Verified date not accepted',
  'tx.insp.proofrej.lead': 'This site checked a verified date it received and did not accept it. No date was recorded and your issue was not changed.',
  'tx.insp.proofrej.silent': 'The sender was not told that it was refused.',
  'tx.insp.proofrej.code': 'Reason code: {code}',
  'tx.insp.proofrej.why.malformed': 'It was not in the form this site expects.',
  'tx.insp.proofrej.why.partner-flagged': 'Checks for this partner are paused.',
  'tx.insp.proofrej.why.not-requested': 'No request for a date on this milestone was open.',
  'tx.insp.proofrej.why.already-answered': 'A date for this request was already held, and this one was not newer.',
  'tx.insp.proofrej.why.too-soon': 'It came too soon after the last date accepted for this request.',
  'tx.insp.proofrej.why.snapshot-older-than-request': 'It is about a plan older than your request.',
  'tx.insp.proofrej.why.snapshot-too-old': 'It is about a plan that is too old.',
  'tx.insp.proofrej.why.proof-does-not-verify': 'The date itself did not pass this site\'s check.',
  'tx.insp.proofrej.why.head': 'Its history fingerprint did not match the one you hold for this partner.',
  'tx.insp.proofrej.why.upstream': 'The sub-supplier date inside it did not pass.',
  'tx.insp.proofrej.why.default': 'One of this site\'s checks on it did not pass.',

  // ---- Task notice-rejected-rows (owner decision 2026-12-18: the same record as above for a completion notice and a closing
  // notice). UI-GAP: all new wording, the owner reviews it. The row is this site's own record that its check did not accept the
  // notice; the sender is told nothing, and the code line and the "not told" line are the ones above, shared. The sentence under a row is
  // chosen by the reason code (closed lists `CompletionNoticeRejection`, `ClosureNoticeRejection`): its own, else its family
  // (head, event, day), else the default. None says anything is true of the work or the sender: they say only what this site did. ----
  'tx.insp.row.completion.rejected': 'Completion notice not accepted',
  'tx.insp.row.closure.rejected': 'Closing notice not accepted',
  'tx.insp.complrej.lead': 'This site checked a completion notice it received and did not accept it. No completion day was recorded and your issue was not changed.',
  'tx.insp.complrej.why.malformed': 'It was not in the form this site expects.',
  'tx.insp.complrej.why.partner-flagged': 'Checks for this partner are paused.',
  'tx.insp.complrej.why.not-answered': 'This site had no plan day on record for this milestone to count from.',
  'tx.insp.complrej.why.already-held': 'A completion notice for this milestone was already held, and this one was not newer.',
  'tx.insp.complrej.why.head': 'Its history fingerprint was not accepted against the one you hold for this partner.',
  'tx.insp.complrej.why.event': 'The event it names could not be matched to the history fingerprint you hold for this partner.',
  'tx.insp.complrej.why.wrong-leaf': 'The event it names is not the completion of this milestone.',
  'tx.insp.complrej.why.day': 'The day it names is not one this site accepts for this milestone.',
  'tx.insp.complrej.why.default': 'One of this site\'s checks on it did not pass.',
  'tx.insp.closrej.lead': 'This site checked a notice that the other company closed an exchange, and did not accept it. No closing record was added to your history.',
  'tx.insp.closrej.why.malformed': 'It was not in the form this site expects.',
  'tx.insp.closrej.why.partner-not-active': 'The connection with this partner is not active.',
  'tx.insp.closrej.why.partner-flagged': 'Checks for this partner are paused.',
  'tx.insp.closrej.why.not-an-exchange': 'This site asked this partner no questions on that ticket.',
  'tx.insp.closrej.why.head': 'Its history fingerprint was not accepted against the one you hold for this partner.',
  'tx.insp.closrej.why.event': 'The closing record it names could not be matched to the history fingerprint you hold for this partner.',
  'tx.insp.closrej.why.wrong-closing-record': 'The closing record it names is not for these entries and this ticket.',
  'tx.insp.closrej.why.default': 'One of this site\'s checks on it did not pass.',

  // P2 other support desks (2026-12-18): the portal's drop box says what else it reads.
  'tx.desk.portal.hint': 'A ticket export from Zendesk, Freshdesk or ServiceNow (JSON, CSV, XML or an Excel file) can be opened here too. Pick its kind of file in the policy first.',

  // ---- Roadmap §2.2 item 10 (open verifier distribution, D-46): there is no hosted copy, so the page is offered as one file. ----
  'tx.verifier.get': 'Download the open verifier page',
  'tx.verifier.get.note': 'One file. Save it and open it from your disk. It checks these files, and a public timestamp when a file carries one.',

  // ---- Least-disclosure request (design-doc §8.2, probe-language §9; owner approval 2026-12-18). UI-GAP: all new wording, the
  // owner reviews it. The data owner asks the asker to send a cheaper form of a question; the asker's panel shows it as a
  // suggestion. The request names a question and one form of it with its cost; it is worked out from the question and the
  // owner's policy, not from the file, and is charged 0 bits. None of these says the request reveals nothing: pressing the
  // button is itself a choice the asker sees, like a decline. ----
  'tx.ask.portal.note': 'These are other forms of this question with a smaller answer. Declining this one does not refund its cost. You can ask {partner} to send the first form instead.',
  'tx.ask.portal.what': 'The request names this question and that form, with its cost. It is worked out from the question and your policy, not from the file. It costs 0 bits.',
  'tx.ask.portal.button': 'Ask for a cheaper form',
  'tx.ask.portal.asking': 'Asking…',
  'tx.ask.portal.sent': 'Asked {partner} to send this instead:',
  'tx.ask.portal.failed': 'The request was not sent: {reason}',
  'tx.ask.panel.title': 'The customer asks for a cheaper form',
  'tx.ask.panel.note': 'The customer asked you to send this form instead. By this site\'s own check it costs no more bits. Using it fills the question box, and you send it yourself. Your first question keeps its cost.',
  'tx.insp.row.cheaper': 'Cheaper form asked for',
  'tx.insp.cheaper.form': 'The form asked for:',
  'tx.insp.cheaper.note': 'The request names a question and one form of it, with no answer and no value. It costs 0 bits. The first question keeps its cost.',
  // Support-desk exports, the agent (task desk-exports, 2026-12-18): which question list the agent asks.
  'tx.desk.agent.kind': 'The agent asks the question list written for {kind}. Change the kind of file under "Ask your own question".',
  'tx.desk.agent.none': 'The agent has no question list for {kind}. Pick another kind of file under "Ask your own question", or write the question yourself.',
  // ---- P1 item 3: dates proved with the staffing-aware circuit (task p1-staffed-switch, owner approval 2026-12-18). UI-GAP:
  // claim strings, the owner reviews them. A date says what its own circuit shows, chosen by the id of the key its proof names
  // (`circuitOfId`): a date from the parallel circuit keeps `tx.bound.parallel` and `tx.bound.comment`. What the staffed
  // circuit shows: a feasible plan exists, consistent with the recorded plan and its assignees, in which every task starts
  // after its blockers and no named person works on two tasks at once, finishing within the bound. What it does not show is
  // `tx.bound.staffed.not`, and it travels with every staffed date. The comment repeats both lines and the setup line
  // unshortened (§22 rule 5); test/ui/copy.test.ts keeps them identical. ----
  'tx.bound.staffed':
    'The plan behind the date uses the recorded assignees. Every task starts after its blockers, and no assigned person works on two tasks at once.',
  'tx.bound.staffed.not':
    'It does not show that the assignees are right, that unassigned tasks can run alongside other work, or that anyone will work to the plan.',
  'tx.bound.comment.staffed':
    'Veil: the supplier proved that a feasible plan reaches the milestone within {b} working days, using its plan as of {d}. The plan behind the date uses the recorded assignees. Every task starts after its blockers, and no assigned person works on two tasks at once. It does not show that the assignees are right, that unassigned tasks can run alongside other work, or that anyone will work to the plan. This is not a delivery guarantee. Development setup — not production-secure.',
  'tx.bound.comment.changed.staffed':
    'Veil: the supplier proved that a feasible plan reaches the milestone within {b} working days (was within {old}), using its plan as of {d}. The plan behind the date uses the recorded assignees. Every task starts after its blockers, and no assigned person works on two tasks at once. It does not show that the assignees are right, that unassigned tasks can run alongside other work, or that anyone will work to the plan. This is not a delivery guarantee. Development setup — not production-secure.',
  // The supplier's "With staffing" card and what-if card when this site's dates are made from the staffed figure.
  'tx.staff.local.staffed':
    'Worked out on this device from your recorded plan. This is how the dates you send are counted; only the step leaves, and only when you send one.',
  'tx.whatif.unstaffed':
    'That counts one person on one task at a time, and is one feasible schedule, not necessarily the shortest. Without counting people: {before} now, {after} with this scenario.',
  // Live check 2, bug 2 (task fix-latency-withheld, 2026-12-18): the Inspector row for a charged question whose answer was
  // withheld (D-30). It was shown as "Question refused"; the gate allowed it, and no answer was sent.
  'tx.insp.row.withheld': 'Answer withheld',
  // Inspector fixes after the live check (2026-12-18, live-check bug 6): the asking side's own question rows.
  'tx.insp.row.probe.sent': 'Question sent',
  'tx.insp.row.answer.received': 'Answer received',
  // Live check 3 (2026-12-19), task fix-live3, N3: the vendor's panel for a question the customer refused when the rule is not
  // known on this site (D-58; another partner's ticket, the budget). It read "Withheld ... Its cost still counts."; a refusal
  // charges nothing (I-2).
  'tx.panel.refused.unnamed': "The customer's side refused this question. A refused question costs nothing.",
  // Task fix-live3, N1: the Inspector drawer finds a row's question with no ticket filter, and on the asking side.
  'tx.insp.drawer.ticket': 'Ticket {key}',
  'tx.insp.drawer.sent': 'Question, exactly as this site sent it',
  // Task fix-live3, N5: the customer's policy card before consent is given (it is remembered per request in this browser).
  'tx.portal.policy.press': 'Automatic answers start when you press "Allow questions under this policy".',
  // Task fix-live3, N4: removing a partner (Partners tab), its Inspector row, and the customer's refused-question hint.
  'tx.pair.remove': 'Remove partner',
  'tx.pair.remove.confirm': 'Press again to remove it for good. It can then send nothing, and another partner can ask about its tickets.',
  'tx.insp.row.removed': 'Partner removed by this site',
  'tx.portal.bound': 'This request answers {partner} only. A Veil administrator can remove that partner under Partners.',
} as const satisfies Record<string, string>;

export type CopyId = keyof typeof COPY;

/** The `gs.*` ids shown on the "what this proves" page, in the order of content.md §5. */
export const GUARANTEE_IDS = [
  'gs.local',
  'gs.gated',
  'gs.public-noninterference',
  'gs.bounded',
  'gs.sealed',
  'gs.decision',
  'gs.inspector',
  'gs.history',
  'gs.bound',
  'gs.agent',
] as const satisfies readonly CopyId[];

export const LIMIT_IDS = [
  'gs.limit.labels',
  'gs.limit.low-entropy',
  'gs.limit.partners',
  'gs.limit.answers',
  'gs.limit.history',
  'gs.limit.views',
  'gs.limit.bound',
  'gs.limit.parallel',
  'gs.limit.setup',
  'gs.limit.review',
  'gs.limit.model',
  'gs.limit.withheld',
  'gs.limit.timing',
] as const satisfies readonly CopyId[];

export type CopyVars = Readonly<Record<string, string | number>>;

/** Fill a string's {placeholders}. A placeholder with no value is left visible, so a gap shows. */
function fill(text: string, vars?: CopyVars): string {
  if (vars === undefined) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const v = vars[name];
    return v === undefined ? whole : String(v);
  });
}

/** Look up a string and fill its {placeholders}. */
export function t(id: CopyId, vars?: CopyVars): string {
  return fill(COPY[id], vars);
}

/**
 * Strings that only the Veil page draws. They are kept out of `COPY` because `COPY` is one object, so every string in it ships
 * in the issue panel's first download, and the panel is at its budget (scripts/check-bundles.mjs, D-243). Read with `tPage`.
 * The panel never imports `tPage`, so it leaves this object out at build time. Reviewed like every other string: the copy
 * tests read it too. New Veil-page-only wording goes here, not in `COPY`, until the panel's budget is re-measured.
 */
export const PAGE_COPY = {
  // 2026-12-19 (owner approved, 14:00 IST): a display name for a paired site. It is a label on this site only, not an identity (I-7).
  'tx.pair.name.label': 'Display name',
  'tx.pair.name.save': 'Save name',
  'tx.pair.name.hint': 'Shown on this site only. Veil does not check it; the fingerprint is what identifies a partner.',
  'tx.pair.name.saved': 'Name saved. Other screens on this site use it now.',
  'tx.pair.name.cleared': 'Name cleared.',
  // A name with the short id beside it, where a reader needs the identity and not only the label (pickers, Inspector, export).
  'tx.partner.withId': '{name} ({id})',
} as const satisfies Record<string, string>;

export type PageCopyId = keyof typeof PAGE_COPY;

/** Look up a Veil-page string and fill its {placeholders}. */
export function tPage(id: PageCopyId, vars?: CopyVars): string {
  return fill(PAGE_COPY[id], vars);
}

/**
 * The open verifier page's strings (`verifier/`). They are reviewed here with every other string, but kept out of `COPY` so the
 * three app bundles, which never show them, leave them out at build time (perf: about 2 kB gzip per bundle). Only `tAny`
 * reads this object, and only the verifier page imports `tAny`.
 */
export const VERIFIER_COPY = {
  // ---- Open verifier (task p1-open-verifier, roadmap §2.2 #10). UI-GAP: all new wording, the owner reviews it. ----
  // A static page anyone can open offline (`verifier/`). It says what it checked and what it did not, and no more. A transcript
  // chain shows that the entries agree with each other; entries carry no signature in this version, so the page says that a
  // rewritten chain would pass. A verified date is worded as everywhere else (`tx.bound.comment` or, for a date from the
  // staffed circuit, `tx.bound.comment.staffed`: each carries its own circuit's lines and the delivery and setup lines), and
  // the limits reuse `gs.limit.*`. A public timestamp is described as D-14 does: the
  // history fingerprint existed by the service's time, nothing about what other partners were shown.
  'tx.verifier.title': 'Check a Veil file',
  'tx.verifier.intro': 'This page checks files in your browser. It makes no network requests, so you can save it and open it offline.',
  'tx.verifier.sample': 'Try the sample files',
  'tx.verifier.sample.note': 'The samples were made on a test site. Development setup — not production-secure.',
  'tx.verifier.reading': 'Checking…',
  'tx.verifier.read.failed': 'This file could not be read.',
  'tx.verifier.transcript.title': 'Transcript file',
  'tx.verifier.transcript.pick': 'Choose a transcript file (.json)',
  'tx.verifier.transcript.ok': 'The hash chain is intact: {n} entries, {r} released and {f} refused.',
  'tx.verifier.transcript.hash': 'Final hash: {h}. Compare it with the last hash shown in the Inspector.',
  'tx.verifier.transcript.bad': 'The hash chain breaks at entry {n}. That entry was changed or moved, or an entry before it was removed.',
  'tx.verifier.transcript.invalid': 'This is not a Veil transcript file.',
  'tx.verifier.date.title': 'Verified-date file',
  'tx.verifier.date.pick': 'Choose a verified-date file (.json)',
  'tx.verifier.earlier.pick': 'Optional: a history fingerprint you already hold (.json)',
  'tx.verifier.earlier.invalid': 'That file is not a history fingerprint, so it was not used.',
  'tx.verifier.date.ok': 'Every check that could be made passed.',
  'tx.verifier.date.bad': 'This file did not pass. It does not show a verified date.',
  'tx.verifier.date.ids': 'Company id {org}. History of {n} entries. Milestone reference {ref}.',
  'tx.verifier.date.anchor': 'A public timestamp matches this history fingerprint: it existed by {at}, by the clock of {service} (receipt {ref}). The receipt itself was not looked up.',
  'tx.verifier.date.sub': 'Sub-supplier company id {org}.',
  'tx.verifier.check.file': 'The file is a verified-date file',
  'tx.verifier.check.key': 'The signing key belongs to the company id in the file',
  'tx.verifier.check.signature': 'The history fingerprint is signed by that key',
  'tx.verifier.check.inclusion': 'The plan entry is part of that history',
  'tx.verifier.check.commitment': 'That entry is a plan snapshot, and it is the plan the date is about',
  'tx.verifier.check.step': 'The date is one of the fixed steps, and the one the file states',
  'tx.verifier.check.circuit': 'The date was made for one of the verification keys this page holds',
  'tx.verifier.check.proof': 'The date check passes against that verification key',
  'tx.verifier.check.history': 'The history extends the fingerprint you hold',
  'tx.verifier.check.anchor': 'A public timestamp matches the history fingerprint',
  'tx.verifier.check.chain': "The sub-supplier date is from another company and not later than the supplier's",
  'tx.verifier.check.sub': 'Sub-supplier: {check}',
  'tx.verifier.status.pass': 'Passed',
  'tx.verifier.status.fail': 'Failed',
  'tx.verifier.status.skipped': 'Not checked',
  'tx.verifier.reason': 'Reason: {reason}',
  'tx.verifier.yes.title': 'What this page checks',
  'tx.verifier.yes.chain': "Transcript: each entry's hash covers its content and the entry before it.",
  'tx.verifier.yes.signed': 'Verified date: the history fingerprint is signed by the key the company id names.',
  'tx.verifier.yes.inclusion': 'Verified date: the plan entry is part of that history, and the date is the one the file states.',
  'tx.verifier.yes.pairing': 'Verified date: the date check passes against the verification key it names, one of two built into this page.',
  'tx.verifier.yes.optional': 'If you give them: the history extends one you hold, and a public timestamp matches it.',
  // Task p1-staffed-switch: one key per kind of date (parallel, staffed); a date names the one it was made for.
  'tx.verifier.key':
    'Fingerprints of the verification keys built into this page. For dates that assume tasks can run in parallel: {parallel}. For dates that count assigned people: {staffed}. Compare them with the ones in the Veil source.',
  'tx.verifier.no.title': 'What this page does not check',
  'tx.verifier.no.rebuilt': 'An older transcript file has no signature. Anyone who can rewrite every entry can rebuild a chain that passes.',
  'tx.verifier.no.complete': 'An older transcript file cut short at the end still passes. A signed one states its length and last hash, and a closed one is also recorded in the owner\'s history.',
  'tx.verifier.no.true': 'Whether answers or recorded tasks are true. A transcript shows what was asked and answered, and the history shows what the tracker said.',
  'tx.verifier.no.fresh': 'Whether the date is recent, or answers a question you asked. The receiving site checks that.',
  'tx.verifier.no.views': 'Whether other partners were shown the same history. Each partner checks only the fingerprints it received.',
  'tx.verifier.no.timestamp': 'A public timestamp is compared with the history fingerprint only. The timestamp service is not asked.',
  'tx.verifier.transcript.signed.ok': 'The transcript is whole and signed: {n} entries, {r} released and {f} refused.',
  'tx.verifier.transcript.signed.bad': 'This transcript did not pass. It does not show a whole, signed exchange.',
  'tx.verifier.transcript.signed.who': 'Signed at {at} by company id {owner}, for company id {partner}. Ticket {scope}.',
  'tx.verifier.transcript.closed': 'The exchange is closed: the history of the company holds a closing record for exactly these entries.',
  'tx.verifier.transcript.open': 'The exchange is not closed. The file shows where the chain ended when it was signed, not that nothing was added later.',
  'tx.verifier.transcript.unsigned': 'This file has no signature. It shows that the entries chain together, not who wrote the file or whether it was cut short.',
  'tx.verifier.tcheck.chain': 'Each entry follows from the one before it',
  'tx.verifier.tcheck.ending': 'The chain ends where the signed count and last hash say',
  'tx.verifier.tcheck.key': 'The signing key belongs to the company id in the file',
  'tx.verifier.tcheck.signature': 'The signature covers the two companies, the ticket, the length and the last hash',
  'tx.verifier.tcheck.closed-head': 'The history fingerprint holding the closing record is signed by the same key',
  'tx.verifier.tcheck.closed-inclusion': 'The closing record is part of that history',
  'tx.verifier.tcheck.closed-leaf': 'The closing record names exactly these entries and this ticket',
  'tx.verifier.yes.transcript': 'Signed transcript: the signature is from the key the company id names, and covers both companies, the ticket, the length and the last hash.',
  'tx.verifier.yes.closed': "Closed transcript: the closing record is part of the owner's signed history and names exactly these entries.",
  'tx.verifier.no.close': "A closing record shows that the data owner recorded this ending. The other company's own history holds its record, and it is not in this file.",
  // Roadmap §2.2 item 10 (public anchoring): the page reads a timestamp receipt that travels with a file. It says what the receipt
  // names and what the page did not check; it never says more than "existed by this time" (D-14, D-91).
  'tx.verifier.tcheck.closed-anchor': 'A public timestamp, when the file has one, matches the history fingerprint that holds the closing record',
  'tx.verifier.receipt.read': 'The receipt in the file was read. It names this fingerprint, this time and this serial number. This page did not check the signature of the timestamp service on it.',
  'tx.verifier.receipt.save': 'Save the receipt (.tsr)',
  'tx.verifier.receipt.how': 'To check the signature of {service} yourself, save the receipt. Get the certificate file (cacert.pem) from the service\'s own site. Then run this where openssl is installed:',
  'tx.verifier.receipt.cmd': 'openssl ts -verify -in veil-receipt.tsr -digest {digest} -CAfile cacert.pem',
  'tx.verifier.yes.receipt': 'A public timestamp that comes with its receipt: the receipt names the same fingerprint, time and serial number as the file.',
  'tx.verifier.no.receiptsig': "A receipt is read here, not verified. This page does not check the timestamp service's own signature; the openssl command shown with a receipt does.",
} as const satisfies Record<string, string>;

export type VerifierCopyId = keyof typeof VERIFIER_COPY;
export type AnyCopyId = CopyId | VerifierCopyId;

/** `t` for the open verifier page, which shows its own strings and some of the app's (the limits, a verified date). */
export function tAny(id: AnyCopyId, vars?: CopyVars): string {
  return fill(Object.hasOwn(VERIFIER_COPY, id) ? VERIFIER_COPY[id as VerifierCopyId] : COPY[id as CopyId], vars);
}
