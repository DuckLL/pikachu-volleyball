import { true_rand } from '../rand.js';
import { capability, delay } from '../ui.js';
import {
  GROUND_HALF_WIDTH,
  NET_PILLAR_TOP_TOP_Y_COORD,
  PLAYER_HALF_LENGTH,
  PLAYER_TOUCHING_GROUND_Y_COORD as GROUND_Y,
} from './constants.js';
import {
  clampPlayerX,
  canCoverNet,
  BLOCK_RANGE,
  cancatch,
  canReturnSmash,
  cantouchOtherPlayer,
  heightFromGround,
  JUMP_SPEED,
  JUMP_STEPS,
  inAntiBlockZone,
  playerYpredictNow,
  sameside,
  samesideloss,
} from './prediction.js';
import { predictSmash, predictTouch } from './trajectory.js';
import { findRoute } from './route.js';

// A step into a boundary can be shorter than six pixels. Keep the resulting
// positions distinct from those reachable directly on the current stride.
function receptionSteps(player, contact, frames) {
  const forward = player.isPlayer2 ? -1 : 1;
  const choices = new Map();
  function add(x, step) {
    const gap = (contact.x - x) * forward;
    if (
      x !== clampPlayerX(player, x) ||
      gap < 3 ||
      gap > PLAYER_HALF_LENGTH ||
      choices.has(x)
    )
      return;
    choices.set(x, step);
  }
  add(player.x, 0);
  for (const dir of [forward, -forward]) {
    for (let n = 1; n <= frames; n++) {
      const x = player.x + 6 * n * dir;
      if (clampPlayerX(player, x) !== x) break;
      add(x, dir);
    }
  }
  // Try both stops after all direct paths, keeping the latter on ties.
  for (const dir of [forward, -forward]) {
    const edge = clampPlayerX(player, player.x + dir * 6 * frames);
    const distance = Math.abs(player.x - edge);
    if (distance % 6 === 0) continue;
    const spare = frames - Math.ceil(distance / 6);
    for (let n = 0; n <= spare; n++) add(edge - dir * 6 * n, dir);
  }
  return choices;
}

// Replace a long airborne shot only if a legal set and finish can land sooner.
function fasterFinish(player, x, route, next, flightTime) {
  for (const move of route.moves) x = clampPlayerX(player, x + move * 6);
  const count = route.jumpIn === route.frame ? 2 : 6;
  for (let direction = 0; direction < count; direction++) {
    if (direction % 2 === 0 && Math.abs(next.x - x) > PLAYER_HALF_LENGTH)
      continue;
    const shot = predictSmash(next, direction);
    if (
      route.frame + shot.length < flightTime &&
      !samesideloss(player, shot[shot.length - 1].x)
    )
      return true;
  }
  return false;
}

// Evaluate the same options before a set and again at the actual contact.
const finishes = [
  { flat: false, directions: [5, 4] },
  { flat: true, directions: [3, 2] },
];
export function viableSetFinish(player, opponent, shot, contactFrame, coverX) {
  if (samesideloss(player, shot[shot.length - 1].x)) return false;
  if (shot.some((point) => point.yVelocity < 0)) return false;
  if (coverX !== undefined) return canCoverNet(player, coverX);
  if (!capability.anti_block || !inAntiBlockZone(opponent)) return true;
  // Even a low crossing can be countered before landing (e.g. y=198).
  for (let i = 0; i < shot.length - 1; i++) {
    const point = shot[i];
    if (
      Math.abs(point.x - GROUND_HALF_WIDTH) <= BLOCK_RANGE &&
      cantouchOtherPlayer(opponent, point, contactFrame + i + 1)
    )
      return false;
  }
  return true;
}

// Compare later contacts as well as the first reachable one. The finish
// describes which positions work, never the direction of the live attack.
function groundSetup(player, opponent, contact, frame, choices) {
  const candidates = [];
  const startDistance = Math.abs(contact.x - GROUND_HALF_WIDTH);
  const highestContact = heightFromGround(-JUMP_SPEED) - PLAYER_HALF_LENGTH;

  for (const [x, step] of choices) {
    const trajectory = predictTouch(contact, x);
    if (!trajectory) continue;
    for (let t = 2; t < trajectory.length; t++) {
      const next = trajectory[t - 1];
      if (!sameside(player, next.x)) break;
      const distance = Math.abs(next.x - GROUND_HALF_WIDTH);
      if (
        distance >= startDistance ||
        Math.abs(next.x - x) > PLAYER_HALF_LENGTH + 6 * t ||
        next.y < highestContact ||
        next.y > NET_PILLAR_TOP_TOP_Y_COORD
      )
        continue;
      candidates.push({ x, step, trajectory, next, distance, t });
    }
  }
  candidates.sort((a, b) => a.distance - b.distance || a.t - b.t);
  for (const { flat, directions } of finishes) {
    for (const candidate of candidates) {
      const { x, next, distance, t, trajectory } = candidate;
      if (flat && distance > 120) continue;
      for (const direction of directions) {
        const shot = predictSmash(next, direction);
        if (!viableSetFinish(player, opponent, shot, frame + t)) continue;
        const route = findRoute({ ...player, x }, contact, trajectory, [0], {
          stayGrounded: true,
          frame: t,
          maxDelay: t,
          setupFinish: { flat, standingOnly: direction % 2 === 0 },
        });
        if (route) return { ...candidate, route, shot };
      }
    }
  }
  return null;
}

