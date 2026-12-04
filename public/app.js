/**
 * app.js — Flat kitty client-side logic
 *
 * Architecture: purely declarative. Every mutation (add/delete) calls
 * refreshAll(), which re-fetches from the API and re-renders the whole page.
 * No local state to keep in sync with the server.
 *
 * Sections in this file:
 *   1. Person colour palette
 *   2. Utility helpers (cents → €, escapeHtml, formatDate, badge element)
 *   3. API wrappers (fetch → typed JS objects or thrown errors)
 *   4. Render: settle-up band
 *   5. Render: balance rows
 *   6. Render: expense ledger
 *   7. Render: "add an expense" form controls (chips, hint)
 *   8. Render: flatmate chips
 *   9. Event handlers (submit, delete, chip interactions)
 *  10. refreshAll — orchestrator
 *  11. Bootstrap — attach listeners, initial load
 */

'use strict';

// ── 1. Person colour palette ──────────────────────────────────────────────────
/*
 * Six colours chosen by (flatmate.id - 1) % 6.
 * Each entry: { border: css-colour, tint: css-colour }
 * Border is used for the badge outline AND chip selected border.
 * Tint is the badge background AND chip selected background.
 */
const PERSON_COLOURS = [
  { border: '#3D7EA6', tint: '#DCEAF3' },  // 0
  { border: '#B7791F', tint: '#F6E6CC' },  // 1
  { border: '#5E7F35', tint: '#E3ECD6' },  // 2
  { border: '#8E4F7C', tint: '#EEDDE9' },  // 3
  { border: '#2E8A7E', tint: '#D6EEEB' },  // 4
  { border: '#B04E3E', tint: '#F3DCD7' },  // 5
];

/** Return the colour entry for a given flatmate id. */
function personColour(id) {
  return PERSON_COLOURS[(id - 1) % PERSON_COLOURS.length];
}

// ── 2. Utility helpers ────────────────────────────────────────────────────────

/**
 * Convert integer cents to a "€X.XX" string.
 * Handles negatives: formatCents(-833) → "€8.33" (caller adds label).
 * Always returns a positive formatted string; callers handle sign/label.
 */
function formatCents(cents) {
  const abs   = Math.abs(cents);
  const euros = Math.floor(abs / 100);
  const pence = String(abs % 100).padStart(2, '0');
  return `€${euros}.${pence}`;
}

/**
 * Escape HTML special characters to prevent XSS when inserting user content
 * into innerHTML.
 */
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Format an ISO datetime string as "4 Dec".
 * SQLite stores UTC without a Z suffix, so we append Z before parsing.
 */
function formatDate(isoString) {
  const d = new Date(isoString + 'Z');
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/**
 * Create a badge <span> element for a given flatmate.
 * @param {object}  flatmate  - { id, name }
 * @param {string}  variant   - 'default' | 'settle' (40px for the settle-up band)
 */
function makeBadge(flatmate, variant = 'default') {
  const c   = personColour(flatmate.id);
  const el  = document.createElement('span');
  el.className = variant === 'settle' ? 'badge badge-settle' : 'badge';
  el.textContent = flatmate.name[0].toUpperCase();
  el.style.borderColor  = c.border;
  el.style.background   = c.tint;
  el.setAttribute('aria-label', flatmate.name);
  return el;
}

/**
 * Parse a user-typed amount string that may use a decimal comma (German keyboard).
 * Replaces ',' with '.', then validates the pattern ^\d+(\.\d{1,2})?$.
 * Returns the numeric value, or NaN if invalid.
 */
function parseAmount(raw) {
  const normalised = raw.replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(normalised)) return NaN;
  return parseFloat(normalised);
}

// ── 3. API wrappers ───────────────────────────────────────────────────────────

/** GET /api/flatmates → array of { id, name } */
async function apiFlatmates() {
  return fetch('/api/flatmates').then(r => r.json());
}

