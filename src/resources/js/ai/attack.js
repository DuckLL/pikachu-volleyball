import {
  planTouch,
  viableSetFinish,
  acceptOptionalAttack,
  canPlayEarlyFlat,
} from './setup.js';
import { findRoute, walkingRetouchFrame } from './route.js';
import { predictSmash, predictTouch } from './trajectory.js';
import { true_rand } from '../rand.js';
import { capability, delay } from '../ui.js';
import {
  GROUND_HALF_WIDTH,
  NET_PILLAR_TOP_BOTTOM_Y_COORD,
  NET_PILLAR_TOP_TOP_Y_COORD,
  PLAYER_HALF_LENGTH,
  PLAYER_LENGTH,
  PLAYER_TOUCHING_GROUND_Y_COORD,
} from './constants.js';
import { scoreAirCombo, planRearCombo } from './fancy.js';
import {
  BLOCK_RANGE,
  EARLY_SMASH_VELOCITY,
  JUMP_SPEED,
  inAntiBlockZone,
  canblockOtherPlayer,
  canHitX,
  canCoverNet,
  isJumpLanding,
  clampPlayerX,
  canReachX,
  canReturnSmash,
  cantouchOtherPlayer,
  cantouchSelf,
  requiredHitStep,
  cancatch,
  isBallComingFromBackForPlayer,
  isBallComingFromFrontForPlayer,
  playerYpredictNow,
  playerYpredictLoopJump,
  pressuresDive,
  sameside,
  samesideloss,
} from './prediction.js';

const FRONT_COURT_LIMIT = 50;
const MID_COURT_LIMIT = 144;
const NET_BLOCK_RISK = 2;
const LOW_COUNTER_MAX_Y = PLAYER_TOUCHING_GROUND_Y_COORD - PLAYER_HALF_LENGTH;

function smashContactRisk(opponent, trajectory, contactFrame) {
  let reachable = false;
  // The forecast begins one ball movement after contact and ends at landing.
  for (let index = 0; index < trajectory.length - 1; index++) {
    const point = trajectory[index];
    if (!cantouchOtherPlayer(opponent, point, contactFrame + index + 1)) {
      continue;
    }
    reachable = true;
    if (
      Math.abs(point.x - GROUND_HALF_WIDTH) <= BLOCK_RANGE &&
      point.y <= NET_PILLAR_TOP_BOTTOM_Y_COORD
    ) {
      return NET_BLOCK_RISK;
    }
  }
  return reachable ? 1 : 0;
}

function winsSmashTie(
  opponent,
  trajectory,
  previousTrajectory,
  randomTie,
  contactFrame = 0,
  previousContactFrame = contactFrame
) {
  if (!previousTrajectory) return randomTie;
  const landingX = trajectory[trajectory.length - 1].x;
  const previousLandingX = previousTrajectory[previousTrajectory.length - 1].x;
  const landsOnOpponent = samesideloss(opponent, landingX);
  if (landsOnOpponent !== samesideloss(opponent, previousLandingX)) {
    return landsOnOpponent;
  }
  const risk = smashContactRisk(opponent, trajectory, contactFrame);
  const previousRisk = smashContactRisk(
    opponent,
    previousTrajectory,
    previousContactFrame
  );
  if (risk !== previousRisk) return risk < previousRisk;

  const distance = Math.abs(landingX - opponent.x);
  const previousDistance = Math.abs(previousLandingX - opponent.x);
  return distance === previousDistance
    ? randomTie
    : distance > previousDistance;
}

export function planAttack(player, ball, theOtherPlayer, userInput) {
  const { attack } = player;
  if (
    player.cooldown <= delay ||
    player.state >= 3 ||
    attack.framesUntilHit === 0 ||
    attack.approach?.waitForContact
  ) {
    return;
  }
  if (
    attack.framesUntilSecondHit >= 0 &&
    player.state !== 0 &&
    player.yVelocity !== 16
  ) {
    return;
  }

  const inReach =
    !player.isCollisionWithBallHappened &&
    canReachX(player, ball.x, attack.approach ? 0 : 1) &&
    Math.abs(playerYpredictNow(player, 0) - ball.y) <= PLAYER_HALF_LENGTH;
  if (
    inReach &&
    player.state > 0 &&
    player.yVelocity < 17 &&
    !isJumpLanding(player)
  ) {
    const contact = ball.path[0];
    const score = scoreAirCombo(player, contact, theOtherPlayer, 0, 100, 0);
    chooseAirSmash(player, ball, contact, theOtherPlayer, score);
    if (attack.framesUntilHit === 0) attack.approach = null;
  }
  if (attack.framesUntilHit >= 0) return;
  if (inReach && player.state === 0) {
    planImmediateGroundAttack(player, ball, theOtherPlayer, userInput);
  } else {
    planUpcomingAttack(player, ball, theOtherPlayer, userInput);
  }
}

function chooseAirSmash(
  player,
  ball,
  contact,
  theOtherPlayer,
  bestScore,
  allowOwnSide = player.state === 2
) {
  let bestTrajectory;
  if (bestScore > -1 && !(player.state === 1 && player.yVelocity === 16)) {
    for (let direction = 0; direction < 6; direction++) {
      if (!canHitX(player, ball.x, 0, direction)) {
        continue;
      }
      const trajectory = contact.predict[direction];
      if (
        direction === 3 &&
        avoidFlatShot(player, theOtherPlayer, trajectory, 0)
      )
        continue;
      if (
        (samesideloss(theOtherPlayer, trajectory[trajectory.length - 1].x) ||
          (allowOwnSide && trajectory.length > 20)) &&
        (trajectory.length < bestScore ||
          (trajectory.length === bestScore &&
            winsSmashTie(theOtherPlayer, trajectory, bestTrajectory, false)))
      ) {
        bestScore = trajectory.length;
        bestTrajectory = trajectory;
        player.attack.framesUntilHit = 0;
        player.attack.targetX = contact.x;
        player.attack.direction = direction;
      }
    }
  }

  if (
    allowOwnSide &&
    bestScore > -1 &&
    contact.predict.every((path) => sameside(player, path[path.length - 1].x))
  ) {
    player.attack.framesUntilHit = 0;
    player.attack.targetX = contact.x;
    player.attack.direction = 1;
  }
}

