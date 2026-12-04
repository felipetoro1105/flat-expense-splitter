/**
 * db.js — Database setup and query helpers
 *
 * Uses Node's built-in node:sqlite module (requires Node 22.13+).
 * DatabaseSync is synchronous, so no async/await is needed anywhere.
 *
 * All monetary amounts are stored as INTEGER CENTS to avoid floating-point
 * rounding errors (e.g. €12.50 → 1250 cents).
 */

'use strict';

const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');

// Make sure the data/ directory exists before opening the file
const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir);
}

// Open (or create) the SQLite database file
const db = new DatabaseSync(path.join(dataDir, 'expenses.db'));

// ── Schema ────────────────────────────────────────────────────────────────────

// People living in the flat
db.exec(`
  CREATE TABLE IF NOT EXISTS flatmates (
    id   INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT    NOT NULL UNIQUE
  )
`);

// A single expense (e.g. "Groceries, €30, paid by Alice")
db.exec(`
  CREATE TABLE IF NOT EXISTS expenses (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    description  TEXT    NOT NULL,
    amount_cents INTEGER NOT NULL,          -- total in cents, e.g. 3000 = €30.00
    paid_by      INTEGER NOT NULL REFERENCES flatmates(id),
    created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
  )
`);

// One row per person involved in an expense.
// share_cents is computed at write-time so the sum always equals amount_cents.
db.exec(`
  CREATE TABLE IF NOT EXISTS expense_splits (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    expense_id  INTEGER NOT NULL REFERENCES expenses(id)   ON DELETE CASCADE,
    flatmate_id INTEGER NOT NULL REFERENCES flatmates(id),
    share_cents INTEGER NOT NULL   -- this person's exact share in cents
  )
`);

// ── Flatmate helpers ──────────────────────────────────────────────────────────

/** Return all flatmates as an array of { id, name }. */
function getAllFlatmates() {
  return db.prepare('SELECT id, name FROM flatmates ORDER BY name').all();
}

/** Insert a new flatmate. Returns the newly created row. */
function createFlatmate(name) {
  const stmt = db.prepare('INSERT INTO flatmates (name) VALUES (?)');
  const result = stmt.run(name);
  return { id: Number(result.lastInsertRowid), name };
}

// ── Expense helpers ───────────────────────────────────────────────────────────

/**
 * Return all expenses, each with payer name and an array of split members.
 * We fetch expenses first, then attach the split details in JS.
 */
function getAllExpenses() {
  // All expenses with the payer's name
  const expenses = db.prepare(`
    SELECT e.id, e.description, e.amount_cents, e.paid_by, e.created_at,
           f.name AS paid_by_name
    FROM   expenses e
    JOIN   flatmates f ON f.id = e.paid_by
    ORDER  BY e.created_at DESC, e.id DESC
  `).all();

  // For each expense attach the list of split members
  const splitsStmt = db.prepare(`
    SELECT es.flatmate_id, es.share_cents, f.name
    FROM   expense_splits es
    JOIN   flatmates f ON f.id = es.flatmate_id
    WHERE  es.expense_id = ?
  `);

  return expenses.map(exp => ({
    ...exp,
    splits: splitsStmt.all(exp.id),
  }));
}

/**
 * Insert an expense and its splits inside a transaction.
 *
 * @param {string}   description
 * @param {number}   amountCents  - total in cents (integer)
 * @param {number}   paidBy       - flatmate id
 * @param {number[]} splitAmong   - array of flatmate ids
 * @returns {object} the newly created expense row
 */
function createExpense(description, amountCents, paidBy, splitAmong) {
  // ── Rounding: distribute leftover cents to the first participants ──────────
  // Integer division: base share each person gets
  const n = splitAmong.length;
  const baseShare = Math.floor(amountCents / n);
  // Remainder cents (0 to n-1) go to the first `remainder` participants
  const remainder = amountCents - baseShare * n;
  // shares[i] is the exact cents owed by splitAmong[i]
  const shares = splitAmong.map((_, i) => baseShare + (i < remainder ? 1 : 0));

  // Wrap both inserts in a transaction so they succeed or fail together.
  // node:sqlite's DatabaseSync uses plain SQL BEGIN/COMMIT for transactions.
  const insertExpense = db.prepare(`
    INSERT INTO expenses (description, amount_cents, paid_by)
    VALUES (?, ?, ?)
  `);
  const insertSplit = db.prepare(`
    INSERT INTO expense_splits (expense_id, flatmate_id, share_cents)
    VALUES (?, ?, ?)
  `);

  db.exec('BEGIN');
  let expId;
  try {
    const expResult = insertExpense.run(description, amountCents, paidBy);
    expId = Number(expResult.lastInsertRowid);

    for (let i = 0; i < splitAmong.length; i++) {
      insertSplit.run(expId, splitAmong[i], shares[i]);
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  // Return the full row so the API can echo it back
  return db.prepare(`
    SELECT e.id, e.description, e.amount_cents, e.paid_by, e.created_at,
           f.name AS paid_by_name
    FROM   expenses e
    JOIN   flatmates f ON f.id = e.paid_by
    WHERE  e.id = ?
  `).get(expId);
}

/**
 * Delete an expense (splits are removed automatically via ON DELETE CASCADE).
 * Returns true if a row was deleted, false if the id did not exist.
 */
function deleteExpense(id) {
  const result = db.prepare('DELETE FROM expenses WHERE id = ?').run(id);
  return result.changes > 0;
}

// ── Balance helpers ───────────────────────────────────────────────────────────

/**
 * Compute each flatmate's net balance in cents.
 *
 * Logic:
 *   - For each split row the PAYER is credited amount_cents (they paid for
 *     everyone).
 *   - For each split row the PARTICIPANT is debited their share_cents.
 *
 * Returns an array of { id, name, balance_cents } sorted by name.
 * Positive balance_cents → others owe this person money.
 * Negative balance_cents → this person owes money.
 */
function getBalances() {
  // Start with every flatmate at zero
  const flatmates = getAllFlatmates();
  const balMap = {};
  for (const f of flatmates) {
    balMap[f.id] = { id: f.id, name: f.name, balance_cents: 0 };
  }

  // Fetch every split joined with its parent expense
  const rows = db.prepare(`
    SELECT es.flatmate_id,
           es.share_cents,
           e.paid_by,
           e.amount_cents
    FROM   expense_splits es
    JOIN   expenses e ON e.id = es.expense_id
  `).all();

  for (const row of rows) {
    // For each split row: credit the payer (they're owed that share) and debit
    // the participant (they owe that share). Summing over all rows gives each
    // person's net balance across every expense.
    balMap[row.paid_by].balance_cents     += row.share_cents; // payer is owed this share
    balMap[row.flatmate_id].balance_cents -= row.share_cents; // participant owes this share
  }

  return Object.values(balMap).sort((a, b) => a.name.localeCompare(b.name));
}

// ── Exports ───────────────────────────────────────────────────────────────────

module.exports = {
  getAllFlatmates,
  createFlatmate,
  getAllExpenses,
  createExpense,
  deleteExpense,
  getBalances,
};
