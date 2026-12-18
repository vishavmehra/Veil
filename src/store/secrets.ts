// Forge secret store adapter (technical-doc §7.2: `keys:sign`, `keys:seal`). The only file allowed to hold keys; the
// lint wall keeps it out of every browser bundle (constraints §12.1, I-8). Values are strings; callers encode JSON.
import { kvs } from '@forge/kvs';
import type { SetOptions } from './kvs';

export interface SecretStore {
  get(name: string): Promise<string | undefined>;
  set(name: string, value: string, opts?: SetOptions): Promise<void>;
  /** Writes only if the name is unused. True if this call created it (two first calls must not make two keys). */
  createIfAbsent(name: string, value: string, opts?: SetOptions): Promise<boolean>;
  delete(name: string): Promise<void>;
}

const ttl = (opts?: SetOptions) =>
  opts?.ttlSeconds === undefined ? {} : { ttl: { value: opts.ttlSeconds, unit: 'SECONDS' as const } };

export function forgeSecrets(): SecretStore {
  return {
    // VERIFY IN FORGE: `kvs.getSecret` / `setSecret` / `deleteSecret` (spikes/u03-webtrigger/RESULTS.md, kvs-api-secret page).
    // The app can read its own secrets back, so a stolen function equals stolen keys; there is no hardware-backed signing.
    get: (name) => kvs.getSecret<string>(name),
    set: (name, value, opts) => kvs.setSecret(name, value, ttl(opts)),
    async createIfAbsent(name, value, opts) {
      try {
        // VERIFY IN FORGE: `setSecret` accepts `keyPolicy: 'FAIL_IF_EXISTS'` as `set` does. If false: the first request
        // after install creates the keys under a single writer (the owner opens the Veil page once).
        await kvs.setSecret(name, value, { keyPolicy: 'FAIL_IF_EXISTS', ...ttl(opts) });
        return true;
      } catch (e) {
        if ((await kvs.getSecret(name)) !== undefined) return false;
        throw e;
      }
    },
    delete: (name) => kvs.deleteSecret(name),
  };
}
