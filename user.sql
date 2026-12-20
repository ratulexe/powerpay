-- Database user for the web app (DCL). Run last, as root.
-- The web app (server.js) logs in as eb_app; the same password goes in .env as DB_PASSWORD.
-- The password below is a placeholder: change it, and change .env to match.

DROP USER IF EXISTS 'eb_app'@'localhost';
CREATE USER 'eb_app'@'localhost' IDENTIFIED BY 'ChangeMe_App#2026';

-- The app can read, add and change rows, but cannot delete rows or drop tables.
GRANT SELECT, INSERT, UPDATE ON electricity_billing.* TO 'eb_app'@'localhost';

SHOW GRANTS FOR 'eb_app'@'localhost';
