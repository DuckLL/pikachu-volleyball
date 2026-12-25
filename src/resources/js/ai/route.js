import {
  NET_PILLAR_TOP_TOP_Y_COORD,
  BALL_TOUCHING_GROUND_Y_COORD,
  PLAYER_HALF_LENGTH,
  PLAYER_TOUCHING_GROUND_Y_COORD as GROUND_Y,
} from './constants.js';
import {
  clampPlayerX,
  EARLY_SMASH_VELOCITY,
  JUMP_SPEED,
  heightFromGround,
  JUMP_STEPS,
  isNetDropPoint,
  playerYpredictNow,
  sameside,
  samesideloss,
  stepsUntilJump,
} from './prediction.js';
import { predictSmash } from './trajectory.js';

const within = (a, b) => Math.abs(a - b) <= PLAYER_HALF_LENGTH;
const steps = [0, -1, 1];
const leftFirst = [-1, 0, 1];
const rightFirst = [1, 0, -1];

// A soft touch depends on the final offset. Prefer v8's run toward the
// set position, keeping alternatives when that would hit the ball early.
function orderedSteps(x, target) {
  if (target === undefined || Math.abs(target - x) <= 3) return steps;
  return target < x ? leftFirst : rightFirst;
}

export function walkingRetouchFrame(player, path, step, due) {
  let x = clampPlayerX(player, player.x + 6 * step);
  let outside = false;
  const landingX = path[path.length - 1].x;
  for (let t = 1; t < path.length; t++) {
    const point = path[t - 1];
    const y = playerYpredictNow(player, t);
    const inHeight = within(y, point.y);
    if (
      t === due &&
      outside &&
      inHeight &&
      within(clampPlayerX(player, x + 6 * Math.sign(point.x - x)), point.x)
    )
      return t;
    const target = t < due ? player.attack.secondTargetX : landingX;
    const move = orderedSteps(x, target)[0];
    x = clampPlayerX(player, x + move * 6);
    const inside = inHeight && within(x, point.x);
    if (outside && inside) return t;
    outside = !inside;
  }
  return 0;
}

const flatDelay = EARLY_SMASH_VELOCITY - JUMP_SPEED;

function crossesNet(player, point, direction) {
  if (point.y > NET_PILLAR_TOP_TOP_Y_COORD) return false;
  const shot = predictSmash(point, direction);
  return !samesideloss(player, shot[shot.length - 1].x);
}

// For a fixed takeoff, height is independent of horizontal movement.
function search(player, startX, heights, jumpIn, path, limit, options) {
  const setTarget = jumpIn === options.frame ? options.setTargetX : undefined;
  const horizontal = options.kind === 'horizontal';
  const first = options.frame ?? jumpIn ?? 2;
  const flatFrom =
    jumpIn === null
      ? EARLY_SMASH_VELOCITY - player.yVelocity
      : jumpIn + flatDelay;
  const finishes = [];
  for (let t = first; t <= limit; t++) {
    const point = path[t - 1];
    if (
      heights[t] >= GROUND_Y ||
      !within(heights[t], point.y) ||
      Math.abs(point.x - startX) > PLAYER_HALF_LENGTH + 6 * t ||
      (horizontal && !within(heights[t - 1], path[t - 2].y)) ||
      (options.requireNetDrop && !isNetDropPoint(point))
    )
      continue;

    // Takeoff needs an up input. Before flat shots are allowed, check
    // whether a legal down smash exists without committing to its direction.
    let standingOnly = options.setupFinish?.standingOnly ?? false;
    if (options.requireNetDrop || (options.avoidEarlySmash && t < flatFrom)) {
      if (t === jumpIn) continue;
      if (!crossesNet(player, point, 5)) {
        if (!crossesNet(player, point, 4)) continue;
        standingOnly = true;
      }
    }
    finishes[t] = { standingOnly };
  }

  // Keep one predecessor per (x, collision latch) in each frame.
  let layer = [{ x: startX, outside: false }];
  for (let t = 1; t < finishes.length && layer.length; t++) {
    const point = path[t - 1];
    const inHeight = within(heights[t], point.y);
    const finish = finishes[t];
    const next = new Map();
    for (const previous of layer) {
      for (const move of orderedSteps(previous.x, setTarget)) {
        const x = clampPlayerX(player, previous.x + move * 6);
        const outside = !inHeight || !within(x, point.x);
        if (previous.outside && !outside) {
          if (finish && (!finish.standingOnly || within(previous.x, point.x))) {
            const moves = [];
            for (let p = previous; p.parent; p = p.parent) moves.push(p.move);
            const route = { moves: moves.reverse(), jumpIn, frame: t };
            if (setTarget !== undefined) route.setStep = move;
            return route;
          }
          continue; // An earlier re-entry already struck the ball.
        }
        if (horizontal && !previous.outside && !inHeight) continue;
        const key = outside ? -x : x;
        if (!next.has(key))
          next.set(key, { x, outside, move, parent: previous });
      }
    }
    layer = Array.from(next.values());
  }
  return null;
}

