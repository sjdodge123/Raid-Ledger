/**
 * ROK-2371: error narrowing shared by the Google sign-in + link flows.
 * Never surfaces a message body, code, state, token, email or `sub`.
 */
import { pgErrorCode } from '../../common/pg-error.helpers';
import { CalendarProviderError } from '../../calendar-sync/providers/calendar-provider.errors';
import { GoogleSigninClaimError } from './google-signin-claims.helpers';

/** Postgres unique violation (23505), on the error or its `cause`. */
export function isUniqueViolation(err: unknown): boolean {
  return pgErrorCode(err) === '23505';
}

/**
 * A log-safe class for a failed code exchange: the error class plus the
 * already-sanitised provider reason / claim name (e.g.
 * `ProviderAuthError reason=redirect_uri_mismatch`). Nothing else.
 */
export function exchangeFailureClass(err: unknown): string {
  if (err instanceof CalendarProviderError) {
    return `${err.name} reason=${err.reason}`;
  }
  if (err instanceof GoogleSigninClaimError) {
    return `GoogleSigninClaimError claim=${err.claim}`;
  }
  return err instanceof Error ? err.constructor.name : 'unknown';
}
