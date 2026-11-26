/*
 * The card sheet. An existing card commits its fields on blur and applies a
 * timeframe when the sheet closes, so the card does not jump under the finger.
 * A new card writes nothing until "Add card": picking a parent or leaving the
 * title must not create a card behind your back.
 */
const sheet = document.getElementById('sheet');
const titleInput = document.getElementById('f-title');
const noteInput = document.getElementById('f-note');
const doneButton = sheet.querySelector('.f-done');
const tierGroup = sheet.querySelector('.f-tier');
const parentButton = sheet.querySelector('.f-parent');
const parentValue = parentButton.querySelector('.f-parent-value');
const childButton = sheet.querySelector('.f-child');
const deleteButton = sheet.querySelector('.f-delete');
const addButton = sheet.querySelector('.f-add');
const saveButton = sheet.querySelector('.f-save');
const mainPane = sheet.querySelector('.pane-main');
const parentPane = sheet.querySelector('.pane-parent');
const candidates = sheet.querySelector('.candidates');
const search = sheet.querySelector('.f-search');
const backButton = sheet.querySelector('.back');
const closeButton = sheet.querySelector('.sheet-close');

let editor = null;
let opener = null;
let openedScroll = 0;
let saving = false;

const items = () => window.state.items;
const find = (id) => items().find((item) => item.id === id) ?? null;
const rank = (tier) => window.TIERS.indexOf(tier);
const tierOf = () => editor.pendingTier ?? editor.tier;

export function openSheet({
  id = null, mode = 'edit', tier = 'today', parentId = null, lockTier = false, backToLadder = false,
} = {}) {
  const item = id ? find(id) : null;
  if (id && !item) {
    window.showToast('That card was deleted.');
    return;
  }
  editor = {
    mode: item ? 'edit' : mode,
    id: item?.id ?? null,
    tier: item?.tier ?? tier,
    parentId: item ? item.parent_id : parentId,
    pendingTier: null,
    lockTier: !item && lockTier,
    backToLadder,
  };
  titleInput.value = item?.title ?? '';
  noteInput.value = item?.note ?? '';
  showMain();
  paint();
  sheet.scrollTop = 0;
  // No focus on the title: on a phone that pops the keyboard over the sheet
  // before you have read what is in it. showModal() focuses the close button.
  if (!sheet.open) {
    opener = document.activeElement;
    openedScroll = window.scrollY;
    sheet.showModal();
    // showModal() scrolls the page to the dialog's start, which on a phone is a
    // jump to the top from wherever the card was.
    requestAnimationFrame(() => window.scrollTo(0, openedScroll));
  }
}

