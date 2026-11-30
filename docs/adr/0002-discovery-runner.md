# ADR 0002: Discovery runner

Date: 2026-11-26 · Status: accepted

## Context
A daily run fetches ~50 company boards plus a few feeds at ≤1 request/second per site (about a minute). MV3 service workers can be stopped at any time, and Chrome may close mid-run. Sources must never be hammered.

## Decisions
1. **The run executes in an offscreen document**, started by the service worker (alarm, startup catch-up, or "Run now") and closed when the run reports back. The worker keeps no state.
2. **Runs are task lists stored in IndexedDB** (`runs.tasks`): one task per company board, per subreddit, or per feed. Each finished task is written immediately. A run still "running" and under 12 h old is resumed at its first pending task; older ones are closed as abandoned.
3. **Idempotent storage**: dedupe by canonical URL (unique index) then by company|title|city, so re-running or resuming never duplicates jobs.
4. **Parsing is DOM-free** (regex HTML-to-text, tiny RSS and CSV readers), so the same code runs in the worker, the offscreen page and Node tests. The offscreen reason is `DOM_PARSER` because it is the closest allowed reason for long-running fetch-and-parse work.
5. **Politeness lives in one place** (`PoliteFetcher`): per-host serial queue, minimum gap (1 s; 3 s Workable, 2 s Reddit), `credentials: 'omit'`, one retry on network/5xx, and a hard stop on 429/403 that skips the host for the rest of the run and flags "needs attention".
6. **Filtering happens before storage**: only postings that pass title, experience and allowed-location rules are stored. The Runs log keeps fetched vs matched counts so the filter's effect stays visible.

## Consequences
- Rejected postings are not kept, so loosening criteria does not resurface old rejects until the next run fetches them again.
- Sources that only render with JavaScript need an embedded data source (e.g. the Fintech PM Google Sheet) or a content script (milestone 3).
