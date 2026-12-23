// 与 node demo.mjs 分开运行，避免离线用户必须启动桌面客户端。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { run } from '../cli.mjs';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const project = 'examples/KeySense-ADC-3keys/KeySense-ADC-3keys.eprj3';
const output = 'out/verification';
const read = async name => {
  const {source, ...record} = JSON.parse(await readFile(output+'/'+name+'.json','utf8'));
  return record;
};
const results = [];
const cases = [['conflict',1],['fixed',0],['normal',0],['broken',2]];
for (const [i,[name,expected]] of cases.entries()) {
  const board = 'Board'+(i+1);
  const args = ['--expect','3','--out',output];
  assert.equal(await run(['examples/'+name+'.enet',...args]),expected);
  assert.equal(await run([project,'--sheet',board,...args]),expected);
  const actual = await read('KeySense-ADC-3keys-'+board);
  assert.deepEqual(actual,await read(name),board+' 与对应网表的检测结果不同');
  results.push(actual);
  console.log(board+' 与 '+name+'.enet 逐项一致\n');
}
assert.deepEqual(results[0].analysis.suggestions[0].states,results[1].analysis.states);
console.log('4 / 4 板与网表一致，Board1 首选换阻方案的全部区间与 Board2 一致。');
