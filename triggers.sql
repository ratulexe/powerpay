-- Triggers. Run after schema.sql and data.sql.
--
-- Billing rules:
--   energy charge = slab-wise rate for the connection type (TariffSlab)
--   fixed charge  = ConnectionType.fixed_charge
--   tax           = 5% of (energy charge + fixed charge)
--   bill date     = reading date + 1 day, due date = reading date + 16 days

USE electricity_billing;

DROP TRIGGER IF EXISTS trg_create_bill;
DROP TRIGGER IF EXISTS trg_mark_paid;

DELIMITER $$

-- ---------------------------------------------------------------------------
-- 1. When a meter reading is inserted, create its bill automatically.
--
-- Example: domestic connection, 250 units used. Domestic slabs are
--   0-100 @ 3.00, 101-200 @ 4.50, 201 and above @ 6.00
--   energy = 100 x 3.00 + 100 x 4.50 + 50 x 6.00 = 1050.00
--   fixed  = 50.00,  tax = 5% of 1100.00 = 55.00,  total = 1155.00
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_create_bill
AFTER INSERT ON MeterReading
FOR EACH ROW
BEGIN
  DECLARE v_units  INT;
  DECLARE v_type   INT;
  DECLARE v_fixed  DECIMAL(8,2);
  DECLARE v_energy DECIMAL(10,2);
  DECLARE v_tax    DECIMAL(8,2);

  SET v_units = NEW.curr_reading - NEW.prev_reading;

  -- Type of this connection and its fixed charge
  SELECT c.type_id, ct.fixed_charge
    INTO v_type, v_fixed
    FROM `Connection` c
    INNER JOIN ConnectionType ct ON c.type_id = ct.type_id
   WHERE c.connection_id = NEW.connection_id;

  -- Energy charge: for every slab the units reach, (units inside that slab) x (its rate).
  -- slab_to NULL means "and above", so the slab ends at the units used.
  SELECT IFNULL(SUM((LEAST(v_units, IFNULL(slab_to, v_units)) - GREATEST(slab_from - 1, 0)) * rate_per_unit), 0)
    INTO v_energy
    FROM TariffSlab
   WHERE type_id = v_type
     AND slab_from <= v_units;

  SET v_tax = ROUND((v_energy + v_fixed) * 0.05, 2);

  INSERT INTO Bill (reading_id, bill_date, due_date, energy_charge, fixed_charge, tax, late_fee, total_amount, status)
  VALUES (NEW.reading_id,
          NEW.reading_date + INTERVAL 1 DAY,
          NEW.reading_date + INTERVAL 16 DAY,
          v_energy, v_fixed, v_tax, 0, v_energy + v_fixed + v_tax, 'unpaid');
END$$

-- ---------------------------------------------------------------------------
-- 2. When a payment is inserted, mark the bill paid once the payments cover the total.
--    (Partial payments are allowed, so the bill stays unpaid until then.)
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_mark_paid
AFTER INSERT ON Payment
FOR EACH ROW
BEGIN
  UPDATE Bill
     SET status = 'paid'
   WHERE bill_id = NEW.bill_id
     AND total_amount <= (SELECT SUM(amount) FROM Payment WHERE bill_id = NEW.bill_id);
END$$

DELIMITER ;

SHOW TRIGGERS;
