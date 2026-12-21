// PowerPay — Electricity Consumer & Billing Management System
// A small Express server: serves the web page and runs SQL against MySQL.
// Start with:  npm start   (database settings are read from .env)

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const mysql = require('mysql2/promise');

const db = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER || 'eb_app',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'electricity_billing',
  dateStrings: true,             // dates come back as 'YYYY-MM-DD' text
  decimalNumbers: true,          // DECIMAL comes back as a number
  allowPublicKeyRetrieval: true, // needed by MySQL 8's default login on a local server
});

const app = express();
app.use(express.json());

// The web page (only these three files are served, never the .sql or .env files)
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/style.css', (req, res) => res.sendFile(path.join(__dirname, 'style.css')));
app.get('/script.js', (req, res) => res.sendFile(path.join(__dirname, 'script.js')));

// Run one SQL statement and return its rows
async function sql(query, params = []) {
  const [rows] = await db.query(query, params);
  return rows;
}

// Turn "async (req) => data" into a route that sends JSON, or the error message
const route = fn => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (err) {
    console.error(err.sqlMessage || err.message);
    // A few MySQL constraint errors get a plainer message
    let message = err.sqlMessage || err.message;
    if (err.code === 'ER_DUP_ENTRY') message = 'That value is already used: ' + message.split("'")[1];
    if (err.code === 'ER_CHECK_CONSTRAINT_VIOLATED') message = 'Invalid value (rule ' + message.split("'")[1] + ')';
    if (err.code === 'ER_NO_REFERENCED_ROW_2') message = 'The selected record does not exist';
    res.status(400).json({ error: message });
  }
};

// ---------------------------------------------------------------- Login
// Two fixed demo accounts. There is no consumer login: only office users sign in.
//   admin - everything
//   staff - meter readings, payments and complaints (cannot add consumers/connections or mark overdue)
const USERS = {
  admin: { password: 'admin', role: 'admin' },
  staff: { password: 'staff', role: 'staff' },
};
const sessions = new Map(); // token -> { username, role }. Cleared when the server restarts.

app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  const user = USERS[username];
  if (!user || user.password !== password) return res.status(401).json({ error: 'Wrong username or password' });
  const token = crypto.randomUUID();
  sessions.set(token, { username, role: user.role });
  res.json({ token, username, role: user.role });
});

// Every other /api request needs a valid token in the header "Authorization: Bearer <token>"
app.use('/api', (req, res, next) => {
  const token = (req.get('Authorization') || '').replace('Bearer ', '');
  req.user = sessions.get(token);
  if (!req.user) return res.status(401).json({ error: 'Please log in' });
  next();
});

app.post('/api/logout', (req, res) => {
  sessions.delete((req.get('Authorization') || '').replace('Bearer ', ''));
  res.json({ ok: true });
});

app.get('/api/me', (req, res) => res.json(req.user));

// Put in front of a route that only the admin may use
const adminOnly = (req, res, next) =>
  req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Only the admin can do this' });

// ---------------------------------------------------------------- Dashboard
app.get('/api/dashboard', route(async () => {
  const [totals] = await sql(`
    SELECT (SELECT COUNT(*) FROM Consumer)                                AS consumers,
           (SELECT COUNT(*) FROM \`Connection\` WHERE status = 'active')   AS active_connections,
           (SELECT COUNT(*) FROM Bill WHERE status <> 'paid')             AS unpaid_bills,
           (SELECT COALESCE(SUM(outstanding), 0) FROM v_bill_details)     AS outstanding,
           (SELECT COUNT(*) FROM Complaint WHERE status <> 'resolved')    AS open_complaints`);
  const monthly = await sql(`
    SELECT DATE_FORMAT(bill_date, '%Y-%m') AS month, COUNT(*) AS bills,
           SUM(total_amount) AS billed, SUM(paid) AS collected
      FROM v_bill_details GROUP BY month ORDER BY month`);
  const defaulters = await sql('SELECT * FROM v_defaulters ORDER BY total_outstanding DESC');
  return { totals, monthly, defaulters };
}));

// Unpaid bills past their due date become overdue with a Rs 50 late fee (added once,
// because only 'unpaid' bills are changed)
app.post('/api/mark-overdue', adminOnly, route(async () => {
  const r = await sql(`
    UPDATE Bill
       SET status = 'overdue', late_fee = 50, total_amount = total_amount + 50
     WHERE status = 'unpaid' AND due_date < CURDATE()`);
  return { count: r.affectedRows };
}));