/** POST /api/flatmates → created object, or throws Error with API message */
async function apiAddFlatmate(name) {
  const res  = await fetch('/api/flatmates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Could not add flatmate');
  return data;
}

/** GET /api/expenses → array with payer name + splits */
async function apiExpenses() {
  return fetch('/api/expenses').then(r => r.json());
}

/** POST /api/expenses → created expense, or throws Error */
async function apiAddExpense(description, amount, paid_by, split_among) {
  const res  = await fetch('/api/expenses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ description, amount, paid_by, split_among }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Could not add expense');
  return data;
}

/** DELETE /api/expenses/:id — throws on failure */
async function apiDeleteExpense(id) {
  const res = await fetch(`/api/expenses/${id}`, { method: 'DELETE' });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Could not delete expense');
  }
}

/** GET /api/balances → { balances: [...], settlements: [...] } */
async function apiBalances() {
  return fetch('/api/balances').then(r => r.json());
}

// ── 4. Render: settle-up band ─────────────────────────────────────────────────

/**
 * Render the dark settle-up band.
 *
 * We rebuild the <ul> each time, which re-triggers the CSS fade-in animation
 * on each .settle-line (the animation is `both` fill-mode, so it always plays
 * when the element enters the DOM).
 *
 * @param {object[]} settlements  - [{ from, to, amount_cents }, ...]
 * @param {object[]} flatmates    - needed to look up ids for badge colours
 */
function renderSettleBand(settlements, flatmates) {
  const list    = document.getElementById('settle-list');
  const summary = document.getElementById('settle-summary');

  // Build a quick name→flatmate lookup for badges
  const byName = {};
  for (const f of flatmates) byName[f.name] = f;

  list.innerHTML = '';

  if (settlements.length === 0) {
    summary.textContent =
      "Everyone's square. Add an expense when someone pays for the flat.";
    return;
  }

  for (const s of settlements) {
    const li = document.createElement('li');
    li.className = 'settle-line';

    // Screen-reader–friendly label on the whole <li>
    li.setAttribute('aria-label',
      `${s.from} pays ${s.to} ${formatCents(s.amount_cents)}`);

    // [badge From-name]  pays  [badge To-name]  .......  €X.XX
    // Each badge+name lives in a .settle-person span with white-space:nowrap
    // so a name can never wrap away from its badge on narrow screens.

    const personFrom = document.createElement('span');
    personFrom.className = 'settle-person';
    personFrom.appendChild(makeBadge(byName[s.from] || { id: 0, name: s.from }, 'settle'));
    const nameFrom = document.createElement('span');
    nameFrom.className   = 'settle-name';
    nameFrom.textContent = s.from;
    personFrom.appendChild(nameFrom);

    const paysEl = document.createElement('span');
    paysEl.className   = 'settle-pays';
    paysEl.textContent = 'pays';

    const personTo = document.createElement('span');
    personTo.className = 'settle-person';
    personTo.appendChild(makeBadge(byName[s.to] || { id: 0, name: s.to }, 'settle'));
    const nameTo = document.createElement('span');
    nameTo.className   = 'settle-name';
    nameTo.textContent = s.to;
    personTo.appendChild(nameTo);

    const dots = document.createElement('span');
    dots.className = 'settle-dots';
    dots.setAttribute('aria-hidden', 'true');

    const amount = document.createElement('span');
    amount.className   = 'settle-amount';
    amount.textContent = formatCents(s.amount_cents);

    li.appendChild(personFrom);
    li.appendChild(paysEl);
    li.appendChild(personTo);
    li.appendChild(dots);
    li.appendChild(amount);
    list.appendChild(li);
  }

  const n = settlements.length;
  summary.textContent =
    `${n} payment${n === 1 ? '' : 's'} clear every debt.`;
}

// ── 5. Render: balance rows ───────────────────────────────────────────────────

/**
 * Render per-person balance rows with the bar chart.
 *
 * Bar width = |balance| / maxAbsBalance × 50% of track width.
 * We set the width as a CSS style on the bar div; the bar's CSS class
 * (bar-owes or bar-owed) positions it left or right of the centre line.
 */
