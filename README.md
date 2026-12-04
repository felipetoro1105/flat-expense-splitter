# Flat kitty – shared flat expense splitter

Track who paid for what in a shared flat and settle up with as few payments as
possible. Add flatmates, record expenses, and the app tells you exactly who owes
whom and how much.

---

## Features

- Add and list flatmates
- Record an expense: description, amount, who paid, who shares it
- Equal split with correct cent-level rounding (no floating-point drift)
- Per-person balance view with a visual bar chart
- Minimal settlement: the fewest transfers that clear every debt
- Delete any expense; balances update instantly
- Works at any screen size down to 360 px

---

## Requirements

**Node.js 22.13 or newer** — the app uses the built-in `node:sqlite` module
(`DatabaseSync`), which was stabilised in Node 22.13. No native addons to
compile.

---

## Setup and run

```bash
npm install      # installs Express (the only dependency)
npm start        # starts the server on http://localhost:3001
```

Open **http://localhost:3001** in your browser.

To use a different port:

```bash
PORT=8080 npm start
```

---

## How balances and settlement work

### 1. Store amounts as integer cents

Every amount is stored as whole cents (`€12.50` → `1250`). When a split does
not divide evenly the leftover cents go to the first participant(s), so the
shares always sum to exactly the total — no rounding error accumulates.

### 2. Compute each person's net balance

For every row in `expense_splits`:

- **Credit** the payer by `share_cents` (they fronted that portion of cash).
- **Debit** the participant by `share_cents` (they owe that portion).

Summing over all expenses gives each person a net `balance_cents`.
Positive → owed money. Negative → owes money. The sum across all people is
always zero.

### 3. Settle with a greedy two-pointer algorithm

1. Split everyone into **debtors** (balance < 0) and **creditors** (balance > 0).
2. Sort debtors by balance ascending (most negative first); creditors descending.
3. Repeatedly match the largest debtor with the largest creditor:
   - `transfer = min(|debtor.balance|, creditor.balance)`
   - Record "debtor pays creditor `transfer`".
   - Reduce both balances by `transfer`; remove anyone who reaches zero.
4. Repeat until all balances are zero.

This produces at most *n − 1* transfers for *n* people — the theoretical
minimum.

---

## REST API

| Method   | Path                  | Description                                              |
|----------|-----------------------|----------------------------------------------------------|
| `GET`    | `/api/flatmates`      | List all flatmates                                       |
| `POST`   | `/api/flatmates`      | Add a flatmate `{ name }`                               |
| `GET`    | `/api/expenses`       | List all expenses with payer name and split members      |
| `POST`   | `/api/expenses`       | Add an expense `{ description, amount, paid_by, split_among }` |
| `DELETE` | `/api/expenses/:id`   | Delete an expense and its splits                         |
| `GET`    | `/api/balances`       | Per-person balances and minimal settlement transfers     |

All responses are JSON. Errors return `{ "error": "message" }` with an
appropriate HTTP status code.

---

## Project structure

```
flat-expense-splitter/
├── server.js        Express app and all six API route handlers
├── db.js            SQLite setup (node:sqlite), schema creation, query helpers
├── package.json     npm metadata; "start" script runs node server.js
├── PLAN.md          Architecture plan and implementation decisions
├── DESIGN.md        Visual design brief (Flat kitty design system)
├── README.md        This file
└── public/
    ├── index.html   Single-page HTML structure
    ├── style.css    Design-system CSS (tokens, layout, components)
    └── app.js       Vanilla JS: fetch wrappers, DOM rendering, event handlers
```

The database file `data/expenses.db` is created automatically on first run and
is not committed to version control.

---

Built with **IBM Bob**. See [`PLAN.md`](PLAN.md) for the architecture decisions
and [`DESIGN.md`](DESIGN.md) for the visual design brief.
