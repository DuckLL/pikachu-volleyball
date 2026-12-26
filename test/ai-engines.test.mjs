// Smoke test for every AI engine in src/resources/js/engines: play AI vs AI
// through the real shims (ui.js replaced by a DOM-free stand-in) and check
// that rounds keep ending with finite positions under different settings.
//
// Run: npm test
import test from 'node:test';
import seedrandom from 'seedrandom';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { keepAIOffSeededRng } from '../scripts/engine_transform.mjs';

const root = path.resolve(
  path.dirname(new URL(import.meta.url).pathname),
  '..'
);
const jsDir = path.join(root, 'src/resources/js');

// The game's sources are ES modules without "type": "module", so copy the
// pieces the engines need into a scratch package that has it.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pika-engines-'));
fs.writeFileSync(path.join(scratch, 'package.json'), '{"type": "module"}');
fs.cpSync(path.join(jsDir, 'engines'), path.join(scratch, 'js/engines'), {
  recursive: true,
});
fs.copyFileSync(
  path.join(jsDir, 'physics.js'),
  path.join(scratch, 'js/physics.js')
);
fs.cpSync(path.join(jsDir, 'ai'), path.join(scratch, 'js/ai'), {
  recursive: true,
});
fs.mkdirSync(path.join(scratch, 'js/replay'));
for (const file of ['replay_path.js', 'replay_checkpoints.js']) {
  fs.copyFileSync(
    path.join(jsDir, 'replay', file),
    path.join(scratch, 'js/replay', file)
  );
}
fs.copyFileSync(path.join(jsDir, 'rand.js'), path.join(scratch, 'js/rand.js'));
fs.writeFileSync(
  path.join(scratch, 'js/ui.js'),
  `export var SkillTypeForPlayer1Available = Array(10).fill(true);
export var SkillTypeForPlayer2Available = Array(8).fill(true);
export var capability = { serve: false, fancy: true, block: true, diving: true, anti_block: true, early_ball: false, jump: false };
export var delay = 0;
export var defense = 4;
export function configure(caps, newDelay, newDefense) {
  capability = { ...caps };
  delay = newDelay;
  defense = newDefense;
}
`
);
test.after(() => fs.rmSync(scratch, { recursive: true, force: true }));

const load = (rel) => import(pathToFileURL(path.join(scratch, 'js', rel)).href);
const { AI_ENGINES } = await load('engines/index.js');
const { configure } = await load('ui.js');
const { setCustomRng } = await load('rand.js');
const { PikaPhysics: LatestPhysics } = await load('physics.js');

/** Deterministic RNG so a failure can be reproduced. */
function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ui.js's defaults
const DEFAULT_CAPS = {
  serve: false,
  fancy: true,
  block: true,
  diving: true,
  anti_block: true,
  early_ball: false,
  jump: false,
};
const SETTINGS = [
  { name: 'defaults', caps: DEFAULT_CAPS, delay: 0, defense: 4 },
  {
    name: 'everything on, mirror defense, delay 3',
    caps: {
      serve: true,
      fancy: true,
      block: true,
      diving: true,
      anti_block: true,
      early_ball: true,
      jump: true,
    },
    delay: 3,
    defense: 2,
  },
  {
    name: 'everything off, centre defense',
    caps: {
      serve: false,
      fancy: false,
      block: false,
      diving: false,
      anti_block: false,
      early_ball: false,
      jump: false,
    },
    delay: 10,
    defense: 0,
  },
];

const ROUNDS = 8;
const MAX_FRAMES_PER_ROUND = 3000;

function play(engineModule, seed) {
  setCustomRng(mulberry32(seed));
  const physics = new engineModule.PikaPhysics(true, true);
  const scores = [0, 0];
  let stalled = 0;
  let stuck = 0;
  let isPlayer2Serve = false;
  for (let round = 0; round < ROUNDS; round++) {
    physics.player1.initializeForNewRound();
    physics.player2.initializeForNewRound();
    physics.ball.initializeForNewRound(isPlayer2Serve);
    let ended = false;
    let crossings = 0;
    let onLeft = physics.ball.x < 216;
    for (let frame = 0; frame < MAX_FRAMES_PER_ROUND; frame++) {
      const inputs = [0, 1].map(() => ({
        xDirection: 0,
        yDirection: 0,
        powerHit: 0,
      }));
      let touched = physics.runEngineForNextFrame(inputs);
      if (Array.isArray(touched)) touched = touched[0];
      for (const value of [
        physics.ball.x,
        physics.ball.y,
        physics.player1.x,
        physics.player2.x,
      ]) {
        assert.ok(
          Number.isFinite(value),
          `non-finite position in round ${round} frame ${frame}`
        );
      }
      if (physics.ball.x < 216 !== onLeft) {
        onLeft = !onLeft;
        crossings++;
      }
      if (touched) {
        // As in pikavolley.js: landing on player 1's side scores for player 2.
        isPlayer2Serve = physics.ball.punchEffectX < 216;
        scores[isPlayer2Serve ? 1 : 0]++;
        ended = true;
        break;
      }
    }
    if (!ended) {
      stalled++;
      // Hitting the cap mid-rally is fine; hitting it with the ball not
      // going back and forth means the game got stuck.
      if (crossings < 2) stuck++;
    }
  }
  return { scores, stalled, stuck };
}

for (const engine of AI_ENGINES) {
  test(`AI ${engine.id} plays AI vs AI without errors`, async () => {
    const engineModule = await engine.load();
    // Released engines log every frame; keep the test output readable.
    const log = console.log;
    console.log = () => {};
    try {
      for (const [i, setting] of SETTINGS.entries()) {
        configure(setting.caps, setting.delay, setting.defense);
        const { scores, stalled, stuck } = play(engineModule, 1000 + i);
        // Rounds may end fast (a strong attack) or rally past the frame cap
        // (4.0-4.2 with everything off do); neither is a failure. A round
        // stuck with the ball not moving between the sides is.
        assert.equal(
          stuck,
          0,
          `${setting.name}: ${stuck} round(s) stuck (${
            scores[0] + scores[1]
          } ended, ${stalled} hit the cap)`
        );
      }
    } finally {
      console.log = log;
      configure(DEFAULT_CAPS, 0, 4);
    }
  });
}

test('every extracted engine is its git tag with the AI kept off the seeded RNG', (t) => {
  for (const engine of AI_ENGINES) {
    if (!engine.tag) continue;
    const file = path.join(jsDir, 'engines', `v${engine.id}`, 'physics.js');
    const source = fs.existsSync(file) ? file : path.join(jsDir, 'physics.js');
    let tagged;
    try {
      tagged = execFileSync(
        'git',
        ['show', `${engine.tag}:src/resources/js/physics.js`],
        {
          cwd: root,
          encoding: 'utf8',
          maxBuffer: 64 << 20,
        }
      );
    } catch (error) {
      if (error.status !== 128) throw error;
      t.skip(`tag ${engine.tag} not available (shallow clone?)`);
      return;
    }
    const files = execFileSync(
      'git',
      ['ls-tree', '-r', '--name-only', engine.tag + ':src/resources/js', 'ai/'],
      { cwd: root, encoding: 'utf8' }
    )
      .split('\n')
      .filter((f) => f.endsWith('.js'));
    const dir = path.dirname(source);
    const local = path.join(dir, 'ai');
    assert.deepEqual(
      fs.existsSync(local)
        ? fs
            .readdirSync(local)
            .filter((f) => f.endsWith('.js'))
            .sort()
        : [],
      files.map((f) => path.basename(f))
    );
    for (const file of files) {
      assert.equal(
        fs.readFileSync(path.join(dir, file), 'utf8'),
        execFileSync(
          'git',
          ['show', engine.tag + ':src/resources/js/' + file],
          { cwd: root, encoding: 'utf8' }
        )
      );
    }
    assert.equal(
      fs.readFileSync(source, 'utf8'),
      keepAIOffSeededRng(tagged).source,
      fs.existsSync(file)
        ? `engines/v${engine.id}/physics.js differs from ${engine.tag}; rerun node scripts/extract-engines.mjs`
        : `main's physics.js changed since ${engine.tag}; run node scripts/extract-engines.mjs (main's engine is then listed as "dev")`
    );
  }
});

test('replay builds the visible forecast from the pre-smash ball after silent frames', async () => {
  const { saveReplayPathOrigin, restoreReplayPath } = await load(
    'replay/replay_path.js'
  );
  const regular = new LatestPhysics(false, false);
  const replay = new LatestPhysics(false, false, saveReplayPathOrigin);
  for (const game of [regular, replay]) {
    const { player2, ball } = game;
    Object.assign(player2, { x: 248, y: 186, yVelocity: -12, state: 1 });
    Object.assign(ball, {
      x: 210,
      y: 151,
      xVelocity: 10,
      yVelocity: -10,
      frame: 225,
    });
    advanceAI(game);
    game.runEngineForNextFrame([
      {},
      { xDirection: 0, yDirection: 1, powerHit: 1 },
    ]);
  }
  const { ball } = replay;
  assert.equal(ball.yVelocity, 30);
  assert.equal(ball.path.length, 1);
  assert.equal(ball.path[0].yVelocity, -8);
  restoreReplayPath(ball);
  assert.equal(ball.expectedLandingPointX, regular.ball.expectedLandingPointX);
  assert.deepEqual(ball.path[0].predict, regular.ball.path[0].predict);
  assert.deepEqual(
    ball.path.map((p) => [p.x, p.y]),
    regular.ball.path.map((p) => [p.x, p.y])
  );
  const path = ball.path;
  restoreReplayPath(ball);
  assert.equal(ball.path, path);
});

test('long replay checkpoints are bounded and reusable after rewinding', async () => {
  const { ReplayCheckpoints } = await load('replay/replay_checkpoints.js');
  const sprite = {
    x: 0,
    y: 0,
    visible: true,
    alpha: 1,
    children: [],
    scale: { x: 1, y: 1, set() {} },
    position: {
      set(x, y) {
        sprite.x = x;
        sprite.y = y;
      },
    },
  };
  const game = {
    container: sprite,
    player1: sprite,
    player2: sprite,
    ball: sprite,
    punch: sprite,
    ballHyper: sprite,
    ballTrail: sprite,
    shadows: {},
    messages: {},
    cloudContainer: sprite,
    waveContainer: sprite,
    scoreBoards: [sprite, sprite],
    cloudArray: [{ x: 1 }],
    wave: { yCoords: [2] },
  };
  const audio = { sounds: { bgm: { center: { isPlaying: false } } } };
  const replay = {
    inputs: { length: 300000 },
    replayFrameCounter: 0,
    physics: new LatestPhysics(false, false),
    scores: [0, 0],
    audio,
    fakeAudio: audio,
    view: {
      intro: { container: sprite, mark: sprite },
      menu: { container: sprite },
      game,
      fadeInOut: { black: sprite },
    },
    gameRng: { state: () => sprite.x },
    setGameRng(state) {
      this.seed = state;
    },
  };
  const cache = new ReplayCheckpoints(replay);
  for (let i = 1; i <= replay.inputs.length; i++) {
    replay.replayFrameCounter = i;
    sprite.x = i;
    replay.physics.player1.x = i;
    replay.scores[0] = i;
    game.wave.yCoords[0] = i;
    cache.record(replay);
  }
  assert.ok(cache.entries.length <= 257);
  for (const frame of [299999, 0, 50000, 299999]) {
    cache.restore(replay, frame);
    const expected = frame - (frame % cache.interval);
    assert.equal(replay.replayFrameCounter, expected);
    assert.equal(replay.seed, expected);
    assert.equal(sprite.x, expected);
    assert.equal(replay.scores[0], expected);
    assert.equal(game.wave.yCoords[0], expected || 2);
    assert.equal(replay.physics.player1.x, expected || 36);
    game.wave.yCoords[0] = -1;
    replay.scores[0] = -1;
    cache.record(replay);
  }
});

// A replay is the recorded inputs fed through physics.js with the same RNG
// seed and no computer players. Record AI vs AI with every engine and replay
// it that way; any AI decision that drew from the seeded RNG while recording
// (1.0-3.0 did, before engine_transform.mjs) shows up as a mismatch.
test('games recorded with every engine replay exactly', async () => {
  const log = console.log;
  console.log = () => {};
  const snapshot = (p) =>
    [
      p.ball.x,
      p.ball.y,
      p.ball.xVelocity,
      p.ball.yVelocity,
      p.player1.x,
      p.player1.y,
      p.player1.state,
      p.player2.x,
      p.player2.y,
      p.player2.state,
    ].join(',');
  const FRAMES = 3000;
  try {
    for (const engine of AI_ENGINES) {
      const engineModule = await engine.load();
      for (const seed of [1, 2]) {
        let isPlayer2Serve = false;
        const newRound = (p) => {
          p.player1.initializeForNewRound();
          p.player2.initializeForNewRound();
          p.ball.initializeForNewRound(isPlayer2Serve);
        };

        setCustomRng(mulberry32(seed));
        const recording = new engineModule.PikaPhysics(true, true);
        const inputs = [];
        const states = [];
        const rounds = [];
        newRound(recording);
        for (let frame = 0; frame < FRAMES; frame++) {
          const keys = [0, 1].map(() => ({
            xDirection: 0,
            yDirection: 0,
            powerHit: 0,
          }));
          let touched = recording.runEngineForNextFrame(keys);
          if (Array.isArray(touched)) touched = touched[0];
          inputs.push(keys.map((k) => ({ ...k })));
          states.push(snapshot(recording));
          if (touched) {
            isPlayer2Serve = recording.ball.punchEffectX < 216;
            rounds.push([frame, isPlayer2Serve]);
            newRound(recording);
          }
        }

        setCustomRng(mulberry32(seed));
        const replay = new LatestPhysics(false, false);
        isPlayer2Serve = false;
        newRound(replay);
        let round = 0;
        for (let frame = 0; frame < FRAMES; frame++) {
          replay.runEngineForNextFrame(inputs[frame].map((k) => ({ ...k })));
          assert.equal(
            snapshot(replay),
            states[frame],
            `AI ${engine.id}, seed ${seed}: the replay leaves the recording at frame ${frame}`
          );
          if (round < rounds.length && rounds[round][0] === frame) {
            isPlayer2Serve = rounds[round][1];
            round++;
            newRound(replay);
          }
        }
      }
    }
  } finally {
    console.log = log;
  }
});

