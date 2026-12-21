/** Builds the browser version for a folder of a website: node scripts/build_web.mjs /farlap/app dist-web */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [base = '', out = 'dist-web'] = process.argv.slice(2);
// Git Bash turns "/farlap/app" into a Windows path, so check it.
if (base && !/^(\/[\w-]+)+$/.test(base)) throw new Error(`Not a website folder: ${base}`);
const r = spawnSync(`npx expo export --platform web --output-dir ${out}`, { shell: true, stdio: 'inherit', env: { ...process.env, WEB_BASE_URL: base } });
if (r.status) process.exit(r.status);

const page = path.join(out, 'index.html');
fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replaceAll('%BASE%', base));
fs.writeFileSync(path.join(out, 'app.webmanifest'), JSON.stringify({
  name: 'Farlap', short_name: 'Farlap', start_url: `${base}/`, scope: `${base}/`, display: 'standalone',
  background_color: '#F4F1F8', theme_color: '#5B2A78',
  icons: [180, 512].map((n) => ({ src: `${base}/icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png' })),
}));
