/**
 * Charts drawn with SVG. Missing values leave a gap, a touch shows the value
 * under the finger, and a screen reader hears one sentence per chart.
 */
import { useMemo, useState } from 'react';
import { Platform, View, type GestureResponderEvent } from 'react-native';
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { Row, T } from './kit';
import { radius, space, useTheme } from './theme';

export interface XY { x: number; y: number | null }
export interface Series { label: string; color: string; points: readonly XY[] }

const LEFT = 46;
const RIGHT = 10;
const TOP = 10;
const BOTTOM = 24;
/** Browsers draw SVG text in a serif font unless told otherwise. Phones use the system font. */
const LABEL = { fontSize: 12, fontFamily: Platform.OS === 'web' ? 'system-ui, sans-serif' : undefined };

// ---------- Scales (pure) ----------

const TIME_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400];

/** Smallest round step that needs at most `count` steps. Time steps follow the clock: 15 s, 30 s, 1 min. */
function niceStep(span: number, count: number, time: boolean): number {
  const raw = span / count;
  if (time) return TIME_STEPS.find((s) => s >= raw) ?? Math.ceil(raw / 86400) * 86400;
  const size = 10 ** Math.floor(Math.log10(raw));
  return size * ([1, 2, 5].find((s) => s * size >= raw * 0.999) ?? 10);
}

/** Round values inside the range. */
export function niceTicks(min: number, max: number, count = 4, time = false): number[] {
  if (!(max > min)) return [min];
  const step = niceStep(max - min, count, time);
  const out: number[] = [];
  for (let i = Math.ceil(min / step - 1e-6); i * step <= max + step * 1e-6; i++) out.push(Number((i * step).toPrecision(12)));
  return out;
}

export interface DomainOptions {
  /** Smallest range to show, so a flat road does not look like a mountain. */
  minSpan?: number;
  /** Make sure zero is on the chart. */
  zero?: boolean;
  /** Ignore the most extreme 2% at each end. The line then stops at the edge there. */
  trim?: boolean;
  time?: boolean;
}

/** Range of the vertical axis, widened to round numbers. Null when there is nothing to draw. */
export function domainOf(values: readonly (number | null)[], o: DomainOptions = {}): [number, number] | null {
  const v = values.filter((x): x is number => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const cut = o.trim ? Math.floor(v.length * 0.02) : 0;
  let lo = v[cut]!;
  let hi = v[v.length - 1 - cut]!;
  if (o.zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  const missing = (o.minSpan ?? 1) - (hi - lo);
  if (missing > 0) {
    // Values that cannot be negative should not get a negative axis.
    lo = lo >= 0 ? Math.max(0, lo - missing / 2) : lo - missing / 2;
    hi = Math.max(hi, lo + (o.minSpan ?? 1));
  }
  const step = niceStep(hi - lo, 4, !!o.time);
  return [Math.floor(lo / step + 1e-6) * step, Math.ceil(hi / step - 1e-6) * step];
}

/** Splits a line where values are missing. */
export function runsOf(points: readonly XY[]): { x: number; y: number }[][] {
  const out: { x: number; y: number }[][] = [];
  let open = false;
  for (const p of points) {
    if (p.y == null || !Number.isFinite(p.y)) { open = false; continue; }
    if (!open) out.push([]);
    open = true;
    out[out.length - 1]!.push({ x: p.x, y: p.y });
  }
  return out;
}

const n1 = (v: number) => v.toFixed(1);

function nearest(points: readonly XY[], x: number): XY | null {
  let best: XY | null = null;
  for (const p of points) if (!best || Math.abs(p.x - x) < Math.abs(best.x - x)) best = p;
  return best;
}

// ---------- Touch ----------

/**
 * Follows a finger across the plot. A vertical scroll may take the touch over,
 * so the page still scrolls when a swipe starts on a chart.
 */
function TouchLayer({ onX }: { onX: (x: number) => void }) {
  const move = (e: GestureResponderEvent) => onX(e.nativeEvent.locationX);
  return (
    <View
      style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 }}
      onStartShouldSetResponder={() => true} onMoveShouldSetResponder={() => true}
      onResponderGrant={move} onResponderMove={move} onResponderTerminationRequest={() => true}
    />
  );
}

