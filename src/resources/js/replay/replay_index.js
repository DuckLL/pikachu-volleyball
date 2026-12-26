// Frames refer to the state *after* the input was applied, like seekToFrame.
// Keep one candidate per rally and only the last seven seconds of contacts.
const WINDOW = 7;

function lowerBound(items, value, key) {
  let lo = 0,
    hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (items[mid][key] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function rate(hits) {
  let dives = 0,
    turns = 0,
    combo = 0,
    streak = 0,
    fast = 0;
  for (let i = 0; i < hits.length; i++) {
    const hit = hits[i];
    if (hit.dive) dives++;
    if (hit.fast) fast++;
    if (i && hit.side !== hits[i - 1].side) {
      turns++;
      streak = 0;
    }
    combo = Math.max(combo, ++streak);
  }
  const weight = dives * 6 + turns * 2 + fast + combo + hits.length;
  return { weight, dives, turns, combo, fast, hits: hits.length };
}

export class ReplayIndex {
  games = [];
  points = [];
  speeds = [];
  contacts = [];
  touching = [false, false];

  pointAt(frame) {
    return lowerBound(this.points, frame, 'frame');
  }

  gameAt(frame) {
    return Math.max(0, lowerBound(this.games, frame + 1, 'frame') - 1);
  }

  // Between rallies keep the point just scored until the next serve.
  currentPoint(frame) {
    const game = this.games[this.gameAt(frame)];
    if (
      !game ||
      (game.unfinishedStart !== undefined && frame >= game.unfinishedStart)
    )
      return;
    return game.points.findLast((p) => p.start <= frame) ?? game.points[0];
  }

  secondsAt(frame) {
    const i = lowerBound(this.speeds, frame + 1, 'frame');
    const speed = this.speeds[i - 1];
    return speed ? speed.time + (frame - speed.frame) / speed.fps : 0;
  }

  frameAt(seconds) {
    if (seconds <= 0 || !this.speeds.length) return 0;
    const i = lowerBound(this.speeds, seconds, 'time');
    const speed = this.speeds[Math.max(0, i - 1)];
    return speed.frame + Math.round((seconds - speed.time) * speed.fps);
  }

  record(replay) {
    const {
      replayFrameCounter: frame,
      timeCurrent: time,
      normalFPS: fps,
      scores,
    } = replay;
    if (this.speeds.at(-1)?.fps !== fps)
      this.speeds.push({ frame: frame - 1, time: time - 1 / fps, fps });
    if (replay.state === replay.startOfNewGame && replay.frameCounter === 1) {
      this.finish();
      this.games.push({
        frame,
        scores: scores.slice(),
        complete: false,
        swapped: !!replay.isRoomCreatorPlayer2,
        points: [],
        highlights: [],
      });
    }
    const game = this.games.at(-1);
    if (!game || game.complete) return;
    if (!this.rally && replay.state === replay.round && !replay.roundEnded) {
      game.firstServe ??= frame;
      this.rally = { start: frame };
      this.touching.fill(false);
      this.contacts.length = 0;
    }
    if (!this.rally) return;
    if (scores[0] !== game.scores[0] || scores[1] !== game.scores[1]) {
      game.scores = scores.slice();
      game.complete = !!replay.gameEnded;
      Object.assign(this.rally, {
        frame,
        time,
        scores: game.scores,
        clip: Math.max(this.rally.start, this.frameAt(time - WINDOW)),
      });
      game.points.push(this.rally);
      this.points.push(this.rally);
      this.finish();
      return;
    }
    const { player1, player2, ball } = replay.physics;
    this.touch(0, player1, ball, frame, time);
    this.touch(1, player2, ball, frame, time);
  }

  touch(side, player, ball, frame, time) {
    const was = this.touching[side];
    this.touching[side] = player.isCollisionWithBallHappened;
    if (was || !this.touching[side]) return;
    const hits = this.contacts;
    while (hits.length && hits[0].time < time - WINDOW) hits.shift();
    hits.push({
      side,
      time,
      dive: player.state === 3 || player.state === 4,
      fast:
        player.state === 2 &&
        (Math.abs(ball.xVelocity) >= 20 || Math.abs(ball.yVelocity) >= 60),
    });
    const result = rate(hits);
    if (result.weight > (this.rally.best?.weight ?? 0)) {
      this.rally.best = {
        ...result,
        frame,
        time,
        clip: Math.max(this.rally.start, this.frameAt(hits[0].time - 1)),
      };
    }
  }

  finish() {
    if (this.rally && !this.rally.scores)
      this.games.at(-1).unfinishedStart = this.rally.start;
    const best = this.rally?.best;
    if (
      best &&
      (best.dives || best.combo >= 3 || best.turns >= 2 || best.fast >= 2)
    ) {
      this.games.at(-1).highlights.push(this.rally);
    }
    this.rally = null;
  }
}
