'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const Tape = require('../usage.js');

function cli(args, input = '', status = 0) {
  const result = spawnSync(process.execPath, [require.resolve('../cli.cjs'), ...args], {
    input, encoding: 'utf8', timeout: 10000, windowsHide: true
  });
  assert.equal(result.status, status, result.stderr);
  if (status === 0) assert.equal(result.stderr, '');
  else assert.equal(result.stdout, '');
  return status === 0 ? result.stdout : result.stderr;
}

for (const source of ['codex', 'claude', 'cursor']) {
  test('CLI generates and re-reads ' + source + ' samples as JSON statistics and Markdown', () => {
    const raw = cli(['--sample', source]);
    if (source === 'cursor') assert.match(raw.split('\n')[0], /cache read/i);
    else for (const line of raw.trim().split('\n')) JSON.parse(line);
    const session = Tape.parse(raw);
    assert.equal(session.source, source);
    assert.ok(session.points.length > 1);
    const result = JSON.parse(cli(['--json', '-'], raw));
    assert.equal(result.source, source);
    assert.equal(result.intervals, session.points.length);
    assert.equal(result.peakInterval, Tape.peak(session.points) + 1);
    const {input, cached, fresh, output, total} = result.totals;
    assert.equal(total, session.totals.total);
    assert.equal(total, input + output);
    assert.equal(input, cached + fresh);
    if (source === 'codex') {
      assert.equal(result.totals.reasoning, session.totals.reasoning);
      assert.ok(!Object.hasOwn(result.totals, 'write'));
    } else {
      assert.ok(!Object.hasOwn(result.totals, 'reasoning'));
      assert.equal(result.totals.write, session.totals.write);
      assert.ok(result.totals.write >= 0 && result.totals.write <= fresh);
    }
    assert.equal(cli(['-'], raw), Tape.report(session));
  });
}

test('CLI help lists every format and rejects invalid sample options without echoing input', () => {
  const usage = cli(['--help']);
  for (const item of ['Codex', 'Claude Code', 'Cursor', '--sample']) assert.ok(usage.includes(item));
  for (const args of [
    ['--sample'], ['--sample', 'private-example'], ['--sample', 'constructor'],
    ['--sample', 'claude', 'private-example'], ['--json', '--sample', 'cursor']
  ]) {
    assert.equal(cli(args, '', 2), usage);
  }
  const errors = cli(['-'], 'Private,Example\n1,2\n', 1);
  assert.match(errors, /Cursor/);
  assert.doesNotMatch(errors, /private|example/i);
});

test('Claude and Cursor reports agree on equivalent counts and omit private metadata', () => {
  const secret = 'private-example';
  const logs = {
    claude: JSON.stringify({
      timestamp: '2026-01-01T00:00:00Z', type: 'assistant', requestId: secret,
      message: {id: secret, model: secret, content: [{type: 'text', text: secret}],
        usage: {input_tokens: 9, cache_read_input_tokens: 70,
          cache_creation_input_tokens: 21, output_tokens: 15}}
    }),
    cursor: 'Date,User,Model,Input (w/ Cache Write),Input (w/o Cache Write),Cache Read,Output Tokens\n' +
      '2026-01-01T00:00:00Z,' + secret + '@example.org,' + secret + ',21,9,70,15'
  };
  for (const [source, raw] of Object.entries(logs)) {
    const data = cli(['--json', '-'], raw);
    const md = cli(['-'], raw);
    assert.doesNotMatch(data + md, /private-example|2026-01-01/);
    assert.equal(JSON.parse(data).source, source);
    assert.deepEqual(JSON.parse(data).totals,
      {input: 100, cached: 70, fresh: 30, output: 15, write: 21, total: 115});
    assert.match(md, /115/);
  }
});
