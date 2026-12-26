import { findRoute } from './route.js';
import { true_rand } from '../rand.js';
import { capability } from '../ui.js';
import {
  GROUND_HALF_WIDTH,
  NET_PILLAR_HALF_WIDTH,
  NET_PILLAR_TOP_BOTTOM_Y_COORD,
  PLAYER_HALF_LENGTH,
  PLAYER_LENGTH,
} from './constants.js';
import {
  canHitX,
  isNetDropPoint,
  requiredHitStep,
  clampPlayerX,
  isTargetInFrontOfOriginForPlayer,
  playerYpredictLoopJump,
  playerYpredictNow,
  sameside,
  samesideloss,
} from './prediction.js';

function canReachCombo(
  player,
  contact,
  frame,
  direction,
  followUp,
  secondFrame
) {
  if (frame === 0 && direction % 2 !== 0) {
    const step = requiredHitStep(player, contact.x);
    if (step) {
      const firstX = clampPlayerX(player, player.x + 6 * step);
      return (
        Math.abs(followUp.x - firstX) <= PLAYER_HALF_LENGTH + 6 * secondFrame
      );
    }
  }
  return canHitX(player, followUp.x, secondFrame, direction);
}

export function planRearCombo(
  player,
  contact,
  frame,
  bestScore,
  runUpFrames,
  roll
) {
  if (capability.unbeaten) return bestScore;
  let flatNetX = 0;
  for (let direction = 0; capability.fancy && direction < 6; direction++) {
    if (bestScore < 0 && player.attack.direction === 4) {
      break;
    }
    const trajectory = contact.predict[direction];
    for (
      let followUpFrame = 1;
      followUpFrame < trajectory.length - 1;
      followUpFrame++
    ) {
      const followUp = trajectory[followUpFrame];
      if (!sameside(player, followUp.x)) {
        break;
      }
      if (
        direction === 3 &&
        Math.abs(followUp.x - GROUND_HALF_WIDTH) < NET_PILLAR_HALF_WIDTH
      ) {
        flatNetX = followUp.x;
      }
      const secondFrame = frame + followUpFrame + 1;
      if (
        roll() % 10 < 2 &&
        direction === 3 &&
        runUpFrames > 1 &&
        followUpFrame > 3 &&
        isTargetInFrontOfOriginForPlayer(player, contact.x, followUp.x) &&
        Math.abs(followUp.y - playerYpredictNow(player, secondFrame)) <=
          PLAYER_HALF_LENGTH &&
        Math.abs(contact.x - GROUND_HALF_WIDTH) > PLAYER_LENGTH &&
        Math.abs(followUp.x - contact.x) <= 6 * followUpFrame + PLAYER_LENGTH &&
        canReachCombo(
          player,
          contact,
          frame,
          direction,
          followUp,
          secondFrame
        ) &&
        followUpFrame - 1000 < bestScore
      ) {
        bestScore = followUpFrame - 1000;
        player.attack.framesUntilHit = frame;
        player.attack.targetX = firstTargetX(contact.x, followUp.x, -3);
        player.attack.frontFrames =
          frame === 0
            ? 0
            : ((frame - Math.abs(player.x - player.attack.targetX) / 6) / 2) |
              0;
        player.attack.direction = -3;
        player.attack.fancy = true;
        player.attack.secondTargetX = targetAwayFromNetBounce(
          player,
          followUp.x,
          flatNetX
        );
        player.attack.framesUntilSecondHit = secondFrame;
        player.attack.secondJump = false;
        break;
      }
    }
  }

  return bestScore;
}