test('approaches only schedule movement, never a shot or follow-up', () => {
  const original = Math.random;
  try {
    for (let mode = 0; mode < 5; mode++) {
      Math.random = mulberry32(77 + mode);
      setCustomRng(mulberry32(555 + mode));
      configure(
        {
          ...DEFAULT_CAPS,
          serve: mode !== 4,
          fancy: mode !== 0,
          early_ball: mode === 2,
          jump: mode === 2,
        },
        [10, 3, 3, 0, 0][mode],
        mode
      );
      const game = new LatestPhysics(true, true);
      let planned = 0;
      let struck = 0;
      for (let frame = 0; frame < 1500; frame++) {
        const players = [game.player1, game.player2];
        const due = players.map(
          (p) => p.attack.approach && p.attack.framesUntilHit === 0
        );
        const keys = [{}, {}];
        const hit = game.runEngineForNextFrame(keys);
        for (const [i, { attack }] of players.entries()) {
          if (attack.approach) {
            planned++;
            assert.equal(attack.direction, null);
            assert.ok(attack.framesUntilSecondHit < 0);
            assert.equal(attack.secondJump, false);
            assert.equal(attack.juke, false);
          }
          if (due[i] && keys[i].powerHit) {
            struck++;
            assert.ok(Number.isInteger(attack.direction));
          }
        }
        if (hit) {
          for (const player of players) player.initializeForNewRound();
          game.ball.initializeForNewRound(game.ball.punchEffectX < 216);
        }
      }
      assert.ok(planned > 0 && struck > 0, 'defense ' + mode);
    }
  } finally {
    Math.random = original;
    setCustomRng(null);
    configure(DEFAULT_CAPS, 0, 4);
  }
});

test('the same approach changes its shot with the live trajectories', async () => {
  const { executeAttack } = await load('ai/attack.js');
  const original = Math.random;
  try {
    Math.random = () => 0;
    configure(
      { ...DEFAULT_CAPS, fancy: false, anti_block: false, early_ball: true },
      0,
      0
    );
    const { player1, player2, ball } = new LatestPhysics(true, true);
    Object.assign(player1, { x: 180, y: 150, state: 1, yVelocity: 0 });
    player2.y = 100;
    Math.random = () => assert.fail('planned shot rolled twice');
    const strike = (openDirection, y = 151) => {
      const keys = { xDirection: 0, yDirection: 0, powerHit: 0 };
      const predict = Array.from({ length: 6 }, (_, i) => [
        { x: i === openDirection ? 350 : 80, y: 230 },
      ]);
      Object.assign(ball, {
        x: 184,
        y,
        path: [{ x: 184, y, predict }],
        expectedLandingPointX: 300,
      });
      Object.assign(player1.attack, {
        approach: {
          entering: true,
          fromGround: true,
          runUpFrames: 23,
          comboRolls: [],
          singleRolls: Array(10).fill(0),
        },
        direction: null,
        framesUntilHit: 0,
      });
      executeAttack(player1, ball, player2, keys);
      return keys;
    };
    assert.deepEqual(strike(2), { xDirection: 0, yDirection: 0, powerHit: 1 });
    assert.deepEqual(strike(5), { xDirection: 1, yDirection: 1, powerHit: 1 });
    assert.equal(strike(5, 210).powerHit, 0);
  } finally {
    Math.random = original;
    configure(DEFAULT_CAPS, 0, 4);
  }
});

test('block forecasts require reach, legal entry height and a net distance of at most 80', async () => {
  const { canblockOtherPlayer } = await load('ai/prediction.js');
  for (const side of [-1, 1]) {
    const isPlayer2 = side > 0;
    const point = (distance, y = 153) => ({ x: 216 + distance * side, y });
    const opponent = {
      isPlayer2,
      x: point(80).x,
      state: 1,
      y: 163,
      yVelocity: -10,
    };
    assert.ok(canblockOtherPlayer(opponent, [point(80)]));
    assert.ok(!canblockOtherPlayer(opponent, [point(81)]));
    assert.ok(!canblockOtherPlayer(opponent, [point(60, 193), point(65)]));
    opponent.x = point(180).x;
    assert.ok(!canblockOtherPlayer(opponent, [point(20)]));
    const limit = 32 + 6 * (isPlayer2 ? 2 : 1);
    opponent.x = point(80 + limit).x;
    assert.ok(canblockOtherPlayer(opponent, [point(80)]));
    opponent.x += side;
    assert.ok(!canblockOtherPlayer(opponent, [point(80)]));
  }
});

function netShot(right, distance, y) {
  const side = right ? 1 : -1;
  const game = new LatestPhysics(!right, right);
  const player = right ? game.player2 : game.player1;
  const opponent = right ? game.player1 : game.player2;
  player.x = 216 + distance * side;
  Object.assign(opponent, {
    x: 216 - 32 * side,
    y: right ? 174 : 163,
    yVelocity: right ? -11 : -10,
    state: 1,
  });
  Object.assign(game.ball, {
    x: 216 + 44 * side,
    y,
    xVelocity: -10 * side,
    yVelocity: -6,
    frame: 100,
  });
  return { game, player };
}

test('anticipate a fast net shot only within the 80px block range', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  t.after(() => configure(DEFAULT_CAPS, 0, 4));
  for (const right of [false, true]) {
    for (const [distance, caps, mode, jump] of [
      [80, {}, 4, true],
      [81, {}, 4, false],
      [80, { block: false }, 4, false],
      [80, { fancy: false }, 4, false],
      [80, {}, 3, false],
    ]) {
      configure({ ...DEFAULT_CAPS, ...caps }, 0, mode);
      const { game } = netShot(right, distance, 118);
      const input = advanceAI(game)[Number(right)];
      assert.equal(input.yDirection, jump ? -1 : 0);
      assert.equal(input.powerHit, 0);
    }
  }
});

test('guard a thunder follow-up before jumping for a possible flat smash', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  const game = new LatestPhysics(true, false);
  const { player1, player2, ball } = game;
  player1.x = 184;
  Object.assign(player2, { x: 254, y: 163, yVelocity: -10, state: 1 });
  Object.assign(ball, {
    x: 250,
    y: 130,
    xVelocity: -4,
    yVelocity: -8,
    frame: 100,
  });
  const step = (xDirection, yDirection = 0, powerHit = 0) => {
    const keys = [{}, { xDirection, yDirection, powerHit }];
    game.runEngineForNextFrame(keys);
    return keys[0];
  };

  assert.equal(step(0, 1, 1).yDirection, 0);
  assert.equal(player1.x, 184);
  step(-1);
  step(-1);
  step(0, 1, 1);
  assert.deepEqual([ball.x, ball.y, ball.yVelocity], [216, 151, 62]);
  step(-1);
  assert.equal(player1.isCollisionWithBallHappened, true);
  assert.equal(player1.y - ball.y, 31);
});

test('P1 guards the net even when a thunder follow-up is out of reach', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  for (const [y, yVelocity] of [
    [136, 8],
    [144, 9],
  ]) {
    const game = new LatestPhysics(true, false);
    game.player1.x = 172;
    Object.assign(game.player2, { x: 254, y, yVelocity, state: 1 });
    Object.assign(game.ball, {
      x: 250,
      y: 130,
      xVelocity: -4,
      yVelocity: -8,
      frame: 100,
    });
    const step = (xDirection, down = 0) => {
      const inputs = [{}, { xDirection, yDirection: down, powerHit: down }];
      game.runEngineForNextFrame(inputs);
      return inputs[0];
    };
    const defense = step(0, 1);
    assert.equal(game.player2.isCollisionWithBallHappened, true);
    step(-1);
    step(-1);
    step(0, 1);
    // At y=174 the attacker never released. At y=186 the gap is 35.
    assert.deepEqual(
      [game.ball.x, game.ball.y, game.ball.yVelocity],
      [216, 151, -31]
    );
    assert.equal(defense.xDirection, 1);
    assert.equal(defense.yDirection, 0);
  }
});

test('P2 only guards a thunder rebound when P1 can finish the second smash', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  for (const [y, yVelocity, guard] of [
    [136, 8, false],
    [144, 9, false],
    [163, -10, true],
  ]) {
    const game = new LatestPhysics(false, true);
    Object.assign(game.player1, { x: 178, y, yVelocity, state: 1 });
    game.player2.x = 260;
    Object.assign(game.ball, {
      x: 180,
      y: 130,
      xVelocity: 4,
      yVelocity: -8,
      frame: 100,
    });
    const [, defense] = advanceAI(game, { yDirection: 1, powerHit: 1 });
    assert.equal(game.player1.isCollisionWithBallHappened, true);
    assert.equal(defense.xDirection, guard ? -1 : 1);
    assert.equal(defense.yDirection, guard ? 0 : -1);
  }
});

test('thunder requires a legal first smash and a second smash landing across the net', async () => {
  const { canPlayThunder } = await load('ai/route.js');
  const { calculateExpectedLandingPointXFor } = await load('ai/trajectory.js');
  const { player1, player2, ball } = new LatestPhysics(false, false);
  function threat(player, x) {
    Object.assign(ball, {
      x,
      y: 122,
      xVelocity: player.isPlayer2 ? -4 : 4,
      yVelocity: -7,
    });
    calculateExpectedLandingPointXFor(ball);
    return canPlayThunder(player, ball.path, 0, 4);
  }
  // P1 has already moved. A rebound at x=216 sends the smash back at P1.
  Object.assign(player1, { x: 178, y: 153, yVelocity: -9, state: 1 });
  assert.equal(threat(player1, 184), false);
  player1.state = 2;
  assert.equal(threat(player1, 184), true);
  assert.equal(threat(player1, 186), false);
  // P2 still has an input, but a standing smash cannot take a six-pixel step.
  Object.assign(player2, { x: 254, y: 163, yVelocity: -10, state: 1 });
  assert.equal(threat(player2, 246), true);
  player2.x = 280;
  assert.equal(threat(player2, 246), false);
});

test('delay a net block to cover both standing and moving flat and down smashes', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  for (const right of [false, true]) {
    const side = right ? 1 : -1;
    for (const [moving, down, catchBy] of [
      [false, true, 6],
      [true, true, 5],
      [false, false, 9],
      [true, false, 9],
    ]) {
      const game = new LatestPhysics(!right, right);
      const player = right ? game.player2 : game.player1;
      const opponent = right ? game.player1 : game.player2;
      player.x = 216 + 38 * side;
      Object.assign(opponent, {
        x: 216 - 38 * side,
        y: 163,
        yVelocity: -10,
        state: 1,
      });
      Object.assign(game.ball, {
        x: opponent.x,
        y: 114,
        xVelocity: 4 * side,
        yVelocity: -5,
        frame: 587,
      });

      for (let i = 0; i <= catchBy; i++) {
        const hit = i === 3;
        const keys = [{}, {}];
        keys[Number(!right)] = {
          xDirection: hit && !moving ? 0 : side,
          yDirection: hit && down ? 1 : 0,
          powerHit: Number(hit),
        };
        game.runEngineForNextFrame(keys);
        if (i === 0) assert.equal(keys[Number(right)].yDirection, 0);
        if (hit) {
          assert.equal(game.ball.xVelocity, (moving ? 20 : 10) * side);
          assert.equal(game.ball.yVelocity, down ? 30 : 0);
        }
        if (player.isCollisionWithBallHappened) break;
      }
      assert.equal(player.isCollisionWithBallHappened, true);
    }
  }
});

test('the first block step keeps all four net smashes in reach', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  for (const right of [true, false]) {
    const side = right ? 1 : -1;
    for (const moving of [false, true]) {
      for (const down of [true, false]) {
        const game = new LatestPhysics(!right, right);
        const player = right ? game.player2 : game.player1;
        const opponent = right ? game.player1 : game.player2;
        player.x = 216 + 56 * side;
        Object.assign(opponent, {
          x: 216 - 32 * side,
          y: 186,
          yVelocity: -12,
          state: 1,
        });
        const { ball } = game;
        Object.assign(ball, {
          x: 216 + 2 * side,
          y: 150,
          xVelocity: -10 * side,
          yVelocity: -9,
          frame: 26118,
        });

        for (let frame = 0; frame < 6; frame++) {
          const hit = frame === 1;
          const keys = [{}, {}];
          keys[Number(!right)] = {
            xDirection: hit && moving ? side : 0,
            yDirection: hit && down ? 1 : 0,
            powerHit: Number(hit),
          };
          game.runEngineForNextFrame(keys);
          if (frame === 0)
            assert.deepEqual([player.x, player.y], [216 + 50 * side, 228]);
          if (hit) {
            assert.deepEqual([ball.x, ball.y], [216 - 18 * side, 133]);
            assert.deepEqual(
              [ball.xVelocity, ball.yVelocity],
              [(moving ? 20 : 10) * side, down ? 30 : 0]
            );
          }
          if (player.isCollisionWithBallHappened) break;
        }
        assert.equal(player.isCollisionWithBallHappened, true);
      }
    }
  }
});

test('P1 jumps in place to reach the standing spike in route9 seed 1655800836, point 22', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  const game = new LatestPhysics(true, false);
  const { player1, player2, ball } = game;
  player1.x = 160;
  Object.assign(player2, { x: 248, y: 186, yVelocity: -12, state: 1 });
  Object.assign(ball, {
    x: 210,
    y: 151,
    xVelocity: 10,
    yVelocity: -10,
    frame: 225,
  });

  advanceAI(game);
  assert.deepEqual([player1.x, player1.y], [160, 228]);
  game.runEngineForNextFrame([
    {},
    { xDirection: 0, yDirection: 1, powerHit: 1 },
  ]);
  assert.deepEqual([ball.xVelocity, ball.yVelocity], [-10, 30]);
  advanceAI(game);
  advanceAI(game);
  assert.equal(player1.isCollisionWithBallHappened, true);
  assert.deepEqual(
    [player1.x, player1.y, ball.x, ball.y],
    [178, 186, 210, 193]
  );
});

test('keep the original block step when no stride covers all four smashes', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  const game = new LatestPhysics(true, false);
  game.player1.x = 152;
  Object.assign(game.player2, { x: 248, y: 112, yVelocity: 0, state: 2 });
  Object.assign(game.ball, {
    x: 237,
    y: 69,
    xVelocity: 0,
    yVelocity: 19,
    frame: 100,
  });
  const [input] = advanceAI(game);
  assert.deepEqual([input.xDirection, input.yDirection], [-1, -1]);
});

