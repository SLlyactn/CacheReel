'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {parse,detect,example} = require('../cursor.js');

const header = 'Date,Kind,Model,Max Mode,Input (w/ Cache Write),Input (w/o Cache Write),Cache Read,Output Tokens,Total Tokens,Cost';
const row = '2026-01-01T12:00:00.000Z,Included,auto,No,12,7,95,11,125,-';
const withHeader = (...rows) => [header,...rows].join('\n');

test('Cursor sample is newest-first but plots from earliest to latest with original lines',()=>{
  assert.ok(detect(example()));
  const s = parse(example());
  assert.equal(s.source,'cursor');
  assert.equal(s.points.length,52);
  assert.equal(s.points[0].line,53);
  assert.equal(s.points[33].line,20);
  assert.equal(s.start,s.points[0].at);
  assert.ok(s.points[1].at>s.start);
  assert.deepEqual(s.warnings,[]);
  assert.equal(s.totals.total,2271364);
});

test('ordinary input, cache write and cache read are disjoint; identical events count separately',()=>{
  const s = parse(withHeader(row,row));
  assert.equal(s.duplicates,0);
  assert.deepEqual(s.points[0],{line:2,at:Date.parse('2026-01-01T12:00Z'),activity:{},
    input:114,cached:95,fresh:19,output:11,reasoning:0,total:125,write:12});
  assert.deepEqual(s.totals,{input:228,cached:190,fresh:38,output:22,reasoning:0,total:250,write:24});
});

test('team CSV tolerates quoted separators, embedded quotes, BOM, multiline values and additional columns',()=>{
  const csv = '\uFEFF"Date (UTC)",User,Cloud Agent ID,Automation ID,Kind,Model,Max Mode,Input (w/ Cache Write),Input (w/o Cache Write),Cache Read,Output Tokens,Total Tokens,Requests\r\n' +
    '2026-03-03T09:22:55.000Z,private@example.com,private-id,,"Errored, Not Charged","private\r\n""model""",No,0,0,0,0,0,1\r\n' +
    '2026-03-03T09:24:55.000Z,private@example.com,,,Included,private-model,No,"1,000","2,000","10,000","1,234","14,234",1\r\n';
  assert.ok(detect(csv));
  const s = parse(csv);
  assert.equal(s.empty,1);
  assert.equal(s.points[0].line,4);
  assert.equal(s.totals.total,14234);
  assert.equal(s.totals.fresh,3000);
  assert.deepEqual(s.warnings,[]);
  assert.doesNotMatch(JSON.stringify(s),/private|Charged|example\.com/);
});

test('CSV maps by column names, regardless of version, order or price columns',()=>{
  const csv = 'Date,Model,Cache Read,Input (w/o Cache Write),Input (w/ Cache Write),Output Tokens,Total Tokens,Cost,Cost to you\n2026-01-01,auto,10,20,30,40,99,-,-';
  const s = parse(csv);
  assert.equal(s.totals.total,100);
  assert.equal(s.totals.write,30);
  assert.match(s.warnings.join(),/分项/);
  const noTotal = 'Date,Cache Read,Input,Cache Write,Output\n2026-01-01,10,20,30,40';
  assert.deepEqual(parse(noTotal).totals,s.totals);
});

test('corrupt rows and invalid dates warn without echoing private data',()=>{
  const s = parse(withHeader(row,'private',row.replace('12,7','-12,7'),row.replace('12,7','",1",7'),
    row.replace('12,7','1.2,7'),row.replace('12,7',',7'), row.replace('2026-01-01T12:00:00.000Z','private')));
  assert.equal(s.points.length,2);
  assert.equal(s.points[0].line,2);
  assert.equal(s.start,null);
  assert.match(s.warnings.join(),/5 行/);
  assert.match(s.warnings.join(),/原始行序/);
  assert.doesNotMatch(JSON.stringify(s),/private/);
});

test('CSV rejects unrelated files, missing or duplicate required columns, bad quoting and unsafe counts',()=>{
  assert.equal(detect('{"type":"assistant","message":"Date,Cache Read,Output Tokens"}'),false);
  assert.equal(detect('date,foo,bar'),false);
  assert.throws(()=>parse('Date,Total Tokens\n2026-01-01,25'),/Usage/);
  assert.throws(()=>parse(header+',Cache Read'),/重复/);
  assert.throws(()=>parse(header),/没有可用/);
  assert.throws(()=>parse(withHeader('"malformed')),/引号/);
  assert.throws(()=>parse(withHeader(row.replace('12,7','9007199254740991,7'))),/没有可用/);
  const large = row.replace('12,7','5000000000000000,7');
  assert.throws(()=>parse(withHeader(large,large)),/安全整数/);
});
