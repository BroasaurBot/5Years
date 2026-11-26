import { initDrag } from './drag.js';
import { openLink, openSheet, toggleDone } from './sheet.js';

const TIERS = ['today', 'week', 'month', 'year', 'five'];
const LABELS = { today: 'Today', week: 'This Week', month: 'This Month', year: 'This Year', five: '5 Years' };

const state = { items: [], view: 'ladder' };

const h = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const parentOf = (item) =>
  item.parent_id ? state.items.find((row) => row.id === item.parent_id) ?? null : null;

function shortDate(iso) {
  const date = new Date(iso);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString('en-AU', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

function linkIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [name, value] of Object.entries({
    viewBox: '0 0 16 16', width: '16', height: '16', fill: 'none',
    stroke: 'currentColor', 'stroke-width': '1.4', 'stroke-linecap': 'round',
    'aria-hidden': 'true', focusable: 'false',
  })) svg.setAttribute(name, value);
  const upper = document.createElementNS(ns, 'path');
  upper.setAttribute('d', 'M6.4 9.6a2.6 2.6 0 0 1 0-3.7l1.7-1.7a2.6 2.6 0 0 1 3.7 3.7l-.9.9');
  const lower = document.createElementNS(ns, 'path');
  lower.setAttribute('d', 'M9.6 6.4a2.6 2.6 0 0 1 0 3.7l-1.7 1.7a2.6 2.6 0 0 1-3.7-3.7l.9-.9');
  svg.append(upper, lower);
  return svg;
}

// The warmest card is the yardstick: it reaches full warmth at ten finished
// steps and stays there, so the rest of the board is read against it.
const WARM_MAX = 18;
let warmest = 10;

function cardElement(item) {
  const card = h('li', 'card');
  card.dataset.id = item.id;
  if (item.done_at) card.classList.add('is-done');
  // Warmth comes only from steps that are finished, so adding a step leaves
  // the card white and completing one warms it.
  if (item.progress?.done) {
    const ratio = Math.min(1, item.progress.done / warmest);
    card.style.setProperty('--tint', `${Math.round(ratio * WARM_MAX)}%`);
  }

  const body = h('div', 'body');
  const title = h('button', 'title', item.title);
  title.dataset.open = item.id;
  body.append(title);

  if (item.note) body.append(h('p', 'note', item.note));

  const meta = h('div', 'meta');
  const parent = parentOf(item);
  if (parent) {
    const chip = h('span', `chip${parent.done_at ? ' done-parent' : ''}`);
    chip.textContent = parent.done_at
      ? `↳ done ${shortDate(parent.done_at)}: ${parent.title}`
      : `↳ ${LABELS[parent.tier]} · ${parent.title}`;
    meta.append(chip);
  }
  if (item.done_at && state.view === 'done') meta.append(h('span', 'chip date', `Done ${shortDate(item.done_at)}`));
  if (meta.childNodes.length) body.append(meta);

  const actions = h('div', 'actions');
  const edit = h('button', 'edit', '✎');
  edit.setAttribute('aria-label', `Edit ${item.title}`);
  edit.dataset.edit = item.id;
  actions.append(edit);

  if (!item.done_at && state.view === 'ladder') {
    const link = h('button', 'link');
    link.setAttribute('aria-label', `Link ${item.title} to another card`);
    link.dataset.link = item.id;
    link.append(linkIcon());
    actions.append(link);
  }

  const done = h('button', 'done', item.done_at ? '↻ Reopen' : '✓ Mark done');
  done.dataset.done = item.id;
  if (item.done_at) done.classList.add('reopen');

  card.append(body, actions, done);
  return card;
}

function rowElement(tier) {
  const section = h('section', 'row');
  section.dataset.tier = tier;

  const head = h('div', 'row-head');
  head.append(h('h2', null, LABELS[tier]));
  if (state.view === 'ladder') {
    const add = h('button', 'add', '＋');
    add.setAttribute('aria-label', `Add a card to ${LABELS[tier]}`);
    add.dataset.add = tier;
    head.append(add);
  }

  const cards = state.items.filter((item) => {
    if (item.tier !== tier) return false;
    return state.view === 'ladder' ? item.done_at === null : item.done_at !== null;
  });
  if (state.view === 'done') {
    cards.sort((a, b) => b.done_at.localeCompare(a.done_at));
  }

  const list = h('ol', 'cards');
  list.dataset.tier = tier;
  list.setAttribute('aria-label', `${LABELS[tier]} cards`);
  if (cards.length === 0) list.append(h('li', 'empty', state.view === 'done' ? 'Nothing done yet' : 'Nothing yet'));
  else cards.forEach((item) => list.append(cardElement(item)));

  const start = h('div', 'hints hints-start');
  const end = h('div', 'hints hints-end');
  start.setAttribute('aria-hidden', 'true');
  end.setAttribute('aria-hidden', 'true');
  start.append(h('ul'));
  end.append(h('ul'));

  section.append(head, list, start, end);
  return section;
}

