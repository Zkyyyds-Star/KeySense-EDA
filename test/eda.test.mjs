import test from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import { exportNetlist } from '../src/eda.mjs';

const board = n => ({
  name: 'Board' + n,
  schematic: {
    name: '电路' + n, uuid: 'sch-' + n,
    page: [{ name: 'P1', uuid: n + '-1' }, { name: 'P2', uuid: n + '-2' }],
  },
});

async function fixture(t, config = {}) {
  const root = resolve(tmpdir());
  const folder = await mkdtemp(join(root, 'keysense-test-'));
  t.after(async () => {
    assert.equal(dirname(folder), root);
    assert.ok(basename(folder).startsWith('keysense-test-'));
    await rm(folder, { recursive: true, force: true });
  });
  const index = join(folder, '测试 & board.eprj3');
  await writeFile(index, 'source');
  await writeFile(join(folder, 'unrelated.txt'), 'not project data');
  await mkdir(join(folder, 'SCH'));
  if (!config.missing) await writeFile(join(folder, 'SCH', '电路.esch2'), 'sheet');
  const record = { index, calls: [], events: [] };
  const { events, calls } = record;
  const netlist = { components: { test: { pins: { 1: 'ADC_KEY' } } } };
  const eda = {
    dmt_Project: {
      waitForReady() { events.push('project'); return true; },
      getCurrentProjectInfo() { return { data: config.data ?? [board(1)] }; },
    },
    dmt_EditorControl: {
      openDocument(uuid) { events.push(uuid); return 'tab'; },
      waitForDocumentReady(tab) { events.push(tab); return !config.notReady; },
    },
    sch_Document: {
      waitForAllDocsConsistent() { events.push('sync'); return { ok: !config.unsynced }; },
    },
    sch_ManufactureData: {
      getNetlistFile(name, type) {
        events.push(name, type);
        return { text: async () => '\ufeff' + JSON.stringify(config.result ?? netlist) };
      },
    },
  };
  // 进程边界由测试替换。仅在隔离上下文里执行本模块发出的固定脚本。
  t.mock.method(childProcess, 'execFile', (cli, args, opts, done) => {
    calls.push({ cli, args, opts });
    const arg = key => args[args.indexOf(key) + 1];
    const invoke = async () => {
      if (args[0] === 'open') {
        record.copy = arg('--path');
        record.copiedSch = await readFile(join(dirname(record.copy), 'SCH', '电路.esch2'), 'utf8');
        record.privateCopy = await readFile(join(dirname(record.copy), 'unrelated.txt'), 'utf8').catch(() => null);
        await writeFile(record.copy, 'editor snapshot');
        return { sessionId: 'new-id', headless: true, path: record.copy, ...config.open };
      }
      if (args[0] === 'invoke') {
        return runInNewContext('(async () => { ' + arg('--code') + ' })()', {
          eda, __CLI__: { args: JSON.parse(arg('--args')) },
        });
      }
      if (args[0] === 'session' && args[1] === 'close') return true;
      throw new Error('非预期命令');
    };
    invoke().then(
      value => done(null, JSON.stringify({ ok: true, value }), ''),
      err => done(new Error('CLI 退出'), JSON.stringify({ ok: false, error: { message: err.message } }), ''),
    );
  });
  return record;
}

test('只在临时工程中读取，同一原理图默认首张，等待加载和同步后导出', async t => {
  const r = await fixture(t);
  const cli = 'custom cli';
  const result = await exportNetlist(r.index, { cli });
  assert.equal(result.components.test.pins[1], 'ADC_KEY');
  assert.deepEqual(r.events, ['project', '1-1', 'tab', 'sync', 'KeySense', 'JLCEDA']);
  assert.equal(r.calls.length, 3);
  assert.ok(r.calls.every(c => c.cli === cli && c.opts.windowsHide && !c.opts.shell));
  assert.deepEqual(r.calls[0].args, ['open', '--headless', '--path', r.copy]);
  assert.deepEqual(r.calls[1].args.slice(0, 3), ['invoke', '--session', 'new-id']);
  assert.deepEqual(r.calls[2].args, ['session', 'close', '--session', 'new-id', '--destroy']);
  assert.notEqual(r.copy, r.index);
  assert.equal(r.copiedSch, 'sheet');
  assert.equal(r.privateCopy, null);
  assert.equal(await readFile(r.index, 'utf8'), 'source');
  await assert.rejects(readFile(r.copy), { code: 'ENOENT' });
});

test('多板无选择、无匹配或同名图页均停下，明确列出选项', async t => {
  const r = await fixture(t, { data: [board(1), board(2)] });
  for (const sheet of [undefined, 'P1', '不存在']) {
    await assert.rejects(exportNetlist(r.index, { sheet }), /--sheet.*Board1.*Board2/);
    assert.equal(r.calls.at(-1).args[1], 'close');
  }
  assert.deepEqual(r.events, ['project', 'project', 'project']);
});

test('按板名、原理图名或图页 UUID 定位独立原理图', async t => {
  const r = await fixture(t, { data: [board(1), board(2), board(3).schematic, { schematic: null }] });
  for (const [sheet, expected] of [['Board2', '2-1'], ['电路3', '3-1'], ['2-2', '2-2']]) {
    await exportNetlist(r.index, { sheet });
    assert.equal(r.events.at(-5), expected);
  }
});

test('图页名称作为参数传入，不拼接至脚本', async t => {
  const special = '第 "1" 页 / A&B';
  const b = board(1);
  b.schematic.page[1].name = special;
  const r = await fixture(t, { data: [b] });
  await exportNetlist(r.index, { sheet: special });
  const args = r.calls[1].args;
  assert.ok(!args[args.indexOf('--code') + 1].includes(special));
  assert.equal(r.events[1], '1-2');
});

test('文档未就绪、同步失败、网表格式不符也只关闭本次会话', async t => {
  for (const [name, config, expected] of [
    ['未就绪', { notReady: true }, /图页未就绪/],
    ['未同步', { unsynced: true }, /尚未同步/],
    ['网表无效', { result: {} }, /components/],
  ]) {
    await t.test(name, async child => {
      const r = await fixture(child, config);
      await assert.rejects(exportNetlist(r.index), expected);
      assert.deepEqual(r.calls.at(-1).args, ['session', 'close', '--session', 'new-id', '--destroy']);
      if (!config.result) assert.ok(!r.events.includes('JLCEDA'));
      await assert.rejects(readFile(r.copy), { code: 'ENOENT' });
    });
  }
});

test('拒绝未确认的新会话，不在已有窗口中调用或执行关闭', async t => {
  for (const open of [{ sessionId: '' }, { reused: true }, { origin: 'user' }, { path: 'elsewhere.eprj3' }]) {
    await t.test(JSON.stringify(open), async child => {
      const r = await fixture(child, { open });
      await assert.rejects(exportNetlist(r.index), /会话/);
      assert.equal(r.calls.length, 1);
    });
  }
});

test('缺失设计文件时不启动客户端', async t => {
  const r = await fixture(t, { missing: true });
  await assert.rejects(exportNetlist(r.index), /缺少 .esch2/);
  assert.equal(r.calls.length, 0);
});
