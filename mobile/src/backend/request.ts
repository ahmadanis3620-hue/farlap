import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from './client';
import { BackendError, problemOf } from './errors';

interface Answer { data: unknown; error: { code?: string } | null; status?: number }

/**
 * Sends one request and returns its data. Every failure becomes a BackendError.
 * `Row` describes what the database returns; supabase/tests and the API tests
 * check that against the real SQL.
 */
export async function request<Row>(ask: (db: SupabaseClient) => PromiseLike<Answer>): Promise<Row> {
  if (!supabase) throw new BackendError('off');
  let answer: Answer;
  try {
    answer = await ask(supabase);
  } catch (e) {
    throw new BackendError(problemOf(e), e);
  }
  const { data, error, status } = answer;
  if (!error) return data as Row;
  let problem = problemOf(error, status);
  if (problem === 'unavailable' && ['42501', 'PT403'].includes(error.code ?? '')) problem = (await whyRefused(supabase)) ?? problem;
  throw new BackendError(problem, error);
}

/** The database refuses all writes alike, so look up whether the account itself is the reason. */
async function whyRefused(db: SupabaseClient): Promise<BackendError['problem'] | null> {
  try {
    const { data, error } = await db.rpc('me');
    if (error) return null;
    const me = (data as { suspended: boolean; terms_accepted_at: string | null }[])[0];
    if (!me || !me.terms_accepted_at) return 'no_profile';
    return me.suspended ? 'suspended' : null;
  } catch {
    return null;
  }
}

/** The signed-in person's id. Reads the saved session, so it works offline. */
export async function myId(): Promise<string> {
  if (!supabase) throw new BackendError('off');
  const { data, error } = await supabase.auth.getSession();
  if (data.session) return data.session.user.id;
  throw new BackendError(error ? problemOf(error) : 'signed_out', error ?? undefined);
}
