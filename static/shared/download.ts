/** Offer a file to the user. VERIFY IN FORGE: downloads from the sandboxed frame; where one is blocked the caller shows the text instead. */
export function download(filename: string, mime: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
