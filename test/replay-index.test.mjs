import test from 'node:test';
import assert from 'node:assert/strict';
import { ReplayIndex } from '../src/resources/js/replay/replay_index.js';

function recording() {
  const index = new ReplayIndex();
  const game = {
    startOfNewGame: 'start',
    round: 'play',
    scores: [0, 0],
    replayFrameCounter: 0,
    timeCurrent: 0,
    normalFPS: 25,
    physics: { player1: {}, player2: {}, ball: {} },
  };
  function advance(frames, changes = {}) {
    Object.assign(game, changes);
    for (let i = 0; i < frames; i++) {
      game.replayFrameCounter++;
      game.timeCurrent += 1 / game.normalFPS;
      index.record(game);
    }
  }
  advance(1, { state: 'start', frameCounter: 1 });
  advance(1, { state: 'play', frameCounter: 0 });
  return { index, game, advance };
}

test('scoring clips use recorded seconds across speed changes and stop at the rally start', () => {
  const { index, game, advance } = recording();
  advance(198, { normalFPS: 20 });
  advance(89, { normalFPS: 30 });
  game.scores[0]++;
  advance(1, { roundEnded: true });
  advance(60);
  advance(1, { roundEnded: false });
  advance(8);
  game.scores[1]++;
  advance(1, { roundEnded: true, gameEnded: true });
  assert.deepEqual(
    index.points.map((p) => [p.frame, p.clip, p.scores]),
    [
      [290, 120, [1, 0]],
      [360, 351, [1, 1]],
    ]
  );
  assert.equal(index.games[0].complete, true);
  assert.equal(index.currentPoint(290).start, 2);
  assert.equal(index.currentPoint(290).clip, 120);
  assert.equal(index.currentPoint(350).frame, 290);
  assert.equal(index.currentPoint(351).frame, 360);
  assert.equal(index.pointAt(290), 0);
  assert.equal(index.pointAt(291), 1);
  assert.equal(index.pointAt(390), 2);
});

test('separate rematches and incomplete scores without identifying either player', () => {
  const { index, advance } = recording();
  advance(1, { scores: [0, 1], roundEnded: true, gameEnded: true });
  advance(100, { state: 'menu' });
  advance(1, {
    state: 'start',
    frameCounter: 1,
    scores: [0, 0],
    gameEnded: false,
    roundEnded: false,
    isRoomCreatorPlayer2: true,
  });
  advance(2, { state: 'play' });
  advance(1, { scores: [1, 0], roundEnded: true });
  assert.deepEqual(
    index.games.map((g) => [g.scores, g.complete, g.points.length]),
    [
      [[0, 1], true, 1],
      [[1, 0], false, 1],
    ]
  );
  assert.equal(index.games[1].swapped, true);
  assert.equal(index.games[1].firstServe, 105);
  assert.equal(index.gameAt(103), 0);
  assert.equal(index.gameAt(104), 1);
});

test('a held ball counts once and a diving exchange can be found well before the point', () => {
  const { index, game, advance } = recording();
  const { player1, player2 } = game.physics;
  player1.state = 3;
  player1.isCollisionWithBallHappened = true;
  advance(10);
  player2.isCollisionWithBallHappened = true;
  advance(1);
  advance(400);
  advance(1, { scores: [0, 1], roundEnded: true });
  const point = index.points[0];
  assert.equal(point.best.hits, 2);
  assert.equal(point.best.dives, 1);
  assert.equal(point.best.turns, 1);
  assert.ok(point.best.frame < point.clip);
  assert.equal(index.games[0].highlights.length, 1);
});

test('an unfinished rally can have a highlight without inventing a point', () => {
  const { index, game, advance } = recording();
  const player = game.physics.player1;
  for (let i = 0; i < 3; i++) {
    player.isCollisionWithBallHappened = true;
    advance(1);
    player.isCollisionWithBallHappened = false;
    advance(2);
  }
  index.finish();
  assert.equal(index.points.length, 0);
  assert.equal(index.games[0].highlights[0].best.combo, 3);
  assert.equal(index.games[0].complete, false);
});

test('a menu-only recording has no score or highlight and supports the first seek', () => {
  const index = new ReplayIndex();
  index.finish();
  assert.equal(index.frameAt(3), 0);
  assert.deepEqual(index.games, []);
  assert.deepEqual(index.points, []);
});

test('ordinary touches separated by more than seven seconds are not a combo', () => {
  const { index, game, advance } = recording();
  const p = game.physics.player1;
  for (let i = 0; i < 3; i++) {
    p.isCollisionWithBallHappened = true;
    advance(1);
    p.isCollisionWithBallHappened = false;
    advance(180);
  }
  advance(1, { scores: [1, 0], roundEnded: true });
  assert.equal(index.games[0].highlights.length, 0);
  assert.equal(index.points[0].best.hits, 1);
});

test('export ranges use frame timestamps even across speed changes', () => {
  const { index, advance } = recording();
  advance(40, { normalFPS: 20 });
  advance(90, { normalFPS: 30 });
  assert.equal(index.secondsAt(0), 0);
  assert.ok(Math.abs(index.secondsAt(42) - 2.08) < 1e-8);
  assert.ok(Math.abs(index.secondsAt(132) - 5.08) < 1e-8);
  for (let f = 0; f <= 132; f++)
    assert.equal(index.frameAt(index.secondsAt(f)), f);
});

test('an unfinished rally cannot select an earlier point for export', () => {
  const { index, advance } = recording();
  advance(20, { scores: [1, 0], roundEnded: true });
  advance(2, { roundEnded: false });
  index.finish();
  assert.equal(index.currentPoint(21).frame, 3);
  assert.equal(index.currentPoint(23), undefined);
});
