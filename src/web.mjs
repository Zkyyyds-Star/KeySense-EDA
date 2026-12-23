// 构建时注入与命令行相同的检查和渲染函数，网页无需模块加载或服务端。
export function startWeb(check, renderReport, samples) {
  const get = id => document.getElementById(id);
  const form = get('options');
  const field = name => form.elements.namedItem(name);
  const frame = get('report');
  const download = get('download');
  const examples = document.querySelectorAll('[data-case]');
  let current, report, revision = 0;

  function readSettings() {
    const text = name => field(name).value.trim();
    return {
      net: text('net'), vcc: text('vcc'), gnd: text('gnd'),
      sense: text('sense') || undefined,
      expect: text('expect') ? field('expect').valueAsNumber : undefined,
      bits: field('bits').valueAsNumber, margin: field('margin').valueAsNumber,
      tolerance: text('tolerance') ? field('tolerance').valueAsNumber / 100 : undefined,
    };
  }

  // 内嵌预览使用独立来源。只接收自身报告的高度，不能访问宿主页或其他网表。
  window.addEventListener('message', event => {
    if (event.source !== frame.contentWindow || event.origin !== 'null') return;
    const height = event.data?.keySenseHeight;
    if (Number.isFinite(height)) frame.style.height = Math.max(240, Math.min(16000, height)) + 'px';
  });
  function preview(html) {
    const css = '<style>header{display:none}.container{width:100%;max-width:none}.summary{padding:17px 0}.verify{margin-top:16px}body{overflow-x:hidden}</style>';
    const resize = `<script>
      const notify = () => parent.postMessage({keySenseHeight: Math.ceil(document.body.getBoundingClientRect().height)+2}, '*');
      new ResizeObserver(notify).observe(document.body);
      notify();
    </script>`;
    frame.srcdoc = html.replace('</head>', css + '</head>').replace('</body>', resize + '</body>');
    frame.hidden = false;
  }

  function failed(reason) {
    current = null;
    report = '';
    frame.hidden = true;
    frame.removeAttribute('srcdoc');
    download.disabled = true;
    get('dirty').hidden = true;
    get('alert').textContent = reason;
    get('alert').hidden = false;
    get('summary').textContent = '等待载入网表';
  }

  function recalculate() {
    if (!current) return;
    const options = readSettings();
    const result = check(current.data, options, current.source);
    report = renderReport(result);
    const { net, vcc, gnd, bits, margin, tolerance, sense } = options;
    const tol = tolerance === undefined ? '采用网表容差' : '缺省容差 ±' + field('tolerance').value + '%';
    get('summary').textContent = [net, sense, vcc + ' / ' + gnd, bits + ' 位', '余量 ±' + margin + ' 码', tol, options.expect ? '预期 ' + options.expect + ' 键' : '',
      '常开双端按键 · 共用上拉 · 参考同源'].filter(Boolean).join('　');
    get('alert').hidden = true;
    get('dirty').hidden = true;
    get('settings').open = false;
    get('filename').textContent = current.source;
    get('filename').title = current.source;
    download.disabled = false;
    preview(report);
  }

  function selectExample(id) {
    ++revision;
    form.reset();
    current = { source: id + '.enet', data: samples[id] };
    for (const button of examples) button.setAttribute('aria-pressed', String(id === button.dataset.case));
    recalculate();
  }

  for (const button of examples) button.addEventListener('click', () => selectExample(button.dataset.case));
  get('open').addEventListener('click', () => get('file').click());
  get('file').addEventListener('change', async event => {
    const file = event.target.files[0];
    if (!file) return;
    const ticket = ++revision;
    event.target.value = '';
    for (const button of examples) button.setAttribute('aria-pressed', 'false');
    get('filename').textContent = file.name;
    get('filename').title = file.name;
    download.disabled = true;
    frame.hidden = true;
    current = null;
    if (!/\.enet$/i.test(file.name)) return failed('请选择嘉立创 EDA 专业版导出的 .enet 网表。');
    let data;
    try {
      data = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
    } catch {
      if (ticket === revision) failed('网表读取失败，请检查文件是否为 UTF-8 编码的完整 .enet 网表。');
      return;
    }
    if (ticket !== revision) return;
    form.reset();
    current = { source: file.name, data };
    recalculate();
  });

  form.addEventListener('input', () => {
    if (current) {
      get('dirty').hidden = false;
      download.disabled = true;
    }
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    recalculate();
  });
  get('restore-options').addEventListener('click', () => {
    form.reset();
    recalculate();
  });
  download.addEventListener('click', () => {
    if (!current || !report || download.disabled) return;
    const url = URL.createObjectURL(new Blob([report], {type: 'text/html;charset=UTF-8'}));
    const link = document.createElement('a');
    const stem = current.source.replace(/\.enet$/i, '').replace(/[^\p{L}\p{N}._-]+/gu,'_').slice(0,90);
    link.href = url;
    link.download = 'KeySense-' + stem + '.html';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  });

  selectExample('conflict');
}