function renderBalances(balances) {
  const rows      = document.getElementById('balance-rows');
  const emptyEl   = document.getElementById('balance-empty');

  rows.innerHTML = '';

  const hasData = balances.some(b => b.balance_cents !== 0);

  if (!hasData) {
    emptyEl.hidden = false;
    return;
  }
  emptyEl.hidden = true;

  // Largest absolute balance — used to scale the bars
  const maxAbs = Math.max(...balances.map(b => Math.abs(b.balance_cents)), 1);

  for (const b of balances) {
    const c   = personColour(b.id);
    const li  = document.createElement('li');
    li.className = 'balance-row';

    // Left cell: badge + name
    const person = document.createElement('div');
    person.className = 'balance-person';
    person.appendChild(makeBadge(b));
    const nameEl = document.createElement('span');
    nameEl.className   = 'balance-name';
    nameEl.textContent = b.name;
    person.appendChild(nameEl);

    // Centre cell: bar track
    const track = document.createElement('div');
    track.className = 'balance-track';

    if (b.balance_cents !== 0) {
      const bar = document.createElement('div');
      // Bar width proportional to balance, max 50% of the track
      const pct = (Math.abs(b.balance_cents) / maxAbs) * 50;
      bar.style.width = `${pct}%`;

      if (b.balance_cents < 0) {
        bar.className = 'balance-bar bar-owes';
      } else {
        bar.className = 'balance-bar bar-owed';
      }
      track.appendChild(bar);
    }

    // Right cell: label
    const label = document.createElement('span');
    if (b.balance_cents > 0) {
      label.className   = 'balance-label is-owed';
      label.textContent = `is owed ${formatCents(b.balance_cents)}`;
    } else if (b.balance_cents < 0) {
      label.className   = 'balance-label is-owes';
      label.textContent = `owes ${formatCents(b.balance_cents)}`;
    } else {
      label.className   = 'balance-label is-even';
      label.textContent = 'settled';
    }

    li.appendChild(person);
    li.appendChild(track);
    li.appendChild(label);
    rows.appendChild(li);
  }
}

// ── 6. Render: expense ledger ─────────────────────────────────────────────────

/**
 * Render the expenses ledger (no boxes, just 1px rule between rows).
 * Each row: date | description + meta | amount + delete button.
 */
function renderExpenses(expenses) {
  const ledger  = document.getElementById('expense-ledger');
  const emptyEl = document.getElementById('expense-empty');

  ledger.innerHTML = '';

  if (expenses.length === 0) {
    emptyEl.hidden = false;
    return;
  }
  emptyEl.hidden = true;

  for (const exp of expenses) {
    const n         = exp.splits.length;
    const splitNames = exp.splits.map(s => s.name).join(', ');

    const li = document.createElement('li');
    li.className = 'ledger-row';

    // Date column
    const dateEl = document.createElement('span');
    dateEl.className   = 'ledger-date';
    dateEl.textContent = formatDate(exp.created_at);

    // Info column: description + meta
    const info = document.createElement('div');
    info.className = 'ledger-info';

    const desc = document.createElement('div');
    desc.className   = 'ledger-desc';
    desc.textContent = exp.description;

    const meta = document.createElement('div');
    meta.className   = 'ledger-meta';
    meta.textContent = `${exp.paid_by_name} paid, split ${n} way${n === 1 ? '' : 's'}`;

    info.appendChild(desc);
    info.appendChild(meta);

    // Right column: amount + delete button
    const right = document.createElement('div');
    right.className = 'ledger-right';

    const amountEl = document.createElement('span');
    amountEl.className   = 'ledger-amount';
    amountEl.textContent = formatCents(exp.amount_cents);

    // "Delete" text button — confirmation uses the brief's exact format
    const delBtn = document.createElement('button');
    delBtn.className    = 'btn-delete-text';
    delBtn.textContent  = 'Delete';
    delBtn.dataset.id   = exp.id;
    delBtn.dataset.desc = exp.description;
    delBtn.dataset.amt  = formatCents(exp.amount_cents);
    delBtn.setAttribute('aria-label', `Delete expense: ${exp.description}`);

    right.appendChild(amountEl);
    right.appendChild(delBtn);

    li.appendChild(dateEl);
    li.appendChild(info);
    li.appendChild(right);
    ledger.appendChild(li);
  }
}

