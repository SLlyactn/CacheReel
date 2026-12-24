#!/usr/bin/env node
'use strict';

const {open} = require('node:fs/promises');
const {StringDecoder} = require('node:string_decoder');
const Tape = require('./usage.js');
const limit = 64 * 1024 * 1024;
const help = `CacheReel · AI 编程用量报告

用法  node cli.cjs [--json] <file.jsonl | usage.csv | ->
      node cli.cjs --sample <codex | claude | cursor>
      node cli.cjs --help

按内容识别 Codex 或 Claude Code 会话 JSONL，以及 Cursor Usage 导出的 CSV。
Cursor 数据可能跨多个会话，统计范围取决于导出时的筛选条件。

  -         从标准输入读取，文件与标准输入上限均为 64 MiB
  --json    输出匿名统计，峰值区间从 1 开始编号。默认输出 Markdown
  --sample  将所选格式的合成示例写到标准输出，供网页或命令行导入
  --        停止解析选项，适用于以短横线开头的文件名

只在本机处理。Token 用量不能换算为账户额度或实际费用。
退出码  0 成功，1 读取或数据错误，2 参数错误`;

class InputError extends Error {}

const samples = new Map([
  ['codex', () => require('./example.js')()],
  ['claude', () => require('./claude.js').example()],
  ['cursor', () => require('./cursor.js').example()]
]);

async function readLog(path) {
  const file = path === '-' ? null : await open(path, 'r');
  try {
    if (file) {
      const stat = await file.stat();
      if (!stat.isFile()) throw new InputError('请指定一个普通文件，或用 - 读取标准输入。');
      if (stat.size > limit) throw new InputError('输入超过 64 MiB 上限。');
    }
    const stream = file ? file.createReadStream({autoClose: false}) : process.stdin;
    const decoder = new StringDecoder('utf8');
    let text = '', bytes = 0;
    for await (const chunk of stream) {
      bytes += chunk.length;
      if (bytes > limit) throw new InputError('输入超过 64 MiB 上限。');
      text += decoder.write(chunk);
    }
    return text + decoder.end();
  } finally {
    if (file) await file.close();
  }
}

function summary(s) {
  // Omit unavailable breakdowns. A missing measurement is distinct from zero.
  const {input, cached, fresh, output, reasoning, write, total} = s.totals;
  const breakdown = s.source === 'codex' ? {reasoning} : {write};
  return {
    source: s.source,
    totals: {input, cached, fresh, output, ...breakdown, total},
    intervals: s.points.length,
    peakInterval: Tape.peak(s.points) + 1,
    duplicates: s.duplicates,
    empty: s.empty,
    estimated: s.estimated,
    warnings: s.warnings
  };
}

async function main(args) {
  if (args.length === 2 && args[0] === '--sample' && samples.has(args[1])) {
    const raw = samples.get(args[1])();
    return process.stdout.write(raw.endsWith('\n') ? raw : raw + '\n');
  }
  let json = false, options = true, path;
  for (const arg of args) {
    if (options && (arg === '--help' || arg === '-h')) return console.log(help);
    if (options && arg === '--') { options = false; continue; }
    if (options && arg === '--json') { json = true; continue; }
    if (path !== undefined || (options && arg.startsWith('-') && arg !== '-')) {
      path = undefined;
      break;
    }
    path = arg;
  }
  if (!path) {
    process.exitCode = 2;
    return console.error(help);
  }

  const text = await readLog(path);
  let session;
  try {
    session = Tape.parse(text);
  } catch {
    throw new InputError('未找到有效用量。请提供 Codex 或 Claude Code 会话 JSONL，或包含输入、缓存和输出列的 Cursor Usage CSV。');
  }
  process.stdout.write(json ? JSON.stringify(summary(session), null, 2) + '\n' : Tape.report(session));
}

main(process.argv.slice(2)).catch(error => {
  // Native error messages can contain full paths. Only emit controlled text.
  console.error('CacheReel · ' + (error instanceof InputError ? error.message : '读取失败，请检查文件和访问权限。'));
  process.exitCode = 1;
});
