import childProcess from 'node:child_process';
import { cp, lstat, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';

// 这段函数在嘉立创 EDA 的无界面会话中运行，不引用 Node 变量。
async function readSchematic(eda, sheet) {
  // 冷启动时 open 可能在项目绑定到会话前返回。只在尚未取得项目时重试。
  const deadline = Date.now() + 30000;
  while (!(await eda.dmt_Project.getCurrentProjectInfo())) {
    if (Date.now() >= deadline) throw new Error('会话未能加载工程，请检查 .eprj3 文件及其相邻目录');
    await new Promise(done => setTimeout(done, 250));
  }
  if (!await eda.dmt_Project.waitForReady(undefined, 30000)) throw new Error('工程树未就绪');
  const project = await eda.dmt_Project.getCurrentProjectInfo();
  const choices = [];
  for (const item of project?.data ?? []) {
    const sch = item.schematic ?? item;
    if (!sch.page?.length) continue;
    choices.push({ board: item.schematic ? item.name : sch.parentBoardName, sch });
  }
  if (!choices.length) throw new Error('工程中没有可用的原理图图页');

  // 同一原理图的多张图页共享网表。板名和原理图名选择该原理图的第一张图页。
  const matches = new Map();
  const labels = [];
  for (const { board, sch } of choices) {
    for (const page of sch.page) {
      labels.push([board, sch.name, page.name].filter(Boolean).join('/') + ' (' + page.uuid + ')');
      const byParent = sheet ? [board, sch.name, sch.uuid].includes(sheet) : choices.length === 1;
      if ((byParent && page === sch.page[0]) || (sheet && [page.uuid, page.name].includes(sheet))) {
        matches.set(page.uuid, page);
      }
    }
  }
  if (matches.size !== 1 || matches.has(undefined)) {
    const reason = !sheet ? '工程含多份原理图' : matches.size ? '选择有重名' : '未找到对应图页';
    throw new Error(reason + '，请用 --sheet 指定板名、原理图名、图页名或图页 UUID：' + labels.join('，'));
  }
  const [uuid] = matches.keys();
  const tab = await eda.dmt_EditorControl.openDocument(uuid);
  if (!tab || !await eda.dmt_EditorControl.waitForDocumentReady(tab, 30000)) {
    throw new Error('图页未就绪：' + uuid);
  }
  const status = await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 60000 });
  if (!status?.ok) throw new Error('原理图画布尚未同步，已停止导出');
  const file = await eda.sch_ManufactureData.getNetlistFile('KeySense', 'JLCEDA');
  if (!file) throw new Error('嘉立创 EDA 未返回网表文件');
  return JSON.parse((await file.text()).trim());
}

function command(cli, ...args) {
  const opts = { windowsHide: true, timeout: 200000, maxBuffer: 32 * 1024 * 1024 };
  return new Promise((resolveValue, reject) => {
    childProcess.execFile(cli, args, opts, (err, stdout, stderr) => {
      if (err?.code === 'ENOENT') {
        return reject(new Error('找不到嘉立创 EDA 专业版，请用 --cli 或 LCEDA_CLI 指定 lceda-pro 路径'));
      }
      let response;
      try {
        response = JSON.parse(stdout.trim());
      } catch {
        const detail = stderr.trim() || (err?.killed ? '等待超时' : '未返回有效 JSON');
        return reject(new Error('EDA ' + args[0] + ' 失败：' + detail));
      }
      if (err || response?.ok !== true) {
        const detail = response?.error?.message ?? response?.error?.code ?? '命令未成功';
        return reject(new Error('EDA ' + args[0] + ' 失败：' + detail));
      }
      resolveValue(response.value);
    });
  });
}

// .eprj3 在编辑器中会双向同步，只向 CLI 提供临时工程的绝对路径。
async function snapshot(index, temp) {
  const folder = dirname(index);
  let hasSchematic = false;
  const target = join(temp, 'project');
  await cp(folder, target, {
    recursive: true,
    async filter(src) {
      if (src === folder || src === index) return true;
      const item = await lstat(src);
      if (item.isDirectory()) return !['.git', 'node_modules', '.svn'].includes(basename(src));
      if (!item.isFile() || !/\.(esch2|epcb2|epan2|ecfg)$/i.test(src)) return false;
      if (extname(src).toLowerCase() === '.esch2') hasSchematic = true;
      return true;
    },
  });
  if (!hasSchematic) throw new Error('缺少 .esch2 原理图文件，请使用完整的 .eprj3 文件夹工程');
  return join(target, basename(index));
}

/** 从独立的无界面项目副本读取嘉立创专业版网表。 */
export async function exportNetlist(path, { cli = process.env.LCEDA_CLI || 'lceda-pro', sheet } = {}) {
  const index = resolve(path);
  if (extname(index).toLowerCase() !== '.eprj3' || !(await lstat(index)).isFile()) {
    throw new Error('请指定 .eprj3 工程索引文件');
  }
  const root = resolve(tmpdir());
  const temp = await mkdtemp(join(root, 'keysense-'));
  try {
    const copy = await snapshot(index, temp);
    const opened = await command(cli, 'open', '--headless', '--path', copy);
    const id = opened?.sessionId;
    if ((!Number.isSafeInteger(id) || id <= 0) && (typeof id !== 'string' || !id.trim() || id.startsWith('-'))) {
      throw new Error('未获得有效的 EDA 会话 ID');
    }
    if (opened.reused || opened.origin === 'user' || opened.headless === false ||
        (opened.path && resolve(opened.path) !== copy)) {
      throw new Error('无法确认是本次新建的临时工程会话，已停止操作');
    }
    try {
      const code = 'return await (' + readSchematic.toString() + ')(eda, __CLI__.args.sheet);';
      const netlist = await command(cli, 'invoke', '--session', String(id), '--timeout', '185000',
        '--code', code, '--args', JSON.stringify({ sheet: sheet ?? '' }));
      if (!netlist?.components || typeof netlist.components !== 'object' || Array.isArray(netlist.components)) {
        throw new Error('导出结果缺少嘉立创 .enet 的 components 字典');
      }
      return netlist;
    } finally {
      await command(cli, 'session', 'close', '--session', String(id), '--destroy');
    }
  } finally {
    if (dirname(temp) === root && basename(temp).startsWith('keysense-')) {
      await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
}