// ---------------------------------------------------------------- Dropdown lists
app.get('/api/lists', route(async () => ({
  areas: await sql('SELECT area_id, name FROM Area ORDER BY name'),
  types: await sql('SELECT type_id, name FROM ConnectionType ORDER BY type_id'),
  consumers: await sql('SELECT consumer_id, name FROM Consumer ORDER BY name'),
  employees: await sql("SELECT emp_id, name, role FROM Employee WHERE role <> 'admin' ORDER BY name"),
  connections: await sql(`
    SELECT c.connection_id, c.meter_no, cn.name AS consumer_name,
           (SELECT curr_reading FROM MeterReading m WHERE m.connection_id = c.connection_id
             ORDER BY reading_date DESC LIMIT 1) AS last_reading
      FROM \`Connection\` c JOIN Consumer cn ON cn.consumer_id = c.consumer_id
     WHERE c.status = 'active' ORDER BY c.connection_id`),
})));

// ---------------------------------------------------------------- Consumers & connections
app.get('/api/consumers', route(() => sql(`
  SELECT cn.consumer_id, cn.name, cn.phone, cn.email, a.name AS area,
         COUNT(c.connection_id) AS connections
    FROM Consumer cn
    JOIN Area a ON a.area_id = cn.area_id
    LEFT JOIN \`Connection\` c ON c.consumer_id = cn.consumer_id
   GROUP BY cn.consumer_id, cn.name, cn.phone, cn.email, a.name
   ORDER BY cn.consumer_id`)));

app.post('/api/consumers', adminOnly, route(async req => {
  const { name, address, phone, email, area_id } = req.body;
  const r = await sql('INSERT INTO Consumer (name, address, phone, email, area_id) VALUES (?, ?, ?, ?, ?)',
    [name, address, phone || null, email || null, area_id]);
  return { consumer_id: r.insertId };
}));

app.get('/api/connections', route(() => sql(`
  SELECT c.connection_id, c.meter_no, cn.name AS consumer_name, ct.name AS type,
         c.sanctioned_load, c.status
    FROM \`Connection\` c
    JOIN Consumer cn       ON cn.consumer_id = c.consumer_id
    JOIN ConnectionType ct ON ct.type_id = c.type_id
   ORDER BY c.connection_id`)));

app.post('/api/connections', adminOnly, route(async req => {
  const { consumer_id, type_id, meter_no, sanctioned_load } = req.body;
  const r = await sql('INSERT INTO `Connection` (consumer_id, type_id, meter_no, sanctioned_load) VALUES (?, ?, ?, ?)',
    [consumer_id, type_id, meter_no, sanctioned_load]);
  return { connection_id: r.insertId };
}));

// ---------------------------------------------------------------- Meter readings
app.get('/api/readings', route(() => sql(`
  SELECT m.reading_id, m.reading_date, c.meter_no, cn.name AS consumer_name,
         m.prev_reading, m.curr_reading, m.curr_reading - m.prev_reading AS units, b.bill_id
    FROM MeterReading m
    JOIN \`Connection\` c ON c.connection_id = m.connection_id
    JOIN Consumer cn    ON cn.consumer_id = c.consumer_id
    LEFT JOIN Bill b    ON b.reading_id = m.reading_id
   ORDER BY m.reading_date DESC, m.reading_id DESC
   LIMIT 100`)));

// Inserting a reading fires the trigger trg_create_bill, which creates the bill
app.post('/api/readings', route(async req => {
  const { connection_id, reading_date, curr_reading } = req.body;
  const [conn] = await sql('SELECT status FROM `Connection` WHERE connection_id = ?', [connection_id]);
  if (!conn) throw new Error('Connection not found');
  if (conn.status !== 'active') throw new Error('Cannot add a reading to a disconnected connection');

  const [last] = await sql(
    'SELECT curr_reading, reading_date FROM MeterReading WHERE connection_id = ? ORDER BY reading_date DESC LIMIT 1',
    [connection_id]);
  const prev = last ? last.curr_reading : 0;
  if (Number(curr_reading) < prev) throw new Error(`Current reading cannot be less than the previous reading (${prev})`);
  if (last && reading_date <= last.reading_date) throw new Error(`Reading date must be after the last reading (${last.reading_date})`);
  const r = await sql(
    'INSERT INTO MeterReading (connection_id, reading_date, prev_reading, curr_reading) VALUES (?, ?, ?, ?)',
    [connection_id, reading_date, prev, curr_reading]);
  const [bill] = await sql('SELECT bill_id, total_amount FROM Bill WHERE reading_id = ?', [r.insertId]);
  return bill;
}));

