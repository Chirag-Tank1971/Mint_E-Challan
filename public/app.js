const app = document.getElementById('app');
const $ = (sel, root = document) => root.querySelector(sel);

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = (d) => {
  const dt = new Date(d);
  return `${String(dt.getDate()).padStart(2, '0')}-${String(dt.getMonth() + 1).padStart(2, '0')}-${dt.getFullYear()}`;
};
/** Challan numbers are shown zero-padded to 5 digits: 1 -> 00001 */
const fmtNo = (n) => String(n).padStart(5, '0');
const toInputDate = (d) => {
  const dt = d ? new Date(d) : new Date();
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
};

let toastTimer;
function toast(msg, isError = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show' + (isError ? ' error' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = 'toast'), 3000);
}

/* ---------- session ---------- */
let me = null;                 // logged-in user { id, name, username, role }
const isAdmin = () => me?.role === 'admin';

async function api(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.startsWith('/api/auth/')) {
    // Session expired or account disabled: back to the login screen
    setUser(null);
    leaveGuard = null;
    renderLogin(false);
  }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

/** Shows / hides admin-only elements inside root. */
function applyRole(root = document) {
  root.querySelectorAll('.admin-only').forEach((el) => (el.hidden = !isAdmin()));
}

function setUser(u) {
  me = u;
  $('#nav').hidden = !u;
  if (!u) return;
  $('#user-name').textContent = u.name;
  const initials = (u.name || u.username).trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  $('#user-avatar').textContent = $('#drop-avatar').textContent = initials;
  $('#drop-name').textContent = u.name;
  $('#drop-user').textContent = '@' + u.username + (u.role === 'admin' ? ' · Administrator' : ' · User');
  const role = $('#user-role');
  role.textContent = u.role === 'admin' ? 'Admin' : 'User';
  role.className = 'role-badge ' + u.role;
  applyRole();
}

function mount(tplId) {
  app.replaceChildren($(tplId).content.cloneNode(true));
  applyRole(app);
  addEyes(app);
}

/* ---------- show / hide password ---------- */
const EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.6 5.1A10.4 10.4 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-2.2 3.1M6.6 6.6A17.4 17.4 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18"/></svg>';

function setEye(input, btn, show) {
  input.type = show ? 'text' : 'password';
  btn.innerHTML = show ? EYE_OFF : EYE;
  btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  btn.title = show ? 'Hide password' : 'Show password';
  btn.setAttribute('aria-pressed', String(show));
}

/** Puts an eye button inside every password box under root. */
function addEyes(root) {
  root.querySelectorAll('input[type=password]:not([data-eye])').forEach((input) => {
    input.dataset.eye = '1';
    const wrap = document.createElement('span');
    wrap.className = 'pw-wrap';
    input.replaceWith(wrap);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pw-eye';
    wrap.append(input, btn);
    setEye(input, btn, false);
    btn.addEventListener('mousedown', (e) => e.preventDefault()); // keep the cursor in the box
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      setEye(input, btn, input.type === 'password');
      input.focus();
    });
    // hide it again whenever the form is cleared
    input.form?.addEventListener('reset', () => setEye(input, btn, false));
  });
}
addEyes(document); // password dialog (outside the templates)

/* ---------- downloads ---------- */
async function downloadFile(url, fallbackName) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('Could not generate PDF');
  const cd = res.headers.get('Content-Disposition') || '';
  const name = (cd.match(/filename="([^"]+)"/) || [])[1] || fallbackName;
  const blobUrl = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
}

