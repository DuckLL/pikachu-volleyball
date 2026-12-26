/**
 * Registers the service worker, which makes the game playable offline, and
 * asks before an update replaces the page. In production builds only.
 * Based on: https://developers.google.com/web/tools/workbox/guides/advanced-recipes
 */
'use strict';
import { Workbox } from 'workbox-window';

if ('serviceWorker' in navigator) {
  const replay = document.getElementById('replay-view');
  const workbox = new Workbox(replay ? '../../sw.js' : '../sw.js');

  // An updated service worker is installed and waits to take over.
  workbox.addEventListener('waiting', () => {
    const box = document.getElementById('update-notification-message-box');
    if (!box) return; // Never interrupt an open replay or export.
    document.getElementById('update-now').addEventListener('click', () => {
      box.classList.add('hidden');
      workbox.addEventListener('controlling', () => window.location.reload());
      workbox.messageSkipWaiting();
    });
    document.getElementById('later').addEventListener('click', () => {
      box.classList.add('hidden');
    });
    box.classList.remove('hidden');
  });

  workbox
    .register()
    .catch((error) => console.warn('Offline cache unavailable', error));
}
