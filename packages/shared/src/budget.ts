import { z } from 'zod';
import { allocate } from './money';
import { codeSchema, idSchema } from './sync';

/** Budgeting, phasing, rolling forecasts and variance analysis. Months are fiscal months 1..12. */
export type Months = number[]; // always length 12, minor units
export type AccountType = 'REVENUE' | 'EXPENSE' | 'CAPEX';
export type Phasing = 'EVEN' | 'SEASONAL' | 'CUSTOM';

export const ZERO_MONTHS = (): Months => Array.from({ length: 12 }, () => 0);

/** Retail-style seasonality used by the SEASONAL profile (weights only need to be relative). */
export const DEFAULT_SEASONALITY = [7, 7, 8, 8, 8, 8, 8, 8, 8, 9, 10, 11];

/** Spread an annual amount across 12 months; parts always sum exactly to the annual figure. */
export function phase(annual: number, profile: Exclude<Phasing, 'CUSTOM'>, weights: number[] = DEFAULT_SEASONALITY): Months {
  if (weights.length !== 12) throw new RangeError('Seasonality needs 12 weights');
  return allocate(annual, profile === 'EVEN' ? Array(12).fill(1) : weights);
}

export function total(m: Months): number {
  return m.reduce((a, b) => a + b, 0);
}

/** Year-to-date total through fiscal month `through` (1..12). */
export function ytd(m: Months, through: number): number {
  return m.slice(0, Math.max(0, Math.min(12, through))).reduce((a, b) => a + b, 0);
}

/**
 * Rolling forecast: closed months take actuals, open months keep the previous plan.
 * The result is the latest estimate (LE) for the year.
 */
export function rollForecast(previous: Months, actuals: Months, closedThrough: number): Months {
  return previous.map((v, i) => (i < closedThrough ? actuals[i] ?? 0 : v));
}

export interface Variance {
  actual: number;
  plan: number;
  variance: number;
  /** Variance as basis points of plan (null when plan is zero). */
  pctBps: number | null;
  favourable: boolean;
  needsComment: boolean;
}

/**
 * Revenue above plan is favourable; expense or capex above plan is unfavourable.
 * Commentary is required when the variance is material in BOTH absolute and relative terms.
 */
export function variance(actual: number, plan: number, type: AccountType, materiality: { amount: number; pctBps: number }): Variance {
  const v = actual - plan;
  const pctBps = plan === 0 ? null : Math.round((v * 10_000) / Math.abs(plan));
  const favourable = type === 'REVENUE' ? v >= 0 : v <= 0;
  const material = Math.abs(v) >= materiality.amount && (pctBps === null || Math.abs(pctBps) >= materiality.pctBps);
  return { actual, plan, variance: v, pctBps, favourable, needsComment: material && !favourable };
}

/** Workflow per cost centre inside a version. */
export type CcStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED';
export type VersionStatus = 'OPEN' | 'APPROVED';

export function canEdit(versionStatus: VersionStatus, ccStatus: CcStatus): boolean {
  return versionStatus === 'OPEN' && ccStatus === 'DRAFT';
}

/** Fiscal month (1..12) of a calendar month given the fiscal year start month. */
export function fiscalMonth(calendarMonth: number, startMonth: number): number {
  return ((calendarMonth - startMonth + 12) % 12) + 1;
}

const monthsSchema = z.array(z.number().int()).length(12);

export const lineUpsertSchema = z.object({
  id: idSchema,
  versionId: idSchema,
  costCentre: codeSchema,
  account: z.string().regex(/^\d{3,8}$/),
  phasing: z.enum(['EVEN', 'SEASONAL', 'CUSTOM']),
  annual: z.number().int(),
  months: monthsSchema.optional(),
  driver: z.object({ quantity: monthsSchema, unitRate: z.number().int() }).nullable().optional(),
  note: z.string().max(200).default(''),
  rowVersion: z.number().int().min(0),
});
export type LineUpsert = z.infer<typeof lineUpsertSchema>;

/** Resolve the 12 monthly values a line will store. */
export function resolveMonths(l: Pick<LineUpsert, 'phasing' | 'annual' | 'months' | 'driver'>): Months {
  if (l.driver) return l.driver.quantity.map((q) => q * l.driver!.unitRate);
  if (l.phasing === 'CUSTOM') {
    if (!l.months) throw new RangeError('CUSTOM phasing needs 12 monthly values');
    return l.months;
  }
  return phase(l.annual, l.phasing);
}

export const actualsLoadSchema = z.object({
  companyCode: codeSchema,
  fiscalYear: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
  rows: z.array(z.object({ costCentre: codeSchema, account: z.string().regex(/^\d{3,8}$/), amount: z.number().int() })).max(5000),
});