// A down smash needs a free vertical input. P1 has already moved when
// P2 decides, so a current-frame P1 strike also needs an active smash.
export function canPlayThunder(player, path, frame, direction) {
  const shot = path[frame].predict[direction];
  const pending = player.isPlayer2 ? 1 : 0;
  const moves = frame + pending;
  if (player.state >= 3 || (!moves && player.state !== 2)) return false;

  // Only a rebound still on the attacking side can be hit again.
  const finishes = [];
  for (let t = 2; t < shot.length; t++) {
    const point = shot[t - 1];
    if (!sameside(player, point.x)) break;
    if (point.yVelocity >= 0 || point.y > NET_PILLAR_TOP_TOP_Y_COORD) continue;
    for (const down of [5, 4]) {
      const follow = predictSmash(point, down);
      if (
        samesideloss(player, follow[follow.length - 1].x) ||
        follow.some((p) => p.yVelocity < 0)
      )
        continue;
      finishes.push({ t, standingOnly: down === 4 });
      break;
    }
  }
  if (!finishes.length) return false;

  const ready = stepsUntilJump(player);
  // Keep the current jump, or try legal takeoff times after landing.
  const lastTakeoff = moves < ready ? ready + 1 : moves - 1;
  for (let jump = ready + 1; jump <= lastTakeoff; jump++) {
    const height = (step) =>
      step < ready
        ? playerYpredictNow(player, step - 1)
        : heightFromGround(Math.max(0, step - jump + 1));
    if (!within(height(moves), path[frame].y)) continue;
    const xs = strikePositions(player, path, frame, direction, height);
    if (!xs.size) continue;
    const heights = Array.from(
      { length: finishes[finishes.length - 1].t + 1 },
      (_, i) => height(moves + i)
    );
    for (const { t, standingOnly } of finishes) {
      const options = { frame: t, setupFinish: { standingOnly } };
      for (const x of xs) {
        if (search(player, x, heights, null, shot, t, options)) return true;
      }
    }
  }
  return false;
}

// Negative positions are still touching the preceding ball. A fresh
// contact before the planned strike would already change the trajectory.
function strikePositions(player, path, frame, direction, height) {
  let positions = new Set([
    player.isCollisionWithBallHappened ? -player.x : player.x,
  ]);
  for (let i = 0; i <= frame && positions.size; i++) {
    const point = path[i];
    const age = i + (player.isPlayer2 ? 1 : 0);
    let options = steps;
    if (!age) options = [0];
    else if (i === frame) options = direction === 4 ? [0] : [-1, 1];
    const next = new Set();
    for (const previous of positions) {
      for (const move of options) {
        const x = clampPlayerX(player, Math.abs(previous) + 6 * move);
        const touching = within(x, point.x) && within(height(age), point.y);
        if ((touching && previous > 0) !== (i === frame)) continue;
        next.add(touching && i < frame ? -x : x);
      }
    }
    positions = next;
  }
  return positions;
}

// trajectory[0] is the first ball movement after the live touch.
export function findRoute(
  player,
  contact,
  trajectory,
  firstSteps,
  options = {}
) {
  if (
    player.state > 2 ||
    player.isCollisionWithBallHappened ||
    !sameside(player, contact.x) ||
    contact.y > BALL_TOUCHING_GROUND_Y_COORD
  )
    return null;
  const maxDelay = options.maxDelay ?? 3;
  const horizon = Math.min(
    trajectory.length,
    options.frame ?? Infinity,
    2 * JUMP_STEPS + maxDelay
  );
  let limit = 0;
  while (limit < horizon) {
    const point = trajectory[limit];
    if (!sameside(player, point.x) || point.y > BALL_TOUCHING_GROUND_Y_COORD)
      break;
    limit++;
  }
  if (limit < 2 || (options.frame !== undefined && options.frame > limit))
    return null;

  const original = Array.from({ length: limit + 1 }, (_, frame) =>
    options.stayGrounded ? GROUND_Y : playerYpredictNow(player, frame)
  );
  // Even at y=244 with falling velocity, the next input can start a jump.
  const landing = original.indexOf(GROUND_Y);
  const firstJump = landing < 0 ? Infinity : landing + 1;
  if (!within(contact.y, original[0])) return null;

  const { setupFinish } = options;
  const flights = [];
  // A takeoff set is already on its jump arc at the first touch.
  if (
    options.kind === 'horizontal' ||
    (options.kind !== 'jump' && !setupFinish)
  )
    flights.push({ heights: original, jumpIn: null });
  if (options.kind !== 'horizontal') {
    for (
      let t = firstJump + (options.minDelay ?? 0);
      t <= Math.min(limit, firstJump + maxDelay);
      t++
    ) {
      if (setupFinish) {
        // Takeoff uses up. A flat finish also needs time to slow the ascent.
        const age = limit - t;
        if (age < (setupFinish.flat ? flatDelay : 1)) break;
        if (
          age + 1 >= JUMP_STEPS ||
          !within(heightFromGround(age + 1), trajectory[limit - 1].y)
        )
          continue;
      }
      const heights = original.map((y, frame) =>
        frame < t ? y : heightFromGround(Math.min(frame - t + 1, JUMP_STEPS))
      );
      flights.push({ heights, jumpIn: t });
    }
  }

  let best = null;
  for (const step of firstSteps) {
    const x = clampPlayerX(player, player.x + step * 6);
    if (!within(x, contact.x)) continue;
    if (setupFinish) {
      const strides = setupFinish.standingOnly ? limit - 1 : limit;
      const gap = Math.abs(trajectory[limit - 1].x - x);
      if (gap > PLAYER_HALF_LENGTH + 6 * strides) continue;
    }
    for (const { heights, jumpIn } of flights) {
      const found = search(
        player,
        x,
        heights,
        jumpIn,
        trajectory,
        limit,
        options
      );
      if (found) {
        best = { step, ...found };
        limit = found.frame - 1; // Keep the earlier supplied step on ties.
        if (limit < 2 || options.frame !== undefined) return best;
      }
    }
  }
  return best;
}
