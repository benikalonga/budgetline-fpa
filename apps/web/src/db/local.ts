import type { Table } from 'dexie';
import type { AccountType, CcStatus, Months, Phasing, VersionStatus } from '@budgetline/shared';
import { BASE_STORES, BaseDb, type Pending } from './base';

export interface Company { id: string; code: string; name: string; currency: 'USD' | 'CDF' | 'EUR' | 'XAF'; fiscalStartMonth: number; materialityAmount: number; materialityBps: number }
export interface CostCentre { id: string; code: string; name: string; companyCode: string }
export interface Account { id: string; code: string; name: string; type: AccountType }
export interface Version extends Pending { id: string; companyCode: string; fiscalYear: number; kind: 'BUDGET' | 'FORECAST'; label: string; basedOn: string | null; closedThrough: number; status: VersionStatus; createdBy: string; approvedBy: string | null }
export interface CcStatusRow extends Pending { id: string; versionId: string; costCentre: string; status: CcStatus; submittedBy: string | null; note: string | null }
export interface Line extends Pending { id: string; versionId: string; costCentre: string; account: string; phasing: Phasing; months: Months; annual: number; driver: { quantity: number[]; unitRate: number } | null; note: string; rowVersion: number; updatedBy: string }
export interface Actual { id: string; fiscalYear: number; month: number; costCentre: string; account: string; amount: number }
export interface ClosedMonth { id: string; companyCode: string; fiscalYear: number; month: number }
export interface Comment extends Pending { id: string; versionId: string; costCentre: string; account: string; month: number; body: string; author: string }

class BudgetDb extends BaseDb {
  declare companies: Table<Company, string>;
  declare costCentres: Table<CostCentre, string>;
  declare accounts: Table<Account, string>;
  declare versions: Table<Version, string>;
  declare ccStatus: Table<CcStatusRow, string>;
  declare lines: Table<Line, string>;
  declare actuals: Table<Actual, string>;
  declare closedMonths: Table<ClosedMonth, string>;
  declare comments: Table<Comment, string>;

  constructor() {
    super('budgetline');
    this.version(1).stores({
      ...BASE_STORES,
      companies: 'id',
      costCentres: 'id, companyCode',
      accounts: 'id',
      versions: 'id, companyCode, fiscalYear',
      ccStatus: 'id, versionId',
      lines: 'id, versionId, [versionId+costCentre]',
      actuals: 'id, fiscalYear, [fiscalYear+costCentre]',
      closedMonths: 'id, [companyCode+fiscalYear]',
      comments: 'id, versionId',
    });
  }
}

export const db = new BudgetDb();

export const ENTITY_TABLES: Record<string, string> = {
  company: 'companies',
  costCentre: 'costCentres',
  account: 'accounts',
  version: 'versions',
  ccStatus: 'ccStatus',
  line: 'lines',
  actual: 'actuals',
  closedMonth: 'closedMonths',
  comment: 'comments',
};
