import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { canEdit, fromMinor, resolveMonths, toMinor, total, type Phasing } from '@budgetline/shared';
import { Card, Empty, Field, PendingTag } from '../components/ui';
import { VersionPicker } from '../components/VersionPicker';
import { db, type Line } from '../db/local';
import { MONTHS, usePlan } from '../hooks/usePlan';
import { syncManager } from '../sync/manager';

interface Draft { account: string; phasing: Phasing; annual: string; months: string[]; driverQty: string; driverRate: string; note: string }

export function Plan() {
  const { code, version, versionId, currency, fmt, actorId, hasRole } = usePlan();
  const ccs = useLiveQuery(() => db.costCentres.where('companyCode').equals(code).sortBy('code'), [code], []);
  const [cc, setCc] = useState('');
  const costCentre = cc || ccs[0]?.code || '';
  const accounts = useLiveQuery(() => db.accounts.toArray(), [], []);
  const lines = useLiveQuery(() => db.lines.where('[versionId+costCentre]').equals([versionId, costCentre]).toArray(), [versionId, costCentre], []);
  const status = useLiveQuery(() => db.ccStatus.get(`${versionId}:${costCentre}`), [versionId, costCentre]);
  const editable = !!version && !!status && canEdit(version.status, status.status);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');

  const edit = (account: string, l?: Line) =>
    setDraft({
      account,
      phasing: l?.phasing ?? 'EVEN',
      annual: l ? fromMinor(l.annual, currency) : '',
      months: (l?.months ?? Array(12).fill(0)).map((m) => fromMinor(m, currency)),
      driverQty: l?.driver ? l.driver.quantity.join(',') : '',
      driverRate: l?.driver ? fromMinor(l.driver.unitRate, currency) : '',
      note: l?.note ?? '',
    });

  const save = async () => {
    if (!draft || !version) return;
    setError('');
    try {
      const existing = lines.find((l) => l.account === draft.account);
      const driver = draft.driverQty ? { quantity: draft.driverQty.split(',').map((q) => Number(q.trim())), unitRate: toMinor(draft.driverRate, currency) } : null;
      if (driver && (driver.quantity.length !== 12 || driver.quantity.some((q) => !Number.isInteger(q)))) return setError('Driver needs 12 whole-number quantities');
      const payload = {
        id: existing?.id ?? crypto.randomUUID(),
        versionId,
        costCentre,
        account: draft.account,
        phasing: draft.phasing,
        annual: draft.annual ? toMinor(draft.annual, currency) : 0,
        months: draft.phasing === 'CUSTOM' ? draft.months.map((m) => toMinor(m || '0', currency)) : undefined,
        driver,
        note: draft.note,
        rowVersion: existing?.rowVersion ?? 0,
      };
      const months = resolveMonths(payload);
      for (let i = 0; i < version.closedThrough; i++) {
        if (months[i] !== (existing?.months[i] ?? 0)) return setError(`Month ${i + 1} is closed (actuals) and cannot change`);
      }
      await db.lines.put({ ...payload, months, annual: total(months), driver, updatedBy: actorId, _pending: 1 });
      await syncManager.enqueue('line', 'upsert', payload, existing ? undefined : { table: 'lines', id: payload.id });
      setDraft(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const submit = async () => {
    await db.ccStatus.update(`${versionId}:${costCentre}`, { status: 'SUBMITTED', submittedBy: actorId, _pending: 1 });
    await syncManager.enqueue('costCentre', 'submit', { versionId, costCentre });
  };

  if (!version) return <Card><Empty>No version selected.</Empty></Card>;
  const totals = Array.from({ length: 12 }, (_, i) => lines.reduce((s, l) => s + (l.months[i] ?? 0), 0));

  return (
    <>
      <Card title="Plan entry" actions={<VersionPicker />}>
        <div className="row">
          <select value={costCentre} onChange={(e) => { setCc(e.target.value); setDraft(null); }} style={{ width: 'auto' }}>
            {ccs.map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
          </select>
          <span className={`tag ${editable ? 'tag-ok' : 'tag-warn'}`}>{status?.status ?? '…'}</span>
          {status?.note && <span className="muted">“{status.note}”</span>}
          {editable && hasRole('BUDGET_OWNER', 'FPA_ANALYST') && lines.length > 0 && <button className="primary" onClick={() => void submit()}>Submit for review</button>}
        </div>
        <table>
          <thead><tr><th>Account</th>{MONTHS.map((m) => <th key={m} className="num">{m}</th>)}<th className="num">Year</th><th /></tr></thead>
          <tbody>
            {accounts.map((a) => {
              const l = lines.find((x) => x.account === a.code);
              return (
                <tr key={a.code}>
                  <td>{a.code} {a.name} <span className="tag">{a.type}</span> {l && <PendingTag pending={l._pending} />}</td>
                  {MONTHS.map((m, i) => <td key={m} className="num" style={{ opacity: i < version.closedThrough ? 0.6 : 1 }}>{l ? fmt(l.months[i] ?? 0) : ''}</td>)}
                  <td className="num"><strong>{l ? fmt(l.annual) : '-'}</strong></td>
                  <td>{editable && <button onClick={() => edit(a.code, l)}>Edit</button>}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot><tr><td>Net (all accounts)</td>{totals.map((t, i) => <td key={i} className="num">{fmt(t)}</td>)}<td className="num">{fmt(total(totals))}</td><td /></tr></tfoot>
        </table>
        {version.closedThrough > 0 && <p className="muted">Greyed months are closed and hold actuals.</p>}
      </Card>
      {draft && (
        <Card title={`Edit ${draft.account} · ${costCentre}`}>
          <div className="form">
            <div className="grid">
              <Field label="Phasing">
                <select value={draft.phasing} onChange={(e) => setDraft({ ...draft, phasing: e.target.value as Phasing })}>
                  <option value="EVEN">Even</option><option value="SEASONAL">Seasonal profile</option><option value="CUSTOM">Custom months</option>
                </select>
              </Field>
              {draft.phasing !== 'CUSTOM' && !draft.driverQty && (
                <Field label={`Annual amount (${currency})`}><input inputMode="decimal" value={draft.annual} onChange={(e) => setDraft({ ...draft, annual: e.target.value })} /></Field>
              )}
              <Field label="Driver quantities (12, comma separated)" hint="Optional, e.g. headcount per month"><input value={draft.driverQty} onChange={(e) => setDraft({ ...draft, driverQty: e.target.value })} /></Field>
              {draft.driverQty && <Field label={`Unit rate (${currency})`}><input inputMode="decimal" value={draft.driverRate} onChange={(e) => setDraft({ ...draft, driverRate: e.target.value })} /></Field>}
            </div>
            {draft.phasing === 'CUSTOM' && !draft.driverQty && (
              <div className="grid">
                {MONTHS.map((m, i) => (
                  <Field key={m} label={m}>
                    <input inputMode="decimal" value={draft.months[i]} disabled={i < version.closedThrough} onChange={(e) => setDraft({ ...draft, months: draft.months.map((x, k) => (k === i ? e.target.value : x)) })} />
                  </Field>
                ))}
              </div>
            )}
            <Field label="Assumption note"><input value={draft.note} maxLength={200} onChange={(e) => setDraft({ ...draft, note: e.target.value })} /></Field>
            <div className="row"><button className="primary" onClick={() => void save()}>Save line</button><button onClick={() => setDraft(null)}>Cancel</button></div>
            {error && <p className="error">{error}</p>}
          </div>
        </Card>
      )}
    </>
  );
}
