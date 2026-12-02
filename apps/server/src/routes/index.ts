import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool';
import { ah } from '../http/context';

export const domainRouter = Router();

/** Plan vs actual YTD per cost centre and account type, straight from SQL (JSON_TABLE over months). */
domainRouter.get(
  '/reports/variance-summary',
  ah(async (req, res) => {
    const { version, through } = z.object({ version: z.string().uuid(), through: z.coerce.number().int().min(1).max(12) }).parse(req.query);
    const rows = await pool.query(
      `SELECT p.cost_centre, g.type,
              CAST(SUM(p.plan_ytd) AS SIGNED) AS plan_ytd,
              CAST(COALESCE(SUM(a.actual_ytd), 0) AS SIGNED) AS actual_ytd
       FROM (
         SELECT l.cost_centre, l.account, v.company_code, v.fiscal_year, SUM(m.amount) AS plan_ytd
         FROM budget_lines l JOIN versions v ON v.id = l.version_id,
              JSON_TABLE(l.months, '$[*]' COLUMNS (idx FOR ORDINALITY, amount BIGINT PATH '$')) m
         WHERE l.version_id = ? AND m.idx <= ?
         GROUP BY l.cost_centre, l.account, v.company_code, v.fiscal_year
       ) p
       JOIN gl_accounts g ON g.company_code = p.company_code AND g.code = p.account
       LEFT JOIN (
         SELECT company_code, fiscal_year, cost_centre, account, SUM(amount) AS actual_ytd
         FROM actuals WHERE month <= ? GROUP BY company_code, fiscal_year, cost_centre, account
       ) a ON a.company_code = p.company_code AND a.fiscal_year = p.fiscal_year AND a.cost_centre = p.cost_centre AND a.account = p.account
       GROUP BY p.cost_centre, g.type ORDER BY p.cost_centre, g.type`,
      [version, through, through],
    );
    res.json({ version, through, rows });
  }),
);
