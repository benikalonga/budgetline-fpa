import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { actualsLoadSchema, canEdit, codeSchema, idSchema, lineUpsertSchema, resolveMonths, rollForecast, total, ZERO_MONTHS, type Months } from '@budgetline/shared';
import { parseJson, type Conn } from '../db/pool';
import { ConflictError, DomainError, NotFoundError, invariant } from '../errors';
import type { RequestContext } from '../http/context';
import type { Change, CommandRegistry } from '../sync/engine';

const OWNER = 'BUDGET_OWNER';
const ANALYST = 'FPA_ANALYST';
const CFO = 'CFO';

function requireRole(ctx: RequestContext, ...roles: string[]): void {
  if (!roles.some((r) => ctx.roles.includes(r))) throw new DomainError(`Requires role ${roles.join(' or ')}`, 'FORBIDDEN');
}

async function lockVersion(conn: Conn, id: string, ctx: RequestContext) {
  const [v] = await conn.query('SELECT * FROM versions WHERE id = ? FOR UPDATE', [id]);
  if (!v) throw new NotFoundError('Version');
  if (!ctx.scopes.includes(v.company_code)) throw new DomainError(`Device is not scoped to company ${v.company_code}`, 'FORBIDDEN');
  return v;
}

const versionChange = (v: Record<string, unknown>): Change => ({
  entity: 'version', id: String(v.id), scope: String(v.company_code),
  data: { id: v.id, companyCode: v.company_code, fiscalYear: Number(v.fiscal_year), kind: v.kind, label: v.label, basedOn: v.based_on, closedThrough: Number(v.closed_through), status: v.status, createdBy: v.created_by, approvedBy: v.approved_by },
});

async function ccChange(conn: Conn, versionId: string, cc: string, scope: string): Promise<Change> {
  const [r] = await conn.query('SELECT * FROM version_cost_centres WHERE version_id = ? AND cost_centre = ?', [versionId, cc]);
  const id = `${versionId}:${cc}`;
  return { entity: 'ccStatus', id, scope, data: { id, versionId, costCentre: cc, status: r.status, submittedBy: r.submitted_by, note: r.note } };
}

const lineChange = (l: Record<string, unknown>, scope: string): Change => ({
  entity: 'line', id: String(l.id), scope,
  data: { id: l.id, versionId: l.version_id, costCentre: l.cost_centre, account: l.account, phasing: l.phasing, months: parseJson(l.months), annual: Number(l.annual), driver: l.driver ? parseJson(l.driver) : null, note: l.note, rowVersion: Number(l.row_version), updatedBy: l.updated_by },
});

const createSchema = z.object({ id: idSchema, companyCode: codeSchema, fiscalYear: z.number().int(), kind: z.enum(['BUDGET', 'FORECAST']), label: z.string().min(2).max(60), basedOn: idSchema.nullable().optional() });
const ccActionSchema = z.object({ versionId: idSchema, costCentre: codeSchema, note: z.string().max(255).default('') });
const approveSchema = z.object({ versionId: idSchema });
const commentSchema = z.object({ id: idSchema, versionId: idSchema, costCentre: codeSchema, account: z.string(), month: z.number().int().min(1).max(12), body: z.string().min(10).max(500) });

