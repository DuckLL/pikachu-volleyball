/**
 * Replay viewer: loads a replay file, then plays, pauses and seeks it.
 * From the P2P online version's replay viewer
 * (gorisanson/pikachu-volleyball-p2p-online), on this game's modules.
 */
'use strict';
import { settings } from '@pixi/settings';
import { SCALE_MODES } from '@pixi/constants';
import { Renderer, BatchRenderer, autoDetectRenderer } from '@pixi/core';
import { Prepare } from '@pixi/prepare';
import { Container } from '@pixi/display';
import { Loader } from '@pixi/loaders';
import { SpritesheetLoader } from '@pixi/spritesheet';
import { Ticker } from '@pixi/ticker';
import { CanvasRenderer } from '@pixi/canvas-renderer';
import { CanvasGraphicsRenderer } from '@pixi/canvas-graphics';
import { CanvasSpriteRenderer } from '@pixi/canvas-sprite';
import { CanvasPrepare } from '@pixi/canvas-prepare';
import '@pixi/canvas-display';
import { ASSETS_PATH } from '../assets_path.js';
import { PikachuVolleyballReplay } from './pikavolley_replay.js';
import { setGetSpeechBubbleNeeded, hideChat } from './chat_display.js';
import {
  setMaxForScrubberRange,
  showIndex,
  adjustPlayPauseBtnIcon,
  showTotalTimeDuration,
  showTimeCurrent,
  enableReplayScrubberAndBtns,
  hideNoticeEndOfReplay,
  noticeFileOpenError,
  adjustFPSInputValue,
} from './ui_replay.js';
import { serialize } from '../utils/serialize.js';
import { getHashCode } from '../utils/hash_code.js';

class ReplayPlayer {
  constructor() {
    // Reference for how to use Renderer.registerPlugin:
    // https://github.com/pixijs/pixijs/blob/af3c0c6bb15aeb1049178c972e4a14bb4cabfce4/bundles/pixi.js/src/index.ts#L27-L34
    Renderer.registerPlugin('prepare', Prepare);
    Renderer.registerPlugin('batch', BatchRenderer);
    // Reference for how to use CanvasRenderer.registerPlugin:
    // https://github.com/pixijs/pixijs/blob/af3c0c6bb15aeb1049178c972e4a14bb4cabfce4/bundles/pixi.js-legacy/src/index.ts#L13-L19
    CanvasRenderer.registerPlugin('prepare', CanvasPrepare);
    CanvasRenderer.registerPlugin('graphics', CanvasGraphicsRenderer);
    CanvasRenderer.registerPlugin('sprite', CanvasSpriteRenderer);
    Loader.registerPlugin(SpritesheetLoader);
    settings.RESOLUTION = 2;
    settings.SCALE_MODE = SCALE_MODES.NEAREST;
    settings.ROUND_PIXELS = true;

    this.ticker = new Ticker();
    this.ticker.minFPS = 1;
    this.renderer = autoDetectRenderer({
      width: 432,
      height: 304,
      antialias: false,
      backgroundColor: 0x000000,
      backgroundAlpha: 1,
      forceCanvas: true,
    });
    // style.css's graphic option (sharp / soft) targets #game-canvas
    this.renderer.view.id = 'game-canvas';
    this.stage = new Container();
    this.loader = new Loader();
    this.pikaVolley = null;
    this.playBackSpeedTimes = 1;
    this.playBackSpeedFPS = null;
  }

