// 使い方: node tools/set-version.mjs trial-0.1.1
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
const next = process.argv[2];
if (!/^trial-\d+\.\d+\.\d+$/.test(next ?? '')) { console.error('trial-0.1.1 の形で指定してください'); process.exit(1); }
const dir = new URL('../prototype/', import.meta.url);
for (const f of readdirSync(dir).filter((x) => /\.(js|html)$/.test(x))) {
  const u = new URL(f, dir), s = readFileSync(u, 'utf8'), t = s.replace(/trial-\d+\.\d+\.\d+/g, next);
  if (s !== t) { writeFileSync(u, t); console.log('更新', f); }
}