test('stay grounded for the wall rebound when a fast flat smash clears the block', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  const game = new LatestPhysics(false, true);
  const { player1, player2, ball } = game;
  player2.x = 260;
  Object.assign(player1, { x: 172, y: 118, yVelocity: 5, state: 1 });
  Object.assign(ball, {
    x: 209,
    y: 110,
    xVelocity: 1,
    yVelocity: 6,
    frame: 174,
  });

  const keys = [{ xDirection: 1, yDirection: 0, powerHit: 1 }, {}];
  game.runEngineForNextFrame(keys);
  assert.equal(keys[1].yDirection, 0);
  assert.deepEqual([ball.xVelocity, ball.yVelocity], [20, 0]);
  for (let i = 0; i < 16; i++) advanceAI(game);
  assert.equal(player2.isCollisionWithBallHappened, true);
  assert.deepEqual([ball.x, ball.y], [330, 236]);
});

test('jump on the last possible frame for a 32px block and skip a 33px miss', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  for (const right of [false, true]) {
    for (const [y, jumpAt] of [
      [117, -1],
      [118, 0],
      [126, 1],
    ]) {
      const { game, player } = netShot(right, 80, y);
      const { ball } = game;
      const side = right ? 1 : -1;
      for (let i = 0; i <= 8; i++) {
        const keys = [{}, {}];
        keys[Number(!right)] = {
          xDirection: i >= 4 ? side : 0,
          yDirection: 0,
          powerHit: Number(i === 4),
        };
        game.runEngineForNextFrame(keys);
        if (i < 2) assert.equal(player.y < 244, jumpAt >= 0 && i >= jumpAt);
        if (i === 4)
          assert.deepEqual([ball.xVelocity, ball.yVelocity], [20 * side, 0]);
      }
      assert.equal(player.isCollisionWithBallHappened, jumpAt >= 0);
      if (jumpAt >= 0) assert.equal(player.y - ball.y, 32);
    }
  }
});

test('anti-block rejects an early flat approach before takeoff only inside its guard zone', async (t) => {
  const { planAttack } = await load('ai/attack.js');
  t.mock.method(Math, 'random', () => 0);
  try {
    for (const [anti_block, opponentX, jump] of [
      [false, 260, true],
      [true, 260, false],
      [true, 359, false],
      [true, 360, true],
    ]) {
      configure(
        { ...DEFAULT_CAPS, anti_block, fancy: false, early_ball: true },
        0,
        4
      );
      const { player1, player2, ball } = new LatestPhysics(true, false);
      Object.assign(player1, { x: 160, cooldown: 10 });
      player2.x = opponentX;
      const predict = Array.from({ length: 6 }, () => [{ x: 100, y: 253 }]);
      predict[3] = [
        { x: 222, y: 145 },
        { x: 400, y: 253 },
      ];
      Object.assign(ball, {
        x: 160,
        y: 120,
        expectedLandingPointX: 300,
        path: [
          { x: 160, y: 120 },
          { x: 160, y: 190, xVelocity: -1, predict },
        ],
      });
      const input = { yDirection: 0 };
      planAttack(player1, ball, player2, input);
      assert.equal(input.yDirection === -1, jump);
      assert.equal(!!player1.attack.approach, jump);
    }
  } finally {
    configure(DEFAULT_CAPS, 0, 4);
  }
});

test('jump to counter a deep smash and wait until contact to choose the shot', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  t.after(() => configure(DEFAULT_CAPS, 0, 4));
  for (const right of [false, true]) {
    for (const fancy of [false, true]) {
      configure({ ...DEFAULT_CAPS, fancy }, 0, 4);
      const game = new LatestPhysics(!right, right);
      const player = right ? game.player2 : game.player1;
      const opponent = right ? game.player1 : game.player2;
      const { ball } = game;
      Object.assign(player, { x: right ? 320 : 112, cooldown: 4 });
      Object.assign(opponent, {
        x: right ? 168 : 264,
        y: 108,
        yVelocity: 0,
        state: 1,
      });
      Object.assign(ball, {
        x: right ? 232 : 200,
        y: 48,
        xVelocity: right ? 10 : -10,
        yVelocity: 7,
        frame: 100,
        isPowerHit: true,
      });

      // Direct pursuit lets P2 reach the same flat one frame earlier.
      const contact = right && !fancy ? 8 : 7;
      for (let i = 0; i < contact; i++) {
        const input = advanceAI(game)[Number(right)];
        assert.equal(input.powerHit, 0);
        assert.equal(player.attack.direction, null);
        assert.equal(player.isCollisionWithBallHappened, false);
      }
      assert.equal(player.state, fancy ? 1 : 0);
      const hit = advanceAI(game)[Number(right)];
      assert.equal(player.isCollisionWithBallHappened, fancy);
      assert.equal(hit.powerHit, Number(fancy));
      if (fancy) {
        assert.equal(ball.xVelocity, right ? -20 : 20);
        assert.equal(ball.yVelocity, 0);
      }
    }
  }
});

test('decide once per incoming smash whether to counter or receive on the ground', (t) => {
  let roll = 0.81;
  t.mock.method(Math, 'random', () => roll);
  const game = new LatestPhysics(true, false);
  const { player1, player2, ball } = game;
  for (const counter of [false, true]) {
    Object.assign(player1, {
      x: 112,
      cooldown: 4,
      isCollisionWithBallHappened: false,
    });
    Object.assign(player2, { x: 264, y: 108, yVelocity: 0, state: 1 });
    Object.assign(ball, {
      x: 200,
      y: 48,
      xVelocity: -10,
      yVelocity: 7,
      frame: counter ? 200 : 100,
      isPowerHit: true,
    });
    const [input] = advanceAI(game);
    assert.equal(input.yDirection, counter ? -1 : 0);
    roll = 0.79;
    for (let i = 1; i <= (counter ? 7 : 12); i++) advanceAI(game);
    assert.ok(player1.isCollisionWithBallHappened);
    assert.equal(ball.isPowerHit, counter);
  }
});

test('a winning flat counter bypasses the optional attack roll', async (t) => {
  const { canReturnSmash } = await load('ai/prediction.js');
  t.mock.method(Math, 'random', () => 0.99);
  const game = new LatestPhysics(false, true);
  const { player1, player2, ball } = game;
  Object.assign(player1, {
    x: 160,
    y: 129,
    yVelocity: -6,
    state: 2,
    delayBeforeNextFrame: 2,
  });
  Object.assign(player2, { x: 272, cooldown: 2 });
  Object.assign(ball, {
    x: 219,
    y: 114,
    xVelocity: 20,
    yVelocity: 2,
    frame: 768,
    isPowerHit: true,
  });
  assert.equal(advanceAI(game)[1].yDirection, -1);
  for (let i = 0; i < 5; i++) advanceAI(game);
  assert.ok(player2.isCollisionWithBallHappened && ball.isPowerHit);
  assert.deepEqual([ball.xVelocity, ball.yVelocity], [-20, 0]);
  assert.equal(canReturnSmash(player1, ball.path[0].predict[3]), false);
});

test('skip an early counter if the opponent will land in the anti-block zone', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  const game = new LatestPhysics(false, true);
  const { player1, player2, ball } = game;
  Object.assign(player1, { x: 178, y: 153, yVelocity: 10, state: 2 });
  Object.assign(player2, { x: 290, cooldown: 4 });
  Object.assign(ball, {
    x: 172,
    y: 97,
    xVelocity: 10,
    yVelocity: 6,
    frame: 100,
    isPowerHit: true,
  });
  for (let i = 0; i <= 10; i++) {
    const input = advanceAI(game)[1];
    assert.equal(input.powerHit, 0);
    assert.equal(player2.y, 244);
  }
  assert.ok(player2.isCollisionWithBallHappened && !ball.isPowerHit);
});

test('P1 receives the standing spike after jumping to block at the net', (t) => {
  t.mock.method(Math, 'random', () => 0.4);
  const game = new LatestPhysics(true, false);
  const { player1, player2, ball } = game;
  player1.x = 172;
  Object.assign(player2, { x: 248, y: 186, yVelocity: -12, state: 1 });
  Object.assign(ball, {
    x: 221,
    y: 152,
    xVelocity: 9,
    yVelocity: -8,
    frame: 5063,
  });

  const keys = [{}, { xDirection: 0, yDirection: 1, powerHit: 1 }];
  game.runEngineForNextFrame(keys);
  assert.equal(keys[0].yDirection, -1);
  assert.deepEqual([ball.xVelocity, ball.yVelocity], [-10, 30]);
  advanceAI(game);
  const [receive] = advanceAI(game);
  assert.equal(receive.powerHit, 0);
  assert.ok(player1.isCollisionWithBallHappened);
  assert.deepEqual(
    [ball.x, ball.y, ball.xVelocity, ball.yVelocity],
    [210, 205, 10, -32]
  );
});

test('a canceled smash steps only when one stride can recover the contact', (t) => {
  t.mock.method(Math, 'random', () => 0.4);
  const jumping = 1;
  const smashing = 2;
  for (const right of [false, true]) {
    const forward = right ? -1 : 1;
    const contactX = 216 - forward * 20;
    for (const [gap, state, step, touches] of [
      [27, jumping, 0, true],
      [32, jumping, 0, true],
      [33, jumping, forward, true],
      [38, jumping, forward, true],
      [39, jumping, 0, false],
      [38, smashing, 0, false],
    ]) {
      const game = new LatestPhysics(!right, right);
      const player = right ? game.player2 : game.player1;
      const opponent = right ? game.player1 : game.player2;
      Object.assign(player, {
        x: contactX - forward * gap,
        y: 213,
        yVelocity: -14,
        state,
      });
      Object.assign(player.attack, {
        framesUntilHit: 0,
        targetX: contactX,
        direction: 1,
      });
      Object.assign(opponent, {
        x: 216 + forward * 32,
        y: 163,
        yVelocity: -10,
        state: smashing,
        isCollisionWithBallHappened: true,
      });
      Object.assign(game.ball, {
        x: contactX + forward * 10,
        y: 174,
        xVelocity: -forward * 10,
        yVelocity: 31,
        frame: 100,
        isPowerHit: true,
      });

      const input = advanceAI(game)[Number(right)];
      assert.equal(input.powerHit, 0);
      assert.equal(input.xDirection, step);
      assert.equal(player.isCollisionWithBallHappened, touches);
    }
  }
});

test('leave an outgoing ball alone and wait for a later counter', (t) => {
  t.mock.method(Math, 'random', () => 0.4);
  for (const outgoing of [true, false]) {
    const game = new LatestPhysics(true, false);
    const { player1, player2, ball } = game;
    Object.assign(player1, {
      x: outgoing ? 166 : 178,
      y: outgoing ? 186 : 174,
      yVelocity: outgoing ? -12 : -11,
      state: 1,
    });
    Object.assign(player1.attack, { framesUntilHit: 0, direction: 3 });
    if (outgoing) player2.x = 248;
    else Object.assign(player2, { x: 256, y: 228, yVelocity: 16, state: 1 });
    Object.assign(ball, {
      x: outgoing ? 195 : 222,
      y: outgoing ? 153 : 133,
      xVelocity: outgoing ? 7 : -10,
      yVelocity: outgoing ? -8 : 9,
      isPowerHit: !outgoing,
      frame: 100,
    });

    const [wait] = advanceAI(game);
    assert.deepEqual(wait, { xDirection: 0, yDirection: 0, powerHit: 0 });
    assert.equal(player1.isCollisionWithBallHappened, false);
    if (outgoing) {
      assert.ok(ball.expectedLandingPointX > 216);
    } else {
      assert.equal(advanceAI(game)[0].powerHit, 1);
      assert.ok(player1.isCollisionWithBallHappened);
      assert.ok(ball.isPowerHit && ball.xVelocity > 0);
    }
  }
});

test('re-aiming a live counter keeps a safe drive instead of an early up smash', (t) => {
  t.mock.method(Math, 'random', mulberry32(3));
  setCustomRng(() => 0.5);
  t.after(() => setCustomRng(null));
  const game = new LatestPhysics(true, false);
  const { player1, player2, ball } = game;
  player1.x = 172;
  Object.assign(player2, { x: 284, y: 153, yVelocity: 10, state: 2 });
  Object.assign(ball, {
    x: 306,
    y: 126,
    xVelocity: -20,
    yVelocity: 0,
    frame: 100,
    isPowerHit: true,
  });
  for (let i = 0; i < 5; i++) {
    advanceAI(game);
    assert.equal(player1.attack.direction, null);
  }
  const shot = advanceAI(game)[0];
  assert.equal(shot.powerHit, 1);
  assert.equal(shot.yDirection, 0);
  assert.equal(ball.xVelocity, 20);
  assert.equal(ball.yVelocity, 0);
});

test('anti-block avoids switching a rising smash to a flat that comes back underfoot', (t) => {
  t.mock.method(Math, 'random', () => 0.25);
  for (const right of [false, true]) {
    const game = new LatestPhysics(true, true);
    const { player1, player2, ball } = game;
    const player = right ? player2 : player1;
    const opponent = right ? player1 : player2;
    opponent.x = right ? 172 : 290;
    Object.assign(player, {
      x: right ? 248 : 184,
      y: right ? 163 : 153,
      yVelocity: right ? -10 : -9,
      state: 1,
      cooldown: 9,
    });
    Object.assign(player.attack, {
      framesUntilHit: 0,
      direction: right ? 5 : 4,
    });
    Object.assign(ball, {
      x: right ? 230 : 210,
      y: right ? 129 : 120,
      xVelocity: right ? -6 : -10,
      yVelocity: right ? -7 : -6,
      frame: 100,
    });
    const input = advanceAI(game)[Number(right)];
    assert.ok(player.isCollisionWithBallHappened && input.powerHit);
    assert.notEqual(ball.yVelocity, 0);
  }
});

test('re-aim a down smash only when the standing flat survives a moving counter', (t) => {
  t.mock.method(Math, 'random', () => 0);
  t.after(() => configure(DEFAULT_CAPS, 0, 4));
  const standingFlat = (
    [x, y, yVelocity],
    {
      right = true,
      hitter = [153, -9],
      receiver = [174, 12],
      anti_block = true,
    } = {}
  ) => {
    configure({ ...DEFAULT_CAPS, anti_block }, 0, 4);
    const game = new LatestPhysics(true, true);
    const player = right ? game.player2 : game.player1;
    const opponent = right ? game.player1 : game.player2;
    Object.assign(opponent, {
      x: right ? 172 : 260,
      y: receiver[0],
      yVelocity: receiver[1],
      state: 1,
    });
    Object.assign(player, {
      x: right ? 248 : 184,
      y: hitter[0],
      yVelocity: hitter[1],
      state: 1,
    });
    Object.assign(player.attack, { framesUntilHit: 0, direction: 5 });
    Object.assign(game.ball, {
      x,
      y,
      xVelocity: right ? 10 : -10,
      yVelocity,
      isPowerHit: true,
      frame: 100,
    });

    const input = advanceAI(game)[Number(right)];
    assert.ok(input.powerHit && player.isCollisionWithBallHappened);
    return input.xDirection === 0 && game.ball.yVelocity === 0;
  };

  const atReachLimit = [207, 110, 8];
  const lateOpponent = [215, 114, 9];
  const underfoot = [212, 115, 9];
  assert.equal(standingFlat(atReachLimit), true);
  assert.equal(standingFlat(lateOpponent, { receiver: [163, 11] }), true);
  assert.equal(standingFlat(underfoot, { anti_block: false }), true);
  assert.equal(standingFlat(underfoot), false);
  assert.equal(standingFlat([225, 105, 9], { right: false }), true);
  assert.equal(
    standingFlat([212, 122, 9], { hitter: [174, -11], receiver: [163, 11] }),
    true
  );
});

