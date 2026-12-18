// The one place the Agent Gate reader meets the Forge bridge: `requestJira` as the signed-in person. The caller hands
// over a path only, so this can read and nothing else (no method, body or headers of ours reach Jira).
import { requestJira } from '@forge/bridge';
import type { TrackerRequest } from './jira-source';

// VERIFY IN FORGE (U-04): `requestJira` from @forge/bridge reads as the signed-in user and needs no scope beyond the
// `read:jira-work` already in manifest.yml; a person who cannot open an issue in Jira does not get it here either.
export const forgeRequestJira: TrackerRequest = (path) => requestJira(path);
