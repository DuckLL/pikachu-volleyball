import {
  GROUND_HALF_WIDTH,
  NET_PILLAR_TOP_BOTTOM_Y_COORD,
  NET_PILLAR_HALF_WIDTH,
  PLAYER_HALF_LENGTH,
  PLAYER_TOUCHING_GROUND_Y_COORD,
} from './constants.js';
import {
  JUMP_SPEED,
  BLOCK_RANGE,
  playerYpredictNow,
  canReturnSmash,
  cantouchOtherPlayer,
  clampPlayerX,
  samesideloss,
} from './prediction.js';
import { predictSmash, predictTouch } from './trajectory.js';

function winsAgainst(defender, shot, frame) {
  return (
    samesideloss(defender, shot.at(-1).x) &&
    !canReturnSmash(defender, shot, frame)
  );
}

// A down smash can rebound off the net and set up a second, faster spike.
function losesToRebound(me, opponent, reply, frame, contactFrame) {
  if (!(reply[3]?.yVelocity < 0)) return false;
  for (let k = 1; k < reply.length - 1; k++) {
    const point = reply[k];
    if (!samesideloss(opponent, point.x)) break;
    if (
      point.yVelocity >= 0 ||
      !cantouchOtherPlayer(opponent, point, contactFrame + k + 1)
    )
      continue;
    if (
      [5, 4].some((d) => winsAgainst(me, predictSmash(point, d), frame + k + 1))
    )
      return true;
  }
  return false;
}

function exposesWinner(me, opponent, shot, directOnly = false) {
  for (let t = 1; t < shot.length; t++) {
    const contact = shot[t - 1];
    if (
      !samesideloss(opponent, contact.x) ||
      !cantouchOtherPlayer(opponent, contact, t)
    )
      continue;
    // Both players have moved on the original hit. canReturnSmash
    // already includes one extra step when the receiver is P2.
    const frame = t - Number(me.isPlayer2);
    // A fast reply while still rising can pass under the block before landing.
    if (
      !directOnly &&
      me.yVelocity < 0 &&
      t <= 12 &&
      Math.abs(contact.x - GROUND_HALF_WIDTH) <= 136
    )
      return true;
    for (const direction of [5, 4, 3, 2]) {
      const reply = predictSmash(contact, direction);
      // Both hitboxes include the center line. P2 hits last on a shared frame.
      if (
        !me.isPlayer2 &&
        direction === 5 &&
        reply.some(
          (p, k) =>
            p.x === GROUND_HALF_WIDTH &&
            cantouchOtherPlayer(me, p, frame + k + 1) &&
            cantouchOtherPlayer(opponent, p, t + k + 1)
        )
      )
        return true;
      if (
        winsAgainst(me, reply, frame) ||
        (!directOnly &&
          direction >= 4 &&
          losesToRebound(me, opponent, reply, frame, t))
      )
        return true;
    }
  }
  return false;
}

// If the ball is already crossing, don't jump for a low follow-up
// when neither down smash would clear the net.
export function skipFollowUp(player, ball, opponent) {
  const frame = player.attack.framesUntilSecondHit;
  if (
    player.y !== PLAYER_TOUCHING_GROUND_Y_COORD ||
    frame <= 0 ||
    frame > 4 ||
    !samesideloss(opponent, ball.expectedLandingPointX)
  )
    return false;
  const next = ball.path[frame];
  return (
    next &&
    [4, 5].every((d) => !samesideloss(opponent, next.predict[d].at(-1).x))
  );
}

function releaseAtWall(player, ball, input) {
  if (
    player.state !== 1 ||
    player.yVelocity >= 0 ||
    !samesideloss(player, ball.expectedLandingPointX)
  )
    return;
  const canSeparate = (direction) =>
    ball.path.some(
      (p, t) =>
        Math.abs(p.y - playerYpredictNow(player, t)) > PLAYER_HALF_LENGTH ||
        Math.abs(
          p.x - clampPlayerX(player, player.x + 6 * direction * (t + 1))
        ) > PLAYER_HALF_LENGTH
    );
  const back = player.isPlayer2 ? 1 : -1;
  if (!canSeparate(back) && canSeparate(-back)) input.xDirection = -back;
}

// P2 sees P1 after movement, before the hit. A falling ball can still
// bounce on the tape, either as-is or after a stationary down smash.
// Stay low at the net until the rebound reveals the next attack.
export function waitForNetRebound(player, ball, opponent, input) {
  if (
    !player.isPlayer2 ||
    player.state !== 0 ||
    input.yDirection !== -1 ||
    opponent.state !== 2 ||
    ball.yVelocity <= 0 ||
    ball.x < GROUND_HALF_WIDTH - PLAYER_HALF_LENGTH ||
    ball.x >= GROUND_HALF_WIDTH
  )
    return false;
  const rebounds = (path) =>
    path
      .slice(0, 5)
      .some(
        (point) =>
          point.yVelocity < 0 &&
          point.x < GROUND_HALF_WIDTH + NET_PILLAR_HALF_WIDTH
      );
  return (
    rebounds(ball.path) ||
    (!opponent.isCollisionWithBallHappened &&
      cantouchOtherPlayer(opponent, ball, 0) &&
      rebounds(ball.path[0].predict[4]))
  );
}

