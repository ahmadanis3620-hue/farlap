/** Everything that can go wrong with the social backend, in words for the person using the app. */

const MESSAGES = {
  off: 'This version of the app has no social features. Everything else works without them.',
  offline: 'You seem to be offline. Check your connection and try again.',
  signed_out: 'Sign in to do this.',
  no_profile: 'Choose a handle and accept the terms to do this.',
  suspended: 'Your account is suspended, so you cannot post or change things. You can still delete what you shared.',
  rate_limited: 'That was a lot in a short time. Wait a while, then try again.',
  /** Blocked, removed, private, or never existed. The server does not say which, on purpose. */
  unavailable: 'This is not available to you. It may have been removed.',
  handle_taken: 'Someone already uses that handle. Try another one.',
  invalid: 'Something in there is not allowed. Check it and try again.',
  words: 'Some of those words are not allowed here. Change them and try again.',
  wrong_code: 'That code is wrong or has expired. Check it, or ask for a new one.',
  bad_email: 'That email address does not work. Check it and try again.',
  unknown: 'Something went wrong on our side. Try again in a few minutes.',
} as const;
export type BackendProblem = keyof typeof MESSAGES;

/** `message` is safe to show as it is. The original error is in `cause`, for debugging only. */
export class BackendError extends Error {
  constructor(readonly problem: BackendProblem, cause?: unknown) {
    super(MESSAGES[problem], { cause });
    this.name = 'BackendError';
  }
}

interface RawError { code?: string | null; message?: string; name?: string; status?: number }

const AUTH_CODES: Record<string, BackendProblem> = {
  otp_expired: 'wrong_code', invalid_credentials: 'wrong_code', bad_code_verifier: 'wrong_code',
  over_email_send_rate_limit: 'rate_limited', over_request_rate_limit: 'rate_limited',
  email_address_invalid: 'bad_email', email_address_not_authorized: 'bad_email', validation_failed: 'bad_email',
  session_not_found: 'signed_out', session_expired: 'signed_out', refresh_token_not_found: 'signed_out',
  refresh_token_already_used: 'signed_out', bad_jwt: 'signed_out', no_authorization: 'signed_out', user_not_found: 'signed_out',
};

/** Works out what happened from a database, web API, sign-in, or network error. */
export function problemOf(error: unknown, httpStatus?: number): BackendProblem {
  if (error instanceof BackendError) return error.problem;
  const e = (typeof error === 'object' && error !== null ? error : { message: String(error) }) as RawError;
  const code = e.code ?? '';
  const status = httpStatus ?? e.status;
  const text = `${e.name ?? ''} ${e.message ?? ''}`;

  if (AUTH_CODES[code]) return AUTH_CODES[code];
  if (e.name === 'AuthRetryableFetchError' || status === 0
    || (!code && /network|fetch|timed? ?out|abort|connection/i.test(text))) return 'offline';
  if (/^PGRST30[0-3]$/.test(code) || status === 401 || e.name === 'AuthSessionMissingError') return 'signed_out';
  if (code === 'PT429' || status === 429) return 'rate_limited';
  if (code === '23505' && text.includes('profile_handle_key')) return 'handle_taken';
  // 42501: a grant or policy said no. 23503: it points at something that is gone.
  if (['42501', '23503', 'PT403', 'PT404', 'PGRST116'].includes(code)) return 'unavailable';
  // private.check_words() in the database.
  if (code === 'PT400' && e.message === 'words') return 'words';
  // 22xxx: the value has the wrong form. 23xxx: it breaks a rule.
  if (code === 'PT400' || /^2[23]/.test(code)) return 'invalid';
  return 'unknown';
}

export const toBackendError = (error: unknown, httpStatus?: number): BackendError =>
  error instanceof BackendError ? error : new BackendError(problemOf(error, httpStatus), error);