/** One PDF: Original Copy page(s) followed by Duplicate Copy page(s). */
async function downloadPdf(c, btn) {
  if (btn) btn.disabled = true;
  try {
    await downloadFile(`/api/challans/${c._id}/pdf?download=1`, `E-Challan-${fmtNo(c.challanNo)}.pdf`);
    toast('Downloaded PDF (Original + Duplicate copy)');
  } catch (e) {
    toast(e.message, true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* ---------- list ---------- */
let listState = { q: '', page: 1, by: '' };

async function renderList() {
  mount('#tpl-list');
  const search = $('#search');
  search.value = listState.q;
  let debounce;
  search.addEventListener('input', () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => { listState = { ...listState, q: search.value.trim(), page: 1 }; loadRows(); }, 250);
  });
  if (isAdmin()) {
    // Admin: filter challans by who created them
    const sel = $('#by-filter');
    api('/api/users').then((users) => {
      users.forEach((u) => sel.append(new Option(`${u.name} (${u.username})`, u.id)));
      sel.value = listState.by;
    }).catch(() => {});
    sel.addEventListener('change', () => { listState = { ...listState, by: sel.value, page: 1 }; loadRows(); });
  }
  await loadRows();
  search.focus();
}

const initialsOf = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

const byCell = (c) => c.createdBy
  ? `<td><div class="by-cell"><span class="avatar avatar-sm">${esc(initialsOf(c.createdBy.name))}</span>
       <div><div class="by-name">${esc(c.createdBy.name)}</div><div class="cell-sub">@${esc(c.createdBy.username)}</div></div></div></td>`
  : '<td><span class="cell-sub">—</span></td>';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function dateCell(d) {
  const dt = new Date(d), today = new Date();
  const sameDay = (a, b) => a.toDateString() === b.toDateString();
  const yest = new Date(today); yest.setDate(today.getDate() - 1);
  const rel = sameDay(dt, today) ? 'Today' : sameDay(dt, yest) ? 'Yesterday' : DAYS[dt.getDay()];
  return `<div class="date-main">${String(dt.getDate()).padStart(2, '0')} ${MONTHS[dt.getMonth()]} ${dt.getFullYear()}</div>
          <div class="cell-sub${rel === 'Today' ? ' today' : ''}">${rel}</div>`;
}

/** "Desktop PC · M1 ×3, Monitor ×1" grouped by item name + model. */
function itemsCell(items) {
  const groups = new Map();
  let qty = 0;
  for (const it of items) {
    const key = [it.itemName, it.model].filter(Boolean).join(' · ') || 'Item';
    groups.set(key, (groups.get(key) || 0) + 1);
    qty += Number(it.quantity) || 1;
  }
  const list = [...groups];
  const shown = list.slice(0, 2).map(([k, n]) => `<span class="item-chip">${esc(k)}${n > 1 ? ` <b>×${n}</b>` : ''}</span>`).join('');
  const more = list.length > 2 ? `<span class="cell-sub">+${list.length - 2} more</span>` : '';
  return `<div class="items-cell"><span class="qty-pill" title="${items.length} row(s), total quantity ${qty}">${qty}</span>
          <div class="item-chips">${shown}${more}</div></div>`;
}

async function loadRows() {
  const tbody = $('#rows');
  if (!tbody) return;
  const cols = isAdmin() ? 6 : 5;
  let data;
  try {
    data = await api(`/api/challans?q=${encodeURIComponent(listState.q)}&page=${listState.page}&by=${encodeURIComponent(listState.by)}`);
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan="${cols}" class="empty">${esc(e.message)}</td></tr>`;
    return;
  }
  if (!data.rows.length) {
    tbody.innerHTML = `<tr><td colspan="${cols}" class="empty">${listState.q || listState.by ? 'No challans match your search.' : 'No challans yet. Create your first one with “+ New Challan”.'}</td></tr>`;
  } else {
    tbody.innerHTML = data.rows.map((c) => `
      <tr data-id="${esc(c._id)}">
        <td><span class="cno-badge"><span class="hash">#</span>${fmtNo(c.challanNo)}</span></td>
        <td class="party-cell">
          <div class="party-name">${esc(c.partyName)}${c.note ? ` <span class="note-tag" title="${esc(c.note)}">Note</span>` : ''}</div>
          <div class="cell-sub">${esc([c.address1, c.address2].filter(Boolean).join(', ')) || '&nbsp;'}</div>
        </td>
        <td>${itemsCell(c.items)}</td>
        <td class="date-cell">${dateCell(c.date)}</td>
        ${isAdmin() ? byCell(c) : ''}
        <td class="actions">
          <button class="pdf-btn" data-dl="${esc(c._id)}" title="Download PDF (Original + Duplicate copy)" aria-label="Download PDF">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg><span>PDF</span>
          </button>
          <svg class="row-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
        </td>
      </tr>`).join('');
    tbody.querySelectorAll('tr[data-id]').forEach((tr) => {
      tr.addEventListener('click', (e) => {
        const dl = e.target.closest('[data-dl]');
        if (dl) {
          e.stopPropagation();
          downloadPdf(data.rows.find((r) => r._id === dl.dataset.dl), dl);
          return;
        }
        location.hash = `#/challan/${tr.dataset.id}`;
      });
    });
  }
  const countEl = $('#list-count');
  if (countEl) {
    const n = `${data.total} challan${data.total === 1 ? '' : 's'}`;
    countEl.textContent = listState.q || listState.by ? `${n} found` : `${n} in total`;
  }
  const pager = $('#pager');
  pager.innerHTML = data.pages > 1
    ? `<button class="btn" data-p="-1" ${data.page <= 1 ? 'disabled' : ''}>‹ Prev</button>
       <span>Page ${data.page} of ${data.pages} · ${data.total} challans</span>
       <button class="btn" data-p="1" ${data.page >= data.pages ? 'disabled' : ''}>Next ›</button>`
    : (countEl ? '' : `<span>${data.total} challan${data.total === 1 ? '' : 's'}</span>`);
  pager.querySelectorAll('[data-p]').forEach((b) =>
    b.addEventListener('click', () => { listState.page += Number(b.dataset.p); loadRows(); }));
}

