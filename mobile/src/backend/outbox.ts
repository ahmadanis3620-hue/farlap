export const PUSH_EVERY_MS = 15_000;
/** The server refuses more than this in one update. */
const MAX_BATCH = 120;
/** About 24 hours without a connection. */
const MAX_WAITING = 5760;

export interface SafetyPoint { t: number; lat: number; lon: number }
export interface Outbox { add: (points: readonly SafetyPoint[]) => void; clear: () => void }

/**
 * Collects positions and passes them to `send` at most once per `every` ms. It
 * keeps one position per interval plus the newest, so a long gap in coverage
 * becomes one small update. When `send` fails, the positions wait for the next turn.
 */
export function newOutbox(every: number, send: (points: SafetyPoint[]) => Promise<void>): Outbox {
  let waiting: SafetyPoint[] = [];
  let sentT = -Infinity;
  let nextAt = 0;
  let busy = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** Goes up on clear(), so an update that is still on its way cannot touch what comes after. */
  let round = 0;

  async function flush(): Promise<void> {
    if (busy || !waiting.length) return;
    const wait = nextAt - Date.now();
    if (wait > 0) {
      timer ??= setTimeout(() => { timer = null; void flush(); }, wait);
      return;
    }
    busy = true;
    nextAt = Date.now() + every;
    const mine = round;
    // Newest first: where someone is now matters more than where they were.
    const batch = waiting.slice(-MAX_BATCH);
    const ok = await send(batch).then(() => true, () => false);
    if (mine !== round) return;
    if (ok) {
      const sent = new Set(batch);
      waiting = waiting.filter((p) => !sent.has(p));
      sentT = Math.max(sentT, batch[batch.length - 1]!.t);
    }
    busy = false;
    void flush();
  }

  return {
    add(points) {
      for (const p of points) {
        const last = waiting[waiting.length - 1];
        const before = waiting[waiting.length - 2]?.t ?? sentT;
        if (last && last.t - before < every) waiting[waiting.length - 1] = p;
        else waiting.push(p);
      }
      waiting = waiting.slice(-MAX_WAITING);
      void flush();
    },
    clear() {
      round++;
      waiting = [];
      sentT = -Infinity;
      nextAt = 0;
      busy = false;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
