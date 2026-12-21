import { ImportError, PROBLEM } from './types';

/**
 * Walks through an XML document and reports tags as it meets them.
 *
 * Activity files repeat a few simple tags up to a million times. Building a tree
 * of all of them needs about ten times the size of the file, which is more memory
 * than a phone has for a long ride. This keeps nothing but the current path.
 *
 * It is also strict on purpose. Every tag must be closed in order, so a download
 * that was cut short is noticed. Entities declared inside the file are refused,
 * so a small file cannot expand into a huge one.
 */
export interface XmlHandler {
  /** `tag` is the text between the angle brackets, for attribute(). Names come without a prefix. */
  open(name: string, tag: string): void;
  /** `text` belongs to the element only when it has no child elements. */
  close(name: string, text: string, parent: string): void;
}

const MAX_DEPTH = 64;
const damaged = () => new ImportError(PROBLEM.damaged);

const SLASH = 47;
const COLON = 58;
const GREATER = 62;
const LESS = 60;

function after(xml: string, mark: string, from: number): number {
  const at = xml.indexOf(mark, from);
  if (at < 0) throw damaged();
  return at + mark.length;
}

/** Position of the > that ends a tag. Attribute values may contain one too. */
function tagEnd(xml: string, from: number): number {
  let quote = 0;
  for (let i = from; i < xml.length; i++) {
    const c = xml.charCodeAt(i);
    if (quote) {
      if (c === quote) quote = 0;
    } else if (c === 34 || c === 39) quote = c;
    else if (c === GREATER) return i;
    else if (c === LESS) break;
  }
  throw damaged();
}

function localName(xml: string, from: number, end: number): string {
  let start = from;
  let i = from;
  for (; i < end; i++) {
    const c = xml.charCodeAt(i);
    if (c === COLON) start = i + 1;
    else if (c === SLASH || c <= 32) break;
  }
  if (i === start) throw damaged();
  return xml.slice(start, i);
}

export function scanXml(xml: string, on: XmlHandler): void {
  const path: string[] = [];
  let text = '';
  let at = 0;
  for (;;) {
    const lt = xml.indexOf('<', at);
    if (lt < 0) break;
    if (lt > at) text += xml.slice(at, lt);
    const next = xml.charCodeAt(lt + 1);
    if (next === SLASH) {
      at = after(xml, '>', lt);
      const name = localName(xml, lt + 2, at - 1);
      if (path.pop() !== name) throw damaged();
      on.close(name, text, path[path.length - 1] ?? '');
      text = '';
    } else if (next === 63 /* ? */) {
      at = after(xml, '?>', lt);
    } else if (next === 33 /* ! */) {
      if (xml.startsWith('<!--', lt)) at = after(xml, '-->', lt + 4);
      else if (xml.startsWith('<![CDATA[', lt)) {
        at = after(xml, ']]>', lt + 9);
        text += xml.slice(lt + 9, at - 3);
      } else {
        at = after(xml, '>', lt);
        if (xml.slice(lt, at).includes('[')) throw new ImportError('This file contains something other than an activity, so it was not opened.');
      }
    } else {
      const end = tagEnd(xml, lt + 1);
      const name = localName(xml, lt + 1, end);
      on.open(name, xml.slice(lt + 1, end));
      if (xml.charCodeAt(end - 1) === SLASH) on.close(name, '', path[path.length - 1] ?? '');
      else if (path.push(name) > MAX_DEPTH) throw damaged();
      text = '';
      at = end + 1;
    }
  }
  if (path.length) throw damaged();
}

const VALUE = /\s*=\s*(?:"([^"]*)"|'([^']*)')/y;

export function attribute(tag: string, name: string): string | null {
  for (let at = tag.indexOf(name); at > 0; at = tag.indexOf(name, at + 1)) {
    if (tag.charCodeAt(at - 1) > 32) continue;
    VALUE.lastIndex = at + name.length;
    const m = VALUE.exec(tag);
    if (m) return m[1] ?? m[2] ?? '';
  }
  return null;
}

/** Plain decimal numbers only. Number() would also accept '', '0x10', and 'Infinity'. */
export function toNumber(text: string | null): number | null {
  const s = text?.trim() ?? '';
  return s.length <= 32 && /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s) ? Number(s) : null;
}

const TIME = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d):(\d\d)(?:[.,](\d{1,9}))?(?:Z|([-+])(\d\d):?(\d\d))?$/i;

/** ISO 8601 to epoch milliseconds. A time without a zone is UTC, as the GPX format says. */
export function toTime(text: string | null): number | null {
  const m = TIME.exec(text?.trim() ?? '');
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number) as [number, number, number, number, number, number];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 24 || mi > 59 || s > 60) return null;
  const zone = m[8] ? (m[8] === '-' ? -1 : 1) * (Number(m[9]) * 60 + Number(m[10])) : 0;
  return Date.UTC(y, mo - 1, d, h, mi - zone, s, Math.round(Number(`0.${m[7] ?? 0}`) * 1000));
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Text for people to read: escapes resolved, on one line, and not endless. */
export function toTitle(text: string): string | null {
  const s = [...text.slice(0, 2000)
    .replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|lt|gt|quot|apos));/gi, (_, dec?: string, hex?: string, name?: string) => {
      if (name) return NAMED[name.toLowerCase()]!;
      const code = dec ? Number(dec) : Number.parseInt(hex!, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/[\u0000-\u0020\u007f\u2028\u2029]+/g, ' ')
    .trim()].slice(0, 200).join('');
  return s || null;
}
