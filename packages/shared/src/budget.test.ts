import { describe, expect, it } from 'vitest';
import { canEdit, fiscalMonth, phase, resolveMonths, rollForecast, total, variance, ytd } from './budget';

describe('phase', () => {
  it('spreads evenly with exact totals', () => {
    const m = phase(100_000, 'EVEN');
    expect(m).toHaveLength(12);
    expect(total(m)).toBe(100_000);
    expect(Math.max(...m) - Math.min(...m)).toBeLessThanOrEqual(1);
  });
  it('applies seasonality', () => {
    const m = phase(1_000_000, 'SEASONAL');
    expect(total(m)).toBe(1_000_000);
    expect(m[11]).toBeGreaterThan(m[0]!);
  });
});

describe('resolveMonths', () => {
  it('supports driver-based lines', () => {
    const q = Array(12).fill(3);
    expect(total(resolveMonths({ phasing: 'EVEN', annual: 0, driver: { quantity: q, unitRate: 150_000 } }))).toBe(5_400_000);
  });
  it('requires 12 values for custom phasing', () => {
    expect(() => resolveMonths({ phasing: 'CUSTOM', annual: 0 })).toThrow();
  });
});

describe('forecast & ytd', () => {
  it('replaces closed months with actuals', () => {
    const prev = Array(12).fill(100);
    const act = [90, 110, 120, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const le = rollForecast(prev, act, 3);
    expect(le.slice(0, 4)).toEqual([90, 110, 120, 100]);
    expect(total(le)).toBe(1_220);
    expect(ytd(le, 3)).toBe(320);
  });
  it('maps calendar to fiscal months', () => {
    expect(fiscalMonth(7, 7)).toBe(1);
    expect(fiscalMonth(6, 7)).toBe(12);
    expect(fiscalMonth(1, 1)).toBe(1);
  });
});

describe('variance', () => {
  const mat = { amount: 1_000, pctBps: 1_000 };
  it('classifies by account type', () => {
    expect(variance(12_000, 10_000, 'REVENUE', mat)).toMatchObject({ variance: 2_000, pctBps: 2_000, favourable: true, needsComment: false });
    expect(variance(12_000, 10_000, 'EXPENSE', mat)).toMatchObject({ favourable: false, needsComment: true });
  });
  it('requires both absolute and relative materiality', () => {
    expect(variance(10_500, 10_000, 'EXPENSE', mat).needsComment).toBe(false);
    expect(variance(1_100_000, 1_000_000, 'EXPENSE', { amount: 1_000, pctBps: 1_500 }).needsComment).toBe(false);
    expect(variance(5_000, 0, 'EXPENSE', mat)).toMatchObject({ pctBps: null, needsComment: true });
  });
  it('gates editing on workflow state', () => {
    expect(canEdit('OPEN', 'DRAFT')).toBe(true);
    expect(canEdit('OPEN', 'SUBMITTED')).toBe(false);
    expect(canEdit('APPROVED', 'DRAFT')).toBe(false);
  });
});
