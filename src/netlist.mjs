// 嘉立创专业版 .enet 2.x。按网络建邻接表，不能按器件次序猜测配对。
function requireData(ok, reason) {
  if (!ok) throw new Error(reason);
}

export function resistance(text) {
  const s = String(text ?? '').trim().replace(/\s*(Ω|Ω|ohms?)$/i, '').replace(/\s/g, '');
  // 小写 m 是毫欧，不能解作兆欧。电阻上的 R、K、M 可作为小数点。
  const m = /^(\d+(?:\.\d+)?)([rRkKM]?)(\d*)$/.exec(s);
  if (!m || (m[3] && m[1].includes('.'))) return NaN;
  return Number(m[1] + (m[3] ? '.' + m[3] : '')) *
    ({'':1,r:1,R:1,k:1000,K:1000,M:1000000})[m[2]];
}

function resistorInfo(part, fallback) {
  const {ref, props} = part;
  const ohms = resistance(props.Value ?? props['阻值'] ?? props.Resistance);
  requireData(Number.isFinite(ohms) && ohms > 0, ref + ' 缺少明确的正电阻值，请核对 Value 或阻值属性');
  const raw = String(props.Tolerance ?? props['精度'] ?? props['容差'] ?? '').trim();
  let tolerance = fallback;
  if (raw) {
    const match = /^(?:±|\+\/-)?\s*(\d+(?:\.\d+)?)\s*[%％]$/.exec(raw);
    requireData(match, ref + ' 容差格式无法识别，请使用 ±1% 这样的百分数');
    tolerance = Number(match[1]) / 100;
  }
  requireData(tolerance != null, ref + ' 缺少容差，请在器件属性中填写或设置缺省容差');
  return {ohms, tolerance, toleranceSource: raw ? 'netlist' : 'fallback'};
}

function buildGraph(data) {
  requireData(data && /^2\./.test(data.version) && data.components && typeof data.components === 'object' &&
    !Array.isArray(data.components), '请载入嘉立创专业版 2.x 格式的 .enet 网表');
  const nets = new Map();
  const seen = new Set();
  for (const c of Object.values(data.components)) {
    const ref = c?.props?.Designator;
    requireData(typeof ref === 'string' && ref.trim() && c.pinInfoMap && typeof c.pinInfoMap === 'object',
      '网表缺失元件位号或引脚表，无法确认所有连接');
    requireData(!seen.has(ref.toUpperCase()), ref + ' 位号重复，请检查分部件及重复标注');
    seen.add(ref.toUpperCase());
    const pins = Object.entries(c.pinInfoMap).map(([num,p]) => {
      requireData(typeof p?.net === 'string', ref + ' 引脚缺少网络字段');
      return {number: String(p.number ?? num), net: p.net};
    });
    const part = {ref, props:c.props, pins};
    for (const pin of pins) {
      if (!pin.net) continue;
      if (!nets.has(pin.net)) nets.set(pin.net, []);
      nets.get(pin.net).push({part, pin});
    }
  }
  return nets;
}

function kind(part) {
  if (/^R\d+$/i.test(part.ref)) return 'R';
  if (/^(SW|KEY|K|S)\d+$/i.test(part.ref)) return 'S';
  return '?';
}

function otherPin({part, pin}) {
  requireData(part.pins.length === 2, part.ref + ' 不是双端器件，请核实触点定义');
  const other = part.pins.find(p => p !== pin);
  requireData(other?.net && other.net !== pin.net, part.ref + ' 存在悬空引脚或两端同网');
  return other.net;
}

export function extractCircuit(data, options = {}) {
  const {net='ADC_KEY', vcc='VCC', gnd='GND', sense, tolerance} = options;
  requireData([net,vcc,gnd].every(s => typeof s === 'string' && s.trim()) && new Set([net,vcc,gnd]).size===3,
    '采样、电源和地必须是三个不同的网络');
  const nets = buildGraph(data);
  const attached = nets.get(net);
  requireData(attached?.length, '找不到采样网络 ' + net + '，请核对网络名称');
  const keys = [];
  let pullup, sensed = false;
  for (const edge of attached) {
    const {part, pin} = edge;
    const id = part.ref + '.' + pin.number;
    if (sense && id === sense) {
      requireData(!sensed && kind(part)==='?' && /^U\d+$/i.test(part.ref), '请只指定一个已确认的高阻 ADC 输入引脚，例如 U1.3');
      sensed = true;
      continue;
    }
    requireData(kind(part)!=='?', net + ' 还有未建模的连接 ' + id +
      '，请核对负载、内部上拉和采样引脚。只有确定为高阻 ADC 输入时才可指定 sense');
    const mid = otherPin(edge);
    if (mid === vcc) {
      requireData(!pullup && kind(part)==='R', net + ' 需要且只支持一个上拉电阻');
      pullup = {ref:part.ref, ...resistorInfo(part,tolerance)};
      continue;
    }
    requireData(mid !== gnd, part.ref + ' 直接接地，不符合独立电阻串联常开按键的模型');
    const links = nets.get(mid);
    requireData(links?.length === 2, part.ref + ' 支路的中间网络 ' + mid + ' 有分叉或断线');
    const next = links.find(x=>x.part!==part);
    requireData(next && otherPin(next)===gnd, part.ref + ' 支路未通过第二个元件接到 ' + gnd);
    const [r,sw] = kind(part)==='R' ? [part,next.part] : [next.part,part];
    requireData(kind(r)==='R' && kind(sw)==='S', part.ref + ' 支路没有一对可识别的电阻和按键');
    const descriptor = [sw.props['LCSC Part Name'],sw.props.DeviceName,sw.props.Description,sw.props.Value].join(' ');
    requireData(!/常闭|normally.closed|\bNC\b|继电器/i.test(descriptor) &&
      /轻触|按键|按钮|常开|momentary|tactile|push[ -]?button|SW_Push/i.test(descriptor),
      sw.ref + ' 缺少可用的按键信息，需核实为常开按键并补充器件描述');
    keys.push({ref:sw.ref, resistor:r.ref, via:mid, ...resistorInfo(r,tolerance)});
  }
  requireData(!sense || sensed, '指定的 ADC 输入 ' + sense + ' 不在采样网络上');
  requireData(pullup && keys.length, '没有找到连接 ' + vcc + ' 的唯一上拉电阻或有效按键支路');
  requireData(options.expect == null || options.expect === keys.length,
    '预期 ' + options.expect + ' 个按键，实际只识别到 ' + keys.length + ' 个。请检查采样网络处的断线或额外支路');
  keys.sort((a,b)=>a.ref.localeCompare(b.ref,'en',{numeric:true}));
  return {net,vcc,gnd,sense:sense||null,pullup,keys};
}
