import helmet from 'helmet';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

// The same policy the Pages build puts in its meta tag (client/localBuild.ts),
// plus the directives a header can carry and a meta tag cannot.
export const CLIENT_CSP_DIRECTIVES: Record<string, string[]> = {
  'default-src': ["'self'"],
  'connect-src': ["'self'"],
  'img-src': ["'self'", 'data:', 'blob:'],
  'style-src': ["'self'", "'unsafe-inline'"],
  'font-src': ["'self'"],
  'script-src': ["'self'"],
  'base-uri': ["'self'"],
  'form-action': ["'none'"],
  'object-src': ["'none'"],
  'frame-ancestors': ["'none'"],
};

export const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=()';

/** Security headers on every response. */
export function securityHeaders(): RequestHandler[] {
  const base = helmet({
    contentSecurityPolicy: { useDefaults: false, directives: CLIENT_CSP_DIRECTIVES },
    strictTransportSecurity: { maxAge: 63072000, includeSubDomains: true },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    xFrameOptions: { action: 'deny' },
  });
  const extras = (_req: Request, res: Response, next: NextFunction): void => {
    res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
    next();
  };
  return [base, extras];
}

/** Cache contents and stats change with every request; nothing under /api may be stored by a browser or proxy. */
export function noStore(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store');
  next();
}
