/**
 * Manages event listeners relevant to the UI (menu bar, buttons, etc.) of the web page
 */
'use strict';

import { replaySaver } from './replay/replay_saver.js';
import { confirmRestart } from './confirm_restart.js';
import { localStorageWrapper } from './utils/local_storage_wrapper.js';

/** @typedef {import('./pikavolley.js').PikachuVolleyball} PikachuVolleyball */
/** @typedef {import('pixi.js-legacy').Ticker} Ticker */
/** @typedef {{graphic?: string, bgm?: string, sfx?: string, speed?: string, winningScore?: string}} SharedOptions */
export var SkillTypeForPlayer1Available = [
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
];
export var SkillTypeForPlayer2Available = [
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
];
export var capability = {
  serve: false,
  fancy: true,
  block: true,
  diving: true,
  anti_block: true,
  early_ball: false,
  jump: false,
};
export var delay = 0; // 3 is good
export var defense = 4; // mid, mid_mirror, mirror, predict, close

const level = [
  [false, false, false, false, false, false, true, 10, 0], // 新手
  [false, false, false, false, false, false, false, 10, 0], // 練下前殺
  [false, false, false, true, false, false, false, 8, 1], // 練平殺
  [false, false, true, true, true, false, false, 8, 3], // 練上殺
  [false, false, true, true, true, false, false, 4, 2], // 練穿越下前殺
  [false, false, true, true, true, false, false, 4, 1], // 練下殺
  [false, false, true, true, true, false, true, 1, 4], // 超級同步跳
  [false, false, true, true, false, true, false, 1, 4], // 提早球
  [false, false, true, true, true, false, false, 1, 3], // 打穩
  [false, true, true, true, true, false, false, 0, 2], // 鏡像
  [false, true, true, true, true, false, false, 0, 4], // 無敵
];
/**
 * Reasons the game can be paused. More than one can be active at a time.
 *
 * @readonly
 * @enum {number}
 */
const PauseReason = {
  pauseBtn: 3,
  messageBox: 2,
  dropdown: 1,
  touchSettings: 4,
  touchMenu: 5,
};

const DEFAULT_SHARED_OPTIONS = {
  graphic: 'soft',
  bgm: 'off',
  sfx: 'stereo',
  speed: 'fast',
  winningScore: '15',
};

const SHARED_OPTION_BUTTON_GROUPS = {
  graphic: ['graphic-sharp-btn', 'graphic-soft-btn'],
  bgm: ['bgm-on-btn', 'bgm-off-btn'],
  sfx: ['stereo-btn', 'mono-btn', 'sfx-off-btn'],
  speed: ['slow-speed-btn', 'medium-speed-btn', 'fast-speed-btn'],
  winningScore: [
    'winning-score-5-btn',
    'winning-score-10-btn',
    'winning-score-15-btn',
  ],
};

const SHARED_OPTION_BUTTON_IDS = {
  graphic: {
    sharp: 'graphic-sharp-btn',
    soft: 'graphic-soft-btn',
  },
  bgm: {
    on: 'bgm-on-btn',
    off: 'bgm-off-btn',
  },
  sfx: {
    stereo: 'stereo-btn',
    mono: 'mono-btn',
    off: 'sfx-off-btn',
  },
  speed: {
    slow: 'slow-speed-btn',
    medium: 'medium-speed-btn',
    fast: 'fast-speed-btn',
  },
  winningScore: {
    5: 'winning-score-5-btn',
    10: 'winning-score-10-btn',
    15: 'winning-score-15-btn',
  },
};

/**
 * Manages pausing and resuming of the game
 */
const pauseResumeManager = {
  /** @type {Set<number>} */
  _reasons: new Set(),
  /**
   * Pause game
   * @param {PikachuVolleyball} pikaVolley
   * @param {number} reason PauseReason enum
   */
  pause: function (pikaVolley, reason) {
    this._reasons.add(reason);
    pikaVolley.paused = true;
  },
  /**
   * Resume game
   * @param {PikachuVolleyball} pikaVolley
   * @param {number} reason PauseReason enum
   */
  resume: function (pikaVolley, reason) {
    this._reasons.delete(reason);
    pikaVolley.paused = this._reasons.size > 0;
  },
};

/**
 * Set up the user interface: menu bar, buttons, dropdowns, submenus, etc.
 * @param {PikachuVolleyball} pikaVolley
 * @param {Ticker} ticker
 */