function airborneSetup(player, opponent, contact, choices, flightTime) {
  let best = null;
  for (const [x, step] of choices) {
    const trajectory = predictTouch(contact, x);
    if (!trajectory) continue;
    const route = findRoute(player, contact, trajectory, [step], {
      avoidEarlySmash: capability.anti_block && inAntiBlockZone(opponent),
    });
    if (!route) continue;
    const next = trajectory[route.frame - 1];
    const distance = Math.abs(next.x - GROUND_HALF_WIDTH);
    if (distance >= Math.abs(contact.x - GROUND_HALF_WIDTH)) continue;
    if (
      flightTime !== Infinity &&
      !fasterFinish(player, x, route, next, flightTime)
    )
      continue;
    if (
      !best ||
      distance < best.distance ||
      (distance === best.distance && route.frame < best.route.frame)
    ) {
      best = { distance, step, route, trajectory, next };
    }
  }
  return best;
}

export function acceptOptionalAttack(player, ball) {
  const { attack } = player;
  const landingFrame = ball.frame + ball.path.length;
  const landingX = ball.expectedLandingPointX;
  if (
    attack.intent?.landingFrame !== landingFrame ||
    attack.intent?.landingX !== landingX
  ) {
    attack.intent = {
      landingFrame,
      landingX,
      accepted: true_rand() < 32768 * 0.8,
    };
  }
  return attack.intent.accepted;
}

function canReceiveNormally(player, opponent, contact, step) {
  const x = clampPlayerX(player, player.x + 6 * step);
  if (Math.abs(x - contact.x) > PLAYER_HALF_LENGTH) return false;

  const path = predictTouch(contact, x);
  return (
    path !== null &&
    (samesideloss(opponent, path[path.length - 1].x) ||
      cancatch({ ...player, x }, { path: path.slice(0, -1) }))
  );
}

export function planTouch(player, ball, opponent, input) {
  if (
    !capability.fancy ||
    player.cooldown <= delay ||
    player.state > 1 ||
    player.isCollisionWithBallHappened ||
    input.powerHit ||
    input.yDirection
  )
    return;
  const { attack } = player;
  const ground = player.state === 0;
  const direct = attack.framesUntilHit === 0;
  let flightTime = Infinity;
  if (direct) {
    if (ground || attack.fancy || ball.isPowerHit) return;
    flightTime = ball.path[0].predict[attack.direction].length;
    if (flightTime <= 20) return;
  }
  const frame = ground
    ? ball.path.findIndex((p) => p.y >= GROUND_Y - PLAYER_HALF_LENGTH)
    : 0;
  if (frame < 0 || frame >= JUMP_STEPS) return;
  const contact = ball.path[frame];
  const y = ground ? GROUND_Y : playerYpredictNow(player, 0);
  if (
    !sameside(player, contact.x) ||
    Math.abs(contact.y - y) > PLAYER_HALF_LENGTH ||
    Math.abs(contact.x - player.x) > PLAYER_HALF_LENGTH + (frame + 1) * 6
  )
    return;
  const choices = receptionSteps(player, contact, frame + 1);
  const best = ground
    ? groundSetup(player, opponent, contact, frame, choices)
    : airborneSetup(player, opponent, contact, choices, flightTime);
  if (!best) return;
  if (
    ground &&
    frame === 0 &&
    canReturnSmash(opponent, best.shot, best.route.frame) &&
    canReceiveNormally(player, opponent, contact, input.xDirection) &&
    !acceptOptionalAttack(player, ball)
  )
    return;
  input.xDirection = best.step;
  if (frame) return;
  Object.assign(attack, {
    framesUntilHit: -1,
    route: { ...best.route, trajectory: best.trajectory, groundSetup: ground },
    framesUntilSecondHit: best.route.frame,
    secondTargetX: best.next.x,
    direction: null,
    secondJump: false,
    juke: false,
  });
}