// ---------------------------------------------------------------- Bills
app.get('/api/bills', route(req => req.query.status
  ? sql('SELECT * FROM v_bill_details WHERE status = ? ORDER BY bill_id DESC', [req.query.status])
  : sql('SELECT * FROM v_bill_details ORDER BY bill_id DESC')));

app.get('/api/bills/:id', route(async req => {
  const [bill] = await sql(`
    SELECT d.*, cn.address, cn.phone
      FROM v_bill_details d JOIN Consumer cn ON cn.consumer_id = d.consumer_id
     WHERE d.bill_id = ?`, [req.params.id]);
  if (!bill) throw new Error('No bill with that number');
  bill.payments = await sql('SELECT * FROM Payment WHERE bill_id = ? ORDER BY payment_date', [bill.bill_id]);
  return bill;
}));

// ---------------------------------------------------------------- Payments
app.get('/api/payments', route(() => sql(`
  SELECT p.payment_id, p.payment_date, p.bill_id, d.consumer_name, p.mode, p.txn_ref, p.amount
    FROM Payment p JOIN v_bill_details d ON d.bill_id = p.bill_id
   ORDER BY p.payment_date DESC`)));

// Check the payment, then insert it. The trigger trg_mark_paid marks the bill paid when fully covered.
app.post('/api/payments', route(async req => {
  const { bill_id, mode } = req.body;
  const amount = Number(req.body.amount);
  const txn_ref = mode === 'cash' ? null : (req.body.txn_ref || '').trim();

  const [bill] = await sql('SELECT status, outstanding FROM v_bill_details WHERE bill_id = ?', [bill_id]);
  if (!bill) throw new Error('Bill not found');
  if (bill.status === 'paid') throw new Error('This bill is already paid');
  if (!(amount > 0)) throw new Error('Payment amount must be greater than zero');
  if (amount > bill.outstanding) throw new Error(`Payment exceeds the outstanding amount (${bill.outstanding})`);
  if (mode !== 'cash' && !txn_ref) throw new Error('A transaction reference is required for non-cash payments');

  const r = await sql('INSERT INTO Payment (bill_id, amount, mode, txn_ref) VALUES (?, ?, ?, ?)',
    [bill_id, amount, mode, txn_ref]);
  return { payment_id: r.insertId };
}));

// ---------------------------------------------------------------- Complaints
app.get('/api/complaints', route(() => sql(`
  SELECT cp.complaint_id, cp.created_at, cn.name AS consumer_name, cp.category,
         cp.description, e.name AS assigned_to, cp.status
    FROM Complaint cp
    JOIN Consumer cn     ON cn.consumer_id = cp.consumer_id
    LEFT JOIN Employee e ON e.emp_id = cp.emp_id
   ORDER BY FIELD(cp.status, 'open', 'in_progress', 'resolved'), cp.created_at DESC`)));

app.post('/api/complaints', route(async req => {
  const { consumer_id, category, description } = req.body;
  const r = await sql('INSERT INTO Complaint (consumer_id, category, description) VALUES (?, ?, ?)',
    [consumer_id, category, description]);
  return { complaint_id: r.insertId };
}));

// Assign an employee and/or change the status (the "Handles" relationship)
app.post('/api/complaints/:id', route(async req => {
  const [c] = await sql('SELECT emp_id, status FROM Complaint WHERE complaint_id = ?', [req.params.id]);
  if (!c) throw new Error('Complaint not found');
  if (c.status === 'resolved') throw new Error('This complaint is already resolved');

  const emp_id = req.body.emp_id || c.emp_id;
  // Assigning someone to an open complaint moves it to in_progress, unless a status is chosen
  let status = req.body.status || c.status;
  if (!req.body.status && req.body.emp_id && c.status === 'open') status = 'in_progress';
  if (status !== 'open' && !emp_id) throw new Error('Assign an employee before changing the status');

  await sql('UPDATE Complaint SET emp_id = ?, status = ? WHERE complaint_id = ?', [emp_id, status, req.params.id]);
  return { ok: true };
}));

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, () => console.log(`PowerPay running at http://localhost:${PORT}`));
