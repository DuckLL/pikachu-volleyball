/**
 * Manages event listeners relevant to the UI (menu bar, buttons, etc.) of the web page
 */
'use strict';

import { replaySaver } from './replay/replay_saver.js';
import { confirmRestart } from './confirm_restart.js';
import { localStorageWrapper } from './utils/local_storage_wrapper.js';

// The AI engines, released ones included, read their settings from this module.
export {
  SkillTypeForPlayer1Available,
  SkillTypeForPlayer2Available,
  capability,
  defense,
  delay,
} from './ai_settings.js';

/** @typedef {import('./pikavolley.js').PikachuVolleyball} PikachuVolleyball */
/** @typedef {import('pixi.js-legacy').Ticker} Ticker */
/** @typedef {{graphic?: string, bgm?: string, sfx?: string, speed?: string, winningScore?: string}} SharedOptions */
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

const SPEED_FPS = { slow: 20, medium: 25, fast: 30 };

const DEFAULT_SHARED_OPTIONS = {
  graphic: 'soft',
  bgm: 'off',
  sfx: 'stereo',
  speed: 'fast',
  winningScore: '15',
};

/** For each option, the button of each of its values */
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
   * @param {number} reason PauseReason enum
   * @return {boolean}
   */
  has: function (reason) {
    return this._reasons.has(reason);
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
  const applyOptions = (options) => {
    for (const [name, value] of Object.entries(options)) {
      for (const [v, buttonId] of Object.entries(
        SHARED_OPTION_BUTTON_IDS[name]
      )) {
        document
          .getElementById(buttonId)
          .classList.toggle('selected', v === value);
      }
    }
    if (options.graphic) {
      document
        .getElementById('game-canvas')
        .classList.toggle('graphic-soft', options.graphic === 'soft');
    }
    if (options.bgm) {
      pikaVolley.audio.turnBGMVolume(options.bgm === 'on');
    }
    if (options.sfx) {
      pikaVolley.audio.turnSFXVolume(options.sfx !== 'off');
      pikaVolley.isStereoSound = options.sfx === 'stereo';
    }
    if (options.speed) {
      pikaVolley.normalFPS = SPEED_FPS[options.speed];
      ticker.maxFPS = pikaVolley.normalFPS;
    }
    if (options.winningScore) {
      pikaVolley.winningScore = Number(options.winningScore);
    }
    if (options.speed || options.winningScore) {
      replaySaver.recordOptions(pikaVolley.optionsForReplay);
    }
  };

  /**
   * @returns {SharedOptions}
   */
  const loadOptions = () => {
    const options = { ...DEFAULT_SHARED_OPTIONS };
    for (const name of Object.keys(options)) {
      const saved = localStorageWrapper.get(`pv-offline-${name}`);
      if (saved in SHARED_OPTION_BUTTON_IDS[name]) {
        options[name] = saved;
      }
    }
    return options;
  };

  /**
   * @param {SharedOptions} options
   */
  const applyAndSaveOptions = (options) => {
    applyOptions(options);
    for (const [name, value] of Object.entries(options)) {
      localStorageWrapper.set(`pv-offline-${name}`, value);
    }
  };

  applyOptions(loadOptions());

  setUpBtns(pikaVolley, applyAndSaveOptions);
  setUpToShowDropdownsAndSubmenus(pikaVolley);

  // A button keeps the focus after it is used, and would then take player 2's
  // Enter. Leave it only on the buttons that open a menu, for keyboard users.
  window.addEventListener('click', (event) => {
    const button = /** @type {Element} */ (event.target).closest('button');
    if (
      button &&
      (event.detail > 0 || !button.matches('.dropdown-btn, .submenu-btn'))
    ) {
      button.blur();
    }
  });

  // hide or show menubar if the user presses the "esc" key; "P" pauses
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
      if (
        aboutBox.classList.contains('hidden') &&
        event.target === document.body
      ) {
        event.preventDefault(); // it would scroll the page
      }
    } else if (
      event.code === 'KeyP' &&
      !event.repeat &&
      !(event.ctrlKey || event.metaKey || event.altKey) &&
      !pauseResumeManager.has(PauseReason.messageBox)
    ) {
      document.getElementById('pause-btn').click();
    }
  });
}

/**
 * @param {string[]} ids of buttons
 * @param {boolean} disabled
 */
function setDisabled(ids, disabled) {
  for (const id of ids) {
    // @ts-ignore
    document.getElementById(id).disabled = disabled;
  }
}

/**
 * Attach event listeners to the buttons
 * @param {PikachuVolleyball} pikaVolley
 * @param {(options: SharedOptions) => void} applyAndSaveOptions
 */