test('keep a rising flat when the counter can be hit back', (t) => {
  t.mock.method(Math, 'random', () => 0.25);
  const game = new LatestPhysics(true, true);
  const { player1, player2, ball } = game;
  Object.assign(player1, {
    x: 154,
    y: 174,
    yVelocity: -11,
    state: 1,
    cooldown: 5,
  });
  Object.assign(player2, { x: 260, y: 163, yVelocity: 11, state: 2 });
  Object.assign(ball, {
    x: 140,
    y: 128,
    xVelocity: -20,
    yVelocity: 5,
    isPowerHit: true,
    frame: 419,
  });
  for (let frame = 0; frame <= 18; frame++) {
    const inputs = advanceAI(game);
    if (frame % 9) continue;
    const player = frame === 9 ? player2 : player1;
    const input = inputs[Number(player.isPlayer2)];
    assert.ok(player.isCollisionWithBallHappened && input.powerHit);
    assert.equal(ball.yVelocity, 0);
  }
});

test('a flat counter to the back corner can force a diving save', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  t.after(() => configure(DEFAULT_CAPS, 0, 4));
  for (const diving of [false, true]) {
    configure({ ...DEFAULT_CAPS, diving }, 0, 4);
    const game = new LatestPhysics(true, true);
    const { player1, player2, ball } = game;
    Object.assign(player1, { x: 172, y: 109, yVelocity: -1, state: 1 });
    Object.assign(player2, { x: 320, cooldown: 4 });
    Object.assign(ball, {
      x: 240,
      y: 40,
      xVelocity: 10,
      yVelocity: 7,
      frame: 100,
      isPowerHit: true,
    });

    for (let i = 0; i < 8; i++) advanceAI(game);
    assert.ok(player2.isCollisionWithBallHappened && ball.isPowerHit);
    assert.deepEqual([ball.xVelocity, ball.yVelocity], [-20, 0]);
    for (let i = 0; i < 16; i++) advanceAI(game);
    assert.equal(player1.isCollisionWithBallHappened, diving);
    if (diving) {
      assert.equal(player1.state, 3);
      assert.ok(!ball.isPowerHit && ball.yVelocity < 0);
    } else {
      assert.equal(game.runEngineForNextFrame([{}, {}]), true);
      assert.equal(ball.punchEffectX, 40);
    }
  }
});

test('the opponent only gets moves remaining in the current frame', async () => {
  const { cantouchOtherPlayer, cantouchSelf } = await load('ai/prediction.js');
  const { player1, player2 } = new LatestPhysics(false, false);
  player1.x = 102;
  player2.x = 330;
  for (const p of [player1, player2]) {
    const step = p.isPlayer2 ? -1 : 1;
    for (const distance of [32, 33, 38, 39]) {
      const point = { x: p.x + step * distance, y: 212 };
      assert.equal(
        cantouchOtherPlayer(p, point, 0),
        distance <= (p.isPlayer2 ? 38 : 32)
      );
      assert.equal(cantouchSelf(p, point, 0), distance <= 38);
      assert.equal(
        cantouchOtherPlayer(p, point, 1),
        distance <= (p.isPlayer2 ? 44 : 38)
      );
    }
    assert.equal(cantouchOtherPlayer(p, { x: p.x, y: 196 }, 0), p.isPlayer2);
    assert.equal(cantouchSelf(p, { x: p.x, y: 76 }, 15), true);
    assert.equal(cantouchSelf(p, { x: p.x, y: 75 }, 15), false);
  }
});

test('touch heights match engine movement through landing and immediate re-jump', async () => {
  const { cantouchSelf, cantouchOtherPlayer, playerYpredictLoopJump } =
    await load('ai/prediction.js');
  const game = new LatestPhysics(false, false);
  for (let i = 0; i < 68; i++) {
    const before = [{ ...game.player1 }, { ...game.player2 }];
    game.runEngineForNextFrame(
      before.map(() => ({ xDirection: 0, yDirection: -1, powerHit: 0 }))
    );
    for (const [index, after] of [game.player1, game.player2].entries()) {
      const p = before[index];
      const opponentY = p.isPlayer2 ? after.y : p.y;
      assert.equal(playerYpredictLoopJump(p, 0), after.y);
      for (const delta of [32, 33]) {
        assert.equal(
          cantouchSelf(p, { x: p.x, y: after.y - delta }, 0),
          delta === 32,
          `self ${index} step ${i}`
        );
        assert.equal(
          cantouchOtherPlayer(p, { x: p.x, y: opponentY - delta }, 0),
          delta === 32,
          `other ${index} step ${i}`
        );
      }
    }
  }
});

test('a dive forces horizontal movement until the player lands and recovers', async () => {
  const { cantouchSelf } = await load('ai/prediction.js');
  const game = new LatestPhysics(false, false);
  const advance = (input) =>
    game.runEngineForNextFrame([
      input,
      { xDirection: 0, yDirection: 0, powerHit: 0 },
    ]);
  advance({ xDirection: 1, yDirection: 0, powerHit: 1 });
  const diving = { ...game.player1 };
  assert.equal(diving.state, 3);
  const point = { x: diving.x - 32, y: diving.y };
  assert.equal(cantouchSelf(diving, point, 0), false);
  for (let frame = 0; frame < 19; frame++) {
    advance({ xDirection: 1, yDirection: -1, powerHit: 0 });
    const { x, y } = game.player1;
    assert.equal(cantouchSelf(diving, { x: x + 32, y: y - 32 }, frame), true);
    assert.equal(cantouchSelf(diving, { x: x + 33, y }, frame), false);
    assert.equal(cantouchSelf(diving, { x, y: y - 33 }, frame), false);
  }
  assert.equal(game.player1.state, 1);
});

test('a planned fancy approach lets the ball pass without an early swing', async (t) => {
  t.mock.method(Math, 'random', () => 0);
  const game = new LatestPhysics(false, true);
  game.player2.x = 386;
  Object.assign(game.ball, {
    frame: 44,
    x: 389,
    y: 205,
    xVelocity: -1,
    yVelocity: -15,
  });
  function play() {
    const keys = [{ xDirection: 0, yDirection: 0, powerHit: 0 }, {}];
    game.runEngineForNextFrame(keys);
    return keys[1];
  }
  for (let frame = 0; frame < 30; frame++) {
    const keys = play();
    assert.equal(keys.powerHit, 0);
    assert.equal(game.player2.isCollisionWithBallHappened, false);
    if (frame === 6) {
      assert.equal(keys.xDirection, -1);
      assert.equal(game.ball.x - game.player2.x, 38);
      assert.equal(game.player2.attack.direction, null);
    }
  }
  assert.equal(play().powerHit, 1);
  assert.equal(game.ball.isPowerHit, true);
});

test('a rear combo completes its forward run while separating from the ball', (t) => {
  const game = new LatestPhysics(true, false);
  // Replay frame 989, just after P1 receives the ball.
  Object.assign(game.player1, { x: 82, isCollisionWithBallHappened: true });
  Object.assign(game.player2, { x: 260, y: 153, yVelocity: 10, state: 1 });
  Object.assign(game.ball, {
    x: 75,
    y: 214,
    xVelocity: -2,
    yVelocity: -15,
    frame: 200,
  });
  t.mock.method(Math, 'random', mulberry32(4));
  for (let frame = 990; frame <= 1017; frame++) {
    const keys = [{}, { xDirection: 0, yDirection: 0, powerHit: 0 }];
    game.runEngineForNextFrame(keys);
    if (frame <= 1000) assert.equal(keys[0].xDirection, 1, `frame ${frame}`);
    if (frame >= 993 && frame < 1017) {
      assert.equal(game.player1.isCollisionWithBallHappened, false);
    }
  }
  assert.equal(game.player1.isCollisionWithBallHappened, true);
  assert.equal(game.ball.isPowerHit, true);
});

test('break continuous contact before swinging at the ball again', async (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  for (const right of [false, true]) {
    const game = new LatestPhysics(!right, right);
    const player = right ? game.player2 : game.player1;
    const forward = right ? -1 : 1;
    Object.assign(player, {
      x: right ? 302 : 130,
      y: 123,
      yVelocity: -5,
      state: 1,
      isCollisionWithBallHappened: true,
    });
    Object.assign(game.ball, {
      x: player.x + 28 * forward,
      y: 92,
      xVelocity: 2 * forward,
      yVelocity: -5,
      frame: 30,
    });
    const play = () => {
      const keys = [0, 1].map(() => ({
        xDirection: 0,
        yDirection: 0,
        powerHit: 0,
      }));
      game.runEngineForNextFrame(keys);
      const input = keys[Number(right)];
      return [
        input.xDirection,
        input.powerHit,
        Math.abs(player.x - game.ball.x),
        player.isCollisionWithBallHappened,
        game.ball.isPowerHit,
      ];
    };
    assert.deepEqual(play(), [-forward, 0, 36, false, false]);
    assert.deepEqual(play(), [forward, 1, 32, true, true]);
  }
});

test('retreat after a soft touch at the net, then re-enter for a smash', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  for (const right of [true, false]) {
    const game = new LatestPhysics(!right, right);
    const player = right ? game.player2 : game.player1;
    const opponent = right ? game.player1 : game.player2;
    const back = right ? 1 : -1;
    // Replay frame 1852, immediately after a standing touch.
    Object.assign(player, {
      x: right ? 272 : 160,
      isCollisionWithBallHappened: true,
    });
    opponent.x = right ? 172 : 260;
    Object.assign(game.ball, {
      x: player.x + back,
      y: 212,
      xVelocity: -back,
      yVelocity: -15,
      frame: 80,
    });
    for (let frame = 1853; frame <= 1876; frame++) {
      const keys = [0, 1].map(() => ({
        xDirection: back,
        yDirection: 0,
        powerHit: 0,
      }));
      assert.equal(
        game.runEngineForNextFrame(keys),
        false,
        'ball hit the ground'
      );
      if (frame === 1854) assert.equal(keys[Number(right)].xDirection, back);
      assert.equal(game.ball.isPowerHit, frame === 1876);
      assert.equal(
        player.isCollisionWithBallHappened,
        frame <= 1873 || frame === 1876
      );
    }
  }
});

test('carry a ball from behind until the next down smash can cross the net', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  const game = new LatestPhysics(true, false);
  const player = game.player1;
  Object.assign(player, {
    x: 95,
    y: 228,
    yVelocity: -15,
    state: 1,
    isCollisionWithBallHappened: true,
  });
  Object.assign(game.ball, {
    x: 122,
    y: 197,
    xVelocity: 2,
    yVelocity: -15,
    frame: 80,
  });
  let released = false;
  for (let frame = 0; frame < 30; frame++) {
    game.runEngineForNextFrame([
      {},
      { xDirection: 0, yDirection: 0, powerHit: 0 },
    ]);
    if (frame === 0) {
      assert.equal(player.isCollisionWithBallHappened, true);
      assert.ok(game.ball.path[1].predict[5].at(-1).x < 216);
    }
    if (!player.isCollisionWithBallHappened && !released) {
      released = true;
      assert.ok(game.ball.path[1].predict[5].at(-1).x >= 216);
    }
    if (game.ball.isPowerHit) break;
  }
  assert.equal(released, true);
  assert.equal(game.ball.isPowerHit, true);
});

test('next-frame attacks use the final step only for moving shots', async (t) => {
  t.mock.method(Math, 'random', () => 0);
  configure(
    {
      ...DEFAULT_CAPS,
      early_ball: true,
      fancy: false,
      anti_block: false,
      diving: false,
    },
    0,
    4
  );
  try {
    for (const distance of [38, 39, 44, 45]) {
      const game = new LatestPhysics(true, false);
      Object.assign(game.player1, { x: 102, state: 1, y: 108, yVelocity: 0 });
      Object.assign(game.ball, {
        x: 102 + distance,
        y: 169,
        xVelocity: 0,
        yVelocity: -17,
        frame: 55,
      });
      const play = () =>
        game.runEngineForNextFrame([
          {},
          { xDirection: 0, yDirection: 0, powerHit: 0 },
        ]);
      play();
      assert.equal(
        !!game.player1.attack.approach,
        distance <= 44,
        'distance ' + distance
      );
      play();
      assert.equal(game.ball.isPowerHit, distance <= 44);
      if (distance > 38 && distance <= 44)
        assert.equal(Math.abs(game.ball.xVelocity), 20);
    }
  } finally {
    configure(DEFAULT_CAPS, 0, 4);
  }
});

test('a stationary first shot only sets up a reachable net rebound', (t) => {
  t.mock.method(Math, 'random', () => 0);
  for (const startX of [34, 35, 36]) {
    const game = new LatestPhysics(true, false);
    game.player1.x = startX;
    game.player2.x = 260;
    Object.assign(game.ball, {
      x: 95,
      y: 106,
      xVelocity: -3,
      yVelocity: -6,
      frame: 50,
    });
    const play = () =>
      game.runEngineForNextFrame([
        {},
        { xDirection: 0, yDirection: 0, powerHit: 0 },
      ]);
    for (let i = 0; i < 11; i++) play();
    assert.equal(game.ball.isPowerHit, true);
    if (startX < 36) {
      assert.ok(game.player1.attack.framesUntilSecondHit < 0);
      assert.notEqual(game.ball.xVelocity, 10);
      continue;
    }
    assert.equal(game.ball.xVelocity, 10);
    for (let i = 0; i < 15; i++) play();
    assert.equal(game.ball.x - game.player1.x, 32);
    assert.equal(game.player1.isCollisionWithBallHappened, true);
    assert.equal(game.ball.xVelocity, 20);
  }
});

