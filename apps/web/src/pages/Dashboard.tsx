import { useLiveQuery } from 'dexie-react-hooks';
import { Card, Empty, Stat } from '../components/ui';
import { VersionPicker } from '../components/VersionPicker';
import { db } from '../db/local';
import { usePlan } from '../hooks/usePlan';

export function Dashboard() {
  const { version, versionId, fmt, code } = usePlan();
  const data = useLiveQuery(async () => {
    const [lines, accounts, ccs, statuses] = await Promise.all([
      db.lines.where('versionId').equals(versionId).toArray(),
      db.accounts.toArray(),
      db.costCentres.where('companyCode').equals(code).toArray(),
      db.ccStatus.where('versionId').equals(versionId).toArray(),
    ]);
    const type = (a: string) => accounts.find((x) => x.code === a)?.type;
    const sum = (t: string) => lines.filter((l) => type(l.account) === t).reduce((s, l) => s + l.annual, 0);
    return { revenue: sum('REVENUE'), expense: sum('EXPENSE'), capex: sum('CAPEX'), ccs, statuses };
  }, [versionId, code]);

  if (!version) return <Card title="Overview"><Empty>No versions yet. An FP&A analyst creates one under “Versions & actuals”.</Empty></Card>;
  const op = (data?.revenue ?? 0) - (data?.expense ?? 0);
  return (
    <>
      <Card title={`FY${version.fiscalYear} · ${version.label}`} actions={<VersionPicker />}>
        <div className="grid">
          <Stat label="Revenue" value={fmt(data?.revenue ?? 0)} />
          <Stat label="Operating expense" value={fmt(data?.expense ?? 0)} />
          <Stat label="Operating result" value={fmt(op)} tone={op >= 0 ? 'ok' : 'danger'} />
          <Stat label="Margin" value={data?.revenue ? `${((op * 100) / data.revenue).toFixed(1)} %` : '-'} />
          <Stat label="Capex" value={fmt(data?.capex ?? 0)} />
          <Stat label="Status" value={version.status} tone={version.status === 'APPROVED' ? 'ok' : 'warn'} />
        </div>
        {version.kind === 'FORECAST' && <p className="muted">Latest estimate: months 1-{version.closedThrough} are actuals, the rest is forecast.</p>}
      </Card>
      <Card title="Submission status">
        <ul className="list">
          {data?.ccs.map((cc) => {
            const s = data.statuses.find((x) => x.costCentre === cc.code);
            return (
              <li key={cc.code}>
                <span>{cc.code} · {cc.name}</span>
                <span>
                  <span className={`tag ${s?.status === 'DRAFT' ? 'tag-warn' : 'tag-ok'}`}>{s?.status ?? '-'}</span>
                  {s?.note && <span className="muted"> {s.note}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      </Card>
    </>
  );
}
