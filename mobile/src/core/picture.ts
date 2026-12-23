import { simplify, toLocal } from './geo';
import type { LatLon } from './types';

/** How finely the line is drawn, as a share of the picture. Finer than this nobody sees, and it only makes the picture slow. */
const DETAIL = 1 / 400;

/**
 * The route as SVG path data that fills a box of `width` by `height` with `pad`
 * around it, north up, keeping its shape. Each piece is drawn on its own, so no
 * line joins two of them: that line would point at the hidden part. Empty when
 * there is nothing to draw.
 */
export function routeDrawing(pieces: readonly (readonly LatLon[])[], width: number, height: number, pad: number): string {
  const all = pieces.filter((p) => p.length > 1);
  if (!all.length) return '';
  const origin = all[0]![0]!;
  const local = all.map((p) => p.map((q) => toLocal(origin, q)));
  // A loop, because Math.min(...xs) runs out of stack on a long day out.
  let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const piece of local) {
    for (const { x, y } of piece) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const [spanX, spanY] = [Math.max(maxX - minX, 1), Math.max(maxY - minY, 1)];
  const scale = Math.min((width - 2 * pad) / spanX, (height - 2 * pad) / spanY);
  // Centred in the box. North is up, and SVG counts downwards.
  const left = (width - spanX * scale) / 2;
  const top = (height - spanY * scale) / 2;
  const tolerance = Math.max(spanX, spanY) * DETAIL;
  return all.map((piece) => {
    const thin = simplify(piece, tolerance);
    return thin.map((q, i) => {
      const { x, y } = toLocal(origin, q);
      return `${i ? 'L' : 'M'}${(left + (x - minX) * scale).toFixed(1)} ${(top + (maxY - y) * scale).toFixed(1)}`;
    }).join('');
  }).join('');
}
