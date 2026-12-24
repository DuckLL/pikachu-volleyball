'use strict';

import { localStorageWrapper } from './local_storage_wrapper.js';

/** Read by src/index.html, which sends visitors to a language's page. */
const STORAGE_KEY = 'pv-language';

/**
 * Remember the language picked with the links on the start screen.
 */
export function rememberLanguageChoice() {
  document.querySelectorAll('.languages a').forEach((link) => {
    link.addEventListener('click', () => {
      const [, language] = link.getAttribute('href').split('/');
      localStorageWrapper.set(STORAGE_KEY, language);
    });
  });
}
