// This function is also embedded in the standalone report. Keep it dependency-free.
function reportPanel(result, selected = -1, focus = 0) {
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  const number = value => Number.isFinite(value) ? value : 0;
  const digits = value => String(Number(value.toPrecision(6)));
  const ohms = value => {
    if (!Number.isFinite(value)) return '未注明';
    const [factor, unit] = value >= 1e6 ? [1e6, 'MΩ'] : value >= 1e3 ? [1e3, 'kΩ'] : [1, 'Ω'];
    return digits(value / factor) + ' ' + unit;
  };
  const tolerance = t => Number.isFinite(t) ? '±' + digits(100 * t) + '%' : '未注明';
  const name = s => s.keys.map(esc).join(' + ') || '空闲';
  const span = s => esc(s.low) + '–' + esc(s.high);
  const { analysis, circuit } = result;
  const review = message => `
    <section class="card verify">
      <div class="verify-icon" aria-hidden="true">?</div>
      <div><span class="pill review">待复核</span>
        <h1>还不能判断是否会误触</h1>
        <p class="reason">${esc(message || '缺少可核实的电路信息。')}</p>
        ${circuit?.net ? `<p>当前网络 <code>${esc(circuit.net)}</code></p>` : ''}
        <hr>
        <h2>复核后再运行检查</h2>
        <p>对照原理图确认 ADC 网络、上拉和各按键的接线，核实电阻阻值与容差。改图后请重新导出网表。</p>
      </div>
    </section>`;
  if (result.status === 'review' || !analysis?.states?.length || !circuit?.keys?.length) {
    return review(result.reason);
  }

  const base = analysis.states;
  const byId = new Map(base.map(s => [s.id, s]));
  const conflicts = analysis.conflicts || [];
  if (!!conflicts.length !== (result.status === 'conflict') || !['conflict', 'pass'].includes(result.status)) {
    return review('检测状态和冲突记录不一致，请核对输入文件。');
  }

  // Compare only pairs that include at least one single key, as in the analyzer.
  const gap = (a, b) => Math.max(b.low - a.high, a.low - b.high) - 1;
  const closest = () => {
    let best, smallest = Infinity;
    for (const a of base.filter(s => s.keys.length === 1)) {
      for (const b of base) {
        if (a !== b && gap(a, b) < smallest) {
          smallest = gap(a, b);
          best = [a, b];
        }
      }
    }
    return best;
  };
  const first = pair => {
    const [one, two] = pair;
    return two?.keys?.length > one?.keys?.length ? [two, one] : pair;
  };
  const entry = conflicts[focus] || conflicts[0];
  const original = first((entry ? [byId.get(entry.a), byId.get(entry.b)] : closest()) || []);
  if (!original[0] || !original[1]) return review('缺少可对照的按键读数。');

  const suggestions = (analysis.suggestions || []).filter(s =>
    s.states?.length === base.length && s.states.every(state => byId.has(state.id)));
  const trial = entry ? suggestions[selected] : null;
  const active = trial ? new Map(trial.states.map(s => [s.id, s])) : byId;
  const [a, b] = original.map(s => active.get(s.id));
  const min = Math.max(a.low, b.low);
  const max = Math.min(a.high, b.high);
  const overlap = min <= max;
  const title = trial ? '换阻后，单键与其他状态的区间已分开'
    : !entry ? '未发现单键识别冲突'
    : a.keys.length === 2 && b.keys.length === 1
      ? `同时按下 ${name(a)}，可能误判为 ${name(b)}`
      : `${name(a)} 与 ${name(b)} 的读数有重叠`;
  const minGap = number(trial ? trial.clearance : analysis.clearance);
  const body = trial
    ? `仅试算 ${esc(trial.resistor)} 从 ${ohms(trial.from)} 改为 ${ohms(trial.to)}，全部受检组合最少间隔 ${minGap} 个空码。`
    : entry
      ? `${esc(conflicts.length)} 组读数存在重叠。当前两种状态都可能读到 ${min}–${max}，仅凭读数无法可靠区分。`
      : `在当前参数下，单键与其他受检状态之间最少相隔 ${minGap} 个空码。`;

  const options = conflicts.length > 1 ? `
    <label class="picker">冲突组
      <select aria-label="查看冲突组" id="conflict-picker">
        ${conflicts.map(({a, b}, i) => `<option value="${i}" ${i === focus ? 'selected' : ''}>${i+1} · ${esc(a)} / ${esc(b)}</option>`).join('')}
      </select>
    </label>` : '';
  // Keep one axis for the two original states and their proposed replacements.
  const focusStates = [...original, a, b];
  const l = Math.min(...focusStates.map(s => s.low));
  const h = Math.max(...focusStates.map(s => s.high));
  const full = 2 ** number(analysis.bits);
  const pad = Math.max(4, Math.ceil((h-l+1) * 0.19));
  const left = Math.max(0, l-pad), right = Math.min(full-1, h+pad);
  const scale = 100 / Math.max(1, right - left + 1);
  const position = (low, high) => `left:${number((low-left)*scale)}%;width:${number((high-low+1)*scale)}%`;
  const ticks = Array.from({length: 5}, (_, i) => Math.round(left + i * (right-left) / 4));
  const bar = (s, i) => `
    <div class="state">
      <div class="label"><strong>${name(s)}</strong><small>${['空闲','单键','双键'][s.keys.length] || ''}</small></div>
      <div class="track" aria-hidden="true">
        ${trial ? `<div class="old" style="${position(original[i].low,original[i].high)}"></div>` : ''}
        <div class="band color${i}" style="${position(s.low, s.high)}"></div>
        ${overlap ? `<div class="overlap" style="${position(min,max)}"></div>` : ''}
        <div class="point" style="left:${number((s.mid-left+.5)*scale)}%"></div>
      </div>
      <div class="readout"><strong>${span(s)}</strong><small>${trial ? '原 ' + span(original[i]) : '标称 ' + esc(s.mid)}</small></div>
    </div>`;
  const chart = `
    <section class="card ranges" aria-label="两种状态的 ADC 读数区间">
      <div class="section-head"><h2>${trial ? '换阻前后对比' : entry ? '冲突定位' : '最接近的两种状态'}</h2>${options}</div>
      <div class="legend">
        <span><i class="sample"></i>标称读数</span>
        ${trial ? '<span><i class="previous"></i>原始区间</span>' : ''}
        <span><i class="${overlap ? 'danger-sample' : 'safe-sample'}"></i>${overlap ? '重叠 ' + (max-min+1) + ' 个码值' : '相隔 ' + gap(a,b) + ' 个空码'}</span>
      </div>
      <div class="plot">
        ${bar(a, 0)}${bar(b, 1)}
        <div class="axis" aria-hidden="true"><span>ADC 码值</span><div>${ticks.map(t => `<span>${t}</span>`).join('')}</div><span>取值范围</span></div>
      </div>
      <div class="note">${overlap ? '斜纹区域表示两种状态都可能出现的读数。' : trial ? '灰色短条为原始范围，彩色条为换阻后的估算范围。' : '这里放大了间隔最小的一组读数。'}空码指两个区间之间未被占用的整数码值。</div>
    </section>`;

  const stats = `<dl class="inputs">
    <div><dt>采样网络</dt><dd>${esc(circuit.net)}</dd></div>
    <div><dt>上拉 ${esc(circuit.pullup.ref)}</dt><dd>${ohms(circuit.pullup.ohms)} · ${tolerance(circuit.pullup.tolerance)}</dd></div>
    <div><dt>ADC 分辨率</dt><dd>${esc(analysis.bits)} 位</dd></div>
    <div><dt>额外余量</dt><dd>±${esc(analysis.margin)} 码</dd></div>
  </dl>`;
  const advice = entry ? `
    <section class="card advice">
      <div class="section-head"><h2>换阻试算</h2>
        ${trial ? '<button type="button" data-trial="-1" class="restore">恢复原始值</button>' : '<span class="label-small">E24 标准阻值</span>'}
      </div>
      ${suggestions.length ? `<p>每次只换一只电阻。以下方案均已复算全部受检组合。</p>
        <div class="choices">
          ${suggestions.map((s,i) => `<button type="button" data-trial="${i}" class="choice" aria-pressed="${selected === i}">
            <span class="replacement"><strong>${esc(s.resistor)}</strong> ${ohms(s.from)} <span aria-hidden="true">→</span> ${ohms(s.to)}</span>
            <span class="detail">最小间隔 ${esc(s.clearance)} 个空码</span><span class="trial-link">${selected === i ? '当前试算' : '预览 ›'}</span>
          </button>`).join('')}
        </div>` :
        '<p>在候选范围内，调整一只支路电阻无法消除全部已知冲突。请复核阻值、按键数量和采样要求。</p>'}
    </section>`
    : `<section class="card advice">
      <div class="section-head"><h2>检查范围</h2></div>
      <div class="totals">
      ${['空闲','单键','双键'].map((label,i) => `<div><strong>${base.filter(s => s.keys.length === i).length}</strong>${label}状态</div>`).join('')}
      </div><p>已逐一比较每个单键与其他单键、双键和空闲状态。更换电阻或调整采样参数后，请重新检查。</p>
      </section>`;

  const changed = key => trial && key.resistor === trial.resistor;
  const branchRows = circuit.keys.map(k => `
    <tr${changed(k) ? ' class="changed"' : ''}>
      <th scope="row">${esc(k.ref)}</th><td>${esc(k.resistor)}</td>
      <td>${changed(k) ? `<s>${ohms(k.ohms)}</s> ${ohms(trial.to)}` : ohms(k.ohms)}</td>
      <td>${tolerance(k.tolerance)}</td>
    </tr>`).join('');
  const trouble = new Set(conflicts.flatMap(c => [c.a,c.b]));
  const stateRows = Array.from(active.values()).sort((x,y) => x.mid-y.mid).map(s => {
    const old = byId.get(s.id);
    const flagged = !trial && trouble.has(s.id);
    const onChart = s.id === a.id || s.id === b.id;
    return `<tr${onChart ? ' class="focus-row"' : ''}>
      <th scope="row">${name(s)}</th><td>${esc(s.mid)}</td><td>${span(s)}</td>
      ${trial ? `<td>${span(old)}</td>` : ''}
      <td>${flagged ? '<span class="warn">区间重叠</span>' : s.keys.length === 1 ? '可区分' : '与单键分开'}</td>
    </tr>`;
  }).join('');
  return `
    <section class="summary ${overlap ? 'risk' : 'ok'}" aria-live="polite">
      <div class="finding">
        <span class="pill">${overlap ? '发现冲突' : trial ? '试算通过' : '检查通过'}</span>
        <h1>${title}</h1><p>${body}</p>
      </div>
      ${stats}
    </section>
    <div class="columns">${chart}${advice}</div>
    <div class="columns lower">
      <section class="card">
        <div class="section-head"><h2>全部读数</h2><span class="label-small">${base.length} 种状态 · 按标称值排序</span></div>
        <div class="scroll"><table aria-label="全部读数"><thead><tr><th>按键</th><th>标称值</th><th>${trial ? '试算范围' : '读数范围'}</th>${trial ? '<th>原始范围</th>' : ''}<th>判定</th></tr></thead>
        <tbody>${stateRows}</tbody></table></div>
      </section>
      <section class="card">
        <div class="section-head"><h2>按键支路</h2><span class="label-small">${circuit.keys.length} 个按键</span></div>
        <div class="scroll"><table aria-label="按键支路"><thead><tr><th>按键</th><th>电阻</th><th>阻值</th><th>容差</th></tr></thead><tbody>${branchRows}</tbody></table></div>
      </section>
    </div>`;
}