// The board is rebuilt on every write, so note where the eye and the keyboard
// were before the DOM goes away, and put them back afterwards.
function focusKeyOf(element) {
  if (!element || !ladder.contains(element)) return null;
  for (const key of ['open', 'done', 'edit', 'link', 'step', 'add']) {
    if (element.dataset[key]) {
      return { key, id: element.dataset[key], tier: element.closest('.row')?.dataset.tier ?? null };
    }
  }
  return null;
}

// A faint dotted line from a card's edge to the card it feeds. Drawn in the
// viewport's own pixels, so it follows a scrolling row without any bookkeeping:
// read the rects, redraw on the next frame.
function drawLinks() {
  frame = 0;
  const svg = document.getElementById('links');
  const ladder = document.getElementById('ladder');
  if (state.view !== 'ladder') {
    svg.replaceChildren();
    return;
  }
  const box = ladder.getBoundingClientRect();
  svg.style.clipPath = `inset(${Math.max(0, box.top)}px ${Math.max(0, innerWidth - box.right)}px ${Math.max(0, innerHeight - box.bottom)}px ${Math.max(0, box.left)}px)`;

  const columns = document.body.classList.contains('is-columns');
  const cards = new Map([...ladder.querySelectorAll('.card')].map((card) => [card.dataset.id, card]));
  const parts = [];
  for (const item of state.items) {
    if (!item.parent_id) continue;
    const child = cards.get(item.id);
    const parent = cards.get(item.parent_id);
    if (!child || !parent) continue;
    const c = child.getBoundingClientRect();
    const p = parent.getBoundingClientRect();
    const from = columns
      ? { x: c.right, y: c.top + c.height / 2 }
      : { x: c.left + c.width / 2, y: c.bottom };
    const to = columns
      ? { x: p.left, y: p.top + p.height / 2 }
      : { x: p.left + p.width / 2, y: p.top };
    const bend = Math.max(16, Math.min(56, Math.abs(columns ? to.x - from.x : to.y - from.y) / 3));
    const d = columns
      ? `M ${from.x} ${from.y} C ${from.x + bend} ${from.y}, ${to.x - bend} ${to.y}, ${to.x} ${to.y}`
      : `M ${from.x} ${from.y} C ${from.x} ${from.y + bend}, ${to.x} ${to.y - bend}, ${to.x} ${to.y}`;
    // Each thread is lighter where it leaves a card and darker through its
    // middle, so a run passing behind a card is not mistaken for an end.
    const gradient = `lg${parts.length}`;
    parts.push(
      `<linearGradient id="${gradient}" gradientUnits="userSpaceOnUse"` +
        ` x1="${from.x}" y1="${from.y}" x2="${to.x}" y2="${to.y}">` +
        `<stop offset="0" stop-color="hsl(8 78% 60%)" stop-opacity=".42"/>` +
        `<stop offset=".5" stop-color="hsl(8 85% 36%)" stop-opacity=".62"/>` +
        `<stop offset="1" stop-color="hsl(8 78% 60%)" stop-opacity=".42"/>` +
        `</linearGradient>` +
        `<path class="link-line" style="stroke:url(#${gradient})" d="${d}"/>` +
        `<circle class="link-dot" cx="${from.x}" cy="${from.y}" r="3.4"/>` +
        `<circle class="link-dot" cx="${to.x}" cy="${to.y}" r="3.4"/>`,
    );
  }
  svg.innerHTML = parts.join('');
}

let frame = 0;
function queueLinks() {
  if (!frame) frame = requestAnimationFrame(drawLinks);
}

// Linking by picking two cards on the board: the first press marks where you
// start, the second completes the pair, and the server decides which of the two
// is the parent from their timeframes -- the same rule the sheet's search uses.
let picking = null;
let pickTimer;

