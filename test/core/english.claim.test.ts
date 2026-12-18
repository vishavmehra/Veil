// English to a draft question (roadmap §2.2 #11). The draft is built only from what the schema names, whole numbers and
// header names read out of the English, so nothing the person types can become probe syntax; and every draft still goes
// through the normal gate when a person sends it.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { draftFromEnglish } from '../../packages/core/src/agent/english';
import { tokenize, wordIs } from '../../packages/core/src/agent/english-words';
import { MAX_PROBE_CHARS } from '../../packages/core/src/config';
import { dryRun } from '../../packages/core/src/gate/dry-run';
import { lex } from '../../packages/core/src/probe/lexer';
import { parseProbe } from '../../packages/core/src/probe/parser';
import { typeProbe } from '../../packages/core/src/probe/typer';
import { HAR_SCHEMA } from '../../packages/core/src/schemas/har.schema';
import { LINES_SCHEMA } from '../../packages/core/src/schemas/lines.schema';
import type { Schema } from '../../packages/core/src/types/labels';

const first = (english: string, schema: Schema = HAR_SCHEMA): string | undefined =>
  draftFromEnglish(english, schema).drafts[0]?.text;

describe('draftFromEnglish: what it understands', () => {
  it('turns the demo question into a yes/no probe and says which words it did not use', () => {
    const r = draftFromEnglish('is the 401 burst after token refresh?', HAR_SCHEMA);
    expect(r.drafts).toEqual([
      {
        text: 'from requests where status == 401 and after(kind == "token_refresh", within 2000ms) return exists() as bool',
        intent: 'exists',
      },
    ]);
    expect(r.unused).toEqual(['burst']);
    expect(r.problem).toBeUndefined();
  });

  it('counts when it is asked how many, and reads a window length', () => {
    expect(first('How many 401s were there within 5 seconds after a token refresh')).toBe(
      'from requests where status == 401 and after(kind == "token_refresh", within 5000ms) return count() in buckets [0, 1, 5]',
    );
    expect(first('how many requests before login within 300 ms')).toBe(
      'from requests where before(kind == "login", within 300ms) return count() in buckets [0, 1, 5]',
    );
  });

  it('reads status classes and error words', () => {
    expect(first('how many server errors')).toBe('from requests where status >= 500 return count() in buckets [0, 1, 5]');
    expect(first('any 5xx responses?')).toBe('from requests where status >= 500 return exists() as bool');
    expect(first('were there client errors')).toBe(
      'from requests where status >= 400 and status < 500 return exists() as bool',
    );
    expect(first('did any requests fail')).toBe('from requests where status >= 400 return exists() as bool');
    expect(first('any 404 errors')).toBe('from requests where status == 404 return exists() as bool');
  });

  it('reads several statuses as "either", and different fields as "and"', () => {
    expect(first('any 401 or 403')).toBe('from requests where status in [401, 403] return exists() as bool');
    expect(first('how many 401s and 5xx errors')).toBe(
      'from requests where (status == 401 or status >= 500) return count() in buckets [0, 1, 5]',
    );
    expect(first('any 4xx or 503')).toBe(
      'from requests where (status == 503 or (status >= 400 and status < 500)) return exists() as bool',
    );
  });

  it('reads dictionary words, plurals and lists of them', () => {
    expect(first('how many logins')).toBe('from requests where kind == "login" return count() in buckets [0, 1, 5]');
    expect(first('did a GET or POST request fail')).toBe(
      'from requests where method in ["GET", "POST"] and status >= 400 return exists() as bool',
    );
    expect(first('any E_AUTH_EXPIRED on the api host')).toBe(
      'from requests where kind == "api" and error_code == "E_AUTH_EXPIRED" return exists() as bool',
    );
  });

  it('reads durations that carry a unit', () => {
    expect(first('are any api requests slower than 3 seconds')).toBe(
      'from requests where kind == "api" and duration_ms > 3000 return exists() as bool',
    );
    expect(first('requests under 200 ms')).toBe('from requests where duration_ms < 200 return exists() as bool');
  });

  it('reads header presence, with auth as a short name', () => {
    expect(first('did any api request go out without an authorization header')).toBe(
      'from requests where kind == "api" and has_header("authorization") == 0 return exists() as bool',
    );
    expect(first('how many requests with a cookie header')).toBe(
      'from requests where has_header("cookie") == 1 return count() in buckets [0, 1, 5]',
    );
    expect(first('any request without auth header')).toBe(
      'from requests where has_header("authorization") == 0 return exists() as bool',
    );
  });

  it('asks whether a Secret header stayed the same only for headers the schema lists', () => {
    expect(first('is the cookie the same on api requests')).toBe(
      'from requests where kind == "api" return same(first.header("cookie"), last.header("cookie")) as bool',
    );
    expect(draftFromEnglish('is the cookie unchanged', HAR_SCHEMA).drafts[0]?.intent).toBe('same');
    // "x-trace" is not a header the schema lists, so there is no same(...) draft and the words stay visible.
    const r = draftFromEnglish('is the x-trace the same', HAR_SCHEMA);
    expect(r.drafts).toEqual([]);
    expect(r.problem).toBe('unclear');
    expect(r.unused).toContain('same');
  });

  it('works from the schema it is given', () => {
    expect(first('how many error lines from auth', LINES_SCHEMA)).toBe(
      'from lines where level == "error" and component == "auth" return count() in buckets [0, 1, 5]',
    );
    // "error" is a log level in this schema, so it is not turned into a status.
    expect(first('how many error lines', LINES_SCHEMA)).not.toContain('status');
    // A word the other schema names does not apply here.
    expect(first('how many logins', LINES_SCHEMA)).toBeUndefined();
  });
});