/* ---------- form ---------- */
/* ---------- serial numbers / barcode scanning ----------
   The product description of each item is the serial number. Every barcode-gun
   scan adds a row (description = serial, quantity = 1). */
let editingId = null;      // challan being edited (excluded from "already dispatched" check)

function beep(ok = true) {
  try {
    const ctx = beep.ctx || (beep.ctx = new AudioContext());
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = ok ? 1500 : 320;
    g.gain.value = 0.08;
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + (ok ? 0.08 : 0.25));
  } catch { /* audio not available */ }
}

const descOf = (tr) => tr.querySelector('[name=description]').value.trim();
const itemRows = () => [...document.querySelectorAll('#items tr')];

/** Marks a row whose serial already went out on another challan. */
function checkDispatched(tr) {
  const s = descOf(tr);
  const badge = tr.querySelector('.warn-badge');
  badge.hidden = true;
  tr.classList.remove('warn-row');
  if (!s) return;
  api(`/api/serials/${encodeURIComponent(s)}${editingId ? `?exclude=${editingId}` : ''}`).then((d) => {
    if (!d.challans.length || descOf(tr) !== s) return;
    const c = d.challans[0];
    badge.textContent = `⚠ Already on challan ${fmtNo(c.challanNo)} (${[c.partyName, fmtDate(c.date)].filter(Boolean).join(', ')})`;
    badge.hidden = false;
    tr.classList.add('warn-row');
    toast(`⚠ ${s} already on challan ${fmtNo(c.challanNo)}${c.partyName ? ` — ${c.partyName}` : ''}`, true);
  }).catch(() => {});
}

/** Adds a scanned/typed serial as an item row. Returns true if it was added. */
function addSerial(raw) {
  const s = String(raw || '').trim();
  const items = document.getElementById('items');
  if (!s || !items) return false;
  const rows = itemRows();
  const dup = rows.find((r) => descOf(r).toLowerCase() === s.toLowerCase());
  if (dup) {
    beep(false);
    toast(`${s} is already added (S.No. ${rows.indexOf(dup) + 1})`, true);
    dup.classList.remove('flash'); void dup.offsetWidth; dup.classList.add('flash');
    return false;
  }
  // Reuse a blank row if there is one, otherwise append
  let tr = rows.find((r) => !descOf(r) && !r.querySelector('[name=quantity]').value.trim());
  if (!tr) { tr = itemRow(); items.appendChild(tr); }
  tr.querySelector('[name=ticketLocation]').value = ($('#ticket-box')?.value || '').trim();
  tr.querySelector('[name=itemName]').value = ($('#item-box')?.value || '').trim();
  tr.querySelector('[name=model]').value = ($('#model-box')?.value || '').trim();
  tr.querySelector('[name=description]').value = s;
  tr.querySelector('[name=quantity]').value = '1';
  renumber();
  beep(true);
  tr.classList.remove('flash'); void tr.offsetWidth; tr.classList.add('flash');
  tr.scrollIntoView({ block: 'nearest' });
  checkDispatched(tr);
  return true;
}