function paintPicking() {
  for (const card of document.querySelectorAll('.card')) {
    card.classList.toggle('picking', card.dataset.id === picking?.first);
    card.classList.toggle('picking-pair', card.dataset.id === picking?.second);
  }
  document.body.classList.toggle('is-picking', Boolean(picking));
}

function stopPicking() {
  clearTimeout(pickTimer);
  picking = null;
  paintPicking();
  hideToast();
}

function startPicking(id) {
  clearTimeout(pickTimer);
  picking = { first: id, second: null };
  paintPicking();
  showToast('Pick the card it should link to. Esc cancels.');
}

function pick(id) {
  if (!picking) return;
  if (id === picking.first) return stopPicking();
  picking.second = id;
  paintPicking();
  clearTimeout(pickTimer);
  // A beat with both cards lit, so the pair is legible before the board redraws.
  pickTimer = setTimeout(async () => {
    const first = picking.first;
    const second = picking.second;
    stopPicking();
    try {
      state.items = (await request('/api/link', { method: 'POST', body: { a: first, b: second } })).items;
      render();
      showToast('Linked.');
    } catch (error) {
      showToast(reasonText(error));
      await load();
    }
  }, 550);
}

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const narrow = window.matchMedia('(max-width: 639px)');

// A row that runs past the screen edge gets a short list of what is out there,
// so you can see the shape of a board without hunting along it. It is a label,
// not a control: pointer-events stay off and the screen reader skips it.
let hintFrame = 0;

function fillHints(container, titles) {
  container.querySelector('ul').replaceChildren(...titles.map((title) => h('li', null, title)));
  container.classList.toggle('show', titles.length > 0);
}

function paintHints() {
  const columns = document.body.classList.contains('is-columns');
  const limit = columns || narrow.matches ? 2 : 5;
  for (const row of document.querySelectorAll('.row')) {
    const list = row.querySelector('.cards');
    const box = list.getBoundingClientRect();
    const cards = [...list.querySelectorAll('.card')];
    const title = (card) => card.querySelector('.title').textContent;
    const boxOf = (card) => card.getBoundingClientRect();
    const before = cards.filter((card) => (columns
      ? boxOf(card).bottom <= box.top + 2
      : boxOf(card).right <= box.left + 2)).map(title);
    const after = cards.filter((card) => (columns
      ? boxOf(card).top >= box.bottom - 2
      : boxOf(card).left >= box.right - 2)).map(title);
    fillHints(row.querySelector('.hints-start'), before.slice(-limit).reverse());
    fillHints(row.querySelector('.hints-end'), after.slice(0, limit));
  }
}

function queueHints() {
  if (hintFrame) return;
  hintFrame = requestAnimationFrame(() => {
    hintFrame = 0;
    paintHints();
  });
}

function render() {
  const ladder = document.getElementById('ladder');
  warmest = Math.max(10, ...state.items.map((item) => item.progress?.done ?? 0));
  const before = new Map(
    [...ladder.querySelectorAll('.card')].map((card) => [card.dataset.id, card.getBoundingClientRect()]),
  );
  const focus = focusKeyOf(document.activeElement);
  const scrolls = new Map(
    [...ladder.querySelectorAll('.cards')].map((list) => [list.dataset.tier, {
      left: list.scrollLeft,
      top: list.scrollTop,
    }]),
  );
  const sideways = ladder.scrollLeft;
  const pageY = window.scrollY;

  ladder.replaceChildren(...TIERS.map(rowElement));

  for (const list of ladder.querySelectorAll('.cards')) {
    const saved = scrolls.get(list.dataset.tier);
    if (!saved) continue;
    list.scrollLeft = saved.left;
    list.scrollTop = saved.top;
  }
  if (sideways) ladder.scrollLeft = sideways;

  // A card that changed place glides there from where it was, so a reorder
  // reads as movement rather than as a teleport.
  if (!reducedMotion.matches) {
    let moved = false;
    for (const card of ladder.querySelectorAll('.card')) {
      const was = before.get(card.dataset.id);
      if (!was) continue;
      const now = card.getBoundingClientRect();
      const x = was.left - now.left;
      const y = was.top - now.top;
      if (Math.abs(x) < 1 && Math.abs(y) < 1) continue;
      moved = true;
      card.animate(
        [{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }],
        { duration: 280, easing: 'cubic-bezier(.2,.7,.3,1)' },
      );
    }
    // The connector lines are read from live rects, so follow the movement.
    if (moved) {
      const until = performance.now() + 320;
      const follow = () => {
        queueLinks();
        if (performance.now() < until) requestAnimationFrame(follow);
      };
      requestAnimationFrame(follow);
    }
  }
  // Rebuilding the rows momentarily empties the page, and the browser clamps
  // the scroll to the shorter height. Put the page back where it was.
  if (pageY && window.scrollY !== pageY) window.scrollTo(0, pageY);

  if (focus) {
    const next = ladder.querySelector(`[data-${focus.key}="${CSS.escape(focus.id)}"]`);
    if (next) next.focus({ preventScroll: true });
    // The card just left the board (it was marked done), so keep the keyboard
    // in the row it came from rather than dropping it on the page body.
    else if (focus.tier && focus.key !== 'add') {
      ladder.querySelector(`.row[data-tier="${focus.tier}"] .add`)?.focus({ preventScroll: true });
    }
  }

  document.getElementById('fab').hidden = state.view !== 'ladder';
  for (const button of document.querySelectorAll('.view')) {
    button.setAttribute('aria-pressed', String(button.dataset.view === state.view));
  }
  placeThumb();
  queueLinks();
  queueHints();
  paintPicking();
}

