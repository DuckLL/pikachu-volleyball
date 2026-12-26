export function setupLayoutDrag(list) {
  const dialog = list.closest('dialog');
  const footer = dialog.querySelector('footer');
  let drag = null;
  let scrollFrame = 0;

  function placeRow() {
    const center = drag.y - drag.grabOffset + drag.row.offsetHeight / 2;
    const before = [...list.children].find((row) => {
      if (row === drag.row) return false;
      const bounds = row.getBoundingClientRect();
      return center < bounds.top + bounds.height / 2;
    });
    if (drag.row.nextElementSibling !== (before ?? null)) {
      list.insertBefore(drag.row, before ?? null);
    }
    const top = drag.row.getBoundingClientRect().top - drag.translation;
    const bounds = list.getBoundingClientRect();
    drag.translation =
      Math.max(
        bounds.top,
        Math.min(
          drag.y - drag.grabOffset,
          bounds.bottom - drag.row.offsetHeight
        )
      ) - top;
    drag.row.style.transform = `translateY(${drag.translation}px)`;
  }

  function scrollAtEdge() {
    scrollFrame = 0;
    const edge = 40;
    const { top } = dialog.getBoundingClientRect();
    const bottom = footer.getBoundingClientRect().top;
    const distance =
      Math.max(0, drag.y - bottom + edge) - Math.max(0, top + edge - drag.y);
    if (!distance) return;
    const previous = dialog.scrollTop;
    dialog.scrollTop += Math.sign(distance) * Math.min(12, Math.abs(distance));
    if (dialog.scrollTop !== previous) {
      placeRow();
      scrollFrame = requestAnimationFrame(scrollAtEdge);
    }
  }

  function finish(keepOrder) {
    if (!drag) return;
    const { row, handle, next, pointerId } = drag;
    drag = null;
    cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
    row.classList.remove('dragging');
    row.style.transform = '';
    if (!keepOrder) list.insertBefore(row, next);
    if (list.hasPointerCapture(pointerId))
      list.releasePointerCapture(pointerId);
    if (dialog.open) handle.focus({ preventScroll: true });
  }

  list.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest('.layout-handle');
    if (!handle || drag || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    const row = handle.closest('li');
    drag = {
      row,
      handle,
      next: row.nextElementSibling,
      pointerId: event.pointerId,
      grabOffset: event.clientY - row.getBoundingClientRect().top,
      y: event.clientY,
      translation: 0,
    };
    list.setPointerCapture(event.pointerId);
    row.classList.add('dragging');
  });
  list.addEventListener('pointermove', (event) => {
    if (event.pointerId !== drag?.pointerId) return;
    drag.y = event.clientY;
    placeRow();
    if (!scrollFrame) scrollFrame = requestAnimationFrame(scrollAtEdge);
  });
  list.addEventListener('pointerup', (event) => {
    if (event.pointerId === drag?.pointerId) finish(true);
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    list.addEventListener(type, (event) => {
      if (event.pointerId === drag?.pointerId) finish(false);
    });
  }
  dialog.addEventListener('cancel', (event) => {
    if (!drag) return;
    event.preventDefault();
    finish(false);
  });
  dialog.addEventListener('close', () => finish(false));

  list.addEventListener('keydown', (event) => {
    const handle = event.target.closest('.layout-handle');
    if (!handle || drag || !['ArrowUp', 'ArrowDown'].includes(event.key))
      return;
    event.preventDefault();
    event.stopPropagation();
    const row = handle.closest('li');
    const sibling =
      event.key === 'ArrowUp'
        ? row.previousElementSibling
        : row.nextElementSibling;
    if (!sibling) return;
    if (event.key === 'ArrowUp') list.insertBefore(row, sibling);
    else sibling.after(row);
    handle.focus();
  });
}
