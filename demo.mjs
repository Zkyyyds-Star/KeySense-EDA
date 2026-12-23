import { run } from './cli.mjs';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const cases = {normal:0, conflict:1, fixed:0, broken:2};
for (const [name,status] of Object.entries(cases)) {
  const code = await run(['examples/'+name+'.enet']);
  assert.equal(code, status, name+' 状态不符');
  const report = JSON.parse(await readFile('out/'+name+'.json','utf8'));
  if (name==='conflict') assert.deepEqual(report.analysis.conflicts,[{a:'SW3',b:'SW1+SW2',low:428,high:449}]);
  if (name==='fixed') assert.equal(report.analysis.clearance,11);
  if (name==='broken') assert.match(report.reason,/SW3/);
  console.log();
}
console.log('4 / 4 案例符合预期。请在浏览器打开 out/conflict.html 查看换阻预览。');