// ── 7. Render: form chips + live hint ─────────────────────────────────────────

/**
 * Rebuild the "Who paid?" radio chips and "Split between" checkbox chips.
 * Called by renderAll whenever flatmates change.
 *
 * We preserve the previously selected paid-by id and split selections
 * so the form doesn't reset when a new flatmate is added.
 */
function renderFormChips(flatmates) {
  const paidByGroup  = document.getElementById('paid-by-chips');
  const splitGroup   = document.getElementById('split-chips');

  // Capture current selections before wiping the DOM
  const prevPaidBy = getSelectedPaidBy();
  const prevSplit  = getSelectedSplitIds();

  // ── Paid-by radio chips ──
  paidByGroup.innerHTML = '';

  if (flatmates.length === 0) {
    paidByGroup.innerHTML = '<p class="empty-state chip-empty">Add flatmates first.</p>';
  } else {
    for (const f of flatmates) {
      const c     = personColour(f.id);
      const label = document.createElement('label');
      label.className = 'chip';

      const input = document.createElement('input');
      input.type  = 'radio';
      input.name  = 'paid_by';
      input.value = f.id;
      // Restore previous selection; default to first flatmate if none saved
      input.checked = prevPaidBy ? (prevPaidBy === f.id) : (flatmates[0].id === f.id);

      const badge = makeBadge(f);
      const name  = document.createTextNode(f.name);

      label.appendChild(input);
      label.appendChild(badge);
      label.appendChild(name);

      // Apply checked styles immediately on creation
      updateChipStyle(label, input.checked, c);

      // Update visual when user changes selection
      input.addEventListener('change', () => {
        // Un-check style on all siblings
        paidByGroup.querySelectorAll('.chip').forEach(ch => {
          const inp = ch.querySelector('input');
          updateChipStyle(ch, inp.checked, personColour(Number(inp.value)));
        });
        updateSplitHint(flatmates);
      });

      paidByGroup.appendChild(label);
    }
  }

  // ── Split-between checkbox chips ──
  splitGroup.innerHTML = '';

  for (const f of flatmates) {
    const c     = personColour(f.id);
    const label = document.createElement('label');
    label.className = 'chip';

    const input    = document.createElement('input');
    input.type     = 'checkbox';
    input.name     = 'split_among';
    input.value    = f.id;
    // Restore previous selection; default to all ticked
    input.checked  = prevSplit.length > 0 ? prevSplit.includes(f.id) : true;

    const badge = makeBadge(f);
    const name  = document.createTextNode(f.name);

    label.appendChild(input);
    label.appendChild(badge);
    label.appendChild(name);

    updateChipStyle(label, input.checked, c);

    input.addEventListener('change', () => {
      updateChipStyle(label, input.checked, c);
      updateSplitHint(flatmates);
    });

    splitGroup.appendChild(label);
  }

  // Update the split hint with the initial state
  updateSplitHint(flatmates);
}

/**
 * Apply or remove the "checked" visual style on a chip.
 * When checked: person-colour border + person tint background.
 * When unchecked: default rule border + page background.
 */
function updateChipStyle(labelEl, isChecked, colour) {
  if (isChecked) {
    labelEl.classList.add('chip-checked');
    labelEl.style.borderColor = colour.border;
    labelEl.style.background  = colour.tint;
  } else {
    labelEl.classList.remove('chip-checked');
    labelEl.style.borderColor = '';
    labelEl.style.background  = '';
  }
}