test('a step toward the first ball cannot also chase the rebound in reverse', (t) => {
  t.mock.method(Math, 'random', () => 0);
  for (const startX of [260, 267, 268]) {
    const game = new LatestPhysics(false, true);
    game.player2.x = startX;
    Object.assign(game.ball, {
      x: 206,
      y: 162,
      xVelocity: 10,
      yVelocity: 31,
      frame: 55,
    });
    const play = () =>
      game.runEngineForNextFrame([
        { xDirection: 0, yDirection: 0, powerHit: 0 },
        {},
      ]);
    play();
    play();
    if (startX === 267) {
      assert.ok(game.player2.attack.framesUntilSecondHit < 0);
      continue;
    }
    assert.equal(game.player2.x, startX === 260 ? 254 : 256);
    for (let i = 0; i < 13; i++) play();
    assert.equal(game.ball.x - game.player2.x, startX === 260 ? 24 : 32);
    assert.equal(game.player2.isCollisionWithBallHappened, true);
  }
});

function advanceAI(game, leftInput) {
  const inputs = [0, 1].map(() => ({
    xDirection: 0,
    yDirection: 0,
    powerHit: 0,
  }));
  if (leftInput) Object.assign(inputs[0], leftInput);
  game.runEngineForNextFrame(inputs);
  return inputs;
}

test('separate horizontally on the first rebound, then hold for a soft re-jump touch', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  const game = new LatestPhysics(true, false);
  const { player1: player, ball } = game;
  Object.assign(player, {
    x: 166,
    y: 163,
    yVelocity: 11,
    state: 1,
    cooldown: 10,
  });
  Object.assign(ball, {
    x: 171,
    y: 196,
    xVelocity: 1,
    yVelocity: 3,
    frame: 100,
  });
  const hits = [];
  const contact = [true, false, true, true, true, false, true];
  for (let frame = 0; frame < contact.length; frame++) {
    const [input] = advanceAI(game);
    assert.equal(player.isCollisionWithBallHappened, contact[frame]);
    if (frame === 1) {
      assert.ok(Math.abs(player.y - ball.y) <= 32);
      assert.ok(Math.abs(player.x - ball.x) > 32);
    }
    if (input.powerHit) {
      assert.ok(ball.isPowerHit && player.isCollisionWithBallHappened);
      hits.push([frame, input.xDirection, ball.xVelocity, ball.yVelocity]);
    }
  }
  assert.deepEqual(hits, [
    [0, -1, 20, 0],
    [2, 1, 20, 0],
  ]);
  assert.equal(player.y, 228);
  assert.equal(ball.isPowerHit, false);
  assert.equal(player.x, 142);
  assert.equal(ball.xVelocity, -3);
  assert.equal(ball.yVelocity, -15);
});

test('wait one more step to separate from an own-side flat smash', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  for (const right of [false, true]) {
    const game = new LatestPhysics(!right, right);
    const player = right ? game.player2 : game.player1;
    const opponent = right ? game.player1 : game.player2;
    const { ball } = game;
    Object.assign(player, {
      x: right ? 350 : 82,
      y: right ? 108 : 109,
      yVelocity: right ? 1 : 2,
      state: 1,
      cooldown: 16,
    });
    Object.assign(opponent, {
      x: right ? 172 : 260,
      y: right ? 228 : 199,
      yVelocity: right ? 16 : 14,
      state: 1,
    });
    Object.assign(ball, {
      x: right ? 396 : 42,
      y: right ? 122 : 111,
      xVelocity: right ? -20 : 20,
      yVelocity: right ? 15 : 14,
      frame: 100,
      isPowerHit: true,
    });

    advanceAI(game);
    assert.ok(ball.isPowerHit && player.isCollisionWithBallHappened);
    assert.equal(ball.xVelocity, right ? -10 : 10);
    assert.equal(ball.yVelocity, 0);
    const secondHit = right ? 15 : 14;
    for (let i = 1; i < secondHit; i++) advanceAI(game);
    assert.equal(player.isCollisionWithBallHappened, false);
    advanceAI(game);
    assert.ok(player.isCollisionWithBallHappened && ball.isPowerHit);
    assert.equal(ball.xVelocity, right ? -20 : 20);
    assert.equal(Math.abs(ball.x - player.x), right ? 32 : 22);
  }
});

test('use a soft set when a flat smash cannot be touched again', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  for (const right of [false, true]) {
    const game = new LatestPhysics(!right, right);
    const player = right ? game.player2 : game.player1;
    const opponent = right ? game.player1 : game.player2;
    const { ball } = game;
    Object.assign(player, {
      x: right ? 254 : 184,
      y: 228,
      yVelocity: 16,
      state: 1,
      cooldown: 16,
    });
    Object.assign(opponent, {
      x: right ? 154 : 260,
      y: 136,
      yVelocity: -7,
      state: 1,
    });
    Object.assign(ball, {
      x: right ? 234 : 202,
      y: right ? 195 : 194,
      xVelocity: right ? 20 : -20,
      yVelocity: 32,
      frame: 100,
      isPowerHit: true,
    });

    const set = advanceAI(game)[Number(right)];
    assert.equal(set.powerHit, 0);
    assert.ok(player.isCollisionWithBallHappened && !ball.isPowerHit);
    assert.equal(ball.yVelocity, -33);
    for (let frame = 0; frame < 18; frame++) advanceAI(game);
    assert.ok(player.isCollisionWithBallHappened && ball.isPowerHit);
    assert.equal(ball.xVelocity, right ? -20 : 20);
    assert.equal(ball.yVelocity, 30);
  }
});

test('keep a playable flat rebound for the next soft re-jump', (t) => {
  setCustomRng(() => 0.5);
  t.after(() => setCustomRng(null));
  t.mock.method(Math, 'random', mulberry32(43));
  const game = new LatestPhysics(true, false);
  const { player1, player2, ball } = game;
  player1.x = 184;
  player2.x = 260;
  Object.assign(ball, {
    x: 70,
    y: 180,
    xVelocity: -6,
    yVelocity: -15,
    frame: 100,
  });

  for (let i = 0; i < 32; i++) advanceAI(game);
  assert.ok(player1.isCollisionWithBallHappened && ball.isPowerHit);
  assert.deepEqual([ball.xVelocity, ball.yVelocity], [20, 0]);
  advanceAI(game);
  assert.equal(player1.isCollisionWithBallHappened, false);
  const jump = advanceAI(game)[0];
  assert.equal(jump.yDirection, -1);
  assert.equal(jump.powerHit, 0);
  assert.ok(player1.isCollisionWithBallHappened && !ball.isPowerHit);
  assert.deepEqual([ball.xVelocity, ball.yVelocity], [7, -15]);
});

test('opposite moving smash inputs leave different positions on the same trajectory', () => {
  for (const right of [false, true]) {
    for (const yDirection of [-1, 0, 1]) {
      const results = [-1, 1].map((xDirection) => {
        const game = new LatestPhysics(false, false);
        const player = right ? game.player2 : game.player1;
        Object.assign(player, {
          x: right ? 272 : 160,
          y: 136,
          yVelocity: -7,
          state: 1,
        });
        Object.assign(game.ball, {
          x: player.x - 1,
          y: 122,
          xVelocity: 1,
          yVelocity: 7,
          frame: 100,
        });
        const inputs = [
          { xDirection: 0, yDirection: 0, powerHit: 0 },
          { xDirection: 0, yDirection: 0, powerHit: 0 },
        ];
        inputs[Number(right)] = { xDirection, yDirection, powerHit: 1 };
        game.runEngineForNextFrame(inputs);
        assert.ok(game.ball.isPowerHit);
        assert.equal(game.ball.xVelocity, right ? -20 : 20);
        assert.equal(game.ball.yVelocity, yDirection * 30);
        return player.x;
      });
      assert.equal(results[1] - results[0], 12);
    }
  }
});

test('wait one to three frames after landing for a second jump into a net down smash', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  for (const [wait, x, y, yVelocity, ballX, ballY, hit] of [
    [1, 102, 129, 7, 87, 128, 13],
    [2, 132, 153, 10, 109, 140, 11],
    [3, 132, 174, 12, 117, 146, 10],
  ]) {
    const game = new LatestPhysics(true, false);
    const { player1: player, ball } = game;
    game.player2.x = 260;
    Object.assign(player, { x, y, yVelocity, state: 1, cooldown: 6 });
    Object.assign(ball, {
      x: ballX,
      y: ballY,
      xVelocity: -5,
      yVelocity: 8,
      frame: 39,
    });
    const firstJump = 17 - yVelocity;
    for (let frame = 0; frame <= hit; frame++) {
      const [input] = advanceAI(game);
      if (frame >= firstJump && frame < firstJump + wait)
        assert.equal(player.y, 244);
      if (frame === firstJump + wait) {
        assert.equal(input.yDirection, -1);
        assert.equal(player.y, 228);
      }
    }
    assert.ok(player.isCollisionWithBallHappened && ball.isPowerHit);
    assert.ok(Math.abs(ball.x - 216) <= 20 && ball.y <= 176);
    assert.equal(ball.yVelocity, 30);
    advanceAI(game);
    assert.ok(ball.x > 216 && ball.yVelocity > 0);
  }
});

test('delay a second jump only for a near-net ball above the post', async (t) => {
  const { isNetDropPoint } = await load('ai/prediction.js');
  for (const side of [-1, 1]) {
    assert.ok(isNetDropPoint({ x: 216 + side * 20, y: 176 }));
    assert.ok(!isNetDropPoint({ x: 216 + side * 21, y: 176 }));
    assert.ok(!isNetDropPoint({ x: 216 + side * 20, y: 177 }));
  }
  t.mock.method(Math, 'random', () => 0.5);
  for (const [x, y, yVelocity, ballX, ballY, hit] of [
    [72, 111, 3, 49, 91, 15],
    [42, 163, 11, 79, 198, 9],
    [42, 174, 12, 79, 193, 9],
  ]) {
    const game = new LatestPhysics(true, false);
    Object.assign(game.player1, { x, y, yVelocity, state: 1, cooldown: 6 });
    Object.assign(game.ball, {
      x: ballX,
      y: ballY,
      xVelocity: -5,
      yVelocity: 8,
      frame: 39,
    });
    advanceAI(game);
    assert.equal(game.player1.attack.route, null);
    for (let i = 1; i <= hit; i++) {
      const [input] = advanceAI(game);
      assert.ok(!(input.powerHit && input.yDirection === -1));
    }
  }
});

test('set off the outer wall only when there is time to turn back on either side', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  for (const right of [false, true]) {
    for (const frames of [3, 4]) {
      const game = new LatestPhysics(!right, right);
      const player = right ? game.player2 : game.player1;
      const { ball } = game;
      player.x = right ? 396 : 36;
      player.cooldown = 10;
      Object.assign(ball, {
        x: right ? 363 : 69,
        y: frames === 3 ? 173 : 161,
        xVelocity: 0,
        yVelocity: 16 - frames,
        frame: 100,
      });
      const positions = [];
      for (let i = 1; i <= frames; i++) {
        advanceAI(game);
        positions.push(right ? 432 - player.x : player.x);
        assert.equal(player.isCollisionWithBallHappened, i === frames);
      }
      assert.deepEqual(
        positions,
        frames === 3 ? [42, 48, 54] : [32, 38, 44, 50]
      );
      assert.equal(ball.xVelocity, (right ? -1 : 1) * (frames + 2));
      assert.equal(player.attack.direction, null);
      for (let i = 0; i < (frames === 3 ? 28 : 24); i++) advanceAI(game);
      assert.ok(player.isCollisionWithBallHappened && ball.isPowerHit);
      assert.equal(ball.yVelocity, 30);
    }
  }
});

test('on a low set, choose between flat and down at contact, with winners first', (t) => {
  let roll;
  t.mock.method(Math, 'random', () => roll);
  t.after(() => configure(DEFAULT_CAPS, 0, 4));
  configure({ ...DEFAULT_CAPS, anti_block: false }, 0, 4);
  function strike(opponent, pick) {
    roll = 0.5;
    const game = new LatestPhysics(true, false);
    const { player1, player2, ball } = game;
    Object.assign(player1, { x: 55, cooldown: 10 });
    Object.assign(ball, {
      x: 65,
      y: 205,
      xVelocity: 0,
      yVelocity: 13,
      frame: 100,
    });
    for (let i = 0; i < 30; i++) advanceAI(game);
    assert.equal(player1.attack.direction, null);
    Object.assign(player2, opponent);
    roll = pick;
    advanceAI(game);
    assert.deepEqual([ball.x, ball.y, ball.xVelocity], [215, 175, 20]);
    return ball.yVelocity;
  }
  // Same contact each time. The defender can reach both, neither, or just one.
  for (const opponent of [
    { x: 260 },
    { x: 248, y: 108, yVelocity: 0, state: 1 },
  ]) {
    assert.equal(strike(opponent, 16383 / 32768), 0);
    assert.equal(strike(opponent, 0.5), 30);
  }
  for (const pick of [0, 0.99]) {
    assert.equal(strike({ x: 376 }, pick), 30);
    assert.equal(
      strike({ x: 248, state: 3, divingDirection: -1, yVelocity: -5 }, pick),
      0
    );
  }
});

test('a last-chance dive prevents a guaranteed winner up to the hitbox edge', async () => {
  const { canReturnSmash } = await load('ai/prediction.js');
  const { predictSmash } = await load('ai/trajectory.js');
  for (const right of [true, false]) {
    const shot = predictSmash(
      { x: right ? 215 : 217, y: 175, yVelocity: 15 },
      5
    );
    for (const state of [0, 1, 2]) {
      for (const extra of [0, 1]) {
        const game = new LatestPhysics(false, false);
        const defender = right ? game.player2 : game.player1;
        defender.state = state;
        defender.yVelocity = state === 0 ? 0 : 16;
        defender.x = right ? 309 + extra : 131 - extra;
        assert.equal(canReturnSmash(defender, shot), extra === 0);
        // P2 can start diving on P1's hit frame. P1 has already moved on P2's.
        const input = () => {
          const keys = [0, 1].map(() => ({
            xDirection: 0,
            yDirection: 0,
            powerHit: 0,
          }));
          keys[Number(right)] = {
            xDirection: right ? -1 : 1,
            yDirection: 0,
            powerHit: 1,
          };
          game.runEngineForNextFrame(keys);
        };
        if (right) input();
        Object.assign(game.ball, {
          x: right ? 215 : 217,
          y: 175,
          xVelocity: right ? 20 : -20,
          yVelocity: 30,
          frame: 100,
        });
        input();
        input();
        assert.equal(defender.isCollisionWithBallHappened, extra === 0);
      }
    }
  }
});

