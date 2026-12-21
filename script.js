// PowerPay — plain JavaScript for the web page.
// Every page is a function that asks the server for data and draws HTML into <main id="page">.

const page = document.getElementById('page');

// ---------------------------------------------------------------- Helpers

// GET from the server, or POST when data is given. Throws the server's error message.
// The login token is sent with every request. If the server says "not logged in", show the login screen.
async function api(url, data) {
    const headers = { Authorization: 'Bearer ' + (sessionStorage.getItem('token') || '') };
    const options = data
        ? { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
        : { headers };
    const res = await fetch('/api' + url, options);
    const json = await res.json();
    if (res.status === 401 && url !== '/login') showLogin();
    if (!res.ok) throw new Error(json.error);
    return json;
}

// Show a green (ok) or red (error) message at the top of the page
function showMessage(text, isError = false) {
    const box = document.getElementById('message');
    box.textContent = text;
    box.className = isError ? 'error' : 'ok';
    clearTimeout(showMessage.timer);
    showMessage.timer = setTimeout(() => (box.className = ''), 6000);
}

// Make text safe to put inside HTML
function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function money(n) {
    return '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function status(s) {
    return `<span class="status ${s}">${s.replace('_', ' ')}</span>`;
}

function today() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// <option> tags from a list, e.g. options(areas, 'area_id', a => a.name)
function options(list, valueKey, textFn) {
    return list.map(item => `<option value="${item[valueKey]}">${esc(textFn(item))}</option>`).join('');
}

// A table from a list of rows. columns: [ [heading, row => cell HTML, isNumber?], ... ]
function table(columns, rows) {
    if (rows.length === 0) return '<p>Nothing to show.</p>';
    return `<div class="table-wrap"><table>
        <tr>${columns.map(([heading, , isNum]) => `<th class="${isNum ? 'num' : ''}">${heading}</th>`).join('')}</tr>
        ${rows.map(row => `<tr>${columns.map(([, cell, isNum]) => `<td class="${isNum ? 'num' : ''}">${cell(row)}</td>`).join('')}</tr>`).join('')}
    </table></div>`;
}

// The values of a submitted form as an object: { name: value, ... }
function formValues(event) {
    event.preventDefault();
    return Object.fromEntries(new FormData(event.target));
}

// Run a save action: show the result, redraw the page; on error show the message instead
async function save(action, successText) {
    try {
        const result = await action();
        showMessage(typeof successText === 'function' ? successText(result) : successText);
        await showPage(currentPage);
        return result;
    } catch (err) {
        showMessage(err.message, true);
    }
}

// ---------------------------------------------------------------- Pages
const pages = {};

pages.dashboard = async () => {
    const { totals, monthly, defaulters } = await api('/dashboard');
    page.innerHTML = `
        <div class="stats">
            <div class="stat"><span>Consumers</span><b>${totals.consumers}</b></div>
            <div class="stat"><span>Active connections</span><b>${totals.active_connections}</b></div>
            <div class="stat"><span>Unpaid bills</span><b>${totals.unpaid_bills}</b></div>
            <div class="stat"><span>Outstanding amount</span><b>${money(totals.outstanding)}</b></div>
            <div class="stat"><span>Open complaints</span><b>${totals.open_complaints}</b></div>
        </div>
        <div class="box">
            <h2>Billed vs collected per month</h2>
            ${table([
                ['Month', r => r.month],
                ['Bills', r => r.bills, true],
                ['Billed', r => money(r.billed), true],
                ['Collected', r => money(r.collected), true],
                ['Collection %', r => (100 * r.collected / r.billed).toFixed(1) + '%', true],
            ], monthly)}
        </div>
        <div class="box">
            <h2>Defaulters (consumers with overdue bills)</h2>
            <p>Unpaid bills past their due date become overdue with a ₹50 late fee.
               <button class="small admin-only" onclick="markOverdue()">Check for overdue bills now</button></p>
            ${table([
                ['Consumer', r => esc(r.consumer_name)],
                ['Area', r => esc(r.area)],
                ['Overdue bills', r => r.overdue_bills, true],
                ['Oldest due date', r => r.oldest_due_date],
                ['Total due', r => money(r.total_outstanding), true],
            ], defaulters)}
        </div>`;
};

function markOverdue() {
    save(() => api('/mark-overdue', {}), r => `${r.count} bill(s) marked overdue.`);
}

pages.consumers = async () => {
    const [lists, consumers, connections] = await Promise.all([api('/lists'), api('/consumers'), api('/connections')]);
    page.innerHTML = `
        <div class="box staff-only">Only the admin can add consumers and connections.</div>
        <div class="row admin-only">
            <div class="box">
                <h2>Add consumer</h2>
                <form onsubmit="addConsumer(event)">
                    <label>Name <input name="name" required></label>
                    <label>Address <input name="address" required></label>
                    <label>Phone <input name="phone" pattern="[0-9]{10}" title="10 digits"></label>
                    <label>Email <input name="email" type="email"></label>
                    <label>Area <select name="area_id">${options(lists.areas, 'area_id', a => a.name)}</select></label>
                    <button>Add consumer</button>
                </form>
            </div>
            <div class="box">
                <h2>Add connection</h2>
                <form onsubmit="addConnection(event)">
                    <label>Consumer <select name="consumer_id">${options(lists.consumers, 'consumer_id', c => `${c.name} (#${c.consumer_id})`)}</select></label>
                    <label>Type <select name="type_id">${options(lists.types, 'type_id', t => t.name)}</select></label>
                    <label>Meter number <input name="meter_no" required placeholder="WB01-123456"></label>
                    <label>Load (kW) <input name="sanctioned_load" type="number" step="0.01" min="0.01" required></label>
                    <button>Add connection</button>
                </form>
            </div>
        </div>
        <div class="box">
            <h2>Consumers (${consumers.length})</h2>
            ${table([
                ['ID', c => c.consumer_id],
                ['Name', c => esc(c.name)],
                ['Area', c => esc(c.area)],
                ['Phone', c => esc(c.phone)],
                ['Email', c => esc(c.email)],
                ['Connections', c => c.connections, true],
            ], consumers)}
        </div>
        <div class="box">
            <h2>Connections (${connections.length})</h2>
            ${table([
                ['ID', c => c.connection_id],
                ['Meter no.', c => esc(c.meter_no)],
                ['Consumer', c => esc(c.consumer_name)],
                ['Type', c => c.type],
                ['Load (kW)', c => c.sanctioned_load, true],
                ['Status', c => status(c.status)],
            ], connections)}
        </div>`;
};

function addConsumer(event) {
    const data = formValues(event);
    save(() => api('/consumers', data), r => `Consumer #${r.consumer_id} added.`);
}

function addConnection(event) {
    const data = formValues(event);
    save(() => api('/connections', data), r => `Connection #${r.connection_id} added.`);
}

pages.readings = async () => {
    const [lists, readings] = await Promise.all([api('/lists'), api('/readings')]);
    page.innerHTML = `
        <div class="box">
            <h2>Enter meter reading</h2>
            <p>The previous reading is filled in automatically. Saving a reading creates its bill (database trigger).</p>
            <form onsubmit="addReading(event)">
                <label>Connection
                    <select name="connection_id">${options(lists.connections, 'connection_id',
                        c => `${c.meter_no} - ${c.consumer_name} (last: ${c.last_reading ?? 0})`)}</select></label>
                <label>Reading date <input name="reading_date" type="date" value="${today()}" required></label>
                <label>Current reading <input name="curr_reading" type="number" min="0" required></label>
                <button>Save reading</button>
            </form>
        </div>
        <div class="box">
            <h2>Latest readings</h2>
            ${table([
                ['Date', r => r.reading_date],
                ['Meter', r => esc(r.meter_no)],
                ['Consumer', r => esc(r.consumer_name)],
                ['Previous', r => r.prev_reading, true],
                ['Current', r => r.curr_reading, true],
                ['Units', r => `<b>${r.units}</b>`, true],
                ['Bill', r => r.bill_id ? `<button class="small secondary" onclick="openBill(${r.bill_id})">#${r.bill_id}</button>` : '-'],
            ], readings)}
        </div>`;
};

async function addReading(event) {
    const data = formValues(event);
    const bill = await save(() => api('/readings', data), b => `Reading saved. Bill #${b.bill_id} created for ${money(b.total_amount)}.`);
    if (bill) openBill(bill.bill_id);
}

