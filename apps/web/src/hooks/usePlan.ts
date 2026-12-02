import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { formatMinor } from '@budgetline/shared';
import { db } from '../db/local';
import { useScope } from './useScope';

/** Company scope + the version selected on this device. */
export function usePlan() {
  const scope = useScope();
  const company = useLiveQuery(() => db.companies.get(scope.code), [scope.code]);
  const versions = useLiveQuery(() => db.versions.where('companyCode').equals(scope.code).reverse().sortBy('fiscalYear'), [scope.code], []);
  const [versionId, setVersionId] = useState(() => localStorage.getItem('version_id') ?? '');
  useEffect(() => {
    if (versions.length && !versions.some((v) => v.id === versionId)) setVersionId(versions[0]!.id);
  }, [versions, versionId]);
  const selectVersion = (id: string) => {
    localStorage.setItem('version_id', id);
    setVersionId(id);
  };
  const version = versions.find((v) => v.id === versionId);
  const currency = company?.currency ?? 'USD';
  return { ...scope, company, versions, version, versionId, selectVersion, currency, fmt: (n: number) => formatMinor(n, currency) };
}

export const MONTHS = ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8', 'M9', 'M10', 'M11', 'M12'];
