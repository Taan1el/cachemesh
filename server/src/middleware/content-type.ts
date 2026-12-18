import type { NextFunction, Request, Response } from 'express';
import { sendProblem } from '../utils/problem.js';

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH']);

/**
 * JSON routes accept JSON bodies only. A request that sends a body in any
 * other type is refused with 415 before the body parser would silently skip it.
 * A request with no body at all, such as a POST to /cache/clear, passes.
 */
export function requireJsonBody(req: Request, res: Response, next: NextFunction): void {
  if (!BODY_METHODS.has(req.method)) return next();
  const length = req.headers['content-length'];
  const hasBody = (length !== undefined && length !== '0') || req.headers['transfer-encoding'] !== undefined;
  if (!hasBody || req.is('application/json') || req.is('application/*+json')) return next();
  sendProblem(req, res, 415, {
    code: 'unsupported-media-type',
    detail: 'Send the request body as JSON with the header Content-Type: application/json.',
  });
}