pages.bills = async () => {
    const filter = document.getElementById('status-filter')?.value || '';
    const bills = await api('/bills' + (filter ? '?status=' + filter : ''));
    page.innerHTML = `
        <div class="box">
            <form onsubmit="findBill(event)">
                <label>Show bill number <input name="bill_id" type="number" min="1" required placeholder="e.g. 77"></label>
                <button>Open bill</button>
                <label style="margin-left:auto">Filter by status
                    <select id="status-filter" onchange="showPage('bills')">
                        <option value="">All bills</option>
                        <option value="unpaid">Unpaid</option>
                        <option value="overdue">Overdue</option>
                        <option value="paid">Paid</option>
                    </select></label>
            </form>
        </div>
        <div class="box">
            <h2>Bills (${bills.length})</h2>
            ${table([
                ['Bill', b => `#${b.bill_id}`],
                ['Consumer', b => esc(b.consumer_name)],
                ['Meter', b => esc(b.meter_no)],
                ['Bill date', b => b.bill_date],
                ['Due date', b => b.due_date],
                ['Units', b => b.units, true],
                ['Total', b => money(b.total_amount), true],
                ['Due', b => money(b.outstanding), true],
                ['Status', b => status(b.status)],
                ['', b => `<button class="small secondary" onclick="openBill(${b.bill_id})">View</button>`],
            ], bills)}
        </div>`;
    document.getElementById('status-filter').value = filter;
};

function findBill(event) {
    openBill(formValues(event).bill_id);
}

// Open one bill with all its details in the dialog (can be printed or saved as PDF)
async function openBill(id) {
    try {
        const b = await api('/bills/' + id);
        document.getElementById('bill-view').innerHTML = `
            <div class="bill">
                <div class="bill-head">
                    <div><h3 class="bill-brand"><span class="material-symbols-outlined" aria-hidden="true">electric_bolt</span> PowerPay Electricity</h3><small>Electricity bill</small></div>
                    <div style="text-align:right"><b>Bill #${b.bill_id}</b><br>${status(b.status)}</div>
                </div>
                <div class="bill-grid">
                    <div><span>Consumer:</span> ${esc(b.consumer_name)} (#${b.consumer_id})</div>
                    <div><span>Phone:</span> ${esc(b.phone)}</div>
                    <div style="grid-column: span 2"><span>Address:</span> ${esc(b.address)}</div>
                    <div><span>Meter:</span> ${esc(b.meter_no)}</div>
                    <div><span>Type:</span> ${b.connection_type}</div>
                    <div><span>Bill date:</span> ${b.bill_date}</div>
                    <div><span>Due date:</span> <b>${b.due_date}</b></div>
                    <div><span>Previous reading:</span> ${b.prev_reading}</div>
                    <div><span>Current reading:</span> ${b.curr_reading} (${b.reading_date})</div>
                    <div><span>Units used:</span> <b>${b.units}</b></div>
                </div>
                <table>
                    <tr><td>Energy charge (slab-wise)</td><td class="num">${money(b.energy_charge)}</td></tr>
                    <tr><td>Fixed charge</td><td class="num">${money(b.fixed_charge)}</td></tr>
                    <tr><td>Tax (5%)</td><td class="num">${money(b.tax)}</td></tr>
                    <tr><td>Late fee</td><td class="num">${money(b.late_fee)}</td></tr>
                    <tr class="total"><td>Total amount</td><td class="num">${money(b.total_amount)}</td></tr>
                    <tr><td>Paid</td><td class="num">${money(b.paid)}</td></tr>
                    <tr class="total"><td>Amount due</td><td class="num">${money(b.outstanding)}</td></tr>
                </table>
                ${b.payments.length ? `<h4>Payments</h4>${table([
                    ['Date', p => p.payment_date],
                    ['Mode', p => p.mode],
                    ['Reference', p => esc(p.txn_ref || '-')],
                    ['Amount', p => money(p.amount), true],
                ], b.payments)}` : ''}
            </div>`;
        document.getElementById('bill-dialog').showModal();
    } catch (err) {
        showMessage(err.message, true);
    }
}

pages.payments = async () => {
    const [unpaid, payments] = await Promise.all([api('/bills'), api('/payments')]);
    const due = unpaid.filter(b => b.outstanding > 0);
    page.innerHTML = `
        <div class="box">
            <h2>Record payment</h2>
            <p>Partial payments are allowed. The bill is marked paid automatically when fully paid (database trigger).</p>
            <form onsubmit="addPayment(event)">
                <label>Bill
                    <select name="bill_id">${options(due, 'bill_id', b => `#${b.bill_id} - ${b.consumer_name} - due ${money(b.outstanding)}`)}</select></label>
                <label>Amount <input name="amount" type="number" step="0.01" min="0.01" required></label>
                <label>Mode
                    <select name="mode">
                        <option value="cash">Cash</option>
                        <option value="upi">UPI</option>
                        <option value="card">Card</option>
                        <option value="netbanking">Net banking</option>
                    </select></label>
                <label>Transaction ref. <input name="txn_ref" placeholder="Not needed for cash"></label>
                <button>Record payment</button>
            </form>
        </div>
        <div class="box">
            <h2>Payments (${payments.length})</h2>
            ${table([
                ['Date', p => p.payment_date],
                ['Bill', p => `<button class="small secondary" onclick="openBill(${p.bill_id})">#${p.bill_id}</button>`],
                ['Consumer', p => esc(p.consumer_name)],
                ['Mode', p => p.mode],
                ['Reference', p => esc(p.txn_ref || '-')],
                ['Amount', p => money(p.amount), true],
            ], payments)}
        </div>`;
};

function addPayment(event) {
    const data = formValues(event);
    save(() => api('/payments', data), r => `Payment #${r.payment_id} recorded.`);
}

