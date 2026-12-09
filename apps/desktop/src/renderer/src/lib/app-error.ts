import type { IpcErrorCode, IpcResult } from '@termhub/shared';
import type { Language } from '@termhub/shared/language';

// Relative imports: this module is unit-tested without the `@renderer` alias.
import { MESSAGES } from './i18n/messages';
import type { errors as ErrorMessages } from './i18n/messages/en/errors';
import { PRELOAD_MISSING_MESSAGE } from './termhub-api';

/** Which user action (or background load) produced an error. */
export type ErrorContext =
  | 'system'
  | 'sessions'
  | 'create'
  | 'attach'
  | 'detach'
  | 'terminal'
  | 'stop'
  | 'session-info'
  | 'session'
  | 'projects'
  | 'agents'
  | 'updates'
  | 'terminal-art'
  | 'appearance'
  | 'general'
  | 'ui-appearance'
  | 'workspace-preferences'
  | 'language';

/**
 * An error surfaced to the user. `message` is the raw text: Main's English
 * message (IpcError) or a renderer-side English text. Show it through
 * `errorMessage(error, language)`, never directly.
 */
export interface AppError {
  context: ErrorContext;
  code: string;
  message: string;
}

export function preloadMissing(context: ErrorContext): AppError {
  return { context, code: 'PRELOAD_MISSING', message: PRELOAD_MISSING_MESSAGE };
}

export function toAppError<T>(
  context: ErrorContext,
  result: Extract<IpcResult<T>, { ok: false }>,
): AppError {
  return { context, code: result.error.code, message: result.error.message };
}

/** Normalizes a rejected promise (IPC transport failure) into an AppError. */
export function fromThrown(context: ErrorContext, cause: unknown): AppError {
  const message = cause instanceof Error ? cause.message : String(cause);
  return { context, code: 'IPC_FAILURE', message };
}

/** Error codes with a localized message (every IpcErrorCode plus the renderer-side ones). */
export type KnownErrorCode = keyof (typeof ErrorMessages)['codes'];

// Compile-time check: every IPC error code has a localized message.
const IPC_CODES_COVERED: Readonly<Record<IpcErrorCode, unknown>> = MESSAGES.en.errors.codes;
void IPC_CODES_COVERED;

function isKnownCode(code: string, codes: object): code is KnownErrorCode {
  return Object.prototype.hasOwnProperty.call(codes, code);
}

/**
 * User-visible text of an error, in the interface language.
 *
 * - English: the raw message, unchanged (Main's messages are written in
 *   English and carry the precise detail).
 * - Other languages: the localized message of the error CODE. For codes
 *   whose raw message carries a detail that only Main or the system knows
 *   (a path reason, a macOS refusal, an agent detection reason, an
 *   unexpected error), the catalog entry is a function that appends that
 *   detail, which stays in English. Unknown codes fall back to the raw
 *   message.
 *
 * The code itself is never translated (shown next to the message,
 * `data-error-code`).
 */
export function errorMessage(error: Pick<AppError, 'code' | 'message'>, language: Language): string {
  if (language === 'en') return error.message;
  const codes = MESSAGES[language].errors.codes;
  if (!isKnownCode(error.code, codes)) return error.message;
  const entry = codes[error.code];
  return typeof entry === 'function' ? entry(error.message) : entry;
}
