import { useEffect, useState } from 'react';
import { create } from 'zustand';

export type Topic = 'activity' | 'gear' | 'route' | 'stretch' | 'goal' | 'zone' | 'photo' | 'social';

const useVersions = create<Record<Topic, number>>(() => ({
  activity: 0, gear: 0, route: 0, stretch: 0, goal: 0, zone: 0, photo: 0, social: 0,
}));

const waiting = new Map<Topic, { again: boolean }>();
const GAP_MS = 300;
const raise = (topic: Topic) => useVersions.setState((s) => ({ [topic]: s[topic] + 1 }));

/**
 * Tells every open screen that a table changed. The first change shows at once.
 * More changes right after it are combined, so importing hundreds of files does
 * not make every screen reload hundreds of times.
 */
export function bump(topic: Topic): void {
  const open = waiting.get(topic);
  if (open) { open.again = true; return; }
  raise(topic);
  const entry = { again: false };
  waiting.set(topic, entry);
  setTimeout(() => {
    waiting.delete(topic);
    if (entry.again) bump(topic);
  }, GAP_MS);
}

/** Runs `work` after any of the topics change. Returns a function that stops it. */
export function onChange(topics: readonly Topic[], work: () => void): () => void {
  return useVersions.subscribe((now, before) => { if (topics.some((t) => now[t] !== before[t])) work(); });
}

export interface QueryState<T> { data: T | undefined; error: Error | null; loading: boolean }

/**
 * Runs a database query and runs it again when one of the topics changes.
 * `key` must contain every value the query depends on.
 */
export function useQuery<T>(key: string, topics: readonly Topic[], run: () => Promise<T>): QueryState<T> {
  const version = useVersions((s) => topics.map((t) => s[t]).join('.'));
  const [state, setState] = useState<QueryState<T> & { key: string }>({ data: undefined, error: null, loading: true, key });
  useEffect(() => {
    let live = true;
    run().then(
      (data) => { if (live) setState({ data, error: null, loading: false, key }); },
      (e: unknown) => { if (live) setState({ data: undefined, error: e instanceof Error ? e : new Error(String(e)), loading: false, key }); },
    );
    return () => { live = false; };
    // `run` is a new function on every render, so `key` stands in for it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version]);
  // Never show the previous key's data under a new key.
  return state.key === key ? state : { data: undefined, error: null, loading: true };
}
