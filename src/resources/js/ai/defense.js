import { canPlayThunder } from './route.js';
import { capability, delay, defense } from '../ui.js';
import {
  GROUND_HALF_WIDTH,
  NET_PILLAR_TOP_TOP_Y_COORD,
  PLAYER_HALF_LENGTH,
  PLAYER_TOUCHING_GROUND_Y_COORD,
} from './constants.js';
import {
  BLOCK_RANGE,
  DIVE_STRIDES,
  NET_GUARD_DISTANCE,
  isJumpLanding,
  heightFromGround,
  isBallComingFromFrontForPlayer,
  isTargetInFrontOfOriginForPlayer,
  sameside,
  samesideloss,
  isBallComingFromBackForPlayer,
  clampPlayerX,
  canReachX,
  canHitX,
  canReturnSmash,
  canReachWithImmediateDive,
  canReachWithRunningDive,
  cantouchSelf,
  cantouchOtherPlayer,
  playerYpredictNow,
  playerYpredictLoopJump,
  cancatch,
  areBallAndExpectedLandingOnSameSideOfPlayer,
} from './prediction.js';

export function opponentCanChangePath(player, ball, theOtherPlayer) {
  let mayChange = false;
  let continuousTouch = true;
  for (let frame = 0; frame < ball.path.length; frame++) {
    const copyball = ball.path[frame];
    if (
      !sameside(theOtherPlayer, copyball.x) &&
      cantouchSelf(player, copyball, frame)
    ) {
      break;
    }
    if (cantouchOtherPlayer(theOtherPlayer, copyball, frame)) {
      mayChange = true;
      if (
        theOtherPlayer.isCollisionWithBallHappened &&
        theOtherPlayer.state === 2 &&
        continuousTouch
      ) {
        mayChange = false;
      }
    } else {
      continuousTouch = false;
    }
  }

  return mayChange;
}

function urgentBlockTarget(player, opponent, contact, frame) {
  if (defense !== 4 || !capability.fancy || !capability.block) return null;
  if (player.state !== 0 || player.isCollisionWithBallHappened) return null;
  if (player.attack.approach || player.attack.frontFrames > 0) return null;
  if (Math.abs(player.x - GROUND_HALF_WIDTH) > BLOCK_RANGE) return null;

  const opponentSteps = frame + (opponent.isPlayer2 ? 1 : 0);
  const canSmash =
    opponent.state === 2 || (opponent.state === 1 && opponentSteps > 0);
  if (!canSmash) return null;
  const opponentY = playerYpredictNow(opponent, opponentSteps - 1);
  if (opponentY >= PLAYER_TOUCHING_GROUND_Y_COORD) return null;
  if (contact.y >= NET_PILLAR_TOP_TOP_Y_COORD || sameside(player, contact.x))
    return null;
  if (Math.abs(contact.x - GROUND_HALF_WIDTH) > PLAYER_HALF_LENGTH) return null;
  if (!canReachX(opponent, contact.x, 0)) return null;

  const shotSpeed = Math.abs(contact.predict[3][0].xVelocity);
  const stepsUntilHit = frame + 1;
  const maxJumpStepsAtHit = Math.floor(BLOCK_RANGE / shotSpeed) + 1;
  if (stepsUntilHit > maxJumpStepsAtHit) return null;

  const shots = [];
  for (const direction of [3, 5, 2, 4]) {
    const shot = contact.predict[direction];
    const moving = direction % 2 === 1;
    if (moving) {
      const entry = shot.find((point) => sameside(player, point.x));
      if (entry?.x === GROUND_HALF_WIDTH) return null;
    }
    if (samesideloss(player, shot[shot.length - 1].x))
      shots.push({ shot, moving });
  }
  let mostFastBlocks = 0;
  let best;
  for (
    let jumpStepsAtHit = maxJumpStepsAtHit;
    jumpStepsAtHit >= 0;
    jumpStepsAtHit--
  ) {
    const option = blockCoverage(player, shots, stepsUntilHit, jumpStepsAtHit);
    if (option.fastBlocks >= mostFastBlocks) {
      mostFastBlocks = option.fastBlocks;
      best = option;
    } else if (option.reachable > best.reachable) {
      best = option;
    }
  }
  if (best.jumpStepsAtHit !== stepsUntilHit || best.targetX === null)
    return null;

  const { targetX, minX, maxX } = best;
  const coversAll = (x) => minX <= x && x <= maxX;
  const gap = targetX - player.x;
  const step = Math.abs(gap) > 3 ? Math.sign(gap) : 0;
  if (coversAll(clampPlayerX(player, player.x + 6 * step))) return targetX;
  if (coversAll(player.x)) return player.x;
  const towardNetX = player.x + (player.isPlayer2 ? -6 : 6);
  return coversAll(clampPlayerX(player, towardNetX)) ? towardNetX : targetX;
}

