import { initDrag } from './drag.js';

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

function cardElement(item) {
  const card = h('li', 'card');
  card.dataset.id = item.id;
  if (item.done_at) card.classList.add('done');
  if (item.progress) {
    const ratio = item.progress.done / item.progress.total;
    card.style.setProperty('--p', ratio.toFixed(3));
    card.style.setProperty('--tint', `${Math.round(8 + ratio * 16)}%`);
  }

  const body = h('div', 'body');
  const title = h('button', 'title', item.title);
  title.dataset.open = item.id;
  body.append(title);

  if (item.note) body.append(h('p', 'note', item.note));

  const meta = h('div', 'meta');
  if (item.progress) {
    const bar = h('div', 'bar');
    bar.setAttribute('aria-hidden', 'true');
    bar.append(h('i'));
    meta.append(bar, h('span', 'sr-only', `${item.progress.done} of ${item.progress.total} steps done`));
  }

  const parent = parentOf(item);
  if (parent) {
    const chip = h('span', `chip${parent.done_at ? ' done-parent' : ''}`);
    chip.textContent = parent.done_at
      ? `↳ done: ${parent.title}`
      : `↳ ${LABELS[parent.tier]} · ${parent.title}`;
    meta.append(chip);
  }
  if (meta.childNodes.length) body.append(meta);

  const actions = h('div', 'actions');
  const check = h('button', 'check', item.done_at ? '↻' : '✓');
  check.setAttribute('aria-label', item.done_at ? 'Reopen' : 'Mark done');
  check.dataset.check = item.id;

  const edit = h('button', 'edit', '✎');
  edit.setAttribute('aria-label', 'Edit card');
  edit.dataset.edit = item.id;
  actions.append(check, edit);

  card.append(body, actions);

  if (!item.done_at && item.tier !== 'today' && state.view === 'ladder') {
    const addStep = h('button', 'add-step', '＋ Add a step');
    addStep.dataset.step = item.id;
    card.append(addStep);
  }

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
  if (cards.length === 0) list.append(h('li', 'empty', 'Nothing yet'));
  else cards.forEach((item) => list.append(cardElement(item)));

  section.append(head, list);
  return section;
}

function render() {
  const ladder = document.getElementById('ladder');
  ladder.replaceChildren(...[...TIERS].reverse().map(rowElement));
  document.getElementById('fab').hidden = state.view !== 'ladder';
  for (const button of document.querySelectorAll('.view')) {
    button.setAttribute('aria-pressed', String(button.dataset.view === state.view));
  }
}

let toastTimer;
function showToast(message) {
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
  render();
}

Object.assign(window, { state, TIERS, LABELS, render, load, request, showToast });
initDrag(document.querySelector('#ladder'));

load().catch(() => showToast('Could not reach the ladder. Reload to try again.'));
