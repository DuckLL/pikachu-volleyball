import {
  GROUND_HALF_WIDTH,
  GROUND_WIDTH,
  PLAYER_HALF_LENGTH,
  PLAYER_TOUCHING_GROUND_Y_COORD,
  NET_PILLAR_TOP_BOTTOM_Y_COORD,
  NET_PILLAR_TOP_TOP_Y_COORD,
} from './constants.js';
export const BLOCK_RANGE = 80;
export const NET_GUARD_DISTANCE = 44;
export const JUMP_SPEED = -16;
export const EARLY_SMASH_VELOCITY = -10;
export const JUMP_STEPS = 1 - 2 * JUMP_SPEED;
const DIVE_RECOVERY_STEPS = 5;
const DIVE_SPEED = -5;
const DIVE_STRIDE_GAIN = 2;
export const DIVE_STRIDES = 2 - 2 * DIVE_SPEED;

// The opponent's guard zone differs from the 80px reach of a block.
export function inAntiBlockZone(opponent) {
  return opponent.state < 3 && Math.abs(opponent.x - GROUND_HALF_WIDTH) < 144;
}

export function isNetDropPoint(point) {
  return (
    Math.abs(point.x - GROUND_HALF_WIDTH) <= 20 &&
    point.y <= NET_PILLAR_TOP_TOP_Y_COORD
  );
}

function displacement(speed, steps) {
  return (steps * (2 * speed + steps - 1)) / 2;
}

// Descending root of y + displacement(speed, steps) = ground.
function groundCrossing(player) {
  const halfStep = 0.5 - player.yVelocity;
  const height = PLAYER_TOUCHING_GROUND_Y_COORD - player.y;
  return halfStep + Math.sqrt(halfStep * halfStep + 2 * height);
}

export function stepsUntilJump(player) {
  if (player.state === 3) {
    // A dive enters recovery only after it overshoots the ground.
    return Math.floor(groundCrossing(player)) + 1 + DIVE_RECOVERY_STEPS;
  }
  if (player.state === 4) return player.lyingDownDurationLeft + 2;
  if (player.state >= 5) return Infinity;
  if (player.state === 0 || player.y === PLAYER_TOUCHING_GROUND_Y_COORD) {
    return 0;
  }
  return Math.ceil(groundCrossing(player));
}

function committedHeight(player, steps) {
  return Math.min(
    PLAYER_TOUCHING_GROUND_Y_COORD,
    player.y + displacement(player.yVelocity, steps)
  );
}

export function heightFromGround(steps) {
  return PLAYER_TOUCHING_GROUND_Y_COORD + displacement(JUMP_SPEED, steps);
}

function repeatingJumpHeight(player, steps) {
  const untilJump = stepsUntilJump(player);
  if (steps < untilJump) return committedHeight(player, steps);
  return heightFromGround((steps - untilJump) % JUMP_STEPS);
}

export function playerYpredictNow(player, frame) {
  if (player.state === 0) {
    return heightFromGround(Math.min(frame + 1, JUMP_STEPS));
  }
  return committedHeight(player, frame + 1);
}

export function isJumpLanding(player) {
  return (
    player.y === PLAYER_TOUCHING_GROUND_Y_COORD &&
    player.yVelocity === -JUMP_SPEED
  );
}

export function canCoverNet(player, x) {
  return (
    (player.state === 1 || player.state === 2) &&
    player.yVelocity > 0 &&
    player.y + player.yVelocity < PLAYER_TOUCHING_GROUND_Y_COORD &&
    Math.abs(x - GROUND_HALF_WIDTH) <= NET_GUARD_DISTANCE
  );
}

export function playerYpredictLoopJump(player, frame) {
  return repeatingJumpHeight(player, frame + 1);
}

export function sameside(player, ballX) {
  if (ballX === GROUND_HALF_WIDTH) {
    return true;
  }
  return player.isPlayer2
    ? ballX > GROUND_HALF_WIDTH
    : ballX < GROUND_HALF_WIDTH;
}
export function samesideloss(player, ballX) {
  return player.isPlayer2
    ? ballX >= GROUND_HALF_WIDTH
    : ballX < GROUND_HALF_WIDTH;
}

