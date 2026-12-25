const test = require('node:test');
const assert = require('node:assert');
const s = require('../src/scoring');
const { answer, REFUSAL } = require('../src/ask');
const { grounded } = require('../src/commentary');
const { isAbusive } = require('../src/moderation');

const play = (outcomes, state = s.newGame()) => outcomes.reduce((st, o) => s.applyBall(st, o).state, state);

test('wides and no-balls add runs but not legal balls', () => {
  const b = s.scoreboard(play([{ runs: 4 }, { extra: 'wide' }, { extra: 'noball', runs: 1 }]));
  assert.deepStrictEqual([b.runs, b.overs, b.runRate], [7, '0.1', 42]);
});

test('over ends after six legal balls and reports all runs in it', () => {
  let state = play([{ runs: 1 }, { extra: 'wide' }, { runs: 1 }, { runs: 1 }, { runs: 1 }, { runs: 1 }]);
  const r = s.applyBall(state, { runs: 1 });
  assert.deepStrictEqual(r.endedOver, { innings: 1, over: 1, runs: 7 });
});

test('free hit cannot bowl a batter', () => {
  const state = play([{ extra: 'noball' }, { wicket: 'bowled' }]);
  assert.strictEqual(s.current(state).wickets, 0);
});

test('ten wickets ends the innings, chase sets target, then a new game starts', () => {
  let state = play(Array(10).fill({ wicket: 'bowled' }));
  assert.strictEqual(s.current(state).complete, true);
  state = play([{ runs: 4 }], state);
  assert.strictEqual(state.innings.length, 2);
  assert.ok(state.result);
  assert.strictEqual(play([{ runs: 1 }], state).game, 2);
});

test('prediction scoring', () => {
  assert.strictEqual(s.pointsFor('0-5', 5), 10);
  assert.strictEqual(s.pointsFor('6-10', 11), 3);
  assert.strictEqual(s.pointsFor('0-5', 11), 0);
});

test('an over locks on its first delivery, even a wide', () => {
  assert.strictEqual(s.isLocked(s.newGame(), 1, 1), false);
  assert.strictEqual(s.isLocked(play([{ extra: 'wide' }]), 1, 1), true);
  assert.strictEqual(s.isLocked(play([{ runs: 1 }]), 1, 2), false);
});

test('ask computes from data and refuses the rest', async () => {
  const state = play([{ runs: 6 }, { runs: 4 }]);
  assert.match(await answer('Who is the top scorer?', state), /A\. Raman with 10 off 2/);
  for (const q of ['Who will win?', 'Who was top scorer in the 2011 World Cup?', 'What is the weather?']) {
    assert.strictEqual(await answer(q, state), REFUSAL);
  }
});

test('commentary guardrail rejects invented numbers and events', () => {
  const ball = { runs: 1, batRuns: 1, over: 2, ball: 3, wicket: null };
  assert.ok(grounded('A quick single into the gap.', ball));
  assert.ok(!grounded('He moves to 57 with that.', ball));
  assert.ok(!grounded('Huge six!', ball));
});

test('local moderation blocks abuse and allows banter', async () => {
  assert.ok(await isAbusive('you are a bastard'));
  assert.ok(!(await isAbusive('What a shot by Raman!')));
});
