// The one place the Agent Gate Confluence reader meets the Forge bridge: `requestConfluence` as the signed-in person. The
// caller hands over a path only, so this can read and nothing else (no method, body or headers of ours reach Confluence).
import { requestConfluence } from '@forge/bridge';
import type { TrackerRequest } from './jira-source';

// VERIFY IN FORGE (U-04): `requestConfluence` from @forge/bridge (7.5.1 types it; the docs say Custom UI may call it directly
// as the current user since bridge 2.0) answers `/wiki/api/v2/pages` with `read:page:confluence`, which the manifest asks for.
// A site admin must approve that scope (`forge install --upgrade`) before it works; until then Confluence answers 403 and
// the tab says so. A person who cannot open a page in Confluence does not get it here either.
export const forgeRequestConfluence: TrackerRequest = (path) => requestConfluence(path);
