import { describe, expect, it } from 'vitest';
import { formTrend, sessionLoad } from '../load';

const body = { maxHr: 190, restHr: 50 };
const none = { maxHr: null, restHr: null };
const hour = { movingS: 3600, avgHr: null as number | null, rpe: null as number | null };
/** Heart rate at a share of the reserve between rest and maximum. */
const hr = (share: number) => 50 + share * 140;

describe('session load', () => {
  it('scores 100 for an hour at the reference effort, by heart rate and by feel', () => {
    expect(sessionLoad({ ...hour, avgHr: hr(0.88) }, body)).toBe(100);
    expect(sessionLoad({ ...hour, rpe: 7 }, none)).toBe(100);
  });
  it('matches the published TRIMP formula', () => {
    // Banister: minutes x HRr x 0.64 x e^(1.92 HRr). 45 minutes at 60% of reserve is 54.7 TRIMP.
    const trimp = 45 * 0.6 * 0.64 * Math.exp(1.92 * 0.6);
    expect(trimp).toBeCloseTo(54.7, 1);
    const reference = 60 * 0.88 * 0.64 * Math.exp(1.92 * 0.88);
    expect(sessionLoad({ movingS: 2700, avgHr: hr(0.6), rpe: null }, body)).toBe(Math.round((trimp / reference) * 100));
  });
  it('grows with time in a straight line, and with intensity faster than that', () => {
    expect(sessionLoad({ movingS: 7200, avgHr: hr(0.88), rpe: null }, body)).toBe(200);
    const easy = sessionLoad({ ...hour, avgHr: hr(0.4) }, body)!;
    expect(sessionLoad({ ...hour, avgHr: hr(0.8) }, body)!).toBeGreaterThan(2 * easy);
  });
  it('prefers heart rate, and falls back to effort when heart rate cannot be used', () => {
    const both = { ...hour, avgHr: hr(0.88), rpe: 3 };
    expect(sessionLoad(both, body)).toBe(100);
    const byFeel = Math.round((60 * 3 * 100) / 420);
    expect(sessionLoad(both, none)).toBe(byFeel);
    expect(sessionLoad(both, { maxHr: 50, restHr: 50 })).toBe(byFeel);
    expect(sessionLoad(both, { maxHr: 40, restHr: 60 })).toBe(byFeel);
    expect(sessionLoad({ ...both, avgHr: null }, body)).toBe(byFeel);
  });
  it('stays in range when heart rate is below rest or above the maximum', () => {
    expect(sessionLoad({ ...hour, avgHr: 45 }, body)).toBe(0);
    expect(sessionLoad({ ...hour, avgHr: 210 }, body)).toBe(sessionLoad({ ...hour, avgHr: 190 }, body));
  });
  it('says nothing rather than guess', () => {
    expect(sessionLoad(hour, body)).toBeNull();
    expect(sessionLoad({ movingS: 0, avgHr: 150, rpe: 5 }, body)).toBeNull();
    expect(sessionLoad({ movingS: NaN, avgHr: 150, rpe: 5 }, body)).toBeNull();
  });
});

describe('form trend', () => {
  const days = (loads: number[]) => loads.map((load, day) => ({ day, load }));

  it('starts at zero and settles at the daily load', () => {
    const t = formTrend(days(Array<number>(400).fill(80)));
    expect(t[0]!.form).toBe(0);
    expect(t[399]!.fitness).toBeCloseTo(80, 1);
    expect(t[399]!.fatigue).toBeCloseTo(80, 5);
    expect(t[399]!.form).toBeCloseTo(0, 1);
  });
  it('covers 63% of the way in one time constant, as the model defines', () => {
    const t = formTrend(days(Array<number>(42).fill(100)));
    expect(t[41]!.fitness).toBeCloseTo(100 * (1 - Math.exp(-1)), 5);
    expect(t[6]!.fatigue).toBeCloseTo(100 * (1 - Math.exp(-1)), 5);
  });
  it('drops in hard weeks and rises with rest', () => {
    const t = formTrend(days([...Array<number>(60).fill(50), ...Array<number>(10).fill(150), ...Array<number>(10).fill(0)]));
    expect(t[70]!.form).toBeLessThan(-30);
    expect(t[79]!.form).toBeGreaterThan(10);
    expect(t[79]!.fatigue).toBeLessThan(t[70]!.fatigue / 2);
  });
  it('takes the form of the day from the days before it', () => {
    const [first, second] = formTrend(days([100, 0]));
    expect(first!.form).toBe(0);
    expect(second!.form).toBeCloseTo(first!.fitness - first!.fatigue, 10);
  });
  it('handles an empty list', () => {
    expect(formTrend([])).toEqual([]);
  });
});
