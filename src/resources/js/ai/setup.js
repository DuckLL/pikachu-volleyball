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
  cantouchSelf,
  requiredHitStep,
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

const FLAT_RANGE = 120;

// A step into a boundary can be shorter than six pixels. Keep the resulting
// positions distinct from those reachable directly on the current stride.
function receptionSteps(player, contact, frames, allowWall = false) {
  const forward = player.isPlayer2 ? -1 : 1;
  const choices = new Map();
  function add(x, step) {
    const gap = (contact.x - x) * forward;
    // Offsets of one or two randomize the rebound. Exact alignment
    // keeps the incoming velocity, so only use it for a ball heading back.
    const wall =
      allowWall &&
      (gap <= -3 || (gap === 0 && contact.xVelocity * forward < 0));
    if (
      x !== clampPlayerX(player, x) ||
      Math.abs(gap) > PLAYER_HALF_LENGTH ||
      (gap < 3 && !wall) ||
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
export function viableSetFinish(
  player,
  opponent,
  shot,
  contactFrame,
  { coverX, jumpSet } = {}
) {
  if (samesideloss(player, shot[shot.length - 1].x)) return false;
  if (shot.some((point) => point.yVelocity < 0)) return false;
  if (coverX !== undefined) return canCoverNet(player, coverX);
  // A defender outside the zone now can still arrive during a jump set.
  if (!capability.anti_block || (!jumpSet && !inAntiBlockZone(opponent)))
    return true;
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

// Check the same reply window when planning a jump set and at impact.
// The planned route ends one step before the hit. Include the smash step.
export function canPlayEarlyFlat(
  player,
  opponent,
  contact,
  shot,
  direction,
  route
) {
  if (
    samesideloss(player, shot[shot.length - 1].x) ||
    shot.some((p) => p.yVelocity < 0)
  )
    return false;
  const frame = route?.frame ?? 0;
  let x = player.x;
  if (route) {
    for (const move of route.moves) x = clampPlayerX(player, x + move * 6);
  }
  if (direction % 2) {
    const step =
      requiredHitStep({ x }, contact.x) || (player.isPlayer2 ? -1 : 1);
    x = clampPlayerX(player, x + 6 * step);
  }
  if (Math.abs(x - contact.x) > PLAYER_HALF_LENGTH) return false;
  const hitter = {
    isPlayer2: player.isPlayer2,
    x,
    state: 2,
    y: route ? heightFromGround(frame + 1) : player.y + player.yVelocity,
    yVelocity: route ? JUMP_SPEED + frame + 1 : player.yVelocity + 1,
  };
  let separated = false;
  for (let i = 0; i < shot.length - 1; i++) {
    const point = shot[i];
    if (
      Math.abs(point.x - x) > PLAYER_HALF_LENGTH ||
      Math.abs(point.y - playerYpredictNow(hitter, i)) > PLAYER_HALF_LENGTH
    )
      separated = true;
    const replyFrame = frame + i + 1;
    if (!cantouchOtherPlayer(opponent, point, replyFrame)) continue;
    if (!separated) return false;
    // A down smash into the net can give the opponent a second smash.
    for (const down of [4, 5]) {
      const counter = predictSmash(point, down);
      const rebound = counter.some((p) => p.yVelocity < 0);
      if (
        rebound
          ? canReturnSmash(opponent, counter, replyFrame)
          : samesideloss(player, counter[counter.length - 1].x)
      )
        return false;
    }
    for (const flat of [2, 3]) {
      const counter = predictSmash(point, flat);
      if (!samesideloss(player, counter[counter.length - 1].x)) continue;
      if (!canReceiveFlat(hitter, counter, i + 1)) return false;
    }
  }
  return true;
}

function canReceiveFlat(hitter, counter, elapsed) {
  // Gravity continues during the outbound flight. Do not count any
  // horizontal head start before the opponent actually returns the ball.
  for (let j = 0; j < counter.length - 1; j++) {
    const point = counter[j];
    if (
      Math.abs(point.x - hitter.x) <= PLAYER_HALF_LENGTH + 6 * (j + 1) &&
      cantouchSelf(hitter, point, elapsed + j)
    )
      return true;
  }
  return false;
}

// Compare later contacts as well as the first reachable one. The finish
// describes which positions work, never the direction of the live attack.
function groundSetup(
  player,
  opponent,
  contact,
  frame,
  choices,
  jumpSet = false
) {
  const candidates = [];
  const startDistance = Math.abs(contact.x - GROUND_HALF_WIDTH);
  const highestContact = heightFromGround(-JUMP_SPEED) - PLAYER_HALF_LENGTH;

  for (const [x, step] of choices) {
    const trajectory = predictTouch(contact, x);
    if (!trajectory) continue;
    // A centered touch preserves incoming speed. A backward touch sets
    // the speed by offset. Only consider a quick return off our own wall.
    const wall = player.isPlayer2 ? x <= contact.x : x >= contact.x;
    for (let t = 2; t < trajectory.length; t++) {
      if (wall && t >= JUMP_STEPS) break;
      const next = trajectory[t - 1];
      if (!sameside(player, next.x)) break;
      if (jumpSet && t + 1 >= JUMP_STEPS) break;
      if (
        jumpSet &&
        Math.abs(heightFromGround(t + 1) - next.y) > PLAYER_HALF_LENGTH
      )
        continue;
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
    const earlyFlat = jumpSet && flat;
    for (const candidate of candidates) {
      const { x, next, distance, t, trajectory } = candidate;
      // The early window ends three frames before the apex.
      if (earlyFlat && (t < 3 || JUMP_SPEED + t >= -3)) continue;
      if (flat && distance > FLAT_RANGE) continue;
      for (const direction of directions) {
        const shot = predictSmash(next, direction);
        if (
          !earlyFlat &&
          !viableSetFinish(player, opponent, shot, frame + t, { jumpSet })
        )
          continue;
        const route = findRoute({ ...player, x }, contact, trajectory, [0], {
          stayGrounded: !jumpSet,
          kind: jumpSet ? 'horizontal' : undefined,
          frame: t,
          maxDelay: t,
          setupFinish: { flat, standingOnly: direction % 2 === 0 },
        });
        if (!route) continue;
        if (earlyFlat) {
          if (
            !canPlayEarlyFlat(
              { ...player, x },
              opponent,
              next,
              shot,
              direction,
              route
            )
          )
            continue;
          route.earlyFlat = true;
        }
        return { ...candidate, route, shot, jumpSet, flat };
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
  if (capability.unbeaten) return true;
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

function wantsEarlyAttack(player, ball, opponent, shot, frame) {
  return (
    !canReturnSmash(opponent, shot, frame) || acceptOptionalAttack(player, ball)
  );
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
  const best = regularSet(player, ball, opponent, frame, flightTime);
  // Keep an existing down set or a winning flat before trying a takeoff set.
  if (
    ground &&
    (!best ||
      (best.flat &&
        canReturnSmash(opponent, best.shot, frame + best.route.frame)))
  ) {
    const jump = takeoffSet(player, ball.path[0], opponent);
    if (
      jump &&
      wantsEarlyAttack(player, ball, opponent, jump.shot, jump.route.frame)
    ) {
      commitSet(player, input, jump);
      return;
    }
  }
  if (!best) {
    if (
      ground &&
      attack.framesUntilHit < 0 &&
      attack.frontFrames <= 0 &&
      !attack.juke &&
      samesideloss(player, ball.expectedLandingPointX) &&
      cancatch(player, ball)
    ) {
      const chase = directChase(player, ball, opponent);
      if (chase) commitSet(player, input, chase);
    }
    return;
  }
  if (
    ground &&
    frame === 0 &&
    canReturnSmash(opponent, best.shot, best.route.frame) &&
    canReceiveNormally(player, opponent, ball.path[0], input.xDirection) &&
    !acceptOptionalAttack(player, ball)
  )
    return;
  if (frame) {
    input.xDirection = best.step;
    return;
  }
  commitSet(player, input, best);
}

// Try the usual chase first. If the first touch would be unsafe, hold
// still or retreat until it passes and then close the gap again.
function directChase(player, ball, opponent) {
  let first;
  for (const mode of ['chase', 'hold', 'retreat']) {
    let x = player.x;
    const moves = [];
    for (let t = 0; JUMP_SPEED + t < -3 && t < ball.path.length; t++) {
      const point = ball.path[t];
      const toward = Math.abs(point.x - x) > 3 ? Math.sign(point.x - x) : 0;
      let move = toward;
      if (mode === 'hold') move = 0;
      if (mode === 'retreat' && t <= first) move = -toward;
      const after = clampPlayerX(player, x + 6 * move);
      if (
        Math.abs(point.y - heightFromGround(t + 1)) <= PLAYER_HALF_LENGTH &&
        Math.abs(after - point.x) <= PLAYER_HALF_LENGTH
      ) {
        if (mode === 'chase') first = t;
        else if (t <= first) break;
        // Takeoff uses up, so a smash on that frame would be a lob.
        if (
          !t ||
          Math.abs(point.x - GROUND_HALF_WIDTH) > FLAT_RANGE ||
          !sameside(player, point.x)
        )
          break;
        const route = chaseFinish(
          player,
          ball,
          opponent,
          point,
          moves,
          x,
          mode !== 'chase'
        );
        if (route) return route;
        break;
      }
      moves.push(move);
      x = after;
    }
    if (first === undefined) return;
  }
}

function chaseFinish(player, ball, opponent, point, moves, x, delayed) {
  const frame = moves.length;
  for (const direction of delayed ? [5, 4, 3, 2] : [3, 2]) {
    if (direction % 2 === 0 && Math.abs(point.x - x) > PLAYER_HALF_LENGTH)
      continue;
    const shot = point.predict[direction];
    const safe =
      direction >= 4
        ? viableSetFinish(player, opponent, shot, frame, { jumpSet: true })
        : canPlayEarlyFlat(player, opponent, point, shot, direction, {
            moves,
            frame,
          });
    if (!safe || !wantsEarlyAttack(player, ball, opponent, shot, frame))
      continue;
    return {
      step: moves[0],
      jumpSet: true,
      next: point,
      trajectory: ball.path.slice(1, frame + 1),
      route: {
        moves: moves.slice(1),
        frame,
        jumpIn: null,
        earlyFlat: direction < 4,
      },
    };
  }
}

function takeoffSet(player, contact, opponent) {
  if (
    contact.yVelocity <= 0 ||
    Math.abs(contact.y - heightFromGround(1)) > PLAYER_HALF_LENGTH ||
    Math.abs(contact.x - player.x) > PLAYER_HALF_LENGTH + 6 ||
    !sameside(player, contact.x)
  )
    return;
  return groundSetup(
    player,
    opponent,
    contact,
    0,
    receptionSteps(player, contact, 1, true),
    true
  );
}

function regularSet(player, ball, opponent, frame, flightTime) {
  const ground = player.state === 0;
  if (frame < 0 || frame >= JUMP_STEPS) return;
  const contact = ball.path[frame];
  const y = ground ? GROUND_Y : playerYpredictNow(player, 0);
  if (
    !sameside(player, contact.x) ||
    Math.abs(contact.y - y) > PLAYER_HALF_LENGTH ||
    Math.abs(contact.x - player.x) > PLAYER_HALF_LENGTH + (frame + 1) * 6
  )
    return;
  const choices = receptionSteps(
    player,
    contact,
    frame + 1,
    ground && frame === 0
  );
  return ground
    ? groundSetup(player, opponent, contact, frame, choices)
    : airborneSetup(player, opponent, contact, choices, flightTime);
}

function commitSet(player, input, best) {
  input.xDirection = best.step;
  if (best.jumpSet) input.yDirection = -1;
  Object.assign(player.attack, {
    framesUntilHit: -1,
    route: {
      ...best.route,
      trajectory: best.trajectory,
      groundSetup: player.state === 0,
      jumpSet: best.jumpSet,
    },
    framesUntilSecondHit: best.route.frame,
    secondTargetX: best.next.x,
    direction: null,
    secondJump: false,
    juke: false,
  });
}
