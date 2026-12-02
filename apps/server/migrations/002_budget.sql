-- Budgeting & forecasting: versions, cost-centre workflow, phased lines, actuals and variance commentary.

CREATE TABLE IF NOT EXISTS companies (
  code VARCHAR(32) NOT NULL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  currency CHAR(3) NOT NULL,
  fiscal_start_month TINYINT NOT NULL DEFAULT 1,
  materiality_amount BIGINT NOT NULL,
  materiality_bps INT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cost_centres (
  code VARCHAR(32) NOT NULL PRIMARY KEY,
  company_code VARCHAR(32) NOT NULL,
  name VARCHAR(120) NOT NULL,
  CONSTRAINT fk_cc_company FOREIGN KEY (company_code) REFERENCES companies (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gl_accounts (
  company_code VARCHAR(32) NOT NULL,
  code VARCHAR(8) NOT NULL,
  name VARCHAR(120) NOT NULL,
  type ENUM('REVENUE','EXPENSE','CAPEX') NOT NULL,
  PRIMARY KEY (company_code, code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS versions (
  id CHAR(36) NOT NULL PRIMARY KEY,
  company_code VARCHAR(32) NOT NULL,
  fiscal_year SMALLINT NOT NULL,
  kind ENUM('BUDGET','FORECAST') NOT NULL,
  label VARCHAR(60) NOT NULL,
  based_on CHAR(36) NULL,
  closed_through TINYINT NOT NULL DEFAULT 0,
  status ENUM('OPEN','APPROVED') NOT NULL DEFAULT 'OPEN',
  created_by VARCHAR(64) NOT NULL,
  approved_by VARCHAR(64) NULL,
  UNIQUE KEY uq_version_label (company_code, fiscal_year, label),
  CONSTRAINT fk_version_company FOREIGN KEY (company_code) REFERENCES companies (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS version_cost_centres (
  version_id CHAR(36) NOT NULL,
  cost_centre VARCHAR(32) NOT NULL,
  status ENUM('DRAFT','SUBMITTED','APPROVED') NOT NULL DEFAULT 'DRAFT',
  submitted_by VARCHAR(64) NULL,
  note VARCHAR(255) NULL,
  PRIMARY KEY (version_id, cost_centre),
  CONSTRAINT fk_vcc_version FOREIGN KEY (version_id) REFERENCES versions (id),
  CONSTRAINT fk_vcc_cc FOREIGN KEY (cost_centre) REFERENCES cost_centres (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS budget_lines (
  id CHAR(36) NOT NULL PRIMARY KEY,
  version_id CHAR(36) NOT NULL,
  cost_centre VARCHAR(32) NOT NULL,
  account VARCHAR(8) NOT NULL,
  phasing ENUM('EVEN','SEASONAL','CUSTOM') NOT NULL,
  months JSON NOT NULL,
  annual BIGINT NOT NULL,
  driver JSON NULL,
  note VARCHAR(200) NOT NULL DEFAULT '',
  row_version INT UNSIGNED NOT NULL DEFAULT 1,
  updated_by VARCHAR(64) NOT NULL,
  UNIQUE KEY uq_line (version_id, cost_centre, account),
  CONSTRAINT fk_line_version FOREIGN KEY (version_id) REFERENCES versions (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS actuals (
  company_code VARCHAR(32) NOT NULL,
  fiscal_year SMALLINT NOT NULL,
  month TINYINT NOT NULL,
  cost_centre VARCHAR(32) NOT NULL,
  account VARCHAR(8) NOT NULL,
  amount BIGINT NOT NULL,
  PRIMARY KEY (company_code, fiscal_year, month, cost_centre, account),
  CONSTRAINT chk_actual_month CHECK (month BETWEEN 1 AND 12)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS closed_months (
  company_code VARCHAR(32) NOT NULL,
  fiscal_year SMALLINT NOT NULL,
  month TINYINT NOT NULL,
  loaded_by VARCHAR(64) NOT NULL,
  PRIMARY KEY (company_code, fiscal_year, month)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS variance_comments (
  id CHAR(36) NOT NULL PRIMARY KEY,
  version_id CHAR(36) NOT NULL,
  cost_centre VARCHAR(32) NOT NULL,
  account VARCHAR(8) NOT NULL,
  month TINYINT NOT NULL,
  body VARCHAR(500) NOT NULL,
  author VARCHAR(64) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_comment (version_id, cost_centre, account, month)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
