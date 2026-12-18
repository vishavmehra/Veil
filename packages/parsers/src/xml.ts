// A small XML reader for support-desk exports (Zendesk's legacy XML, ServiceNow's unload and list XML). Browser-only code,
// like every parser: the export never leaves the owner's browser (I-1). It runs in a Web Worker, where there is no
// DOMParser, so it is written here, over text. It reads a subset of XML on purpose, and refuses what it does not read:
//   - No entity is ever defined or expanded beyond the five predefined ones (&lt; &gt; &amp; &quot; &apos;) and numeric
//     character references. A `<!DOCTYPE` or any other `<!` declaration (where an XXE or a billion-laughs attack lives) is
//     refused outright, and so is a reference to an entity it does not know. Nothing is fetched and nothing is looked up.
//   - Nesting and element count are capped (DESK_XML_MAX_DEPTH, DESK_XML_MAX_ELEMENTS), and the reader keeps its own stack,
//     so a file cannot overflow the call stack or grow without end.
//   - Each direct child of the root (one ticket) is handed to the caller when it closes and is not kept, so the memory held
//     is the records the caller keeps, not a second copy of the whole file.
// Comments, processing instructions (the `<?xml ?>` line) and CDATA sections are read; namespaces are not (a prefix is part
// of the name). Every error is the one fixed message below: it never quotes the file.
import { DESK_XML_MAX_DEPTH, DESK_XML_MAX_ELEMENTS } from '../../core/src/config';
import { FileFormatError } from './rows';

export interface XmlElement {
  readonly name: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: XmlElement[];
  /** The text directly inside the element, entities decoded, CDATA included. Whitespace between children is in here too. */
  text: string;
}

const NOT_XML = 'This is not a well-formed XML file this reader can open.';
const bad = (): FileFormatError => new FileFormatError(NOT_XML);

const PREDEFINED: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const NAME = /^[A-Za-z_\u00C0-\uFFFF][\w.:\u00B7\u00C0-\uFFFF-]*$/;

/** The character a reference names, or a refusal. A reference longer than eight characters is not one XML allows. */
function entity(ref: string): string {
  if (Object.hasOwn(PREDEFINED, ref)) return PREDEFINED[ref] ?? '';
  const m = /^#(?:x([0-9A-Fa-f]{1,6})|([0-9]{1,7}))$/.exec(ref);
  if (m === null) throw bad(); // an entity this reader was not told about: never looked up, never expanded
  const code = m[1] !== undefined ? parseInt(m[1], 16) : Number(m[2]);
  const allowed = code === 0x9 || code === 0xa || code === 0xd || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff);
  if (!allowed) throw bad();
  return String.fromCodePoint(code);
}

function decode(s: string): string {
  let at = s.indexOf('&');
  if (at === -1) return s;
  let out = '';
  let i = 0;
  while (at !== -1) {
    const semi = s.indexOf(';', at);
    if (semi === -1 || semi - at > 9) throw bad();
    out += s.slice(i, at) + entity(s.slice(at + 1, semi));
    i = semi + 1;
    at = s.indexOf('&', i);
  }
  return out + s.slice(i);
}

const isSpace = (c: string): boolean => c === ' ' || c === '\n' || c === '\t' || c === '\r';

