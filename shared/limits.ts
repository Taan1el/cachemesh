// Input limits the API enforces. The in-browser demo applies the same ones,
// so a value the Pages build accepts is also accepted by a real server.
export const LIMITS = {
  /** Cache keys and origin entity ids. */
  keyLength: 256,
  /** Purge patterns. */
  patternLength: 256,
  categoryLength: 64,
  nameLength: 200,
  /** One year. */
  maxTtlSeconds: 31_536_000,
  maxCapacity: 100_000,
} as const;
