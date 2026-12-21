# PowerPay — Electricity Consumer & Billing Management System

DBMS project: a MySQL database for electricity consumers, connections, meter readings,
slab-wise billing, payments and complaints, with a small plain HTML/CSS/JavaScript web app on top.

## Tech stack

| Layer    | What                                                                  |
|----------|-----------------------------------------------------------------------|
| Database | MySQL 8 (relational DBMS, InnoDB storage engine)                      |
| Database language | SQL, MySQL dialect (see below)                               |
| Backend  | Node.js + Express (`server.js`), `mysql2`                             |
| Frontend | `index.html`, `style.css`, `script.js`: plain HTML, CSS and JavaScript, no libraries |

A browser cannot talk to MySQL directly, so `server.js` sits between the page and the database:
each page asks it for data, and it runs the SQL.

## Database language

All database work is written in **SQL** (Structured Query Language), using **MySQL 8's dialect**.
The SQL used falls into these sublanguages:

| Sublanguage | Statements used | File |
|-------------|-----------------|------|
| **DDL**: Data Definition Language | `CREATE DATABASE`, `CREATE TABLE` (with PRIMARY KEY, FOREIGN KEY, UNIQUE, CHECK), `CREATE VIEW`, `DROP` | `schema.sql`, `queries.sql` |
| **DML**: Data Manipulation Language | `INSERT`, `UPDATE` | `data.sql`, `triggers.sql`, `server.js` |
| **DQL**: Data Query Language | `SELECT` with `WHERE`, `ORDER BY`, `LIKE`, `BETWEEN`, `IN`, aggregates, `GROUP BY`/`HAVING`, INNER / LEFT OUTER / RIGHT OUTER / NATURAL / self joins, subqueries, `UNION` | `queries.sql` |
| **DCL**: Data Control Language | `CREATE USER`, `GRANT` | `user.sql` |
| **TCL**: Transaction Control Language | `START TRANSACTION`, `COMMIT` | `data.sql` |
| **Triggers** | `CREATE TRIGGER ... AFTER INSERT ... FOR EACH ROW BEGIN ... END` | `triggers.sql` |

## Files

| File             | Contents |
|------------------|----------|
| `schema.sql`     | Creates the `electricity_billing` database and its 10 tables (keys, CHECK/UNIQUE constraints) |
| `data.sql`       | Demo data: 5 areas, 20 consumers, 25 connections, 96 readings and bills (Aug–Nov 2026), 79 payments, 15 complaints |
| `triggers.sql`   | 2 triggers: create the bill when a reading is added; mark the bill paid when fully paid |
| `queries.sql`    | 2 views + 30 queries, each written as a question followed by its SQL |
| `user.sql`       | The database user the web app logs in as (`eb_app`) |
| `er-diagram.svg`, `schema-diagram.svg` | ER diagram and table diagram (shown below) |
| `start.bat`      | Double-click to start the app and open it in the browser |
| `server.js`      | The API used by the web page |
| `index.html`, `style.css`, `script.js` | The web page |
| `full-version/`  | Copy of the earlier, larger version (logins, consumer portal, image/PDF download) |

## ER diagram → tables

### ER diagram

![ER diagram](er-diagram.svg)

### Tables (columns, data types, keys)

![Table diagram](schema-diagram.svg)

### How the ER diagram becomes tables

| ER element | Table / implementation |
|------------|------------------------|
| Area, Consumer, Employee, Connection, ConnectionType, TariffSlab, MeterReading, Bill, Payment, Complaint | One table each |
| Consumer *lives in* Area (N:1), Employee *works in* Area (N:1) | `Consumer.area_id`, `Employee.area_id` |
| Consumer *owns* Connection (1:N) | `Connection.consumer_id` |
| Connection *is of type* ConnectionType (N:1) | `Connection.type_id` |
| ConnectionType *has* TariffSlab (1:N) | `TariffSlab.type_id` |
| Connection *records* MeterReading (1:N) | `MeterReading.connection_id` |
| MeterReading *generates* Bill (1:1) | `Bill.reading_id` with `UNIQUE` |
| Bill *paid by* Payment (1:N) | `Payment.bill_id` |
| Consumer *raises* Complaint (1:N), Employee *handles* Complaint (1:N) | `Complaint.consumer_id`, `Complaint.emp_id` (NULL = unassigned) |
| `units` (derived attribute) | Not stored: `curr_reading - prev_reading`, calculated in queries |

## Billing rules

- Energy charge is slab-wise per connection type (domestic 0–100 @ ₹3, 101–200 @ ₹4.50, 201+ @ ₹6, and so on).
- Bill = energy charge + fixed charge (per type) + 5% tax. Bill date = reading date + 1 day, due 15 days later.
- Inserting a meter reading creates its bill automatically (trigger `trg_create_bill`).
- Payments may be partial; the bill becomes `paid` when fully covered (trigger `trg_mark_paid`).
  The app refuses overpaying, paying a paid bill, and readings that go backwards.
- Unpaid bills past the due date become `overdue` with a one-time ₹50 late fee (button on the dashboard,
  which runs one `UPDATE` statement).

## The web app

Only office users log in; there is no consumer login. Two demo accounts:

| Username | Password | Can do |
|----------|----------|--------|
| `admin` | `admin` | Everything |
| `staff` | `staff` | View all pages; enter meter readings, record payments, add and handle complaints. Cannot add consumers or connections, or mark bills overdue |

The accounts are fixed in `server.js`. After login, the server gives the page a token, which it sends with every request.
The server checks the token and the role for every action, so hiding a button is not the only protection.
Restarting the server logs everyone out.

Six tabs:

| Tab | What it does | SQL behind it |
|-----|--------------|---------------|
| Dashboard | Totals, billed vs collected per month, defaulters, "check for overdue bills" | Views, aggregates, `UPDATE` |
| Consumers | List and add consumers and connections | `INSERT` with CHECK/UNIQUE/foreign keys |
| Meter readings | Enter a reading; its bill is created at once | `INSERT` + trigger `trg_create_bill` |
| Bills | List with status filter; open any bill by number; print or save as PDF | `v_bill_details` view |
| Payments | Record full or partial payments | `INSERT` + trigger `trg_mark_paid` |
| Complaints | Add complaints, assign to staff, change status | `INSERT`, `UPDATE` |

Errors (for example overpaying a bill, or a duplicate phone number) are shown at the top of the page.
To save a bill as PDF, click **Print / Save as PDF** and pick "Save as PDF" as the printer.

## Setup

You need MySQL 8.0.16 or newer and Node.js 22 or newer.

**1. Create the database** (in this folder, as root or another admin account):

```powershell
Get-Content schema.sql, data.sql, triggers.sql, queries.sql, user.sql | & "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u root -p
```

Or run the five files in that order from MySQL Workbench. The order matters: `data.sql` must run before
`triggers.sql`, because the demo bills are already calculated and the trigger would create them a second time.

**2. Configure the app:** copy `.env.example` to `.env`. If you changed the `eb_app` password in `user.sql`,
put the same one in `.env` (keep the quotes around it).

```powershell
Copy-Item .env.example .env
```

**3. Install and start:**

```powershell
npm install
```

```powershell
npm start
```

Open http://localhost:3000.

**After the first setup**, just double-click **`start.bat`**. It installs the packages if needed, warns if the
MySQL80 service is not running, starts the app and opens the browser. Close its window to stop the app.

## Notes

- The demo bills run up to the November 2026 cycle. When the database is loaded later than the November due date
  (21 Nov 2026), those bills show as past due until you click "Check for overdue bills now" on the dashboard.
- To reset the demo data, run all five files again starting from `schema.sql`.
