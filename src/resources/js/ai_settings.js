/**
 * The AI settings: what the AI engines read (through ui.js), and their
 * controls in the settings box; the level is in the menu bar.
 */
'use strict';

import { localStorageWrapper } from './utils/local_storage_wrapper.js';

/** Serves each player's AI may use; at least one is always true */
export var SkillTypeForPlayer1Available = Array(10).fill(true);
export var SkillTypeForPlayer2Available = Array(8).fill(true);
export var capability = {
  serve: false,
  fancy: true,
  block: true,
  diving: true,
  anti_block: true,
  early_ball: false,
  jump: false,
  unbeaten: false,
};
export var delay = 0; // 3 is good
export var defense = 4; // mid, mid_mirror, mirror, predict, close

const MAX_DELAY = 30;
const switches = Object.keys(capability).filter((key) => key !== 'unbeaten');

/** Values of the capabilities in order, then delay and defense */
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
const serves = [SkillTypeForPlayer1Available, SkillTypeForPlayer2Available];

/** Checkboxes that switch a range of serves at once: [from, to) */
const SERVE_GROUPS = [
  { id: 'player1-1-step-serve', player: 0, from: 0, to: 8 },
  { id: 'player1-tail-serve', player: 0, from: 8, to: 10 },
  { id: 'player2-1-step-serve', player: 1, from: 0, to: 6 },
  { id: 'player2-tail-serve', player: 1, from: 6, to: 8 },
];

/** @param {string} id */
const getInput = (id) =>
  /** @type {HTMLInputElement} */ (document.getElementById(id));

const serveCheckboxId = (player, i) =>
  `player-${player + 1}-skill-${i}-checkbox`;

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
  for (const [key, max] of Object.entries({ defense: 4, delay: MAX_DELAY })) {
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
    if (key !== 'unbeaten') setControl(key, 'checked', on);
  }
  defense = settings.defense;
  delay = settings.delay;
  setControl('defense', 'value', defense);
  setControl('delay', 'value', delay);
  serves.forEach((available, player) => {
    settings[`serves${player + 1}`].forEach((on, i) => {
      available[i] = on;
      setControl(serveCheckboxId(player, i), 'checked', on);
    });
  });
  showServeGroups();
  showAILevel();
}

/** Show the level whose settings are in effect, or "custom" if none is. */
function showAILevel() {
  const now = [...switches.map((key) => capability[key]), delay, defense];
  const i = level.findIndex((l) => l.every((value, j) => value === now[j]));
  // Level 999 extends level 10. Changing a gameplay switch exits the preset.
  if (i !== 10) capability.unbeaten = false;
  const levels = getInput('ai-level');
  levels.value =
    capability.unbeaten && !levels.options.namedItem('level-999')?.disabled
      ? '999'
      : i < 0
      ? 'custom'
      : String(i);
}

/** Check the group checkboxes whose serves are all on. */
function showServeGroups() {
  for (const { id, player, from, to } of SERVE_GROUPS) {
    getInput(id).checked = serves[player].slice(from, to).every(Boolean);
  }
}

/**
 * Switch a range of serves; the flat serve (1) stays if none would be left.
 * @param {number} player 0 or 1
 * @param {number} from
 * @param {number} to not included
 * @param {boolean} on
 */
function switchServes(player, from, to, on) {
  const available = serves[player];
  available.fill(on, from, to);
  if (!available.includes(true)) {
    available[to - from === 1 ? from : 1] = true;
  }
  available.forEach((isOn, i) => {
    getInput(serveCheckboxId(player, i)).checked = isOn;
  });
  showServeGroups();
}

/**
 * Wire up the controls. Runs as soon as this module loads, so the settings
 * can be changed before the game starts. Pages without them (the replay
 * viewer, which only reads the settings through the physics engines) skip it.
 */
function setUpAISettingsUI() {
  for (const key of switches) {
    getInput(key).addEventListener('change', () => {
      capability[key] = getInput(key).checked;
    });
  }
  getInput('defense').addEventListener('change', () => {
    defense = parseInt(getInput('defense').value);
  });
  getInput('delay').addEventListener('change', () => {
    const value = parseInt(getInput('delay').value) || 0;
    delay = Math.min(Math.max(value, 0), MAX_DELAY);
    getInput('delay').value = String(delay);
  });
  serves.forEach((available, player) => {
    available.forEach((_, i) => {
      const checkbox = getInput(serveCheckboxId(player, i));
      checkbox.addEventListener('change', () => {
        switchServes(player, i, i + 1, checkbox.checked);
      });
    });
  });
  for (const { id, player, from, to } of SERVE_GROUPS) {
    getInput(id).addEventListener('change', () => {
      switchServes(player, from, to, getInput(id).checked);
    });
  }

  // Every control above has updated the settings by the time its change event
  // bubbles up to here.
  document.getElementById('setting').addEventListener('change', () => {
    showAILevel();
    saveAISettings();
  });

  const levelSelect = getInput('ai-level');
  levelSelect.addEventListener('change', () => {
    levelSelect.blur(); // hand the keyboard back to the game
    const unbeaten = levelSelect.value === '999';
    const values = level[unbeaten ? 10 : Number(levelSelect.value)];
    if (!values) return;
    const capabilities = switches.map((key, i) => [key, values[i]]);
    const [levelDelay, levelDefense] = values.slice(-2);
    applyAISettings({
      ...currentAISettings(),
      capability: { ...Object.fromEntries(capabilities), unbeaten },
      delay: levelDelay,
      defense: levelDefense,
    });
    saveAISettings();
  });

  document
    .getElementById('reset-ai-settings-btn')
    .addEventListener('click', () => {
      applyAISettings(DEFAULT_AI_SETTINGS);
      saveAISettings();
    });

  applyAISettings(loadAISettings());
}

if (document.getElementById('capability')) {
  setUpAISettingsUI();
}
