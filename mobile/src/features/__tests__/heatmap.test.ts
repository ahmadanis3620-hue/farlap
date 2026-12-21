import { describe, expect, it } from 'vitest';
import { at, rng } from '../../core/__tests__/helpers';
import { encodePolyline } from '../../core/geo';
import type { Sport } from '../../core/types';
import { HEAT_LIMIT, heatChoices, heatOpacity, prepareHeat, usualArea, type HeatSource } from '../heatmap';

const ALL = { sport: null, year: null };
const source = (id: string, o: { sport?: Sport; year?: number; preview?: string | null } = {}): HeatSource => ({
  id, sport: o.sport ?? 'run', startedAt: new Date(o.year ?? 2026, 5, 1).getTime(),
  preview: o.preview === undefined ? encodePolyline([at(0), at(100), at(100, 100)]) : o.preview,
});

describe('prepareHeat', () => {
  const list = [source('a'), source('b', { sport: 'ride' }), source('c', { year: 2025 }), source('d', { preview: null }), source('e', { sport: 'ride', year: 2025 })];
  const ids = (f: Parameters<typeof prepareHeat>[1]) => prepareHeat(list, f).pieces.map((p) => p.id);
  it('filters by sport and year', () => {
    expect(ids(ALL)).toEqual(['a', 'b', 'c', 'e']);
    expect(ids({ sport: 'ride', year: null })).toEqual(['b', 'e']);
    expect(ids({ sport: 'ride', year: 2025 })).toEqual(['e']);
    expect(ids({ sport: 'swim', year: null })).toEqual([]);
  });
  it('offers only sports and years that have a map', () => {
    expect(heatChoices([...list, source('f', { sport: 'swim', year: 2019, preview: null })])).toEqual({ sports: ['ride', 'run'], years: [2026, 2025] });
  });
  it('keeps the newest and says so when there are too many', () => {
    const h = prepareHeat(list, ALL, { activities: 2, points: 1000 });
    expect(h.pieces.map((p) => p.id)).toEqual(['a', 'b']);
    expect(h).toMatchObject({ total: 4, capped: true });
    expect(prepareHeat(list, ALL, { activities: 4, points: 1000 }).capped).toBe(false);
    expect(prepareHeat(list, ALL, { activities: 99, points: 4 })).toMatchObject({ capped: true, pieces: [{ id: 'a' }, { id: 'b' }] });
  });
  it('skips a damaged line without failing or claiming it was capped', () => {
    const h = prepareHeat([source('bad', { preview: '_p~iF~ps|' }), source('one', { preview: encodePolyline([at(0)]) }), source('ok')], ALL);
    expect(h.pieces.map((p) => p.id)).toEqual(['ok']);
    expect(h.capped).toBe(false);
  });
  it('copes with 5,000 activities', () => {
    const next = rng(1);
    const many = Array.from({ length: 5000 }, (_, i) => source(`${i}`, {
      preview: encodePolyline(Array.from({ length: 150 }, (_, k) => at(k * 40 + next() * 30, next() * 5000))),
    }));
    const start = performance.now();
    const h = prepareHeat(many, ALL);
    const points = h.pieces.reduce((n, p) => n + p.points.length, 0);
    expect(h.capped).toBe(true);
    expect(h.total).toBe(5000);
    expect(points).toBeLessThan(HEAT_LIMIT.points + 150);
    expect(h.pieces.length).toBeGreaterThan(1000);
    expect(usualArea(h.pieces)).not.toBeNull();
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe('usualArea', () => {
  const piece = (id: string, north: number) => ({ id, points: [at(north), at(north + 1000, 500)] });
  it('opens on the place used most, not on a single trip far away', () => {
    const b = usualArea([piece('1', 0), piece('2', 3000), piece('trip', 900_000)])!;
    expect(b.maxLat - b.minLat).toBeLessThan(0.1);
    expect(b.minLat).toBeCloseTo(at(0).lat, 4);
  });
  it('has no area without activities', () => expect(usualArea([])).toBeNull());
});

it('draws lines fainter as there are more of them, but never invisible', () => {
  expect(heatOpacity(1)).toBeGreaterThan(heatOpacity(50));
  expect(heatOpacity(100_000)).toBeGreaterThanOrEqual(0.18);
});