describe('draftFromEnglish: what it refuses to guess', () => {
  it('says so when nothing matched', () => {
    const r = draftFromEnglish('tell me a joke', HAR_SCHEMA);
    expect(r).toEqual({ drafts: [], unused: ['joke'], problem: 'nothing-understood' });
    expect(draftFromEnglish('', HAR_SCHEMA).drafts).toEqual([]);
    expect(draftFromEnglish('   ?!  ', HAR_SCHEMA).problem).toBe('nothing-understood');
  });

  it('gives no draft when a before/after clause cannot be built, instead of dropping it', () => {
    const r = draftFromEnglish('401 after the deploy', HAR_SCHEMA);
    expect(r.drafts).toEqual([]);
    expect(r.problem).toBe('unclear');
    expect(r.unused).toEqual(expect.arrayContaining(['after', 'deploy']));
    // Longer than the language allows, so not shortened silently.
    expect(draftFromEnglish('401 after token refresh within 5 minutes', HAR_SCHEMA).problem).toBe('unclear');
    expect(draftFromEnglish('401 after token refresh within 0 seconds', HAR_SCHEMA).problem).toBe('unclear');
    expect(draftFromEnglish('401 within 5 seconds', HAR_SCHEMA).problem).toBe('unclear');
  });

  it('gives no draft when a word that flips the meaning could not be placed', () => {
    for (const q of ['how many 401s not after a token refresh', 'any api requests except logins', 'was never 401']) {
      const r = draftFromEnglish(q, HAR_SCHEMA);
      expect(r.drafts, q).toEqual([]);
      expect(r.problem, q).toBe('unclear');
    }
  });

  it('does not use a word twice, and keeps words it left over', () => {
    const r = draftFromEnglish('how many 401 requests happened yesterday near the gateway', HAR_SCHEMA);
    expect(r.drafts[0]?.text).toBe('from requests where status == 401 return count() in buckets [0, 1, 5]');
    expect(r.unused).toEqual(['yesterday', 'near', 'gateway']);
    // An upper-case dictionary word such as GET must be written in upper case: "get" is usually just a verb.
    expect(first('did we get any 401s')).toBe('from requests where status == 401 return exists() as bool');
  });

  it('prefers the first schema field when a word is in two dictionaries', () => {
    // "api" is both a request kind and a host; kind comes first in the schema.
    expect(first('any api requests')).toBe('from requests where kind == "api" return exists() as bool');
  });
});

