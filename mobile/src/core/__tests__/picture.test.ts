import { describe, expect, it } from 'vitest';
import { routeDrawing } from '../picture';
import { at } from './helpers';

/** The corners of each drawn piece, as numbers. */
function piecesOf(d: string): { x: number; y: number }[][] {
  return d.split('M').filter(Boolean).map((piece) => piece.split('L').map((xy) => {
    const [x, y] = xy.trim().split(' ').map(Number);
    return { x: x!, y: y! };
  }));
}

describe('a route drawn for a picture', () => {
  it('is nothing when there is no line to draw', () => {
    expect(routeDrawing([], 300, 200, 8)).toBe('');
    expect(routeDrawing([[at(0)]], 300, 200, 8)).toBe('');
  });

  it('has north at the top and stays inside the box with its margin', () => {
    const north = [at(0), at(500), at(1000)];
    const [line] = piecesOf(routeDrawing([north], 300, 200, 10));
    expect(line!.length).toBeGreaterThanOrEqual(2);
    const first = line![0]!;
    const last = line![line!.length - 1]!;
    expect(last.y).toBeLessThan(first.y);
    expect(first.y).toBeCloseTo(190, 0);
    expect(last.y).toBeCloseTo(10, 0);
    expect(first.x).toBeCloseTo(150, 0);
  });

  it('keeps the shape: a wide route is not stretched to fill a tall box', () => {
    const east = [at(0, 0), at(0, 1000), at(100, 1000)];
    const points = piecesOf(routeDrawing([east], 200, 400, 0)).flat();
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(200, 0);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(20, 0);
  });

  it('never joins two pieces, as that line would point at the hidden part', () => {
    const d = routeDrawing([[at(0), at(300)], [at(600), at(900)]], 300, 300, 0);
    expect(d.match(/M/g)).toHaveLength(2);
  });

  it('draws a long day out with far fewer corners than points', () => {
    const many = Array.from({ length: 200_000 }, (_, i) => at(i * 0.5, 50 * Math.sin(i / 2000)));
    const d = routeDrawing([many], 300, 300, 0);
    expect(d.split('L').length).toBeLessThan(2000);
  });
});
