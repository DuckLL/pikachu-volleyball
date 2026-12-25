import {
  GROUND_WIDTH,
  GROUND_HALF_WIDTH,
  BALL_RADIUS,
  BALL_TOUCHING_GROUND_Y_COORD,
  NET_PILLAR_HALF_WIDTH,
  NET_PILLAR_TOP_TOP_Y_COORD,
  NET_PILLAR_TOP_BOTTOM_Y_COORD,
  INFINITE_LOOP_LIMIT,
} from './constants.js';

function snapshot({ x, y, xVelocity, yVelocity }) {
  return { x, y, xVelocity, yVelocity };
}

// Landing includes the vertical step but precedes horizontal motion and gravity.
function advanceUntilLanding(copyBall, step) {
  const futureCopyBallX = copyBall.xVelocity + copyBall.x;
  if (futureCopyBallX < BALL_RADIUS || futureCopyBallX > GROUND_WIDTH) {
    copyBall.xVelocity = -copyBall.xVelocity;
  }
  if (copyBall.y + copyBall.yVelocity < 0) {
    copyBall.yVelocity = 1;
  }

  if (
    Math.abs(copyBall.x - GROUND_HALF_WIDTH) < NET_PILLAR_HALF_WIDTH &&
    copyBall.y > NET_PILLAR_TOP_TOP_Y_COORD
  ) {
    if (copyBall.y <= NET_PILLAR_TOP_BOTTOM_Y_COORD) {
      if (copyBall.yVelocity > 0) {
        copyBall.yVelocity = -copyBall.yVelocity;
      }
    } else {
      if (copyBall.x < GROUND_HALF_WIDTH) {
        copyBall.xVelocity = -Math.abs(copyBall.xVelocity);
      } else {
        copyBall.xVelocity = Math.abs(copyBall.xVelocity);
      }
    }
  }

  copyBall.y = copyBall.y + copyBall.yVelocity;

  if (
    copyBall.y > BALL_TOUCHING_GROUND_Y_COORD ||
    step >= INFINITE_LOOP_LIMIT
  ) {
    return false;
  }
  copyBall.x += copyBall.xVelocity;
  copyBall.yVelocity++;
  return true;
}

export function predictSmash(point, direction) {
  const ball = snapshot(point);
  ball.xVelocity =
    (point.x < GROUND_HALF_WIDTH ? 10 : -10) * (1 + (direction % 2));
  ball.yVelocity =
    Math.max(15, Math.abs(point.yVelocity)) *
    (Math.floor(direction / 2) - 1) *
    2;
  return flight(ball);
}

export function predictTouch(point, playerX) {
  const ball = snapshot(point);
  if (ball.x !== playerX) ball.xVelocity = Math.trunc((ball.x - playerX) / 3);
  // Only the collision handler may sample a random rebound.
  if (ball.xVelocity === 0) return null;
  ball.yVelocity = -Math.max(15, Math.abs(ball.yVelocity));
  return flight(ball);
}

function flight(ball) {
  const path = [];
  let step = 0;
  let airborne;
  do {
    airborne = advanceUntilLanding(ball, ++step);
    path.push(snapshot(ball));
  } while (airborne);
  return path;
}

// Replay reads the pre-hit point after the live ball has changed velocity.
function predictions() {
  const paths = [];
  for (let i = 0; i < 6; i++) paths.push(predictSmash(this, i));
  Object.defineProperty(this, 'predict', { value: paths });
  return paths;
}
const lazyPredictions = {
  enumerable: true,
  configurable: true,
  get: predictions,
};

export function calculateExpectedLandingPointXFor(ball) {
  const cursor = snapshot(ball);
  const path = [];
  do {
    const point = snapshot(cursor);
    // v8 shares the last prediction beyond the attack search horizon.
    if (path.length < 34) {
      Object.defineProperty(point, 'predict', lazyPredictions);
    } else {
      Object.defineProperty(point, 'predict', {
        enumerable: true,
        get() {
          return path[33].predict;
        },
      });
    }
    path.push(point);
  } while (advanceUntilLanding(cursor, path.length));
  ball.path = path;
  ball.expectedLandingPointX = cursor.x;
}
