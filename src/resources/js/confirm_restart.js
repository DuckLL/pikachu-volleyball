/**
 * Asks before something throws away the game in progress.
 */
'use strict';

const MESSAGES = {
  restart: {
    zh: '重新開始會清除目前的比分與對戰紀錄（重播）。確定要重來嗎？',
    en: 'Restarting clears the current score and replay record. Restart?',
    ko: '다시 시작하면 현재 점수와 리플레이 기록이 지워집니다. 다시 시작하시겠습니까?',
  },
  aiVersion: {
    zh: '更換 AI 版本會重新開始遊戲，目前的比分與對戰紀錄（重播）都會清除。確定要更換嗎？',
    en: 'Changing the AI version restarts the game and clears the current score and replay record. Change it?',
    ko: 'AI 버전을 바꾸면 게임이 다시 시작되고 현재 점수와 리플레이 기록이 지워집니다. 바꾸시겠습니까?',
  },
};

/**
 * @param {keyof typeof MESSAGES} action
 * @return {boolean} whether to go ahead
 */
export function confirmRestart(action) {
  const messages = MESSAGES[action];
  return window.confirm(messages[document.documentElement.lang] || messages.en);
}
