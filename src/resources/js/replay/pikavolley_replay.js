/**
 * The game, driven by a replay file's recorded inputs. From the P2P online
 * version's replay viewer (gorisanson/pikachu-volleyball-p2p-online), on this
 * game's modules: the same flow, chat, nicknames and IPs, plus the analysis
 * overlay (ball path, predict, hitboxes) from DuckLL's "predict" branch.
 *
 * The physics is this game's physics.js. Players are never computer
 * controlled during a replay, so the AI never runs; the ball and players
 * move the same as in every earlier version and in the P2P game.
 */
import seedrandom from 'seedrandom';
import { PikachuVolleyball } from '../pikavolley.js';
import { setCustomRng } from '../rand.js';
import { setChatRngs, displayChatMessageAt } from './chat_display.js';
import { displayNicknameFor, displayPartialIPFor } from './nickname_display.js';
import { Cloud, Wave } from '../cloud_and_wave.js';
import { PikaPhysics } from '../physics.js';
import { convert5bitNumberToUserInput } from '../utils/input_conversion.js';
import { ReplayOverlay } from './replay_overlay.js';
import { ReplayNames } from './replay_display.js';
import { ReplayIndex } from './replay_index.js';
import { ReplayCheckpoints } from './replay_checkpoints.js';
import { saveReplayPathOrigin } from './replay_path.js';
import {
  noticeEndOfReplay,
  moveScrubberTo,
  showKeyboardInputs,
} from './ui_replay.js';
import { setTickerMaxFPSAccordingToNormalFPS } from './replay_player.js';

/** @typedef GameState @type {function():void} */

/**
 * Class representing Pikachu Volleyball Replay
 */
// @ts-ignore
export class PikachuVolleyballReplay extends PikachuVolleyball {
  constructor(
    stage,
    resources,
    roomId,
    nicknames,
    partialPublicIPs,
    inputs,
    options,
    chats
  ) {
    super(stage, resources);
    this.noInputFrameTotal.menu = Infinity;

    this.roomId = roomId;
    this.names = new ReplayNames(nicknames);
    this.partialPublicIPs = partialPublicIPs;
    this.inputs = inputs;
    this.options = options;
    this.chats = chats;
    this.player1Keyboard = {
      xDirection: 0,
      yDirection: 0,
      powerHit: 0,
      getInput: () => {},
    };
    this.player2Keyboard = {
      xDirection: 0,
      yDirection: 0,
      powerHit: 0,
      getInput: () => {},
    };
    // Replay uses recorded inputs. Release the live game keys so typing in
    // the name editor and submitting with Enter work normally.
    for (const keyboard of this.keyboardArray) keyboard.unsubscribe();
    this.keyboardArray = [this.player1Keyboard, this.player2Keyboard];
    this.seeking = false;
    this.overlay = new ReplayOverlay(this.view.game.container);

    const fakeSound = {
      play: () => {},
      stop: () => {},
    };
    const fakeBGM = {
      fake: true,
      center: {
        isPlaying: false,
      },
      play: function () {
        this.center.isPlaying = true;
      },
      stop: function () {
        this.center.isPlaying = false;
      },
    };
    this.fakeAudio = {
      sounds: {
        bgm: fakeBGM,
        pipikachu: fakeSound,
        pika: fakeSound,
        chu: fakeSound,
        pi: fakeSound,
        pikachu: fakeSound,
        powerHit: fakeSound,
        ballTouchesGround: fakeSound,
      },
    };

    this.timeCurrent = 0; // unit: second
    this.timeBGM = 0;
    this.isBGMPlaying = false;
    this.replayFrameCounter = 0;
    this.chatCounter = 0;
    this.optionsCounter = 0;

    // Set the same RNG (used for the game) for both peers
    this.setGameRng(true);
    this.resetChatRngs();

    // Reinitialize things which needs exact RNG
    this.view.game.cloudArray = [];
    const NUM_OF_CLOUDS = 10;
    for (let i = 0; i < NUM_OF_CLOUDS; i++) {
      this.view.game.cloudArray.push(new Cloud());
    }
    this.view.game.wave = new Wave();
    this.physics = new PikaPhysics(true, true, saveReplayPathOrigin);

    this.normalFPS = 25;
    this.isRoomCreatorPlayer2 = false;
    this.checkpoints = new ReplayCheckpoints(this);
  }

  setGameRng(state) {
    this.gameRng = seedrandom.alea(this.roomId.slice(10), { state });
    setCustomRng(this.gameRng);
  }

  resetChatRngs() {
    setChatRngs(
      seedrandom.alea(this.roomId.slice(10, 15)),
      seedrandom.alea(this.roomId.slice(15))
    );
  }

  /**
   * Override the "intro" method in the super class.
   * It is to ask for one more game with the peer after quick match game ends.
   * @type {GameState}
   */
  intro() {
    if (this.frameCounter === 0) {
      this.selectedWithWho = 0;
      if (!this.seeking) this.showPlayerLabels();
    }
    super.intro();
  }