pages.complaints = async () => {
    const [lists, complaints] = await Promise.all([api('/lists'), api('/complaints')]);
    const staff = options(lists.employees, 'emp_id', e => `${e.name} (${e.role.replace('_', ' ')})`);
    page.innerHTML = `
        <div class="box">
            <h2>New complaint</h2>
            <form onsubmit="addComplaint(event)">
                <label>Consumer <select name="consumer_id">${options(lists.consumers, 'consumer_id', c => c.name)}</select></label>
                <label>Category
                    <select name="category">
                        <option value="no_supply">No supply</option>
                        <option value="billing">Billing</option>
                        <option value="meter_fault">Meter fault</option>
                        <option value="other">Other</option>
                    </select></label>
                <label>Description <input name="description" required size="40"></label>
                <button>Add complaint</button>
            </form>
        </div>
        <div class="box">
            <h2>Complaints (${complaints.length})</h2>
            ${table([
                ['ID', c => c.complaint_id],
                ['Date', c => `<span style="white-space:nowrap">${c.created_at.slice(0, 10)}</span>`],
                ['Consumer', c => esc(c.consumer_name)],
                ['Category', c => c.category.replace('_', ' ')],
                ['Description', c => esc(c.description)],
                ['Assigned to', c => esc(c.assigned_to || '-')],
                ['Status', c => status(c.status)],
                ['Update', c => c.status === 'resolved' ? '' : `
                    <select id="emp-${c.complaint_id}"><option value="">Keep assignee</option>${staff}</select>
                    <select id="st-${c.complaint_id}">
                        <option value="">Keep status</option>
                        <option value="in_progress">In progress</option>
                        <option value="resolved">Resolved</option>
                    </select>
                    <button class="small" onclick="updateComplaint(${c.complaint_id})">Save</button>`],
            ], complaints)}
        </div>`;
};

