-- Views and queries. Run after schema.sql, data.sql and triggers.sql.

USE electricity_billing;

-- =============================================================================
-- VIEWS (the web app uses these two)
-- =============================================================================

-- V1) One row per bill with consumer, connection, reading and payment details.
--     paid = total of the payments for that bill, outstanding = what is still due.
CREATE OR REPLACE VIEW v_bill_details AS
SELECT b.bill_id,
       cn.consumer_id,
       cn.name AS consumer_name,
       a.name AS area,
       c.connection_id,
       c.meter_no,
       ct.name AS connection_type,
       mr.reading_date,
       mr.prev_reading,
       mr.curr_reading,
       mr.curr_reading - mr.prev_reading AS units,
       b.bill_date,
       b.due_date,
       b.energy_charge,
       b.fixed_charge,
       b.tax,
       b.late_fee,
       b.total_amount,
       (SELECT IFNULL(SUM(p.amount), 0) FROM Payment p WHERE p.bill_id = b.bill_id) AS paid,
       b.total_amount - (SELECT IFNULL(SUM(p.amount), 0) FROM Payment p WHERE p.bill_id = b.bill_id) AS outstanding,
       b.status
  FROM Bill b
 INNER JOIN MeterReading mr   ON b.reading_id = mr.reading_id
 INNER JOIN `Connection` c    ON mr.connection_id = c.connection_id
 INNER JOIN ConnectionType ct ON c.type_id = ct.type_id
 INNER JOIN Consumer cn       ON c.consumer_id = cn.consumer_id
 INNER JOIN Area a            ON cn.area_id = a.area_id;

-- V2) Defaulters: consumers with overdue bills and how much they owe.
CREATE OR REPLACE VIEW v_defaulters AS
SELECT consumer_id,
       consumer_name,
       area,
       COUNT(*)         AS overdue_bills,
       SUM(outstanding) AS total_outstanding,
       MIN(due_date)    AS oldest_due_date
  FROM v_bill_details
 WHERE status = 'overdue'
 GROUP BY consumer_id, consumer_name, area;

-- =============================================================================
-- QUERIES
-- =============================================================================

-- 1) Find the details of all consumers.
SELECT * FROM Consumer;

-- 2) Find the name and phone number of the consumers who live in area 1.
SELECT name, phone FROM Consumer WHERE area_id = 1;

-- 3) Find all the consumers in alphabetical order of name.
SELECT consumer_id, name FROM Consumer ORDER BY name;

-- 4) Find the consumers whose email is a gmail address.
SELECT name, email FROM Consumer WHERE email LIKE '%@gmail.com';

-- 5) Find the connections whose sanctioned load is between 2 kW and 5 kW.
SELECT meter_no, sanctioned_load FROM `Connection` WHERE sanctioned_load BETWEEN 2 AND 5;

-- 6) Find the employees who are meter readers or linemen.
SELECT name, role FROM Employee WHERE role IN ('meter_reader', 'lineman');

-- 7) Find the complaints that are not yet assigned to any employee.
SELECT complaint_id, category, description FROM Complaint WHERE emp_id IS NULL;

-- 8) Find the different payment modes that have been used.
SELECT DISTINCT mode FROM Payment;

-- 9) Find the total number of consumers.
SELECT COUNT(*) AS total_consumers FROM Consumer;

-- 10) Find the total amount collected, the average payment, the largest and the smallest payment.
SELECT SUM(amount) AS total_collected,
       ROUND(AVG(amount), 2) AS average_payment,
       MAX(amount) AS largest_payment,
       MIN(amount) AS smallest_payment
  FROM Payment;

-- 11) Find the number of bills of each status.
SELECT status, COUNT(*) AS bills FROM Bill GROUP BY status;

-- 12) Find the amount collected through each payment mode.
SELECT mode, SUM(amount) AS amount FROM Payment GROUP BY mode;

-- 13) Find the consumers who have more than one connection.
SELECT consumer_id, COUNT(*) AS connections
  FROM `Connection`
 GROUP BY consumer_id
HAVING COUNT(*) > 1;

-- 14) Find the name of each consumer and the name of the area they live in.
SELECT Consumer.name, Area.name AS area
  FROM Consumer INNER JOIN Area ON Consumer.area_id = Area.area_id;