export function secureContact(player, ball, opponent, input) {
  if (player.state > 2) return;
  if (player.isCollisionWithBallHappened) {
    releaseAtWall(player, ball, input);
    return;
  }
  const grounded = player.y === PLAYER_TOUCHING_GROUND_Y_COORD;
  const y =
    player.y +
    (grounded && input.yDirection === -1 ? JUMP_SPEED : player.yVelocity);
  const stepX = (dx) => clampPlayerX(player, player.x + 6 * dx);
  const x = stepX(input.xDirection);
  if (
    Math.abs(y - ball.y) > PLAYER_HALF_LENGTH ||
    Math.abs(x - ball.x) > PLAYER_HALF_LENGTH
  )
    return;

  if (player.state < 2 && !input.powerHit) {
    // A horizontal speed truncated to zero makes the rebound random.
    // Step behind the ball for a controlled touch, even at a boundary.
    if (Math.abs(ball.x - x) < 3 && (ball.x !== x || ball.xVelocity === 0)) {
      const back = player.isPlayer2 ? 1 : -1;
      for (const dx of [back, 0, -back]) {
        if (Math.abs(stepX(dx) - ball.x) >= 3) {
          input.xDirection = dx;
          break;
        }
      }
    }
    return;
  }
  if (
    grounded ||
    player.state === 0 ||
    (input.yDirection < 0 && player.yVelocity >= 0)
  )
    return;

  const planned = (input.yDirection + 1) * 2 + Math.abs(input.xDirection);
  const shots = ball.path[0].predict;
  const shot = shots[planned];
  const me = { ...player, x, y, yVelocity: player.yVelocity + 1 };
  // A moving up smash off a fast spike can bounce off the back wall
  // and give the opponent a low set at the net while we are still rising.
  if (
    planned === 1 &&
    me.yVelocity < 0 &&
    ball.yVelocity >= 30 &&
    Math.abs(shot.at(-1).x - GROUND_HALF_WIDTH) <= PLAYER_HALF_LENGTH &&
    Math.abs(player.x - ball.x) <= PLAYER_HALF_LENGTH &&
    samesideloss(opponent, shots[0].at(-1).x)
  ) {
    input.xDirection = 0;
    return;
  }
  // A moving up smash can cross the net before rebounding to our side.
  const crosses =
    samesideloss(opponent, shot.at(-1).x) ||
    (planned === 1 &&
      me.yVelocity < 0 &&
      shot.some((p) => samesideloss(opponent, p.x)));
  if (!crosses || !exposesWinner(me, opponent, shot, input.yDirection < 0))
    return;

  const moving =
    input.xDirection ||
    Math.sign(ball.x - player.x) ||
    (player.isPlayer2 ? -1 : 1);
  let safe;
  for (const direction of [5, 4, 3, 2, 0, 1]) {
    if (direction === planned) continue;
    const dx = direction % 2 ? moving : 0;
    const hitX = stepX(dx);
    const alternative = shots[direction];
    if (
      Math.abs(hitX - ball.x) > PLAYER_HALF_LENGTH ||
      !samesideloss(opponent, alternative.at(-1).x)
    )
      continue;
    if (!canReturnSmash(opponent, alternative)) {
      safe = { dx, direction };
      break;
    }
    if (!safe && !exposesWinner({ ...me, x: hitX }, opponent, alternative))
      safe = { dx, direction };
  }
  // At full reach a standing smash would miss. A controlled touch can
  // keep the ball in play until we land instead of trading early flats.
  if (
    !safe &&
    player.state === 1 &&
    (me.yVelocity >= 0 ||
      (planned === 3 && Math.abs(player.x - ball.x) > PLAYER_HALF_LENGTH))
  ) {
    const bump = predictTouch(ball, x);
    if (
      bump &&
      (samesideloss(opponent, bump.at(-1).x) ||
        (planned === 3 && me.yVelocity < 0 && canReturnSmash(me, bump))) &&
      !exposesWinner(me, opponent, bump)
    ) {
      input.powerHit = 0;
      return;
    }
  }
  if (safe) {
    input.xDirection = safe.dx;
    input.yDirection = Math.floor(safe.direction / 2) - 1;
    return;
  }
  // Let a short ball cross if chasing it offers a low, fast counter.
  const lowCounter =
    planned === 5 &&
    me.yVelocity < 0 &&
    Math.abs(ball.expectedLandingPointX - GROUND_HALF_WIDTH) <= BLOCK_RANGE &&
    shot[1]?.y > NET_PILLAR_TOP_BOTTOM_Y_COORD &&
    shot[1].y <= PLAYER_TOUCHING_GROUND_Y_COORD - PLAYER_HALF_LENGTH;
  if (
    (planned === 1 || lowCounter) &&
    samesideloss(opponent, ball.expectedLandingPointX) &&
    Math.abs(ball.x - player.x) > PLAYER_HALF_LENGTH
  ) {
    input.xDirection = 0;
    input.powerHit = 0;
    input.yDirection = 0;
  }
}
