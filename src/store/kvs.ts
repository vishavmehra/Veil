// Platform storage adapter (technical-doc §7.2, D-45). The only file that imports `@forge/kvs` for ordinary values.
// No logic here (architecture §4.4): get, set, create-if-absent, delete, list by prefix. Everything above talks to the
// `Store` interface, so the in-memory fake in `memory.ts` can stand in for the platform in tests.
import { kvs, WhereConditions } from '@forge/kvs';

export interface SetOptions {
  /** Whole seconds until the platform deletes the value. */
  ttlSeconds?: number;
}

export interface Store {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown, opts?: SetOptions): Promise<void>;
  /** Writes only if the key does not exist. True if this call created it. The claim primitive of D-45. */
  createIfAbsent(key: string, value: unknown, opts?: SetOptions): Promise<boolean>;
  delete(key: string): Promise<void>;
  /** Every entry whose key starts with `prefix`, all pages, in no promised order. */
  list<T>(prefix: string): Promise<{ key: string; value: T }[]>;
}

const ttl = (opts?: SetOptions) =>
  opts?.ttlSeconds === undefined ? {} : { ttl: { value: opts.ttlSeconds, unit: 'SECONDS' as const } };

const PAGE = 100;

export function forgeStore(): Store {
  return {
    // VERIFY IN FORGE: `kvs.get` resolves to undefined for a missing key (the package maps KEY_NOT_FOUND to undefined).
    get: <T>(key: string) => kvs.get<T>(key),

    // VERIFY IN FORGE: `ttl: { value, unit: 'SECONDS' }` on set. If false: drop `ttl` and expire by comparing a stored time.
    set: (key, value, opts) => kvs.set(key, value, ttl(opts)),

    async createIfAbsent(key, value, opts) {
      try {
        // VERIFY IN FORGE (U-05): `keyPolicy: 'FAIL_IF_EXISTS'` rejects when the key exists, and is atomic across
        // 20 parallel writers. If false: use the single-consumer queue of technical-doc §12 U-05.
        await kvs.set(key, value, { keyPolicy: 'FAIL_IF_EXISTS', ...ttl(opts) });
        return true;
      } catch (e) {
        // The failure shape of FAIL_IF_EXISTS is undocumented (spikes/u03-webtrigger/RESULTS.md). Whatever the error
        // was, a key that now exists means we lost the race; a key that does not exist means a real failure.
        if ((await kvs.get(key)) !== undefined) return false;
        throw e;
      }
    },

    delete: (key) => kvs.delete(key),

    async list<T>(prefix: string) {
      const out: { key: string; value: T }[] = [];
      let cursor: string | undefined;
      do {
        // VERIFY IN FORGE: `where('key', beginsWith(prefix))` with `limit` and `cursor` paging, as typed in @forge/kvs 2.1.5.
        let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(PAGE);
        if (cursor !== undefined) q = q.cursor(cursor);
        const page = await q.getMany<T>();
        for (const r of page.results) out.push({ key: r.key, value: r.value });
        cursor = page.nextCursor;
      } while (cursor !== undefined);
      return out;
    },
  };
}
