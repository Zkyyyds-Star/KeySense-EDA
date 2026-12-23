import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { analyze } from '../src/analyze.mjs';
import { renderReport } from '../src/report.mjs';

function fixture(ohms = [2000, 3000, 1200]) {
  const circuit = {
    net: 'ADC_KEY',
    pullup: { ref: 'R1', ohms: 10000, tolerance: 0.01 },
    keys: ohms.map((r, i) => ({
      ref: 'SW' + (i+1), resistor: 'R' + (i+2), ohms: r, tolerance: 0.01,
    })),
  };
  const analysis = analyze(circuit);
  for (const s of analysis.suggestions) {
    const keys = circuit.keys.map(k => k.resistor === s.resistor ? { ...k, ohms: s.to } : k);
    s.states = analyze({ ...circuit, keys }).states;
  }
  return {
    source: 'demo.enet', status: analysis.conflicts.length ? 'conflict' : 'pass', circuit, analysis,
  };
}

const body = html => html.match(/<main[^>]*>([\s\S]+?)<\/main>/)[1];

// Execute the actual click/change handlers without installing a browser dependency.
function controls(html) {
  const handlers = {};
  const panel = {
    innerHTML: body(html),
    addEventListener(name, fn) { handlers[name] = fn; },
    querySelector() { return null; },
  };
  const elements = {
    panel,
    model: { textContent: html.match(/id="model">([\s\S]+?)<\/script>/)[1] },
    print: { addEventListener() {} },
  };
  const js = html.match(/<script>([\s\S]+?)<\/script>/)[1];
  runInNewContext(js, { document: { getElementById: id => elements[id] } });
  return {
    preview(index) {
      handlers.click({ target: { closest: () => ({ dataset: { trial: String(index) } }) } });
      return panel.innerHTML;
    },
    select(index) {
      handlers.change({ target: { id: 'conflict-picker', value: String(index) } });
      return panel.innerHTML;
    },
  };
}

test('冲突报告显示位号、区间和原始值，换阻试算后可恢复', () => {
  const result = fixture();
  const original = structuredClone(result);
  const html = renderReport(result);
  assert.match(body(html), /SW1 \+ SW2，可能误判为 SW3/);
  assert.match(body(html), /428–449/);
  assert.match(body(html), /重叠 22 个码值/);
  assert.match(body(html), /data-trial="0"/);
  const ui = controls(html);
  for (const [i, s] of result.analysis.suggestions.entries()) {
    const preview = ui.preview(i);
    assert.match(preview, /试算通过/);
    assert.match(preview, /原始范围/);
    assert.ok(preview.includes('仅试算 ' + s.resistor));
    assert.ok(preview.includes('最少间隔 ' + s.clearance + ' 个空码'));
  }
  assert.equal(ui.preview(-1), body(html));
  assert.deepEqual(result, original);
});

test('多组重叠可以换组核对，无可行解时不提供试算', () => {
  const html = renderReport(fixture([2000, 2000, 2000]));
  assert.match(body(html), /冲突组/);
  assert.doesNotMatch(body(html), /data-trial=/);
  assert.match(controls(html).select(1), /SW1 与 SW3 的读数有重叠/);
});

test('正常设计显示最近的一组和空闲状态', () => {
  for (const values of [[2000, 3000, 1500], [1000]]) {
    const content = body(renderReport(fixture(values)));
    assert.match(content, /未发现单键识别冲突/);
    assert.match(content, /最接近的两种状态/);
    assert.match(content, /空闲/);
    assert.doesNotMatch(content, /NaN|undefined|data-trial=/);
  }
});

test('未能完成检查时展示复核原因，不生成通过结论', () => {
  const content = body(renderReport({
    status: 'review', analysis: null, circuit: null, reason: 'R1 缺少容差',
  }));
  assert.match(content, /待复核/);
  assert.match(content, /R1 缺少容差/);
  assert.doesNotMatch(content, /检查通过|试算通过|undefined|data-trial=/);
});

test('网表字段以文本显示，隐藏来源目录、隐藏无关顶层字段', () => {
  const label = '</script><b>示例 & "1"</b>';
  const result = fixture();
  result.circuit.net = label;
  result.source = 'C:\\private-work\\a&b.enet';
  result.extra = 'private-info';
  const html = renderReport(result);
  assert.ok(!html.includes(label));
  assert.doesNotMatch(html, /private-work|private-info/);
  assert.match(html, /a&amp;b\.enet/);
  assert.match(body(html), /&lt;\/script&gt;&lt;b&gt;/);
  assert.match(controls(html).preview(0), /&lt;\/script&gt;&lt;b&gt;/);
  assert.equal(html.match(/<\/script>/g).length, 2);
});