/**
 * Update the live split hint below the split chips.
 * e.g. "Split 3 ways: €10.17 each"
 * or   "Split 3 ways: €10.17 each — the first person pays 1 cent more"
 */
function updateSplitHint(flatmates) {
  const hintEl = document.getElementById('split-hint');
  const amtRaw = document.getElementById('input-amount').value.trim();
  const amount = parseAmount(amtRaw); // handles decimal comma

  const checkedBoxes = document.querySelectorAll('#split-chips input:checked');
  const n            = checkedBoxes.length;

  if (!n || isNaN(amount) || amount <= 0) {
    hintEl.textContent = '';
    return;
  }

  const totalCents = Math.round(amount * 100);
  const base       = Math.floor(totalCents / n);
  const remainder  = totalCents - base * n;

  const baseStr = formatCents(base);

  if (remainder === 0) {
    // Divides evenly — no extra text
    hintEl.textContent = `Split ${n} way${n === 1 ? '' : 's'}: ${baseStr} each`;
  } else if (remainder === 1) {
    hintEl.textContent =
      `Split ${n} way${n === 1 ? '' : 's'}: ${baseStr} each, ` +
      `the first person pays 1 cent more`;
  } else {
    // remainder is 2…n-1
    hintEl.textContent =
      `Split ${n} way${n === 1 ? '' : 's'}: ${baseStr} each, ` +
      `the first ${remainder} people pay 1 cent more`;
  }
}

/** Return currently selected paid-by id (from radio chips), or null. */
function getSelectedPaidBy() {
  const checked = document.querySelector('#paid-by-chips input[type="radio"]:checked');
  return checked ? parseInt(checked.value, 10) : null;
}

/** Return array of currently checked split ids. */
function getSelectedSplitIds() {
  return Array.from(
    document.querySelectorAll('#split-chips input[type="checkbox"]:checked')
  ).map(cb => parseInt(cb.value, 10));
}

// ── 8. Render: flatmate chips ─────────────────────────────────────────────────

/**
 * Render the flatmate chip list in the Flatmates section (read-only chips).
 */
function renderFlatmateChips(flatmates) {
  const container = document.getElementById('flatmate-chip-list');
  const emptyEl   = document.getElementById('flatmate-chip-empty');
  const countEl   = document.getElementById('flatmate-count');

  container.innerHTML = '';

  if (flatmates.length === 0) {
    if (emptyEl) emptyEl.hidden = false;
    countEl.textContent = '';
    return;
  }

  // Remove the static empty-state paragraph if it's still in the DOM
  if (emptyEl) emptyEl.hidden = true;

  for (const f of flatmates) {
    const c     = personColour(f.id);
    const chip  = document.createElement('span');
    chip.className = 'chip chip-checked';
    chip.style.borderColor = c.border;
    chip.style.background  = c.tint;

    const badge = makeBadge(f);
    chip.appendChild(badge);
    chip.appendChild(document.createTextNode(` ${f.name}`));
    container.appendChild(chip);
  }

  countEl.textContent =
    `${flatmates.length} flatmate${flatmates.length === 1 ? '' : 's'}`;
}

// ── 9. Event handlers ─────────────────────────────────────────────────────────

/**
 * Submit handler: add flatmate form.
 */
async function onAddFlatmate(event) {
  event.preventDefault();
  const input   = document.getElementById('input-flatmate-name');
  const errorEl = document.getElementById('error-flatmate');

  // Clear any previous error
  setError(errorEl, '');

  const name = input.value.trim();
  if (!name) return;

  try {
    await apiAddFlatmate(name);
    input.value = '';
    await refreshAll();
  } catch (err) {
    // Friendly duplicate message
    const msg = err.message.includes('already exists') || err.message === 'dup'
      ? `There's already a flatmate called ${name}.`
      : err.message;
    setError(errorEl, msg);
  }
}

/**
 * Submit handler: add expense form.
 */
