import { create } from 'zustand';
import { forgetLastAccount } from '../db/sync';
import { supabase } from './client';
import { BackendError, toBackendError } from './errors';
import { stop, visibleUntil } from './safety';

/** Sign-in by email code. There are no passwords to forget or leak. */

export interface SessionState {
  /** 'off' means this build has no backend. */
  status: 'off' | 'loading' | 'signed_out' | 'signed_in';
  userId: string | null;
  email: string | null;
}
const useStore = create<SessionState>(() => ({ status: supabase ? 'loading' : 'off', userId: null, email: null }));

// Fires once with the saved session, then on every change.
supabase?.auth.onAuthStateChange((event, session) => {
  const user = session?.user;
  // Also when the server ended the session. What is saved from now on must not go online by itself later.
  if (event === 'SIGNED_OUT') forgetLastAccount().catch(() => undefined);
  useStore.setState(user ? { status: 'signed_in', userId: user.id, email: user.email ?? null } : { status: 'signed_out', userId: null, email: null });
});

export const useSession = (): SessionState => useStore();

const cleanEmail = (email: string): string => email.trim().toLowerCase();

/** Sends a code by email. A new address gets an account once the code is entered. */
export async function sendCode(email: string): Promise<void> {
  if (!supabase) throw new BackendError('off');
  const to = cleanEmail(email);
  if (!/^\S+@\S+\.\S+$/.test(to)) throw new BackendError('bad_email');
  const { error } = await supabase.auth.signInWithOtp({ email: to, options: { shouldCreateUser: true } });
  if (error) throw toBackendError(error);
}

/** Signs in. Afterwards, getMe() returns null for someone who still needs a profile. */
export async function verifyCode(email: string, code: string): Promise<void> {
  if (!supabase) throw new BackendError('off');
  const token = code.replace(/\s/g, '');
  if (!/^\d{6,10}$/.test(token)) throw new BackendError('wrong_code');
  const { error } = await supabase.auth.verifyOtp({ email: cleanEmail(email), token, type: 'email' });
  if (error) throw toBackendError(error);
}

/**
 * Signs out on this phone, even when offline. Shared activities stay on the
 * server. Returns until when a Safety link stays visible because the phone could
 * not reach the server to end it, or null. Tell the person about that.
 */
export async function signOut(): Promise<number | null> {
  if (!supabase) return null;
  // Ending a safety link needs the session, so do it first.
  await stop().catch(() => false);
  // With 'local' the phone forgets the session before it tells the server.
  await supabase.auth.signOut({ scope: 'local' });
  await forgetLastAccount();
  return visibleUntil();
}
