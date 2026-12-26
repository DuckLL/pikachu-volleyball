/**
 * "AI 版本" select in the settings box: play against any released AI engine with
 * today's UI. Engines are extracted from the git tags by
 * scripts/extract-engines.mjs and loaded on demand.
 *
 * The choice is remembered until a newer AI is released, and ?ai=<id> in the URL overrides it (the old
 * /version/<code>/ pages redirect there).
 */
'use strict';

import { capability } from './ai_settings.js';
import { confirmRestart } from './confirm_restart.js';
import { AI_ENGINES, DEFAULT_AI_ENGINE } from './engines/index.js';
import { localStorageWrapper } from './utils/local_storage_wrapper.js';

/** @typedef {import('./pikavolley.js').PikachuVolleyball} PikachuVolleyball */

const STORAGE_KEY = 'pv-offline-aiVersion';

/** Every AI setting in the about box; an engine's "options" name the ones it reads. */
const AI_OPTION_IDS = [
  'serve',
  'fancy',
  'block',
  'diving',
  'anti_block',
  'early_ball',
  'jump',
  'defense',
  'delay',
];

/**
 * @param {string|null} id
 * @return {import('./engines/index.js').AIEngine|undefined}
 */
function findEngine(id) {
  return AI_ENGINES.find((engine) => engine.id === id);
}

/**
 * The choice is stored as "<chosen id>@<newest id at that time>". It lapses
 * when a newer AI is released, so that everyone gets to play it; so do the
 * choices stored before the newest id was recorded.
 * @return {import('./engines/index.js').AIEngine|undefined}
 */
function loadChoice() {
  const [id, newest] = (localStorageWrapper.get(STORAGE_KEY) || '').split('@');
  return newest === DEFAULT_AI_ENGINE.id ? findEngine(id) : undefined;
}

/**
 * Grey out the AI settings the selected engine does not read.
 * @param {import('./engines/index.js').AIEngine} engine
 */
function showSupportedOptions(engine) {
  const levels = /** @type {HTMLSelectElement} */ (
    document.getElementById('ai-level')
  );
  const unbeaten = levels?.options.namedItem('level-999');
  if (unbeaten) {
    unbeaten.disabled = !engine.options.includes('unbeaten');
    // Historical engines already see the level 10 switches. Keep the
    // preferred preset intact across URL overrides and failed loads.
    if (capability.unbeaten) levels.value = unbeaten.disabled ? '10' : '999';
  }
  for (const id of AI_OPTION_IDS) {
    const element = /** @type {HTMLInputElement|null} */ (
      document.getElementById(id)
    );
    if (!element) {
      continue;
    }
    const supported = engine.options.includes(id);
    element.disabled = !supported;
    element.parentElement.classList.toggle('unsupported', !supported);
  }
}

/** @type {PikachuVolleyball|null} set once the game exists (after "Play") */
let game = null;
/** @type {HTMLSelectElement} */
let select;

/**
 * Load the engine into the game, or just remember it if the game has not
 * been created yet.
 * @param {import('./engines/index.js').AIEngine} engine
 */
async function apply(engine) {
  select.value = engine.id;
  showSupportedOptions(engine);
  if (!game || engine.id === game.aiVersion) {
    return;
  }
  select.disabled = true;
  try {
    const engineModule = await engine.load();
    game.setAIEngine(engine.id, engineModule);
  } catch (err) {
    console.error(`could not load AI ${engine.id}`, err);
    select.value = game.aiVersion;
    showSupportedOptions(findEngine(game.aiVersion) || DEFAULT_AI_ENGINE);
  } finally {
    select.disabled = false;
  }
}

/**
 * Fill the select as soon as the page loads, so a version can be picked
 * before the game starts.
 */
export function setUpAIVersionSelect() {
  select = /** @type {HTMLSelectElement} */ (
    document.getElementById('ai-version')
  );
  for (const engine of AI_ENGINES) {
    const option = document.createElement('option');
    option.value = engine.id;
    option.textContent = engine.date
      ? `${engine.id} (${engine.date})`
      : engine.id;
    select.appendChild(option);
  }
  select.addEventListener('change', () => {
    // Hand the keyboard back to the game; arrow keys are player 2's controls.
    select.blur();
    const engine = findEngine(select.value);
    if (engine && game && game.isInGame && engine.id !== game.aiVersion) {
      if (!confirmRestart('aiVersion')) {
        select.value = game.aiVersion;
        return;
      }
    }
    if (engine) {
      localStorageWrapper.set(
        STORAGE_KEY,
        `${engine.id}@${DEFAULT_AI_ENGINE.id}`
      );
      apply(engine);
    }
  });
  const fromUrl = findEngine(new URLSearchParams(location.search).get('ai'));
  apply(fromUrl || loadChoice() || DEFAULT_AI_ENGINE);
}

/**
 * Hand the game to the select once it exists, and load the chosen engine.
 * @param {PikachuVolleyball} pikaVolley
 */
export function setUpAIVersion(pikaVolley) {
  game = pikaVolley;
  apply(findEngine(select.value) || DEFAULT_AI_ENGINE);
}
