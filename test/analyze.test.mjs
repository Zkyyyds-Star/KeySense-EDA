import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyze.mjs';

function circuit(values = [2000, 3000, 1200], tolerance = 0.01) {
  return {
    net: 'ADC_KEY',
    pullup: { ref: 'R1', ohms: 10000, tolerance },
    keys: values.map((ohms, index) => ({
      ref: 'SW' + (index + 1), resistor: 'R' + (index + 2), ohms, tolerance,
    })),
  };
}

test('2 kΩ 与 3 kΩ 并联恰好等于 1.2 kΩ，交叠区间包含两端', () => {
  const r = analyze(circuit());
  assert.equal(r.bits, 12);
  assert.equal(r.margin, 2);
  assert.equal(r.states.length, 7);
  assert.deepEqual(r.states.find(s => s.id === 'SW1+SW2'), {
    id: 'SW1+SW2', keys: ['SW1', 'SW2'], low: 428, mid: 439, high: 449,
  });
  assert.deepEqual(r.conflicts, [{ a: 'SW3', b: 'SW1+SW2', low: 428, high: 449 }]);
  assert.equal(r.clearance, 0);
});

test('1.3 kΩ 支路在 1% 时有间隔，5% 时重新交叠，1.5 kΩ 时单键可区分', () => {
  const narrow = analyze(circuit([2000, 3000, 1300]));
  assert.deepEqual(narrow.conflicts, []);
  assert.equal(narrow.clearance, 10);
  assert.deepEqual(narrow.suggestions, []);
  const wide = analyze(circuit([2000, 3000, 1300], 0.05));
  assert.deepEqual(wide.conflicts, [{ a: 'SW3', b: 'SW1+SW2', low: 428, high: 482 }]);
  assert.deepEqual(wide.suggestions[0], { resistor: 'R4', from: 1300, to: 1500, clearance: 4 });
  const fixed = analyze(circuit([2000, 3000, 1500], 0.05));
  assert.equal(fixed.clearance, 4);
  assert.deepEqual(fixed.conflicts, []); // 两组双键仍可能重叠，均不会冒充单键。
});

test('不同容差支路并联的边界与独立枚举角点一致', () => {
  const c = circuit([2200, 4700]);
  c.keys[1].tolerance = 0.05;
  c.pullup.tolerance = 0.02;
  const result = analyze(c, { bits: 10, margin: 3 });
  const samples = [];
  for (const ra of [2178, 2222]) {
    for (const rb of [4465, 4935]) {
      for (const up of [9800, 10200]) samples.push(1023 / (1 + up/ra + up/rb));
    }
  }
  const pair = result.states.find(s => s.id === 'SW1+SW2');
  assert.equal(pair.low, Math.floor(Math.min(...samples)) - 3);
  assert.equal(pair.high, Math.ceil(Math.max(...samples)) + 3);
});

test('满量程附近识别空闲冲突，码值相邻但无交集时不报告冲突', () => {
  const c = circuit([60000], 0);
  const adjacent = analyze(c, { bits: 3, margin: 0 });
  assert.equal(adjacent.clearance, 0);
  assert.deepEqual(adjacent.conflicts, []);
  const overlap = analyze(c, { bits: 3, margin: 1 });
  assert.deepEqual(overlap.conflicts, [{ a: 'SW1', b: 'idle', low: 6, high: 7 }]);
  assert.deepEqual(overlap.states.find(s => s.id === 'idle'), { id: 'idle', keys: [], low: 6, mid: 7, high: 7 });
  assert.equal(analyze(circuit([1])).states[0].low, 0);
});

test('两个单键共享一个码值也算冲突，极端容差下保留同支路双键误判', () => {
  const c = circuit([10000, 10000], 0);
  const r = analyze(c, { bits: 3, margin: 0 });
  assert.ok(r.conflicts.some(v => v.a === 'SW1' && v.b === 'SW2'));
  assert.ok(r.conflicts.some(v => v.a === 'SW1' && v.b === 'SW1+SW2' && v.low === 3 && v.high === 3));
  const skew = analyze(circuit([1000, 100000], 0.05));
  assert.ok(skew.conflicts.some(v => v.a === 'SW1' && v.b === 'SW1+SW2'));
});

test('每条换阻建议独立复算后均消除全局冲突，不修改输入', () => {
  for (const input of [circuit(), circuit([2200, 2200]), circuit([2000, 3000, 1300], 0.05)]) {
    const before = structuredClone(input);
    const { suggestions } = analyze(input);
    assert.deepEqual(input, before);
    assert.ok(suggestions.length > 0 && suggestions.length <= 5);
    let lastChange = 0;
    for (const { resistor, from, to, clearance } of suggestions) {
      const changed = structuredClone(input);
      const key = changed.keys.find(k => k.resistor === resistor);
      assert.equal(key.ohms, from);
      assert.notEqual(to, from);
      assert.ok(to >= from / 2 && to <= 2 * from);
      const change = Math.abs(to - from) / from;
      assert.ok(change >= lastChange);
      lastChange = change;
      key.ohms = to;
      const after = analyze(changed);
      assert.deepEqual(after.conflicts, []);
      assert.equal(after.clearance, clearance);
    }
  }
});

test('两组独立同值冲突不能靠改一颗电阻解决', () => {
  const r = analyze(circuit([1000, 1000, 4700, 4700]));
  assert.ok(r.conflicts.length >= 2);
  assert.deepEqual(r.suggestions, []);
});

test('缺失容差必须人工补充，默认值不覆盖已知容差或显式零容差', () => {
  const c = circuit();
  c.keys[0].tolerance = 0;
  c.keys[2].tolerance = 0.05;
  const expected = analyze(c);
  delete c.keys[1].tolerance;
  assert.throws(() => analyze(c), /R3.*容差/);
  assert.deepEqual(analyze(c, { tolerance: 0.01 }), expected);
  delete c.pullup.tolerance;
  assert.throws(() => analyze(c), /R1.*容差/);
  assert.deepEqual(analyze(c, { tolerance: 0.01 }), expected);
});

test('拒绝不完整、重复或超出计算范围的输入', () => {
  assert.throws(() => analyze(null), /按键/);
  assert.throws(() => analyze(circuit([])), /按键/);
  assert.throws(() => analyze(circuit(Array(17).fill(2200))), /按键/);
  for (const v of [0, -1, undefined, NaN, Infinity, '1k', 1e8]) {
    assert.throws(() => analyze(circuit([v])), /R2.*阻值/);
  }
  assert.throws(() => analyze(circuit([1000], 1)), /容差/);
  const duplicate = circuit();
  duplicate.keys[1].resistor = 'r1';
  assert.throws(() => analyze(duplicate), /重复/);
  for (const bits of [1, 32, 8.5, NaN]) assert.throws(() => analyze(circuit(), { bits }), /位数/);
  for (const margin of [-1, 1.5, 4096, NaN]) assert.throws(() => analyze(circuit(), { margin }), /余量/);
});