function Header({ title, value, at }: { title: string; value: string; at?: string }) {
  return (
    <Row style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
      <T v="strong" style={{ flexShrink: 1 }}>{title}</T>
      <T v="small" tone="soft" style={{ flexShrink: 0, fontVariant: ['tabular-nums'] }}>
        {at ? `${at}  ` : ''}<T v="small" style={{ fontWeight: '700' }}>{value}</T>
      </T>
    </Row>
  );
}

// ---------- Line and area ----------

export interface ChartProps extends DomainOptions {
  title: string;
  series: readonly Series[];
  /** One sentence that a screen reader says instead of the picture. */
  summary: string;
  /** Shown at the top right until the person touches the chart, for example the average. */
  idle: string;
  formatX: (x: number) => string;
  formatY: (y: number) => string;
  /** Unit of the vertical axis. Written above the axis and after the touched value. */
  unit: string;
  /** Start of the horizontal axis, when that is before the first value. */
  xFrom?: number;
  /** Marks on the horizontal axis. Round numbers when left out. */
  xTicks?: readonly number[];
  /** Puts small values at the top. For pace, where less time is faster. */
  invert?: boolean;
  /** A first part of the line that should not be trusted yet. It is shaded and named below the chart. */
  early?: { until: number; label: string };
  height?: number;
}