/** The start tag at `lt`: its element, whether it closes itself, and where the text after it starts. */
function startTag(text: string, lt: number): { element: XmlElement; selfClosing: boolean; next: number } {
  const n = text.length;
  let i = lt + 1;
  while (i < n && !isSpace(text.charAt(i)) && text.charAt(i) !== '/' && text.charAt(i) !== '>') i++;
  const name = text.slice(lt + 1, i);
  if (!NAME.test(name)) throw bad();
  const attrs: Record<string, string> = {};
  for (;;) {
    while (i < n && isSpace(text.charAt(i))) i++;
    const c = text.charAt(i);
    if (c === '>') return { element: { name, attrs, children: [], text: '' }, selfClosing: false, next: i + 1 };
    if (c === '/') {
      if (text.charAt(i + 1) !== '>') throw bad();
      return { element: { name, attrs, children: [], text: '' }, selfClosing: true, next: i + 2 };
    }
    const eq = text.indexOf('=', i);
    if (eq === -1) throw bad();
    const key = text.slice(i, eq).trim();
    if (!NAME.test(key) || Object.hasOwn(attrs, key)) throw bad();
    i = eq + 1;
    while (i < n && isSpace(text.charAt(i))) i++;
    const quote = text.charAt(i);
    if (quote !== '"' && quote !== "'") throw bad();
    const close = text.indexOf(quote, i + 1);
    if (close === -1) throw bad();
    const raw = text.slice(i + 1, close);
    if (raw.includes('<')) throw bad();
    attrs[key] = decode(raw);
    i = close + 1;
    if (i < n && !isSpace(text.charAt(i)) && text.charAt(i) !== '/' && text.charAt(i) !== '>') throw bad(); // `a="1"b="2"`
  }
}

/**
 * Read `text` as one XML document and call `onChild` with each direct child of the root as it closes (the root is not
 * returned). A child holds its own descendants. Returns the root's name and attributes. Throws `FileFormatError`, with a
 * fixed message, for anything that is not well formed, uses a declaration or an unknown entity, or is too deep or too big.
 */
export function readXml(text: string, onChild: (child: XmlElement) => void): { name: string; attrs: Readonly<Record<string, string>> } {
  const n = text.length;
  const stack: XmlElement[] = [];
  let root: XmlElement | undefined;
  let elements = 0;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (i < n) {
    const lt = text.indexOf('<', i);
    const chunk = text.slice(i, lt === -1 ? n : lt);
    const open = stack[stack.length - 1];
    if (chunk !== '') {
      if (open !== undefined) open.text += decode(chunk);
      else if (chunk.trim() !== '') throw bad(); // text before the root or after it
    }
    if (lt === -1) break;
    if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt + 4);
      if (end === -1) throw bad();
      i = end + 3;
    } else if (text.startsWith('<![CDATA[', lt)) {
      const end = text.indexOf(']]>', lt + 9);
      if (end === -1 || open === undefined) throw bad();
      open.text += text.slice(lt + 9, end);
      i = end + 3;
    } else if (text.startsWith('<?', lt)) {
      const end = text.indexOf('?>', lt + 2);
      if (end === -1) throw bad();
      i = end + 2;
    } else if (text.startsWith('<!', lt)) {
      throw bad(); // DOCTYPE, ENTITY, ELEMENT, ATTLIST: none is read, so none can expand or fetch anything
    } else if (text.startsWith('</', lt)) {
      const gt = text.indexOf('>', lt);
      const closed = stack.pop();
      if (gt === -1 || closed === undefined || text.slice(lt + 2, gt).trim() !== closed.name) throw bad();
      const parent = stack[stack.length - 1];
      if (parent === root && parent !== undefined) onChild(closed); // a direct child of the root: handed over, not kept
      else if (parent !== undefined) parent.children.push(closed);
      i = gt + 1;
    } else {
      if (root !== undefined && stack.length === 0) throw bad(); // a second root
      if (++elements > DESK_XML_MAX_ELEMENTS || stack.length >= DESK_XML_MAX_DEPTH) throw bad();
      const tag = startTag(text, lt);
      root ??= tag.element;
      i = tag.next;
      if (tag.selfClosing) {
        const parent = stack[stack.length - 1];
        if (parent === root && parent !== undefined) onChild(tag.element);
        else if (parent !== undefined) parent.children.push(tag.element);
      } else stack.push(tag.element);
    }
  }
  if (root === undefined || stack.length > 0) throw bad(); // no root, or one that is never closed
  return { name: root.name, attrs: root.attrs };
}