export function setUpUI(pikaVolley, ticker) {
  const touchSettings = document.getElementById('touch-settings');
  if (touchSettings) {
    const menuBar = document.getElementById('menu-bar');
    menuBar.addEventListener('touchmenuchange', () => {
      if (menuBar.classList.contains('touch-menu-open')) {
        pauseResumeManager.pause(pikaVolley, PauseReason.touchMenu);
      } else {
        pauseResumeManager.resume(pikaVolley, PauseReason.touchMenu);
      }
    });
    touchSettings.addEventListener('touchsettingschange', () => {
      if (touchSettings.classList.contains('hidden')) {
        pauseResumeManager.resume(pikaVolley, PauseReason.touchSettings);
      } else {
        pauseResumeManager.pause(pikaVolley, PauseReason.touchSettings);
      }
    });
  }
  /**
   * @param {SharedOptions} options
   */
  const setSelectedOptionsBtn = (options) => {
    for (const [optionName, buttonIds] of Object.entries(
      SHARED_OPTION_BUTTON_GROUPS
    )) {
      const optionValue = options[optionName];
      if (!optionValue) {
        continue;
      }
      for (const buttonId of buttonIds) {
        document.getElementById(buttonId).classList.remove('selected');
      }
      const selectedButtonId =
        SHARED_OPTION_BUTTON_IDS[optionName][optionValue];
      if (selectedButtonId) {
        document.getElementById(selectedButtonId).classList.add('selected');
      }
    }
  };

  /**
   * @param {SharedOptions} options
   */
  const applyOptions = (options) => {
    setSelectedOptionsBtn(options);
    switch (options.graphic) {
      case 'sharp':
        document.getElementById('game-canvas').classList.remove('graphic-soft');
        break;
      case 'soft':
        document.getElementById('game-canvas').classList.add('graphic-soft');
        break;
    }
    switch (options.bgm) {
      case 'on':
        pikaVolley.audio.turnBGMVolume(true);
        break;
      case 'off':
        pikaVolley.audio.turnBGMVolume(false);
        break;
    }
    switch (options.sfx) {
      case 'stereo':
        pikaVolley.audio.turnSFXVolume(true);
        pikaVolley.isStereoSound = true;
        break;
      case 'mono':
        pikaVolley.audio.turnSFXVolume(true);
        pikaVolley.isStereoSound = false;
        break;
      case 'off':
        pikaVolley.audio.turnSFXVolume(false);
        break;
    }
    switch (options.speed) {
      case 'slow':
        pikaVolley.normalFPS = 20;
        ticker.maxFPS = pikaVolley.normalFPS;
        break;
      case 'medium':
        pikaVolley.normalFPS = 25;
        ticker.maxFPS = pikaVolley.normalFPS;
        break;
      case 'fast':
        pikaVolley.normalFPS = 30;
        ticker.maxFPS = pikaVolley.normalFPS;
        break;
    }
    switch (options.winningScore) {
      case '5':
        pikaVolley.winningScore = 5;
        break;
      case '10':
        pikaVolley.winningScore = 10;
        break;
      case '15':
        pikaVolley.winningScore = 15;
        break;
    }
    if (options.speed || options.winningScore) {
      replaySaver.recordOptions(pikaVolley.optionsForReplay);
    }
  };

  /**
   * @param {SharedOptions} options
   */
  const saveOptions = (options) => {
    setSelectedOptionsBtn(options);
    if (options.graphic) {
      localStorage.setItem('pv-offline-graphic', options.graphic);
    }
    if (options.bgm) {
      localStorage.setItem('pv-offline-bgm', options.bgm);
    }
    if (options.sfx) {
      localStorage.setItem('pv-offline-sfx', options.sfx);
    }
    if (options.speed) {
      localStorage.setItem('pv-offline-speed', options.speed);
    }
    if (options.winningScore) {
      localStorage.setItem('pv-offline-winningScore', options.winningScore);
    }
  };

  /**
   * @returns {SharedOptions}
   */
  const loadOptions = () => ({
    graphic:
      localStorage.getItem('pv-offline-graphic') ||
      DEFAULT_SHARED_OPTIONS.graphic,
    bgm: localStorage.getItem('pv-offline-bgm') || DEFAULT_SHARED_OPTIONS.bgm,
    sfx: localStorage.getItem('pv-offline-sfx') || DEFAULT_SHARED_OPTIONS.sfx,
    speed:
      localStorage.getItem('pv-offline-speed') || DEFAULT_SHARED_OPTIONS.speed,
    winningScore:
      localStorage.getItem('pv-offline-winningScore') ||
      DEFAULT_SHARED_OPTIONS.winningScore,
  });

  /**
   * @param {SharedOptions} options
   */
  const applyAndSaveOptions = (options) => {
    applyOptions(options);
    saveOptions(options);
  };

  applyOptions(loadOptions());

  setUpBtns(pikaVolley, ticker, applyAndSaveOptions);
  setUpToShowDropdownsAndSubmenus(pikaVolley);

  // hide or show menubar if the user presses the "esc" key
  window.addEventListener('keydown', (event) => {
    if (event.code === 'Escape' && !touchSettings) {
      const menuBar = document.getElementById('menu-bar');
      if (menuBar.classList.contains('hidden')) {
        menuBar.classList.remove('hidden');
      } else {
        menuBar.classList.add('hidden');
      }
      event.preventDefault();
    } else if (event.code === 'Space') {
      const aboutBox = document.getElementById('about-box');
      if (aboutBox.classList.contains('hidden')) {
        event.preventDefault();
      }
    }
  });
}

/**
 * Attach event listeners to the buttons
 * @param {PikachuVolleyball} pikaVolley
 * @param {Ticker} ticker
 * @param {(options: SharedOptions) => void} applyAndSaveOptions
 */
