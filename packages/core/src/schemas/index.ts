import type { Schema } from '../types/labels';
import { CONFLUENCE_PAGES_SCHEMA } from './confluence-pages.schema';
import { FRESHDESK_TICKETS_SCHEMA } from './freshdesk-tickets.schema';
import { HAR_SCHEMA } from './har.schema';
import { JIRA_ISSUES_SCHEMA } from './jira-issues.schema';
import { LINES_SCHEMA } from './lines.schema';
import { SERVICENOW_INCIDENTS_SCHEMA } from './servicenow-incidents.schema';
import { ZENDESK_TICKETS_SCHEMA } from './zendesk-tickets.schema';

export {
  CONFLUENCE_PAGES_SCHEMA,
  FRESHDESK_TICKETS_SCHEMA,
  HAR_SCHEMA,
  JIRA_ISSUES_SCHEMA,
  LINES_SCHEMA,
  SERVICENOW_INCIDENTS_SCHEMA,
  ZENDESK_TICKETS_SCHEMA,
};
export { DESK_SCHEMA_IDS } from './desk';
export { AGE_DICTIONARY, TRACKER_SCHEMA_IDS } from './tracker';

/** Every schema Veil knows, by id. A probe names its schema by id; unknown ids are refused by the caller. */
export const SCHEMAS: Readonly<Record<string, Schema>> = {
  [HAR_SCHEMA.id]: HAR_SCHEMA,
  [LINES_SCHEMA.id]: LINES_SCHEMA,
  [JIRA_ISSUES_SCHEMA.id]: JIRA_ISSUES_SCHEMA,
  [CONFLUENCE_PAGES_SCHEMA.id]: CONFLUENCE_PAGES_SCHEMA,
  [ZENDESK_TICKETS_SCHEMA.id]: ZENDESK_TICKETS_SCHEMA,
  [FRESHDESK_TICKETS_SCHEMA.id]: FRESHDESK_TICKETS_SCHEMA,
  [SERVICENOW_INCIDENTS_SCHEMA.id]: SERVICENOW_INCIDENTS_SCHEMA,
};