function planImmediateGroundAttack(player, ball, theOtherPlayer, userInput) {
  const contact = ball.path[0];
  let bestScore = scoreAirCombo(
    player,
    contact,
    theOtherPlayer,
    0,
    100,
    0,
    true_rand,
    'ground'
  );
  if (bestScore < 0) userInput.yDirection = -1;
  let bestTrajectory;

  if (
    player.attack.framesUntilSecondHit < 0 &&
    bestScore > -1 &&
    sameside(player, ball.expectedLandingPointX) &&
    !canReachX(player, ball.expectedLandingPointX, ball.path.length) &&
    !cancatch(player, ball)
  ) {
    for (let direction = 0; direction < 2; direction++) {
      if (!canHitX(player, ball.x, 0, direction)) {
        continue;
      }
      const trajectory = contact.predict[direction];
      if (
        (samesideloss(theOtherPlayer, trajectory[trajectory.length - 1].x) ||
          trajectory.length > 20) &&
        (trajectory.length < bestScore ||
          (trajectory.length === bestScore &&
            winsSmashTie(
              theOtherPlayer,
              trajectory,
              bestTrajectory,
              true_rand() % 2 < 1
            )))
      ) {
        bestScore = trajectory.length;
        bestTrajectory = trajectory;
        player.attack.framesUntilHit = 0;
        player.attack.targetX = contact.x;
        player.attack.direction = direction;
        userInput.yDirection = -1;
      }
    }
  }
}

function planUpcomingAttack(player, ball, theOtherPlayer, userInput) {
  let bestScore = 100;
  const trial = { ...player, attack: { ...player.attack } };

  for (let frame = 1; frame < ball.path.length && frame < 33; frame++) {
    const contact = ball.path[frame];
    const approach = approachAt(player, ball, contact, frame);
    if (!approach) continue;
    bestScore = scoreContact(
      trial,
      ball,
      theOtherPlayer,
      frame,
      approach,
      bestScore
    );
    if (trial.attack.framesUntilHit === frame) {
      trial.attack.approach = approach;
    }
  }
  const plan = trial.attack;
  if (!plan.approach) {
    const frame = firstCounterFrame(player, ball, theOtherPlayer, userInput);
    if (frame < 1) return;
    plan.approach = { counter: true };
    plan.framesUntilHit = frame;
    plan.targetX = ball.path[frame].x;
  }
  Object.assign(player.attack, {
    approach: {
      ...plan.approach,
      waitForContact:
        plan.approach.counter ||
        plan.fancy ||
        player.isCollisionWithBallHappened,
      holdingBall: player.isCollisionWithBallHappened,
    },
    framesUntilHit: plan.framesUntilHit,
    targetX: plan.targetX,
    frontFrames: plan.frontFrames,
    direction: null,
    secondTargetX: 0,
    framesUntilSecondHit: -1,
    secondJump: false,
    juke: false,
    fancy: false,
  });
  userInput.yDirection = -1;
}

function firstCounterFrame(player, ball, opponent, userInput) {
  const { attack } = player;
  if (
    !capability.fancy ||
    player.state !== 0 ||
    player.isCollisionWithBallHappened ||
    attack.framesUntilSecondHit >= 0 ||
    attack.frontFrames > 0 ||
    attack.juke ||
    userInput.powerHit ||
    userInput.yDirection ||
    !ball.isPowerHit ||
    !isBallComingFromFrontForPlayer(player, ball.xVelocity) ||
    !samesideloss(player, ball.expectedLandingPointX) ||
    !cancatch(player, ball)
  )
    return -1;
  const frame = ball.path.findIndex(
    (point, t) =>
      canReachX(player, point.x, t + 1) &&
      Math.abs(playerYpredictNow(player, t) - point.y) <= PLAYER_HALF_LENGTH
  );
  if (frame < 1 || counterShot(player, ball, opponent, frame) === null)
    return -1;
  return frame;
}

function counterShot(player, ball, opponent, frame) {
  const point = ball.path[frame];
  if (
    !ball.isPowerHit ||
    !isBallComingFromFrontForPlayer(player, point.xVelocity) ||
    point.x === GROUND_HALF_WIDTH ||
    opponent.state < 1 ||
    opponent.state > 2 ||
    playerYpredictNow(player, frame) >= PLAYER_TOUCHING_GROUND_Y_COORD ||
    playerYpredictNow(opponent, frame + (opponent.isPlayer2 ? 1 : 0) - 1) >=
      PLAYER_TOUCHING_GROUND_Y_COORD ||
    (!capability.block && Math.abs(point.x - GROUND_HALF_WIDTH) < 72)
  )
    return null;
  const opponentYAtDecision = playerYpredictNow(opponent, frame - 1);
  for (const direction of [5, 4, 3]) {
    if (!canHitX(player, point.x, frame, direction)) continue;
    const shot = point.predict[direction];
    if (
      !viableSetFinish(player, opponent, shot, frame) ||
      (direction === 3 &&
        avoidFlatShot(player, opponent, shot, frame, opponentYAtDecision))
    )
      continue;
    if (!canReturnSmash(opponent, shot, frame)) return direction;
    if (
      direction === 3 &&
      pressuresDive(opponent, shot, frame) &&
      !canblockOtherPlayer(opponent, shot, frame) &&
      (frame === 0 || acceptOptionalAttack(player, ball))
    )
      return direction;
  }
  return null;
}

