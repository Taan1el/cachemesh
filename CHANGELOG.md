# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Changed
- When saving the replay settings fails (a validation error or a full or refused browser store), focus moves to the error message so keyboard and screen reader users land on the cause.

## [1.2.0] - 2026-12-18

### Added
- The stampede test reads its key list from the origin, and an "Add an origin key" form under it saves a record through `POST /api/origin/entities`, which the dashboard did not call before.
- A failed form submit shows a "There is a problem" summary that takes focus, links to the field and keeps what was typed. The workbench forms and the key explorer use it in place of browser dialogs.
- After the first save of a local workspace the page asks the browser to keep its data and says whether it agreed.
- `GET /livez` (always cheap) and `GET /readyz` (checks the origin database, 503 while shutting down) next to `/api/health`. The Docker image has a health check on `/livez`.
- Per-address rate limits: purge, clear and the stampede simulation share `RATE_LIMIT_BULK_RPM` (30 a minute), the other writes `RATE_LIMIT_WRITE_RPM` (600 a minute). Over the limit the API answers 429 with `Retry-After`.
- JSON logs on stdout with a request id per request (`X-Request-Id` is accepted or generated and echoed). `LOG_LEVEL` sets the level. Keys, bearer values and query strings are never logged.
- `TRUST_PROXY` (a hop count, default 0) decides how many `X-Forwarded-For` entries are believed.
- On SIGTERM or SIGINT the server stops reporting ready, lets open requests finish for up to `SHUTDOWN_TIMEOUT_MS`, stops the expiry sweep and closes the database.

### Changed
- Focus moves to the next key, the previous key or the list heading after a key is deleted or the cache is cleared, instead of falling back to the page.
- Caught errors in the dashboard are handled as `unknown` and narrowed before their message is shown.
- Error responses are `application/problem+json` with `type`, `title`, `status`, `detail` and `instance`, and keep the `success` and `error` fields.
- Request bodies are limited to 64 kB (413 above that); bodies that are not JSON or are compressed get 415; malformed JSON gets a 400 that says so.
- Routes refuse unknown body fields and query parameters. Keys and origin ids are limited to 256 characters, patterns to 256, categories to 64, names to 200, TTLs to one year and capacity to 100000. The in-browser demo applies the same limits.
- The dashboard shows the server's own error text, for example how long to wait after a rate limit, instead of the HTTP status text.
- The origin database records its schema version and sets a 5 second busy timeout and foreign keys on every connection. Files made by earlier versions open unchanged.

### Fixed
- The stampede test offered four fixed keys, so the fifth seeded record and any record added later could not be tried. It now lists what the origin holds.
- Retrieving, saving or purging with an empty key did nothing or used a browser dialog; the form now says what to enter.
- A full or refusing browser store showed a raw browser error when saving a workspace. It now says there is no room, that nothing on the page was lost, and to export a backup.
- A purge pattern with several `*` wildcards could hold the server for tens of seconds while a regular expression backtracked over a long key. Patterns are now matched in time proportional to key length times pattern length.

### Security
- Security headers on every response (HSTS, nosniff, Referrer-Policy, Permissions-Policy, COOP, frame denial and a CSP that matches the Pages build), no `X-Powered-By`, and `Cache-Control: no-store` on the API.
- Cross-origin requests are no longer allowed (the CORS middleware is removed); the dashboard is served by the same server and the dev server proxies `/api`.
- Unexpected errors are logged on the server and answered with a generic message and the request id.

## [1.1.0] - 2026-11-17

