import path from 'node:path';
import type { CommandSpec, QuoteCommandLine } from './types';

/** Tokens made only of these characters are typed as-is (contract). */
const SAFE_TOKEN = /^[A-Za-z0-9_@%+=:,./-]+$/;
/** C0 controls (incl. NUL, TAB, LF, CR, ESC), DEL and C1 controls. */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;

function quoteToken(token: unknown, label: string): string {
  if (typeof token !== 'string') throw new TypeError(`${label} must be a string`);
  if (CONTROL_CHARS.test(token)) throw new TypeError(`${label} contains a control character`);
  if (token.length === 0) return "''";
  // A leading "=" triggers zsh EQUALS expansion (`=ls` -> `/bin/ls`): quote it
  // even though it matches the safe charset. Quoting never changes the value.
  if (SAFE_TOKEN.test(token) && !token.startsWith('=')) return token;
  // Inside single quotes nothing is special except the quote itself: close,
  // emit an escaped quote, reopen.
  return `'${token.replaceAll("'", `'\\''`)}'`;
}

/**
 * Renders a CommandSpec as ONE line to type into the user's login shell
 * (zsh/bash/sh semantics). Every token is single-quoted unless it matches
 * [A-Za-z0-9_@%+=:,./-]+ (and does not start with "="). Tokens containing
 * control characters (NUL, newline, ESC, ...) throw a TypeError, so the output
 * never contains a newline. The executable must be an absolute path.
 */
export const quoteCommandLine: QuoteCommandLine = (spec: CommandSpec): string => {
  if (typeof spec !== 'object' || spec === null) throw new TypeError('Command spec must be an object');
  const { executable, args } = spec;
  if (typeof executable !== 'string' || !path.isAbsolute(executable)) {
    throw new TypeError('Command executable must be an absolute path');
  }
  if (!Array.isArray(args)) throw new TypeError('Command args must be an array');
  const tokens = [quoteToken(executable, 'Command executable')];
  args.forEach((arg: unknown, i) => tokens.push(quoteToken(arg, `Command argument #${i}`)));
  return tokens.join(' ');
};
