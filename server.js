/**
 * server.js — Express application and all API route handlers
 *
 * Start with:  npm start  (runs `node server.js`)
 * Server listens on http://localhost:3001 by default.
 * Override with the PORT environment variable.
 *
 * Routes:
 *   GET    /api/flatmates
 *   POST   /api/flatmates
 *   GET    /api/expenses
 *   POST   /api/expenses
 *   DELETE /api/expenses/:id
 *   GET    /api/balances
 */

'use strict';

const express = require('express');
const path    = require('node:path');
const db      = require('./db');

const app  = express();
const PORT = process.env.PORT || 3001;

// ── Middleware ────────────────────────────────────────────────────────────────

// Parse incoming JSON request bodies (needed for POST routes)
app.use(express.json());

// Serve everything in public/ as static files (HTML, CSS, JS)
app.use(express.static(path.join(__dirname, 'public')));

// ── Flatmate routes ───────────────────────────────────────────────────────────

/**
 * GET /api/flatmates
 * Returns all flatmates sorted by name.
 * Response: [ { id, name }, … ]
 */
app.get('/api/flatmates', (req, res) => {
  const flatmates = db.getAllFlatmates();
  res.json(flatmates);
});

/**
 * POST /api/flatmates
 * Body: { "name": "Alice" }
 * Creates a new flatmate and returns it.
 * Response: { id, name }
 */
app.post('/api/flatmates', (req, res) => {
  const { name } = req.body;

  // Basic validation
  if (!name || typeof name !== 'string' || name.trim() === '') {
    return res.status(400).json({ error: 'name is required' });
  }

  try {
    const flatmate = db.createFlatmate(name.trim());
    res.status(201).json(flatmate);
  } catch (err) {
    // SQLite UNIQUE constraint on name
    if (err.message && err.message.includes('UNIQUE')) {
      return res.status(409).json({ error: 'A flatmate with that name already exists' });
    }
    throw err; // unexpected — let the error handler deal with it
  }
});

// ── Expense routes ────────────────────────────────────────────────────────────

/**
 * GET /api/expenses
 * Returns all expenses, newest first, each with payer name and split list.
 * Response: [ { id, description, amount_cents, paid_by, paid_by_name,
 *               created_at, splits: [ { flatmate_id, share_cents, name } ] }, … ]
 */
app.get('/api/expenses', (req, res) => {
  const expenses = db.getAllExpenses();
  res.json(expenses);
});

/**
 * POST /api/expenses
 * Body: {
 *   "description": "Groceries",
 *   "amount": 30.50,          ← euros (float); we convert to cents internally
 *   "paid_by": 1,             ← flatmate id
 *   "split_among": [1, 2, 3]  ← array of flatmate ids
 * }
 * Creates the expense + split rows, then returns the new expense.
 */
app.post('/api/expenses', (req, res) => {
  const { description, amount, paid_by, split_among } = req.body;

  // ── Validation ──────────────────────────────────────────────────────────────
  if (!description || typeof description !== 'string' || description.trim() === '') {
    return res.status(400).json({ error: 'description is required' });
  }
  if (typeof amount !== 'number' || amount <= 0) {
    return res.status(400).json({ error: 'amount must be a positive number' });
  }
  if (!Number.isInteger(paid_by) || paid_by < 1) {
    return res.status(400).json({ error: 'paid_by must be a valid flatmate id' });
  }
  if (!Array.isArray(split_among) || split_among.length === 0) {
    return res.status(400).json({ error: 'split_among must be a non-empty array of flatmate ids' });
  }
  if (split_among.some(id => !Number.isInteger(id) || id < 1)) {
    return res.status(400).json({ error: 'split_among must contain valid flatmate ids' });
  }
  // Reject duplicate flatmate ids in the split list
  if (new Set(split_among).size !== split_among.length) {
    return res.status(400).json({ error: 'split_among must not contain duplicate ids' });
  }

  // ── Convert euros → cents (round to nearest cent) ──────────────────────────
  // Math.round avoids issues like 30.50 * 100 = 3049.9999…
  const amountCents = Math.round(amount * 100);

  // Reject amounts that round to zero (e.g. 0.001)
  if (amountCents === 0) {
    return res.status(400).json({ error: 'amount rounds to 0 cents — use a larger value' });
  }

  try {
    const expense = db.createExpense(
      description.trim(),
      amountCents,
      paid_by,
      split_among
    );
    res.status(201).json(expense);
  } catch (err) {
    // Foreign-key violation means a flatmate id doesn't exist
    if (err.message && err.message.includes('FOREIGN KEY')) {
      return res.status(400).json({ error: 'One or more flatmate ids do not exist' });
    }
    throw err;
  }
});