export function clampPlayerX(player, x) {
  const sideStart = player.isPlayer2 ? GROUND_HALF_WIDTH : 0;
  return Math.max(
    sideStart + PLAYER_HALF_LENGTH,
    Math.min(sideStart + GROUND_HALF_WIDTH - PLAYER_HALF_LENGTH, x)
  );
}

function divePositionX(player, steps) {
  const diveSteps = Math.min(steps, Math.floor(groundCrossing(player)) + 1);
  return clampPlayerX(
    player,
    player.x + 8 * player.divingDirection * diveSteps
  );
}

export function canReachX(player, ballX, steps) {
  if (!sameside(player, ballX) || ballX < 0 || ballX > GROUND_WIDTH) {
    return false;
  }
  let x = player.x;
  if (player.state === 3 || player.state === 4) {
    if (player.state === 3) x = divePositionX(player, steps);
    steps = Math.max(0, steps - stepsUntilJump(player));
  } else if (player.state >= 5) {
    steps = 0;
  }
  return Math.abs(ballX - x) <= PLAYER_HALF_LENGTH + 6 * steps;
}

// A moving shot near the hitbox edge can only step toward the ball.
export function requiredHitStep(player, ballX) {
  const gap = ballX - player.x;
  return Math.abs(gap) > PLAYER_HALF_LENGTH - 6 ? Math.sign(gap) : 0;
}

export function canHitX(player, ballX, frame, direction) {
  return canReachX(player, ballX, frame + (direction % 2 === 0 ? 0 : 1));
}

export function isBallComingFromBackForPlayer(player, xVelocity) {
  const isNegativeVelocity = xVelocity < 0;
  return isNegativeVelocity === player.isPlayer2;
}

export function isBallComingFromFrontForPlayer(player, xVelocity) {
  const isPositiveVelocity = xVelocity > 0;
  return isPositiveVelocity === player.isPlayer2;
}

export function isTargetInFrontOfOriginForPlayer(player, originX, targetX) {
  const isTargetInFront = targetX < originX;
  return isTargetInFront === player.isPlayer2;
}

export function areBallAndExpectedLandingOnSameSideOfPlayer(
  player,
  ballX,
  expectedX
) {
  const targetOnRight = expectedX > player.x;
  return targetOnRight === ballX > player.x;
}