export const budgetCommands: CommandRegistry = {
  async 'version.create'(conn, raw, ctx) {
    requireRole(ctx, ANALYST);
    const d = createSchema.parse(raw);
    if (!ctx.scopes.includes(d.companyCode)) throw new DomainError('Not scoped to company', 'FORBIDDEN');
    let closedThrough = 0;
    if (d.kind === 'FORECAST') {
      invariant(d.basedOn, 'A forecast must be based on an existing version');
      const [cm] = await conn.query('SELECT COALESCE(MAX(month), 0) AS m FROM closed_months WHERE company_code = ? AND fiscal_year = ?', [d.companyCode, d.fiscalYear]);
      closedThrough = Number(cm.m);
    }
    await conn.query('INSERT INTO versions (id, company_code, fiscal_year, kind, label, based_on, closed_through, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
      d.id, d.companyCode, d.fiscalYear, d.kind, d.label, d.basedOn ?? null, closedThrough, ctx.actorId,
    ]);
    const ccs = await conn.query('SELECT code FROM cost_centres WHERE company_code = ?', [d.companyCode]);
    for (const c of ccs) await conn.query('INSERT INTO version_cost_centres (version_id, cost_centre) VALUES (?, ?)', [d.id, c.code]);
    const changes: Change[] = [];
    if (d.basedOn) {
      const [base] = await conn.query('SELECT fiscal_year FROM versions WHERE id = ?', [d.basedOn]);
      invariant(base && Number(base.fiscal_year) === d.fiscalYear, 'Base version must be for the same fiscal year');
      const lines = await conn.query('SELECT * FROM budget_lines WHERE version_id = ?', [d.basedOn]);
      const acts = await conn.query('SELECT month, cost_centre, account, amount FROM actuals WHERE company_code = ? AND fiscal_year = ? AND month <= ?', [d.companyCode, d.fiscalYear, closedThrough]);
      for (const l of lines) {
        const actual: Months = ZERO_MONTHS();
        for (const a of acts) if (a.cost_centre === l.cost_centre && a.account === l.account) actual[Number(a.month) - 1] = Number(a.amount);
        const months = rollForecast(parseJson<Months>(l.months), actual, closedThrough);
        const id = randomUUID();
        await conn.query('INSERT INTO budget_lines (id, version_id, cost_centre, account, phasing, months, annual, driver, note, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
          id, d.id, l.cost_centre, l.account, 'CUSTOM', JSON.stringify(months), total(months), null, l.note, ctx.actorId,
        ]);
        const [row] = await conn.query('SELECT * FROM budget_lines WHERE id = ?', [id]);
        changes.push(lineChange(row, d.companyCode));
      }
    }
    const [v] = await conn.query('SELECT * FROM versions WHERE id = ?', [d.id]);
    changes.unshift(versionChange(v));
    for (const c of ccs) changes.push(await ccChange(conn, d.id, c.code, d.companyCode));
    return changes;
  },

  async 'line.upsert'(conn, raw, ctx) {
    requireRole(ctx, OWNER, ANALYST);
    const d = lineUpsertSchema.parse(raw);
    const v = await lockVersion(conn, d.versionId, ctx);
    const [cc] = await conn.query('SELECT status FROM version_cost_centres WHERE version_id = ? AND cost_centre = ? FOR UPDATE', [d.versionId, d.costCentre]);
    invariant(cc, `Cost centre ${d.costCentre} is not part of this version`);
    invariant(canEdit(v.status, cc.status), `Cost centre is ${cc.status} in a ${v.status} version - it cannot be edited`);
    const [acc] = await conn.query('SELECT type FROM gl_accounts WHERE company_code = ? AND code = ?', [v.company_code, d.account]);
    invariant(acc, `Unknown account ${d.account}`);
    let months: Months;
    try {
      months = resolveMonths(d);
    } catch (e) {
      throw new DomainError((e as Error).message);
    }
    // Months already closed in a forecast are actuals and stay frozen.
    const [existing] = await conn.query('SELECT * FROM budget_lines WHERE version_id = ? AND cost_centre = ? AND account = ? FOR UPDATE', [d.versionId, d.costCentre, d.account]);
    if (Number(v.closed_through) > 0) {
      const frozen = existing ? parseJson<Months>(existing.months) : ZERO_MONTHS();
      for (let i = 0; i < Number(v.closed_through); i++) invariant(months[i] === frozen[i], `Month ${i + 1} is closed and holds actuals`);
    }
    if (existing) {
      if (Number(existing.row_version) !== d.rowVersion) throw new ConflictError('Line was changed on another device', lineChange(existing, v.company_code).data);
      await conn.query('UPDATE budget_lines SET phasing = ?, months = ?, annual = ?, driver = ?, note = ?, row_version = row_version + 1, updated_by = ? WHERE id = ?', [
        d.phasing, JSON.stringify(months), total(months), d.driver ? JSON.stringify(d.driver) : null, d.note, ctx.actorId, existing.id,
      ]);
    } else {
      invariant(d.rowVersion === 0, 'Line does not exist on the server yet');
      await conn.query('INSERT INTO budget_lines (id, version_id, cost_centre, account, phasing, months, annual, driver, note, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
        d.id, d.versionId, d.costCentre, d.account, d.phasing, JSON.stringify(months), total(months), d.driver ? JSON.stringify(d.driver) : null, d.note, ctx.actorId,
      ]);
    }
    const [row] = await conn.query('SELECT * FROM budget_lines WHERE version_id = ? AND cost_centre = ? AND account = ?', [d.versionId, d.costCentre, d.account]);
    const changes = [lineChange(row, v.company_code)];
    // An offline client that created the line under another id gets the optimistic row removed.
    if (row.id !== d.id) changes.push({ entity: 'line', id: d.id, op: 'delete', scope: v.company_code, data: {} });
    return changes;
  },

  async 'costCentre.submit'(conn, raw, ctx) {
    requireRole(ctx, OWNER, ANALYST);
    const d = ccActionSchema.parse(raw);
    const v = await lockVersion(conn, d.versionId, ctx);
    const [cc] = await conn.query('SELECT status FROM version_cost_centres WHERE version_id = ? AND cost_centre = ? FOR UPDATE', [d.versionId, d.costCentre]);
    invariant(cc && cc.status === 'DRAFT', 'Only draft cost centres can be submitted');
    const [n] = await conn.query('SELECT COUNT(*) AS n FROM budget_lines WHERE version_id = ? AND cost_centre = ?', [d.versionId, d.costCentre]);
    invariant(Number(n.n) > 0, 'Nothing to submit: the cost centre has no lines');
    await conn.query("UPDATE version_cost_centres SET status = 'SUBMITTED', submitted_by = ?, note = ? WHERE version_id = ? AND cost_centre = ?", [ctx.actorId, d.note || null, d.versionId, d.costCentre]);
    return [await ccChange(conn, d.versionId, d.costCentre, v.company_code)];
  },

  async 'costCentre.return'(conn, raw, ctx) {
    requireRole(ctx, ANALYST, CFO);
    const d = ccActionSchema.parse(raw);
    const v = await lockVersion(conn, d.versionId, ctx);
    invariant(v.status === 'OPEN', 'Version is approved and locked');
    invariant(d.note.trim().length >= 5, 'Explain why the submission is returned');
    const [cc] = await conn.query('SELECT status FROM version_cost_centres WHERE version_id = ? AND cost_centre = ? FOR UPDATE', [d.versionId, d.costCentre]);
    invariant(cc && cc.status === 'SUBMITTED', 'Only submitted cost centres can be returned');
    await conn.query("UPDATE version_cost_centres SET status = 'DRAFT', note = ? WHERE version_id = ? AND cost_centre = ?", [d.note, d.versionId, d.costCentre]);
    return [await ccChange(conn, d.versionId, d.costCentre, v.company_code)];
  },

  async 'version.approve'(conn, raw, ctx) {
    requireRole(ctx, CFO);
    const { versionId } = approveSchema.parse(raw);
    const v = await lockVersion(conn, versionId, ctx);
    invariant(v.status === 'OPEN', 'Already approved');
    const [pending] = await conn.query("SELECT COUNT(*) AS n FROM version_cost_centres WHERE version_id = ? AND status <> 'SUBMITTED'", [versionId]);
    invariant(Number(pending.n) === 0, `${pending.n} cost centre(s) have not submitted yet`);
    await conn.query("UPDATE version_cost_centres SET status = 'APPROVED' WHERE version_id = ?", [versionId]);
    await conn.query("UPDATE versions SET status = 'APPROVED', approved_by = ? WHERE id = ?", [ctx.actorId, versionId]);
    const [after] = await conn.query('SELECT * FROM versions WHERE id = ?', [versionId]);
    const ccs = await conn.query('SELECT cost_centre FROM version_cost_centres WHERE version_id = ?', [versionId]);
    const changes = [versionChange(after)];
    for (const c of ccs) changes.push(await ccChange(conn, versionId, c.cost_centre, v.company_code));
    return changes;
  },

  /** Load one month of GL actuals (replaces the month) and mark it closed. Months close in order. */
  async 'actuals.load'(conn, raw, ctx) {
    requireRole(ctx, ANALYST);
    const d = actualsLoadSchema.parse(raw);
    if (!ctx.scopes.includes(d.companyCode)) throw new DomainError('Not scoped to company', 'FORBIDDEN');
    await conn.query('SELECT code FROM companies WHERE code = ? FOR UPDATE', [d.companyCode]);
    const [cm] = await conn.query('SELECT COALESCE(MAX(month), 0) AS m FROM closed_months WHERE company_code = ? AND fiscal_year = ?', [d.companyCode, d.fiscalYear]);
    invariant(d.month === Number(cm.m) + 1 || d.month === Number(cm.m), `Next month to load is ${Number(cm.m) + 1}`);
    await conn.query('DELETE FROM actuals WHERE company_code = ? AND fiscal_year = ? AND month = ?', [d.companyCode, d.fiscalYear, d.month]);
    const changes: Change[] = [];
    const merged = new Map<string, { costCentre: string; account: string; amount: number }>();
    for (const r of d.rows) {
      const k = `${r.costCentre}|${r.account}`;
      merged.set(k, { ...r, amount: (merged.get(k)?.amount ?? 0) + r.amount });
    }
    for (const r of merged.values()) {
      await conn.query('INSERT INTO actuals (company_code, fiscal_year, month, cost_centre, account, amount) VALUES (?, ?, ?, ?, ?, ?)', [d.companyCode, d.fiscalYear, d.month, r.costCentre, r.account, r.amount]);
      const id = `${d.fiscalYear}:${d.month}:${r.costCentre}:${r.account}`;
      changes.push({ entity: 'actual', id, scope: d.companyCode, data: { id, fiscalYear: d.fiscalYear, month: d.month, ...r } });
    }
    await conn.query('INSERT IGNORE INTO closed_months (company_code, fiscal_year, month, loaded_by) VALUES (?, ?, ?, ?)', [d.companyCode, d.fiscalYear, d.month, ctx.actorId]);
    const id = `${d.companyCode}:${d.fiscalYear}:${d.month}`;
    changes.push({ entity: 'closedMonth', id, scope: d.companyCode, data: { id, companyCode: d.companyCode, fiscalYear: d.fiscalYear, month: d.month } });
    return changes;
  },

  async 'variance.comment'(conn, raw, ctx) {
    requireRole(ctx, OWNER, ANALYST);
    const d = commentSchema.parse(raw);
    const v = await lockVersion(conn, d.versionId, ctx);
    await conn.query(
      'INSERT INTO variance_comments (id, version_id, cost_centre, account, month, body, author) VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE body = VALUES(body), author = VALUES(author)',
      [d.id, d.versionId, d.costCentre, d.account, d.month, d.body, ctx.actorId],
    );
    const [row] = await conn.query('SELECT id FROM variance_comments WHERE version_id = ? AND cost_centre = ? AND account = ? AND month = ?', [d.versionId, d.costCentre, d.account, d.month]);
    const changes: Change[] = [{ entity: 'comment', id: row.id, scope: v.company_code, data: { ...d, id: row.id, author: ctx.actorId } }];
    if (row.id !== d.id) changes.push({ entity: 'comment', id: d.id, op: 'delete', scope: v.company_code, data: {} });
    return changes;
  },
};