const css = `
:root{--ink:#142638;--soft:#536578;--edge:#dce4eb;--teal:#006e66;--mint:#e3f5f0;--red:#ac341e;--peach:#ffebe5;--blue:#2b65bf;--paper:#fff}
*{box-sizing:border-box}
body{margin:0;background:#f3f6f8;color:var(--ink);font:14px/1.6 system-ui,"Microsoft YaHei","PingFang SC",sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.container{max-width:1224px;width:94%;margin:auto}
header{background:var(--paper);border-bottom:1px solid var(--edge)}
nav,.brand,.section-head,.legend,.legend span,.summary,.totals,.verify,.axis,.source{display:flex;align-items:center}
nav,.summary,.section-head,.axis{justify-content:space-between}
nav{min-height:62px;gap:18px}
.brand{gap:10px;font-size:15px;font-weight:600;white-space:nowrap}
.brand b{font-size:20px;letter-spacing:-.6px}
.brand em{width:4px;height:4px;background:#8ca0b0;border-radius:50%}
.source{min-width:0;gap:14px;color:var(--soft);font-size:13px}
.source code{display:block;text-overflow:ellipsis;overflow:hidden;white-space:nowrap;min-width:0}
button,select{font:inherit;color:inherit;background:var(--paper);cursor:pointer;border-radius:8px;border:1px solid var(--edge);padding:6px 12px;white-space:nowrap}
button:hover,select:hover{border-color:var(--teal);color:var(--teal)}
:focus-visible{outline:3px solid #5098e6;outline-offset:3px}
h1,h2,p,dl,dd{margin:0}
h1{font-size:clamp(20px,2vw,27px);line-height:1.38;letter-spacing:-.025em;margin:7px 0 5px}
h2{font-size:17px;letter-spacing:-.02em}
.summary{gap:30px;padding:24px 0 23px}
.pill{display:inline-flex;gap:7px;align-items:center;border-radius:24px;padding:3px 10px;font-size:12px;font-weight:650}
.pill:before{content:"";width:7px;height:7px;background:currentColor;border-radius:50%}
.risk .pill{color:var(--red);background:var(--peach)}
.ok .pill{color:var(--teal);background:var(--mint)}
.review{color:#8f4b01;background:#fff0ce}
p,.detail,.label-small,.axis,.note,.legend,dt,small,.picker,footer{color:var(--soft)}
.inputs{display:grid;grid-template-columns:minmax(100px,1fr) minmax(165px,1fr);gap:10px 22px;flex:0 0 32%;border-left:1px solid #ccd6de;padding-left:30px}
dd{font-weight:650}
dt,.label-small,small,.detail,.axis{font-size:12px}
.columns{display:grid;grid-template-columns:minmax(0,1.8fr) minmax(330px,1fr);gap:18px;align-items:start}
.card{min-width:0;padding:21px 23px;background:var(--paper);border:1px solid var(--edge);border-radius:16px;box-shadow:0 3px 8px #22355504}
.ranges{display:flex;flex-direction:column;align-self:stretch}
.section-head{gap:10px;min-height:29px;flex-wrap:wrap}
.picker,select{font-size:13px}
select{max-width:170px;padding:4px 6px}
.legend{flex-wrap:wrap;gap:6px 18px;font-size:13px;margin-top:13px}
.legend span{gap:7px}
.sample,.point{height:11px;width:11px;border-radius:50%;background:var(--ink)}
.danger-sample,.safe-sample,.previous{display:block;height:10px;width:20px;border-radius:2px}
.danger-sample,.overlap{background:repeating-linear-gradient(130deg,#d35236 0 4px,#f18e72 4px 7px)}
.safe-sample{background:var(--teal)}
.previous,.old{background:#a5b0bc}
.plot{margin:16px 0 19px;flex:1;display:flex;flex-direction:column;justify-content:space-evenly;gap:10px}
.state,.axis{display:grid;align-items:center;grid-template-columns:18% minmax(0,1fr) 21%;gap:9px}
.state{min-height:58px}
.state strong{display:block;font-weight:640;font-size:15px}
.label,.readout{line-height:1.4}
.readout,.axis>span:last-child{text-align:right}
.track{position:relative;height:29px;border-radius:5px;background:#eff3f6}
.band,.point,.overlap,.old{position:absolute;top:0;height:100%}
.band{border-radius:4px}
.old{top:calc(100% + 4px);height:5px;border-radius:2px}
.color0{background:#79aaf4}
.color1{background:#5acbb4}
.point{top:50%;height:12px;width:12px;border:2px solid var(--paper);transform:translate(-50%,-50%)}
.axis>div{display:flex;justify-content:space-between}
.note{font-size:13px;border-top:1px solid var(--edge);padding-top:14px}
.restore{font-size:13px;color:var(--teal);border:0;background:var(--mint);padding:4px 9px}
.advice p{font-size:13px;margin:8px 0 12px}
.choices{display:grid;gap:8px}
.choice{white-space:normal;display:grid;align-items:center;grid-template-columns:1fr auto;text-align:left;column-gap:6px;padding:8px 12px;border-radius:10px}
.choice[aria-pressed=true]{background:var(--mint);border-color:var(--teal)}
.replacement{font-size:14px;font-weight:510}
.replacement strong{margin-right:6px}
.trial-link{grid-column:2;grid-row:1/3;font-size:13px;font-weight:600;color:var(--teal)}
.totals{gap:12px;margin:20px 0}
.totals div{flex:1;padding:12px 3px;text-align:center;background:#f3f7fa;font-size:13px;color:var(--soft);border-radius:9px}
.totals strong{display:block;font-size:24px;color:var(--ink)}
.lower{margin-top:18px}
.scroll{overflow:auto;margin-top:14px}
table{width:100%;font-size:13px;border-collapse:collapse;text-align:left}
thead{background:#f4f7f9;color:var(--soft)}
th,td{padding:9px 8px;border-bottom:1px solid #ebeff3;font-weight:450;white-space:nowrap}
tbody th{font-weight:600}
.warn{color:var(--red);font-weight:600}
.focus-row{background:#f3f8fe}
.changed{background:var(--mint);color:var(--teal)}
s{color:var(--soft)}
.verify{margin-top:26px;padding:36px;align-items:start;gap:20px}
.verify h1{margin-top:14px}
.verify .reason{white-space:pre-wrap;color:#8f4b01;margin:10px 0;font-size:16px}
.verify-icon{background:#fff0ce;color:#8f4b01;border-radius:14px;width:58px;height:58px;text-align:center;font:600 30px/58px system-ui;flex:none}
hr{border:0;border-top:1px solid var(--edge);margin:24px 0}
footer{padding:22px 0 28px;font-size:13px}
footer strong{color:var(--ink)}
@media(max-width:940px){
 .columns{grid-template-columns:1fr}.summary{align-items:start;flex-direction:column;gap:18px}
 .inputs{border:0;padding:0;width:100%;grid-template-columns:repeat(4,1fr)}
 .choices{grid-template-columns:repeat(auto-fit,minmax(min(275px,100%),1fr))}
}
@media(max-width:620px){
 nav{align-items:start;gap:12px;padding:12px 0;flex-direction:column}.source{width:100%;justify-content:space-between}
 .inputs{grid-template-columns:repeat(2,1fr)}.summary{padding:16px 0}.card{padding:16px}
 .state,.axis{grid-template-columns:1fr 1fr;gap:8px}.state{margin-bottom:12px}.track{grid-column:1/3;grid-row:2;height:23px}
 .label small,.readout small{display:block}.axis>div{grid-column:1/3;grid-row:1}.axis>span{display:none}
 .verify-icon{display:none}.axis>div span:nth-child(even){display:none}
}
@media print{
 @page{margin:12mm}body{background:white;print-color-adjust:exact;-webkit-print-color-adjust:exact}
 nav button,.restore,.trial-link,.choice[aria-pressed=false],.picker,.advice:has(.choices):not(:has([aria-pressed=true])){display:none}
 .container{width:100%}.card{box-shadow:none;break-inside:avoid}.columns{display:block}.advice,.lower .card{margin-top:14px}
 .scroll{overflow:visible}tr{break-inside:avoid}.lower .card{break-inside:auto}.source code,th,td{white-space:normal}
}`;

