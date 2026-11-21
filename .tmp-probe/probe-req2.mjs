const mod = await import('./builtin-bundle.mjs');
const tools = mod.BUILTIN_TOOLS;
let gap = 0, gapRisk3 = 0, toolsGap = 0;
const rows = [];
for (const t of tools) {
  const holes = t.params.filter(p => p.required === true && p.defaultValue === undefined);
  if (holes.length) {
    toolsGap++;
    gap += holes.length;
    if (t.risk >= 3) gapRisk3++;
    rows.push(`${t.id} risk=${t.risk} 空必填=[${holes.map(p=>p.key+':'+p.type).join(',')}]`);
  }
}
console.log(rows.join('\n'));
console.log(`\n必填且无默认值的参数 ${gap} 个，涉及 ${toolsGap} 个工具，其中 risk3 工具有 ${gapRisk3} 个`);
