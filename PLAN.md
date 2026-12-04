# Flat Expense Splitter — Plan

## Changes from original plan

1. **`node:sqlite`** (built-in, Node 22.13+) replaces `better-sqlite3` — nothing
   to compile, no native addon.
2. **Amounts stored as integer cents** — `€12.50` is stored as `1250`. When a
   split doesn't divide evenly the leftover cents go to the first participant(s)
   so the sum of all shares always equals the total, and balances always sum to
   exactly zero.
3. **`PLAN.md`** saved in the project root (this file).
4. **PORT** defaults to `3001` via `process.env.PORT || 3001` so it can run
   alongside another project on port 3000.
5. **Extra validation** on `POST /api/expenses`: rejects amounts that round to
   0 cents, and rejects duplicate ids in `split_among`.
6. **Frontend** (steps 4, 5, 7) added: `public/index.html`, `public/style.css`,
   `public/app.js`. Amounts shown as `€X.XX`. Page uses a two-column layout:
   forms on the left, expense list + balances on the right.

---

## 1. Features

### Must-have
- Add a flatmate (name)
- Record an expense: who paid, amount, description, which flatmates are involved
- View all expenses in a list
- View each person's running balance (positive = owed money, negative = owes money)
- View the minimal settlement: a list of "X pays Y €Z" transfers that zeroes all balances

### Nice-to-have (cut if time is tight)
- Delete an expense
- Edit an expense
- Currency selector
- Expense categories / tags
- Persistent "group" so multiple flats can use the same server
- Export to CSV

---

## 2. Tech Stack

| Layer | Choice | Why |
|---|---|---|
| Runtime | **Node.js 22.13+** | No install beyond `npm i`; JS end-to-end |
| Server | **Express** | Minimal boilerplate; every line is readable |
| Database | **node:sqlite (DatabaseSync)** | Built-in, zero config, synchronous API, no native compilation |
| Frontend | **Plain HTML + CSS + vanilla JS** | No build step, no framework; every line is explainable |

---

## 3. Folder Structure

```
flat-expense-splitter/
├── package.json          ← "start": "node server.js"
├── PLAN.md               ← This file
├── server.js             ← Express app + all route handlers
├── db.js                 ← SQLite setup and all query helpers
├── public/
│   ├── index.html        ← Single page
│   └── app.js            ← Fetch calls + DOM rendering
└── data/
    └── expenses.db       ← Created automatically at first run (gitignored)
```

---

## 4. Data Model

### `flatmates`
| Field | Type | Notes |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `name` | TEXT NOT NULL UNIQUE | |

### `expenses`
| Field | Type | Notes |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `description` | TEXT NOT NULL | e.g. "Groceries" |
| `amount_cents` | INTEGER NOT NULL | Total amount in cents (e.g. 1250 = €12.50) |
| `paid_by` | INTEGER FK → flatmates.id | Who actually paid |
| `created_at` | TEXT | ISO timestamp, DEFAULT (datetime('now')) |

### `expense_splits`
| Field | Type | Notes |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `expense_id` | INTEGER FK → expenses.id | |
| `flatmate_id` | INTEGER FK → flatmates.id | One row per person involved |
| `share_cents` | INTEGER NOT NULL | This person's exact share in cents |

Storing `share_cents` on each split row means the rounding is resolved at write
time. The first participant(s) absorb any leftover cents, so the sum of all
`share_cents` for an expense always equals `amount_cents`.

---

## 5. REST API Endpoints

| Method | Path | Body | Description |
|---|---|---|---|
| `GET` | `/api/flatmates` | — | List all flatmates |
| `POST` | `/api/flatmates` | `{ name }` | Add a flatmate |
| `GET` | `/api/expenses` | — | List all expenses with payer name + split members |
| `POST` | `/api/expenses` | `{ description, amount, paid_by, split_among: [id,…] }` | Add an expense |
| `DELETE` | `/api/expenses/:id` | — | Remove an expense and its splits |
| `GET` | `/api/balances` | — | Per-person balance (cents) + minimal settlement transfers |

---

## 6. Balance & Settlement Calculation — Step by Step

### Step 1 — Compute each person's net balance

For every split row:
- The payer is **credited** `amount_cents` (they fronted the cash).
- Each participant is **debited** their `share_cents`.

```
balance[paid_by]      += amount_cents
balance[flatmate_id]  -= share_cents
```

### Step 2 — Separate into creditors and debtors

- **Creditors**: balance > 0 (the flat owes them money)
- **Debtors**: balance < 0 (they owe the flat money)

### Step 3 — Greedy two-pointer settlement

Sort creditors descending, debtors ascending (by absolute value).
Match the largest debtor with the largest creditor each iteration:

```
while debtors and creditors remain:
    transfer = min(|debtor.balance|, creditor.balance)
    record: debtor pays creditor `transfer`
    debtor.balance  += transfer
    creditor.balance -= transfer
    remove any party whose balance has reached 0
```

Produces at most `n − 1` transfers for `n` people — the theoretical minimum.

---

## 7. Implementation Steps (in order)

1. `npm init` + install `express`; add `"start": "node server.js"` to `package.json`
2. `db.js` — open/create SQLite file with `DatabaseSync`, create tables, export helpers
3. `server.js` — Express app, static serving, all 6 routes, balance + settlement logic
4. `public/index.html` — three sections: add flatmate, add expense, list + balances
5. `public/app.js` — fetch wrappers, DOM rendering, re-render on every mutation
6. End-to-end smoke test: 3 flatmates, 2–3 expenses, verify balances sum to zero
7. Polish: delete button, CSS, empty states
