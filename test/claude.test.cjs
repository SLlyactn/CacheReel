'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const Claude = require('../claude');
const lines = (...rows) => rows.map(x => JSON.stringify(x)).join('\n');
const counts = {input_tokens:12, cache_creation_input_tokens:18, cache_read_input_tokens:70, output_tokens:26};
const make = (usage, id = 'sample', requestId = 'sample_req') =>
  ({type:'assistant', requestId, message:{role:'assistant', id, usage}});

test('Claude demo is recognized from content and includes a cache cliff and multiple stream updates', () => {
  const text = Claude.example();
  assert.equal(Claude.detect(text), true);
  assert.equal(Claude.detect('{"type":"event_msg","payload":{"type":"token_count"}}'), false);
  assert.equal(Claude.detect('Date,Model,Total Tokens\n2026-01-01,assistant,3200'), false);
  const s = Claude.parse(text);
  assert.equal(s.source, 'claude');
  assert.equal(s.points.length, 52);
  assert.equal(s.duplicates, 11);
  assert.deepEqual(s.warnings, []);
  assert.equal(s.points[29].cached / s.points[29].input < .08, true);
  assert.equal(s.points[28].cached / s.points[28].input > .7, true);
  assert.deepEqual(s.points[0].activity, {prompt:1,shell:1});
  assert.equal(s.totals.total,s.totals.input+s.totals.output);
});

test('cache writes are included once, support nested TTL creation breakdown as a fallback', () => {
  const nested = {ephemeral_5m_input_tokens:4, ephemeral_1h_input_tokens:14};
  for (const direct of [18,undefined]) {
    const row = make({...counts, cache_creation_input_tokens:direct, cache_creation:nested});
    const s = Claude.parse(lines(row));
    assert.deepEqual(s.totals, {input:100,cached:70,fresh:30,write:18,output:26,total:126,reasoning:0});
    assert.equal(s.estimated,false);
  }
  const uncached = Claude.parse(lines(make({input_tokens:40,output_tokens:9})));
  assert.equal(uncached.totals.input,40);
  assert.equal(uncached.totals.cached,0);
});

test('update stream in place, prefer terminal usage, ignore stale replay, count different requests', () => {
  const partial = make({...counts, output_tokens:2});
  const done = make(counts);
  done.message.stop_reason = 'end_turn';
  const stale = make({...counts, output_tokens:1});
  const other = make(counts,'sample','another');
  const s = Claude.parse(lines(partial,done,stale,other));
  assert.equal(s.duplicates,2);
  assert.equal(s.totals.output,52);
  assert.deepEqual(s.points.map(p=>p.line),[2,4]);
  const noStop = Claude.parse(lines(stale, partial, make(counts), partial));
  assert.equal(noStop.totals.output,26);
  assert.equal(noStop.points[0].line,3);
});

test('message or request IDs alone can deduplicate; missing both keeps distinct requests and marks estimate', () => {
  const records = [make(counts,null,'a'),make(counts,'a',null),make(counts,null,null)];
  const s = Claude.parse(lines(...records,...records));
  assert.equal(s.duplicates,2);
  assert.equal(s.points.length,4);
  assert.equal(s.estimated,true);
  assert.match(s.warnings.join(''),/2 条/);
});

test('tool result rows do not count as prompts; prompts, paths, ids, arguments and tool names stay private', () => {
  const secret = 'private-example';
  const prompt = {type:'user',timestamp:'2026-01-01T09:00:00Z',message:{content:secret}};
  const a = make(counts,secret,secret);
  a.cwd = secret;
  a.message.content = [{type:'tool_use',name:'Write',id:'t',input:{file_path:secret}},
    {type:'tool_use',name:secret,id:'secret',input:{text:secret}}];
  const result = {type:'user',message:{content:[{type:'tool_result',content:secret}]}};
  const b = make(counts, 'other');
  const s = Claude.parse(lines(prompt,a,result,b));
  assert.equal(s.start,Date.parse(prompt.timestamp));
  assert.deepEqual(s.points.map(p=>p.activity), [{prompt:1,edit:1,other:1},{}]);
  assert.doesNotMatch(JSON.stringify(s),/private-example/);
});

test('malformed, empty and synthetic messages are excluded; invalid counters cannot corrupt totals', () => {
  const synthetic = make(counts,'synthetic');
  synthetic.message.model='<synthetic>';
  const invalid = [-1,0.5,'5',null,Number.MAX_SAFE_INTEGER].map(input_tokens=>make({...counts,input_tokens}));
  const text = '\uFEFF'+lines(synthetic,make(null),...invalid)+'\r\nbad\r\n'+lines(make(counts));
  const s = Claude.parse(text);
  assert.equal(s.totals.total,126);
  assert.equal(s.points[0].line,9);
  assert.equal(s.empty,2);
  assert.match(s.warnings.join(''),/6 行/);
  assert.throws(()=>Claude.parse(lines(null,make(null),...invalid)),/Claude Code/);
  assert.throws(()=>Claude.parse(lines(make({input_tokens:Number.MAX_SAFE_INTEGER,output_tokens:0}),make(counts,'b'))),/安全整数/);
});