### Added
- A local "Your workspace" mode on the published site. Import an access log, replay it through LRU, LFU and fixed-TTL caches at up to 12 sizes, and see hit rates in a chart and a table. Everything runs in your browser.
- A plain recommendation such as "A cache of 64 keys reaches 83.20% hits with LRU", with the points that doubling the size would add, or the best result when no size reaches your target.
- Import from CSV, one key per line, Redis `MONITOR` output (keys from `GET`, `MGET`, `HGET`, `HGETALL` and `EXISTS`) or a workspace backup, with limits of 16 MiB and 100000 accesses.
- Export of the workspace as JSON and of the results as CSV.
- Saving of the workspace in the browser, an install manifest and offline use after the first visit, with a notice and a Reload button when a new version is ready.
- A test that checks every scrollable block in the dashboard is a labelled, focusable region.
- Automated accessibility tests that run the dashboard through axe (WCAG 2 A and AA) in the default view, every workbench tab, an expanded cache entry, a stampede result and the API key prompt. No violations were found, so no product changes were needed.
- Optional API key for write requests. Set `CACHEMESH_API_KEY` and every request that changes state needs it as a bearer token or `X-API-Key` header; unauthenticated requests get `401`. Reads stay open, `/api/health` reports `writeAccess`, and with no key set nothing changes.
- The dashboard shows a masked key field when the server requires a key, keeps the key in `sessionStorage` for the tab, and explains a `401` instead of showing "Unauthorized".

### Changed
- Redesigned the dashboard: a light paper theme with one teal accent color, replacing the dark navy theme and its five neon accent colors.
- Replaced every emoji icon and label with Lucide icons or plain text.
- Self-hosted the Sora, Geist and Geist Mono fonts instead of the system font stack, with numbers set in mono everywhere.
- Removed all gradients and drop shadows from the logo, buttons, stat cards and progress bars.
- Replaced the two rows of identical stat cards with a single stats strip (hit rate, requests, keys cached, memory, evictions).
- Rebuilt the stampede test as a two-column layout: controls in a form on the left, results as a definition list on the right.
- Rebuilt the key explorer as a table (key, hits, size, TTL, actions) instead of a card grid.
- Resized every button, input and table row so no control is shorter than 44px.
- Rewrote the UI copy in plain terms ("Send 30 requests", "Stampede test", "Keys in cache") and removed promotional and jargon-heavy phrasing.

### Fixed
- A saved workspace that cannot be read can now be replaced by importing a file; the Import button used to stay disabled.
- The target hit rate field no longer shows values such as 56.99999999999999 or drifts when saved again.
- A CSV error now names the right row when blank lines come before it, and capitalised headers and spaces around timestamps are accepted.
- The offline page now revalidates the app page with the server before using its cached copy, so an update is not hidden behind the browser cache.
- The distinct key count is no longer recomputed on every keystroke.
- Darkened the secondary text color so small notes under the stats reach a 5:1 contrast ratio.
- Made the stats strip, the keys table, expanded values and fetched values reachable with the keyboard by giving each a label and a tab stop.

## [1.0.0] - 2026-09-13

### Added
- Express gateway with O(1) LRU and LFU eviction, switchable at runtime, TTL expiry (checked on access and by a periodic background sweep), and wildcard pattern invalidation (`user:*`).
- Singleflight promise coalescing so concurrent requests for the same cold key share one origin call instead of one each.
- Node's native SQLite (`node:sqlite`, WAL mode) as the origin store, seeded with a small sample catalog.
- React 19 dashboard: live telemetry, a stampede simulator, a key explorer with TTL countdowns, and a GET/SET/purge workbench.
- In-browser demo mode for GitHub Pages: the same cache and eviction code runs against an in-memory, localStorage-backed origin store instead of the API, with a "Reset demo data" control.
- Docker image (multi-stage build, runs as a non-root user) and a Compose file for local use.
- CI workflow (lint, test, build, Docker build) and a GitHub Pages deployment workflow.

### Fixed
- The production build's entry point did not exist at the path `npm start` and the Docker image both expected, so both crashed immediately after `npm run build`.
- Cache purge patterns were compiled into a regular expression without escaping anything but `*`, so a key containing `.`, `(`, or other regex metacharacters could be matched incorrectly or throw.
- API error handlers returned the raw error message to the client, which could leak internal detail; they now log server-side and return a generic message.
- `sweepExpired()` existed on both eviction engines but was never called, so an expired key that was never read again stayed in memory and in the reported stats indefinitely.
- Form fields in the operations workbench had visible labels that were not associated with their inputs, and focus rings were suppressed on several inputs with no replacement.