function approachAt(player, ball, contact, frame) {
  const y = playerYpredictNow(player, frame);
  if (y === 244 || !canReachX(player, contact.x, frame + 1)) {
    return null;
  }
  const withinReach = Math.abs(y - contact.y) <= PLAYER_HALF_LENGTH;
  const rear =
    withinReach &&
    Math.abs(ball.x - GROUND_HALF_WIDTH) >
      Math.abs(player.x - GROUND_HALF_WIDTH) &&
    sameside(player, ball.x) &&
    (contact.xVelocity === 0 ||
      isBallComingFromBackForPlayer(player, contact.xVelocity));
  const front =
    frame > 20 &&
    Math.abs(contact.x - GROUND_HALF_WIDTH) < 61 &&
    (contact.xVelocity === 0 ||
      isBallComingFromFrontForPlayer(player, contact.xVelocity) ||
      (ball.y >= 244 - 16 - PLAYER_HALF_LENGTH &&
        ball.yVelocity > -17 &&
        isBallComingFromBackForPlayer(player, ball.xVelocity) &&
        player.isCollisionWithBallHappened)) &&
    Math.abs(y + PLAYER_HALF_LENGTH / 4 - contact.y) <= PLAYER_HALF_LENGTH / 2;
  const entering =
    withinReach &&
    Math.abs(playerYpredictNow(player, frame - 1) - ball.path[frame - 1].y) >
      PLAYER_HALF_LENGTH;
  if (!rear && !front && !entering) return null;
  return {
    rear,
    front,
    entering,
    runUpFrames: frame,
    fromGround: player.state === 0,
    rearRolls: [],
    comboRolls: [],
    singleRolls: [],
  };
}

// Reassessing a path at contact must not require a second lucky roll.
function reuseRolls(samples) {
  let index = 0;
  return () => {
    if (index === samples.length) samples.push(true_rand());
    return samples[index++];
  };
}

function scoreContact(
  player,
  ball,
  theOtherPlayer,
  framesUntilContact,
  approach,
  bestScore
) {
  const contact = ball.path[framesUntilContact];
  if (approach.rear) {
    bestScore = planRearCombo(
      player,
      contact,
      framesUntilContact,
      bestScore,
      approach.runUpFrames,
      reuseRolls(approach.rearRolls)
    );
  }
  if (approach.front) {
    for (let direction = 3; direction < 6; direction += 2) {
      const trajectory = contact.predict[direction];
      if (
        samesideloss(theOtherPlayer, trajectory[trajectory.length - 1].x) &&
        (trajectory.length <= bestScore ||
          (trajectory.length - 1000 === bestScore &&
            player.attack.fancy &&
            player.attack.framesUntilSecondHit === -1 &&
            winsSmashTie(
              theOtherPlayer,
              trajectory,
              plannedTrajectory(ball, player.attack),
              false,
              framesUntilContact,
              player.attack.framesUntilHit
            )))
      ) {
        bestScore = trajectory.length - 1000;
        player.attack.framesUntilHit = framesUntilContact;
        const shift = player.isPlayer2
          ? PLAYER_HALF_LENGTH + 5
          : -PLAYER_HALF_LENGTH - 5;
        player.attack.targetX = contact.x + shift;
        player.attack.direction = direction;
        player.attack.fancy = true;
        player.attack.framesUntilSecondHit = -1;
      }
    }
  }
  if (approach.entering) {
    bestScore = scoreAirCombo(
      player,
      contact,
      theOtherPlayer,
      framesUntilContact,
      bestScore,
      approach.runUpFrames,
      reuseRolls(approach.comboRolls)
    );
    if (bestScore > -1) {
      return planUpcomingSingleHit(
        player,
        ball,
        contact,
        theOtherPlayer,
        framesUntilContact,
        bestScore,
        approach
      );
    }
  }
  return bestScore;
}

function plannedTrajectory(ball, attack) {
  return ball.path[attack.framesUntilHit]?.predict[attack.direction];
}

function canCounterBeforeDescent(opponent, trajectory, velocity, frame = 0) {
  if (velocity < EARLY_SMASH_VELOCITY) return false;
  const steps = Math.min(-velocity, trajectory.length - 1);
  for (let t = 1; t <= steps; t++) {
    const point = trajectory[t - 1];
    if (point.y > NET_PILLAR_TOP_TOP_Y_COORD) break;
    if (cantouchOtherPlayer(opponent, point, frame + t)) return true;
  }
  return false;
}

// Do not start a run-up for a flat shot that anti-block would replace.
function avoidFlatShot(
  player,
  opponent,
  trajectory,
  frame,
  opponentY = opponent.y
) {
  if (!capability.anti_block || !inAntiBlockZone(opponent)) return false;
  const velocity = (player.state === 0 ? JUMP_SPEED : player.yVelocity) + frame;
  return (
    velocity < 0 &&
    ((velocity < EARLY_SMASH_VELOCITY && opponentY >= 228) ||
      canblockOtherPlayer(opponent, trajectory, frame) ||
      canCounterBeforeDescent(opponent, trajectory, velocity, frame))
  );
}

