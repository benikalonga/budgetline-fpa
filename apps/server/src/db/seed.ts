import { emit } from '../sync/engine';
import { pool, withTx } from './pool';

const COMPANY = { code: 'CO_001', name: 'ORG_NAME', currency: 'USD', fiscalStartMonth: 1, materialityAmount: 500_000, materialityBps: 1_000 };
const COST_CENTRES = [['CC_SALES', 'Sales'], ['CC_OPS', 'Operations'], ['CC_IT', 'Information technology'], ['CC_ADMIN', 'Administration']];
const ACCOUNTS = [
  ['701', 'Product revenue', 'REVENUE'], ['706', 'Service revenue', 'REVENUE'],
  ['601', 'Cost of goods', 'EXPENSE'], ['622', 'Rent', 'EXPENSE'], ['626', 'Telecoms & cloud', 'EXPENSE'],
  ['661', 'Salaries', 'EXPENSE'], ['625', 'Travel', 'EXPENSE'], ['2441', 'IT equipment', 'CAPEX'],
];

async function main(): Promise<void> {
  await withTx(async (conn) => {
    const c = COMPANY;
    await conn.query('INSERT IGNORE INTO companies (code, name, currency, fiscal_start_month, materiality_amount, materiality_bps) VALUES (?, ?, ?, ?, ?, ?)', [c.code, c.name, c.currency, c.fiscalStartMonth, c.materialityAmount, c.materialityBps]);
    await emit(conn, [{ entity: 'company', id: c.code, scope: c.code, data: { id: c.code, ...c } }]);
    for (const [code, name] of COST_CENTRES) {
      await conn.query('INSERT IGNORE INTO cost_centres (code, company_code, name) VALUES (?, ?, ?)', [code, c.code, name]);
      await emit(conn, [{ entity: 'costCentre', id: code!, scope: c.code, data: { id: code, code, name, companyCode: c.code } }]);
    }
    for (const [code, name, type] of ACCOUNTS) {
      await conn.query('INSERT IGNORE INTO gl_accounts (company_code, code, name, type) VALUES (?, ?, ?, ?)', [c.code, code, name, type]);
      await emit(conn, [{ entity: 'account', id: code!, scope: c.code, data: { id: code, code, name, type } }]);
    }
  });
  console.log('Seed complete.');
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