function itemRow(item = { ticketLocation: '', itemName: '', model: '', description: '', quantity: '' }) {
  const tr = document.createElement('tr');
  tr.className = 'item-row';
  tr.innerHTML = `
    <td class="sno"><span class="sno-num"></span></td>
    <td class="ticket"><input name="ticketLocation" placeholder="Ticket / location" value="${esc(item.ticketLocation)}" autocomplete="off" /></td>
    <td class="item"><input name="itemName" placeholder="Item name" value="${esc(item.itemName)}" autocomplete="off" /></td>
    <td class="model"><input name="model" placeholder="Model no." value="${esc(item.model)}" autocomplete="off" /></td>
    <td>
      <input name="description" placeholder="Serial number" value="${esc(item.description)}" autocomplete="off" />
      <div class="warn-badge" hidden></div>
    </td>
    <td class="qty"><input name="quantity" placeholder="1" value="${esc(item.quantity)}" inputmode="numeric" /></td>
    <td class="del"><button type="button" class="row-del" title="Remove row" aria-label="Remove row">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>
    </button></td>`;
  tr.querySelector('[name=description]').addEventListener('change', () => checkDispatched(tr));
  tr.querySelector('.row-del').addEventListener('click', () => {
    const tbody = tr.parentElement;
    if (tbody.children.length > 1) tr.remove();
    else {
      tr.querySelectorAll('input').forEach((i) => (i.value = ''));
      checkDispatched(tr);
    }
    renumber();
    $('#scan-box')?.focus();
  });
  if (item.description) checkDispatched(tr);
  return tr;
}
function renumber() {
  itemRows().forEach((tr, i) => (tr.querySelector('.sno-num').textContent = i + 1));
  const filled = itemRows().filter((r) => descOf(r));
  const n = filled.length;
  const qty = filled.reduce((s, r) => s + (Number(r.querySelector('[name=quantity]').value) || 0), 0);
  const types = new Set(filled.map((r) =>
    (r.querySelector('[name=itemName]').value.trim() + '|' + r.querySelector('[name=model]').value.trim()).toLowerCase())).size;
  const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  set('#scan-count', n ? `${n} serial${n > 1 ? 's' : ''}` : '');
  set('#sum-serials', n);
  set('#sum-qty', qty);
  set('#sum-types', types);
  set('#action-sum', n
    ? `${n} serial${n > 1 ? 's' : ''} · ${types} product${types === 1 ? '' : 's'} · total qty ${qty}`
    : 'No serials scanned yet');
}

// USB / Bluetooth barcode guns type very fast and end with Enter. Catch scans made
// while no text field has focus, so scanning works even if the scan box lost focus.
(() => {
  let buf = '', last = 0;
  document.addEventListener('keydown', (e) => {
    if (!document.getElementById('items')) return;
    const t = e.target;
    if (t.matches?.('input, textarea, select')) return;
    const now = performance.now();
    if (now - last > 60) buf = '';
    last = now;
    if (e.key === 'Enter') {
      if (buf.length >= 3) { e.preventDefault(); addSerial(buf); }
      buf = '';
    } else if (e.key.length === 1) {
      buf += e.key;
    }
  });
})();

