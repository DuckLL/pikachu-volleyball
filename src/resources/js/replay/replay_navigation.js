const byId = (id) => document.getElementById(id);

function button(text, action) {
  const node = document.createElement('button');
  node.type = 'button';
  node.textContent = text;
  node.addEventListener('click', action);
  return node;
}

// Scroll only the list, keeping the court still during playback.
function reveal(list, item) {
  const { top, bottom } = item.getBoundingClientRect();
  const bounds = list.getBoundingClientRect();
  if (top < bounds.top) list.scrollTop += top - bounds.top;
  else if (bottom > bounds.bottom) list.scrollTop += bottom - bounds.bottom;
}

function label(text) {
  const node = document.createElement('span');
  node.textContent = text;
  return node;
}

export function createNavigation(index, length, seek, clock, selectClip) {
  const panel = byId('match-panel');
  const words = panel.dataset;
  const games = byId('match-list');
  const rows = byId('point-list');
  const hint = byId('list-hint');
  const points = byId('all-points');
  const highlights = byId('highlights');
  const prev = byId('prev-point');
  const next = byId('next-point');
  const before = byId('before-point');
  const whole = byId('clip-point');
  const moment = byId('clip-moment');
  const back = byId('prev-frame');
  const forward = byId('next-frame');
  const count = byId('frame-count');
  let current = 0,
    selected = -1,
    featured = false;
  let entries = [];
  let active;

  index.games.forEach((game, i) => {
    const node = button('#' + (i + 1), () =>
      seek(game.firstServe ?? game.frame, false)
    );
    node.append(label(game.scores.join(' : ')));
    if (!game.complete) node.append(label(words.unfinished));
    if (i && game.swapped !== index.games[i - 1].swapped)
      node.append(label(words.swapped));
    games.append(node);
  });

  function render() {
    const game = index.games[selected];
    points.setAttribute('aria-pressed', String(!featured));
    highlights.setAttribute('aria-pressed', String(featured));
    hint.textContent = featured ? hint.dataset.highlights : hint.dataset.points;
    entries = featured
      ? [...game.highlights].sort((a, b) => b.best.weight - a.best.weight)
      : game.points;
    rows.replaceChildren();
    if (!entries.length)
      rows.textContent = featured ? words.noHighlights : words.noPoints;
    for (const entry of entries) {
      const event = featured ? entry.best : entry;
      const row = button('', () => {
        selectClip(event);
        seek(event.clip, true);
        const court = byId('game-canvas-container');
        if (court.getBoundingClientRect().top < 0)
          court.scrollIntoView({ block: 'start' });
      });
      row.append(
        label(clock(event.time)),
        label(entry.scores?.join(' : ') ?? words.unfinished)
      );
      if (featured) {
        const stat = entry.best;
        const key = stat.dives
          ? 'dives'
          : stat.combo >= 3
          ? 'combo'
          : stat.turns >= 2
          ? 'turns'
          : 'fast';
        row.append(label(words[key] + ' ×' + stat[key]));
      } else {
        const i = game.points.indexOf(entry);
        const winner =
          entry.scores[0] > (game.points[i - 1]?.scores[0] ?? 0) ? 1 : 2;
        row.append(label('P' + winner + ' +1'));
      }
      rows.append(row);
    }
    rows.scrollTop = 0;
    active = null;
    mark();
  }

  function mark() {
    const point = index.points[index.pointAt(current)];
    const entry =
      point && current >= point.start
        ? point
        : entries.find((e) => !e.scores && current >= e.start);
    if (active === entry) return;
    if (active)
      rows.children[entries.indexOf(active)]?.removeAttribute('aria-current');
    active = entry;
    const row = rows.children[entries.indexOf(active)];
    if (row) {
      row.setAttribute('aria-current', 'true');
      if (!featured) reveal(rows, row);
    }
  }

  function update(frame) {
    current = frame;
    count.textContent = frame + ' / ' + length;
    back.disabled = frame === 0;
    forward.disabled = frame === length;
    prev.disabled = !index.pointAt(frame);
    next.disabled = index.pointAt(frame + 1) === index.points.length;
    const gameNumber = index.gameAt(frame);
    const game = index.games[gameNumber];
    before.disabled =
      whole.disabled =
      moment.disabled =
        !index.currentPoint(frame);
    if (!game) return;
    if (selected !== gameNumber) {
      games.children[selected]?.removeAttribute('aria-current');
      selected = gameNumber;
      games.children[selected].setAttribute('aria-current', 'true');
      reveal(games, games.children[selected]);
      render();
    } else mark();
  }

  prev.onclick = () =>
    seek(index.points[index.pointAt(current) - 1].frame, false);
  next.onclick = () =>
    seek(index.points[index.pointAt(current + 1)].frame, false);
  before.onclick = () => {
    const point = index.currentPoint(current);
    selectClip(point);
    seek(point.clip, true);
  };
  back.onclick = () => seek(current - 1, false);
  forward.onclick = () => seek(current + 1, false);
  points.onclick = () => {
    featured = false;
    render();
  };
  highlights.onclick = () => {
    featured = true;
    render();
  };
  byId('navigator').hidden = false;
  panel.hidden = !index.games.length;
  byId('flex-container').classList.toggle('has-matches', !panel.hidden);
  return update;
}
