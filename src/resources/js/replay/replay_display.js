import { localStorageWrapper } from '../utils/local_storage_wrapper.js';

const get = (id) => document.getElementById(id);
const LAYOUT_KEY = 'pv-replay-layout';

// Identity 0 is the room creator, even when playing on the right.
export class ReplayNames {
  constructor(nicknames) {
    this.original = [0, 1].map((i) => String(nicknames?.[i] ?? ''));
    this.alias = ['', ''];
  }

  edit(identity, value) {
    const text = value.trim();
    this.alias[identity] = text === this.original[identity].trim() ? '' : text;
  }

  label(side, swapped) {
    const i = swapped ? 1 - side : side;
    return {
      text: this.alias[i] || this.original[i],
      mark: this.alias[i] ? ' *' : '',
    };
  }
}

export function restoreLayout(raw, ids) {
  let saved;
  try {
    saved = JSON.parse(raw);
  } catch {
    // Ignore corrupt preferences.
  }
  const valid = Array.isArray(saved?.order)
    ? saved.order.filter((id) => ids.includes(id))
    : [];
  return {
    order: [...new Set([...valid, ...ids])],
    pinned: saved?.pinned !== false,
  };
}

function setupLayout() {
  const view = get('replay-view');
  const panel = get('match-panel');
  const dialog = get('layout-dialog');
  const list = get('layout-list');
  const pin = get('pin-matches');
  const wide = window.matchMedia('(min-width: 740px)');
  const rows = [...list.children];
  const ids = rows.map((row) => row.dataset.target);
  let layout = restoreLayout(localStorageWrapper.get(LAYOUT_KEY), ids);

  function apply() {
    const sidebar = wide.matches && layout.pinned && !panel.hidden;
    const container = get('flex-container');
    container.classList.toggle('inline-matches', !sidebar);
    if (sidebar) container.insertBefore(panel, get('play-mark'));
    for (const id of layout.order) {
      if (sidebar && id === panel.id) continue;
      view.appendChild(get(id));
    }
  }
  function updateButtons() {
    for (const row of rows) {
      row.querySelector('.up').disabled = row === list.firstElementChild;
      row.querySelector('.down').disabled = row === list.lastElementChild;
    }
  }
  for (const row of rows) {
    const title = row.textContent.trim();
    for (const direction of ['up', 'down']) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = direction;
      button.textContent = direction === 'up' ? '↑' : '↓';
      button.setAttribute(
        'aria-label',
        title + ' · ' + list.dataset[direction]
      );
      button.onclick = () => {
        if (direction === 'up')
          list.insertBefore(row, row.previousElementSibling);
        else list.insertBefore(row.nextElementSibling, row);
        updateButtons();
        (button.disabled
          ? row.querySelector('button:enabled')
          : button
        ).focus();
      };
      row.appendChild(button);
    }
  }
  function display(value) {
    pin.checked = value.pinned;
    for (const id of value.order) list.appendChild(rows[ids.indexOf(id)]);
    updateButtons();
  }
  get('edit-layout').onclick = () => {
    display(layout);
    dialog.showModal();
  };
  get('reset-layout').onclick = () => display({ order: ids, pinned: true });
  dialog.querySelector('[value=cancel]').onclick = () => dialog.close();
  dialog.querySelector('form').onsubmit = () => {
    layout = {
      order: [...list.children].map((row) => row.dataset.target),
      pinned: pin.checked,
    };
    localStorageWrapper.set(LAYOUT_KEY, JSON.stringify(layout));
    apply();
  };
  wide.addEventListener('change', apply);
  apply();
}

export function setupReplayDisplay(replay) {
  get('display-actions').hidden = false;
  setupLayout();
  const dialog = get('names-dialog');
  const fields = [get('left-name'), get('right-name')];
  const names = replay.names;
  let identities;
  function edit(side) {
    identities = replay.isRoomCreatorPlayer2 ? [1, 0] : [0, 1];
    fields.forEach((field, i) => {
      const identity = identities[i];
      field.placeholder = names.original[identity];
      field.value = names.alias[identity];
    });
    dialog.showModal();
    fields[side].select();
  }
  get('edit-names').onclick = () => edit(0);
  for (const side of [0, 1]) {
    const label = get('player' + (side + 1) + '-nickname');
    label.onclick = () => edit(side);
    label.onkeydown = (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        event.stopPropagation();
        edit(side);
      }
    };
  }
  get('reset-names').onclick = () =>
    fields.forEach((field) => {
      field.value = '';
    });
  dialog.querySelector('[value=cancel]').onclick = () => dialog.close();
  dialog.querySelector('form').onsubmit = () => {
    fields.forEach((field, i) => names.edit(identities[i], field.value));
    replay.showPlayerLabels();
    get('clip-names').dispatchEvent(new Event('change', { bubbles: true }));
  };
}