test('jump on the landing frame when even a running dive falls short', (t) => {
  t.mock.method(Math, 'random', () => 0.25);
  const game = new LatestPhysics(false, true);
  const { player1, player2, ball } = game;
  Object.assign(player1, {
    x: 172,
    y: 123,
    yVelocity: -5,
    state: 2,
    frameNumber: 2,
  });
  Object.assign(player2, {
    x: 296,
    y: 244,
    yVelocity: 16,
    state: 1,
    cooldown: 6,
  });
  Object.assign(ball, {
    x: 282,
    y: 166,
    xVelocity: 20,
    yVelocity: 6,
    isPowerHit: true,
    frame: 100,
  });
  assert.equal(advanceAI(game)[1].yDirection, -1);
  advanceAI(game);
  advanceAI(game);
  assert.equal(player2.isCollisionWithBallHappened, true);
});

for (const level of [10, 999]) {
  test(`level ${level} waits until the last possible dive even before the ball passes`, (t) => {
    configure({ ...DEFAULT_CAPS, unbeaten: level === 999 }, 0, 4);
    t.after(() => configure(DEFAULT_CAPS, 0, 4));
    t.mock.method(Math, 'random', () => 0.1);
    const game = new LatestPhysics(false, true);
    const { player1, player2, ball } = game;
    Object.assign(player1, { x: 178, y: 109, yVelocity: -1, state: 1 });
    Object.assign(player2, { x: 266, cooldown: 2 });
    Object.assign(ball, {
      x: 230,
      y: 118,
      xVelocity: 20,
      yVelocity: 5,
      isPowerHit: true,
      frame: 100,
    });

    assert.equal(advanceAI(game)[1].powerHit, 0);
    assert.equal(player2.x, 272);
    const [, dive] = advanceAI(game);
    assert.equal(ball.x, 270);
    assert.equal(dive.powerHit, 1);
    assert.equal(player2.state, 3);

    for (let i = 0; i < 10; i++) advanceAI(game);
    assert.equal(ball.x - player2.x, 32);
    assert.equal(player2.isCollisionWithBallHappened, true);
  });
}
test('dive again in time to reach a rebound from the back wall', (t) => {
  t.mock.method(Math, 'random', () => 0.25);
  const game = new LatestPhysics(false, true);
  const { player1, player2, ball } = game;
  Object.assign(player1, { x: 172, y: 108, yVelocity: 0, state: 1 });
  Object.assign(player2, {
    x: 330,
    y: 235,
    yVelocity: -3,
    state: 3,
    divingDirection: 1,
    isCollisionWithBallHappened: true,
    cooldown: 11,
  });
  Object.assign(ball, {
    x: 355,
    y: 210,
    xVelocity: 8,
    yVelocity: -15,
    frame: 100,
  });
  for (let i = 0; i < 19; i++) advanceAI(game);
  assert.equal(advanceAI(game)[1].powerHit, 1);
  assert.equal(player2.state, 3);
  for (let i = 0; i < 12; i++) advanceAI(game);
  assert.equal(player2.isCollisionWithBallHappened, true);
  assert.equal(ball.x, 243);
});

test('P2 retreats in the air to bring a deep flat into diving range', (t) => {
  t.mock.method(Math, 'random', () => 0.25);
  const game = new LatestPhysics(false, true);
  const { player1, player2, ball } = game;
  Object.assign(player1, { x: 136, y: 144, yVelocity: -8, state: 1 });
  Object.assign(player2, {
    x: 260,
    y: 118,
    yVelocity: 5,
    state: 2,
    frameNumber: 4,
    delayBeforeNextFrame: 0,
  });
  Object.assign(ball, {
    x: 138,
    y: 110,
    xVelocity: -20,
    yVelocity: 8,
    isPowerHit: true,
    frame: 100,
  });
  advanceAI(game, { xDirection: 1, yDirection: 0, powerHit: 1 });
  assert.equal(player2.x, 266);
  for (let i = 0; i < 16; i++) advanceAI(game);
  assert.equal(player2.isCollisionWithBallHappened, true);
  assert.equal(player2.state, 3);
});

test('P2 holds the net when retreating would concede a short spike', (t) => {
  t.mock.method(Math, 'random', () => 0.25);
  const game = new LatestPhysics(false, true);
  const { player1, player2, ball } = game;
  Object.assign(player1, { x: 184, y: 136, yVelocity: 8, state: 1 });
  Object.assign(player2, { x: 260, y: 199, yVelocity: -13, state: 1 });
  Object.assign(ball, {
    x: 190,
    y: 103,
    xVelocity: 7,
    yVelocity: 9,
    frame: 100,
  });
  advanceAI(game, { xDirection: 0, yDirection: 1, powerHit: 1 });
  assert.equal(player2.x, 260);
  advanceAI(game);
  advanceAI(game);
  assert.equal(player2.isCollisionWithBallHappened, true);
});

test('finish an early net contact while falling, without losing the choice to wait', (t) => {
  let roll = 0.25;
  t.mock.method(Math, 'random', () => roll);
  function play({
    x = 144,
    speed = 1,
    accepted = true,
    touching = false,
    winner = false,
  } = {}) {
    const game = new LatestPhysics(true, false);
    const { player1, player2, ball } = game;
    player2.x = winner ? 400 : 248;
    Object.assign(player1, {
      x: 184,
      y: 108,
      yVelocity: speed,
      state: 1,
      cooldown: 34,
      isCollisionWithBallHappened: touching,
    });
    Object.assign(player1.attack, {
      targetX: 187,
      framesUntilHit: 8,
      approach: { waitForContact: true, holdingBall: touching },
    });
    Object.assign(ball, {
      x: winner ? 199 : x,
      y: winner ? 78 : 119,
      xVelocity: 8,
      yVelocity: 4,
      frame: 100,
    });
    roll = accepted ? 0.25 : 0.99;
    const [input] = advanceAI(game);
    return input.powerHit;
  }
  assert.equal(play(), 1);
  assert.equal(play({ x: 143 }), 0);
  assert.equal(play({ speed: -1 }), 0);
  assert.equal(play({ touching: true }), 0);
  assert.equal(play({ accepted: false }), 0);
  assert.equal(play({ accepted: false, winner: true }), 1);
});

test('P2 keeps a winning or covered down-forward and flattens an exposed one', (t) => {
  t.mock.method(Math, 'random', () => 0.25);
  const hit = (opponentX, speed, x = 254) => {
    const game = new LatestPhysics(false, true);
    const { player1, player2, ball } = game;
    player1.x = opponentX;
    Object.assign(player2, {
      x,
      y: 108,
      yVelocity: speed,
      state: 1,
      cooldown: 18,
    });
    Object.assign(player2.attack, {
      framesUntilHit: 0,
      targetX: 248,
      direction: 5,
    });
    Object.assign(ball, {
      x: 270,
      y: 68,
      xVelocity: 2,
      yVelocity: 10,
      frame: 100,
    });
    const [, input] = advanceAI(game);
    assert.equal(input.xDirection, -1);
    assert.equal(ball.xVelocity, -20);
    assert.equal(ball.isPowerHit, true);
    return ball.yVelocity;
  };

  assert.equal(hit(60, 0), 30);
  assert.equal(hit(172, 1), 30);
  assert.equal(hit(172, 0), 0);
  assert.equal(hit(172, 1, 266), 30);
  assert.equal(hit(172, 1, 267), 0);
});

function earlyP2Down({ x, y, playerY, speed, direction, opponentX = 178 }) {
  const game = new LatestPhysics(false, true);
  const { player1, player2, ball } = game;
  player1.x = opponentX;
  Object.assign(player2, {
    x: 254,
    y: playerY,
    yVelocity: speed,
    state: 1,
    cooldown: 18,
  });
  Object.assign(player2.attack, {
    framesUntilHit: 0,
    targetX: 248,
    direction,
  });
  Object.assign(ball, {
    x: x + 10,
    y: y + 9,
    xVelocity: -10,
    yVelocity: -9,
    frame: 100,
  });
  return game;
}

test('P2 can avoid a low counter outside a planned route or keep the early down smash', (t) => {
  let roll = 0.79;
  t.mock.method(Math, 'random', () => roll);
  const setup = { x: 216, y: 170, playerY: 213, speed: -14, direction: 5 };
  const safe = earlyP2Down(setup);
  const [, input] = advanceAI(safe);
  assert.deepEqual([input.xDirection, input.powerHit], [-1, 0]);
  assert.equal(safe.ball.yVelocity, -15);

  roll = 0.81;
  const down = earlyP2Down(setup);
  advanceAI(down);
  assert.deepEqual([down.ball.xVelocity, down.ball.yVelocity], [-20, 30]);
  advanceAI(down, { xDirection: 1, yDirection: -1, powerHit: 1 });
  assert.deepEqual(
    [down.ball.x, down.ball.y, down.ball.yVelocity],
    [196, 200, -62]
  );
});

test('P2 keeps the early down smash when anti-block is off', (t) => {
  t.mock.method(Math, 'random', () => 0.25);
  t.after(() => configure(DEFAULT_CAPS, 0, 4));
  configure({ ...DEFAULT_CAPS, anti_block: false }, 0, 4);
  const game = earlyP2Down({
    x: 216,
    y: 170,
    playerY: 213,
    speed: -14,
    direction: 5,
  });
  advanceAI(game);
  assert.deepEqual([game.ball.xVelocity, game.ball.yVelocity], [-20, 30]);
});

test('P2 checks the low counter at the end of a movement route', (t) => {
  let roll;
  t.mock.method(Math, 'random', () => roll);
  for (const [chance, powerHit, yVelocity] of [
    [0.79, 0, -15],
    [0.81, 1, 30],
  ]) {
    roll = chance;
    const game = earlyP2Down({
      x: 216,
      y: 170,
      playerY: 213,
      speed: -14,
      direction: 3,
    });
    const contact = { x: 216, y: 170, xVelocity: -10, yVelocity: -8 };
    Object.assign(game.player2.attack, {
      framesUntilHit: -1,
      framesUntilSecondHit: 0,
      route: { frame: 2, jumpIn: 1, trajectory: [null, contact] },
    });
    const [, input] = advanceAI(game);
    assert.deepEqual([input.xDirection, input.powerHit], [-1, powerHit]);
    assert.equal(game.ball.isPowerHit, Boolean(powerHit));
    assert.equal(game.ball.yVelocity, yVelocity);
  }
});

test('P2 redirects risky early down smashes but keeps winners and later hits', (t) => {
  t.mock.method(Math, 'random', () => 0.25);
  const standing = { x: 228, y: 133, playerY: 174, speed: -10, direction: 4 };
  for (const [setup, xDirection, yVelocity] of [
    [standing, 0, -30],
    [{ ...standing, opponentX: 100 }, 0, 30],
    [{ ...standing, speed: -9 }, 0, 30],
    [{ ...standing, x: 244, y: 132, speed: -11, direction: 5 }, -1, 30],
  ]) {
    const game = earlyP2Down(setup);
    const [, input] = advanceAI(game);
    assert.equal(input.xDirection, xDirection);
    assert.equal(game.ball.yVelocity, yVelocity);
    assert.equal(game.ball.isPowerHit, true);
  }
});

test('P2 can still reach the centre line on a standing spike after an airborne read', (t) => {
  t.mock.method(Math, 'random', () => 0.25);
  const game = new LatestPhysics(false, true);
  const { player1, player2, ball } = game;
  Object.assign(player1, { x: 184, y: 118, yVelocity: -4, state: 1 });
  Object.assign(player2, { x: 260, y: 109, yVelocity: -1, state: 1 });
  Object.assign(ball, {
    x: 76,
    y: 23,
    xVelocity: 20,
    yVelocity: 7,
    frame: 100,
    isPowerHit: true,
  });
  for (let i = 0; i < 5; i++) advanceAI(game);
  advanceAI(game, { xDirection: 0, yDirection: 1, powerHit: 1 });
  assert.deepEqual([ball.xVelocity, ball.yVelocity], [10, 30]);
  advanceAI(game);
  advanceAI(game);
  assert.equal(ball.x, 216);
  assert.equal(player2.isCollisionWithBallHappened, true);
});

test('P2 can finish a backcourt up smash flat without changing the approach step', (t) => {
  t.mock.method(Math, 'random', () => 0.93);
  t.after(() => configure(DEFAULT_CAPS, 0, 4));
  for (const anti_block of [false, true]) {
    configure({ ...DEFAULT_CAPS, anti_block }, 0, 4);
    const game = new LatestPhysics(false, true);
    const { player1, player2, ball } = game;
    player1.x = 172;
    Object.assign(player2, {
      x: 296,
      y: 109,
      yVelocity: -1,
      state: 1,
      cooldown: 35,
    });
    Object.assign(player2.attack, {
      framesUntilSecondHit: 0,
      secondTargetX: 290,
      direction: 0,
    });
    Object.assign(ball, {
      x: 269,
      y: 69,
      xVelocity: -10,
      yVelocity: 10,
      isPowerHit: true,
      punchEffectX: 409,
      frame: 100,
    });
    const [, input] = advanceAI(game);
    assert.equal(input.xDirection, -1);
    assert.equal(ball.xVelocity, -20);
    assert.equal(ball.yVelocity, anti_block ? 0 : 30);
  }
});

function deepSetReception() {
  const game = new LatestPhysics(true, false);
  Object.assign(game.player1, { x: 36, cooldown: 10 });
  Object.assign(game.ball, {
    x: 66,
    y: 157,
    xVelocity: 0,
    yVelocity: 13,
    frame: 100,
  });
  for (let i = 0; i < 4; i++) advanceAI(game);
  assert.ok(game.player1.isCollisionWithBallHappened && !game.ball.isPowerHit);
  return game;
}

test('a voluntary ground set can give way to a safe normal reception', (t) => {
  let roll;
  t.mock.method(Math, 'random', () => roll);
  for (const [chance, set] of [
    [0.79, true],
    [0.81, false],
  ]) {
    roll = chance;
    const { player1, ball } = deepSetReception();
    assert.equal(Boolean(player1.attack.route), set);
    assert.equal(ball.xVelocity, set ? 4 : 2);
  }
});

test('keep the set if the normal rebound would have a random direction', (t) => {
  t.mock.method(Math, 'random', () => 0.99);
  const game = new LatestPhysics(true, false);
  const { player1, player2, ball } = game;
  Object.assign(player1, { x: 178, cooldown: 2 });
  Object.assign(player2, {
    x: 254,
    y: 144,
    yVelocity: -8,
    state: 2,
    delayBeforeNextFrame: 2,
  });
  Object.assign(ball, {
    x: 197,
    y: 198,
    xVelocity: -20,
    yVelocity: 32,
    frame: 541,
    isPowerHit: true,
  });
  const [input] = advanceAI(game);
  assert.equal(input.xDirection, -1);
  assert.ok(player1.isCollisionWithBallHappened && player1.attack.route);
  assert.deepEqual([ball.xVelocity, ball.yVelocity], [1, -33]);
});