function addComplaint(event) {
    const data = formValues(event);
    save(() => api('/complaints', data), r => `Complaint #${r.complaint_id} added.`);
}

function updateComplaint(id) {
    const data = {
        emp_id: document.getElementById('emp-' + id).value,
        status: document.getElementById('st-' + id).value,
    };
    save(() => api('/complaints/' + id, data), `Complaint #${id} updated.`);
}

// ---------------------------------------------------------------- Tabs
let currentPage = 'dashboard';

async function showPage(name) {
    currentPage = name;
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.page === name));
    try {
        await pages[name]();
    } catch (err) {
        page.innerHTML = `<div class="box"><b>Could not load this page:</b> ${esc(err.message)}</div>`;
    }
}

// Hamburger menu (small screens): open or close the sidebar
const menuButton = document.getElementById('menu-button');
function setMenu(open) {
    document.body.classList.toggle('menu-open', open);
    menuButton.setAttribute('aria-expanded', open);
}
menuButton.addEventListener('click', () => setMenu(!document.body.classList.contains('menu-open')));
document.getElementById('overlay').addEventListener('click', () => setMenu(false));
document.addEventListener('keydown', e => { if (e.key === 'Escape') setMenu(false); });

document.querySelectorAll('#tabs button').forEach(button =>
    button.addEventListener('click', () => { setMenu(false); window.scrollTo(0, 0); showPage(button.dataset.page); }));

// ---------------------------------------------------------------- Login / logout
function showLogin() {
    sessionStorage.removeItem('token');
    document.getElementById('login-screen').hidden = false;
    document.querySelector('#login-form [name=username]').focus();
}

// After login: show who is logged in, hide admin-only parts for staff, open the dashboard
function startApp(user) {
    document.getElementById('login-screen').hidden = true;
    document.getElementById('user-name').textContent = user.username;
    document.getElementById('user-role').textContent = user.role;
    document.body.classList.toggle('role-staff', user.role !== 'admin');
    showPage('dashboard');
}

document.getElementById('login-form').addEventListener('submit', async event => {
    const data = formValues(event);
    const error = document.getElementById('login-error');
    try {
        const user = await api('/login', data);
        sessionStorage.setItem('token', user.token);
        event.target.reset();
        error.textContent = '';
        startApp(user);
    } catch (err) {
        error.textContent = err.message;
    }
});

document.getElementById('logout-button').addEventListener('click', async () => {
    await api('/logout', {}).catch(() => {});
    page.innerHTML = '';
    showLogin();
});

// On page load: continue the session if this tab is already logged in, otherwise show the login screen
if (sessionStorage.getItem('token')) api('/me').then(startApp).catch(() => {});
else showLogin();