function planUpcomingSingleHit(
  player,
  ball,
  contact,
  theOtherPlayer,
  framesUntilContact,
  bestScore,
  approach
) {
  const roll = reuseRolls(approach.singleRolls);
  const winsTie = (trajectory) =>
    winsSmashTie(
      theOtherPlayer,
      trajectory,
      plannedTrajectory(ball, player.attack),
      roll() % 2 < 1,
      framesUntilContact,
      player.attack.framesUntilHit
    );
  if (
    player.attack.framesUntilSecondHit < 0 &&
    samesideloss(player, ball.expectedLandingPointX) &&
    !canReachX(player, ball.expectedLandingPointX, ball.path.length) &&
    !cancatch(player, ball)
  ) {
    for (let direction = 0; direction < 6; direction++) {
      if (!canHitX(player, contact.x, framesUntilContact, direction)) continue;
      const trajectory = contact.predict[direction];
      if (
        (samesideloss(theOtherPlayer, trajectory[trajectory.length - 1].x) ||
          trajectory.length > 20) &&
        (trajectory.length < bestScore ||
          (trajectory.length === bestScore && winsTie(trajectory)))
      ) {
        bestScore = trajectory.length;
        player.attack.framesUntilHit = framesUntilContact;
        player.attack.targetX = contact.x;
        player.attack.direction = direction;
        player.attack.framesUntilSecondHit = -1;
      }
    }
  } else {
    for (let direction = 0; direction < 6; direction++) {
      if (direction === 1) {
        continue;
      }
      if (
        !capability.early_ball &&
        direction < 4 &&
        approach.fromGround &&
        approach.runUpFrames < (capability.unbeaten ? 12 : 10 + (roll() % 6)) &&
        theOtherPlayer.yVelocity > -1
      ) {
        continue;
      }
      if (!canHitX(player, contact.x, framesUntilContact, direction)) continue;
      const trajectory = contact.predict[direction];
      if (
        direction === 3 &&
        avoidFlatShot(player, theOtherPlayer, trajectory, framesUntilContact)
      )
        continue;
      if (direction === 0) {
        if (
          Math.abs(contact.x - GROUND_HALF_WIDTH) > FRONT_COURT_LIMIT &&
          Math.abs(contact.x - GROUND_HALF_WIDTH) <= MID_COURT_LIMIT
        ) {
          continue;
        }
      }
      if (
        trajectory.length > (capability.unbeaten ? 36 : 20 + (roll() % 20)) &&
        (theOtherPlayer.yVelocity > -1 ||
          Math.abs(contact.x - GROUND_HALF_WIDTH) > 72)
      ) {
        continue;
      }
      if (Math.abs(contact.x - GROUND_HALF_WIDTH) > 120 && direction > 0) {
        continue;
      }
      if (
        (capability.unbeaten || roll() % 10 < 6) &&
        samesideloss(theOtherPlayer, trajectory[trajectory.length - 1].x) &&
        (trajectory.length < bestScore ||
          (trajectory.length === bestScore && winsTie(trajectory)))
      ) {
        bestScore = trajectory.length;
        player.attack.framesUntilHit = framesUntilContact;
        const shift = player.isPlayer2
          ? -PLAYER_HALF_LENGTH + (direction % 2 === 1 ? 15 : 9)
          : PLAYER_HALF_LENGTH - (direction % 2 === 1 ? 15 : 9);
        player.attack.targetX = contact.x + shift;
        player.attack.direction = direction;
        player.attack.framesUntilSecondHit = -1;
      }
    }
  }
  return bestScore;
}

// A route saves only movement. Pick the next shot from the live forecast.
export function finishRoute(player, ball, opponent, userInput, takeOff) {
  const { attack } = player;
  const { groundSetup, setStep, jumpSet, earlyFlat } = attack.route;
  attack.route = null;
  attack.secondJump = false;
  if (setStep !== undefined) {
    // Re-jump into a normal touch. Reassess the attack after separation.
    attack.direction = null;
    userInput.xDirection = setStep;
    userInput.yDirection = -1;
    return;
  }
  const contact = ball.path[0];
  if (groundSetup) {
    // Recheck the defender before using a planned early flat. Down has priority.
    const early = jumpSet && player.yVelocity < -3;
    const shot = early
      ? bestSetShot(player, opponent, contact, 4) ??
        (earlyFlat && bestSetShot(player, opponent, contact, 2, { earlyFlat }))
      : chooseSetFinish(player, opponent, contact);
    attack.direction = shot?.direction ?? null;
    if (attack.direction === null) {
      userInput.xDirection = requiredHitStep(player, ball.x);
      return;
    }
  } else if (takeOff) {
    chooseFollowUpSmash(player, ball, contact, opponent, 100, 2);
  } else {
    executeFollowUp(player, ball, contact, opponent);
  }
  userInput.powerHit = 1;
  applyAttackDirection(player, ball, opponent, userInput, true);
  if (attack.framesUntilSecondHit <= 0)
    avoidLowCounter(player, ball, opponent, userInput);
}

