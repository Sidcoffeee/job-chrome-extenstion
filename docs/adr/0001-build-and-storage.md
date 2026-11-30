# ADR 0001: Build tooling and storage

Date: 2026-11-26 · Status: accepted

## Context
A single-user MV3 extension with a few extension pages now, and content scripts, an offscreen document and a service worker later. It must be local-only and work under MV3's CSP (no `unsafe-eval`, no inline scripts).

## Decisions
1. **Plain Vite multi-entry build** (not WXT or CRXJS). `dashboard.html`, `options.html` and `src/background/index.ts` are Rollup inputs; the manifest is a static file in `public/`. The service worker is an ES module with a fixed name (`background.js`). Content scripts (milestone 3+) cannot be ES modules, so they will get a separate IIFE build step. Reason: fewer moving parts and no plugin lagging behind Vite releases.
2. **Dexie (IndexedDB) for all data**, `chrome.storage` unused for now. Binary files (resume) are stored as `ArrayBuffer`, not `Blob`, so they clone through every path (fake-indexeddb in tests, JSON backup, `postMessage` to the offscreen document).
3. **Zod is the single source of truth for the profile schema.** `docs/profile.schema.json` is generated from it (`npm run schema`). Zod runs with `jitless: true` because the JIT uses `new Function`, which the extension CSP blocks.
4. **All writes go through `src/db/repo.ts`.** Any status change also writes an event, and the latest event is denormalised onto the job (`lastEventType`, `lastEventAt`) so the table can sort and filter without joins.
5. **Dedupe is enforced in the database**: unique `&canonicalUrl` index, plus a `dedupeKey` (company|normalised title|location) check in `addFoundJob`.

## Consequences
- Adding a content script needs one extra build entry (planned for milestone 3).
- Schema changes need a new `db.version(n)`; never edit a shipped version.