function Plot({ area, title, series, summary, idle, formatX, formatY, unit, xFrom, xTicks, invert, early, height = 170, ...domain }: ChartProps & { area?: boolean }) {
  const { c } = useTheme();
  const [width, setWidth] = useState(0);
  const [cursor, setCursor] = useState<number | null>(null);
  const { minSpan, zero, trim, time } = domain;

  const g = useMemo(() => {
    const xs = series.flatMap((s) => s.points.map((p) => p.x));
    const range = domainOf(series.flatMap((s) => s.points.map((p) => p.y)), { minSpan, zero, trim, time });
    if (!range || xs.length < 2 || width < 120) return null;
    const x0 = xs.reduce((a, b) => Math.min(a, b), xFrom ?? Infinity);
    const x1 = xs.reduce((a, b) => Math.max(a, b));
    const right = width - RIGHT;
    const bottom = height - BOTTOM;
    const sx = (x: number) => LEFT + ((x - x0) / (x1 - x0 || 1)) * (right - LEFT);
    const sy = (y: number) => {
      const f = Math.max(0, Math.min(1, (y - range[0]) / (range[1] - range[0])));
      return invert ? TOP + f * (bottom - TOP) : bottom - f * (bottom - TOP);
    };
    const base = zero ? sy(0) : bottom;
    const paths = series.map((s) => {
      const runs = runsOf(s.points);
      const draw = (run: { x: number; y: number }[]) => run.map((p, i) => `${i ? 'L' : 'M'}${n1(sx(p.x))} ${n1(sy(p.y))}`).join('');
      return {
        // A lone value between two gaps gets a very short line, which shows as a dot.
        line: runs.map((r) => (r.length > 1 ? draw(r) : `${draw(r)}h0.1`)).join(''),
        fill: area ? runs.filter((r) => r.length > 1).map((r) => `${draw(r)}L${n1(sx(r[r.length - 1]!.x))} ${n1(base)}L${n1(sx(r[0]!.x))} ${n1(base)}Z`).join('') : '',
      };
    });
    return { x0, x1, right, bottom, sx, sy, paths, yTicks: niceTicks(range[0], range[1], 4, time), xTicks: xTicks?.filter((x) => x >= x0 && x <= x1) ?? niceTicks(x0, x1, 4) };
  }, [series, width, height, area, invert, minSpan, zero, trim, time, xFrom, xTicks]);

  // The cursor is kept as a value, so it stays right when the data changes.
  const at = g && cursor != null && cursor >= g.x0 && cursor <= g.x1 ? cursor : null;
  const hits = series.map((s) => (at == null ? null : nearest(s.points, at)));
  const hitX = hits.find((h) => h)?.x;
  const text = (y: number | null | undefined) => (y == null ? 'No data' : `${formatY(y)}${unit ? ` ${unit}` : ''}`);
  const last = (s: Series) => s.points[s.points.length - 1]?.y;

  return (
    <View accessible accessibilityRole="image" accessibilityLabel={`${title}. ${summary}`} style={{ gap: space.xs }}>
      {series.length > 1 ? (
        <>
          <Header title={title} at={hitX != null ? formatX(hitX) : undefined} value={hitX != null ? '' : idle} />
          <Row wrap gap={space.l}>
            {series.map((s, i) => (
              <Row key={s.label} gap={space.xs}>
                <View style={{ width: 14, height: 3, borderRadius: 2, backgroundColor: s.color }} />
                <T v="small" tone="soft">{s.label}</T>
                <T v="small" style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}>{text(hits[i] ? hits[i].y : last(s))}</T>
              </Row>
            ))}
          </Row>
        </>
      ) : <Header title={title} at={hitX != null ? formatX(hitX) : undefined} value={hitX != null ? text(hits[0]?.y) : idle} />}

      <View style={{ height }} onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}>
        {g ? (
          <Svg width={width} height={height}>
            {early && early.until > g.x0
              ? <Rect x={LEFT} y={TOP} width={g.sx(Math.min(early.until, g.x1)) - LEFT} height={g.bottom - TOP} fill={c.sunken} opacity={0.7} /> : null}
            {g.yTicks.map((y) => (
              <G key={y}>
                <Line x1={LEFT} x2={g.right} y1={g.sy(y)} y2={g.sy(y)} stroke={zero && y === 0 ? c.faint : c.line} strokeWidth={1} />
                <SvgText x={LEFT - 6} y={g.sy(y) + 4} {...LABEL} fill={c.soft} textAnchor="end">{formatY(y)}</SvgText>
              </G>
            ))}
            {g.xTicks.map((x) => {
              const px = g.sx(x);
              return (
                <SvgText key={x} x={px} y={height - 6} {...LABEL} fill={c.soft} textAnchor={px < LEFT + 18 ? 'start' : px > g.right - 18 ? 'end' : 'middle'}>
                  {formatX(x)}
                </SvgText>
              );
            })}
            {g.paths.map((p, i) => (
              <G key={series[i]!.label}>
                {p.fill ? <Path d={p.fill} fill={series[i]!.color} fillOpacity={0.12} /> : null}
                <Path d={p.line} stroke={series[i]!.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" fill="none" />
              </G>
            ))}
            {hitX != null ? <Line x1={g.sx(hitX)} x2={g.sx(hitX)} y1={TOP} y2={g.bottom} stroke={c.soft} strokeWidth={1} /> : null}
            {hits.map((h, i) => (h?.y != null
              ? <Circle key={series[i]!.label} cx={g.sx(h.x)} cy={g.sy(h.y)} r={5} fill={series[i]!.color} stroke={c.card} strokeWidth={2} /> : null))}
          </Svg>
        ) : null}
        {g ? <TouchLayer onX={(px) => setCursor(g.x0 + ((Math.max(LEFT, Math.min(g.right, px)) - LEFT) / (g.right - LEFT)) * (g.x1 - g.x0))} /> : null}
      </View>
      {early && g && early.until > g.x0 ? (
        <Row gap={6}>
          <View style={{ width: 14, height: 10, borderRadius: 3, backgroundColor: c.sunken }} />
          <T v="small" tone="soft">{early.label}</T>
        </Row>
      ) : null}
    </View>
  );
}

export const LineChart = (p: ChartProps) => <Plot {...p} />;
/** A line with a light fill below it. For one series only. */
export const AreaChart = (p: Omit<ChartProps, 'series'> & { series: readonly [Series] }) => <Plot {...p} area />;

