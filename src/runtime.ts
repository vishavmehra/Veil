// Production wiring: the real platform adapters behind the `Deps` interface. The only place that builds them.
import { graph } from '@forge/teamwork-graph';
import { randomBytes } from '@veil/crypto';
import type { Deps } from './deps';
import { graphPortFrom } from './store/graph';
import { verifyGroth16Snarkjs } from './store/groth16';
import { forgeStore } from './store/kvs';
import { forgePlatform, jiraSiteUrl } from './store/platform';
import { forgeSecrets } from './store/secrets';
import { loadVkeyFromBundle } from './store/vkey';
import { withLoopback } from './transport/loopback';
import { handleInboundGuarded } from './webtrigger/guard';

export function prodDeps(): Deps {
  // The guided demo's loopback partner is delivered to in-process, by the same handler the web trigger runs (D-51).
  return withLoopback(rawDeps(), handleInboundGuarded);
}

function rawDeps(): Deps {
  return {
    store: forgeStore(),
    secrets: forgeSecrets(),
    platform: forgePlatform(),
    // Teamwork Graph (roadmap P1 item 5). Present in every build; inert until an administrator connects the app
    // (`src/graph/publish.ts` skips while no connection id is stored), and a failed write never fails a proof.
    graph: graphPortFrom(graph, jiraSiteUrl),
    now: () => Date.now(),
    rand: randomBytes,
    env: (name) => {
      const v = process.env[name];
      return v === undefined || v === '' ? undefined : v;
    },
    // Forge logs are a channel (constraints §5): callers pass ids, counts and rule names only.
    log: (event, meta) => console.log(JSON.stringify({ event, ...meta })),
    loadVkey: loadVkeyFromBundle,
    verifyGroth16: verifyGroth16Snarkjs,
  };
}
