/**
 * Copies the early-version pages and the browser version into the website's folder.
 *   node site/publish.mjs <website folder>/farlap mobile/dist-web
 * The full pages (index, privacy, terms, delete-account, live) replace the ones in
 * preview/ when accounts are switched on and their blanks are filled in.
 */
import fs from 'node:fs';
import path from 'node:path';

const [to, app] = process.argv.slice(2).map((p) => path.resolve(p));
if (path.basename(to) !== 'farlap') throw new Error('The target folder must be called farlap');
if (!fs.readFileSync(path.join(app, 'index.html'), 'utf8').includes('/farlap/app/_expo/')) throw new Error('Build first: node scripts/build_web.mjs /farlap/app dist-web');
const here = import.meta.dirname;
fs.rmSync(to, { recursive: true, force: true });
fs.cpSync(path.join(here, 'preview'), to, { recursive: true });
for (const f of ['style.css', 'favicon.png', 'fonts']) fs.cpSync(path.join(here, f), path.join(to, f), { recursive: true });
fs.cpSync(app, path.join(to, 'app'), { recursive: true });
const blanks = fs.readdirSync(to).filter((f) => f.endsWith('.html') && /class="fill"|YOUR_/.test(fs.readFileSync(path.join(to, f), 'utf8')));
if (blanks.length) throw new Error(`Unfilled blanks in ${blanks}`);
console.log('Copied to', to);