export function canblockOtherPlayer(otherPlayer, predict, contactFrame = 0) {
  let first = true;
  for (let frame = 0; frame < predict.length; frame++) {
    if (sameside(otherPlayer, predict[frame].x)) {
      if (first) {
        if (predict[frame].y > NET_PILLAR_TOP_BOTTOM_Y_COORD) {
          return false;
        }
        first = false;
      }
      if (Math.abs(predict[frame].x - GROUND_HALF_WIDTH) > BLOCK_RANGE) {
        return false;
      }
      // A smash forecast starts one ball movement after the contact.
      if (
        cantouchOtherPlayer(
          otherPlayer,
          predict[frame],
          contactFrame + frame + 1
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

function canCoverDiveGap(point, gap, strides) {
  const first = Math.max(1, Math.ceil(gap / DIVE_STRIDE_GAIN));
  for (let age = first; age <= Math.min(DIVE_STRIDES, strides); age++) {
    const y =
      PLAYER_TOUCHING_GROUND_Y_COORD +
      Math.min(0, displacement(DIVE_SPEED, age));
    if (point.y >= y - PLAYER_HALF_LENGTH) return true;
  }
  return false;
}

export function canReachWithRunningDive(player, point, frame) {
  const gap =
    Math.abs(point.x - player.x) - PLAYER_HALF_LENGTH - 6 * (frame + 1);
  return sameside(player, point.x) && canCoverDiveGap(point, gap, frame);
}

export function canReachWithImmediateDive(player, path, direction) {
  const dive = {
    ...player,
    x: clampPlayerX(player, player.x + 6 * direction),
    state: 3,
    divingDirection: direction,
    yVelocity: DIVE_SPEED,
  };
  for (let age = 0; age <= DIVE_STRIDES && age < path.length; age++) {
    if (canTouch(dive, path[age], age)) return true;
  }
  return false;
}

export function canReturnSmash(opponent, trajectory, contactFrame = 0) {
  const recovering = opponent.state >= 3;
  const locked = recovering ? stepsUntilJump(opponent) : 0;
  const x = opponent.state === 3 ? divePositionX(opponent, locked) : opponent.x;
  // A falling player can launch a dive on the step that overshoots the ground.
  const launch =
    opponent.state === 1 || opponent.state === 2
      ? Math.floor(groundCrossing(opponent)) + 1
      : locked + 1;
  for (let i = 0; i < trajectory.length - 1; i++) {
    const point = trajectory[i];
    const frame = contactFrame + i + 1;
    if (cantouchOtherPlayer(opponent, point, frame)) return true;
    if (!sameside(opponent, point.x)) continue;

    const steps = frame + (opponent.isPlayer2 ? 1 : 0);
    const gap =
      Math.abs(point.x - x) - PLAYER_HALF_LENGTH - 6 * (steps - locked);
    if (canCoverDiveGap(point, gap, steps - launch)) return true;
  }
  return false;
}

export function pressuresDive(opponent, trajectory, contactFrame) {
  const pending = opponent.isPlayer2 ? 1 : 0;
  const back = opponent.isPlayer2 ? 1 : -1;
  const landing = Math.floor(groundCrossing(opponent));
  if (opponent.yVelocity + contactFrame + pending <= 0) return false;
  if (back * (trajectory[0].x - opponent.x) > 0) return false;
  return trajectory.some((point, i) => {
    if (
      i === trajectory.length - 1 ||
      point.y < PLAYER_TOUCHING_GROUND_Y_COORD - PLAYER_HALF_LENGTH
    )
      return false;
    if (back * (point.x - GROUND_HALF_WIDTH) <= GROUND_HALF_WIDTH / 2)
      return false;
    const chase = i + 1 + pending;
    const beyondRun =
      back * (point.x - opponent.x) - PLAYER_HALF_LENGTH - 6 * chase;
    const diveSteps = Math.min(
      DIVE_STRIDES,
      contactFrame + chase - landing - 1
    );
    const extraDiveReach = DIVE_STRIDE_GAIN * diveSteps;
    const oneDiveStep = 8;
    return (
      diveSteps > 0 &&
      beyondRun > 0 &&
      beyondRun <= extraDiveReach + oneDiveStep
    );
  });
}

export function cantouchSelf(player, point, frame) {
  return canTouch(player, point, frame + 1);
}
export function cantouchOtherPlayer(player, point, frame) {
  // P1 has already moved when P2 makes a decision.
  return canTouch(player, point, frame + (player.isPlayer2 ? 1 : 0));
}
function canTouch(player, point, steps) {
  if (!canReachX(player, point.x, steps)) return false;
  const untilJump = stepsUntilJump(player);
  if (steps < untilJump) {
    return (
      Math.abs(point.y - committedHeight(player, steps)) <= PLAYER_HALF_LENGTH
    );
  }
  // Waiting before takeoff covers every height from standing to the
  // highest reachable point because consecutive jump hitboxes overlap.
  const rising = Math.min(-JUMP_SPEED, steps - untilJump);
  return (
    point.y >= heightFromGround(rising) - PLAYER_HALF_LENGTH &&
    point.y <= PLAYER_TOUCHING_GROUND_Y_COORD + PLAYER_HALF_LENGTH
  );
}

export function cancatch(player, ball) {
  for (let frame = 0; frame < ball.path.length; frame++) {
    const copyball = ball.path[frame];
    if (
      copyball.y >= PLAYER_TOUCHING_GROUND_Y_COORD - PLAYER_HALF_LENGTH &&
      canReachX(player, copyball.x, frame + 1)
    ) {
      return true;
    }
  }
  return false;
}