-- 15) Find the meter number and consumer name of all the domestic connections.
SELECT `Connection`.meter_no, Consumer.name
  FROM `Connection`
 INNER JOIN Consumer       ON `Connection`.consumer_id = Consumer.consumer_id
 INNER JOIN ConnectionType ON `Connection`.type_id = ConnectionType.type_id
 WHERE ConnectionType.name = 'domestic';

-- 16) Find the details of all connections and their connection type.  (NATURAL JOIN:
--     joins on the column with the same name in both tables, here type_id)
SELECT * FROM `Connection` NATURAL JOIN ConnectionType;

-- 17) Find every meter reading with its bill.  (NATURAL JOIN on reading_id)
SELECT reading_id, connection_id, reading_date, total_amount, status
  FROM MeterReading NATURAL JOIN Bill;

-- 18) Find the details of all employees and the complaints they handle, including
--     employees who have no complaint.  (LEFT OUTER JOIN)
SELECT Employee.name, Employee.role, Complaint.complaint_id, Complaint.status
  FROM Employee LEFT OUTER JOIN Complaint ON Employee.emp_id = Complaint.emp_id;

-- 19) Find all complaints and the employee handling them, including complaints
--     that nobody handles yet.  (RIGHT OUTER JOIN)
SELECT Employee.name, Complaint.complaint_id, Complaint.category, Complaint.status
  FROM Employee RIGHT OUTER JOIN Complaint ON Employee.emp_id = Complaint.emp_id;

-- 20) Find all employees and all complaints, matched where possible.  (FULL OUTER JOIN:
--     MySQL has no FULL OUTER JOIN, so it is written as LEFT JOIN UNION RIGHT JOIN)
SELECT Employee.name, Complaint.complaint_id
  FROM Employee LEFT OUTER JOIN Complaint ON Employee.emp_id = Complaint.emp_id
UNION
SELECT Employee.name, Complaint.complaint_id
  FROM Employee RIGHT OUTER JOIN Complaint ON Employee.emp_id = Complaint.emp_id;

-- 21) Find the employees who work in the same area as Sanjib Ghosh.  (SELF JOIN)
SELECT e2.name, e2.role
  FROM Employee e1 INNER JOIN Employee e2 ON e1.area_id = e2.area_id
 WHERE e1.name = 'Sanjib Ghosh' AND e2.name <> 'Sanjib Ghosh';

-- 22) Find the consumers who have raised a complaint.  (subquery with IN)
SELECT name FROM Consumer
 WHERE consumer_id IN (SELECT consumer_id FROM Complaint);

-- 23) Find the consumers who have never raised a complaint.  (subquery with NOT IN)
SELECT name FROM Consumer
 WHERE consumer_id NOT IN (SELECT consumer_id FROM Complaint);

-- 24) Find the bill with the highest total amount.  (subquery with MAX)
SELECT bill_id, total_amount FROM Bill
 WHERE total_amount = (SELECT MAX(total_amount) FROM Bill);

-- 25) Find the connections whose sanctioned load is more than the average load.
SELECT meter_no, sanctioned_load FROM `Connection`
 WHERE sanctioned_load > (SELECT AVG(sanctioned_load) FROM `Connection`);

-- 26) Find the units used in every meter reading.  (calculated column: units is not stored)
SELECT reading_id, connection_id, curr_reading - prev_reading AS units FROM MeterReading;

-- 27) Find the total units used per connection type.
SELECT ConnectionType.name, SUM(MeterReading.curr_reading - MeterReading.prev_reading) AS total_units
  FROM MeterReading
 INNER JOIN `Connection`    ON MeterReading.connection_id = `Connection`.connection_id
 INNER JOIN ConnectionType ON `Connection`.type_id = ConnectionType.type_id
 GROUP BY ConnectionType.name;

-- 28) Find the names and phone numbers of all consumers and employees in one list.  (UNION)
SELECT name, phone FROM Consumer
UNION
SELECT name, phone FROM Employee;

-- 29) Find all unpaid and overdue bills with the amount still due.  (using view V1)
SELECT bill_id, consumer_name, due_date, total_amount, paid, outstanding, status
  FROM v_bill_details
 WHERE outstanding > 0
 ORDER BY due_date;

-- 30) Find the defaulters, highest dues first.  (using view V2)
SELECT * FROM v_defaulters ORDER BY total_outstanding DESC;
