import { BRAND } from '../config/brand';
import { SPORT_INFO, type Activity, type TrackPoint } from './types';

export const escapeXml = (s: string): string => s
  // XML 1.0 has no way to write these characters, not even escaped.
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const iso = (t: number) => new Date(t).toISOString();

/**
 * GPX 1.1 with one segment per leg, so pauses survive. Heart rate, cadence, and
 * power use Garmin's public extensions, which most other apps understand.
 */
export function toGpx(a: Pick<Activity, 'title' | 'notes' | 'sport' | 'startedAt'>, points: readonly TrackPoint[]): string {
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<gpx version="1.1" creator="${escapeXml(BRAND.name)}" xmlns="http://www.topografix.com/GPX/1/1"`
      + ' xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1"'
      + ' xmlns:pwr="http://www.garmin.com/xmlschemas/PowerExtension/v1">',
    ` <metadata><time>${iso(a.startedAt)}</time></metadata>`,
    ' <trk>',
    `  <name>${escapeXml(a.title)}</name>`,
    ...(a.notes ? [`  <desc>${escapeXml(a.notes)}</desc>`] : []),
    `  <type>${a.sport}</type>`,
  ];
  points.forEach((p, i) => {
    if (i === 0 || points[i - 1]!.leg !== p.leg) out.push(...(i ? ['  </trkseg>'] : []), '  <trkseg>');
    const body = (p.hr != null ? `<gpxtpx:hr>${Math.round(p.hr)}</gpxtpx:hr>` : '')
      + (p.cad != null ? `<gpxtpx:cad>${Math.round(p.cad)}</gpxtpx:cad>` : '');
    const extra = (p.pwr != null ? `<pwr:PowerInWatts>${Math.round(p.pwr)}</pwr:PowerInWatts>` : '')
      + (body ? `<gpxtpx:TrackPointExtension>${body}</gpxtpx:TrackPointExtension>` : '');
    out.push(`   <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">`
      + (p.ele != null ? `<ele>${p.ele.toFixed(1)}</ele>` : '') + `<time>${iso(p.t)}</time>`
      + (extra ? `<extensions>${extra}</extensions>` : '') + '</trkpt>');
  });
  if (points.length) out.push('  </trkseg>');
  out.push(' </trk>', '</gpx>', '');
  return out.join('\n');
}

/**
 * Spreadsheets run text that starts with one of these as a formula. A title can
 * come from a file someone else made, so it must never become one.
 */
const looksLikeFormula = (s: string) => /^\s*[=+\-@\t\r]/.test(s);

function cell(v: string | number | null): string {
  if (typeof v !== 'string') return v === null ? '' : String(v);
  const safe = looksLikeFormula(v) ? `'${v}` : v;
  return /[",\r\n']/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

const COLUMNS = [
  'Date (UTC)', 'Title', 'Sport', 'Distance (km)', 'Moving time (s)', 'Elapsed time (s)', 'Climb (m)',
  'Average heart rate', 'Highest heart rate', 'Effort (1 to 10)', 'Load', 'Notes', 'GPX file',
];

/** One line per activity. `fileOf` names its GPX file in the same zip, if it has one. */
export function toCsv(list: readonly Activity[], fileOf: (a: Activity) => string | null): string {
  const rows = list.map((a) => [
    iso(a.startedAt), a.title, SPORT_INFO[a.sport].label, Number((a.distanceM / 1000).toFixed(3)), Math.round(a.movingS),
    Math.round(a.elapsedS), Math.round(a.climbM), a.avgHr, a.maxHr, a.rpe, a.load, a.notes, fileOf(a),
  ]);
  // The mark at the start tells spreadsheet apps that the text is UTF-8.
  return `\uFEFF${[COLUMNS, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
