-- Electricity Consumer & Billing Management System — schema (DDL)
-- Re-runnable: drops the whole database and creates it again.
-- Run order: schema.sql -> data.sql -> triggers.sql -> queries.sql -> user.sql

DROP DATABASE IF EXISTS electricity_billing;
CREATE DATABASE electricity_billing
  CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE electricity_billing;

-- Service areas; consumers and staff each belong to one
CREATE TABLE Area (
  area_id      INT AUTO_INCREMENT,
  name         VARCHAR(100) NOT NULL,
  sub_division VARCHAR(100),
  CONSTRAINT pk_area      PRIMARY KEY (area_id),
  CONSTRAINT uq_area_name UNIQUE (name)
) ENGINE = InnoDB;

-- Domestic / commercial / industrial. fixed_charge depends only on the type,
-- so it lives here rather than being repeated per slab (3NF).
CREATE TABLE ConnectionType (
  type_id      INT AUTO_INCREMENT,
  name         VARCHAR(30)  NOT NULL,
  fixed_charge DECIMAL(8,2) NOT NULL DEFAULT 0,
  CONSTRAINT pk_connection_type      PRIMARY KEY (type_id),
  CONSTRAINT uq_connection_type_name UNIQUE (name),
  CONSTRAINT chk_connection_type_fixed_charge CHECK (fixed_charge >= 0)
) ENGINE = InnoDB;