export function openLink(id) {
  if (!find(id)) return;
  openSheet({ id, backToLadder: true });
  showParentPane();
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
    const open = openDescendants(item);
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

function currentParentId() {
  if (!editor) return null;
  return editor.id ? find(editor.id)?.parent_id ?? null : editor.parentId;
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
  saveButton.hidden = !item;
  childButton.hidden = !item || tier === 'today';
  const parentId = currentParentId();
  parentValue.textContent = parentId ? find(parentId)?.title ?? 'Nothing yet' : 'Nothing yet';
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
  const parentId = currentParentId();
  const others = items()
    .filter((item) => item.tier !== tier && !item.done_at && item.id !== editor.id)
    .filter((item) => item.title.toLowerCase().includes(query))
    .sort((a, b) => rank(a.tier) - rank(b.tier) || a.position - b.position);

  const rows = [];
  if (editor.id) {
    const nothing = document.createElement('li');
    const nothingButton = document.createElement('button');
    nothingButton.className = 'nothing';
    nothingButton.dataset.parent = '';
    nothingButton.textContent = 'Nothing — no link';
    if (!parentId) nothingButton.setAttribute('aria-current', 'true');
    nothing.append(nothingButton);
    rows.push(nothing);
  }

  let lastTier = null;
  for (const item of others) {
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
    if (item.id === parentId) button.setAttribute('aria-current', 'true');
    row.append(button);
    rows.push(row);
  }

  candidates.replaceChildren(...rows);
}

async function chooseParent(id) {
  if (!editor || id === currentParentId()) {
    showMain();
    return;
  }
  if (!editor.id) {
    editor.parentId = id;
    showMain();
    paint();
    return;
  }
  showMain();
  try {
    const path = id ? '/api/link' : `/api/items/${editor.id}`;
    const init = id
      ? { method: 'POST', body: { a: editor.id, b: id } }
      : { method: 'PATCH', body: { parent_id: null } };
    window.state.items = (await window.request(path, init)).items;
    window.render();
    // Linked from the card face: the search was the whole point, so go back to
    // the ladder rather than landing in the card's own sheet.
    if (editor.backToLadder) {
      sheet.close();
      window.showToast(id ? 'Linked.' : 'Unlinked.');
      return;
    }
    paint();
    window.showToast(id ? 'Linked.' : 'Unlinked.');
  } catch (error) {
    window.showToast(window.reasonText(error));
    await window.load();
    paint();
  }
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
    // Checked before the flag is raised, so an empty title cannot leave it stuck.
    if (!body.title) return false;
    if (saving) return false;
    saving = true;
    try {
      const data = await window.request('/api/items', { method: 'POST', body });
      const created = data.item;
      window.state.items = data.items;
      editor = { ...editor, mode: 'edit', id: created.id, tier: created.tier, lockTier: false };
      window.render();
      paint();
      return true;
    } catch (error) {
      window.showToast(window.reasonText(error));
      return false;
    } finally {
      saving = false;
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

// The server already counts every descendant, so open steps are what its
// progress leaves out -- no second walk over the graph on the client.
function openDescendants(item) {
  return item.progress ? item.progress.total - item.progress.done : 0;
}

function ask({ title, body, ok, danger = false }) {
  const dialog = document.getElementById('confirm');
  // A second ask while one is open would throw, and its promise would never settle.
  if (dialog.open) return Promise.resolve(false);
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
    // Destructive confirms start on Cancel, so Enter cannot delete a card.
    (danger ? dialog.querySelector('.c-cancel') : confirmButton).focus();
  });
}

titleInput.addEventListener('blur', () => {
  const title = titleInput.value.trim();
  if (!title) {
    if (editor?.id) titleInput.value = find(editor.id)?.title ?? '';
    return;
  }
  if (!editor?.id) return;
  if (find(editor.id)?.title === title) return;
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

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function slideToDone() {
  if (reduceMotion.matches) return;
  const from = tierGroup.querySelector('button[aria-pressed="true"]');
  if (!from) return;
  const start = from.getBoundingClientRect();
  const end = doneButton.getBoundingClientRect();
  const oval = document.createElement('span');
  oval.className = 'pill-slide';
  Object.assign(oval.style, {
    left: `${start.left}px`,
    top: `${start.top}px`,
    width: `${start.width}px`,
    height: `${start.height}px`,
  });
  sheet.append(oval);
  // Commit the starting position before moving it, or the browser has nothing
  // to animate from and the oval simply appears on the button.
  void oval.offsetWidth;
  const dx = end.left + end.width / 2 - (start.left + start.width / 2);
  const dy = end.top + end.height / 2 - (start.top + start.height / 2);
  oval.style.transform = `translate(${dx}px, ${dy}px)`;
  oval.style.backgroundColor = 'var(--warm)';
  oval.addEventListener('transitionend', () => oval.remove(), { once: true });
  setTimeout(() => oval.remove(), 800);
}

doneButton.addEventListener('click', () => {
  if (!editor?.id) return;
  // Only a card that is leaving the ladder earns the gesture; reopening one
  // moves it back into its row, which the slide would misdescribe.
  if (!find(editor.id)?.done_at) slideToDone();
  toggleDone(editor.id);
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

// The fields save themselves on blur and the timeframe on close, so this is a
// deliberate exit: flush anything still focused, then close the way X does.
saveButton.addEventListener('click', async () => {
  if (!editor?.id || saving) return;
  const item = find(editor.id);
  if (!item) return;
  const title = titleInput.value.trim();
  if (!title) {
    window.showToast('A card needs a title.');
    titleInput.focus();
    return;
  }
  const patch = {};
  if (title !== item.title) patch.title = title;
  if (noteInput.value !== item.note) patch.note = noteInput.value;
  saving = true;
  try {
    if (Object.keys(patch).length && !(await save(patch))) return;
    sheet.close();
  } finally {
    saving = false;
  }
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
  // The card may have been re-rendered while the sheet was open, so put the
  // cursor back on it rather than letting focus fall to the page body. The
  // browser's own restore runs after this event and lands on body when the
  // opener has been replaced, so ours has to come after that.
  // A programmatic open leaves the body focused, so that is not a place to return to.
  const home = opener?.isConnected && opener !== document.body
    ? opener
    : closing?.id
      ? document.querySelector(`[data-open="${CSS.escape(closing.id)}"]`)
      : null;
  opener = null;
  const pageY = openedScroll;
  setTimeout(() => {
    if (home?.isConnected) home.focus({ preventScroll: true });
    window.scrollTo(0, pageY);
  }, 0);
  if (closing?.id && closing.pendingTier && closing.pendingTier !== closing.tier) {
    patchItem(closing.id, { tier: closing.pendingTier });
  }
});
