import { capability } from '../ui.js';
import { secureContact, skipFollowUp, waitForNetRebound } from './unbeaten.js';
import { planTouch } from './setup.js';
import { GROUND_HALF_WIDTH, PLAYER_HALF_LENGTH } from './constants.js';
import { canReachX, isJumpLanding, playerYpredictNow } from './prediction.js';
import { planAttack, executeAttack, finishRoute } from './attack.js';
import {
  opponentCanChangePath,
  defendAgainstHit,
  trackBall,
  releaseDirection,
  receiverAtLanding,
  shouldDive,
} from './defense.js';

function cancelAttack(attack) {
  attack.approach = null;
  attack.route = null;
  attack.direction = null;
  attack.framesUntilHit = -1;
  attack.framesUntilSecondHit = -1;
  attack.fancy = false;
  attack.juke = false;
  attack.secondJump = false;
  attack.frontFrames = -1;
}

function followRoute(player, ball, opponent, input) {
  const { attack } = player;
  const { route } = attack;
  const elapsed = route.frame - attack.framesUntilSecondHit;
  const expected = route.trajectory[elapsed - 1];
  if (
    !expected ||
    expected.x !== ball.x ||
    expected.y !== ball.y ||
    expected.xVelocity !== ball.xVelocity ||
    expected.yVelocity !== ball.yVelocity
  )
    return false;
  const takeOff = route.jumpIn === elapsed;
  if (attack.framesUntilSecondHit > 0) {
    input.xDirection = route.moves[elapsed - 1];
    if (takeOff) input.yDirection = -1;
  } else {
    if (
      player.isCollisionWithBallHappened ||
      !canReachX(player, ball.x, 1) ||
      Math.abs((takeOff ? 228 : playerYpredictNow(player, 0)) - ball.y) >
        PLAYER_HALF_LENGTH
    )
      return false;
    finishRoute(player, ball, opponent, input, takeOff);
  }
  attack.framesUntilHit--;
  attack.framesUntilSecondHit--;
  return true;
}

export function letAIDecideUserInput(player, ball, theOtherPlayer, userInput) {
  // A cancelled smash can still need its final step for a normal touch.
  const finishApproach =
    capability.unbeaten &&
    player.attack.framesUntilHit === 0 &&
    player.attack.approach;
  decide(player, ball, theOtherPlayer, userInput);
  if (
    capability.unbeaten &&
    waitForNetRebound(player, ball, theOtherPlayer, userInput)
  ) {
    cancelAttack(player.attack);
    userInput.xDirection = -1;
    userInput.yDirection = 0;
    userInput.powerHit = 0;
    return;
  }
  if (
    finishApproach &&
    !userInput.powerHit &&
    player.state === 1 &&
    !player.isCollisionWithBallHappened &&
    !canReachX(player, ball.x, 0) &&
    canReachX(player, ball.x, 1) &&
    Math.abs(playerYpredictNow(player, 0) - ball.y) <= PLAYER_HALF_LENGTH
  )
    userInput.xDirection = Math.sign(ball.x - player.x);
  if (capability.unbeaten)
    secureContact(player, ball, theOtherPlayer, userInput);
}

function decide(player, ball, theOtherPlayer, userInput) {
  userInput.xDirection = 0;
  userInput.yDirection = 0;
  userInput.powerHit = 0;
  if (ball.frame < 5 && player.isPlayer2 === ball.isPlayer2Serve) {
    player.tactics = 3;
  }
  if (player.tactics === 3) {
    if (!player.serve.executeMove(userInput)) player.tactics = 0;
    return;
  }
  const { attack } = player;
  if (capability.unbeaten && skipFollowUp(player, ball, theOtherPlayer))
    cancelAttack(attack);
  if (attack.route) {
    if (followRoute(player, ball, theOtherPlayer, userInput)) return;
    cancelAttack(attack);
  }
  // Only the touch that started the approach may continue without cancelling it.
  if (!player.isCollisionWithBallHappened && attack.approach?.holdingBall) {
    attack.approach.holdingBall = false;
  }
  const unexpectedTouch =
    player.isCollisionWithBallHappened &&
    attack.framesUntilHit >= 0 &&
    !attack.approach?.holdingBall &&
    (attack.approach || attack.framesUntilSecondHit >= 0);
  const missedFollowUp =
    attack.framesUntilSecondHit === 0 &&
    (player.isCollisionWithBallHappened ||
      !canReachX(player, ball.x, 1) ||
      Math.abs(playerYpredictNow(player, 0) - ball.y) > PLAYER_HALF_LENGTH);
  if (unexpectedTouch || missedFollowUp) {
    cancelAttack(attack);
  }
  const mayChange = opponentCanChangePath(player, ball, theOtherPlayer);
  if (isJumpLanding(player) && attack.secondJump) {
    userInput.yDirection = -1;
    attack.secondJump = false;
  }

  let movementX;
  if (
    mayChange &&
    attack.framesUntilHit < 0 &&
    attack.framesUntilSecondHit < 0
  ) {
    movementX = defendAgainstHit(player, ball, theOtherPlayer, userInput);
  } else {
    movementX = trackBall(player, ball, userInput);
    const receiver = receiverAtLanding(player, ball, userInput);
    planAttack(receiver, ball, theOtherPlayer, userInput);
    if (shouldDive(player, ball, movementX)) userInput.powerHit = 1;
  }
  const movingForward = attack.frontFrames > 0;
  applyMovement(player, ball, userInput, movementX);
  if (!movingForward) {
    userInput.xDirection = releaseDirection(player, ball, userInput.xDirection);
  }
  if (!mayChange && !attack.approach && attack.framesUntilSecondHit < 0) {
    planTouch(player, ball, theOtherPlayer, userInput);
  }
  executeAttack(player, ball, theOtherPlayer, userInput);
  attack.framesUntilHit--;
  attack.framesUntilSecondHit--;
}

function applyMovement(player, ball, userInput, movementX) {
  const { attack } = player;
  if (attack.framesUntilHit > -1) {
    movementX = attack.targetX;
  }
  if (attack.frontFrames > 0) {
    movementX = GROUND_HALF_WIDTH;
    attack.frontFrames -= 1;
  }
  if (attack.framesUntilSecondHit > -1 && attack.framesUntilHit < 0) {
    movementX = attack.secondTargetX;
  }
  if (Math.abs(player.x - movementX) > 3) {
    userInput.xDirection = Math.sign(movementX - player.x);
  }
  // super up smash
  if (
    attack.framesUntilSecondHit > 0 &&
    player.state === 2 &&
    !player.isCollisionWithBallHappened &&
    attack.direction < 2 &&
    ball.yVelocity < -27 &&
    Math.abs(playerYpredictNow(player, 0) - ball.y) <= PLAYER_HALF_LENGTH
  ) {
    userInput.xDirection = 0;
    userInput.yDirection = -1;
    cancelAttack(attack);
  }
  // prevent self kill
  if (
    attack.framesUntilSecondHit > -1 &&
    player.state === 2 &&
    !player.isCollisionWithBallHappened &&
    userInput.xDirection === 0 &&
    (player.isPlayer2 ? ball.xVelocity === 20 : ball.xVelocity === -20) &&
    Math.abs(player.x - GROUND_HALF_WIDTH) < PLAYER_HALF_LENGTH + 25 &&
    Math.abs(player.x - ball.x) <= PLAYER_HALF_LENGTH &&
    Math.abs(playerYpredictNow(player, 0) - ball.y) <= PLAYER_HALF_LENGTH
  ) {
    userInput.xDirection = player.isPlayer2 ? 1 : -1;
  }
}
