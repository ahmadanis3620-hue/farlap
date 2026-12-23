/**
 * Uses the browser version the way GitHub Pages serves it: a base folder and no special headers.
 * Records a short activity, reloads in the middle of it, continues, saves, and saves a picture of it.
 *   node scripts/web_test.mjs <built folder> /farlap/app <chromium|webkit> <folder for screenshots>
 * Needs `npm install --no-save playwright`. WebKit works on a Mac. Its Windows build cannot store databases.
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import * as playwright from 'playwright';

const [folder, base, engine = 'chromium', out = 'shots'] = process.argv.slice(2);
const root = path.resolve(folder);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.ttf': 'font/ttf' };
const server = http.createServer((q, r) => {
  const url = decodeURIComponent(q.url.split('?')[0]);
  let f = url.startsWith(base) ? path.join(root, url.slice(base.length)) : '';
  if (f && fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!f.startsWith(root) || !fs.existsSync(f)) { r.writeHead(404, { 'content-type': 'text/html' }).end('404'); return; }
  r.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
}).listen(0, '127.0.0.1');
await new Promise((ok) => server.once('listening', ok));
const url = `http://localhost:${server.address().port}${base}`;

const place = (north) => ({ latitude: 51.5313 + north / 111195, longitude: -0.157, accuracy: 5 });
const context = await playwright[engine].launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'farlap-')), {
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, permissions: ['geolocation'], geolocation: place(0),
  ...(engine === 'chromium' ? { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } : {}),
});
const page = await context.newPage();
page.setDefaultTimeout(15_000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
const shot = (name) => page.screenshot({ path: path.join(out, `${engine}-${name}.png`) });
const tap = (name) => page.getByRole('button', { name, exact: true }).last().click();

let failed = null;
try {
  await page.goto(`${url}/`);
  await tap('Get started');
  await page.getByRole('tab', { name: /Go/ }).click();
  await tap('Start run');
  await page.getByText(/collects location data/).waitFor();
  await tap('Continue');
  await page.getByRole('button', { name: 'Pause', exact: true }).waitFor();
  for (let s = 1; s <= 12; s++) { await context.setGeolocation(place(s * 3)); await page.waitForTimeout(1000); }
  await shot('1-recording');
  await page.goto(`${url}/`);
  await page.getByText('Your recording was interrupted').waitFor();
  await shot('2-reopened');
  await tap('Continue recording');
  await tap('Pause');
  await tap('Finish');
  await tap('Save');
  await page.getByText('Along the way').waitFor();
  await page.waitForTimeout(2500);
  await shot('3-saved');
  const km = Number(/Distance\s*([\d.]+)\s*km/.exec(await page.locator('body').innerText())?.[1]);
  if (!(km >= 0.02 && km <= 0.05)) throw new Error(`Expected about 0.03 km, got ${km}`);
  // A browser cannot hand a picture to other apps, so it saves one at the size of a story.
  await page.getByRole('button', { name: 'More options' }).click();
  await page.getByText('Share a picture', { exact: true }).click();
  const [saved] = await Promise.all([page.waitForEvent('download'), tap('Save picture')]);
  const png = fs.readFileSync(await saved.path());
  const size = `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;
  if (size !== '1080x1920') throw new Error(`Expected a 1080x1920 picture, got ${size}`);
  fs.writeFileSync(path.join(out, `${engine}-4-picture-saved.png`), png);
  await shot('4-picture');
  await page.goto(`${url}/journal`); // Not a real file, so this also proves refreshing works.
  await page.getByText(/1 activit/).first().waitFor();
  await shot('5-journal');
} catch (e) {
  failed = e;
  await shot('failed').catch(() => undefined);
}
console.log(errors.length ? `Page errors:\n  ${[...new Set(errors)].join('\n  ')}` : 'No page errors');
await context.close();
server.close();
if (failed) { console.error(failed); process.exit(1); }
console.log(`PASS ${engine}`);
