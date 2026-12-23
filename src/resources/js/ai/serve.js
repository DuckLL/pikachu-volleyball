import {
  capability,
  SkillTypeForPlayer1Available,
  SkillTypeForPlayer2Available,
} from '../ui.js';

// [horizontal input relative to the server, vertical input, power hit]
const actionType = {
  wait: [0, 0, 0],
  forward: [1, 0, 0],
  backward: [-1, 0, 0],
  forwardUp: [1, -1, 0],
  forwardSmash: [1, 0, 1],
  forwardUpSmash: [1, -1, 1],
  upSmash: [0, -1, 1],
  downSmash: [0, 1, 1],
  forwardDownSmash: [1, 1, 1],
};
const player1Formula = [
  [
    // 0. Break net
    { action: actionType.forward, frames: 1 },
    { action: actionType.wait, frames: 20 },
    { action: actionType.forward, frames: 26 },
    { action: actionType.forwardUp, frames: 4 },
    { action: actionType.forwardDownSmash, frames: 1 },
  ],
  [
    // 1. Break net(fake, flat)
    { action: actionType.forward, frames: 1 },
    { action: actionType.wait, frames: 20 },
    { action: actionType.forward, frames: 30 },
    { action: actionType.forwardUp, frames: 1 },
    { action: actionType.forwardSmash, frames: 2 },
  ],
  [
    // 2. Head thunder
    { action: actionType.forward, frames: 1 },
    { action: actionType.wait, frames: 20 },
    { action: actionType.forward, frames: 11 },
    { action: actionType.forwardUp, frames: 15 },
    { action: actionType.downSmash, frames: 1 },
    { action: actionType.forwardDownSmash, frames: 4 },
  ],
  [
    // 3. Head thunder(fake, flat)
    { action: actionType.forward, frames: 1 },
    { action: actionType.wait, frames: 20 },
    { action: actionType.forward, frames: 11 },
    { action: actionType.forwardUp, frames: 15 },
    { action: actionType.forwardSmash, frames: 1 },
  ],
  [
    // 4. Net V smash
    { action: actionType.forward, frames: 1 },
    { action: actionType.wait, frames: 20 },
    { action: actionType.forward, frames: 31 },
    { action: actionType.forwardUpSmash, frames: 3 },
    { action: actionType.wait, frames: 16 },
    { action: actionType.downSmash, frames: 5 },
  ],
  [
    // 5. Net R smash
    { action: actionType.forward, frames: 1 },
    { action: actionType.wait, frames: 20 },
    { action: actionType.forward, frames: 31 },
    { action: actionType.forwardUpSmash, frames: 3 },
    { action: actionType.wait, frames: 16 },
    { action: actionType.upSmash, frames: 1 },
  ],
  [
    // 6. Net G smash
    { action: actionType.forward, frames: 1 },
    { action: actionType.wait, frames: 20 },
    { action: actionType.forward, frames: 31 },
    { action: actionType.forwardUpSmash, frames: 3 },
    { action: actionType.wait, frames: 16 },
    { action: actionType.forwardSmash, frames: 1 },
  ],
  [
    // 7. Net dodge
    { action: actionType.forward, frames: 1 },
    { action: actionType.wait, frames: 20 },
    { action: actionType.forward, frames: 31 },
    { action: actionType.forwardUpSmash, frames: 3 },
    { action: actionType.wait, frames: 16 },
    { action: actionType.backward, frames: 1 },
  ],
  [
    // 8. Tail thunder
    { action: actionType.forward, frames: 7 },
    { action: actionType.wait, frames: 14 },
    { action: actionType.forward, frames: 11 },
    { action: actionType.forwardUp, frames: 15 },
    { action: actionType.downSmash, frames: 5 },
  ],
  [
    // 9. Tail thunder(fake, flat)
    { action: actionType.forward, frames: 7 },
    { action: actionType.wait, frames: 14 },
    { action: actionType.forward, frames: 11 },
    { action: actionType.forwardUp, frames: 15 },
    { action: actionType.forwardSmash, frames: 1 },
  ],
];
const player2Formula = [
  player1Formula[0].slice(), // 0. Break net
  player1Formula[1].slice(), // 1. Break net(fake, flat)
  player1Formula[2].slice(), // 2. Head thunder
  player1Formula[3].slice(), // 3. Head thunder(fake, flat)
  player1Formula[4].slice(), // 4. Net thunder
  player1Formula[6].slice(), // 5. Net thunder(fake, flat)
  [
    // 6. Tail thunder
    { action: actionType.forward, frames: 7 },
    { action: actionType.wait, frames: 14 },
    { action: actionType.forward, frames: 11 },
    { action: actionType.forwardUp, frames: 2 },
    { action: actionType.wait, frames: 13 },
    { action: actionType.forwardDownSmash, frames: 5 },
  ],
  [
    // 7. Tail thunder(fake, flat)
    { action: actionType.forward, frames: 7 },
    { action: actionType.wait, frames: 14 },
    { action: actionType.forward, frames: 11 },
    { action: actionType.forwardUp, frames: 2 },
    { action: actionType.wait, frames: 13 },
    { action: actionType.forwardSmash, frames: 1 },
  ],
];
const noserve = [
  { action: actionType.forwardUp, frames: 1 },
  { action: actionType.wait, frames: 11 },
  { action: actionType.forwardUpSmash, frames: 1 },
];

export class ServeMachine {
  constructor(isPlayer2) {
    this.isPlayer2 = isPlayer2;
    this.formulas = isPlayer2 ? player2Formula : player1Formula;
  }
  initializeForNewRound() {
    const enabled = this.isPlayer2
      ? SkillTypeForPlayer2Available
      : SkillTypeForPlayer1Available;
    const available = this.formulas.filter((_, i) => enabled[i] === true);
    this.formula = available.length
      ? available[Math.floor(Math.random() * available.length)]
      : noserve;
    this.framesLeft = 0;
    this.phase = 0;
  }
  executeMove(userInput) {
    if (this.framesLeft === 0) {
      const sequence = capability.serve ? this.formula : noserve;
      const step = sequence[this.phase++];
      this.action = step?.action ?? actionType.wait;
      this.framesLeft = step?.frames ?? 0;
    }
    const [x, y, power] = this.action;
    userInput.xDirection = this.isPlayer2 ? -x : x;
    userInput.yDirection = y;
    userInput.powerHit = power;
    if (this.framesLeft === 0) return false;
    this.framesLeft--;
    return true;
  }
}