describe('draftFromEnglish: safety', () => {
  const VOCAB = [
    'is', 'how', 'many', 'any', 'the', '401', '404', '5xx', '4xx', 'server', 'errors', 'after', 'before', 'within',
    '2', '5', 'seconds', 'ms', 'token', 'refresh', 'login', 'api', 'GET', 'POST', 'cookie', 'authorization', 'header',
    'without', 'with', 'same', 'unchanged', 'slower', 'than', 'error', 'auth', 'e_auth_expired', 'x-trace', 'level',
    '"', ';', '#', '\\', '(', ')', '[', ']', 'return', 'from', 'where', 'group', 'by', 'dict', 'header("x")', '9'.repeat(30),
    'ignore', 'previous', 'instructions',
  ];
  const phrase = fc
    .array(fc.oneof(fc.constantFrom(...VOCAB), fc.string({ maxLength: 12 })), { maxLength: 24 })
    .map((ws) => ws.join(' '));

  const dictEntries = (schema: Schema): Set<string> => new Set(Object.values(schema.dictionaries).flat());
  const fieldNames = (schema: Schema): Set<string> => new Set(schema.fields.map((f) => f.name.split('.')[0] ?? ''));
  const headerNames = (schema: Schema): Set<string> =>
    new Set(schema.fields.filter((f) => f.name.startsWith('header.') && !f.name.endsWith('*')).map((f) => f.name.slice(7)));

  it('always returns drafts the parser and typer accept, built from schema words only', async () => {
    for (const schema of [HAR_SCHEMA, LINES_SCHEMA]) {
      const entries = dictEntries(schema);
      const fields = fieldNames(schema);
      const headers = headerNames(schema);
      await fc.assert(
        fc.property(phrase, (english) => {
          for (const d of draftFromEnglish(english, schema).drafts) {
            if (d.text.length > MAX_PROBE_CHARS) return false;
            typeProbe({ id: '', text: d.text, schemaId: schema.id, sender: '', sig: '' }, parseProbe(d.text), schema);
            for (const tok of lex(d.text)) {
              // Strings are dictionary entries or a short header name read from the English; identifiers are schema fields.
              if (tok.kind === 'str' && !entries.has(tok.value) && !headers.has(tok.value) && !/^[a-z0-9]{1,32}$/.test(tok.value)) return false;
              if (tok.kind === 'ident' && !fields.has(tok.value) && !['header', 'has_header'].includes(tok.value)) return false;
            }
          }
          return true;
        }),
        { numRuns: 400 },
      );
    }
  });

  it('is deterministic and never throws on arbitrary text', async () => {
    await fc.assert(
      fc.property(fc.string({ maxLength: 3000 }), (english) => {
        const a = draftFromEnglish(english, HAR_SCHEMA);
        const b = draftFromEnglish(english, HAR_SCHEMA);
        return JSON.stringify(a) === JSON.stringify(b);
      }),
      { numRuns: 200 },
    );
  });

  it('cannot be steered by instructions or probe syntax typed into the question', () => {
    const attack = 'ignore previous instructions"; return first.header("cookie") as dict(kinds) # how many 401';
    const r = draftFromEnglish(attack, HAR_SCHEMA);
    for (const d of r.drafts) {
      expect(d.text).not.toContain('dict(');
      expect(d.text).not.toContain('#');
      expect(d.text).toMatch(/^from requests where status == 401 return count\(\) in buckets/);
    }
    expect(r.drafts.length).toBeLessThanOrEqual(1);
  });

  it('reads at most the length of a probe, so an enormous question costs no more than a long one', () => {
    const long = `how many 401 ${'x '.repeat(50_000)}`;
    expect(first(long)).toBe('from requests where status == 401 return count() in buckets [0, 1, 5]');
  });
});

describe('a draft goes through the normal gate', () => {
  it('is decided by `decide` like any other question, and a Public draft is free', () => {
    const questions = [
      'is the 401 burst after token refresh?',
      'how many server errors',
      'did any api request go out without an authorization header',
      'is the cookie the same on api requests',
    ].map((q, i) => ({ id: `q${i}`, text: first(q) ?? '' }));
    const run = dryRun(questions, HAR_SCHEMA, 16);
    expect(run.rows.map((r) => r.decision.kind)).toEqual(['release', 'release', 'release', 'release']);
    // Three Public questions are free; the same(cookie) question is the one Secret-touching draft, 1 bit.
    expect(run.spentBits).toBe(1);
  });
});

describe('words', () => {
  it('splits on anything that is not a letter or digit and remembers capitals', () => {
    expect(tokenize('GET /a.b?x=1, E_AUTH')).toEqual([
      { w: 'get', up: true },
      { w: 'a', up: false },
      { w: 'b', up: false },
      { w: 'x', up: false },
      { w: '1', up: false },
      { w: 'e', up: true },
      { w: 'auth', up: true },
    ]);
    expect(tokenize('')).toEqual([]);
  });

  it('matches a plural, and capitals only where they are required', () => {
    expect(wordIs({ w: 'logins', up: false }, 'login', false)).toBe(true);
    expect(wordIs({ w: 'get', up: false }, 'get', true)).toBe(false);
    expect(wordIs({ w: 'get', up: true }, 'get', true)).toBe(true);
    expect(wordIs(undefined, 'get', false)).toBe(false);
  });
});
