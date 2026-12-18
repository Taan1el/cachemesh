import type { Logger } from 'pino';

declare global {
  namespace Express {
    interface Request {
      /** Id of this request, echoed as X-Request-Id and written on every log line. */
      id: string;
      /** Logger that adds the request id to every line. */
      log: Logger;
    }
  }
}

export {};