/**
 * DELETE /api/expenses/:id
 * Removes an expense and all its splits (ON DELETE CASCADE).
 * Response: 204 No Content on success, 404 if not found.
 */
app.delete('/api/expenses/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) {
    return res.status(400).json({ error: 'id must be an integer' });
  }

  const deleted = db.deleteExpense(id);
  if (!deleted) {
    return res.status(404).json({ error: 'Expense not found' });
  }
  res.status(204).send();
});

// ── Balance route ─────────────────────────────────────────────────────────────

/**
 * GET /api/balances
 *
 * Returns:
 * {
 *   balances: [ { id, name, balance_cents }, … ],
 *   settlements: [ { from, to, amount_cents }, … ]
 * }
 *
 * balance_cents > 0 → this person is owed money
 * balance_cents < 0 → this person owes money
 *
 * settlements is the minimal list of transfers that zeroes all balances.
 */
app.get('/api/balances', (req, res) => {
  const balances = db.getBalances();
  const settlements = computeSettlements(balances);
  res.json({ balances, settlements });
});

// ── Settlement calculation ────────────────────────────────────────────────────

/**
 * computeSettlements(balances)
 *
 * Given an array of { id, name, balance_cents }, returns the minimum list of
 * money transfers that brings every balance to zero.
 *
 * Algorithm — greedy two-pointer:
 *   1. Split into debtors (balance < 0) and creditors (balance > 0).
 *   2. Sort debtors by balance ascending (most negative first).
 *      Sort creditors by balance descending (most positive first).
 *   3. Repeatedly match the largest debtor with the largest creditor:
 *        transfer = min(|debtor.balance|, creditor.balance)
 *        record the transfer
 *        subtract from both; remove any party whose balance has reached 0
 *   4. Stop when all balances are zero.
 *
 * This produces at most n−1 transfers for n people (theoretical minimum).
 */
function computeSettlements(balances) {
  // Work on a mutable copy so we don't mutate the original objects
  const debtors   = balances
    .filter(b => b.balance_cents < 0)
    .map(b => ({ ...b }))
    .sort((a, b) => a.balance_cents - b.balance_cents); // most negative first

  const creditors = balances
    .filter(b => b.balance_cents > 0)
    .map(b => ({ ...b }))
    .sort((a, b) => b.balance_cents - a.balance_cents); // most positive first

  const transfers = [];

  // Two pointers — one into each sorted list
  let d = 0; // index into debtors
  let c = 0; // index into creditors

  while (d < debtors.length && c < creditors.length) {
    const debtor   = debtors[d];
    const creditor = creditors[c];

    // How much can be settled right now
    const transfer = Math.min(-debtor.balance_cents, creditor.balance_cents);

    transfers.push({
      from:         debtor.name,
      to:           creditor.name,
      amount_cents: transfer,
    });

    // Apply the transfer
    debtor.balance_cents   += transfer; // moves towards 0
    creditor.balance_cents -= transfer; // moves towards 0

    // Advance pointer(s) whose balance has been zeroed
    if (debtor.balance_cents === 0)   d++;
    if (creditor.balance_cents === 0) c++;
  }

  return transfers;
}

// ── Error handler ─────────────────────────────────────────────────────────────

// Catch-all for unexpected errors — logs the stack and returns 500
app.use((err, req, res, _next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Internal server error' });
});

// ── Start ─────────────────────────────────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`Flat expense splitter running at http://localhost:${PORT}`);
});
