/**
 * Saving a file from the browser version. A browser has no share sheet, so the
 * file goes to the person's downloads instead, the way any website saves one.
 */

interface Page { createElement(tag: 'a'): HTMLAnchorElement; body: { appendChild(n: Node): unknown } }

function page(): Page {
  const doc = (globalThis as { document?: Page }).document;
  if (!doc) throw new Error('This browser cannot save files.');
  return doc;
}

/** Saves whatever an address points to (such as a data: address) under a file name. */
export function downloadLink(href: string, name: string): void {
  const doc = page();
  const a = doc.createElement('a');
  a.href = href;
  a.download = name;
  doc.body.appendChild(a);
  a.click();
  a.remove();
}

/** Saves text or bytes as a file. */
export function downloadFile(name: string, parts: readonly (string | Uint8Array)[], type: string): void {
  page();
  const url = URL.createObjectURL(new Blob(parts as BlobPart[], { type }));
  try {
    downloadLink(url, name);
  } finally {
    // Some browsers still read the file just after the click, so it is let go a little later.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
