/*
 * The card sheet. Fields commit on blur, there is no Save button, and a
 * timeframe applies when the sheet closes so the card does not jump under
 * the finger mid-edit. A new card is created by the first field that commits.
 */
const sheet = document.getElementById('sheet');
const titleInput = document.getElementById('f-title');
const noteInput = document.getElementById('f-note');
const doneButton = sheet.querySelector('.f-done');
const tierGroup = sheet.querySelector('.f-tier');
const parentButton = sheet.querySelector('.f-parent');
const parentValue = parentButton.querySelector('span');
const childButton = sheet.querySelector('.f-child');
const deleteButton = sheet.querySelector('.f-delete');
const addButton = sheet.querySelector('.f-add');
const mainPane = sheet.querySelector('.pane-main');
const parentPane = sheet.querySelector('.pane-parent');
const candidates = sheet.querySelector('.candidates');
const search = sheet.querySelector('.f-search');
const backButton = sheet.querySelector('.back');
const closeButton = sheet.querySelector('.sheet-close');

let editor = null;

const items = () => window.state.items;
const find = (id) => items().find((item) => item.id === id) ?? null;
const rank = (tier) => window.TIERS.indexOf(tier);
const tierOf = () => editor.pendingTier ?? editor.tier;

export function openSheet({ id = null, mode = 'edit', tier = 'today', parentId = null, lockTier = false } = {}) {
  const item = id ? find(id) : null;
  editor = {
    mode: item ? 'edit' : mode,
    id: item?.id ?? null,
    tier: item?.tier ?? tier,
    parentId: item ? item.parent_id : parentId,
    pendingTier: null,
    lockTier: !item && lockTier,
  };
  titleInput.value = item?.title ?? '';
  noteInput.value = item?.note ?? '';
  showMain();
  paint();
  sheet.scrollTop = 0;
  // No focus on the title: on a phone that pops the keyboard over the sheet
  // before you have read what is in it. showModal() focuses the close button.
  if (!sheet.open) sheet.showModal();
}

export function makeChild(id) {
  const item = find(id);
  if (!item) return;
  const tier = window.TIERS[rank(item.tier) - 1];
  if (!tier) return;
  openSheet({ mode: 'create', tier, parentId: id, lockTier: true });
}

export async function toggleDone(id) {
  const item = find(id);
  if (!item) return;
  if (!item.done_at) {
    const open = openDescendants(id);
    if (open > 0) {
      const ok = await ask({
        title: 'Mark done?',
        body: `${open} ${open === 1 ? 'step is' : 'steps are'} still open. They stay under it and keep its name.`,
        ok: 'Mark done',
      });
      if (!ok) return;
    }
  }
  await patchItem(id, { done_at: item.done_at ? null : new Date().toISOString() });
}

function paint() {
  if (!editor) return;
  const item = editor.id ? find(editor.id) : null;
  const tier = tierOf();
  const label = window.LABELS[tier];
  sheet.setAttribute('aria-label', editor.mode === 'create' ? `New card in ${label}` : 'Card');
  tierGroup.hidden = editor.lockTier;
  for (const button of tierGroup.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.tier === tier));
  }
  doneButton.hidden = !item;
  doneButton.textContent = item?.done_at ? 'Reopen' : 'Mark done';
  doneButton.classList.toggle('is-reopen', Boolean(item?.done_at));
  deleteButton.hidden = !item;
  addButton.hidden = Boolean(item);
  childButton.hidden = !item || tier === 'today';
  const parent = editor.parentId ? find(editor.parentId) : null;
  parentValue.textContent = parent ? parent.title : 'Nothing yet';
}

function showMain() {
  mainPane.hidden = false;
  parentPane.hidden = true;
}

function showParentPane() {
  if (!editor) return;
  search.value = '';
  renderCandidates();
  mainPane.hidden = true;
  parentPane.hidden = false;
  search.focus();
}

function renderCandidates() {
  const query = search.value.trim().toLowerCase();
  const tier = tierOf();
  const higher = items()
    .filter((item) => rank(item.tier) > rank(tier) && !item.done_at && item.id !== editor.id)
    .filter((item) => item.title.toLowerCase().includes(query))
    .sort((a, b) => rank(b.tier) - rank(a.tier) || a.position - b.position);

  const rows = [];
  const nothing = document.createElement('li');
  const nothingButton = document.createElement('button');
  nothingButton.className = 'nothing';
  nothingButton.dataset.parent = '';
  nothingButton.textContent = 'Nothing — no link';
  if (!editor.parentId) nothingButton.setAttribute('aria-current', 'true');
  nothing.append(nothingButton);
  rows.push(nothing);

  let lastTier = null;
  for (const item of higher) {
    if (item.tier !== lastTier) {
      lastTier = item.tier;
      const head = document.createElement('li');
      head.className = 'group';
      head.textContent = window.LABELS[item.tier];
      rows.push(head);
    }
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.dataset.parent = item.id;
    button.textContent = item.title;
    if (item.id === editor.parentId) button.setAttribute('aria-current', 'true');
    row.append(button);
    rows.push(row);
  }

  candidates.replaceChildren(...rows);
}

async function chooseParent(id) {
  if (!editor) return;
  const changed = id !== editor.parentId;
  editor.parentId = id;
  showMain();
  paint();
  if (changed) await save({ parent_id: id });
}

