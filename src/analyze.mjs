// 每个按下的按键经各自的电阻接地，上拉电源与 ADC 参考电压同源。
// 电阻容差为比例（1% = 0.01），margin 为附加的整数 ADC 码数。
const E24 = [
  10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30,
  33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91,
];

function readCircuit(circuit, defaultTolerance) {
  if (!Array.isArray(circuit?.keys) || circuit.keys.length < 1 || circuit.keys.length > 16) {
    throw new Error('需要 1–16 个独立按键支路');
  }
  const seen = new Set();
  function checkRef(ref) {
    if (typeof ref !== 'string' || !ref.trim() || ref.trim() !== ref || ref.includes('+') || /^idle$/i.test(ref)) {
      throw new Error('缺少有效位号，位号不可包含 + 或使用保留字 idle');
    }
    const id = ref.toUpperCase();
    if (seen.has(id)) throw new Error('位号重复：' + ref);
    seen.add(id);
  }
  function readResistor(part, ref) {
    checkRef(ref);
    const ohms = part.ohms;
    if (!Number.isFinite(ohms) || ohms < 1 || ohms > 1e7) {
      throw new Error(ref + ' 阻值缺失或超出支持范围（1 Ω 至 10 MΩ）');
    }
    const tolerance = part.tolerance ?? defaultTolerance;
    if (tolerance == null) throw new Error(ref + ' 缺少容差，请补充器件容差或指定默认容差');
    if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance > 0.2) {
      throw new Error(ref + ' 容差必须为 0 至 0.2 的比例值（1% 请填 0.01）');
    }
    return { ohms, tolerance };
  }
  const pullup = readResistor(circuit.pullup, circuit.pullup?.ref);
  const keys = Array.from(circuit.keys, key => {
    checkRef(key?.ref);
    return { ref: key.ref, resistor: key.resistor, ...readResistor(key, key.resistor) };
  });
  return { pullup, keys };
}

const endpoint = (r, sign) => r.ohms * (1 + sign * r.tolerance);

function evaluate(pullup, keys, fullScale, margin) {
  function state(first, second) {
    // 下臂越大，读数越大。双键必须分别取各自的容差端点后再并联。
    function code(sign) {
      const a = endpoint(first, sign);
      const b = second && endpoint(second, sign);
      const down = second ? (a * b) / (a + b) : a;
      return (fullScale * down) / (down + endpoint(pullup, -sign));
    }
    const refs = second ? [first.ref, second.ref] : [first.ref];
    return {
      id: refs.join('+'), keys: refs,
      low: Math.max(0, Math.floor(code(-1)) - margin),
      mid: Math.round(code(0)),
      high: Math.min(fullScale, Math.ceil(code(1)) + margin),
    };
  }
  const states = keys.map(key => state(key));
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) states.push(state(keys[i], keys[j]));
  }
  states.push({ id: 'idle', keys: [], low: fullScale - margin, mid: fullScale, high: fullScale });

  // 仅区分单键。两个双键组合互相重叠不会造成单键误判。
  const conflicts = [];
  let clearance = fullScale;
  for (let i = 0; i < keys.length; i++) {
    const a = states[i];
    for (const b of states.slice(i + 1)) {
      const low = Math.max(a.low, b.low);
      const high = Math.min(a.high, b.high);
      if (low <= high) conflicts.push({ a: a.id, b: b.id, low, high });
      clearance = Math.min(clearance, Math.max(0, low - high - 1));
    }
  }
  return { states, conflicts, clearance };
}

function suggest(pullup, keys, fullScale, margin, conflicts) {
  if (!conflicts.length) return [];
  const suggestions = [];
  for (const key of keys) {
    // 不含该支路的冲突无法通过修改该支路消除。
    if (!conflicts.every(({ a, b }) => a === key.ref || b.split('+').includes(key.ref))) continue;
    const from = key.ohms;
    const decade = Math.floor(Math.log10(from));
    for (let exponent = decade - 1; exponent <= decade + 1; exponent++) {
      for (const base of E24) {
        const to = Number(base + 'e' + (exponent - 1));
        if (to === from || to < 1 || to > 1e7 || to < from / 2 || to > from * 2) continue;
        const revised = keys.map(k => k === key ? { ...k, ohms: to } : k);
        const trial = evaluate(pullup, revised, fullScale, margin);
        if (!trial.conflicts.length) {
          suggestions.push({ resistor: key.resistor, from, to, clearance: trial.clearance });
        }
      }
    }
  }
  const change = s => Math.abs(s.to - s.from) / s.from;
  suggestions.sort((a, b) => change(a) - change(b) || b.clearance - a.clearance);
  return suggestions.slice(0, 5);
}

/** 检查稳定读数区间。clearance 为最小空码数，是否重叠请检查 conflicts。 */
export function analyze(circuit, options = {}) {
  const { bits = 12, margin = 2, tolerance } = options;
  if (!Number.isInteger(bits) || bits < 2 || bits > 24) throw new Error('ADC 位数须为 2–24 的整数');
  const fullScale = 2 ** bits - 1;
  if (!Number.isInteger(margin) || margin < 0 || margin > fullScale) {
    throw new Error('ADC 余量须为 0 至满量程之间的整数码数');
  }
  const { pullup, keys } = readCircuit(circuit, tolerance);
  const result = evaluate(pullup, keys, fullScale, margin);
  const suggestions = suggest(pullup, keys, fullScale, margin, result.conflicts);
  return { bits, margin, ...result, suggestions };
}