-- Account holders; one consumer can own several connections
CREATE TABLE Consumer (
  consumer_id INT AUTO_INCREMENT,
  name        VARCHAR(100) NOT NULL,
  address     VARCHAR(255) NOT NULL,
  phone       VARCHAR(15),
  email       VARCHAR(100),
  area_id     INT NOT NULL,
  CONSTRAINT pk_consumer       PRIMARY KEY (consumer_id),
  CONSTRAINT uq_consumer_phone UNIQUE (phone),
  CONSTRAINT uq_consumer_email UNIQUE (email),
  CONSTRAINT chk_consumer_phone CHECK (phone REGEXP '^[0-9]{10}$'),
  CONSTRAINT fk_consumer_area FOREIGN KEY (area_id) REFERENCES Area (area_id)
    ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE = InnoDB;

-- Utility staff; meter readers / linemen are assigned complaints in their area
CREATE TABLE Employee (
  emp_id  INT AUTO_INCREMENT,
  name    VARCHAR(100) NOT NULL,
  role    ENUM('admin','meter_reader','lineman','clerk') NOT NULL,
  phone   VARCHAR(15),
  area_id INT NOT NULL,
  CONSTRAINT pk_employee       PRIMARY KEY (emp_id),
  CONSTRAINT uq_employee_phone UNIQUE (phone),
  CONSTRAINT chk_employee_phone CHECK (phone REGEXP '^[0-9]{10}$'),
  CONSTRAINT fk_employee_area FOREIGN KEY (area_id) REFERENCES Area (area_id)
    ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE = InnoDB;

-- A metered supply point. Disconnect via status instead of deleting, to keep billing history.
CREATE TABLE `Connection` (
  connection_id   INT AUTO_INCREMENT,
  consumer_id     INT NOT NULL,
  type_id         INT NOT NULL,
  meter_no        VARCHAR(20)  NOT NULL,
  sanctioned_load DECIMAL(6,2) NOT NULL,  -- kW
  status          ENUM('active','disconnected') NOT NULL DEFAULT 'active',
  CONSTRAINT pk_connection          PRIMARY KEY (connection_id),
  CONSTRAINT uq_connection_meter_no UNIQUE (meter_no),
  CONSTRAINT chk_connection_load CHECK (sanctioned_load > 0),
  CONSTRAINT fk_connection_consumer FOREIGN KEY (consumer_id) REFERENCES Consumer (consumer_id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_connection_type FOREIGN KEY (type_id) REFERENCES ConnectionType (type_id)
    ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE = InnoDB;

-- Slab-wise rates per connection type, e.g. domestic 0-100 @3.00, 101-200 @4.50, 201+ @6.00.
-- slab_to NULL = "and above".
CREATE TABLE TariffSlab (
  slab_id       INT AUTO_INCREMENT,
  type_id       INT NOT NULL,
  slab_from     INT NOT NULL,
  slab_to       INT NULL,
  rate_per_unit DECIMAL(6,2) NOT NULL,
  CONSTRAINT pk_tariff_slab      PRIMARY KEY (slab_id),
  CONSTRAINT uq_tariff_slab_from UNIQUE (type_id, slab_from),
  CONSTRAINT chk_tariff_slab_range CHECK (slab_from >= 0 AND (slab_to IS NULL OR slab_to > slab_from)),
  CONSTRAINT chk_tariff_slab_rate  CHECK (rate_per_unit >= 0),
  CONSTRAINT fk_tariff_slab_type FOREIGN KEY (type_id) REFERENCES ConnectionType (type_id)
    ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE = InnoDB;

-- One row per billing-cycle reading. Units consumed = curr_reading - prev_reading (not stored).
CREATE TABLE MeterReading (
  reading_id    INT AUTO_INCREMENT,
  connection_id INT  NOT NULL,
  reading_date  DATE NOT NULL,
  prev_reading  INT  NOT NULL,
  curr_reading  INT  NOT NULL,
  CONSTRAINT pk_meter_reading      PRIMARY KEY (reading_id),
  CONSTRAINT uq_meter_reading_date UNIQUE (connection_id, reading_date),
  CONSTRAINT chk_meter_reading_values CHECK (prev_reading >= 0 AND curr_reading >= prev_reading),
  CONSTRAINT fk_meter_reading_connection FOREIGN KEY (connection_id) REFERENCES `Connection` (connection_id)
    ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE = InnoDB;

-- Exactly one bill per reading (UNIQUE reading_id makes it 1:1).
-- Connection/consumer are reached through the reading, so not repeated here.
CREATE TABLE Bill (
  bill_id       INT AUTO_INCREMENT,
  reading_id    INT  NOT NULL,
  bill_date     DATE NOT NULL,
  due_date      DATE NOT NULL,
  energy_charge DECIMAL(10,2) NOT NULL DEFAULT 0,
  fixed_charge  DECIMAL(8,2)  NOT NULL DEFAULT 0,
  tax           DECIMAL(8,2)  NOT NULL DEFAULT 0,
  late_fee      DECIMAL(8,2)  NOT NULL DEFAULT 0,
  total_amount  DECIMAL(10,2) NOT NULL DEFAULT 0,
  status        ENUM('unpaid','paid','overdue') NOT NULL DEFAULT 'unpaid',
  CONSTRAINT pk_bill         PRIMARY KEY (bill_id),
  CONSTRAINT uq_bill_reading UNIQUE (reading_id),
  CONSTRAINT chk_bill_due_date CHECK (due_date >= bill_date),
  CONSTRAINT chk_bill_amounts  CHECK (energy_charge >= 0 AND fixed_charge >= 0 AND tax >= 0
                                      AND late_fee >= 0 AND total_amount >= 0),
  CONSTRAINT fk_bill_reading FOREIGN KEY (reading_id) REFERENCES MeterReading (reading_id)
    ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE = InnoDB;

-- Payments against a bill; several partial payments per bill are allowed
CREATE TABLE Payment (
  payment_id   INT AUTO_INCREMENT,
  bill_id      INT NOT NULL,
  amount       DECIMAL(10,2) NOT NULL,
  payment_date DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  mode         ENUM('cash','upi','card','netbanking') NOT NULL,
  txn_ref      VARCHAR(50),  -- NULL for cash
  CONSTRAINT pk_payment         PRIMARY KEY (payment_id),
  CONSTRAINT uq_payment_txn_ref UNIQUE (txn_ref),
  CONSTRAINT chk_payment_amount CHECK (amount > 0),
  CONSTRAINT fk_payment_bill FOREIGN KEY (bill_id) REFERENCES Bill (bill_id)
    ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE = InnoDB;

-- Consumer complaints; emp_id NULL = not yet assigned (the Handles relationship is optional).
-- Complaints are kept as history, so a consumer with complaints cannot be deleted (RESTRICT).
-- If the handling employee leaves, the complaint stays and becomes unassigned (SET NULL).
CREATE TABLE Complaint (
  complaint_id INT AUTO_INCREMENT,
  consumer_id  INT NOT NULL,
  emp_id       INT NULL,
  category     ENUM('no_supply','billing','meter_fault','other') NOT NULL,
  description  TEXT,
  status       ENUM('open','in_progress','resolved') NOT NULL DEFAULT 'open',
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_complaint PRIMARY KEY (complaint_id),
  CONSTRAINT fk_complaint_consumer FOREIGN KEY (consumer_id) REFERENCES Consumer (consumer_id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_complaint_employee FOREIGN KEY (emp_id) REFERENCES Employee (emp_id)
    ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE = InnoDB;

SHOW TABLES;