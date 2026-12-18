// Reading one of the customer's own tickets from the browser, as the signed-in user, for the track record. A person who
// cannot open a ticket in Jira gets nothing here either (it is `unreadable`), and what is read never leaves the page:
// it is compared with dates this site already holds and shown to the same person.
import { requestJira } from '@forge/bridge';
import { ticketFromIssue } from './track-record';
import type { ReadTicket } from './track-record';

// An issue key as Jira writes it. The key comes from a stored row, so it is checked before it goes into a path.
const ISSUE_KEY = /^[A-Za-z][A-Za-z0-9_]*-[1-9][0-9]*$/;

export const forgeReadTicket: ReadTicket = async (issueKey) => {
  if (!ISSUE_KEY.test(issueKey)) return { kind: 'unreadable' };
  try {
    // VERIFY IN FORGE (U-04): `requestJira` from @forge/bridge reads as the signed-in user, needs no scope beyond the
    // `read:jira-work` already in manifest.yml, and `resolutiondate` is null for an unresolved issue.
    const res = await requestJira(`/rest/api/3/issue/${issueKey}?fields=resolutiondate`);
    if (!res.ok) return { kind: 'unreadable' };
    const body: unknown = await res.json();
    return ticketFromIssue(body);
  } catch {
    return { kind: 'unreadable' };
  }
};
