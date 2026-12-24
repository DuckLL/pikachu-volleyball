import { calculateExpectedLandingPointXFor } from '../ai/trajectory.js';

// The overlay predicts from the ball just before player contact. A smash
// changes its velocity later in the same frame, so keep that origin even
// during a silent seek. Recorded inputs never need the AI's full forecast.
export function saveReplayPathOrigin(ball) {
  const { x, y, xVelocity, yVelocity } = ball;
  ball.path = [{ x, y, xVelocity, yVelocity }];
}

export function restoreReplayPath(ball) {
  const origin = ball.path[0];
  if (!origin || 'predict' in origin) return;
  const forecast = { ...origin };
  calculateExpectedLandingPointXFor(forecast);
  ball.path = forecast.path;
  ball.expectedLandingPointX = forecast.expectedLandingPointX;
}
