import type { Request, Response } from 'express';
import { STATUS_CODES } from 'node:http';

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

export interface ProblemOptions {
  /** Short, stable name for this kind of problem, used to build the `type` URN. */
  code?: string;
  /** What went wrong and how to fix it, safe to show to the caller. */
  detail: string;
  /** Text for the older `error` field. Defaults to `detail`. */
  error?: string;
  headers?: Record<string, string>;
}

/**
 * Sends an RFC 9457 problem response. The body also keeps the `success` and
 * `error` fields every earlier error response had, so existing clients keep working.
 */
export function sendProblem(req: Request | undefined, res: Response, status: number, options: ProblemOptions): void {
  const body: Record<string, unknown> = {
    type: options.code ? `urn:cachemesh:problem:${options.code}` : 'about:blank',
    title: STATUS_CODES[status] ?? 'Error',
    status,
    detail: options.detail,
  };
  if (req?.id) body.instance = `urn:cachemesh:request:${req.id}`;
  body.success = false;
  body.error = options.error ?? options.detail;

  for (const [name, value] of Object.entries(options.headers ?? {})) res.setHeader(name, value);
  res.status(status);
  res.setHeader('Content-Type', PROBLEM_CONTENT_TYPE);
  res.send(JSON.stringify(body));
}

/** A 400 for a request whose input failed validation. */
export function sendInvalid(req: Request, res: Response, detail: string): void {
  sendProblem(req, res, 400, { code: 'invalid-request', detail });
}