function setUpBtns(pikaVolley, ticker, applyAndSaveOptions) {
  const gameDropdownBtn = document.getElementById('game-dropdown-btn');
  const optionsDropdownBtn = document.getElementById('options-dropdown-btn');
  const aboutBtn = document.getElementById('about-btn');
  // @ts-ignore
  gameDropdownBtn.disabled = false;
  // @ts-ignore
  optionsDropdownBtn.disabled = false;
  // @ts-ignore
  aboutBtn.disabled = false;

  const pauseBtn = document.getElementById('pause-btn');
  pauseBtn.addEventListener('click', () => {
    if (pauseBtn.classList.contains('selected')) {
      pauseBtn.classList.remove('selected');
      pauseResumeManager.resume(pikaVolley, PauseReason.pauseBtn);
    } else {
      pauseBtn.classList.add('selected');
      pauseResumeManager.pause(pikaVolley, PauseReason.pauseBtn);
    }
  });

  const restartBtn = document.getElementById('restart-btn');
  restartBtn.addEventListener('click', () => {
    if (pikaVolley.isInGame && !confirmRestart('restart')) {
      return;
    }
    if (pauseBtn.classList.contains('selected')) {
      pauseBtn.classList.remove('selected');
      pauseResumeManager.resume(pikaVolley, PauseReason.pauseBtn);
    }
    pikaVolley.restart();
  });

  const graphicSharpBtn = document.getElementById('graphic-sharp-btn');
  const graphicSoftBtn = document.getElementById('graphic-soft-btn');
  graphicSharpBtn.addEventListener('click', () => {
    applyAndSaveOptions({ graphic: 'sharp' });
  });
  graphicSoftBtn.addEventListener('click', () => {
    applyAndSaveOptions({ graphic: 'soft' });
  });

  const bgmOnBtn = document.getElementById('bgm-on-btn');
  const bgmOffBtn = document.getElementById('bgm-off-btn');
  bgmOnBtn.addEventListener('click', () => {
    applyAndSaveOptions({ bgm: 'on' });
  });
  bgmOffBtn.addEventListener('click', () => {
    applyAndSaveOptions({ bgm: 'off' });
  });

  const stereoBtn = document.getElementById('stereo-btn');
  const monoBtn = document.getElementById('mono-btn');
  const sfxOffBtn = document.getElementById('sfx-off-btn');
  stereoBtn.addEventListener('click', () => {
    applyAndSaveOptions({ sfx: 'stereo' });
  });
  monoBtn.addEventListener('click', () => {
    applyAndSaveOptions({ sfx: 'mono' });
  });
  sfxOffBtn.addEventListener('click', () => {
    applyAndSaveOptions({ sfx: 'off' });
  });

  // Game speed:
  //   slow: 1 frame per 50ms = 20 FPS
  //   medium: 1 frame per 40ms = 25 FPS
  //   fast: 1 frame per 33ms = 30.303030... FPS
  const slowSpeedBtn = document.getElementById('slow-speed-btn');
  const mediumSpeedBtn = document.getElementById('medium-speed-btn');
  const fastSpeedBtn = document.getElementById('fast-speed-btn');
  slowSpeedBtn.addEventListener('click', () => {
    applyAndSaveOptions({ speed: 'slow' });
  });
  mediumSpeedBtn.addEventListener('click', () => {
    applyAndSaveOptions({ speed: 'medium' });
  });
  fastSpeedBtn.addEventListener('click', () => {
    applyAndSaveOptions({ speed: 'fast' });
  });

  const winningScore5Btn = document.getElementById('winning-score-5-btn');
  const winningScore10Btn = document.getElementById('winning-score-10-btn');
  const winningScore15Btn = document.getElementById('winning-score-15-btn');
  const noticeBox1 = document.getElementById('notice-box-1');
  const noticeOKBtn1 = document.getElementById('notice-ok-btn-1');
  const winningScoreInNoticeBox1 = document.getElementById(
    'winning-score-in-notice-box-1'
  );
  function isWinningScoreAlreadyReached(winningScore) {
    const isGamePlaying =
      pikaVolley.state === pikaVolley.round ||
      pikaVolley.state === pikaVolley.afterEndOfRound ||
      pikaVolley.state === pikaVolley.beforeStartOfNextRound;
    if (
      isGamePlaying &&
      (pikaVolley.scores[0] >= winningScore ||
        pikaVolley.scores[1] >= winningScore)
    ) {
      return true;
    }
    return false;
  }
  const noticeBox2 = document.getElementById('notice-box-2');
  const noticeOKBtn2 = document.getElementById('notice-ok-btn-2');
  winningScore5Btn.addEventListener('click', () => {
    if (winningScore5Btn.classList.contains('selected')) {
      return;
    }
    if (pikaVolley.isPracticeMode === true) {
      noticeBox2.classList.remove('hidden');
      // @ts-ignore
      gameDropdownBtn.disabled = true;
      // @ts-ignore
      optionsDropdownBtn.disabled = true;
      // @ts-ignore
      aboutBtn.disabled = true;
      pauseResumeManager.pause(pikaVolley, PauseReason.messageBox);
      return;
    }
    if (isWinningScoreAlreadyReached(5)) {
      winningScoreInNoticeBox1.textContent = '5';
      noticeBox1.classList.remove('hidden');
      // @ts-ignore
      gameDropdownBtn.disabled = true;
      // @ts-ignore
      optionsDropdownBtn.disabled = true;
      // @ts-ignore
      aboutBtn.disabled = true;
      pauseResumeManager.pause(pikaVolley, PauseReason.messageBox);
      return;
    }
    applyAndSaveOptions({ winningScore: '5' });
  });
  winningScore10Btn.addEventListener('click', () => {
    if (winningScore10Btn.classList.contains('selected')) {
      return;
    }
    if (pikaVolley.isPracticeMode === true) {
      noticeBox2.classList.remove('hidden');
      // @ts-ignore
      gameDropdownBtn.disabled = true;
      // @ts-ignore
      optionsDropdownBtn.disabled = true;
      // @ts-ignore
      aboutBtn.disabled = true;
      pauseResumeManager.pause(pikaVolley, PauseReason.messageBox);
      return;
    }
    if (isWinningScoreAlreadyReached(10)) {
      winningScoreInNoticeBox1.textContent = '10';
      noticeBox1.classList.remove('hidden');
      // @ts-ignore
      gameDropdownBtn.disabled = true;
      // @ts-ignore
      optionsDropdownBtn.disabled = true;
      // @ts-ignore
      aboutBtn.disabled = true;
      pauseResumeManager.pause(pikaVolley, PauseReason.messageBox);
      return;
    }
    applyAndSaveOptions({ winningScore: '10' });
  });
  winningScore15Btn.addEventListener('click', () => {
    if (winningScore15Btn.classList.contains('selected')) {
      return;
    }
    if (pikaVolley.isPracticeMode === true) {
      noticeBox2.classList.remove('hidden');
      // @ts-ignore
      gameDropdownBtn.disabled = true;
      // @ts-ignore
      optionsDropdownBtn.disabled = true;
      // @ts-ignore
      aboutBtn.disabled = true;
      pauseResumeManager.pause(pikaVolley, PauseReason.messageBox);
      return;
    }
    if (isWinningScoreAlreadyReached(15)) {
      winningScoreInNoticeBox1.textContent = '15';
      noticeBox1.classList.remove('hidden');
      // @ts-ignore
      gameDropdownBtn.disabled = true;
      // @ts-ignore
      optionsDropdownBtn.disabled = true;
      // @ts-ignore
      aboutBtn.disabled = true;
      pauseResumeManager.pause(pikaVolley, PauseReason.messageBox);
      return;
    }
    applyAndSaveOptions({ winningScore: '15' });
  });
  noticeOKBtn1.addEventListener('click', () => {
    if (!noticeBox1.classList.contains('hidden')) {
      noticeBox1.classList.add('hidden');
      // @ts-ignore
      gameDropdownBtn.disabled = false;
      // @ts-ignore
      optionsDropdownBtn.disabled = false;

      // @ts-ignore
      aboutBtn.disabled = false;
      pauseResumeManager.resume(pikaVolley, PauseReason.messageBox);
    }
  });
  noticeOKBtn2.addEventListener('click', () => {
    if (!noticeBox2.classList.contains('hidden')) {
      noticeBox2.classList.add('hidden');
      // @ts-ignore
      gameDropdownBtn.disabled = false;
      // @ts-ignore
      optionsDropdownBtn.disabled = false;

      // @ts-ignore
      aboutBtn.disabled = false;
      pauseResumeManager.resume(pikaVolley, PauseReason.messageBox);
    }
  });

  const practiceModeOnBtn = document.getElementById('practice-mode-on-btn');
  const practiceModeOffBtn = document.getElementById('practice-mode-off-btn');
  practiceModeOnBtn.addEventListener('click', () => {
    practiceModeOffBtn.classList.remove('selected');
    practiceModeOnBtn.classList.add('selected');
    pikaVolley.isPracticeMode = true;
  });
  practiceModeOffBtn.addEventListener('click', () => {
    practiceModeOnBtn.classList.remove('selected');
    practiceModeOffBtn.classList.add('selected');
    pikaVolley.isPracticeMode = false;
  });

  document
    .getElementById('reset-to-default-btn')
    .addEventListener('click', () => {
      applyAndSaveOptions(DEFAULT_SHARED_OPTIONS);
    });

  const aboutBox = document.getElementById('about-box');
  const closeAboutBtn = document.getElementById('close-about-btn');
  aboutBtn.addEventListener('click', () => {
    if (aboutBox.classList.contains('hidden')) {
      aboutBox.classList.remove('hidden');
      // @ts-ignore
      gameDropdownBtn.disabled = true;
      // @ts-ignore
      optionsDropdownBtn.disabled = true;
      pauseResumeManager.pause(pikaVolley, PauseReason.messageBox);
    } else {
      aboutBox.classList.add('hidden');
      // @ts-ignore
      gameDropdownBtn.disabled = false;
      // @ts-ignore
      optionsDropdownBtn.disabled = false;

      pauseResumeManager.resume(pikaVolley, PauseReason.messageBox);
    }
  });
  closeAboutBtn.addEventListener('click', () => {
    if (!aboutBox.classList.contains('hidden')) {
      aboutBox.classList.add('hidden');
      // @ts-ignore
      gameDropdownBtn.disabled = false;
      // @ts-ignore
      optionsDropdownBtn.disabled = false;

      pauseResumeManager.resume(pikaVolley, PauseReason.messageBox);
    }
  });
}

