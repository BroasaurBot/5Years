/*
 * Drag a card into a row. The 6px threshold keeps a tap from nudging a card.
 * shortcut: touch drag is not supported — rows and columns both scroll, so the
 * browser owns the pan. The sheet's Make child is the mobile path.
 */
const INTERACTIVE = '.done, .edit, .link, .title, .add';

let drag = null;

export function initDrag(ladder) {
  ladder.addEventListener('pointerdown', onDown);
}

function onDown(event) {
  if (event.pointerType === 'touch') return; // a finger means scroll, never drag
  if (event.button !== 0 || window.state.view !== 'ladder') return;
  // While a pair is being picked, a press selects rather than drags.
  if (document.body.classList.contains('is-picking')) return;
  const card = event.target.closest('.card');
  if (!card || event.target.closest(INTERACTIVE)) return;
  // Without this the browser starts selecting text under the pointer, so a
  // drag paints the row blue on its way past.
  event.preventDefault();
  drag = {
    card,
    id: card.dataset.id,
    fromTier: card.closest('.cards').dataset.tier,
    startX: event.clientX,
    startY: event.clientY,
    active: false,
    pointerId: event.pointerId,
  };
  card.setPointerCapture(event.pointerId);
  card.addEventListener('pointermove', onMove);
  card.addEventListener('pointerup', onUp);
  card.addEventListener('pointercancel', cancel);
}

function onMove(event) {
  if (!drag) return;
  if (!drag.active) {
    if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return;
    lift(event);
  }
  drag.ghost.style.transform = `translate(${event.clientX - drag.offsetX}px, ${event.clientY - drag.offsetY}px)`;
  const target = rowUnder(event);
  for (const row of document.querySelectorAll('.row')) {
    row.classList.toggle('drop-target', row === target);
  }
}

function lift(event) {
  const { card } = drag;
  const rect = card.getBoundingClientRect();
  drag.active = true;
  drag.offsetX = drag.startX - rect.left;
  drag.offsetY = drag.startY - rect.top;
  drag.ghost = card.cloneNode(true);
  drag.ghost.className = 'card ghost';
  drag.ghost.removeAttribute('data-id');
  drag.ghost.style.width = `${rect.width}px`;
  drag.ghost.style.setProperty('--tint', card.style.getPropertyValue('--tint'));
  document.body.append(drag.ghost);
  card.classList.add('dragging');
  document.body.classList.add('is-dragging');
}

function rowUnder(event) {
  const element = document.elementFromPoint(event.clientX, event.clientY);
  return element?.closest('.row') ?? null;
}

function indexAt(event, cards, dragged) {
  // Rows lay cards out across, the column layout stacks them down.
  const down = getComputedStyle(cards).flexDirection.startsWith('column');
  const others = [...cards.querySelectorAll('.card')].filter((card) => card !== dragged);
  for (let i = 0; i < others.length; i += 1) {
    const rect = others[i].getBoundingClientRect();
    const middle = down ? rect.top + rect.height / 2 : rect.left + rect.width / 2;
    if ((down ? event.clientY : event.clientX) < middle) return i;
  }
  return others.length;
}

async function onUp(event) {
  const finished = drag;
  release();
  if (!finished.active) return;
  swallowClick();

  const cards = rowUnder(event)?.querySelector('.cards');
  if (!cards) return;
  const tier = cards.dataset.tier;
  const index = indexAt(event, cards, finished.card);
  const before = [...cards.children].indexOf(finished.card);
  if (tier === finished.fromTier && index === before) return;

  try {
    const data = await window.request('/api/move', {
      method: 'POST',
      body: { id: finished.id, tier, index },
    });
    window.state.items = data.items;
    window.render();
  } catch (error) {
    window.showToast(window.reasonText(error));
    await window.load();
  }
}

function cancel() {
  release();
}

function release() {
  if (!drag) return;
  const { card, pointerId } = drag;
  card.removeEventListener('pointermove', onMove);
  card.removeEventListener('pointerup', onUp);
  card.removeEventListener('pointercancel', cancel);
  if (card.hasPointerCapture?.(pointerId)) card.releasePointerCapture(pointerId);
  card.classList.remove('dragging');
  document.body.classList.remove('is-dragging');
  drag.ghost?.remove();
  for (const row of document.querySelectorAll('.row.drop-target')) row.classList.remove('drop-target');
  drag = null;
}

function swallowClick() {
  const swallow = (event) => {
    event.stopPropagation();
    event.preventDefault();
  };
  document.addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => document.removeEventListener('click', swallow, { capture: true }), 500);
}