export function executeAttack(player, ball, theOtherPlayer, userInput) {
  const { attack } = player;
  if (
    attack.approach &&
    attack.framesUntilHit > 0 &&
    attack.framesUntilSecondHit < 0
  ) {
    tryEarlyNetFinish(player, ball, theOtherPlayer, userInput);
    return;
  }
  const plannedHit = attack.approach && attack.framesUntilHit === 0;
  let earlyCounter = null;
  if (plannedHit) {
    const approach = attack.approach;
    attack.approach = null;
    attack.framesUntilHit = -1;
    const contact = ball.path[0];
    const contactY = playerYpredictNow(player, 0);
    if (
      !canReachX(player, ball.x, 1) ||
      player.isCollisionWithBallHappened ||
      Math.abs(contactY - ball.y) > PLAYER_HALF_LENGTH ||
      (approach.counter && contactY >= PLAYER_TOUCHING_GROUND_Y_COORD)
    ) {
      return;
    }
    if (!approach.counter) {
      scoreContact(player, ball, theOtherPlayer, 0, approach, 100);
    } else if (scoreAirCombo(player, contact, theOtherPlayer, 0, 100, 0) >= 0) {
      attack.direction = counterShot(player, ball, theOtherPlayer, 0);
      if (
        capability.anti_block &&
        inAntiBlockZone(theOtherPlayer) &&
        player.yVelocity < EARLY_SMASH_VELOCITY
      ) {
        earlyCounter = attack.direction;
        if (earlyCounter === null) {
          userInput.xDirection = requiredHitStep(player, ball.x);
          return;
        }
      }
      if (attack.direction !== null) attack.framesUntilHit = 0;
    }
    if (
      attack.direction === null ||
      !canHitX(player, ball.x, 0, attack.direction)
    ) {
      attack.framesUntilHit = -1;
      attack.framesUntilSecondHit = -1;
      attack.fancy = false;
      attack.secondJump = false;
      attack.juke = false;
      attack.direction = null;
      chooseAirSmash(player, ball, contact, theOtherPlayer, 100);
    }
  }
  if (
    player.attack.framesUntilHit === 0 ||
    (player.state > 0 &&
      player.yVelocity < 17 &&
      !isJumpLanding(player) &&
      player.attack.framesUntilSecondHit === 0)
  ) {
    const backcourtUp =
      attack.framesUntilSecondHit === 0 &&
      attack.direction !== null &&
      Math.abs(attack.direction) <= 1 &&
      ball.isPowerHit &&
      ball.punchEffectX - GROUND_HALF_WIDTH > MID_COURT_LIMIT;
    userInput.powerHit = 1;
    if (!player.attack.fancy) {
      const contact = ball.path[0];
      if (player.attack.framesUntilSecondHit === 0) {
        executeFollowUp(player, ball, contact, theOtherPlayer);
      } else {
        adjustInitialHit(player, ball, contact, theOtherPlayer, userInput);
        const reaimedUp = attack.direction < 2;
        if (earlyCounter !== null && reaimedUp) attack.direction = earlyCounter;
      }
    } else {
      if (
        player.attack.direction === 0 &&
        Math.abs(player.x - player.attack.secondTargetX) >
          6 * player.attack.framesUntilSecondHit + PLAYER_LENGTH - 9
      ) {
        userInput.powerHit = 0;
        player.attack.framesUntilSecondHit = -1;
      }
      player.attack.fancy = false;
    }
    applyAttackDirection(player, ball, theOtherPlayer, userInput, plannedHit);
    if (attack.framesUntilSecondHit <= 0 && !attack.juke)
      avoidLowCounter(player, ball, theOtherPlayer, userInput);
    if (
      player.isPlayer2 &&
      capability.anti_block &&
      userInput.powerHit &&
      userInput.xDirection === -1 &&
      userInput.yDirection === 1 &&
      attack.framesUntilSecondHit <= 0 &&
      !attack.route &&
      !attack.juke &&
      (ball.x - GROUND_HALF_WIDTH > FRONT_COURT_LIMIT || backcourtUp) &&
      preferMovingFlat(player, ball, theOtherPlayer)
    ) {
      attack.direction = 3;
      userInput.yDirection = 0;
    }
  }
}

function avoidLowCounter(player, ball, opponent, input) {
  if (
    !player.isPlayer2 ||
    !capability.anti_block ||
    !input.powerHit ||
    input.yDirection !== 1 ||
    player.state < 1 ||
    player.state > 2 ||
    player.yVelocity > EARLY_SMASH_VELOCITY ||
    player.isCollisionWithBallHappened ||
    opponent.state > 2 ||
    !samesideloss(player, ball.x)
  )
    return;

  const hitX = clampPlayerX(player, player.x + 6 * input.xDirection);
  if (
    Math.abs(hitX - ball.x) > PLAYER_HALF_LENGTH ||
    Math.abs(playerYpredictNow(player, 0) - ball.y) > PLAYER_HALF_LENGTH
  )
    return;

  const moving = Math.abs(input.xDirection);
  const contact = ball.path[0];
  const shots = contact.predict;
  const down = shots[4 + moving];
  if (!samesideloss(opponent, down[down.length - 1].x)) return;
  // A low return in the first two frames can pass under P2 before landing.
  const lowTouch = down
    .slice(0, Math.min(2, down.length - 1))
    .some(
      (point, index) =>
        point.x < GROUND_HALF_WIDTH &&
        point.xVelocity < 0 &&
        point.yVelocity > 0 &&
        point.y > NET_PILLAR_TOP_BOTTOM_Y_COORD &&
        point.y <= LOW_COUNTER_MAX_Y &&
        cantouchOtherPlayer(opponent, point, index + 1)
    );
  if (!lowTouch || !canReturnSmash(opponent, down)) return;

  // Keep the contact step. A normal touch can also send the ball safely over.
  const options = [
    [2 + moving, shots[2 + moving]],
    [moving, shots[moving]],
    [null, player.state === 1 ? predictTouch(contact, hitX) : null],
  ];
  let alternative;
  for (const [direction, shot] of options) {
    if (
      !shot ||
      !samesideloss(opponent, shot[shot.length - 1].x) ||
      canblockOtherPlayer(opponent, shot) ||
      (direction !== null &&
        direction >= 2 &&
        avoidFlatShot(player, opponent, shot, 0))
    )
      continue;
    const winner = !canReturnSmash(opponent, shot);
    if (!alternative || winner) alternative = { direction, winner };
    if (winner) break;
  }
  if (
    !alternative ||
    (!alternative.winner && !acceptOptionalAttack(player, ball))
  )
    return;
  const { direction } = alternative;
  player.attack.direction = direction;
  input.yDirection = direction === null ? 0 : Math.floor(direction / 2) - 1;
  if (direction === null) input.powerHit = 0;
}