function blockCoverage(player, shots, stepsUntilHit, jumpStepsAtHit) {
  let reachable = 0;
  let fastBlocks = 0;
  let targetX = null;
  let minX = -Infinity;
  let maxX = Infinity;
  for (const { shot, moving } of shots) {
    for (let i = 0; i < shot.length - 1; i++) {
      const point = shot[i];
      if (!isBallComingFromFrontForPlayer(player, point.xVelocity)) break;
      const framesAfterHit = i + 1;
      const towardNet = isTargetInFrontOfOriginForPlayer(
        player,
        player.x,
        point.x
      );
      const moveSteps = framesAfterHit + (towardNet ? stepsUntilHit : 0);
      if (!canReachX(player, point.x, moveSteps)) continue;
      const jumpY = heightFromGround(jumpStepsAtHit + framesAfterHit);
      if (Math.abs(jumpY - point.y) > PLAYER_HALF_LENGTH) continue;
      reachable++;
      if (moving && Math.abs(point.x - GROUND_HALF_WIDTH) <= BLOCK_RANGE)
        fastBlocks++;
      targetX ??= point.x;
      if (jumpStepsAtHit === stepsUntilHit) {
        const reach =
          PLAYER_HALF_LENGTH + 6 * (moveSteps - (towardNet ? 1 : 0));
        minX = Math.max(minX, point.x - reach);
        maxX = Math.min(maxX, point.x + reach);
      }
      break;
    }
  }
  return { reachable, fastBlocks, targetX, jumpStepsAtHit, minX, maxX };
}

