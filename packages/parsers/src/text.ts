// Bytes to text for the support-desk exports. ServiceNow writes a CSV in Windows-1252 by default, Excel's "Unicode text" is
// UTF-16 with a byte order mark, and an XML file may declare its own encoding; JSON from the desks' APIs is UTF-8. Browser-only
// code (Web Worker), like every parser: `TextDecoder` is the only tool it uses. Nothing here quotes the bytes in an error.

/** The label a byte order mark or an XML declaration (`<?xml ... encoding="..."?>`) names, if any. */
function hintOf(bytes: Uint8Array): string | undefined {
  const [a, b, c] = bytes;
  if (a === 0xef && b === 0xbb && c === 0xbf) return 'utf-8';
  if (a === 0xff && b === 0xfe) return 'utf-16le';
  if (a === 0xfe && b === 0xff) return 'utf-16be';
  const head = new TextDecoder('windows-1252').decode(bytes.subarray(0, 200)).trimStart();
  return /^<\?xml[^>]*?\bencoding\s*=\s*["']([A-Za-z0-9._:-]{1,40})["']/.exec(head)?.[1];
}

/**
 * Decode an export file. A byte order mark or an XML declaration that names an encoding is believed; otherwise the bytes are
 * read as UTF-8, and when they are not valid UTF-8 (a lone 0x80 to 0x9F byte is the usual sign) as Windows-1252, which is
 * what ServiceNow's CSV export is written in. A name the browser does not know is ignored.
 */
export function decodeText(bytes: Uint8Array): string {
  const hint = hintOf(bytes);
  if (hint !== undefined && hint.toLowerCase() !== 'utf-8' && hint.toLowerCase() !== 'utf8') {
    try {
      return new TextDecoder(hint).decode(bytes);
    } catch {
      // an encoding name this runtime has no decoder for: read the bytes as if no name was given
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}