function preferMovingFlat(player, ball, opponent) {
  if (canCoverNet(player, clampPlayerX(player, player.x - 6))) return false;
  const shots = ball.path[0].predict;
  const flat = shots[3];
  return (
    samesideloss(opponent, flat[flat.length - 1].x) &&
    !avoidFlatShot(player, opponent, flat, 0) &&
    !canblockOtherPlayer(opponent, flat) &&
    smashContactRisk(opponent, shots[5], 0) === NET_BLOCK_RISK
  );
}

function executeFollowUp(player, ball, contact, theOtherPlayer) {
  const bestScore = scoreAirCombo(
    player,
    contact,
    theOtherPlayer,
    0,
    100,
    0,
    true_rand,
    'followUp'
  );
  if (bestScore > -1) {
    chooseFollowUpSmash(player, ball, contact, theOtherPlayer, bestScore);
  }

  if (player.attack.juke && player.attack.framesUntilSecondHit === 0) {
    if (
      (capability.unbeaten ||
        true_rand() % 10 < 5 ||
        ball.x === GROUND_HALF_WIDTH) &&
      !(
        theOtherPlayer.state > 0 &&
        Math.abs(theOtherPlayer.x - GROUND_HALF_WIDTH) < 72 &&
        theOtherPlayer.yVelocity < 10
      )
    ) {
      player.attack.direction = -3;
    }
    player.attack.juke = false;
  }
}

function tryEarlyNetFinish(player, ball, opponent, input) {
  const { attack } = player;
  if (
    !capability.fancy ||
    !capability.block ||
    player.cooldown <= delay ||
    player.state !== 1 ||
    player.isCollisionWithBallHappened ||
    input.powerHit ||
    input.yDirection ||
    ball.yVelocity <= 0 ||
    ball.x === GROUND_HALF_WIDTH
  )
    return;
  const x = clampPlayerX(player, player.x + 6 * input.xDirection);
  if (
    !canCoverNet(player, x) ||
    Math.abs(x - ball.x) > PLAYER_HALF_LENGTH ||
    Math.abs(playerYpredictNow(player, 0) - ball.y) > PLAYER_HALF_LENGTH
  )
    return;

  const step =
    requiredHitStep(player, ball.x) ||
    input.xDirection ||
    (player.isPlayer2 ? -1 : 1);
  const coverPositions = [player.x, clampPlayerX(player, player.x + 6 * step)];
  const finish = chooseSetFinish(
    player,
    opponent,
    ball.path[0],
    coverPositions
  );
  if (!finish || (!finish.winner && !acceptOptionalAttack(player, ball)))
    return;
  attack.approach = null;
  attack.framesUntilHit = -1;
  attack.frontFrames = -1;
  attack.direction = finish.direction;
  input.powerHit = 1;
  applyAttackDirection(player, ball, opponent, input, true);
}

// Compare standing and moving shots within each family. A second legal
// direction must not give one family twice the chance of being selected.
function bestSetShot(
  player,
  opponent,
  contact,
  firstDirection,
  { coverPositions, earlyFlat } = {}
) {
  let best = null;
  for (const direction of [firstDirection, firstDirection + 1]) {
    if (!canHitX(player, contact.x, 0, direction)) continue;
    const trajectory = contact.predict[direction];
    const coverX = coverPositions?.[direction % 2];
    if (earlyFlat) {
      if (!canPlayEarlyFlat(player, opponent, contact, trajectory, direction))
        continue;
    } else if (
      !viableSetFinish(player, opponent, trajectory, 0, { coverX }) ||
      (firstDirection === 2 &&
        capability.anti_block &&
        inAntiBlockZone(opponent) &&
        canCounterBeforeDescent(opponent, trajectory, player.yVelocity))
    )
      continue;
    const winner = !canReturnSmash(opponent, trajectory);
    if (best?.winner && !winner) continue;
    if (best?.winner === winner) {
      if (trajectory.length > best.trajectory.length) continue;
      if (
        trajectory.length === best.trajectory.length &&
        !winsSmashTie(
          opponent,
          trajectory,
          best.trajectory,
          true_rand() % 2 < 1
        )
      )
        continue;
    }
    best = { direction, trajectory, winner };
  }
  return best;
}

function chooseSetFinish(player, opponent, contact, coverPositions) {
  const down = bestSetShot(player, opponent, contact, 4, { coverPositions });
  const flat =
    Math.abs(contact.x - GROUND_HALF_WIDTH) <= 120
      ? bestSetShot(player, opponent, contact, 2, { coverPositions })
      : null;
  if (!flat) return down;
  if (!down) return flat;
  if (flat.winner !== down.winner) return flat.winner ? flat : down;
  return true_rand() < 32768 / 2 ? flat : down;
}

