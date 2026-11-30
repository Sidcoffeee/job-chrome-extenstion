# ADR 0003: Hiring-post classifier and local LLM

Date: 2026-11-26 · Status: accepted

## Context
Free-form posts (LinkedIn, Reddit, Google results) are mostly noise. The only allowed models are on-device: Chrome's Prompt API (Gemini Nano) or Ollama on localhost. Small models make mistakes and can invent facts; the user's rule is "never invent facts".

## Decisions
1. **Rules first, model second.** A pure regex pass extracts emails, links, role, company, location and experience, and drops noise (job seekers, engagement bait, advice, no target role) without a model call. Only the remaining posts reach the LLM.
2. **The LLM answers one narrow question** ("real hiring post for a target role?") plus optional gap-filling, as schema-constrained JSON validated with Zod, retried once, then abandoned in favour of the rules.
3. **Grounding check.** A model-supplied title, company, location or experience number is kept only if it appears in the post. Emails and apply links never come from the model.
4. **Classify once.** Every verdict is stored in a `seen` table (Dexie v2) keyed by canonical URL, so revisiting a page never repeats model calls. A Settings button clears it after criteria changes.
5. **Graceful degradation.** If no model is available, clear "hiring" posts are still kept (marked "LLM unavailable; used rules only") and unclear ones are dropped.
6. **Where it runs.** Classification runs in the offscreen document (for runs and LinkedIn captures). Google results are read by the service worker in a tab it opens, because only it can use `chrome.tabs` / `chrome.scripting`; the offscreen runner asks it per query.
7. **LinkedIn capture is opt-in and page-scoped.** The content script is registered dynamically (`chrome.scripting.registerContentScripts`) only while the source is on and `linkedin.com` access is granted. It reads only content-search and Jobs pages, never scrolls or clicks.

## Consequences
- Whether `LanguageModel` is exposed inside the offscreen document depends on the Chrome version; Settings checks it from the options page. If it is missing in the offscreen context, captures fall back to rules (visible in score reasons).
- LinkedIn and Google markup change often; selectors are listed in one place each (`src/content/linkedinDom.ts`, `src/sources/google.ts`) and tested against HTML fixtures that should be refreshed from saved real pages.
