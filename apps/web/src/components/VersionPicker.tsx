import { usePlan } from '../hooks/usePlan';

export function VersionPicker() {
  const { versions, versionId, selectVersion } = usePlan();
  return (
    <select value={versionId} onChange={(e) => selectVersion(e.target.value)} style={{ width: 'auto' }} aria-label="Version">
      {versions.map((v) => <option key={v.id} value={v.id}>FY{v.fiscalYear} · {v.label} ({v.status})</option>)}
    </select>
  );
}
