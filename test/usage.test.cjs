'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const {mkdtempSync, writeFileSync, truncateSync, unlinkSync, rmdirSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const Tape = require('../usage.js');

// All examples are synthetic. Never read the caller's local Codex directory.
function usage(input, cached, output, reasoning = 0) {
  return {input_tokens: input, cached_input_tokens: cached, output_tokens: output,
    reasoning_output_tokens: reasoning, total_tokens: input + output};
}
function count(total, last, timestamp) {
  return {type: 'event_msg', timestamp, payload: {type: 'token_count',
    info: {total_token_usage: total, last_token_usage: last}}};
}
const lines = (...rows) => rows.map(row => JSON.stringify(row)).join('\n');
const first = usage(100, 90, 25, 10);
const second = usage(300, 120, 60, 12);
const third = usage(320, 130, 80, 18);
const empty = {type: 'event_msg', payload: {type: 'token_count', info: null}};
const edit = {type: 'response_item', payload: {type: 'custom_tool_call', name: 'apply_patch'}};

test('repeated cumulative totals with new timestamps do not count again or drain pending actions', () => {
  const s = Tape.parse(lines(
    count(first, first, '2026-04-25T08:00:02Z'), edit,
    count(first, first, '2026-04-25T08:00:03Z'), count(second)
  ));
  assert.equal(s.duplicates, 1);
  assert.equal(s.points.length, 2);
  assert.deepEqual(s.points[1], {line: 4, at: null, activity: {edit: 1},
    input: 200, cached: 30, fresh: 170, output: 35, reasoning: 2, total: 235});
  assert.deepEqual(s.totals, {input: 300, cached: 120, fresh: 180, output: 60, reasoning: 12, total: 360});
  assert.equal(s.estimated, false);
  assert.equal(Tape.percent(s.totals.cached, s.totals.input), '40.0%');
});

test('mixed formats ignore standalone increments when a cumulative series is available', () => {
  const s = Tape.parse(lines(count(first), count(null, first), count(second), count(null, third)));
  assert.equal(s.points.length, 2);
  assert.equal(s.totals.total, 360);
  assert.equal(s.estimated, false);
  assert.match(s.warnings.join(), /2 条仅含单次计数/);
});

test('last-only logs are explicitly estimated, even for identical consecutive increments', () => {
  const s = Tape.parse(lines(count(null, first), edit, count(null, first)));
  assert.equal(s.estimated, true);
  assert.equal(s.totals.total, 250);
  assert.equal(s.points[1].activity.edit, 1);
  assert.match(Tape.report(s), /estimated/);
  assert.match(s.warnings.join(), /估算/);
});

test('rollbacks and impossible component deltas preserve the previous good baseline', () => {
  const s = Tape.parse(lines(count(first), count(usage(20, 10, 2)),
    count(usage(105, 98, 28, 10)), count(usage(140, 95, 26, 14)), count(second)));
  assert.equal(s.points.length, 2);
  assert.equal(s.points[1].total, 235);
  assert.equal(s.totals.total, 360);
  assert.match(s.warnings.join(), /3 条计数回退/);
});

test('skip invalid rows and missing info without losing the original line numbers', () => {
  const s = Tape.parse('\ufeff' + lines(empty, null) + '\r\n\r\nbad row\r\n' + lines(
    {type: 'other', payload: count(first).payload},
    count(usage(1, 2, 1)), count(usage(2, 1, 1, 2)), count(usage(-1, 0, 1)),
    count(usage(1.2, 0, 1)), count(usage('10', 0, 1)), count({input_tokens: 4, output_tokens: 1})
  ));
  assert.equal(s.empty, 1);
  assert.equal(s.points.length, 1);
  assert.equal(s.points[0].line, 11);
  assert.equal(s.totals.total, 5);
  assert.equal(s.totals.cached, 0);
  assert.match(s.warnings.join(), /格式异常/);
  for (const text of ['', lines(empty), lines(count(usage(0, 0, 0))), 'invalid']) {
    assert.throws(() => Tape.parse(text), /token_count/);
  }
});

