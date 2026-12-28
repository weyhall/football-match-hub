// 生成 Cloudflare Workers Static Assets 的部署目录 dist/
// 搬运静态资源、为 CSS/JS 加内容哈希防缓存错位、写入 _headers，并去掉 WorkBuddy 平台统计埋点。
import { createHash } from 'node:crypto';
import { mkdirSync, copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');

const hash8 = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 8);

// 清空 dist 而不是「删掉再建」：有些环境（Windows + 安全删除钩子 / 目录被占用）
// rmSync 会失败并中断构建。逐项删除内容、保留目录本身，既不依赖回收站，也能自愈。
function clearDir(dir) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    try {
      rmSync(p, { recursive: true, force: true });
    } catch {
      // 单项失败不致命：内容随后会被同名覆盖
    }
  }
}

clearDir(dist);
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
  // SW 的 CACHE_NAME 必须随构建变化，否则旧版本资源会永久堆在同一个 cache 里。
  // 用 css+js+tma 三个内容哈希合成一个构建指纹注入，保证「有真实改动才换缓存名」。
  const buildTag = hash8(Buffer.concat([cssBuf, jsBuf, tmaBuf]));
  const swSrc = readFileSync(join(root, 'sw.js'), 'utf8');
  const swOut = swSrc.replace(/__FMH_BUILD__/g, buildTag);
  writeFileSync(join(dist, 'sw.js'), swOut);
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
  Cache-Control: public, max-age=0, s-maxage=60, must-revalidate
`;
writeFileSync(join(dist, '_headers'), headers, 'utf8');

console.log('dist ready:', `css?v=${cssHash}`, `js?v=${jsHash}`, `tma?v=${tmaHash}`);
console.log('sw cache name:', `fmh-shell-${hash8(Buffer.concat([cssBuf, jsBuf, tmaBuf]))}`);
console.log('analytics tag removed:', !html.includes('workbuddy-analytics'));