// ---------- Bars ----------

export interface Bar {
  key: string;
  /** Short text under the bar. */
  label: string;
  /** Null means not known, or not here yet. It draws nothing, not a bar of zero. */
  value: number | null;
  /** Shown at the top right when touched. */
  detail: string;
  /** Marks today, for example. */
  strong?: boolean;
}

export function BarStrip({ title, bars, summary, idle, formatY, unit, time, minSpan, height = 130 }: {
  title: string; bars: readonly Bar[]; summary: string; idle: string; formatY: (y: number) => string; unit: string; height?: number;
} & Pick<DomainOptions, 'time' | 'minSpan'>) {
  const { c } = useTheme();
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const bottom = height - BOTTOM;
  const top = (domainOf(bars.map((b) => b.value), { zero: true, time, minSpan }) ?? [0, 1])[1];
  const slot = (width - LEFT - RIGHT) / Math.max(1, bars.length);
  const thick = Math.min(24, Math.max(4, slot - 6));
  const hit = bars.find((b) => b.key === picked);
  const sy = (y: number) => bottom - (y / top) * (bottom - TOP);

  return (
    <View accessible accessibilityRole="image" accessibilityLabel={`${title}. ${summary}`} style={{ gap: space.xs }}>
      <Header title={title} value={hit ? hit.detail : idle} />
      <View style={{ height }} onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}>
        {width > 120 ? (
          <Svg width={width} height={height}>
            {niceTicks(0, top, 2, time).map((y) => (
              <G key={y}>
                <Line x1={LEFT} x2={width - RIGHT} y1={sy(y)} y2={sy(y)} stroke={c.line} strokeWidth={1} />
                <SvgText x={LEFT - 6} y={sy(y) + 4} {...LABEL} fill={c.soft} textAnchor="end">{`${formatY(y)}${y && unit ? ` ${unit}` : ''}`}</SvgText>
              </G>
            ))}
            {bars.map((b, i) => {
              const x = LEFT + slot * i + (slot - thick) / 2;
              const y = b.value ? Math.min(sy(b.value), bottom - 3) : bottom;
              const r = Math.min(4, bottom - y);
              return (
                <G key={b.key}>
                  {b.value ? (
                    <Path fill={c.brand} opacity={hit && hit !== b ? 0.45 : 1}
                      d={`M${n1(x)} ${bottom}V${n1(y + r)}Q${n1(x)} ${n1(y)} ${n1(x + r)} ${n1(y)}H${n1(x + thick - r)}Q${n1(x + thick)} ${n1(y)} ${n1(x + thick)} ${n1(y + r)}V${bottom}Z`} />
                  ) : null}
                  <SvgText x={x + thick / 2} y={height - 6} {...LABEL} fontWeight={b.strong || hit === b ? '700' : '400'} fill={b.strong || hit === b ? c.ink : c.soft} textAnchor="middle">{b.label}</SvgText>
                </G>
              );
            })}
          </Svg>
        ) : null}
        {width > 120 ? <TouchLayer onX={(px) => setPicked(bars[Math.max(0, Math.min(bars.length - 1, Math.floor((px - LEFT) / slot)))]?.key ?? null)} /> : null}
      </View>
    </View>
  );
}

// ---------- Meter ----------

/** How far along something is. `label` is read aloud, so the bar is never the only signal. */
export function Meter({ ratio, tone = 'brand', label }: { ratio: number; tone?: 'brand' | 'go' | 'warn' | 'bad'; label: string }) {
  const { c } = useTheme();
  const track = { brand: c.brandSoft, go: c.goSoft, warn: c.warnSoft, bad: c.badSoft }[tone];
  const part = Math.max(0, Math.min(1, ratio));
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: Math.round(part * 100) }}
      style={{ height: 8, borderRadius: radius.full, backgroundColor: track, overflow: 'hidden' }}>
      <View style={{ width: `${part * 100}%`, height: 8, borderRadius: radius.full, backgroundColor: c[tone] }} />
    </View>
  );
}
