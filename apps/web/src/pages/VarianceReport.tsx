import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { variance, ytd, ZERO_MONTHS } from '@budgetline/shared';
import { Card, Empty, Field } from '../components/ui';
import { VersionPicker } from '../components/VersionPicker';
import { db } from '../db/local';
import { usePlan } from '../hooks/usePlan';
import { syncManager } from '../sync/manager';

export function VarianceReport() {
  const { code, company, version, versionId, fmt, actorId } = usePlan();
  const closed = useLiveQuery(async () => (version ? (await db.closedMonths.where('[companyCode+fiscalYear]').equals([code, version.fiscalYear]).toArray()).length : 0), [code, version?.fiscalYear], 0);
  const [through, setThrough] = useState(0);
  const m = through || closed;
  const data = useLiveQuery(async () => {
    if (!version) return null;
    return {
      lines: await db.lines.where('versionId').equals(versionId).toArray(),
      actuals: await db.actuals.where('fiscalYear').equals(version.fiscalYear).toArray(),
      accounts: await db.accounts.toArray(),
      comments: await db.comments.where('versionId').equals(versionId).toArray(),
    };
  }, [versionId, version?.fiscalYear]);

  if (!version || !data || !company) return <Card><Empty>Select a version.</Empty></Card>;
  const mat = { amount: company.materialityAmount, pctBps: company.materialityBps };
  const keys = new Set([...data.lines.map((l) => `${l.costCentre}|${l.account}`), ...data.actuals.map((a) => `${a.costCentre}|${a.account}`)]);
  const rows = [...keys].sort().map((k) => {
    const [cc, acc] = k.split('|') as [string, string];
    const plan = data.lines.find((l) => l.costCentre === cc && l.account === acc)?.months ?? ZERO_MONTHS();
    const act = ZERO_MONTHS();
    for (const a of data.actuals) if (a.costCentre === cc && a.account === acc) act[a.month - 1] = a.amount;
    const type = data.accounts.find((a) => a.code === acc)?.type ?? 'EXPENSE';
    return { cc, acc, type, v: variance(ytd(act, m), ytd(plan, m), type, mat), comment: data.comments.find((c) => c.costCentre === cc && c.account === acc && c.month === m) };
  });

  const comment = async (cc: string, acc: string) => {
    const body = prompt('Variance explanation (10-500 characters)');
    if (!body || body.length < 10) return;
    const id = crypto.randomUUID();
    await db.comments.put({ id, versionId, costCentre: cc, account: acc, month: m, body, author: actorId, _pending: 1 });
    await syncManager.enqueue('variance', 'comment', { id, versionId, costCentre: cc, account: acc, month: m, body }, { table: 'comments', id });
  };

  const missing = rows.filter((r) => r.v.needsComment && !r.comment).length;
  return (
    <Card title={`Variance YTD through M${m}`} actions={<VersionPicker />}>
      <Field label="Through month" hint={`${closed} month(s) closed`}>
        <input type="number" min={1} max={12} value={m || ''} onChange={(e) => setThrough(Number(e.target.value))} style={{ width: 100 }} />
      </Field>
      {m === 0 && <Empty>No actuals loaded yet.</Empty>}
      {m > 0 && (
        <>
          <p className={missing ? 'error' : 'muted'}>{missing ? `${missing} material unfavourable variance(s) need commentary.` : 'All material variances are explained.'}</p>
          <table>
            <thead><tr><th>Cost centre</th><th>Account</th><th className="num">Plan</th><th className="num">Actual</th><th className="num">Variance</th><th className="num">%</th><th>Commentary</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.cc + r.acc}>
                  <td>{r.cc}</td><td>{r.acc} <span className="tag">{r.type}</span></td>
                  <td className="num">{fmt(r.v.plan)}</td><td className="num">{fmt(r.v.actual)}</td>
                  <td className="num"><span className={r.v.favourable ? 'tag tag-ok' : 'tag tag-danger'}>{fmt(r.v.variance)}</span></td>
                  <td className="num">{r.v.pctBps === null ? 'n/a' : `${(r.v.pctBps / 100).toFixed(1)}%`}</td>
                  <td>
                    {r.comment ? <span className="muted">{r.comment.body}</span> : r.v.needsComment ? <button onClick={() => void comment(r.cc, r.acc)}>Explain</button> : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Card>
  );
}