export function defendAgainstHit(player, ball, theOtherPlayer, userInput) {
  player.cooldown = 0;
  if (
    capability.jump &&
    theOtherPlayer.yVelocity === -10 &&
    theOtherPlayer.state === 1
  ) {
    userInput.yDirection = -1;
    return GROUND_HALF_WIDTH;
  }

  const side = player.isPlayer2 ? 1 : -1;
  const distance = Math.abs(theOtherPlayer.x - GROUND_HALF_WIDTH);
  if (defense === 0) return GROUND_HALF_WIDTH + side * 108;
  if (defense === 1)
    return (GROUND_HALF_WIDTH + side * (54 + distance / 2)) | 0;
  if (defense === 2) return GROUND_HALF_WIDTH + side * distance;

  let shortestLength = 1000;
  let targetX = ball.expectedLandingPointX;
  let shortestDirection = 4;
  let strikeFrame = -1;

  let continuousTouch = true;
  for (let frame = 0; frame < ball.path.length && frame < 32; frame++) {
    const copyball = ball.path[frame];
    if (cantouchOtherPlayer(theOtherPlayer, copyball, frame)) {
      if (
        theOtherPlayer.isCollisionWithBallHappened &&
        theOtherPlayer.state === 2 &&
        continuousTouch
      ) {
        continue;
      }
      for (let direct = 0; direct < 6; direct++) {
        const predict = copyball.predict[direct];
        if (
          direct > 3 &&
          predict.length > 3 &&
          predict[3].yVelocity < 3 &&
          sameside(theOtherPlayer, predict[1].x) &&
          (!player.isPlayer2 ||
            canPlayThunder(theOtherPlayer, ball.path, frame, direct))
        ) {
          return GROUND_HALF_WIDTH;
        }
        if (sameside(player, predict[predict.length - 1].x)) {
          if (predict.length < shortestLength) {
            shortestLength = predict.length;
            targetX = predict[predict.length - 1].x;
            shortestDirection = direct;
          }
          if (predict.length === shortestLength) {
            targetX = ((targetX + predict[predict.length - 1].x) / 2) | 0;
            if (direct === 0 || direct === 3) {
              shortestDirection = direct;
            }
          }
        }
      }
      if (
        theOtherPlayer.state > 0 &&
        !theOtherPlayer.isCollisionWithBallHappened
      ) {
        const blockX = urgentBlockTarget(
          player,
          theOtherPlayer,
          copyball,
          frame
        );
        if (blockX !== null) {
          userInput.yDirection = -1;
          return blockX;
        }
        const steps = frame + (theOtherPlayer.isPlayer2 ? 1 : 0);
        if (
          theOtherPlayer.state <= 2 &&
          (steps > 0 || theOtherPlayer.state === 2) &&
          side * (copyball.x - GROUND_HALF_WIDTH) < 0 &&
          playerYpredictNow(theOtherPlayer, steps - 1) <
            PLAYER_TOUCHING_GROUND_Y_COORD
        )
          strikeFrame = frame;
        break;
      }
    } else {
      continuousTouch = false;
    }
  }

  if (
    defense === 4 &&
    Math.abs(targetX - GROUND_HALF_WIDTH) > NET_GUARD_DISTANCE &&
    (player.state === 0 ||
      !(
        (shortestDirection === 0 || shortestDirection === 3) &&
        player.yVelocity < 0 &&
        Math.abs(targetX - GROUND_HALF_WIDTH) >
          GROUND_HALF_WIDTH - PLAYER_HALF_LENGTH
      ))
  ) {
    targetX = GROUND_HALF_WIDTH + side * NET_GUARD_DISTANCE;
  }

  if (
    strikeFrame < 0 ||
    defense !== 4 ||
    !capability.diving ||
    Number(delay) !== 0 ||
    player.state < 1 ||
    player.state > 2 ||
    player.isCollisionWithBallHappened ||
    side * (ball.x - GROUND_HALF_WIDTH) >= 0 ||
    player.y + player.yVelocity >= PLAYER_TOUCHING_GROUND_Y_COORD ||
    side * (targetX - player.x) > 3
  )
    return targetX;

  return coverDeepFlat(
    player,
    ball.path[strikeFrame],
    theOtherPlayer,
    strikeFrame,
    targetX
  );
}

function coverDeepFlat(player, contact, opponent, frame, targetX) {
  const back = player.isPlayer2 ? 1 : -1;
  const shots = contact.predict;
  const flat = shots[3];
  if (
    back * (flat[flat.length - 1].x - GROUND_HALF_WIDTH) <
    GROUND_HALF_WIDTH / 2
  )
    return targetX;

  const step = back * (targetX - player.x) < -3 ? -1 : 0;
  const afterStep = (dx) => ({
    ...player,
    x: clampPlayerX(player, player.x + back * 6 * dx),
    y: player.y + player.yVelocity,
    yVelocity: player.yVelocity + 1,
  });
  const contactFrameAfterStep = frame - (player.isPlayer2 ? 1 : 0);
  const reaches = (position, shot) =>
    canReturnSmash(position, shot, contactFrameAfterStep);
  const usual = afterStep(step);
  // A dive saves the flat but can leave the net open during recovery.
  const canWalk = (position) =>
    flat
      .slice(0, -1)
      .some(
        (point, t) =>
          point.y >= PLAYER_TOUCHING_GROUND_Y_COORD - PLAYER_HALF_LENGTH &&
          canReachX(position, point.x, t + frame + 1)
      );
  const usualReach = reaches(usual, flat);
  const preferWalk = capability.unbeaten && player.yVelocity >= 0 && usualReach;
  if (usualReach && (!preferWalk || canWalk(usual))) return targetX;
  const mustMove =
    opponent.isPlayer2 && !canHitX(opponent, contact.x, frame, 4);
  const spikes = (mustMove ? [shots[5]] : [shots[4], shots[5]]).filter(
    (shot) =>
      samesideloss(player, shot[shot.length - 1].x) && reaches(usual, shot)
  );
  for (let dx = step + 1; dx <= 1; dx++) {
    const cover = afterStep(dx);
    if (
      reaches(cover, flat) &&
      (!preferWalk || canWalk(cover)) &&
      spikes.every((shot) => reaches(cover, shot))
    )
      return cover.x;
  }
  return targetX;
}

