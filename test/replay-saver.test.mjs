// The options written to a replay file must be the ones the game is played
// under, or the replay ends its games at another score than the players did.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const url = new URL(
  '../src/resources/js/replay/replay_saver.js',
  import.meta.url
);
const source = fs.readFileSync(url, 'utf8').replace(/^import .*$/gm, '');
const { replaySaver } = await import(
  'data:text/javascript,' +
    encodeURIComponent(
      `const convertUserInputTo5bitNumber = () => 0;\n${source}`
    )
);

test('a restart drops the last game and keeps the options in effect', () => {
  replaySaver.recordInputs({}, {});
  replaySaver.recordChats('hi', 1);
  replaySaver.recordOptions({ speed: 'slow', winningScore: 5 });

  replaySaver.cleanRecord({ speed: 'slow', winningScore: 5 });

  assert.deepEqual(replaySaver.inputs, []);
  assert.deepEqual(replaySaver.chats, []);
  assert.deepEqual(replaySaver.options, [
    [0, { speed: 'slow', winningScore: 5 }],
  ]);

  replaySaver.recordInputs({}, {});
  replaySaver.recordOptions({ speed: 'fast', winningScore: 5 });
  assert.deepEqual(replaySaver.options[1], [
    1,
    { speed: 'fast', winningScore: 5 },
  ]);
});