async function renderForm(id) {
  mount('#tpl-form');
  const form = $('#challan-form');
  const items = $('#items');
  let existing = null;
  editingId = id || null;

  if (id) {
    try { existing = await api(`/api/challans/${id}`); } catch (e) { toast(e.message, true); location.hash = '#/'; return; }
    if (!existing.canEdit) {
      toast('You can only edit challans you created', true);
      location.hash = `#/challan/${id}`;
      return;
    }
    $('#form-title').textContent = 'Edit Challan';
    $('#form-no').textContent = fmtNo(existing.challanNo);
    form.partyName.value = existing.partyName;
    form.address1.value = existing.address1 || '';
    form.address2.value = existing.address2 || '';
    form.date.value = toInputDate(existing.date);
    form.note.value = existing.note || '';
    existing.items.forEach((it) => items.appendChild(itemRow(it)));
    $('#model-box').value = existing.items.at(-1)?.model || '';
    $('#ticket-box').value = existing.items.at(-1)?.ticketLocation || '';
    $('#item-box').value = existing.items.at(-1)?.itemName || '';
  } else {
    form.date.value = toInputDate();
    items.appendChild(itemRow());
    api('/api/next-number').then((d) => ($('#form-no').textContent = fmtNo(d.challanNo))).catch(() => {});
  }
  renumber();

  // Unsaved-changes guard: compare the form with how it looked when it opened
  const snapshot = () => JSON.stringify(
    [...form.querySelectorAll('input, textarea')].filter((el) => el.id !== 'scan-box').map((el) => el.value.trim())
  );
  const initial = snapshot();
  leaveGuard = () => snapshot() !== initial;

  // Barcode gun scan box: each scan (ends with Enter) adds a serial row
  const scanBox = $('#scan-box');
  const takeScan = (text) => text.split(/[\n,;\t]+/).forEach((s) => addSerial(s));
  scanBox.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      takeScan(scanBox.value);
      scanBox.value = '';
    }
  });
  // Model number stays set for every serial scanned after it.
  // Enter (or scanning the model barcode) moves on to the serial box.
  // Item name works the same way; Enter moves on to the model box.
  // Ticket ID / Location too; Enter moves on to the item box.
  $('#ticket-box').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); $('#item-box').focus(); }
  });
  $('#item-box').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); $('#model-box').focus(); }
  });
  const modelBox = $('#model-box');
  modelBox.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); scanBox.focus(); }
  });

  // Note is highlighted red, like on the PDF
  const noteEl = form.note;
  const syncNote = () => {
    noteEl.classList.toggle('has-note', !!noteEl.value.trim());
    $('#note-count').textContent = `${noteEl.value.length}/400`;
  };
  noteEl.addEventListener('input', syncNote);
  syncNote();

  scanBox.addEventListener('paste', (e) => {
    const text = e.clipboardData.getData('text');
    if (/[\n,;\t]/.test(text.trim())) { e.preventDefault(); takeScan(text); }
  });

  $('#add-item').addEventListener('click', () => {
    const tr = itemRow();
    items.appendChild(tr);
    renumber();
    tr.querySelector('input').focus();
  });
  items.addEventListener('input', renumber);
  // Enter in a row's serial/quantity field jumps back to the scan box
  items.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('input')) {
      e.preventDefault();
      scanBox.focus();
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    form.querySelectorAll('.invalid').forEach((el) => el.classList.remove('invalid'));
    const rows = [...items.querySelectorAll('tr')].map((tr) => ({
      tr,
      ticketLocation: tr.querySelector('[name=ticketLocation]').value.trim(),
      itemName: tr.querySelector('[name=itemName]').value.trim(),
      model: tr.querySelector('[name=model]').value.trim(),
      description: tr.querySelector('[name=description]').value.trim(),
      quantity: tr.querySelector('[name=quantity]').value.trim(),
    }));
    const filled = rows.filter((r) => r.ticketLocation || r.itemName || r.model || r.description || r.quantity);
    let bad = false;
    if (!form.partyName.value.trim()) { form.partyName.classList.add('invalid'); bad = true; }
    if (!form.date.value) { form.date.classList.add('invalid'); bad = true; }
    filled.forEach((r) => {
      if (!r.description) { r.tr.querySelector('[name=description]').classList.add('invalid'); bad = true; }
      if (!r.quantity) { r.tr.querySelector('[name=quantity]').classList.add('invalid'); bad = true; }
    });
    if (!filled.length) { scanBox.classList.add('invalid'); scanBox.focus(); toast('Scan at least one serial number', true); return; }
    if (bad) { toast('Please fill the highlighted fields', true); return; }
    // Same serial typed twice by hand?
    const seen = new Map();
    for (const r of filled) {
      const k = r.description.toLowerCase();
      if (seen.has(k)) {
        r.tr.querySelector('[name=description]').classList.add('invalid');
        toast(`${r.description} is listed twice`, true);
        return;
      }
      seen.set(k, r);
    }

    const body = {
      partyName: form.partyName.value.trim(),
      address1: form.address1.value.trim(),
      address2: form.address2.value.trim(),
      date: form.date.value,
      note: form.note.value.trim(),
      items: filled.map(({ ticketLocation, itemName, model, description, quantity }) => ({ ticketLocation, itemName, model, description, quantity })),
    };
    const btn = $('#save-btn');
    btn.disabled = true;
    try {
      const saved = existing
        ? await api(`/api/challans/${existing._id}`, { method: 'PUT', body: JSON.stringify(body) })
        : await api('/api/challans', { method: 'POST', body: JSON.stringify(body) });
      toast(existing ? 'Challan updated' : `Challan ${fmtNo(saved.challanNo)} created`);
      leaveGuard = null; // saved: nothing to lose
      location.hash = `#/challan/${saved._id}`;
    } catch (err) {
      toast(err.message, true);
      btn.disabled = false;
    }
  });

  if (existing) $('#scan-box').focus();
  else form.partyName.focus();
}

/* ---------- view ---------- */
/** Sizes the PDF preview to fill the rest of the window, so the page itself
 *  does not scroll; only the PDF does. Small windows fall back to a minimum height. */