function chooseFollowUpSmash(
  player,
  ball,
  contact,
  theOtherPlayer,
  bestScore,
  count = 6
) {
  const previousDirection = player.attack.direction;
  const avoidEarlyFlat =
    capability.anti_block &&
    inAntiBlockZone(theOtherPlayer) &&
    player.yVelocity < EARLY_SMASH_VELOCITY;
  let bestTrajectory;
  player.attack.direction = 1;
  for (let direction = 0; direction < count; direction++) {
    if (avoidEarlyFlat && (direction === 2 || direction === 3)) continue;
    if (!canHitX(player, ball.x, 0, direction)) {
      continue;
    }
    const trajectory = contact.predict[direction];
    if (samesideloss(theOtherPlayer, trajectory[trajectory.length - 1].x)) {
      if (
        trajectory.length < bestScore ||
        (trajectory.length === bestScore &&
          winsSmashTie(
            theOtherPlayer,
            trajectory,
            bestTrajectory,
            true_rand() % 2 < 1
          ))
      ) {
        player.attack.direction = direction;
        bestScore = trajectory.length;
        bestTrajectory = trajectory;
      }
      if (Math.abs(ball.x - GROUND_HALF_WIDTH) > 120 && direction === 3) {
        player.attack.direction = 1;
      }
    }
  }
  if (
    previousDirection === 0 &&
    theOtherPlayer.state > 0 &&
    player.attack.direction > 3
  ) {
    if (Math.abs(ball.x - player.x) > PLAYER_HALF_LENGTH) {
      player.attack.direction = 1;
    } else {
      player.attack.direction = 0;
    }
  }
  if (player.yVelocity < EARLY_SMASH_VELOCITY && player.attack.direction < 4) {
    if (
      Math.abs(ball.x - player.x) > PLAYER_HALF_LENGTH ||
      Math.abs(ball.x - GROUND_HALF_WIDTH) > 72
    ) {
      player.attack.direction = 1;
    } else {
      player.attack.direction = 0;
    }
  }
  if (
    capability.anti_block &&
    player.attack.direction === 3 &&
    canblockOtherPlayer(theOtherPlayer, contact.predict[3])
  ) {
    if (
      Math.abs(ball.x - player.x) > PLAYER_HALF_LENGTH ||
      Math.abs(ball.x - GROUND_HALF_WIDTH) > 72
    ) {
      player.attack.direction = 1;
    } else {
      player.attack.direction = 0;
    }
  }
}

function adjustInitialHit(player, ball, contact, theOtherPlayer, userInput) {
  if (!capability.unbeaten)
    aimAwayFromOpponent(player, ball, contact, theOtherPlayer);
  bypassBlock(player, ball, contact, theOtherPlayer, userInput);

  if (
    !capability.block &&
    ball.isPowerHit &&
    isBallComingFromFrontForPlayer(player, ball.xVelocity) &&
    Math.abs(ball.x - GROUND_HALF_WIDTH) < 72
  ) {
    userInput.powerHit = 0;
  }
}

function aimAwayFromOpponent(player, ball, contact, theOtherPlayer) {
  const originalDirection = player.attack.direction;
  const originalTrajectory = contact.predict[originalDirection];
  if (
    player.y <= theOtherPlayer.y &&
    Math.abs(
      theOtherPlayer.x - originalTrajectory[originalTrajectory.length - 1].x
    ) <=
      originalTrajectory.length * 6 + PLAYER_HALF_LENGTH &&
    true_rand() % 10 < 2
  ) {
    let farthestLandingDistance = 0;
    for (let direction = 0; direction < 6; direction++) {
      if (!canHitX(player, ball.x, 0, direction)) {
        continue;
      }
      const trajectory = contact.predict[direction];
      if (
        direction === 3 &&
        avoidFlatShot(player, theOtherPlayer, trajectory, 0)
      )
        continue;
      const landingDistance = Math.abs(
        theOtherPlayer.x - trajectory[trajectory.length - 1].x
      );
      if (
        trajectory.length < 50 &&
        samesideloss(theOtherPlayer, trajectory[trajectory.length - 1].x) &&
        landingDistance >= farthestLandingDistance
      ) {
        farthestLandingDistance = landingDistance;
        player.attack.direction = direction;
      }
    }

    if (
      originalDirection >= 4 &&
      player.attack.direction === 2 &&
      losesToMovingFlat(player, theOtherPlayer, contact.predict[2])
    )
      player.attack.direction = originalDirection;
  }
}

function losesToMovingFlat(player, opponent, trajectory) {
  if (
    !capability.anti_block ||
    !inAntiBlockZone(opponent) ||
    player.yVelocity >= 0 ||
    canblockOtherPlayer(opponent, trajectory)
  )
    return false;

  for (let t = 1; t <= -player.yVelocity && t < trajectory.length; t++) {
    const point = trajectory[t - 1];
    if (point.y > NET_PILLAR_TOP_TOP_Y_COORD) break;
    if (!cantouchOtherPlayer(opponent, point, t)) continue;

    const opponentSteps = t + (opponent.isPlayer2 ? 1 : 0);
    const needsLandingReset =
      opponent.state !== 0 &&
      !opponent.attack.secondJump &&
      playerYpredictNow(opponent, opponentSteps - 1) ===
        PLAYER_TOUCHING_GROUND_Y_COORD;
    if (
      needsLandingReset &&
      playerYpredictLoopJump(opponent, opponentSteps - 2) >
        point.y + PLAYER_HALF_LENGTH
    )
      continue;

    const reply = predictSmash(point, 3);
    const afterHit = {
      ...player,
      y: player.y + player.yVelocity,
      yVelocity: player.yVelocity + 1,
    };
    const counterFrame = t - (player.isPlayer2 ? 1 : 0);
    return (
      samesideloss(player, reply[reply.length - 1].x) &&
      !canReturnSmash(afterHit, reply, counterFrame)
    );
  }
  return false;
}