export function trackBall(player, ball, userInput) {
  let movementX = player.x;
  player.cooldown += 1;
  if (player.cooldown > delay) {
    movementX = ball.expectedLandingPointX;
  }

  if (ball.path.length > 24) {
    movementX =
      ball.expectedLandingPointX +
      (player.isPlayer2 ? -6 : 6) * (ball.path.length - 24);
  }
  if (
    player.state > 0 &&
    player.yVelocity < 17 &&
    !isJumpLanding(player) &&
    !player.isCollisionWithBallHappened
  ) {
    for (let frame = 0; frame < ball.path.length; frame++) {
      const copyball = ball.path[frame];
      if (
        canReachX(player, copyball.x, frame + 1) &&
        Math.abs(playerYpredictNow(player, frame) - copyball.y) <=
          PLAYER_HALF_LENGTH
      ) {
        movementX = copyball.x;
        break;
      }
    }
  }
  if (ball.yVelocity > 60 && ball.y < 244 - 32) {
    movementX = GROUND_HALF_WIDTH;
    userInput.yDirection = -1;
  }

  return movementX;
}

// A new hit needs one full frame outside the previous collision.
export function releaseDirection(player, ball, plannedDirection) {
  const { attack } = player;
  if (
    !player.isCollisionWithBallHappened ||
    player.state < 1 ||
    player.state > 2 ||
    !canReachX(player, ball.x, 1)
  ) {
    return plannedDirection;
  }
  const back = player.isPlayer2 ? 1 : -1;
  const followUp = attack.framesUntilSecondHit >= 0;
  const due = followUp ? attack.framesUntilSecondHit : attack.framesUntilHit;
  if (due >= 0) {
    if (due === 0 || !ball.path[due]) return plannedDirection;
    const predictY = attack.secondJump
      ? playerYpredictLoopJump
      : playerYpredictNow;
    const before = ball.path[due - 1];
    const contact = ball.path[due];
    if (Math.abs(predictY(player, due - 1) - before.y) > PLAYER_HALF_LENGTH) {
      return plannedDirection;
    }
    // Let the approach run until waiting one more frame would miss the release.
    for (let steps = 0; steps <= due; steps++) {
      for (const direction of [back, -back]) {
        const x = clampPlayerX(player, player.x + 6 * steps * direction);
        if (
          Math.abs(x - before.x) > PLAYER_HALF_LENGTH &&
          Math.abs(x - contact.x) <= PLAYER_HALF_LENGTH + 6
        ) {
          if (steps === due) return direction;
          if (followUp && due > 1) return plannedDirection;
          if (steps === 0) return 0;
          return plannedDirection === direction ? direction : 0;
        }
      }
    }
    return plannedDirection;
  }

  // Keep carrying a ball from behind until the down smash can cross the net,
  // provided waiting still leaves a chance to separate and hit again.
  if (
    ball.xVelocity !== 0 &&
    isBallComingFromBackForPlayer(player, ball.xVelocity) &&
    ball.yVelocity < 13 &&
    ball.path.length > 1
  ) {
    const smash = ball.path[1].predict[5];
    if (smash.length >= 10 || samesideloss(player, smash[smash.length - 1].x)) {
      const offset = ball.x + back * (PLAYER_HALF_LENGTH - 3) - player.x;
      const hold = Math.abs(offset) > 3 ? Math.sign(offset) : 0;
      const x = clampPlayerX(player, player.x + 6 * hold);
      if (
        Math.abs(x - ball.x) <= PLAYER_HALF_LENGTH &&
        Math.abs(playerYpredictNow(player, 0) - ball.y) <= PLAYER_HALF_LENGTH &&
        findRelease(player, ball.path, x, 1) !== null
      )
        return hold;
    }
  }
  return findRelease(player, ball.path, player.x, 0) ?? plannedDirection;
}