function fitPreview() {
  const f = $('#v-frame');
  if (!f) return;
  const card = f.closest('.card');
  const top = f.getBoundingClientRect().top + window.scrollY;
  const below = parseFloat(getComputedStyle(card).paddingBottom) + 1   // card padding + border
              + parseFloat(getComputedStyle(app).marginBottom);          // space under the card
  f.style.height = Math.max(420, window.innerHeight - top - below) + 'px';
}
window.addEventListener('resize', fitPreview);

async function renderView(id) {
  let c;
  try { c = await api(`/api/challans/${id}`); } catch (e) { toast(e.message, true); location.hash = '#/'; return; }
  mount('#tpl-view');
  $('#v-no').textContent = fmtNo(c.challanNo);
  $('#v-meta').textContent = `${fmtDate(c.date)} · M/s ${c.partyName} · ${c.items.length} item${c.items.length === 1 ? '' : 's'}`;
  $('#v-edit').href = `#/edit/${c._id}`;
  $('#v-edit').hidden = !c.canEdit;
  $('#v-delete').hidden = !c.canDelete;
  if (c.createdBy) {
    // Only the admin receives createdBy / updatedBy from the server
    const au = $('#v-audit');
    au.hidden = false;
    const when = (d) => (d ? ` on ${fmtDate(d)} ${new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '');
    au.innerHTML = `Created by <strong>${esc(c.createdBy.name)}</strong> (${esc(c.createdBy.username)})${when(c.createdAt)}`
      + (c.updatedBy ? ` · Last edited by <strong>${esc(c.updatedBy.name)}</strong>${when(c.updatedAt)}` : '');
  }
  if (c.note) {
    const nv = $('#v-note');
    nv.hidden = false;
    nv.replaceChildren(Object.assign(document.createElement('strong'), { textContent: 'NOTE: ' }), c.note);
  }

  $('#v-frame').src = `/api/challans/${c._id}/pdf#view=FitH`;
  fitPreview();
  $('#v-download').addEventListener('click', (e) => downloadPdf(c, e.currentTarget));
  $('#v-delete').addEventListener('click', async () => {
    if (!(await askConfirm(`Delete challan ${fmtNo(c.challanNo)}?`, 'This cannot be undone. The challan number will not be reused.', 'Delete', 'Cancel'))) return;
    try {
      await api(`/api/challans/${c._id}`, { method: 'DELETE' });
      toast(`Challan ${fmtNo(c.challanNo)} deleted`);
      location.hash = '#/';
    } catch (e) { toast(e.message, true); }
  });
}

/* ---------- unsaved changes ---------- */
let leaveGuard = null;   // set by the challan form: returns true when it has unsaved changes
let currentHash = location.hash || '#/';
const hasUnsaved = () => !!(leaveGuard && leaveGuard());

/** Styled yes/no dialog. Resolves true for yes. */
function askConfirm(title, text, yes, no) {
  const dlg = $('#leave-dialog');
  $('#leave-title').textContent = title;
  dlg.querySelector('p').textContent = text;
  $('#leave-yes').textContent = yes;
  $('#leave-no').textContent = no;
  return new Promise((resolve) => {
    const done = (ok) => {
      dlg.close();
      $('#leave-yes').onclick = $('#leave-no').onclick = dlg.oncancel = null;
      resolve(ok);
    };
    $('#leave-yes').onclick = () => done(true);
    $('#leave-no').onclick = () => done(false);
    dlg.oncancel = (e) => { e.preventDefault(); done(false); };
    dlg.showModal();
    $('#leave-no').focus();
  });
}

/** Asks before discarding the form. Resolves true to leave, false to stay. */
const confirmLeave = () => askConfirm(
  'Discard this challan?',
  'You have entered details that are not saved. If you leave now, the data will be lost.',
  'Discard & leave', 'Stay and keep editing'
);

async function leaveTo(hash) {
  if (hasUnsaved() && !(await confirmLeave())) return;
  leaveGuard = null;
  if (hash === location.hash) route(); // e.g. "+ New Challan" while already on a new challan
  else location.hash = hash;
}

// Cancel, menu links, "+ New Challan", Edit…: any in-app link
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#"]');
  if (!a || !hasUnsaved()) return;
  e.preventDefault();
  leaveTo(a.getAttribute('href'));
}, true);

// Browser back / forward
window.addEventListener('hashchange', async () => {
  if (hasUnsaved()) {
    const target = location.hash;
    history.replaceState(null, '', currentHash); // stay on the form while asking
    if (!(await confirmLeave())) return;
    leaveGuard = null;
    location.hash = target;
    return;
  }
  route();
});