function bypassBlock(player, ball, contact, theOtherPlayer, userInput) {
  if (
    capability.anti_block &&
    inAntiBlockZone(theOtherPlayer) &&
    (player.yVelocity < 0 ||
      Math.abs(ball.x - GROUND_HALF_WIDTH) > MID_COURT_LIMIT)
  ) {
    let canBypass = false;
    let shortestPath = 1000;
    let shortestTrajectory;
    if (
      player.attack.direction === 3 ||
      canblockOtherPlayer(
        theOtherPlayer,
        contact.predict[player.attack.direction]
      )
    ) {
      for (let direction = 0; direction < 6; direction++) {
        if (!canHitX(player, ball.x, 0, direction)) {
          continue;
        }
        if (
          theOtherPlayer.y >= 244 - 16 &&
          player.yVelocity < EARLY_SMASH_VELOCITY &&
          direction === 3
        ) {
          continue;
        }
        const trajectory = contact.predict[direction];
        if (
          (direction === 2 || direction === 3) &&
          canCounterBeforeDescent(theOtherPlayer, trajectory, player.yVelocity)
        )
          continue;
        if (
          samesideloss(theOtherPlayer, trajectory[trajectory.length - 1].x) &&
          trajectory.length <= shortestPath &&
          !canblockOtherPlayer(theOtherPlayer, trajectory)
        ) {
          const shouldChoose =
            trajectory.length < shortestPath ||
            (trajectory.length === shortestPath &&
              winsSmashTie(
                theOtherPlayer,
                trajectory,
                shortestTrajectory,
                true_rand() % 2 < 1
              ));
          if (shouldChoose) {
            shortestPath = trajectory.length;
            shortestTrajectory = trajectory;
            player.attack.direction = direction;
            canBypass = true;
          }
        }
      }
    } else {
      canBypass = true;
    }

    if (!canBypass) {
      player.attack.direction = 2;
      userInput.powerHit = 0;
    }
  }
}

function mustStepToReceive(player, ball) {
  return (
    player.state === 1 &&
    !player.isCollisionWithBallHappened &&
    !canReachX(player, ball.x, 0) &&
    cantouchSelf(player, ball, 0) &&
    samesideloss(player, ball.expectedLandingPointX) &&
    !ball.path.some(
      (point, frame) =>
        frame > 0 &&
        canReachX(player, point.x, frame) &&
        cantouchSelf(player, point, frame)
    )
  );
}

function setSmashInput(player, ball, userInput, checkStep) {
  const { attack } = player;
  const { direction, framesUntilSecondHit, secondJump } = attack;
  userInput.yDirection = Math.floor(Math.abs(direction) / 2) - 1;
  if (direction % 2 === 0) {
    userInput.xDirection =
      !userInput.powerHit && mustStepToReceive(player, ball)
        ? Math.sign(ball.x - player.x)
        : 0;
  } else if (userInput.xDirection === 0) {
    userInput.xDirection = (player.isPlayer2 ? -1 : 1) * Math.sign(direction);
  }
  if (!userInput.powerHit) return;

  // The sign of a moving smash changes the player's position, not ball speed.
  // Keep the chosen footwork when possible, including intentional feints.
  const step = userInput.xDirection;
  if (
    !attack.route &&
    !attack.juke &&
    framesUntilSecondHit > 0 &&
    (step || secondJump)
  ) {
    const trajectory = ball.path[0].predict[Math.abs(direction)];
    const route = findRoute(
      player,
      ball,
      trajectory,
      step ? [step, -step] : [0],
      {
        frame: framesUntilSecondHit,
        kind: secondJump ? 'jump' : undefined,
        setTargetX: secondJump ? attack.secondTargetX : undefined,
        maxDelay: 0,
      }
    );
    if (route && (secondJump || route.step !== step)) {
      attack.route = { ...route, trajectory };
    }
  }
  if (attack.route) userInput.xDirection = attack.route.step;
  else if (checkStep && step)
    userInput.xDirection = requiredHitStep(player, ball.x) || step;
}

function applyAttackDirection(player, ball, opponent, userInput, checkStep) {
  setSmashInput(player, ball, userInput, checkStep);
  const { attack } = player;
  if (
    !userInput.powerHit ||
    attack.route ||
    attack.juke ||
    attack.secondJump ||
    attack.framesUntilSecondHit <= 0 ||
    userInput.yDirection !== 0
  )
    return;
  const contact = ball.path[0];
  const path = contact.predict[Math.abs(attack.direction)];
  if (!samesideloss(player, path[path.length - 1].x)) return;

  const first = userInput.xDirection;
  if (walkingRetouchFrame(player, path, first, attack.framesUntilSecondHit))
    return;
  for (const stride of first ? [first, -first] : [0]) {
    if (
      Math.abs(clampPlayerX(player, player.x + stride * 6) - ball.x) >
      PLAYER_HALF_LENGTH
    )
      continue;
    const frame = walkingRetouchFrame(player, path, stride, Infinity);
    if (frame) {
      userInput.xDirection = stride;
      attack.framesUntilSecondHit = frame;
      return;
    }
  }

  attack.framesUntilHit = -1;
  attack.framesUntilSecondHit = -1;
  attack.direction = null;
  userInput.powerHit = 0;
  planTouch(player, ball, opponent, userInput);
  if (attack.route) return;
  chooseAirSmash(player, ball, contact, opponent, Infinity, false);
  if (attack.direction === null) return;
  userInput.powerHit = 1;
  bypassBlock(player, ball, contact, opponent, userInput);
  setSmashInput(player, ball, userInput, true);
}