export function scoreAirCombo(
  player,
  contact,
  theOtherPlayer,
  frame,
  bestScore,
  runUpFrames,
  roll = true_rand,
  phase = 'air'
) {
  const continuing = phase === 'followUp';
  const ground = phase === 'ground';
  const { attack } = player;
  if (!capability.fancy || (continuing && attack.juke)) return bestScore;
  const pass = (chance) =>
    capability.unbeaten || continuing || roll() % 10 < chance;
  const immediate = runUpFrames === 0;
  const originX = immediate ? player.x : contact.x;
  const reach = immediate ? PLAYER_HALF_LENGTH + 6 : PLAYER_LENGTH;
  let flatNetX = 0;
  let dropNetX = 0;
  const forward = player.isPlayer2 ? -1 : 1;
  const count = ground ? 2 : 6;
  for (let direction = 0; direction < count; direction++) {
    if (!canHitX(player, contact.x, frame, direction)) {
      continue;
    }
    if (!immediate && bestScore < 0 && attack.direction === 4) {
      break;
    }
    if (ground && direction === 0 && contact.yVelocity > 60) continue;
    if (continuing && !capability.unbeaten && roll() % 10 < 1) continue;
    const trajectory = contact.predict[direction];
    const liveFlat = frame === 0 && (direction === 2 || direction === 3);
    const steps = direction === 3 ? [forward, -forward] : [0];
    const horizontal =
      liveFlat &&
      findRoute(player, contact, trajectory, steps, { kind: 'horizontal' });
    const delayed =
      liveFlat &&
      player.yVelocity > 0 &&
      findRoute(player, contact, trajectory, steps, {
        kind: 'jump',
        minDelay: 1,
        requireNetDrop: true,
      });
    const canStep =
      !immediate &&
      (direction % 2 === 1 ||
        (direction > 0 &&
          samesideloss(theOtherPlayer, trajectory[trajectory.length - 1].x)));
    for (
      let followUpFrame = 1;
      followUpFrame < trajectory.length - 1;
      followUpFrame++
    ) {
      const followUp = trajectory[followUpFrame];
      if (!sameside(player, followUp.x)) {
        break;
      }
      if (
        direction === 2 &&
        Math.abs(followUp.x - GROUND_HALF_WIDTH) < NET_PILLAR_HALF_WIDTH &&
        followUp.y > NET_PILLAR_TOP_BOTTOM_Y_COORD
      ) {
        dropNetX = followUp.x;
      }
      if (
        direction === 3 &&
        Math.abs(followUp.x - GROUND_HALF_WIDTH) < NET_PILLAR_HALF_WIDTH
      ) {
        flatNetX = followUp.x;
      }
      const signedDirection = isTargetInFrontOfOriginForPlayer(
        player,
        contact.x,
        followUp.x
      )
        ? direction
        : -direction;
      const distance = Math.abs(followUp.x - originX);
      const maxReach = 6 * followUpFrame + reach;
      const canPlayFlat =
        !immediate || Math.abs(player.x - flatNetX) > PLAYER_HALF_LENGTH - 12;
      const secondFrame = frame + followUpFrame + 1;
      const canReachFollowUp = canReachCombo(
        player,
        contact,
        frame,
        direction,
        followUp,
        secondFrame
      );
      const jumpY = playerYpredictLoopJump(player, secondFrame);
      const touchesOnJump =
        Math.abs(followUp.y - jumpY) <= PLAYER_HALF_LENGTH &&
        Math.abs(
          trajectory[followUpFrame - 1].y -
            playerYpredictLoopJump(player, secondFrame - 1)
        ) > PLAYER_HALF_LENGTH;
      const jumpRoll = !ground && pass(7);
      if (
        jumpRoll &&
        direction === 3 &&
        jumpY === 228 &&
        touchesOnJump &&
        distance <= maxReach + (immediate ? 0 : 6) &&
        canReachFollowUp &&
        canPlayFlat &&
        followUpFrame - 10000 < bestScore
      ) {
        bestScore = followUpFrame - 10000;
        attack.route = null;
        attack.juke = false;
        attack.framesUntilHit = frame;
        attack.targetX = firstTargetX(contact.x, followUp.x, 9);
        attack.direction = direction;
        attack.fancy = true;
        attack.secondTargetX =
          followUp.x +
          (player.isPlayer2 ? 1 : -1) *
            ((Math.abs(followUp.x - GROUND_HALF_WIDTH) / 10) | 0);
        attack.framesUntilSecondHit = secondFrame;
        attack.secondJump = true;
      }
      let canJumpForDrop = false;
      if (
        !ground &&
        pass(7) &&
        direction === 2 &&
        jumpY !== 244 &&
        touchesOnJump &&
        distance <= maxReach &&
        canReachFollowUp &&
        followUpFrame - 100 < bestScore &&
        isNetDropPoint(followUp)
      ) {
        bestScore = followUpFrame - 100;
        attack.route = null;
        attack.juke = false;
        attack.framesUntilHit = frame;
        attack.targetX = firstTargetX(contact.x, followUp.x, 3);
        attack.direction = direction;
        attack.fancy = true;
        attack.secondTargetX =
          followUp.x +
          (player.isPlayer2 !== immediate
            ? PLAYER_HALF_LENGTH - 9
            : -PLAYER_HALF_LENGTH + 9);
        attack.framesUntilSecondHit = secondFrame;
        attack.secondJump = true;
        canJumpForDrop = !immediate;
      }
      if (
        !ground &&
        pass(7) &&
        direction === 2 &&
        dropNetX !== 0 &&
        (immediate
          ? Math.abs(player.x - dropNetX) > PLAYER_HALF_LENGTH
          : runUpFrames > 15) &&
        Math.abs(followUp.y - playerYpredictNow(player, secondFrame)) <=
          PLAYER_HALF_LENGTH &&
        distance <= maxReach &&
        canReachFollowUp &&
        followUpFrame - 100 <= bestScore
      ) {
        bestScore = followUpFrame - 100;
        attack.route = null;
        attack.juke = false;
        attack.framesUntilHit = frame;
        attack.targetX = firstTargetX(contact.x, followUp.x, 3);
        attack.direction = signedDirection;
        attack.fancy = true;
        attack.secondTargetX = targetAwayFromNetBounce(
          player,
          followUp.x,
          dropNetX
        );
        attack.framesUntilSecondHit = secondFrame;
        attack.secondJump = false;
        break;
      }
      const flatRoll = !ground && pass(7);
      if (
        flatRoll &&
        direction === 3 &&
        (immediate || runUpFrames > 1) &&
        canPlayFlat &&
        followUpFrame > 3 &&
        Math.abs(followUp.y - playerYpredictNow(player, secondFrame)) <=
          PLAYER_HALF_LENGTH &&
        (immediate ||
          Math.abs(contact.x - GROUND_HALF_WIDTH) < GROUND_HALF_WIDTH - 6) &&
        distance <= maxReach &&
        canReachFollowUp &&
        followUpFrame - 1000 <= bestScore
      ) {
        bestScore = followUpFrame - 1000;
        attack.route = null;
        attack.juke = false;
        attack.framesUntilHit = frame;
        attack.targetX = firstTargetX(contact.x, followUp.x, 9);
        attack.direction = signedDirection;
        attack.fancy = true;
        attack.secondTargetX = targetAwayFromNetBounce(
          player,
          followUp.x,
          flatNetX
        );
        attack.framesUntilSecondHit = secondFrame;
        attack.secondJump = false;
        break;
      }
      const ordinaryRoll = pass(immediate ? 7 : 6) || canJumpForDrop;
      const weight = direction === 3 ? 1000 : 100;
      const extra =
        horizontal?.frame === secondFrame &&
        (direction === 3 ? flatRoll : ordinaryRoll)
          ? horizontal
          : delayed?.frame === secondFrame && jumpRoll
          ? delayed
          : null;
      if (extra && followUpFrame - weight < bestScore) {
        bestScore = followUpFrame - weight;
        Object.assign(attack, {
          framesUntilHit: 0,
          targetX: player.x + 6 * extra.step,
          direction,
          fancy: true,
          secondTargetX: followUp.x,
          framesUntilSecondHit: secondFrame,
          secondJump: false,
          juke: false,
          route: { ...extra, trajectory },
        });
        // A later immediate re-jump still has the higher flat-shot priority.
        continue;
      }
      if (
        ordinaryRoll &&
        Math.abs(followUp.y - playerYpredictNow(player, secondFrame)) <=
          PLAYER_HALF_LENGTH &&
        Math.abs(
          trajectory[followUpFrame - 1].y -
            playerYpredictNow(player, secondFrame - 1)
        ) > PLAYER_HALF_LENGTH &&
        distance <= maxReach + (canStep ? 6 : 0) &&
        canReachFollowUp &&
        followUpFrame - 100 <= bestScore
      ) {
        if (
          continuing &&
          bestScore < 0 &&
          (direction === 2 ||
            direction === 3 ||
            Math.abs(attack.direction) === 4)
        )
          break;
        bestScore = followUpFrame - 100;
        attack.route = null;
        attack.juke = false;
        attack.framesUntilHit = frame;
        attack.targetX = firstTargetX(
          contact.x,
          followUp.x,
          direction % 2 === 1 ? 9 : 3
        );
        attack.direction = ground ? direction : signedDirection;
        attack.fancy = true;
        attack.secondTargetX =
          followUp.x +
          (player.isPlayer2 ? -PLAYER_HALF_LENGTH + 9 : PLAYER_HALF_LENGTH - 9);
        if (!immediate || continuing || ground)
          prepareJuke(player, direction, followUp.x);
        attack.framesUntilSecondHit = secondFrame;
        attack.secondJump = false;
        break;
      }
    }
  }

  if (continuing) attack.fancy = false;
  return bestScore;
}

function firstTargetX(contactX, followUpX, inset) {
  const offset = PLAYER_HALF_LENGTH - inset;
  return contactX + (followUpX < contactX ? -offset : offset);
}

function targetAwayFromNetBounce(player, followUpX, netBounceX) {
  const side = player.isPlayer2 ? 1 : -1;
  const targetX = followUpX - side * (PLAYER_HALF_LENGTH - 3);
  if (Math.abs(targetX - netBounceX) <= PLAYER_HALF_LENGTH) {
    return netBounceX + side * (PLAYER_HALF_LENGTH + 4);
  }
  return targetX;
}

function prepareJuke(player, direction, followUpX) {
  player.attack.juke =
    direction === 1 && Math.abs(followUpX - GROUND_HALF_WIDTH) < 40;
  if (player.attack.juke) {
    player.attack.secondTargetX =
      followUpX + (player.isPlayer2 ? PLAYER_HALF_LENGTH : -PLAYER_HALF_LENGTH);
  }
}