test('a set can wait beyond one jump and reassess a defender moving up', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  for (const defend of [false, true]) {
    const game = deepSetReception();
    const { player1, player2, ball } = game;
    assert.equal(player1.attack.direction, null);
    for (let i = 1; i <= 37; i++) {
      if (defend) player2.x = Math.max(248, player2.x - 6);
      const [input] = advanceAI(game);
      if (i < 37) assert.equal(input.powerHit, 0);
    }
    assert.ok(player1.isCollisionWithBallHappened);
    assert.equal(ball.isPowerHit, !defend);
    assert.equal(ball.yVelocity, defend ? -15 : 30);
  }
});

test('an airborne normal touch can set up a smash but a deflection cancels the route', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  for (const deflect of [false, true]) {
    const game = new LatestPhysics(true, false);
    const { player1: player, ball } = game;
    Object.assign(player, {
      x: 42,
      y: 186,
      yVelocity: -12,
      state: 1,
      cooldown: 6,
    });
    Object.assign(ball, {
      x: 59,
      y: 151,
      xVelocity: -5,
      yVelocity: 8,
      frame: 39,
    });
    advanceAI(game);
    assert.ok(player.isCollisionWithBallHappened && !ball.isPowerHit);
    assert.equal(player.attack.route.frame, 4);
    if (deflect) {
      ball.xVelocity = -12;
      advanceAI(game);
      assert.equal(player.attack.route, null);
    } else {
      for (let i = 0; i < 4; i++) advanceAI(game);
      assert.ok(player.isCollisionWithBallHappened && ball.isPowerHit);
      assert.equal(ball.xVelocity, 20);
      assert.equal(ball.yVelocity, -30);
    }
  }
});

test('a deep ground reception waits for a down smash or leaves a covered set alone', (t) => {
  // Replay 0209, immediately before P2 receives the ball at frame 1377.
  t.mock.method(Math, 'random', () => 0.5);
  t.after(() => configure(DEFAULT_CAPS, 0, 4));
  for (const anti_block of [true, false]) {
    configure({ ...DEFAULT_CAPS, anti_block }, 0, 4);
    const game = new LatestPhysics(false, true);
    const { player1, player2, ball } = game;
    player1.x = 172;
    Object.assign(player2, { x: 398, cooldown: 12 });
    Object.assign(ball, {
      x: 377,
      y: 205,
      xVelocity: 3,
      yVelocity: 15,
      frame: 657,
    });
    advanceAI(game);
    assert.ok(player2.isCollisionWithBallHappened && !ball.isPowerHit);
    if (anti_block) {
      assert.ok(player2.attack.framesUntilSecondHit < 0);
      for (let i = 0; i < 9; i++) {
        const [, input] = advanceAI(game);
        assert.equal(input.powerHit, 0);
      }
      continue;
    }
    assert.equal(player2.attack.direction, null);
    let jump, hit;
    for (let frame = 1; frame <= 32; frame++) {
      const [, input] = advanceAI(game);
      if (input.yDirection === -1) jump = frame;
      if (player2.isCollisionWithBallHappened) {
        hit = frame;
        break;
      }
    }
    assert.ok(jump > 4 && hit > jump);
    assert.ok(ball.isPowerHit && ball.yVelocity > 0 && ball.xVelocity < 0);
  }
});

test('a set finish avoids a counter underfoot only with anti-block enabled', (t) => {
  t.mock.method(Math, 'random', () => 0.25);
  t.after(() => configure(DEFAULT_CAPS, 0, 4));
  for (const anti_block of [false, true]) {
    configure({ ...DEFAULT_CAPS, anti_block }, 0, 4);
    const game = new LatestPhysics(true, false);
    const { player1, player2, ball } = game;
    Object.assign(player1, { x: 124, y: 153, yVelocity: -9, state: 1 });
    Object.assign(player2, { x: 248, y: 228, yVelocity: 16, state: 1 });
    player1.attack.framesUntilSecondHit = 0;
    player1.attack.route = {
      groundSetup: true,
      frame: 1,
      trajectory: [{ x: 161, y: 113, xVelocity: 5, yVelocity: -5 }],
    };
    Object.assign(ball, {
      x: 156,
      y: 119,
      xVelocity: 5,
      yVelocity: -6,
      frame: 1118,
    });
    advanceAI(game);
    assert.ok(player1.isCollisionWithBallHappened);
    assert.equal(ball.isPowerHit, !anti_block);
    assert.equal(ball.yVelocity, anti_block ? -15 : 0);
  }
});

test('a blockable flat follow-up changes direction only with anti-block enabled', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  t.after(() => configure(DEFAULT_CAPS, 0, 4));
  for (const anti_block of [false, true]) {
    configure({ ...DEFAULT_CAPS, anti_block }, 0, 4);
    const game = new LatestPhysics(false, true);
    const { player1, player2, ball } = game;
    player1.x = 172;
    Object.assign(player2, {
      x: 362,
      y: 153,
      yVelocity: -9,
      state: 1,
      cooldown: 12,
    });
    Object.assign(player2.attack, { framesUntilSecondHit: 0, direction: null });
    Object.assign(ball, {
      x: 332,
      y: 120,
      xVelocity: -6,
      yVelocity: -8,
      frame: 666,
    });
    advanceAI(game);
    assert.equal(ball.xVelocity, -20);
    assert.equal(ball.yVelocity, anti_block ? -30 : 0);
  }
});

test('an immediate second jump sets the ball before a later smash on either side', (t) => {
  // Replay 0221, just before the flat hit at frame 247.
  t.mock.method(Math, 'random', () => 0.5);
  t.after(() => configure(DEFAULT_CAPS, 0, 4));
  for (const anti_block of [false, true]) {
    configure({ ...DEFAULT_CAPS, anti_block }, 0, 4);
    for (const right of [false, true]) {
      const game = new LatestPhysics(!right, right);
      const player = right ? game.player2 : game.player1;
      const opponent = right ? game.player1 : game.player2;
      const forward = right ? -1 : 1;
      const { ball } = game;
      Object.assign(player, {
        x: right ? 296 : 136,
        y: 213,
        yVelocity: 15,
        state: 1,
        cooldown: 12,
      });
      opponent.x = right ? 172 : 260;
      Object.assign(ball, {
        x: right ? 324 : 108,
        y: 177,
        xVelocity: 6 * forward,
        yVelocity: 19,
        frame: 119,
      });

      advanceAI(game);
      assert.ok(ball.isPowerHit && ball.yVelocity === 0);
      advanceAI(game);
      assert.equal(player.x, right ? 284 : 148);
      const jump = advanceAI(game)[Number(right)];
      assert.equal(jump.yDirection, -1);
      assert.equal(jump.powerHit, 0);
      assert.ok(player.isCollisionWithBallHappened && !ball.isPowerHit);
      assert.equal(ball.xVelocity, 2 * forward);
      assert.equal(ball.yVelocity, -15);
      assert.equal(player.attack.direction, null);
      assert.equal(player.attack.route, null);
      assert.equal(player.attack.secondJump, false);

      for (let i = 0; i < 7; i++) advanceAI(game);
      assert.ok(player.isCollisionWithBallHappened && ball.isPowerHit);
      assert.equal(ball.xVelocity, 20 * forward);
      assert.equal(ball.yVelocity, 30);
    }
  }
});

test('equal-length follow-ups prefer a shot out of reach even with a losing tie roll', (t) => {
  t.mock.method(Math, 'random', () => 0);
  const game = new LatestPhysics(false, true);
  const { player1, player2, ball } = game;
  player1.x = 142;
  Object.assign(player2, {
    x: 254,
    y: 129,
    yVelocity: 7,
    state: 1,
    cooldown: 1,
  });
  Object.assign(ball, {
    x: 234,
    y: 180,
    xVelocity: -10,
    yVelocity: 13,
    frame: 60,
  });
  Object.assign(player2.attack, { framesUntilSecondHit: 0, direction: 2 });
  advanceAI(game);
  assert.equal(ball.xVelocity, -10);
  assert.equal(player2.attack.direction, 4);
});

test('empty serve pool plays the normal serve on either side', async () => {
  const ui = await load('ui.js');
  for (const right of [false, true]) {
    const skills = right
      ? ui.SkillTypeForPlayer2Available
      : ui.SkillTypeForPlayer1Available;
    const playServe = (serve) => {
      configure({ ...DEFAULT_CAPS, serve }, 0, 4);
      const game = new LatestPhysics(!right, right);
      game.ball.initializeForNewRound(right);
      return Array.from({ length: 14 }, () => {
        const keys = [
          { xDirection: 0, yDirection: 0, powerHit: 0 },
          { xDirection: 0, yDirection: 0, powerHit: 0 },
        ];
        game.runEngineForNextFrame(keys);
        return keys[Number(right)];
      });
    };
    try {
      const normal = playServe(false);
      skills.fill(false);
      assert.deepEqual(playServe(true), normal);
    } finally {
      skills.fill(true);
      configure(DEFAULT_CAPS, 0, 4);
    }
  }
});

test('new rounds clear pending movement, juke and reaction delay', () => {
  const game = new LatestPhysics(true, true);
  for (const player of [game.player1, game.player2]) {
    player.cooldown = 10;
    player.attack.juke = true;
    player.attack.route = { frame: 5 };
    player.attack.frontFrames = 5;
    player.initializeForNewRound();
    assert.equal(player.cooldown, 0);
    assert.equal(player.attack.juke, false);
    assert.equal(player.attack.route, null);
    assert.equal(player.attack.frontFrames, 0);
  }
});

test('replay shows pre-contact paths even when read after the hit', async (t) => {
  t.mock.method(console, 'log', () => {});
  const { PikaPhysics: Released } = await AI_ENGINES.find(
    (e) => e.id === '8.0'
  ).load();
  function hit(Engine) {
    const game = new Engine(false, false);
    Object.assign(game.ball, { x: 48, y: 205, xVelocity: 0, yVelocity: 10 });
    game.runEngineForNextFrame(
      [0, 1].map(() => ({ xDirection: 0, yDirection: 0, powerHit: 0 }))
    );
    assert.equal(game.ball.yVelocity, -15);
    assert.equal(game.ball.path[1].y, 226);
    return game.ball.path;
  }
  assert.deepEqual(hit(LatestPhysics), hit(Released));
});

test('a flat second jump outranks a shorter combo and keeps the 7-in-10 gate', async () => {
  const { scoreAirCombo } = await load('ai/fancy.js');
  const contact = {
    x: 190,
    predict: Array.from({ length: 6 }, () => [{ x: 300, y: 210 }]),
  };
  const high = { x: 190, y: 0 };
  contact.predict[2] = [high, { x: 200, y: 176 }, high];
  contact.predict[3] = [...Array(32).fill(high), { x: 200, y: 228 }, high];
  function evaluate(roll) {
    const { player1, player2 } = new LatestPhysics(true, true);
    player1.x = 180;
    const score = scoreAirCombo(
      player1,
      contact,
      player2,
      0,
      100,
      23,
      () => roll
    );
    return [score, player1.attack.direction, player1.attack.secondJump];
  }
  assert.deepEqual(evaluate(6), [32 - 10000, 3, true]);
  assert.deepEqual(evaluate(7), [100, null, false]);
});

test('lazy forecasts match v8 through wall, net, ceiling and long flights', async (t) => {
  t.mock.method(console, 'log', () => {});
  const { PikaPhysics: Released } = await AI_ENGINES.find(
    (e) => e.id === '8.0'
  ).load();
  for (const [x, y, xVelocity, yVelocity] of [
    [28, 100, -10, -9],
    [210, 170, 3, 9],
    [218, 200, 5, -1],
    [80, 10, 7, -15],
    [80, 232, 8, -20],
    [420, 114, 20, 4],
  ]) {
    const run = (Engine) => {
      const p = new Engine(false, false);
      Object.assign(p.ball, { x, y, xVelocity, yVelocity });
      p.runEngineForNextFrame(
        [0, 1].map(() => ({ xDirection: 0, yDirection: 0, powerHit: 0 }))
      );
      return p.ball.path;
    };
    const actual = run(LatestPhysics);
    assert.deepEqual(actual, run(Released));
    if (actual.length > 34)
      assert.equal(actual[34].predict, actual[33].predict);
  }
});

test('P1 keeps a deep flat within diving range without conceding the moving spike', (t) => {
  t.mock.method(Math, 'random', () => 0.25);
  for (const down of [false, true]) {
    const game = new LatestPhysics(true, false);
    const { player1, player2, ball } = game;
    Object.assign(player1, { x: 184, y: 186, yVelocity: 13, state: 1 });
    Object.assign(player2, { x: 254, y: 153, yVelocity: -9, state: 1 });
    Object.assign(ball, {
      x: 221,
      y: 158,
      xVelocity: -1,
      yVelocity: 17,
      frame: 3302,
    });
    game.runEngineForNextFrame([
      {},
      { xDirection: -1, yDirection: Number(down), powerHit: 1 },
    ]);
    assert.equal(player1.x, 178);
    assert.deepEqual([ball.xVelocity, ball.yVelocity], [-20, down ? 36 : 0]);
    for (let f = 1; f <= (down ? 1 : 12); f++) {
      assert.equal(
        game.runEngineForNextFrame([
          {},
          { xDirection: 0, yDirection: 0, powerHit: 0 },
        ]),
        false
      );
    }
    assert.equal(player1.isCollisionWithBallHappened, true);
    if (!down) assert.equal(player1.state, 3);
  }
});

// Seed 912020, point 15. The incoming flat is still above standing reach.
function jumpSetReception() {
  const game = new LatestPhysics(false, true);
  Object.assign(game.player1, { x: 172, y: 114, yVelocity: -3, state: 2 });
  Object.assign(game.player2, { x: 308, cooldown: 8 });
  Object.assign(game.ball, {
    x: 278,
    y: 189,
    xVelocity: 20,
    yVelocity: 8,
    isPowerHit: true,
    frame: 2700,
  });
  return game;
}

