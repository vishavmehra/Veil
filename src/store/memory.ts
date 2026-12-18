// In-memory stand-ins for the platform adapters, for tests (testing.md §10.2: fake storage). Same interfaces as
// `kvs.ts`, `secrets.ts` and `platform.ts`; nothing here is imported by the Forge entry point.
import type { GraphDocument } from '@veil/core';
import type { GraphPort } from './graph';
import type { SetOptions, Store } from './kvs';
import type { Http, HttpResult, IssueFacts, JiraPort, Platform } from './platform';
import type { SecretStore } from './secrets';

/** Records every write, so tests can assert the order of steps (P-14) without spying on internals. */
export interface WriteLog {
  op: 'set' | 'create' | 'delete';
  key: string;
}

export class MemoryStore implements Store {
  readonly data = new Map<string, { value: string; expiresAt: number | undefined }>();
  readonly writes: WriteLog[] = [];
  /** Test hook: the clock used for expiry. */
  nowMs = (): number => Date.now();
  /** Test hook: make a write to a matching key throw. */
  failOn: ((key: string) => boolean) | undefined;

  private live(key: string): { value: string; expiresAt: number | undefined } | undefined {
    const e = this.data.get(key);
    if (e === undefined) return undefined;
    if (e.expiresAt !== undefined && e.expiresAt <= this.nowMs()) {
      this.data.delete(key);
      return undefined;
    }
    return e;
  }

  private put(key: string, value: unknown, opts?: SetOptions): void {
    if (this.failOn?.(key) === true) throw new Error(`memory store: injected failure for ${key}`);
    const text = JSON.stringify(value);
    if (text === undefined) throw new TypeError('memory store: value is not JSON');
    this.data.set(key, {
      value: text,
      expiresAt: opts?.ttlSeconds === undefined ? undefined : this.nowMs() + opts.ttlSeconds * 1000,
    });
  }

  async get<T>(key: string): Promise<T | undefined> {
    const e = this.live(key);
    return e === undefined ? undefined : (JSON.parse(e.value) as T);
  }

  async set(key: string, value: unknown, opts?: SetOptions): Promise<void> {
    this.put(key, value, opts);
    this.writes.push({ op: 'set', key });
  }

  async createIfAbsent(key: string, value: unknown, opts?: SetOptions): Promise<boolean> {
    if (this.live(key) !== undefined) return false;
    this.put(key, value, opts);
    this.writes.push({ op: 'create', key });
    return true;
  }

  async delete(key: string): Promise<void> {
    this.data.delete(key);
    this.writes.push({ op: 'delete', key });
  }

  async list<T>(prefix: string): Promise<{ key: string; value: T }[]> {
    const out: { key: string; value: T }[] = [];
    for (const key of [...this.data.keys()].sort()) {
      if (!key.startsWith(prefix) || this.live(key) === undefined) continue;
      out.push({ key, value: JSON.parse((this.data.get(key) as { value: string }).value) as T });
    }
    return out;
  }

  /** Keys written since `from`, in order, for order assertions. */
  keysSince(from: number): string[] {
    return this.writes.slice(from).map((w) => w.key);
  }
}

/** Secrets over a separate store, so a test cannot confuse the two. */
export function memorySecrets(): SecretStore {
  const s = new MemoryStore();
  return {
    get: (n) => s.get<string>(n),
    set: (n, v, o) => s.set(n, v, o),
    createIfAbsent: (n, v, o) => s.createIfAbsent(n, v, o),
    delete: (n) => s.delete(n),
  };
}

export interface SentRequest {
  method: 'GET' | 'POST';
  url: string;
  body: string | undefined;
  headers: Record<string, string> | undefined;
}

/** Scripted HTTP: tests set `responder`; every request is recorded. */
export class FakeHttp implements Http {
  readonly sent: SentRequest[] = [];
  responder: (req: SentRequest) => HttpResult | Promise<HttpResult> = () => ({ status: 200, text: '' });

  async get(url: string): Promise<HttpResult> {
    const req: SentRequest = { method: 'GET', url, body: undefined, headers: undefined };
    this.sent.push(req);
    return this.responder(req);
  }

  async post(url: string, body: string, headers?: Record<string, string>): Promise<HttpResult> {
    const req: SentRequest = { method: 'POST', url, body, headers };
    this.sent.push(req);
    return this.responder(req);
  }
}

export class FakeJira implements JiraPort {
  issues = new Map<string, IssueFacts>();
  /** Keys the invoking user may not browse: an `asUser` read of one answers like Jira does (not found). */
  hiddenFromUser = new Set<string>();
  /** Every issue read, with whose permissions it ran under. */
  reads: { key: string; as: 'app' | 'user' }[] = [];
  admin = true;
  comments: { key: string; text: string }[] = [];
  async getIssue(key: string, as: 'app' | 'user' = 'app'): Promise<IssueFacts | undefined> {
    this.reads.push({ key, as });
    if (as === 'user' && this.hiddenFromUser.has(key)) return undefined;
    return this.issues.get(key);
  }
  async isAdmin(): Promise<boolean> {
    return this.admin;
  }
  async addComment(key: string, text: string): Promise<void> {
    this.comments.push({ key, text });
  }
}

export type FakePlatform = Platform & { http: FakeHttp; jira: FakeJira };

export function fakePlatform(
  inboundUrl = 'https://self.webtrigger.atlassian.app/public/self-token',
): FakePlatform {
  const http = new FakeHttp();
  // The domain lookup is a plain GET through the scripted HTTP; a test deletes the member to play a site without egress.
  return { http, jira: new FakeJira(), inboundUrl: async () => inboundUrl, fetchIdentityFile: (url) => http.get(url) };
}

/** Teamwork Graph stand-in: records every object it is given. Set `failWith` to make the next writes throw. */
export class FakeGraph implements GraphPort {
  site: string | undefined = 'https://fake.atlassian.net';
  failWith: Error | undefined;
  readonly written: { connectionId: string; object: GraphDocument }[] = [];
  async siteUrl(): Promise<string | undefined> {
    return this.site;
  }
  async putObject(connectionId: string, object: GraphDocument): Promise<void> {
    if (this.failWith !== undefined) throw this.failWith;
    this.written.push({ connectionId, object });
  }
}