/**
 * Attach event listeners to show dropdowns and submenus properly
 * @param {PikachuVolleyball} pikaVolley
 */
function setUpToShowDropdownsAndSubmenus(pikaVolley) {
  // hide dropdowns and submenus if the user clicks outside of these
  window.addEventListener('click', (event) => {
    // @ts-ignore
    if (!event.target.matches('.dropdown-btn, .submenu-btn')) {
      hideSubmenus();
      hideDropdownsExcept('');
      pauseResumeManager.resume(pikaVolley, PauseReason.dropdown);
    }
  });

  // set up to show dropdowns
  document.getElementById('game-dropdown-btn').addEventListener('click', () => {
    toggleDropdown('game-dropdown', pikaVolley);
  });
  document
    .getElementById('options-dropdown-btn')
    .addEventListener('click', () => {
      toggleDropdown('options-dropdown', pikaVolley);
    });
  // set up to show submenus on mouseover event
  document
    .getElementById('graphic-submenu-btn')
    .addEventListener('mouseover', () => {
      showSubmenu('graphic-submenu-btn', 'graphic-submenu');
    });
  document
    .getElementById('bgm-submenu-btn')
    .addEventListener('mouseover', () => {
      showSubmenu('bgm-submenu-btn', 'bgm-submenu');
    });
  document
    .getElementById('sfx-submenu-btn')
    .addEventListener('mouseover', () => {
      showSubmenu('sfx-submenu-btn', 'sfx-submenu');
    });
  document
    .getElementById('speed-submenu-btn')
    .addEventListener('mouseover', () => {
      showSubmenu('speed-submenu-btn', 'speed-submenu');
    });
  document
    .getElementById('winning-score-submenu-btn')
    .addEventListener('mouseover', () => {
      showSubmenu('winning-score-submenu-btn', 'winning-score-submenu');
    });
  document
    .getElementById('practice-mode-submenu-btn')
    .addEventListener('mouseover', () => {
      showSubmenu('practice-mode-submenu-btn', 'practice-mode-submenu');
    });
  // set up to show submenus on click event
  // (it is for touch device equipped with physical keyboard)
  document
    .getElementById('graphic-submenu-btn')
    .addEventListener('click', () => {
      showSubmenu('graphic-submenu-btn', 'graphic-submenu');
    });
  document.getElementById('bgm-submenu-btn').addEventListener('click', () => {
    showSubmenu('bgm-submenu-btn', 'bgm-submenu');
  });
  document.getElementById('sfx-submenu-btn').addEventListener('click', () => {
    showSubmenu('sfx-submenu-btn', 'sfx-submenu');
  });
  document.getElementById('speed-submenu-btn').addEventListener('click', () => {
    showSubmenu('speed-submenu-btn', 'speed-submenu');
  });
  document
    .getElementById('winning-score-submenu-btn')
    .addEventListener('click', () => {
      showSubmenu('winning-score-submenu-btn', 'winning-score-submenu');
    });
  document
    .getElementById('practice-mode-submenu-btn')
    .addEventListener('click', () => {
      showSubmenu('practice-mode-submenu-btn', 'practice-mode-submenu');
    });
}