test('jump set receives on takeoff, separates and finishes down while rising', (t) => {
  t.mock.method(Math, 'random', () => 0.1);
  const game = jumpSetReception();
  const { player2, ball } = game;
  const input = advanceAI(game)[1];
  assert.equal(input.yDirection, -1);
  assert.equal(input.powerHit, 0);
  assert.equal(player2.isCollisionWithBallHappened, true);
  assert.equal(player2.attack.direction, null);
  const frames = player2.attack.route.frame;
  let separated = false;
  for (let i = 1; i < frames; i++) {
    advanceAI(game);
    if (!player2.isCollisionWithBallHappened) separated = true;
    else assert.equal(separated, false);
  }
  assert.ok(separated);
  const finish = advanceAI(game)[1];
  assert.ok(player2.yVelocity < 0);
  assert.equal(finish.yDirection, 1);
  assert.equal(ball.isPowerHit, true);
  assert.ok(ball.yVelocity > 0);
});

test('jump set stays grounded when the net defender covers the down smash', (t) => {
  t.mock.method(Math, 'random', () => 0.1);
  const game = jumpSetReception();
  Object.assign(game.player1, { x: 184, y: 244, yVelocity: 0, state: 0 });
  const input = advanceAI(game)[1];
  assert.equal(input.yDirection, 0);
  assert.equal(game.player2.isCollisionWithBallHappened, false);
});

test('jump set rechecks a new blocker instead of forcing an early flat', (t) => {
  t.mock.method(Math, 'random', () => 0.1);
  const game = jumpSetReception();
  advanceAI(game);
  const frames = game.player2.attack.route.frame;
  for (let i = 1; i < frames; i++) advanceAI(game);
  Object.assign(game.player1, { x: 184, y: 244, state: 0, yVelocity: 0 });
  const input = advanceAI(game)[1];
  assert.equal(game.player2.isCollisionWithBallHappened, true);
  assert.equal(input.powerHit, 0);
  assert.equal(game.ball.isPowerHit, false);
});

test('a jump set accounts for a backcourt defender reaching the net during the set', (t) => {
  t.mock.method(Math, 'random', () => 0.1);
  const game = new LatestPhysics(true, false);
  Object.assign(game.player1, { x: 112, cooldown: 10 });
  Object.assign(game.player2, { x: 362, y: 109, yVelocity: -1, state: 1 });
  Object.assign(game.ball, {
    x: 143,
    y: 189,
    xVelocity: -20,
    yVelocity: 10,
    frame: 1714,
    isPowerHit: true,
  });
  // The 29-frame route gives P2 time to block. A faster rebound
  // can still reach the down smash before P2 arrives.
  advanceAI(game);
  assert.equal(game.player1.attack.route.frame, 9);
  for (let i = 1; i <= 9; i++) advanceAI(game);
  assert.ok(game.ball.isPowerHit && game.ball.yVelocity > 0);
});

// 912015, point 7. P2 is descending and cannot turn this flat into a down smash.
function earlyFlatReception() {
  const game = new LatestPhysics(true, false);
  Object.assign(game.player1, { x: 154, cooldown: 24 });
  Object.assign(game.player2, { x: 260, y: 163, yVelocity: 11, state: 1 });
  Object.assign(game.ball, {
    x: 193,
    y: 194,
    xVelocity: 20,
    yVelocity: 19,
    isPowerHit: true,
    frame: 1757,
  });
  return game;
}

test('an early flat can follow a jump set when the counter is reachable', (t) => {
  t.mock.method(Math, 'random', () => 0.1);
  const game = earlyFlatReception();
  const [first] = advanceAI(game);
  assert.equal(first.yDirection, -1);
  assert.equal(first.powerHit, 0);
  assert.equal(game.player1.attack.direction, null);
  advanceAI(game);
  advanceAI(game);
  assert.equal(game.player1.isCollisionWithBallHappened, false);
  advanceAI(game);
  assert.ok(game.ball.isPowerHit);
  assert.deepEqual([game.ball.xVelocity, game.ball.yVelocity], [20, 0]);
});

test('early flat checks both return speeds and a second smash off the net', async () => {
  const { canPlayEarlyFlat } = await load('ai/setup.js');
  const { predictSmash } = await load('ai/trajectory.js');
  function safe(y, velocity, ballY, opponentX) {
    const player = {
      isPlayer2: false,
      x: 89,
      y,
      yVelocity: velocity,
      state: 1,
    };
    const opponent = {
      isPlayer2: true,
      x: opponentX,
      y: 244,
      yVelocity: 0,
      state: 0,
    };
    const point = { x: 105, y: ballY, yVelocity: velocity + 1 };
    return canPlayEarlyFlat(player, opponent, point, predictSmash(point, 3), 3);
  }
  assert.equal(safe(199, -13, 155, 356), true);
  assert.equal(safe(199, -13, 155, 302), false);
  // A direct down smash fails here, but the net rebound gives P2 another hit.
  assert.equal(safe(144, -8, 105, 248), false);
});

// 912026, point 18. P1 can chase the ball before it falls to ground level.
function directChaseReception() {
  const game = new LatestPhysics(true, false);
  Object.assign(game.player1, { x: 172, cooldown: 10 });
  Object.assign(game.player2, { x: 248, y: 109, yVelocity: 2, state: 2 });
  Object.assign(game.ball, {
    x: 244,
    y: 81,
    xVelocity: -10,
    yVelocity: -30,
    isPowerHit: true,
    frame: 771,
  });
  return game;
}

test('direct chase waits until after takeoff to choose and hit the flat', (t) => {
  t.mock.method(Math, 'random', () => 0.79);
  const game = directChaseReception();
  const [first] = advanceAI(game);
  assert.equal(first.yDirection, -1);
  assert.equal(first.powerHit, 0);
  assert.equal(game.player1.attack.direction, null);
  assert.equal(game.player1.attack.route.frame, 12);
  for (let i = 1; i < 12; i++) {
    assert.equal(advanceAI(game)[0].powerHit, 0);
    assert.equal(game.player1.isCollisionWithBallHappened, false);
  }
  assert.equal(advanceAI(game)[0].powerHit, 1);
  assert.equal(game.ball.yVelocity, 0);
});

test('both early attacks share the optional 80% decision for the incoming ball', async (t) => {
  const { acceptOptionalAttack } = await load('ai/setup.js');
  let roll;
  t.mock.method(Math, 'random', () => roll);
  for (const create of [earlyFlatReception, directChaseReception]) {
    for (const accepted of [true, false]) {
      roll = accepted ? 0.79 : 0.81;
      const game = create();
      const [input] = advanceAI(game);
      const { player1, ball } = game;
      assert.equal(
        Boolean(player1.attack.route?.earlyFlat),
        accepted,
        create.name
      );
      assert.equal(input.powerHit, 0);
      assert.equal(player1.attack.intent?.accepted, accepted, create.name);
      roll = 1 - roll;
      ball.frame++;
      ball.path = ball.path.slice(1);
      assert.equal(acceptOptionalAttack(player1, ball), accepted);
    }
  }
});

function incomingSmash(x, ballX, ballY, speedY) {
  const game = new LatestPhysics(true, false);
  Object.assign(game.player1, { x, cooldown: 10 });
  game.player2.x = 400;
  Object.assign(game.ball, {
    x: ballX + 20,
    y: ballY - speedY + 1,
    xVelocity: -20,
    yVelocity: speedY - 1,
    frame: 120,
    isPowerHit: true,
  });
  return game;
}

for (const [name, x, bx, vx] of [
  ['centered wall set', 112, 112, -20],
  ['backward wall set', 90, 60, -10],
]) {
  test(name + ' separates before a second contact and smashes across', (t) => {
    t.mock.method(Math, 'random', () => 0.1);
    const game = incomingSmash(x, bx, 212, 13);
    const { player1, ball } = game;
    const [first] = advanceAI(game);
    assert.equal(first.powerHit, 0);
    assert.equal(ball.xVelocity, vx);
    assert.equal(player1.attack.direction, null);
    const { frame } = player1.attack.route;
    assert.ok(frame <= 33);
    let separated = false;
    for (let i = 1; i < frame; i++) {
      advanceAI(game);
      if (separated) assert.equal(player1.isCollisionWithBallHappened, false);
      separated ||= !player1.isCollisionWithBallHappened;
    }
    assert.ok(separated);
    assert.equal(advanceAI(game)[0].powerHit, 1);
    assert.ok(ball.isPowerHit && ball.xVelocity > 0);
    advanceAI(game);
    assert.ok(ball.expectedLandingPointX >= 216);
  });
}

test('delayed chase skips a reachable unsafe contact before smashing', (t) => {
  t.mock.method(Math, 'random', () => 0.1);
  const game = incomingSmash(148, 215, 150, 13);
  Object.assign(game.ball, { x: 225, xVelocity: -10 });
  const [first] = advanceAI(game);
  assert.equal(first.yDirection, -1);
  const { frame } = game.player1.attack.route;
  assert.equal(frame, 4);
  for (let i = 1; i < frame; i++) {
    advanceAI(game);
    assert.equal(game.player1.isCollisionWithBallHappened, false);
  }
  assert.equal(advanceAI(game)[0].powerHit, 1);
  assert.ok(game.ball.isPowerHit && game.ball.xVelocity > 0);
});

test('level 999 keeps level 10 variety and avoids a direct losing counter', async () => {
  const { secureContact } = await load('ai/unbeaten.js');
  const { calculateExpectedLandingPointXFor } = await load('ai/trajectory.js');
  const { player1, player2, ball } = new LatestPhysics(true, true);
  Object.assign(player1, { x: 172, y: 129, yVelocity: 7, state: 1 });
  Object.assign(player2, { x: 248, y: 108, yVelocity: 0, state: 1 });
  Object.assign(ball, { x: 229, y: 77, xVelocity: -1, yVelocity: 11 });
  calculateExpectedLandingPointXFor(ball);
  const hit = (yDirection) => {
    const input = { xDirection: -1, yDirection, powerHit: 1 };
    secureContact(player2, ball, player1, input);
    return input;
  };
  assert.deepEqual(hit(1), { xDirection: -1, yDirection: 0, powerHit: 1 });
  assert.deepEqual(hit(-1), { xDirection: -1, yDirection: -1, powerHit: 1 });
  player1.x = 32;
  assert.deepEqual(hit(1), { xDirection: -1, yDirection: 1, powerHit: 1 });
});

test('level 999 holds both serves scoreless with varied attacks', (t) => {
  configure({ ...DEFAULT_CAPS, unbeaten: true }, 0, 4);
  t.after(() => {
    configure(DEFAULT_CAPS, 0, 4);
    setCustomRng(null);
  });
  const hits = [0, 0];
  let movingUp = 0;
  let random = mulberry32(0);
  t.mock.method(Math, 'random', () => random());
  for (let seed = 1; seed <= 4; seed++) {
    random = mulberry32(seed);
    setCustomRng(mulberry32(seed + 100));
    const game = new LatestPhysics(true, true);
    game.ball.initializeForNewRound(seed % 2 === 0);
    const players = [game.player1, game.player2];
    const keys = [{}, {}];
    const recent = [0, 0];
    for (let frame = 0; frame < 12000; frame++) {
      const before = players.map((p) => p.isCollisionWithBallHappened);
      assert.equal(
        game.runEngineForNextFrame(keys),
        false,
        `seed ${seed} landed at frame ${frame}`
      );
      players.forEach((p, i) => {
        if (before[i] || !p.isCollisionWithBallHappened) return;
        if (p.state !== 2) return;
        recent[i]++;
        hits[i]++;
        if (keys[i].xDirection && keys[i].yDirection === -1) movingUp++;
      });
      if ((frame + 1) % 3000 === 0) {
        assert.ok(
          recent.every((n) => n > 20),
          'both players keep attacking'
        );
        recent.fill(0);
      }
    }
  }
  const ratio = movingUp / (hits[0] + hits[1]);
  assert.ok(ratio > 0.1 && ratio < 0.3, 'moving up smash fraction: ' + ratio);
});

// The game shares one settings object. Switch the preset at the start
// of each player's turn so the two levels play the same live ball.
test('level 999 wins against level 10 from either court and either serve', async (t) => {
  configure(DEFAULT_CAPS, 0, 4);
  const { capability } = await load('ui.js');
  t.after(() => {
    configure(DEFAULT_CAPS, 0, 4);
    setCustomRng(null);
  });
  let random = mulberry32(0);
  t.mock.method(Math, 'random', () => random());
  for (const seed of [
    93073, 93151, 2003, 2006, 2017, 2040, 2045, 2046, 2071, 2185, 5139, 5377,
    5381, 12037, 12216, 12248, 12258,
  ]) {
    const right = seed % 2 === 1;
    random = seedrandom.alea('game' + seed);
    setCustomRng(seedrandom.alea('r' + seed));
    const game = new LatestPhysics(true, true);
    game.ball.initializeForNewRound(Math.floor(seed / 2) % 2 === 1);
    for (const player of [game.player1, game.player2]) {
      Object.defineProperty(player, 'isComputer', {
        get() {
          capability.unbeaten = player.isPlayer2 === right;
          return true;
        },
      });
    }
    const keys = [{}, {}];
    let landed = false;
    for (let frame = 0; frame < 30000 && !landed; frame++)
      landed = game.runEngineForNextFrame(keys);
    assert.ok(landed, 'unresolved rally ' + seed);
    assert.equal(game.ball.punchEffectX < 216, right, 'lost rally ' + seed);
  }
});

for (const seed of [20, 1315, 2004]) {
  test(
    'level 999 P2 covers the net rebound against level 10, seed ' + seed,
    async (t) => {
      configure(DEFAULT_CAPS, 0, 4);
      const { capability } = await load('ui.js');
      t.after(() => {
        configure(DEFAULT_CAPS, 0, 4);
        setCustomRng(null);
      });
      t.mock.method(Math, 'random', seedrandom.alea('m' + seed));
      // The two-engine replay initialized both pairs of serve selectors twice.
      for (let i = 0; i < 4; i++) Math.random();
      setCustomRng(seedrandom.alea('init'));
      const game = new LatestPhysics(true, true);
      setCustomRng(seedrandom.alea('r' + seed));
      for (const player of [game.player1, game.player2]) {
        player.initializeForNewRound();
        Object.defineProperty(player, 'isComputer', {
          get() {
            capability.unbeaten = player.isPlayer2;
            return true;
          },
        });
      }
      game.ball.initializeForNewRound(seed % 2 === 1);
      const keys = [{}, {}];
      for (let frame = 1; frame <= 6000; frame++) {
        if (game.runEngineForNextFrame(keys)) {
          assert.ok(
            game.ball.punchEffectX < 216,
            'P2 conceded on frame ' + frame
          );
          break;
        }
      }
    }
  );
}
