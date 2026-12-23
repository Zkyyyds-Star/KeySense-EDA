// 复用 CLI 的实际解析、计算与报告模块。没有网络或打包器依赖。
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { Script } from 'node:vm';

const root = new URL('../', import.meta.url);
const read = async path => (await readFile(new URL(path, root), 'utf8'))
  .replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
const cases = { conflict: 'conflict', fixed: 'pass', normal: 'pass', broken: 'review' };
const samples = {};
for (const id of Object.keys(cases)) {
  samples[id] = JSON.parse(await read(`examples/${id}.enet`));
}

// 只解包这四个自有模块的命名函数。模块作用域分隔，新增导入时在构建阶段报错。
async function moduleBody(name, exported, imports = []) {
  let src = await read(`src/${name}.mjs`);
  for (const [fn, path] of imports) {
    const statement = `import { ${fn} } from './${path}.mjs';`;
    if (!src.includes(statement)) throw new Error(`需更新 ${name} 的离线模块依赖：${fn}`);
    src = src.replace(statement, '');
  }
  src = src.replace(/^export (?=(?:function|const|let|var|class) )/gm, '');
  const params = imports.map(([fn]) => fn).join(', ');
  return `const ${exported} = ((${params}) => {\n${src}\nreturn ${exported};\n})(${params});`;
}

const engine = (await Promise.all([
  moduleBody('netlist', 'extractCircuit'),
  moduleBody('analyze', 'analyze'),
  moduleBody('check', 'check', [['extractCircuit', 'netlist'], ['analyze', 'analyze']]),
  moduleBody('report', 'renderReport'),
])).join('\n\n');

const boot = (await read('src/web.mjs')).replace(/^export function startWeb/m, 'function startWeb');
const inline = (`(() => {
'use strict';
${engine}
${boot}
startWeb(check, renderReport, JSON.parse(document.getElementById('samples').textContent));
})();`).replace(/<\/script/gi, '<\\/script');
new Script(inline, { filename: 'KeySense.inline.js' });
const html = (await read('src/web.html'))
  .replace('/*__SAMPLES__*/', () => JSON.stringify(samples).replaceAll('<', '\\u003c'))
  .replace('/*__APP__*/', () => inline);

// 测试最终 HTML 中的实际程序，检查换阻预览所需的全部状态是否可用。
const source = html.match(/<script id="app">([\s\S]+?)<\/script>/)?.[1];
const json = html.match(/<script type="application\/json" id="samples">([^<]+)<\/script>/)?.[1];
if (source !== inline || !json) throw new Error('离线脚本或数据嵌入失败');
const embedded = JSON.parse(json);
const core = source.slice(0, source.lastIndexOf('\nstartWeb('));
const { check, renderReport } = new Script(core + '\nreturn {check,renderReport};})();').runInNewContext();
for (const [id, status] of Object.entries(cases)) {
  const result = check(embedded[id], {}, id + '.enet');
  if (result.status !== status) throw new Error(`${id} 预期 ${status}，得到 ${result.status} ${result.reason}`);
  const report = renderReport(result);
  if (!report.startsWith('<!doctype html>') || (id === 'conflict' && !report.includes('data-trial="0"'))) {
    throw new Error(`${id} 离线报告未生成或缺少试算方案`);
  }
  console.log(`${id}.enet → ${result.status}`);
}

if (!process.argv.includes('--check')) {
  await mkdir(new URL('docs/', root), { recursive: true });
  await writeFile(new URL('docs/KeySense.html', root), html, 'utf8');
  console.log(`已生成 docs/KeySense.html（${Math.ceil(Buffer.byteLength(html) / 1024)} KiB）`);
}
