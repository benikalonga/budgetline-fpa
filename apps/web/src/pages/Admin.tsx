import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type FormEvent } from 'react';
import { toMinor } from '@budgetline/shared';
import { Card, Field, PendingTag } from '../components/ui';
import { db } from '../db/local';
import { usePlan } from '../hooks/usePlan';
import { syncManager } from '../sync/manager';

export function Admin() {
  const { code, versions, currency, hasRole, actorId } = usePlan();
  const statuses = useLiveQuery(() => db.ccStatus.toArray(), [], []);
  const [v, setV] = useState({ fiscalYear: new Date().getFullYear() + 1, kind: 'BUDGET' as 'BUDGET' | 'FORECAST', label: '', basedOn: '' });
  const [a, setA] = useState({ fiscalYear: new Date().getFullYear(), month: 1, csv: '' });
  const [msg, setMsg] = useState('');

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const id = crypto.randomUUID();
    const data = { id, companyCode: code, fiscalYear: Number(v.fiscalYear), kind: v.kind, label: v.label, basedOn: v.basedOn || null };
    await db.versions.add({ ...data, closedThrough: 0, status: 'OPEN', createdBy: actorId, approvedBy: null, _pending: 1 });
    await syncManager.enqueue('version', 'create', data, { table: 'versions', id });
    setV({ ...v, label: '' });
  };

  const load = async (e: FormEvent) => {
    e.preventDefault();
    setMsg('');
    try {
      const rows = a.csv.split(/\r?\n/).map((r) => r.trim()).filter(Boolean).map((r) => {
        const [costCentre = '', account = '', amount = ''] = r.split(/[,;]/).map((s) => s.trim());
        return { costCentre: costCentre.toUpperCase(), account, amount: toMinor(amount, currency) };
      });
      await syncManager.enqueue('actuals', 'load', { companyCode: code, fiscalYear: Number(a.fiscalYear), month: Number(a.month), rows });
      setMsg(`Queued ${rows.length} actual row(s) for M${a.month}.`);
      setA({ ...a, csv: '' });
    } catch (err) {
      setMsg((err as Error).message);
    }
  };

  const ccReturn = (versionId: string, costCentre: string) => {
    const note = prompt('Reason for returning the submission');
    if (note && note.length >= 5) void syncManager.enqueue('costCentre', 'return', { versionId, costCentre, note });
  };

  return (
    <>
      {hasRole('FPA_ANALYST') && (
        <Card title="Create version">
          <form className="form" onSubmit={create}>
            <div className="grid">
              <Field label="Fiscal year"><input type="number" value={v.fiscalYear} onChange={(e) => setV({ ...v, fiscalYear: Number(e.target.value) })} /></Field>
              <Field label="Kind">
                <select value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value as typeof v.kind })}><option value="BUDGET">Budget</option><option value="FORECAST">Rolling forecast</option></select>
              </Field>
              <Field label="Label"><input value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} placeholder="e.g. Original budget, Q2 forecast" required /></Field>
              <Field label="Based on" hint="Forecasts copy the base version and replace closed months with actuals">
                <select value={v.basedOn} onChange={(e) => setV({ ...v, basedOn: e.target.value })}>
                  <option value="">(blank)</option>
                  {versions.filter((x) => x.fiscalYear === v.fiscalYear).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                </select>
              </Field>
            </div>
            <button className="primary" type="submit">Create</button>
          </form>
        </Card>
      )}
      {hasRole('FPA_ANALYST') && (
        <Card title="Load monthly actuals">
          <form className="form" onSubmit={load}>
            <div className="grid">
              <Field label="Fiscal year"><input type="number" value={a.fiscalYear} onChange={(e) => setA({ ...a, fiscalYear: Number(e.target.value) })} /></Field>
              <Field label="Fiscal month"><input type="number" min={1} max={12} value={a.month} onChange={(e) => setA({ ...a, month: Number(e.target.value) })} /></Field>
            </div>
            <Field label="Rows (cost centre, account, amount)" hint="Export from your general ledger. Loading a month closes it; months close in order.">
              <textarea rows={5} value={a.csv} onChange={(e) => setA({ ...a, csv: e.target.value })} placeholder={'CC_SALES,701,125000.00\nCC_OPS,622,4000.00'} required />
            </Field>
            <button className="primary" type="submit">Load & close month</button>
            {msg && <p className="muted">{msg}</p>}
          </form>
        </Card>
      )}
      <Card title="Versions">
        <ul className="list">
          {versions.map((x) => {
            const ccs = statuses.filter((s) => s.versionId === x.id);
            const ready = ccs.length > 0 && ccs.every((s) => s.status === 'SUBMITTED');
            return (
              <li key={x.id} style={{ display: 'block' }}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <strong>FY{x.fiscalYear} · {x.label} <span className="tag">{x.kind}</span> <span className={`tag ${x.status === 'APPROVED' ? 'tag-ok' : 'tag-warn'}`}>{x.status}</span> <PendingTag pending={x._pending} /></strong>
                  {hasRole('CFO') && x.status === 'OPEN' && <button className="primary" disabled={!ready} onClick={() => void syncManager.enqueue('version', 'approve', { versionId: x.id })}>Approve & lock</button>}
                </div>
                <div className="row">
                  {ccs.map((s) => (
                    <span key={s.id} className={`tag ${s.status === 'DRAFT' ? 'tag-warn' : 'tag-ok'}`}>
                      {s.costCentre}: {s.status}
                      {s.status === 'SUBMITTED' && hasRole('FPA_ANALYST', 'CFO') && x.status === 'OPEN' && <button style={{ minHeight: 24, padding: '0 0.4rem', marginLeft: 4 }} onClick={() => ccReturn(x.id, s.costCentre)}>return</button>}
                    </span>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      </Card>
    </>
  );
}
