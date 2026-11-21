import { build } from 'esbuild';
import { writeFileSync } from 'node:fs';

const out = await build({
  entryPoints: ['src/tools/builtin.ts'],
  bundle: true, format: 'esm', write: false, platform: 'neutral',
  external: ['preact'], alias: { '@': './src' },
});
writeFileSync('.tmp-probe/builtin-bundle.mjs', out.outputFiles[0].text);
const mod = await import('./builtin-bundle.mjs');
const tools = mod.BUILTIN_TOOLS;
let totalReq = 0, toolsWithReq = 0, risk3Req = 0;
for (const t of tools) {
  const req = t.params.filter(p => p.required === true);
  totalReq += req.length;
  if (req.length) toolsWithReq++;
  if (t.risk >= 3 && req.length) risk3Req++;
  if (req.length) console.log(`  ${t.id} risk=${t.risk} required=[${req.map(p=>p.key).join(',')}]`);
}
console.log('工具总数', tools.length, '| 必填参数总数', totalReq, '| 含必填的工具', toolsWithReq, '| 其中risk3', risk3Req);
