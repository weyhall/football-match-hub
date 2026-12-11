// 生成 Cloudflare Workers Static Assets 的部署目录 dist/
// 搬运静态资源、为 CSS/JS 加内容哈希防缓存错位、写入 _headers，并去掉 WorkBuddy 平台统计埋点。
import { createHash } from 'node:crypto';
import { mkdirSync, copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const dist = join(root, 'dist');

const hash8 = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 8);

rmSync(dist, { recursive: true, force: true });
for (const d of ['', 'css', 'js', 'data', 'data/rosters', 'icons']) mkdirSync(join(dist, d), { recursive: true });

const cssBuf = readFileSync(join(root, 'css/style.css'));
const jsBuf = readFileSync(join(root, 'js/app.js'));
const tmaBuf = readFileSync(join(root, 'js/tma.js'));
const cssHash = hash8(cssBuf);
const jsHash = hash8(jsBuf);
const tmaHash = hash8(tmaBuf);

writeFileSync(join(dist, 'css/style.css'), cssBuf);
writeFileSync(join(dist, 'js/app.js'), jsBuf);
writeFileSync(join(dist, 'js/tma.js'), tmaBuf);
copyFileSync(join(root, 'data/snapshot.json'), join(dist, 'data/snapshot.json'));
if (existsSync(join(root, 'data/snapshot-lite.json'))) {
  copyFileSync(join(root, 'data/snapshot-lite.json'), join(dist, 'data/snapshot-lite.json'));
}
copyFileSync(join(root, 'data/player-zh.json'), join(dist, 'data/player-zh.json'));
const ofSrc = join(root, 'data/openfootball-fallback.json');
if (existsSync(ofSrc)) copyFileSync(ofSrc, join(dist, 'data/openfootball-fallback.json'));
const rostersSrc = join(root, 'data/rosters');
if (existsSync(rostersSrc)) {
  for (const f of readdirSync(rostersSrc)) {
    if (f.endsWith('.json')) copyFileSync(join(rostersSrc, f), join(dist, 'data/rosters', f));
  }
}
if (existsSync(join(root, 'manifest.webmanifest'))) {
  copyFileSync(join(root, 'manifest.webmanifest'), join(dist, 'manifest.webmanifest'));
}
if (existsSync(join(root, 'sw.js'))) {
  copyFileSync(join(root, 'sw.js'), join(dist, 'sw.js'));
}
const iconsSrc = join(root, 'icons');
if (existsSync(iconsSrc)) {
  for (const f of readdirSync(iconsSrc)) {
    copyFileSync(join(iconsSrc, f), join(dist, 'icons', f));
  }
}

let html = readFileSync(join(root, 'index.html'), 'utf8');
// WorkBuddy 平台的访问统计脚本，部署到 CF 后无意义，且会引入额外第三方请求
html = html.replace(/\s*<script[^>]*workbuddy-analytics[^>]*><\/script>/g, '');
html = html.replace('href="css/style.css"', `href="css/style.css?v=${cssHash}"`);
html = html.replace('src="js/tma.js"', `src="js/tma.js?v=${tmaHash}"`);
html = html.replace('src="js/app.js"', `src="js/app.js?v=${jsHash}"`);
writeFileSync(join(dist, 'index.html'), html, 'utf8');

const headers = `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin

/
  Cache-Control: public, max-age=60, must-revalidate

/index.html
  Cache-Control: public, max-age=60, must-revalidate

/sw.js
  Cache-Control: no-cache

/manifest.webmanifest
  Content-Type: application/manifest+json; charset=utf-8
  Cache-Control: public, max-age=3600

/icons/*
  Cache-Control: public, max-age=2592000

/css/*
  Cache-Control: public, max-age=31536000, immutable

/js/*
  Cache-Control: public, max-age=31536000, immutable

/data/*
  Cache-Control: public, max-age=300
`;
writeFileSync(join(dist, '_headers'), headers, 'utf8');

console.log('dist ready:', `css?v=${cssHash}`, `js?v=${jsHash}`, `tma?v=${tmaHash}`);
console.log('analytics tag removed:', !html.includes('workbuddy-analytics'));