  readFile(file) {
    // To show two "with friend" on the menu
    const TEXTURES = ASSETS_PATH.TEXTURES;
    TEXTURES.WITH_COMPUTER = TEXTURES.WITH_FRIEND;

    document
      .querySelector('#game-canvas-container')
      .appendChild(this.renderer.view);

    this.renderer.render(this.stage); // To make the initial canvas painting stable in the Firefox browser.
    this.ticker.add(() => {
      this.pikaVolley.gameLoop();
      this.renderer.render(this.stage);
      showTimeCurrent(this.pikaVolley.timeCurrent);
    });

    this.loader.add(ASSETS_PATH.SPRITE_SHEET);
    for (const prop in ASSETS_PATH.SOUNDS) {
      this.loader.add(ASSETS_PATH.SOUNDS[prop]);
    }
    setUpLoaderProgressBar(this.loader);

    const reader = new FileReader();
    reader.onload = (event) => {
      let packWithComment;
      let pack;
      try {
        // @ts-ignore
        packWithComment = JSON.parse(event.target.result);
        pack = packWithComment.pack;
        if (
          !Array.isArray(pack.inputs) ||
          typeof pack.roomID !== 'string' ||
          !Array.isArray(pack.options ?? []) ||
          !Array.isArray(pack.chats ?? [])
        )
          throw new Error('Invalid replay data');
        const hash = pack.hash;
        pack.hash = 0;
        if (hash !== getHashCode(serialize(pack))) {
          throw 'Error: The file content is not matching the hash code';
        }
      } catch (err) {
        console.log(err);
        noticeFileOpenError();
        return;
      }
      this.loader.load(async () => {
        try {
          this.pikaVolley = new PikachuVolleyballReplay(
            this.stage,
            this.loader.resources,
            pack.roomID,
            pack.nicknames,
            pack.partialPublicIPs,
            pack.inputs,
            pack.options ?? [],
            pack.chats ?? []
          );
          // @ts-ignore
          setGetSpeechBubbleNeeded(this.pikaVolley);
          const status = document.getElementById('load-status');
          status.textContent = status.dataset.analyzing;
          const progress = document.getElementById('progress-bar');
          this.index = await this.pikaVolley.buildIndex((fraction) => {
            progress.style.width = 20 + fraction * 80 + '%';
          });
          showTotalTimeDuration(this.pikaVolley.timeCurrent);
          setMaxForScrubberRange(pack.inputs.length);
          showIndex(this.index, pack.inputs.length);
          this.seekFrame(0);
          this.ticker.start();
          adjustPlayPauseBtnIcon();
          enableReplayScrubberAndBtns();
          document.getElementById('loading-box').classList.add('hidden');
        } catch (err) {
          console.error(err);
          this.ticker.stop();
          noticeFileOpenError();
        }
      });
    };
    try {
      reader.readAsText(file);
    } catch (err) {
      console.log(err);
      noticeFileOpenError();
      return;
    }
  }

  /**
   * Seek the specific frame
   * @param {number} frameNumber
   */
  seekFrame(frameNumber) {
    hideChat();
    hideNoticeEndOfReplay();
    this.ticker.stop();

    this.pikaVolley.seekToFrame(frameNumber);
    this.pikaVolley.overlay.update(this.pikaVolley.physics);
    this.renderer.render(this.stage);
    showTimeCurrent(this.pikaVolley.timeCurrent);
  }

  /**
   * Seek forward/backward the relative time (seconds).
   * @param {number} seconds plus value for seeking forward, minus value for seeking backward
   */
  seekRelativeTime(seconds) {
    this.seekFrame(this.index.frameAt(this.pikaVolley.timeCurrent + seconds));
  }

  /**
   * Adjust playback speed by times
   * @param {number} times
   */
  adjustPlaybackSpeedTimes(times) {
    this.playBackSpeedFPS = null;
    this.playBackSpeedTimes = times;
    this.ticker.maxFPS = this.pikaVolley.normalFPS * this.playBackSpeedTimes;
    adjustFPSInputValue();
  }

  /**
   * Adjust playback speed by fps
   * @param {number} fps
   */
  adjustPlaybackSpeedFPS(fps) {
    this.playBackSpeedTimes = null;
    this.playBackSpeedFPS = fps;
    this.ticker.maxFPS = this.playBackSpeedFPS;
    adjustFPSInputValue();
  }

  /**
   * Redraw the overlay after one of its switches changed while paused.
   */
  redrawOverlay() {
    if (this.pikaVolley) {
      this.pikaVolley.overlay.update(this.pikaVolley.physics);
      this.renderer.render(this.stage);
    }
  }

  stopBGM() {
    this.pikaVolley.audio.sounds.bgm.center.stop();
  }

  playBGMProperly() {
    if (this.pikaVolley.isBGMPlaying) {
      this.pikaVolley.audio.sounds.bgm.center.play({
        start: this.pikaVolley.timeBGM,
      });
    }
  }
}

export const replayPlayer = new ReplayPlayer();

/**
 * Set ticker.maxFPS according to PikachuVolleyball object's normalFPS properly
 * @param {number} normalFPS
 */
export function setTickerMaxFPSAccordingToNormalFPS(normalFPS) {
  if (replayPlayer.playBackSpeedFPS) {
    replayPlayer.ticker.maxFPS = replayPlayer.playBackSpeedFPS;
    adjustFPSInputValue();
  } else if (replayPlayer.playBackSpeedTimes) {
    replayPlayer.ticker.maxFPS = normalFPS * replayPlayer.playBackSpeedTimes;
    adjustFPSInputValue();
  }
}

/**
 * Set up the loader progress bar.
 * @param {Loader} loader
 */
function setUpLoaderProgressBar(loader) {
  const progressBar = document.getElementById('progress-bar');

  loader.onProgress.add(() => {
    progressBar.style.width = `${loader.progress / 5}%`;
  });
}
