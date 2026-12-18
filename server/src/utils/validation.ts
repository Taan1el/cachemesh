// Input checks shared by the routes. Every message says what was wrong and
// what is accepted, so it can be shown to the caller as it is.

import { LIMITS } from '../../../shared/limits.js';

export { LIMITS };

export type Check = string | undefined;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The body must be a JSON object (or absent) with no fields outside `allowed`. */
export function checkBodyShape(body: unknown, allowed: readonly string[]): Check {
  if (body === undefined) return undefined;
  if (!isRecord(body)) return 'The request body must be a JSON object.';
  const unknown = Object.keys(body).filter((field) => !allowed.includes(field));
  if (unknown.length === 0) return undefined;
  return `Unknown field${unknown.length === 1 ? '' : 's'} ${unknown.map((field) => `"${field}"`).join(', ')}. This route accepts ${allowed.map((field) => `"${field}"`).join(', ')}.`;
}

/** Query parameters outside `allowed` are refused. */
export function checkQueryShape(query: Record<string, unknown>, allowed: readonly string[]): Check {
  const unknown = Object.keys(query).filter((name) => !allowed.includes(name));
  if (unknown.length > 0) {
    return `Unknown query parameter${unknown.length === 1 ? '' : 's'} ${unknown.map((name) => `"${name}"`).join(', ')}. This route accepts ${allowed.map((name) => `"${name}"`).join(', ') || 'none'}.`;
  }
  const repeated = Object.entries(query).find(([, value]) => typeof value !== 'string');
  return repeated ? `Query parameter "${repeated[0]}" must appear once, as plain text.` : undefined;
}

/** A non-blank string of at most `max` characters. */
export function checkText(value: unknown, label: string, max: number): Check {
  if (typeof value !== 'string' || value.trim().length === 0) return `${label} must be a non-empty string`;
  if (value.length > max) return `${label} must be at most ${max} characters`;
  return undefined;
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