/**
 * Toggle (show or hide) the dropdown menu
 * @param {string} dropdownID html element id of the dropdown to toggle
 * @param {PikachuVolleyball} pikaVolley
 */
function toggleDropdown(dropdownID, pikaVolley) {
  hideSubmenus();
  hideDropdownsExcept(dropdownID);
  const willShow = document.getElementById(dropdownID).classList.toggle('show');
  if (willShow) {
    pauseResumeManager.pause(pikaVolley, PauseReason.dropdown);
  } else {
    pauseResumeManager.resume(pikaVolley, PauseReason.dropdown);
  }
}

/**
 * Show the submenu
 * @param {string} submenuBtnID html element id of the submenu button whose submenu to show
 * @param {string} subMenuID html element id of the submenu to show
 */
function showSubmenu(submenuBtnID, subMenuID) {
  hideSubmenus();
  document.getElementById(submenuBtnID).classList.add('open');
  document.getElementById(subMenuID).classList.add('show');
}

/**
 * Hide all other dropdowns except the dropdown
 * @param {string} dropdownID html element id of the dropdown
 */
function hideDropdownsExcept(dropdownID) {
  const dropdowns = document.getElementsByClassName('dropdown');
  for (let i = 0; i < dropdowns.length; i++) {
    if (dropdowns[i].id !== dropdownID) {
      dropdowns[i].classList.remove('show');
    }
  }
}

/**
 * Hide all submenus
 */
function hideSubmenus() {
  const submenus = document.getElementsByClassName('submenu');
  for (let i = 0; i < submenus.length; i++) {
    submenus[i].classList.remove('show');
  }
  const submenuBtns = document.getElementsByClassName('submenu-btn');
  for (let i = 0; i < submenuBtns.length; i++) {
    submenuBtns[i].classList.remove('open');
  }
}

const AI_SETTINGS_KEY = 'pv-offline-aiSettings';

/** @return {object} the AI settings now in effect, as stored */
const currentAISettings = () => ({
  capability: { ...capability },
  defense,
  delay,
  serves1: [...SkillTypeForPlayer1Available],
  serves2: [...SkillTypeForPlayer2Available],
});

const DEFAULT_AI_SETTINGS = currentAISettings();

/**
 * @return {typeof DEFAULT_AI_SETTINGS} the stored settings; the default for
 * any that is missing or not valid
 */
function loadAISettings() {
  let saved;
  try {
    saved = JSON.parse(localStorageWrapper.get(AI_SETTINGS_KEY)) || {};
  } catch {
    saved = {};
  }
  const settings = { ...DEFAULT_AI_SETTINGS };
  settings.capability = Object.fromEntries(
    Object.entries(DEFAULT_AI_SETTINGS.capability).map(([key, value]) => {
      const savedValue = saved.capability?.[key];
      return [key, typeof savedValue === 'boolean' ? savedValue : value];
    })
  );
  for (const [key, max] of Object.entries({ defense: 4, delay: 30 })) {
    if (Number.isInteger(saved[key]) && saved[key] >= 0 && saved[key] <= max) {
      settings[key] = saved[key];
    }
  }
  for (const key of ['serves1', 'serves2']) {
    if (
      Array.isArray(saved[key]) &&
      saved[key].length === settings[key].length &&
      saved[key].every((x) => typeof x === 'boolean') &&
      saved[key].includes(true)
    ) {
      settings[key] = saved[key];
    }
  }
  return settings;
}

function saveAISettings() {
  localStorageWrapper.set(AI_SETTINGS_KEY, JSON.stringify(currentAISettings()));
}

/**
 * Put the settings into effect and show them in the controls.
 * @param {typeof DEFAULT_AI_SETTINGS} settings
 */
function applyAISettings(settings) {
  const setControl = (id, property, value) => {
    document.getElementById(id)[property] = value;
  };
  for (const [key, on] of Object.entries(settings.capability)) {
    capability[key] = on;
    setControl(key, 'checked', on);
  }
  defense = settings.defense;
  delay = settings.delay;
  setControl('defense', 'value', defense);
  setControl('delay', 'value', delay);
  [SkillTypeForPlayer1Available, SkillTypeForPlayer2Available].forEach(
    (available, player) => {
      settings[`serves${player + 1}`].forEach((on, i) => {
        available[i] = on;
        setControl(`player-${player + 1}-skill-${i}-checkbox`, 'checked', on);
      });
    }
  );
  showAILevel();
}

/** Show the level whose settings are in effect, or "custom" if none is. */
function showAILevel() {
  const now = [...Object.values(capability), delay, defense];
  const i = level.findIndex((l) => l.every((value, j) => value === now[j]));
  // @ts-ignore
  document.getElementById('ai-level').value = i < 0 ? 'custom' : i;
}

/**
 * Wire up the AI settings in the about box (capability, defense, delay, AI
 * level, serve skills) and the save-replay button. Runs as soon as this module
 * loads, so the settings can be changed before the game starts. Pages without
 * them (the replay viewer, which only reads the settings through the physics
 * engines) skip it.
 */