export function renderReport(result) {
  // The same document works with no JavaScript. Only preview and print need it.
  const source = String(result.source || '未命名网表').split(/[\\/]/).pop();
  const escaped = source.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const { status, reason, analysis, circuit } = result;
  const data = JSON.stringify({ status, source, reason, analysis, circuit }).replaceAll('<','\\u003c').replaceAll('>','\\u003e')
    .replaceAll('&','\\u0026').replaceAll('\u2028','\\u2028').replaceAll('\u2029','\\u2029');
  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>KeySense · ADC 按键检查 · ${escaped}</title>
<style>${css}</style></head><body>
<header><nav class="container" aria-label="检查报告">
  <div class="brand">
    <svg viewBox="0 0 34 34" width="34" height="34" aria-hidden="true">
      <rect width="34" height="34" rx="10" fill="#12324b"/>
      <path d="M6 22H12V11H21V22H28" fill="none" stroke="#6de6cb" stroke-width="2.5" stroke-linejoin="round"/>
      <circle cx="21" cy="11" r="3" fill="white"/>
    </svg>
    <b>KeySense</b><em></em>ADC 按键检查
  </div>
  <div class="source"><code>${escaped}</code><button type="button" id="print">打印报告</button></div>
</nav></header>
<main class="container" id="panel">${reportPanel(result)}</main>
<footer class="container"><strong>估算条件</strong>　上拉与 ADC 参考电压同源，各支路为理想常开双端按键。只比较单键与其余单键、双键及空闲状态。<br>
只识别采样网络上可达的支路，请对照设计核实按键数。结果为静态估算，未计入触点电阻、抖动或动态响应。试算保留原容差，不改写工程。改图后请重新核验，并在实物上确认。</footer>
<script type="application/json" id="model">${data}</script>
<script>
(() => {
  const render = ${reportPanel.toString()};
  const panel = document.getElementById('panel');
  const model = JSON.parse(document.getElementById('model').textContent);
  let selected = -1, focus = 0;
  document.getElementById('print').addEventListener('click', () => window.print());
  panel.addEventListener('click', event => {
    const button = event.target.closest('button[data-trial]');
    if (!button) return;
    selected = Number(button.dataset.trial);
    panel.innerHTML = render(model, selected, focus);
    panel.querySelector('[data-trial="' + Math.max(0, selected) + '"]')?.focus({preventScroll:true});
  });
  panel.addEventListener('change', event => {
    if (event.target.id !== 'conflict-picker') return;
    focus = Number(event.target.value);
    panel.innerHTML = render(model, selected, focus);
    document.getElementById('conflict-picker')?.focus({preventScroll:true});
  });
})();
</script></body></html>`;
}