addEventListener('scroll', () => {
  queueLinks();
  queueHints();
}, { capture: true, passive: true });
addEventListener('resize', () => {
  queueLinks();
  queueHints();
});

function reasonText(error) {
  if (error.reason === 'blocked-by-steps') {
    const count = error.blockedBy ?? 1;
    return `${count} ${count === 1 ? 'step is' : 'steps are'} in the way`;
  }
  if (error.reason === 'parent-not-higher') return 'That card is not in a higher row';
  if (error.reason === 'parent-done') return 'That card is already done';
  if (error.reason === 'same-tier') return 'Pick a card from another timeframe';
  if (error.reason === 'not-found') return 'That card was deleted.';
  if (error.reason === 'too-long') return 'That is too long to save';
  if (error.reason === 'unavailable') return 'The ladder is unavailable right now';
  return 'That did not save';
}

// A modal dialog paints above everything outside the top layer, so a toast has
// to sit inside the open dialog to stay readable instead of sitting behind it.
function hostToast() {
  const toast = document.getElementById('toast');
  const host = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body;
  if (toast.parentElement !== host) host.append(toast);
}

let toastTimer;
function hideToast() {
  clearTimeout(toastTimer);
  document.getElementById('toast').classList.remove('show');
}

function showToast(message) {
  hostToast();
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 3400);
}