function setUpAISettingsUI() {
  // before start

  // capabiolity

  for (var key in capability) {
    (function (key) {
      document.getElementById(key).addEventListener('change', () => {
        // console.log(key);
        // @ts-ignore
        capability[key] = document.getElementById(key).checked;
      });
    })(key);
  }

  const h_defense = document.getElementById('defense');
  h_defense.addEventListener('change', () => {
    // @ts-ignore
    defense = parseInt(h_defense.value);
  });

  const h_delay = document.getElementById('delay');
  h_delay.addEventListener('change', () => {
    // @ts-ignore
    delay = Math.min(Math.max(parseInt(h_delay.value) || 0, 0), 30);
    // @ts-ignore
    h_delay.value = delay;
  });

  // ai level

  const o_capability = [
    'serve',
    'fancy',
    'block',
    'diving',
    'anti_block',
    'early_ball',
    'jump',
  ];
  const h_ai_level = document.getElementById('ai-level');
  h_ai_level.addEventListener('change', () => {
    // Hand the keyboard back to the game
    h_ai_level.blur();
    // @ts-ignore
    const now_level = level[parseInt(h_ai_level.value)];
    for (let i = 0; i < o_capability.length; i++) {
      const now_cap = document.getElementById(o_capability[i]);
      // @ts-ignore
      now_cap.checked = now_level[i];
      now_cap.dispatchEvent(new Event('change'));
    }
    // @ts-ignore
    h_delay.value = now_level[7];
    h_delay.dispatchEvent(new Event('change'));
    // @ts-ignore
    h_defense.value = now_level[8];
    h_defense.dispatchEvent(new Event('change'));
    saveAISettings();
  });

  // surve

  function CountAvailable(avail) {
    return avail.filter((x) => x === true).length;
  }
  const player1Skill0Checkbox = document.getElementById(
    'player-1-skill-0-checkbox'
  );
  const player1Skill1Checkbox = document.getElementById(
    'player-1-skill-1-checkbox'
  );
  const player1Skill2Checkbox = document.getElementById(
    'player-1-skill-2-checkbox'
  );
  const player1Skill3Checkbox = document.getElementById(
    'player-1-skill-3-checkbox'
  );
  const player1Skill4Checkbox = document.getElementById(
    'player-1-skill-4-checkbox'
  );
  const player1Skill5Checkbox = document.getElementById(
    'player-1-skill-5-checkbox'
  );
  const player1Skill6Checkbox = document.getElementById(
    'player-1-skill-6-checkbox'
  );
  const player1Skill7Checkbox = document.getElementById(
    'player-1-skill-7-checkbox'
  );
  const player1Skill8Checkbox = document.getElementById(
    'player-1-skill-8-checkbox'
  );
  const player1Skill9Checkbox = document.getElementById(
    'player-1-skill-9-checkbox'
  );
  const player2Skill0Checkbox = document.getElementById(
    'player-2-skill-0-checkbox'
  );
  const player2Skill1Checkbox = document.getElementById(
    'player-2-skill-1-checkbox'
  );
  const player2Skill2Checkbox = document.getElementById(
    'player-2-skill-2-checkbox'
  );
  const player2Skill3Checkbox = document.getElementById(
    'player-2-skill-3-checkbox'
  );
  const player2Skill4Checkbox = document.getElementById(
    'player-2-skill-4-checkbox'
  );
  const player2Skill5Checkbox = document.getElementById(
    'player-2-skill-5-checkbox'
  );
  const player2Skill6Checkbox = document.getElementById(
    'player-2-skill-6-checkbox'
  );
  const player2Skill7Checkbox = document.getElementById(
    'player-2-skill-7-checkbox'
  );
  // @ts-ignore
  player1Skill0Checkbox.checked = true;
  // @ts-ignore
  player1Skill1Checkbox.checked = true;
  // @ts-ignore
  player1Skill2Checkbox.checked = true;
  // @ts-ignore
  player1Skill3Checkbox.checked = true;
  // @ts-ignore
  player1Skill4Checkbox.checked = true;
  // @ts-ignore
  player1Skill5Checkbox.checked = true;
  // @ts-ignore
  player1Skill6Checkbox.checked = true;
  // @ts-ignore
  player1Skill7Checkbox.checked = true;
  // @ts-ignore
  player1Skill8Checkbox.checked = true;
  // @ts-ignore
  player1Skill9Checkbox.checked = true;
  // @ts-ignore
  player2Skill0Checkbox.checked = true;
  // @ts-ignore
  player2Skill1Checkbox.checked = true;
  // @ts-ignore
  player2Skill2Checkbox.checked = true;
  // @ts-ignore
  player2Skill3Checkbox.checked = true;
  // @ts-ignore
  player2Skill4Checkbox.checked = true;
  // @ts-ignore
  player2Skill5Checkbox.checked = true;
  // @ts-ignore
  player2Skill6Checkbox.checked = true;
  // @ts-ignore
  player2Skill7Checkbox.checked = true;
  player1Skill0Checkbox.addEventListener('change', () => {
    // @ts-ignore
    if (player1Skill0Checkbox.checked === true)
      SkillTypeForPlayer1Available[0] = true;
    // @ts-ignore
    else if (player1Skill0Checkbox.checked === false) {
      if (CountAvailable(SkillTypeForPlayer1Available) >= 2)
        SkillTypeForPlayer1Available[0] = false;
      // @ts-ignore
      else player1Skill0Checkbox.checked = true;
    }
  });
  player1Skill1Checkbox.addEventListener('change', () => {
    // @ts-ignore
    if (player1Skill1Checkbox.checked === true)
      SkillTypeForPlayer1Available[1] = true;
    // @ts-ignore
    else if (player1Skill1Checkbox.checked === false) {
      if (CountAvailable(SkillTypeForPlayer1Available) >= 2)
        SkillTypeForPlayer1Available[1] = false;
      // @ts-ignore
      else player1Skill1Checkbox.checked = true;
    }
  });
  player1Skill2Checkbox.addEventListener('change', () => {
    // @ts-ignore
    if (player1Skill2Checkbox.checked === true)
      SkillTypeForPlayer1Available[2] = true;
    // @ts-ignore
    else if (player1Skill2Checkbox.checked === false) {
      if (CountAvailable(SkillTypeForPlayer1Available) >= 2)
        SkillTypeForPlayer1Available[2] = false;
      // @ts-ignore
      else player1Skill2Checkbox.checked = true;
    }
  });
  player1Skill3Checkbox.addEventListener('change', () => {
    // @ts-ignore
    if (player1Skill3Checkbox.checked === true)
      SkillTypeForPlayer1Available[3] = true;
    // @ts-ignore
    else if (player1Skill3Checkbox.checked === false) {
      if (CountAvailable(SkillTypeForPlayer1Available) >= 2)
        SkillTypeForPlayer1Available[3] = false;
      // @ts-ignore
      else player1Skill3Checkbox.checked = true;
    }
  });
  player1Skill4Checkbox.addEventListener('change', () => {
    // @ts-ignore
    if (player1Skill4Checkbox.checked === true)
      SkillTypeForPlayer1Available[4] = true;
    // @ts-ignore
    else if (player1Skill4Checkbox.checked === false) {
      if (CountAvailable(SkillTypeForPlayer1Available) >= 2)
        SkillTypeForPlayer1Available[4] = false;
      // @ts-ignore
      else player1Skill4Checkbox.checked = true;
    }
  });
  player1Skill5Checkbox.addEventListener('change', () => {
    // @ts-ignore
    if (player1Skill5Checkbox.checked === true)
      SkillTypeForPlayer1Available[5] = true;
    // @ts-ignore
    else if (player1Skill5Checkbox.checked === false) {
      if (CountAvailable(SkillTypeForPlayer1Available) >= 2)
        SkillTypeForPlayer1Available[5] = false;
      // @ts-ignore
      else player1Skill5Checkbox.checked = true;
    }
  });
  player1Skill6Checkbox.addEventListener('change', () => {
    // @ts-ignore
    if (player1Skill6Checkbox.checked === true)
      SkillTypeForPlayer1Available[6] = true;
    // @ts-ignore
    else if (player1Skill6Checkbox.checked === false) {
      if (CountAvailable(SkillTypeForPlayer1Available) >= 2)
        SkillTypeForPlayer1Available[6] = false;
      // @ts-ignore
      else player1Skill6Checkbox.checked = true;
    }
  });
  player1Skill7Checkbox.addEventListener('change', () => {
    // @ts-ignore
    if (player1Skill7Checkbox.checked === true)
      SkillTypeForPlayer1Available[7] = true;
    // @ts-ignore
    else if (player1Skill7Checkbox.checked === false) {
      if (CountAvailable(SkillTypeForPlayer1Available) >= 2)
        SkillTypeForPlayer1Available[7] = false;
      // @ts-ignore
      else player1Skill7Checkbox.checked = true;
    }
  });
  player1Skill8Checkbox.addEventListener('change', () => {
    // @ts-ignore
    if (player1Skill8Checkbox.checked === true)
      SkillTypeForPlayer1Available[8] = true;
    // @ts-ignore
    else if (player1Skill8Checkbox.checked === false) {
      if (CountAvailable(SkillTypeForPlayer1Available) >= 2)
        SkillTypeForPlayer1Available[8] = false;
      // @ts-ignore
      else player1Skill8Checkbox.checked = true;
    }
  });
  player1Skill9Checkbox.addEventListener('change', () => {
    // @ts-ignore
    if (player1Skill9Checkbox.checked === true)
      SkillTypeForPlayer1Available[9] = true;
    // @ts-ignore
    else if (player1Skill9Checkbox.checked === false) {
      if (CountAvailable(SkillTypeForPlayer1Available) >= 2)
        SkillTypeForPlayer1Available[9] = false;
      // @ts-ignore
      else player1Skill9Checkbox.checked = true;
    }
  });
  player2Skill0Checkbox.addEventListener('change', () => {
    // @ts-ignore
    if (player2Skill0Checkbox.checked === true)
      SkillTypeForPlayer2Available[0] = true;
    // @ts-ignore
    else if (player2Skill0Checkbox.checked === false) {
      if (CountAvailable(SkillTypeForPlayer2Available) >= 2)
        SkillTypeForPlayer2Available[0] = false;
      // @ts-ignore
      else player2Skill0Checkbox.checked = true;
    }
  });
  player2Skill1Checkbox.addEventListener('change', () => {
    // @ts-ignore
    if (player2Skill1Checkbox.checked === true)
      SkillTypeForPlayer2Available[1] = true;
    // @ts-ignore
    else if (player2Skill1Checkbox.checked === false) {
      if (CountAvailable(SkillTypeForPlayer2Available) >= 2)
        SkillTypeForPlayer2Available[1] = false;
      // @ts-ignore
      else player2Skill1Checkbox.checked = true;
    }
  });
  player2Skill2Checkbox.addEventListener('change', () => {
    // @ts-ignore
    if (player2Skill2Checkbox.checked === true)
      SkillTypeForPlayer2Available[2] = true;
    // @ts-ignore
    else if (player2Skill2Checkbox.checked === false) {
      if (CountAvailable(SkillTypeForPlayer2Available) >= 2)
        SkillTypeForPlayer2Available[2] = false;
      // @ts-ignore
      else player2Skill2Checkbox.checked = true;
    }
  });
  player2Skill3Checkbox.addEventListener('change', () => {
    // @ts-ignore
    if (player2Skill3Checkbox.checked === true)
      SkillTypeForPlayer2Available[3] = true;
    // @ts-ignore
    else if (player2Skill3Checkbox.checked === false) {
      if (CountAvailable(SkillTypeForPlayer2Available) >= 2)
        SkillTypeForPlayer2Available[3] = false;
      // @ts-ignore
      else player2Skill3Checkbox.checked = true;
    }
  });
  player2Skill4Checkbox.addEventListener('change', () => {
    // @ts-ignore
    if (player2Skill4Checkbox.checked === true)
      SkillTypeForPlayer2Available[4] = true;
    // @ts-ignore
    else if (player2Skill4Checkbox.checked === false) {
      if (CountAvailable(SkillTypeForPlayer2Available) >= 2)
        SkillTypeForPlayer2Available[4] = false;
      // @ts-ignore
      else player2Skill4Checkbox.checked = true;
    }
  });
  player2Skill5Checkbox.addEventListener('change', () => {
    // @ts-ignore
    if (player2Skill5Checkbox.checked === true)
      SkillTypeForPlayer2Available[5] = true;
    // @ts-ignore
    else if (player2Skill5Checkbox.checked === false) {
      if (CountAvailable(SkillTypeForPlayer2Available) >= 2)
        SkillTypeForPlayer2Available[5] = false;
      // @ts-ignore
      else player2Skill5Checkbox.checked = true;
    }
  });
  player2Skill6Checkbox.addEventListener('change', () => {
    // @ts-ignore
    if (player2Skill6Checkbox.checked === true)
      SkillTypeForPlayer2Available[6] = true;
    // @ts-ignore
    else if (player2Skill6Checkbox.checked === false) {
      if (CountAvailable(SkillTypeForPlayer2Available) >= 2)
        SkillTypeForPlayer2Available[6] = false;
      // @ts-ignore
      else player2Skill6Checkbox.checked = true;
    }
  });
  player2Skill7Checkbox.addEventListener('change', () => {
    // @ts-ignore
    if (player2Skill7Checkbox.checked === true)
      SkillTypeForPlayer2Available[7] = true;
    // @ts-ignore
    else if (player2Skill7Checkbox.checked === false) {
      if (CountAvailable(SkillTypeForPlayer2Available) >= 2)
        SkillTypeForPlayer2Available[7] = false;
      // @ts-ignore
      else player2Skill7Checkbox.checked = true;
    }
  });

  const player1_1_step = document.getElementById('player1-1-step-serve');
  player1_1_step.addEventListener('change', () => {
    // @ts-ignore
    player1Skill0Checkbox.checked = player1_1_step.checked;
    // @ts-ignore
    player1Skill1Checkbox.checked = player1_1_step.checked;
    // @ts-ignore
    player1Skill2Checkbox.checked = player1_1_step.checked;
    // @ts-ignore
    player1Skill3Checkbox.checked = player1_1_step.checked;
    // @ts-ignore
    player1Skill4Checkbox.checked = player1_1_step.checked;
    // @ts-ignore
    player1Skill5Checkbox.checked = player1_1_step.checked;
    // @ts-ignore
    player1Skill6Checkbox.checked = player1_1_step.checked;
    // @ts-ignore
    player1Skill7Checkbox.checked = player1_1_step.checked;
    for (let i = 0; i < 8; i++) {
      // @ts-ignore
      SkillTypeForPlayer1Available[i] = player1_1_step.checked;
    }
    if (CountAvailable(SkillTypeForPlayer1Available) === 0) {
      // @ts-ignore
      player1Skill1Checkbox.checked = true;
      SkillTypeForPlayer1Available[1] = true;
    }
  });

  const player2_1_step = document.getElementById('player2-1-step-serve');
  player2_1_step.addEventListener('change', () => {
    // @ts-ignore
    player2Skill0Checkbox.checked = player2_1_step.checked;
    // @ts-ignore
    player2Skill1Checkbox.checked = player2_1_step.checked;
    // @ts-ignore
    player2Skill2Checkbox.checked = player2_1_step.checked;
    // @ts-ignore
    player2Skill3Checkbox.checked = player2_1_step.checked;
    // @ts-ignore
    player2Skill4Checkbox.checked = player2_1_step.checked;
    // @ts-ignore
    player2Skill5Checkbox.checked = player2_1_step.checked;
    for (let i = 0; i < 6; i++) {
      // @ts-ignore
      SkillTypeForPlayer2Available[i] = player2_1_step.checked;
    }
    if (CountAvailable(SkillTypeForPlayer2Available) === 0) {
      // @ts-ignore
      player2Skill1Checkbox.checked = true;
      SkillTypeForPlayer2Available[1] = true;
    }
  });

  const player1_tail = document.getElementById('player1-tail-serve');
  player1_tail.addEventListener('change', () => {
    // @ts-ignore
    player1Skill8Checkbox.checked = player1_tail.checked;
    // @ts-ignore
    player1Skill9Checkbox.checked = player1_tail.checked;
    for (let i = 8; i < 10; i++) {
      // @ts-ignore
      SkillTypeForPlayer1Available[i] = player1_tail.checked;
    }
    if (CountAvailable(SkillTypeForPlayer1Available) === 0) {
      // @ts-ignore
      player1Skill1Checkbox.checked = true;
      SkillTypeForPlayer1Available[1] = true;
    }
  });

  const player2_tail = document.getElementById('player2-tail-serve');
  player2_tail.addEventListener('change', () => {
    // @ts-ignore
    player2Skill6Checkbox.checked = player2_tail.checked;
    // @ts-ignore
    player2Skill7Checkbox.checked = player2_tail.checked;
    for (let i = 6; i < 8; i++) {
      // @ts-ignore
      SkillTypeForPlayer2Available[i] = player2_tail.checked;
    }
    if (CountAvailable(SkillTypeForPlayer2Available) === 0) {
      // @ts-ignore
      player2Skill1Checkbox.checked = true;
      SkillTypeForPlayer2Available[1] = true;
    }
  });

  // Every control above has updated the settings by the time its change event
  // bubbles up to here.
  document.getElementById('setting').addEventListener('change', () => {
    showAILevel();
    saveAISettings();
  });
  document
    .getElementById('reset-ai-settings-btn')
    .addEventListener('click', () => {
      applyAISettings(DEFAULT_AI_SETTINGS);
      saveAISettings();
    });
  applyAISettings(loadAISettings());

  const saveReplayBtn = document.getElementById('save-replay-btn');
  replaySaver.onHasMatchChange = (hasMatch) => {
    // @ts-ignore
    saveReplayBtn.disabled = !hasMatch;
  };
  saveReplayBtn.addEventListener('click', () => {
    replaySaver.saveAsFile();
  });
}

if (document.getElementById('capability')) {
  setUpAISettingsUI();
}