async function onAddExpense(event) {
  event.preventDefault();
  const errorEl   = document.getElementById('error-expense');
  const successEl = document.getElementById('success-expense');

  setError(errorEl, '');
  successEl.hidden = true;

  const description = document.getElementById('input-description').value.trim();
  const amtRaw      = document.getElementById('input-amount').value.trim();
  const amount      = parseAmount(amtRaw); // handles decimal comma, validates format
  const paid_by     = getSelectedPaidBy();
  const split_among = getSelectedSplitIds();

  // Client-side guards for immediate feedback
  if (!description) {
    return setError(errorEl, 'Please enter a description.');
  }
  if (isNaN(amount) || amount <= 0) {
    return setError(errorEl, 'Enter an amount like 12.50');
  }
  if (!paid_by) {
    return setError(errorEl, 'Please select who paid.');
  }
  if (split_among.length === 0) {
    return setError(errorEl, 'Select at least one person to split the expense.');
  }

  try {
    await apiAddExpense(description, amount, paid_by, split_among);

    // Clear the description and amount; keep the paid-by and split selections
    document.getElementById('input-description').value = '';
    document.getElementById('input-amount').value      = '';
    document.getElementById('split-hint').textContent  = '';

    // Show brief success message for 3 seconds
    successEl.textContent = `Added ${description}, ${formatCents(Math.round(amount * 100))}`;
    successEl.hidden = false;
    setTimeout(() => { successEl.hidden = true; }, 3000);

    await refreshAll();
  } catch (err) {
    setError(errorEl, err.message);
  }
}

/**
 * Click handler delegated from the expense ledger.
 * Looks for a .btn-delete-text with data-id.
 * Asks for confirmation before deleting.
 */
async function onDeleteExpense(event) {
  const btn = event.target.closest('.btn-delete-text');
  if (!btn) return;

  const id   = parseInt(btn.dataset.id, 10);
  const desc = btn.dataset.desc;
  const amt  = btn.dataset.amt;

  // Confirm dialog with the brief's exact format: "Delete Pizza (€30.50)?"
  if (!confirm(`Delete ${desc} (${amt})?`)) return;

  btn.disabled = true;
  try {
    await apiDeleteExpense(id);
    await refreshAll();
  } catch (err) {
    btn.disabled = false;
    alert(`Could not delete: ${err.message}`);
  }
}

/** Show or clear an error paragraph. */
function setError(el, message) {
  if (message) {
    el.textContent = message;
    el.hidden = false;
  } else {
    el.hidden = true;
    el.textContent = '';
  }
}

// ── 10. refreshAll ────────────────────────────────────────────────────────────

/**
 * Fetch everything from the API and re-render the whole page.
 * All three requests are independent so they fire in parallel.
 */
async function refreshAll() {
  const [flatmates, expenses, { balances, settlements }] = await Promise.all([
    apiFlatmates(),
    apiExpenses(),
    apiBalances(),
  ]);

  renderSettleBand(settlements, flatmates);
  renderBalances(balances);
  renderExpenses(expenses);
  renderFormChips(flatmates);
  renderFlatmateChips(flatmates);
}

// ── 11. Bootstrap ─────────────────────────────────────────────────────────────

// Form submit handlers
document.getElementById('form-flatmate').addEventListener('submit', onAddFlatmate);
document.getElementById('form-expense').addEventListener('submit', onAddExpense);

// Delegate delete clicks on the stable ledger parent
// (innerHTML is replaced on each render, so we cannot attach to individual rows)
document.getElementById('expense-ledger').addEventListener('click', onDeleteExpense);

// Update the split hint whenever the amount field changes
document.getElementById('input-amount').addEventListener('input', () => {
  // We need flatmates to compute the hint; re-read from the live chips
  // (no need to fetch — the chips already reflect the current state)
  const fakeList = Array.from(
    document.querySelectorAll('#split-chips input')
  ).map(cb => ({ id: parseInt(cb.value, 10), name: '' }));
  updateSplitHint(fakeList);
});

// Initial page load
refreshAll();