async function request(path, init = {}) {
  const response = await fetch(path, {
    ...init,
    headers: init.body ? { 'content-type': 'application/json' } : undefined,
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  // An expired Access session answers 401; Access is the only way back in, so
  // ask it once. The flag stops a reload loop if Access is not in front at all.
  if (response.status === 401) {
    if (reloadOnce()) location.reload();
    else showToast('Please sign in again.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error ?? 'request-failed');
    error.reason = data.error ?? 'request-failed';
    error.blockedBy = data.blockedBy;
    error.status = response.status;
    throw error;
  }
  return data;
}

async function load() {
  const data = await request('/api/items');
  state.items = data.items;
  try {
    sessionStorage.removeItem(RELOADED);
  } catch {
    // Nothing to clear if storage is unavailable.
  }
  render();
}

// The welcome: a name is enough, and the address stays in the tooltip.
let introHandled = false;

function openIntro() {
  const dialog = document.getElementById('intro');
  if (dialog.open) return;
  // showModal is the point of a <dialog>, but a browser without it would make
  // this button look broken rather than leave a plain box, so fall back.
  if (typeof dialog.showModal === 'function') {
    dialog.showModal();
    // showModal focuses the first focusable child, which here is Start at the
    // bottom of a long panel: the browser scrolled the intro past its own title.
    // Focus the panel itself instead, and start at the top.
    dialog.scrollTop = 0;
    dialog.focus({ preventScroll: true });
  } else {
    dialog.setAttribute('open', '');
    dialog.classList.add('is-plain');
    dialog.style.display = 'block';
  }
}

async function showWho() {
  try {
    const me = await request('/api/me');
    const who = document.getElementById('who');
    who.textContent = me.name;
    who.title = `Signed in as ${me.email}`;
    who.setAttribute('aria-label', `Signed in as ${me.email}`);
    who.hidden = false;
    document.getElementById('intro-name').textContent = me.name ? `, ${me.name}` : '';
    if (!me.seen_intro && !introHandled) openIntro();
  } catch {
    // The board already reports what went wrong; the name is not worth a second toast.
  }
}

const intro = document.getElementById('intro');
intro.querySelector('.intro-start').addEventListener('click', () => intro.close());
// Delegated: the button keeps working if the header is ever rendered again.
document.addEventListener('click', (event) => {
  if (event.target.closest('#help')) openIntro();
});
// Dismissing it any way counts: it is an introduction, not a gate.
intro.addEventListener('close', () => {
  introHandled = true;
  request('/api/me/seen', { method: 'POST', body: {} }).catch(() => {
    // Offline or signed out: it will be offered again next time, which is fine.
  });
});

// One person's board has no telemetry, so a thrown error would otherwise be
// invisible: say it, rather than leaving a control that quietly does nothing.
window.addEventListener('error', (event) => {
  showToast(`Something failed: ${event.message || 'unknown error'}`);
});
window.addEventListener('unhandledrejection', (event) => {
  showToast(`Something failed: ${event.reason?.message || 'unknown error'}`);
});

Object.assign(window, { state, TIERS, LABELS, render, load, request, showToast, reasonText });

const ladder = document.querySelector('#ladder');

ladder.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  const card = event.target.closest('.card');
  if (picking) {
    // While picking, any press on a card is a selection, not its usual action.
    if (button?.dataset.link) return stopPicking();
    if (card) return pick(card.dataset.id);
    return stopPicking();
  }
  if (button?.dataset.done) return toggleDone(button.dataset.done);
  if (button?.dataset.link) return startPicking(button.dataset.link);
  if (button?.dataset.add) return openSheet({ mode: 'create', tier: button.dataset.add, lockTier: true });
  const id = button?.dataset.open ?? button?.dataset.edit ?? card?.dataset.id;
  if (id) openSheet({ id });
});

document.querySelector('#fab').addEventListener('click', () => {
  stopPicking();
  openSheet({ mode: 'create', tier: 'today' });
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && picking) {
    event.preventDefault();
    stopPicking();
  }
});

for (const button of document.querySelectorAll('.view')) {
  button.addEventListener('click', () => {
    stopPicking();
    state.view = button.dataset.view;
    render();
  });
}

// The view pill sits over whichever button is pressed. Measuring the button
// rather than animating a fixed width keeps it right when the label changes
// size, and the colour follows the view rather than the position.
const viewsThumb = document.querySelector('.views-thumb');

function placeThumb() {
  const pressed = document.querySelector('.view[aria-pressed="true"]');
  if (!pressed || !viewsThumb) return;
  viewsThumb.style.width = `${pressed.offsetWidth}px`;
  viewsThumb.style.transform = `translateX(${pressed.offsetLeft - 3}px)`;
  viewsThumb.classList.toggle('is-done', pressed.dataset.view === 'done');
}

placeThumb();

const layoutButton = document.querySelector('#layout');
const LAYOUT_KEY = '5years.layout';

function applyLayout(layout) {
  const columns = layout === 'columns';
  document.body.classList.toggle('is-columns', columns);
  // The glyph shows the layout the button leads to, not the one you are in.
  layoutButton.textContent = columns ? '▤' : '▥';
  layoutButton.setAttribute('aria-label', columns ? 'Show rows' : 'Show columns');
}

function savedLayout() {
  try {
    return localStorage.getItem(LAYOUT_KEY) === 'columns' ? 'columns' : 'rows';
  } catch {
    return 'rows';
  }
}

layoutButton.addEventListener('click', () => {
  const next = document.body.classList.contains('is-columns') ? 'rows' : 'columns';
  applyLayout(next);
  queueLinks();
  try {
    localStorage.setItem(LAYOUT_KEY, next);
  } catch {
    // Private mode keeps the choice for this visit only; the layout still works.
  }
});

const RELOADED = '5years.reloaded';

// Storage throws in some privacy modes, and a reload loop would be worse than a toast.
function reloadOnce() {
  try {
    if (sessionStorage.getItem(RELOADED)) return false;
    sessionStorage.setItem(RELOADED, '1');
    return true;
  } catch {
    return false;
  }
}

applyLayout(savedLayout());

for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('close', hostToast);
}

initDrag(ladder);

load()
  .then(showWho)
  .catch(() => showToast('Could not reach the ladder. Reload to try again.'));
