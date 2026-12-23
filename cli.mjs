#!/usr/bin/env node
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { basename, extname, resolve, join } from 'node:path';
import { parseArgs } from 'node:util';
import { check } from './src/check.mjs';
import { renderReport } from './src/report.mjs';

export const help = [
  'KeySense EDA · ADC 按键误触检测',
  'node cli.mjs <网表.enet | 工程.eprj3> [选项]',
  '  --net ADC_KEY --vcc VCC --gnd GND   指定采样、电源、地网络',
  '  --bits 12 --margin 2                ADC 位数、额外误差（码）',
  '  --tolerance 1                       只为缺容差的电阻补充 ±1%',
  '  --sense U1.3                        已确认的高阻 ADC 输入，默认不忽略任何负载',
  '  --expect 3                          要求识别指定数量的支路，避免漏检完全断线的按键',
  '  --cli <lceda-pro 路径> --sheet Board1   直接读取嘉立创工程时使用',
  '  --out out                           报告目录',
  '返回值 0 通过，1 发现重叠，2 需要复核，3 输入或执行失败',
].join('\n');

function numeric(value, name) {
  if (value === undefined) return undefined;
  if (!/^\d+(?:\.\d+)?$/.test(value)) throw new Error('--' + name + ' 必须是非负数字');
  return Number(value);
}

export async function run(argv) {
  const options = Object.fromEntries('net vcc gnd sense bits margin tolerance expect cli sheet out'.split(' ').map(k=>[k,{type:'string'}]));
  const {values:v,positionals} = parseArgs({args:argv,options:{...options, help:{type:'boolean',short:'h'}},allowPositionals:true});
  if (v.help) { console.log(help); return 0; }
  if (positionals.length !== 1) throw new Error(help);
  const path = resolve(positionals[0]);
  const ext = extname(path);
  const config={net:v.net,vcc:v.vcc,gnd:v.gnd,sense:v.sense,bits:numeric(v.bits,'bits'),margin:numeric(v.margin,'margin')};
  if (v.tolerance !== undefined) {
    const pct = numeric(v.tolerance,'tolerance');
    if (pct > 20) throw new Error('--tolerance 范围为 0 至 20（百分数）');
    config.tolerance = pct/100;
  }
  config.expect = numeric(v.expect,'expect');
  let data;
  switch(ext.toLowerCase()) {
    case '.enet':
      if (v.cli || v.sheet) throw new Error('只有 .eprj3 工程需要 --cli 或 --sheet');
      data = JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,''));
      break;
    case '.eprj3': {
      const {exportNetlist} = await import('./src/eda.mjs');
      data = await exportNetlist(path,{cli:v.cli, sheet:v.sheet});
      break;
    }
    default: throw new Error('输入须为嘉立创专业版 .enet 网表或完整工程的 .eprj3 索引');
  }
  const source = basename(path);
  const result = check(data,config,source + (v.sheet ? ' · ' + v.sheet : ''));
  const tag = (v.sheet || '').replace(/[^\p{L}\p{N}_-]/gu,'_').slice(0,64);
  const dir = v.out || 'out';
  const stem = join(dir,basename(path,ext) + (tag ? '-' + tag : ''));
  await mkdir(dir,{recursive:true});
  await writeFile(stem+'.html',renderReport(result),'utf8');
  await writeFile(stem+'.json',JSON.stringify(result,null,2)+'\n','utf8');
  const {status,analysis:a,circuit:c} = result;
  console.log('KeySense | '+source+(v.sheet?' / '+v.sheet:'')+' | '+status.toUpperCase());
  if (status === 'review') console.log('待复核  '+result.reason);
  else {
    console.log(c.net+'  '+c.pullup.ref+'='+c.pullup.ohms+'Ω  '+a.bits+' bit  ±'+a.margin+' 码');
    console.log(c.keys.map(k=>k.ref+' / '+k.resistor+'='+k.ohms+'Ω').join('    '));
    for (const f of a.conflicts) console.log('误判风险  '+f.a+' ↔ '+f.b+'  重叠 '+f.low+'–'+f.high);
    if (a.suggestions.length) {
      const t=a.suggestions[0];
      console.log('候选值  '+t.resistor+'  '+t.from+'Ω → '+t.to+'Ω  复算后最小间隔 '+t.clearance+' 个空码');
    } else if (a.conflicts.length) console.log('搜索范围内没有可消除全部冲突的单支路 E24 替换方案');
    else console.log('未发现单键误判  最小间隔 '+a.clearance+' 个空码');
  }
  console.log('报告  '+stem+'.html');
  return {pass:0,conflict:1,review:2}[status];
}

if (process.argv[1] && (await import('node:url')).pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try { process.exitCode = await run(process.argv.slice(2)); }
  catch(err) { console.error(err.message); process.exitCode=3; }
}
