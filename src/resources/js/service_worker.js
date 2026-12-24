/**
 * Registers the service worker, which makes the game playable offline, and
 * asks before an update replaces the page. In production builds only.
 * Based on: https://developers.google.com/web/tools/workbox/guides/advanced-recipes
 */
'use strict';
import { Workbox } from 'workbox-window';

if ('serviceWorker' in navigator) {
  const workbox = new Workbox('../sw.js');

  // An updated service worker is installed and waits to take over.
  workbox.addEventListener('waiting', () => {
    const box = document.getElementById('update-notification-message-box');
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

  workbox.register();
}
