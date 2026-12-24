'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Tape = require('../usage.js');
const makeExample = require('../example.js');

test('the documented walkthrough follows the same parser as a local import', () => {
  const session = Tape.parse(makeExample());
  assert.equal(session.duplicates, 14);
  assert.equal(session.points.length, 56);
  assert.equal(session.totals.total, 1814733);
  const drop = Tape.cliff(session.points);
  assert.equal(drop, 36);
  assert.equal(session.points[drop].line, 91);
  assert.match(Tape.report(session), /#37 · 96.0% → 4.5%/);
  assert.equal(session.warnings.length, 0);
});