// Closing or refreshing the tab (the browser shows its own message here)
window.addEventListener('beforeunload', (e) => {
  if (hasUnsaved()) { e.preventDefault(); e.returnValue = ''; }
});

/* ---------- login / first-run setup ---------- */
function renderLogin(setup) {
  setUser(null);
  mount('#tpl-login');
  const form = $('#login-form');
  if (setup) {
    $('#login-title').textContent = 'Create the admin account';
    $('#login-sub').textContent = 'First-time setup. The admin can add users, delete challans and see who created each challan.';
    form.querySelectorAll('.setup-only').forEach((el) => (el.hidden = false));
    form.password.autocomplete = 'new-password';
    $('#login-btn').textContent = 'Create admin & sign in';
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#login-error');
    err.textContent = '';
    const body = { username: form.username.value.trim().toLowerCase(), password: form.password.value };
    if (setup) {
      body.name = form.name.value.trim();
      if (!body.name) return (err.textContent = 'Enter your name');
      if (body.password.length < 6) return (err.textContent = 'Password must be at least 6 characters');
      if (body.password !== form.password2.value) return (err.textContent = 'Passwords do not match');
    }
    if (!body.username || !body.password) return (err.textContent = 'Enter username and password');
    $('#login-btn').disabled = true;
    try {
      const d = await api(setup ? '/api/auth/setup' : '/api/auth/login', { method: 'POST', body: JSON.stringify(body) });
      setUser(d.user);
      toast(`Welcome, ${d.user.name}`);
      route();
    } catch (ex) {
      err.textContent = ex.message;
      form.password.value = '';
      form.password.focus();
      $('#login-btn').disabled = false;
    }
  });
  (setup ? form.name : form.username).focus();
}

/* ---------- users (admin only) ---------- */
async function renderUsers() {
  mount('#tpl-users');
  const form = $('#user-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = {
      name: form.name.value.trim(),
      username: form.username.value.trim().toLowerCase(),
      password: form.password.value,
      role: form.role.value,
    };
    if (!body.name || !body.username) return toast('Enter a name and username', true);
    if (!/^[a-z0-9._-]{3,30}$/.test(body.username)) return toast('Username: 3–30 letters, digits, dot, dash or underscore', true);
    if (body.password.length < 6) return toast('Password must be at least 6 characters', true);
    try {
      await api('/api/users', { method: 'POST', body: JSON.stringify(body) });
      toast(`User "${body.username}" added`);
      form.reset();
      loadUsers();
    } catch (ex) { toast(ex.message, true); }
  });
  await loadUsers();
}

async function loadUsers() {
  const tbody = $('#user-rows');
  if (!tbody) return;
  let users;
  try { users = await api('/api/users'); }
  catch (e) { tbody.innerHTML = `<tr><td colspan="6" class="empty">${esc(e.message)}</td></tr>`; return; }

  tbody.innerHTML = users.map((u) => {
    const self = u.id === me.id;
    return `<tr data-id="${esc(u.id)}">
      <td>${esc(u.name)}${self ? ' <span class="party-sub">(you)</span>' : ''}</td>
      <td>${esc(u.username)}</td>
      <td><span class="pill ${u.role}">${u.role === 'admin' ? 'Admin' : 'User'}</span></td>
      <td><span class="pill ${u.active ? 'on' : 'off'}">${u.active ? 'Active' : 'Disabled'}</span></td>
      <td class="num"><a href="#/" data-by="${esc(u.id)}" title="Show this user's challans">${u.challans}</a></td>
      <td class="actions">
        <button type="button" class="btn" data-act="reset">Reset password</button>
        ${self ? '' : `<button type="button" class="btn" data-act="role">${u.role === 'admin' ? 'Make user' : 'Make admin'}</button>`}
        ${self ? '' : `<button type="button" class="btn ${u.active ? 'btn-danger' : ''}" data-act="active">${u.active ? 'Disable' : 'Enable'}</button>`}
      </td>
    </tr>`;
  }).join('');

  tbody.querySelectorAll('[data-by]').forEach((a) =>
    a.addEventListener('click', () => { listState = { q: '', page: 1, by: a.dataset.by }; }));

  tbody.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', async () => {
    const u = users.find((x) => x.id === b.closest('tr').dataset.id);
    let patch;
    if (b.dataset.act === 'reset') {
      const pw = await askNewPassword(`New password for ${u.name}`);
      if (!pw) return;
      patch = { password: pw };
    } else if (b.dataset.act === 'role') {
      patch = { role: u.role === 'admin' ? 'user' : 'admin' };
      const ok = await askConfirm(
        patch.role === 'admin' ? `Make ${u.name} an admin?` : `Make ${u.name} a normal user?`,
        patch.role === 'admin'
          ? 'Admins can add users, delete challans and see who created each challan.'
          : 'They will no longer be able to delete challans or manage users.',
        'Change role', 'Cancel');
      if (!ok) return;
    } else {
      patch = { active: !u.active };
      if (u.active && !(await askConfirm(`Disable ${u.name}?`,
        'They are signed out at once and cannot log in until you enable them again. Their challans are kept.',
        'Disable', 'Cancel'))) return;
    }
    try {
      await api(`/api/users/${u.id}`, { method: 'PATCH', body: JSON.stringify(patch) });
      toast(patch.password ? `Password changed for ${u.name}` : 'User updated');
      loadUsers();
    } catch (ex) { toast(ex.message, true); }
  }));
}