function setUpBtns(pikaVolley, applyAndSaveOptions) {
  const dropdownBtns = ['game-dropdown-btn', 'options-dropdown-btn'];
  setDisabled([...dropdownBtns, 'about-btn'], false);

  const pauseBtn = document.getElementById('pause-btn');
  const pausedNotice = document.getElementById('paused-notice');
  const setPaused = (paused) => {
    pauseBtn.classList.toggle('selected', paused);
    pausedNotice.classList.toggle('hidden', !paused);
    if (paused) {
      pauseResumeManager.pause(pikaVolley, PauseReason.pauseBtn);
    } else {
      pauseResumeManager.resume(pikaVolley, PauseReason.pauseBtn);
    }
  };
  pauseBtn.addEventListener('click', () => {
    setPaused(!pauseBtn.classList.contains('selected'));
  });
  pausedNotice.addEventListener('click', () => setPaused(false));

  document.getElementById('restart-btn').addEventListener('click', () => {
    if (pikaVolley.isInGame && !confirmRestart('restart')) {
      return;
    }
    setPaused(false);
    pikaVolley.restart();
  });

  for (const name of ['graphic', 'bgm', 'sfx', 'speed']) {
    for (const [value, buttonId] of Object.entries(
      SHARED_OPTION_BUTTON_IDS[name]
    )) {
      document.getElementById(buttonId).addEventListener('click', () => {
        applyAndSaveOptions({ [name]: value });
      });
    }
  }

  /** @param {HTMLElement} box a message box, over the paused game */
  const openNotice = (box) => {
    box.classList.remove('hidden');
    setDisabled([...dropdownBtns, 'about-btn'], true);
    pauseResumeManager.pause(pikaVolley, PauseReason.messageBox);
  };
  const scoreReachedNotice = document.getElementById('notice-box-1');
  const practiceModeNotice = document.getElementById('notice-box-2');
  for (const [box, okBtnId] of /** @type {[HTMLElement, string][]} */ ([
    [scoreReachedNotice, 'notice-ok-btn-1'],
    [practiceModeNotice, 'notice-ok-btn-2'],
  ])) {
    document.getElementById(okBtnId).addEventListener('click', () => {
      box.classList.add('hidden');
      setDisabled([...dropdownBtns, 'about-btn'], false);
      pauseResumeManager.resume(pikaVolley, PauseReason.messageBox);
    });
  }

  function isWinningScoreAlreadyReached(winningScore) {
    const isGamePlaying =
      pikaVolley.state === pikaVolley.round ||
      pikaVolley.state === pikaVolley.afterEndOfRound ||
      pikaVolley.state === pikaVolley.beforeStartOfNextRound;
    return isGamePlaying && Math.max(...pikaVolley.scores) >= winningScore;
  }
  for (const [winningScore, buttonId] of Object.entries(
    SHARED_OPTION_BUTTON_IDS.winningScore
  )) {
    const button = document.getElementById(buttonId);
    button.addEventListener('click', () => {
      if (button.classList.contains('selected')) {
        return;
      }
      if (pikaVolley.isPracticeMode) {
        openNotice(practiceModeNotice);
      } else if (isWinningScoreAlreadyReached(Number(winningScore))) {
        document.getElementById('winning-score-in-notice-box-1').textContent =
          winningScore;
        openNotice(scoreReachedNotice);
      } else {
        applyAndSaveOptions({ winningScore });
      }
    });
  }

  const practiceModeOnBtn = document.getElementById('practice-mode-on-btn');
  const practiceModeOffBtn = document.getElementById('practice-mode-off-btn');
  const setPracticeMode = (on) => {
    practiceModeOnBtn.classList.toggle('selected', on);
    practiceModeOffBtn.classList.toggle('selected', !on);
    pikaVolley.isPracticeMode = on;
  };
  practiceModeOnBtn.addEventListener('click', () => setPracticeMode(true));
  practiceModeOffBtn.addEventListener('click', () => setPracticeMode(false));

  document
    .getElementById('reset-to-default-btn')
    .addEventListener('click', () => {
      applyAndSaveOptions(DEFAULT_SHARED_OPTIONS);
    });

  const aboutBox = document.getElementById('about-box');
  const showAboutBox = (show) => {
    aboutBox.classList.toggle('hidden', !show);
    setDisabled(dropdownBtns, show);
    if (show) {
      pauseResumeManager.pause(pikaVolley, PauseReason.messageBox);
    } else {
      pauseResumeManager.resume(pikaVolley, PauseReason.messageBox);
    }
  };
  document.getElementById('about-btn').addEventListener('click', () => {
    showAboutBox(aboutBox.classList.contains('hidden'));
  });
  document.getElementById('close-about-btn').addEventListener('click', () => {
    showAboutBox(false);
  });

  const saveReplayBtn = document.getElementById('save-replay-btn');
  saveReplayBtn.addEventListener('click', () => replaySaver.saveAsFile());
  replaySaver.onHasMatchChange = (hasMatch) => {
    setDisabled([saveReplayBtn.id], !hasMatch);
  };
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
  // Mouseover, and click for a touch device equipped with a physical keyboard
  for (const name of [
    'graphic',
    'bgm',
    'sfx',
    'speed',
    'winning-score',
    'practice-mode',
  ]) {
    const button = document.getElementById(`${name}-submenu-btn`);
    for (const type of ['mouseover', 'click']) {
      button.addEventListener(type, () => {
        showSubmenu(button.id, `${name}-submenu`);
      });
    }
  }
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
