import test from 'node:test';
import assert from 'node:assert/strict';
import { standings, mvpWinners } from '../domain.mjs';

test('fractional monthly gains keep their order and small positive winners count', () => {
  const winners = gains => mvpWinners(gains.map((gain, name) => ({ gain, name })));
  assert.deepEqual(winners([16, 15.8]), [0]);
  assert.deepEqual(winners([0, 0.4]), [1]);
  assert.deepEqual(winners([0, -1]), []);
  assert.deepEqual(winners([0.1 + 0.2, 0.3]), [0, 1]);
});

for (const scenario of ['three-game placement', 'host tier override']) for (const ratingVersion of [2, undefined]) {
  test(`rollback keeps five-game legacy calibration after ${scenario}, prior version ${ratingVersion}`, () => {
    const players = [
      {id:'a', ...(scenario === 'three-game placement' ? {calibrationTarget:3} : {
        tierAdjustments:[{after:2, tier:'A', at:'2026-11-24T08:00:00Z'}],
      })},
      ...['b','c','d'].map(id => ({id, initialTier:'F'})),
    ];
    const matches = Array.from({length:6}, (_, i) => ({ratingVersion, finishOrder:i+1,
      finishedAt:'2026-11-24T08:00:00Z', teams:[['a','b'],['c','d']], score:[21,19]}));
    const replay = (roster, results) => standings({players:roster, sessions:[{matches:results}]}, ['2026-11']).get('a');
    const oldPlayers = players.map(({calibrationTarget, tierAdjustments, ...player}) => player);
    const oldMatches = matches.map(({ratingVersion, ...match}) => match);
    for (const count of [4,5,6]) {
      const before = replay(players, matches.slice(0,count-1));
      const after = replay(players, [...matches.slice(0,count-1), oldMatches[count-1]]);
      const expected = replay(oldPlayers, oldMatches.slice(0,count)).rating
        - replay(oldPlayers, oldMatches.slice(0,count-1)).rating;
      assert.ok(Math.abs(after.rating - before.rating - expected) < 1e-9, `rating delta at game ${count}`);
      assert.ok(Math.abs(after.monthly.get('2026-11') - before.monthly.get('2026-11') - expected) < 1e-9,
        `MVP gain at game ${count}`);
    }
  });
}

test('a match recorded by the immediate predecessor retains its v2 rating delta', () => {
  const players = ['a', 'b', 'c', 'd'].map(id => ({ id, calibrationTarget: 3 }));
  const matches = [3, 3, 3, 2].map((ratingVersion, i) => ({ ratingVersion, finishOrder: i + 1,
    finishedAt: '2026-11-24T08:00:00Z', teams: [['a', 'b'], ['c', 'd']], score: [21, 19] }));
  const replay = (roster, results) => standings({players: roster, sessions: [{matches: results}]}, ['2026-11']).get('a');
  const previousPlayers = players.map(({ id }) => ({ id }));
  const previousMatches = matches.map(match => ({ ...match, ratingVersion: match.ratingVersion === 3 ? undefined : 2 }));
  const expected = replay(previousPlayers, previousMatches).rating - replay(previousPlayers, previousMatches.slice(0, 3)).rating;
  const before = replay(players, matches.slice(0, 3)), after = replay(players, matches);
  assert.equal(after.rating - before.rating, expected);
  assert.equal(after.monthly.get('2026-11') - before.monthly.get('2026-11'), expected);
});

test('v2, rollback and redeploy use the recorded rules, even with overlapping players', () => {
  const players = ['a','b','c','d'].map(id => ({id, initialTier:'F'}));
  const matches = [2, undefined, 2].map((ratingVersion, i) => ({ratingVersion, finishOrder:i+1, finishedAt:'2026-11-24T08:00:00Z', teams:[['a','b'],['c','d']], score:[21,19]}));
  const replay = n => standings({players,sessions:[{matches:matches.slice(0,n)}]},['2026-11']).get('a');
  // Each close win in the old server's replay earns 3 old points here;
  // mapping 1003 -> 1006 adds 50 new points, not the new formula's 16.
  assert.equal(replay(1).rating,266);
  assert.equal(replay(2).rating,316);
  assert.equal(replay(2).monthly.get('2026-11'),66);
  assert.equal(replay(3).games,3);
  assert.ok(replay(3).rating > replay(2).rating);
});