  /**
   * Override the "menu" method in the super class.
   * It changes "am I player 1 or player 2" setting accordingly.
   * @type {GameState}
   */
  menu() {
    const selectedWithWho = this.selectedWithWho;
    super.menu();
    if (this.selectedWithWho !== selectedWithWho) {
      this.isRoomCreatorPlayer2 = !this.isRoomCreatorPlayer2;
      if (!this.seeking) this.showPlayerLabels();
    }
  }

  showPlayerLabels() {
    for (const side of [0, 1]) {
      displayNicknameFor(
        this.names.label(side, this.isRoomCreatorPlayer2),
        side
      );
    }
    if (this.partialPublicIPs) {
      displayPartialIPFor(this.partialPublicIPs[0], this.isRoomCreatorPlayer2);
      displayPartialIPFor(this.partialPublicIPs[1], !this.isRoomCreatorPlayer2);
    }
  }

  // Warm the existing checkpoints in the same pass as score detection.
  // Yield between chunks so a long P2P recording doesn't freeze the page.
  async buildIndex(progress) {
    const index = new ReplayIndex();
    const audio = this.audio;
    this.seeking = true;
    this.audio = this.fakeAudio;
    try {
      while (this.replayFrameCounter < this.inputs.length) {
        const deadline = performance.now() + 12;
        do {
          this.gameLoop();
          index.record(this);
        } while (
          this.replayFrameCounter < this.inputs.length &&
          performance.now() < deadline
        );
        progress(this.replayFrameCounter / this.inputs.length);
        if (this.replayFrameCounter < this.inputs.length)
          await new Promise((resolve) => setTimeout(resolve, 0));
      }
      index.finish();
      return index;
    } finally {
      this.audio = audio;
      this.seeking = false;
    }
  }

  seekToFrame(frame) {
    const target = Math.max(
      0,
      Math.min(this.inputs.length, Math.ceil(frame) || 0)
    );
    const audio = this.audio;
    for (const sound of Object.values(audio.sounds)) sound.stop();
    this.checkpoints.restore(this, target);
    this.resetChatRngs();
    this.seeking = true;
    // @ts-ignore
    this.audio = this.fakeAudio;
    try {
      while (this.replayFrameCounter < target) this.gameLoop();
    } finally {
      this.audio = audio;
      this.seeking = false;
    }
    this.showPlayerLabels();
    this.readInputs(target - 1);
    showKeyboardInputs(this.player1Keyboard, this.player2Keyboard);
    moveScrubberTo(target);
    setTickerMaxFPSAccordingToNormalFPS(this.normalFPS);
  }

  readInputs(frame) {
    const input = this.inputs[frame] || 0;
    const player1Input = convert5bitNumberToUserInput(input >>> 5);
    const player2Input = convert5bitNumberToUserInput(input % (1 << 5));
    this.player1Keyboard.xDirection = player1Input.xDirection;
    this.player1Keyboard.yDirection = player1Input.yDirection;
    this.player1Keyboard.powerHit = player1Input.powerHit;
    this.player2Keyboard.xDirection = player2Input.xDirection;
    this.player2Keyboard.yDirection = player2Input.yDirection;
    this.player2Keyboard.powerHit = player2Input.powerHit;
  }

  /**
   * Game loop
   * This function should be called at regular intervals ( interval = (1 / FPS) second )
   */
  gameLoop() {
    if (this.replayFrameCounter >= this.inputs.length) {
      noticeEndOfReplay();
      return;
    }

    this.readInputs(this.replayFrameCounter);
    if (!this.seeking)
      showKeyboardInputs(this.player1Keyboard, this.player2Keyboard);

    let options = this.options[this.optionsCounter];
    while (options && options[0] === this.replayFrameCounter) {
      if (options[1].speed) {
        switch (options[1].speed) {
          case 'slow':
            this.normalFPS = 20;
            break;
          case 'medium':
            this.normalFPS = 25;
            break;
          case 'fast':
            this.normalFPS = 30;
            break;
        }
        if (!this.seeking) setTickerMaxFPSAccordingToNormalFPS(this.normalFPS);
      }
      if (options[1].winningScore) {
        switch (options[1].winningScore) {
          case 5:
            this.winningScore = 5;
            break;
          case 10:
            this.winningScore = 10;
            break;
          case 15:
            this.winningScore = 15;
            break;
        }
      }
      this.optionsCounter++;
      options = this.options[this.optionsCounter];
    }
    this.timeCurrent += 1 / this.normalFPS;

    this.isBGMPlaying = this.audio.sounds.bgm.center.isPlaying;
    if (this.isBGMPlaying) {
      this.timeBGM = (this.timeBGM + 1 / this.normalFPS) % 83; // 83 is total duration of bgm
    } else {
      this.timeBGM = 0;
    }

    let chat = this.chats[this.chatCounter];
    while (chat && chat[0] === this.replayFrameCounter) {
      if (!this.seeking) {
        displayChatMessageAt(chat[2], chat[1]);
      }
      this.chatCounter++;
      chat = this.chats[this.chatCounter];
    }

    this.replayFrameCounter++;
    this.physics.player1.isComputer = false;
    this.physics.player2.isComputer = false;
    super.gameLoop();
    this.checkpoints.record(this);
    if (!this.seeking) {
      moveScrubberTo(this.replayFrameCounter);
      this.overlay.update(this.physics);
    }
  }
}
