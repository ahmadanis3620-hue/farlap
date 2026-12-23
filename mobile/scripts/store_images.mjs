/**
 * Makes the store pictures from the real app, filled with sample activities.
 *
 *   node scripts/store_images.mjs <address of the browser version> <output folder> [playwright channel]
 *
 * Google Play: banner 1024 x 500, screenshots 1080 x 1920 (it refuses anything
 * more than twice as tall as wide). App Store: 1320 x 2868, the 6.9 inch size.
 * Needs `npm install --no-save playwright`, like web_test.mjs.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const { chromium } = await import('playwright').catch(() => import('playwright-core'));
const [, , URL_, OUT, channel] = process.argv;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'farlap-store-'));
for (const d of ['play', 'apple']) fs.mkdirSync(path.join(OUT, d), { recursive: true });

// ---- Sample activities: loops in two London parks ----
// The app is shown as it looks on the last Friday evening, so the week has some activities in it.
const NOW = new Date(); NOW.setDate(NOW.getDate() - ((NOW.getDay() + 1) % 7) - 1); NOW.setHours(18, 0, 0, 0);
let seed = 5;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
const REGENTS = [51.5313, -0.157, 0.0058, 0.0105];
const HYDE = [51.5073, -0.1657, 0.0042, 0.0135];
const at = ([lat, lon, ry, rx], a) => [lat + Math.sin(a) * ry * (1 + 0.12 * Math.sin(3 * a)), lon + Math.cos(a) * rx * (1 + 0.1 * Math.cos(2 * a))];
const radiusM = (c) => Math.hypot(c[2] * 111195, c[3] * 69200) / 1.414;

function gpx(file, name, daysAgo, hour, km, secPerKm, park, sport) {
  const day = new Date(NOW); day.setDate(day.getDate() - daysAgo); day.setHours(hour, 10, 0, 0);
  let t = day.getTime(), a = 0, d = 0, prev = null, out = '';
  for (let i = 0; d < km * 1000; i++) {
    const [la, lo] = at(park, a), p = [la + rnd() * 2e-5, lo + rnd() * 3e-5];
    if (prev) d += Math.hypot((p[0] - prev[0]) * 111195, (p[1] - prev[1]) * 69200);
    out += `<trkpt lat="${p[0].toFixed(6)}" lon="${p[1].toFixed(6)}"><ele>${(35 + 14 * Math.sin(a * 2) + 6 * Math.sin(a * 5)).toFixed(1)}</ele><time>${new Date(t).toISOString()}</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${Math.round(138 + 14 * Math.sin(i / 160) + rnd() * 4)}</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>`;
    a += (3 * (1000 / secPerKm) * (1 + 0.12 * Math.sin(i / 90))) / radiusM(park); t += 3000; prev = p;
  }
  const full = path.join(TMP, file);
  fs.writeFileSync(full, `<?xml version="1.0"?><gpx version="1.1" creator="sample" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1"><trk><name>${name}</name><type>${sport}</type><trkseg>${out}</trkseg></trk></gpx>`);
  return full;
}
const FILES = [
  gpx('a.gpx', 'Regent’s Park loops', 0, 8, 10.4, 318, REGENTS, 'running'),
  gpx('b.gpx', 'Easy Hyde Park', 2, 17, 6.2, 345, HYDE, 'running'),
  gpx('c.gpx', 'Ride to clear my head', 3, 7, 24, 130, REGENTS, 'cycling'),
  gpx('d.gpx', 'Tempo run', 7, 7, 8.1, 290, HYDE, 'running'),
  ...[5, 9, 11, 14, 16, 19, 23, 26, 28, 33, 37, 40, 44, 47, 51, 54, 58].map((ago, n) => n % 4 === 0
    ? gpx(`r${n}.gpx`, 'Long run', ago, 8, 15 + (n % 5) * 1.6, 335, REGENTS, 'running')
    : gpx(`r${n}.gpx`, 'Morning run', ago, 7, 5 + (n % 3) * 1.4, 322 + n, n % 2 ? HYDE : REGENTS, 'running')),
];

// ---- Use the app ----
const browser = await chromium.launch({ ...(channel ? { channel } : {}), args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, colorScheme: 'light', permissions: ['geolocation'], geolocation: { latitude: REGENTS[0], longitude: REGENTS[1] } });
// Positions are handed in by this script, so 25 minutes can be recorded in seconds.
await context.addInitScript(() => {
  let id = 0; const watchers = new Map();
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
    watchPosition: (ok) => { watchers.set(++id, ok); return id; },
    clearWatch: (n) => watchers.delete(n),
    getCurrentPosition: (ok) => ok(window.__last ?? { timestamp: Date.now(), coords: { latitude: 51.5313, longitude: -0.157, altitude: 35, accuracy: 4 } }),
  } });
  window.__fix = (latitude, longitude, altitude) => {
    window.__last = { timestamp: Date.now(), coords: { latitude, longitude, altitude, accuracy: 4, altitudeAccuracy: 4, heading: null, speed: null } };
    watchers.forEach((ok) => ok(window.__last));
  };
});
const page = await context.newPage();
const began = Date.now();
const say = (what) => console.log(`${((Date.now() - began) / 1000).toFixed(0)} s: ${what}`);
page.setDefaultTimeout(25000);
await page.clock.install({ time: NOW });
const button = (name) => page.getByRole('button', { name }).first();
const text = (name) => page.getByText(name, { exact: true }).first();
const shots = {};
async function shot(name, wait = 900) {
  await page.waitForTimeout(wait);
  shots[name] = path.join(TMP, `${name}.png`);
  await page.screenshot({ path: shots[name] });
  say(name);
}
const open = (route) => page.goto(URL_ + route);

await open('/');
await text('Get started').click();
await page.waitForTimeout(800);
// Form needs the two heart rates before anything is imported.
await open('/settings');
await page.getByLabel(/^(Maximum|Highest|Max)/i).first().fill('188');
await page.getByLabel(/^(Resting|Rest)/i).first().fill('52');
await page.keyboard.press('Tab');
await page.waitForTimeout(500);
await open('/');
await button(/Import files/).click();
const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(/choose|pick|select/i).click()]);
await chooser.setFiles(FILES);
await page.waitForTimeout(12000);
await open('/'); await shot('today', 1800);
await open('/form'); await shot('form', 1500);
await open('/records'); await shot('records', 1500);
await open('/heatmap'); await shot('heatmap', 5000);
await open('/journal'); await page.getByText('Regent’s Park loops').last().click(); await shot('activity', 5000);
await button('More options').click(); await text('Share a picture').click(); await button('Save picture').waitFor(); await shot('picture', 1500);

await open('/go');
await page.waitForTimeout(1500);
await button(/^Start/).click();
await page.clock.runFor(800);
await text('Continue').click();
await page.clock.runFor(1500);
const speed = 1000 / 322;
let a = 0.4;
const fix = (seconds) => {
  const [la, lo] = at(REGENTS, a);
  a += (seconds * speed) / radiusM(REGENTS);
  return page.evaluate(([x, y, z]) => window.__fix(x, y, z), [la, lo, 35 + 14 * Math.sin(a * 2)]);
};
for (let s = 0; s < 6 * 60; s += 3) {
  await fix(3);
  await page.clock.fastForward(3000);
  // Real time to store each position and draw the map, or the app falls behind.
  await page.waitForTimeout(150);
}
// The last few in real time, until the app has caught up and says it is recording.
for (let i = 0; i < 20; i++) {
  await fix(1);
  await page.waitForTimeout(1000);
  if (await text('Recording').isVisible()) break;
}
await shot('recording', 0);
// Last, because a plan changes what the Go tab starts.
await open('/plan'); await button('Start this plan').click(); await text('Week 1').waitFor(); await shot('plan', 1500);

// ---- Lay the pictures out ----
const font = pathToFileURL(path.join(HERE, '../../site/fonts/BricolageGrotesque_700Bold.ttf')).href;
const MARK = 'M751 384C722 282 646 240 554 240C507 240 477 253 446 271L227 405C165 443 132 505 132 577C132 696 222 785 336 785C378 785 411 775 444 755L593 661';
const mark = (style) => `<svg viewBox="80 187 864 651" style="${style}"><path d="${MARK}" fill="none" stroke="#fff" stroke-width="103" stroke-linecap="round" stroke-linejoin="round"/><circle cx="853.500" cy="527" r="88" fill="#4FD6B0"/></svg>`;
const base = `@font-face{font-family:B;src:url('${font}')}*{box-sizing:border-box;margin:0}body{background:#4A2260;color:#fff;font-family:B;overflow:hidden;position:relative}`;
// The first two say what sets Farlap apart: free, no account, and home kept hidden.
const FREE = 'Free. No account. No subscription.';
const PANELS = [
  ['recording', 'Record your route, pace and climb', FREE],
  ['picture', 'Share a picture, never your address', 'Your start and end stay hidden'],
  ['activity', 'Look back at every kilometre'],
  ['plan', 'Free training plans that fit your week'],
  ['heatmap', 'Your own map of everywhere you go'],
  ['today', 'Weekly goals and streaks'],
  ['form', 'See your training build up'],
  ['records', 'Your best times, found for you'],
];
const layout = await browser.newPage();
async function render(file, w, h, css, body) {
  const html = path.join(TMP, 'page.html');
  fs.writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>${base}body{width:${w}px;height:${h}px}${css}</style>${body}`);
  await layout.setViewportSize({ width: w, height: h });
  await layout.goto(pathToFileURL(html).href);
  await layout.evaluate(() => document.fonts.ready);
  await layout.screenshot({ path: path.join(OUT, file) });
}
for (const [folder, w, h, head, size, phone] of [['play', 1080, 1920, 340, 78, 800], ['apple', 1320, 2868, 500, 112, 1072]]) {
  for (const [i, [name, title, sub]] of PANELS.entries()) {
    await render(`${folder}/${i + 1}-${name}.png`, w, h,
      `h1{height:${head}px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;font-size:${size}px;line-height:1.08;letter-spacing:-.02em;text-wrap:balance;padding:${head * 0.12}px ${w * 0.08}px 0}
       small{display:block;font-size:.42em;letter-spacing:0;color:#4FD6B0;margin-top:.45em}
       img{display:block;width:${phone}px;margin:${head * 0.08}px auto 0;border-radius:${phone * 0.075}px;box-shadow:0 0 0 ${phone * 0.014}px #2B1239}`,
      `<h1>${title}${sub ? `<small>${sub}</small>` : ''}</h1><img src="${pathToFileURL(shots[name]).href}">`);
  }
}
await render('play/feature-graphic.png', 1024, 500,
  'h1{position:absolute;left:64px;top:132px;font-size:112px;line-height:1;letter-spacing:-.03em}p{position:absolute;left:68px;top:268px;font-size:37px;line-height:1.25;width:440px;color:#EBDFF3;text-wrap:balance}',
  `<h1>Farlap</h1><p>Every run, ride and ramble.</p>${mark('position:absolute;right:44px;top:62px;width:500px')}`);
await browser.close();
fs.rmSync(TMP, { recursive: true, force: true });
console.log(fs.readdirSync(OUT, { recursive: true }).join('\n'));