function findRelease(player, path, startX, startFrame) {
  const back = player.isPlayer2 ? 1 : -1;
  let earliest = path.length;
  let move = null;
  for (const direction of [0, back, -back]) {
    let x = startX;
    let separated = false;
    for (let frame = startFrame; frame < earliest; frame++) {
      const point = path[frame];
      const y = playerYpredictNow(player, frame);
      if (
        y === PLAYER_TOUCHING_GROUND_Y_COORD ||
        Math.abs(point.y - y) > PLAYER_HALF_LENGTH
      )
        break;
      if (separated) {
        if (
          sameside(player, point.x) &&
          Math.abs(point.x - x) <= PLAYER_HALF_LENGTH + 6
        ) {
          earliest = frame;
          move = direction;
          break;
        }
        x = clampPlayerX(player, x + 6 * Math.sign(point.x - x));
      } else {
        x = clampPlayerX(player, x + 6 * direction);
        separated = Math.abs(point.x - x) > PLAYER_HALF_LENGTH;
      }
    }
  }
  return move;
}

function canReceiveOnFoot(player, ball) {
  return (
    canReachX(player, ball.expectedLandingPointX, ball.path.length) ||
    cancatch(player, ball)
  );
}

export function receiverAtLanding(player, ball, input) {
  const { attack } = player;
  if (
    !isJumpLanding(player) ||
    (player.state !== 1 && player.state !== 2) ||
    player.isCollisionWithBallHappened ||
    attack.approach ||
    attack.framesUntilHit >= 0 ||
    attack.framesUntilSecondHit >= 0 ||
    attack.frontFrames > 0 ||
    input.yDirection ||
    input.powerHit ||
    !ball.isPowerHit ||
    !isBallComingFromFrontForPlayer(player, ball.xVelocity) ||
    !samesideloss(player, ball.expectedLandingPointX) ||
    canReceiveOnFoot(player, ball)
  )
    return player;
  const jumper = { ...player, state: 0, yVelocity: 0 };
  if (
    !ball.path.some(
      (p, t) =>
        canReachX(player, p.x, t + 1) &&
        Math.abs(playerYpredictNow(jumper, t) - p.y) <= PLAYER_HALF_LENGTH
    )
  )
    return player;
  if (ball.path.some((p, t) => canReachWithRunningDive(player, p, t)))
    return player;
  return jumper;
}

function canSaveByDivingNow(player, ball, targetX) {
  return (
    player.state === 0 &&
    !player.isCollisionWithBallHappened &&
    player.attack.frontFrames <= 0 &&
    Math.abs(targetX - player.x) > 3 &&
    !ball.path.some((p, t) => cantouchSelf(player, p, t)) &&
    canReachWithImmediateDive(player, ball.path, Math.sign(targetX - player.x))
  );
}

export function shouldDive(player, ball, targetX) {
  const { attack } = player;
  if (
    !capability.diving ||
    player.state >= 3 ||
    attack.framesUntilHit >= 0 ||
    attack.framesUntilSecondHit >= 0 ||
    !sameside(player, ball.expectedLandingPointX) ||
    canReceiveOnFoot(player, ball)
  )
    return false;

  if (
    areBallAndExpectedLandingOnSameSideOfPlayer(
      player,
      ball.x,
      ball.expectedLandingPointX
    )
  )
    return (
      ball.path.length < DIVE_STRIDES ||
      canSaveByDivingNow(player, ball, targetX)
    );

  // Before the ball passes, commit only if one more walking step loses the save.
  if (!canSaveByDivingNow(player, ball, targetX)) return false;
  const direction = Math.sign(targetX - player.x);
  const afterStep = {
    ...player,
    x: clampPlayerX(player, player.x + 6 * direction),
  };
  return !canReachWithImmediateDive(afterStep, ball.path.slice(1), direction);
}