async function save(patch) {
  if (!editor) return false;
  if (editor.mode === 'create') {
    const body = {
      title: titleInput.value.trim(),
      note: noteInput.value,
      tier: tierOf(),
      parent_id: editor.parentId,
      ...patch,
    };
    if (!body.title) return false;
    try {
      const before = new Set(items().map((item) => item.id));
      const data = await window.request('/api/items', { method: 'POST', body });
      const created = data.items.find((item) => !before.has(item.id));
      window.state.items = data.items;
      editor = { ...editor, mode: 'edit', id: created.id, tier: created.tier, lockTier: false };
      window.render();
      paint();
      return true;
    } catch (error) {
      window.showToast(window.reasonText(error));
      return false;
    }
  }
  try {
    window.state.items = (await window.request(`/api/items/${editor.id}`, { method: 'PATCH', body: patch })).items;
    window.render();
    paint();
    return true;
  } catch (error) {
    window.showToast(window.reasonText(error));
    await window.load();
    if (editor && !find(editor.id)) {
      sheet.close();
      window.showToast('That card was deleted.');
      return false;
    }
    paint();
    return false;
  }
}

async function patchItem(id, patch) {
  try {
    window.state.items = (await window.request(`/api/items/${id}`, { method: 'PATCH', body: patch })).items;
    window.render();
    paint();
  } catch (error) {
    window.showToast(window.reasonText(error));
    await window.load();
    paint();
  }
}

function openDescendants(id) {
  const all = items();
  const seen = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const item of all) {
      if (item.parent_id && seen.has(item.parent_id) && !seen.has(item.id)) {
        seen.add(item.id);
        grew = true;
      }
    }
  }
  seen.delete(id);
  return all.filter((item) => seen.has(item.id) && !item.done_at).length;
}

function ask({ title, body, ok, danger = false }) {
  const dialog = document.getElementById('confirm');
  dialog.querySelector('.c-title').textContent = title;
  dialog.querySelector('.c-body').textContent = body;
  const confirmButton = dialog.querySelector('.c-ok');
  confirmButton.textContent = ok;
  confirmButton.classList.toggle('danger', danger);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
      dialog.close();
    };
    confirmButton.addEventListener('click', () => finish(true), { once: true });
    dialog.querySelector('.c-cancel').addEventListener('click', () => finish(false), { once: true });
    dialog.addEventListener('close', () => finish(false), { once: true });
    dialog.showModal();
    confirmButton.focus();
  });
}

titleInput.addEventListener('blur', () => {
  const title = titleInput.value.trim();
  if (!title) {
    if (editor?.id) titleInput.value = find(editor.id)?.title ?? '';
    return;
  }
  if (editor?.id && find(editor.id)?.title === title) return;
  save({ title });
});

titleInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    titleInput.blur();
  }
});

noteInput.addEventListener('blur', () => {
  if (!editor?.id) return;
  if (find(editor.id)?.note === noteInput.value) return;
  save({ note: noteInput.value });
});

doneButton.addEventListener('click', () => {
  if (editor?.id) toggleDone(editor.id);
});

tierGroup.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-tier]');
  if (!button || !editor) return;
  editor.pendingTier = button.dataset.tier === editor.tier ? null : button.dataset.tier;
  paint();
});

childButton.addEventListener('click', () => {
  if (editor?.id) makeChild(editor.id);
});

parentButton.addEventListener('click', showParentPane);
backButton.addEventListener('click', showMain);
search.addEventListener('input', renderCandidates);

parentPane.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-parent]');
  if (button) chooseParent(button.dataset.parent || null);
});

deleteButton.addEventListener('click', async () => {
  const id = editor?.id;
  const item = id ? find(id) : null;
  if (!item) return;
  const children = items().filter((entry) => entry.parent_id === id).length;
  const ok = await ask({
    title: 'Delete card?',
    body: children
      ? `${item.title} goes away. Its ${children} linked ${children === 1 ? 'card stays' : 'cards stay'}, unlinked.`
      : `${item.title} goes away.`,
    ok: 'Delete',
    danger: true,
  });
  if (!ok) return;
  try {
    window.state.items = (await window.request(`/api/items/${id}`, { method: 'DELETE' })).items;
    editor = null;
    sheet.close();
    window.render();
    window.showToast('Deleted.');
  } catch (error) {
    window.showToast(window.reasonText(error));
  }
});

closeButton.addEventListener('click', () => sheet.close());

// The obvious exit for a new card: it exists from the moment it has a title,
// so the button only has to close the sheet once there is one.
addButton.addEventListener('click', async () => {
  if (!editor) return;
  if (!titleInput.value.trim()) {
    window.showToast('A card needs a title.');
    titleInput.focus();
    return;
  }
  if (!editor.id) {
    if (!(await save({ note: noteInput.value }))) return;
  }
  sheet.close();
});

// A drag that starts inside the sheet and ends on the backdrop must not close it,
// so only a press that began on the backdrop counts as tapping outside.
let pressedBackdrop = false;
sheet.addEventListener('pointerdown', (event) => {
  pressedBackdrop = event.target === sheet;
});
sheet.addEventListener('click', (event) => {
  if (pressedBackdrop && event.target === sheet) sheet.close();
});

sheet.addEventListener('close', () => {
  const closing = editor;
  editor = null;
  showMain();
  if (closing?.id && closing.pendingTier && closing.pendingTier !== closing.tier) {
    patchItem(closing.id, { tier: closing.pendingTier });
  }
});