test('unsafe totals are rejected both per event and after fallback accumulation', () => {
  const max = Number.MAX_SAFE_INTEGER;
  assert.throws(() => Tape.parse(lines(count(usage(max, 0, 1)))));
  assert.throws(() => Tape.parse(lines(count(null, usage(max, 0, 0)), count(null, first))), /安全整数/);
});

test('inherited and replayed context plus inconsistent totals are flagged', () => {
  const s = Tape.parse(lines(
    {type: 'session_meta', payload: {source: {subagent: {thread_spawn: {}}}}},
    count({...second, total_tokens: 5000}, first)
  ));
  assert.match(s.warnings.join(), /历史用量/);
  assert.match(s.warnings.join(), /子代理/);
  assert.match(s.warnings.join(), /分项合计/);
  assert.equal(s.totals.total, 360);
});

test('peak and cache cliff use interval values and ratios, not cumulative token counts', () => {
  const {points} = Tape.parse(lines(count(first), count(second), count(third)));
  assert.equal(Tape.peak(points), 1);
  assert.equal(Tape.peak(points, 'cached'), 0);
  assert.equal(Tape.cliff(points), 1);
  const a = {input: 100, cached: 95}, b = {input: 1000, cached: 800}, c = {input: 20, cached: 2};
  assert.equal(Tape.cliff([a, b, c]), 2);
  assert.equal(Tape.cliff([a, {input: 0, cached: 0}, c]), -1);
  assert.equal(Tape.cliff([c, b, a, a]), -1);
  assert.equal(Tape.cliff([a]), -1);
  assert.equal(Tape.cliff([]), -1);
  assert.equal(Tape.percent(0, 0), '—');
});

const secret = '<script>private-example</script>';
const demo = lines(
  {type: 'session_meta', payload: {cwd: secret}},
  {type: 'turn_context', payload: {model: secret}},
  {type: 'event_msg', payload: {type: 'user_message', message: secret}},
  {type: 'response_item', payload: {type: 'function_call', name: '__proto__', arguments: secret}},
  {type: 'response_item', payload: {type: 'function_call_output', output: secret}},
  count(first, first, '2026-06-07T08:09:10Z'), count(first, first), empty, count(second)
);

test('untrusted message, tool and metadata contents stay out of the reducer and report', () => {
  const s = Tape.parse(demo);
  assert.deepEqual(s.points[0].activity, {prompt: 1, other: 1});
  assert.doesNotMatch(JSON.stringify(s), /private-example|__proto__/);
  assert.doesNotMatch(Tape.report(s), /private-example|__proto__|2026-06-07/);
});

const cli = (args, input = '') => spawnSync(process.execPath, [require.resolve('../cli.cjs'), ...args],
  {input, encoding: 'utf8', timeout: 10000, windowsHide: true});

test('CLI reads stdin and emits strictly anonymous JSON with one-based peak', () => {
  const result = cli(['--json', '-'], demo);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.deepEqual(JSON.parse(result.stdout), {
    source: 'codex',
    totals: {input: 300, cached: 120, fresh: 180, output: 60, reasoning: 12, total: 360},
    intervals: 2, peakInterval: 2, duplicates: 1, empty: 1, estimated: false, warnings: []
  });
});

test('CLI handles a file path and rejects a file larger than 64 MiB', t => {
  const dir = mkdtempSync(join(tmpdir(), 'cachereel-test-'));
  const file = join(dir, 'private-example 示例.jsonl');
  t.after(() => { unlinkSync(file); rmdirSync(dir); });
  writeFileSync(file, demo);
  const result = cli([file]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, Tape.report(Tape.parse(demo)));
  truncateSync(file, 64 * 1024 * 1024 + 1);
  const big = cli([file]);
  assert.equal(big.status, 1);
  assert.match(big.stderr, /64 MiB/);
  assert.doesNotMatch(big.stderr, /private-example/);
});

test('CLI separates help, invalid arguments and unreadable logs without exposing paths', () => {
  const help = cli(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--json/);
  for (const args of [[], ['--bad'], ['a', 'b']]) {
    const result = cli(args);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
  }
  for (const args of [['-'], [join(__dirname, 'missing-private-example.jsonl')]]) {
    const result = cli(args, secret);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.doesNotMatch(result.stderr, /private-example/);
  }
});