/* ---------- password dialog (own password, or admin reset) ---------- */
function openPwDialog({ title, needCurrent, onSubmit }) {
  const dlg = $('#pw-dialog'), form = $('#pw-form');
  form.reset();
  dlg.querySelector('h2').textContent = title;
  form.current.closest('label').hidden = !needCurrent;
  form.querySelector('[type=submit]').textContent = needCurrent ? 'Change password' : 'Set password';
  return new Promise((resolve) => {
    const finish = (v) => {
      dlg.close();
      form.onsubmit = $('#pw-cancel').onclick = dlg.oncancel = null;
      resolve(v);
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (needCurrent && !form.current.value) return toast('Enter your current password', true);
      if (form.password.value.length < 6) return toast('New password must be at least 6 characters', true);
      if (form.password.value !== form.password2.value) return toast('The new passwords do not match', true);
      try { finish(await onSubmit(form.current.value, form.password.value)); }
      catch (ex) { toast(ex.message, true); }
    };
    $('#pw-cancel').onclick = () => finish(null);
    dlg.oncancel = (e) => { e.preventDefault(); finish(null); };
    dlg.showModal();
    (needCurrent ? form.current : form.password).focus();
  });
}

const askNewPassword = (title) => openPwDialog({ title, needCurrent: false, onSubmit: async (_c, pw) => pw });

/* ---------- user menu ---------- */
function setMenu(open) {
  $('#user-drop').hidden = !open;
  $('#user-btn').setAttribute('aria-expanded', String(open));
}
$('#user-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  setMenu($('#user-drop').hidden);
});
document.addEventListener('click', () => setMenu(false));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });

$('#logout-btn').addEventListener('click', async () => {
  if (hasUnsaved() && !(await confirmLeave())) return;
  leaveGuard = null;
  await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
  listState = { q: '', page: 1, by: '' };
  history.replaceState(null, '', '#/');
  currentHash = '#/';
  renderLogin(false);
});

$('#change-pw-btn').addEventListener('click', async () => {
  const done = await openPwDialog({
    title: 'Change your password',
    needCurrent: true,
    onSubmit: async (current, password) => {
      await api('/api/auth/password', { method: 'POST', body: JSON.stringify({ current, password }) });
      return true;
    },
  });
  if (done) toast('Password changed');
});

/* ---------- router ---------- */
function route() {
  leaveGuard = null;
  currentHash = location.hash || '#/';
  if (!me) return renderLogin(false);
  const h = location.hash.replace(/^#/, '') || '/';
  document.querySelectorAll('[data-nav]').forEach((a) =>
    a.classList.toggle('active', (a.dataset.nav === 'list' && h === '/') || (a.dataset.nav === 'users' && h === '/users')));
  let m;
  if (h === '/new') return renderForm();
  if (h === '/users') return isAdmin() ? renderUsers() : renderList();
  if ((m = h.match(/^\/edit\/(\w+)$/))) return renderForm(m[1]);
  if ((m = h.match(/^\/challan\/(\w+)$/))) return renderView(m[1]);
  return renderList();
}

/* ---------- start: who is signed in? ---------- */
(async () => {
  try {
    const d = await api('/api/auth/me');
    if (d.user) { setUser(d.user); route(); }
    else renderLogin(!!d.needsSetup);
  } catch {
    app.innerHTML = '<section class="card"><p class="empty">Cannot reach the server. Please refresh.</p></section>';
  }
})();
