# JobHunter

A Chrome extension (Manifest V3) for one PM job seeker in India. It finds PM jobs, tracks every application, and fills forms and drafts emails from your own profile. **Everything stays on your machine**: no servers, no telemetry, no paid APIs, no cloud LLMs. It never presses Submit or Send.

> Status: **milestone 6**. All features are in. See [docs/known-limitations.md](docs/known-limitations.md).

## Install (Load unpacked)

1. Install Node 20+ and run, in this folder:
   ```
   npm install
   npm run build
   ```
2. Open `chrome://extensions`, turn on **Developer mode** (top right), click **Load unpacked**, and choose the `dist/` folder.
3. Settings open automatically on first install. Afterwards, click the toolbar icon (pin it from the puzzle-piece menu): the popup has **Fill this page**, **Dashboard** and **Settings**.

After changing code, run `npm run build` again and press the reload ↻ button on the extension card. `npm run watch` rebuilds on save.

## Import your data

Put your files in `./user-data/` (git-ignored; dummy versions live in `tests/fixtures/user-data/`), then in **Settings → Import your data** choose each one:

| File | What it is |
|---|---|
| `profile.json` | Your facts. Schema: [`docs/profile.schema.json`](docs/profile.schema.json). Validated with plain-English errors such as `phone: should look like a phone number (got "abc")`. |
| `resume.pdf` | The one resume attached everywhere (PDF, max 5 MB). |
| `email-template.md` | Recruiter email with `{{company}} {{role}} {{recruiter_name}} {{location}} {{why_fit}} {{my_name}}`. Unknown placeholders are rejected. |
| `cover-letter-style.md` | Tone/structure notes for generated cover letters. |
| `companies.json` | `[{ "name", "ats": "greenhouse"\|"lever"\|"ashby"\|"workable"\|"smartrecruiters", "slug", "enabled"? }]` |
| `queries.json` | `["site:lever.co \"Associate Product Manager\"", { "q": "...", "enabled": false }]` |

The files are read once and stored in IndexedDB; the extension never reads your disk at runtime. Re-import any file to replace it.

**Sensitive fields** (`currentCtcLpa`, `expectedCtcLpa`, `noticePeriodDays`, `gender`, `relocation.*`) may be `null`. A `null` value means "leave this blank on forms and highlight it yellow". CTC is in lakhs per annum; notice period is in days.

To regenerate the JSON schema after editing `src/profile/schema.ts`: `npm run schema`.

## Permissions

Always granted: `alarms` (daily run), `offscreen` (a hidden page that does the run so it is not cut off when the service worker sleeps), `scripting` (to read Google results in the tab the extension opened, to register the LinkedIn capture script only while that source is on, and to inject the form assistant) and `activeTab` (the form assistant runs only in the tab where you clicked **Fill this page** or pressed Alt+Shift+F, and only then). No site access is granted at install.

Each discovery source is **off by default**. Turning one on in *Settings → Schedule & sources* asks Chrome for access to just that source's site (e.g. `api.lever.co`); declining keeps it off, and turning it off removes the access again. If access is revoked at `chrome://extensions` → JobHunter → Details → Site access, Settings shows "⚠ Site access missing: grant".

## Discovery

**What gets kept.** A posting is stored only if all of these hold (edit them in *Settings → Criteria*):

- **Title** is a target role: APM, Product Manager, Product Associate, (Associate) Product Owner. Abbreviations like "PM", "APM" and "SPM" are understood. Senior/Junior PM and Product Analyst are kept at low priority. Lead / Principal / Staff / Group / Director / Head / VP / intern titles are dropped.
- **Experience** overlaps your range (default 1–3 years). A minimum above 3 is dropped; "not stated" is kept with fewer points.
- **Location** is in your allowed list. Default: **Delhi NCR only** (Delhi, Gurugram/Gurgaon, Noida, Faridabad, Ghaziabad). Multi-city postings that include an NCR city are kept. Remote roles and other cities are dropped unless you add `Remote` or `India` (one-click presets in Settings).

**Score (0–100)** = title (≤45) + experience (≤30) + location (≤20) + freshness (≤5). Every job stores its reasons (detail drawer → "Why this score").

**Dedupe.** First by canonical URL (tracking parameters stripped, LinkedIn job URLs reduced to the job id), then by company + normalised title + city. Re-running is safe: nothing is stored twice.

**Sources.**

| Source | How | Notes |
|---|---|---|
| Greenhouse / Lever / Ashby / SmartRecruiters / Workable | Public job-board JSON, one request per company | 48 verified companies: *Settings → Companies → Add 48 verified companies*. [docs/company-seed-report.md](docs/company-seed-report.md) lists which slugs failed. Workable rate-limits hard (requests spaced 3 s). |
| HN "Who is hiring" | Algolia API, latest thread, top-level comments that mention PM roles | 3 requests per run. |
| RemoteOK, WeWorkRemotely, Himalayas | Public JSON / RSS | Mostly remote roles, so they rarely pass the Delhi NCR filter. |
| The Fintech PM page | Finds the Google Sheet embedded in the Canva page and reads it as CSV | Rows are dated from the sheet's "Jobs Updated on …" rows; rows older than 45 days are ignored. The free sheet was last updated Feb 2026, so it currently yields nothing. |
| Reddit | Public `.json` of r/ProductManagement, r/developersIndia, r/indiajobs, r/IndianProductManagers, through the hiring-post classifier | Reddit refuses many non-browser clients (403); if it does in Chrome too, the run marks it "needs attention". |
| Google queries | Each saved query opens in a background tab of your Chrome (last 24 h), results are read, tab closed | Max 10 queries per run, ~10 s apart. Job-page results (LinkedIn jobs, Lever, Greenhouse, Ashby) become jobs directly; post results go through the classifier. A CAPTCHA or consent page **pauses** Google queries until you click *Resume* under Sources; it is never retried or solved automatically. |
| LinkedIn passive capture | A content script reads posts and job cards already on screen on LinkedIn **content-search** and **Jobs** pages you open yourself | No scrolling, clicking or background loading; other LinkedIn pages are ignored. A small toast says when matches were saved. Posts go through the classifier; job cards go straight to the scorer. Opening a job's detail pane adds its description; if that reveals e.g. "5+ years", the job is auto-skipped. |

## Hiring-post classifier and local LLM

Posts (LinkedIn, Reddit, Google results) go through two steps:

1. **Rules first** (`src/parsers/postParser.ts`): pull out emails, apply links (lnkd.in, Google Forms, ATS links), role, company (from "hiring at X", "Company:", the author's headline, or the email domain), location and experience. Noise is dropped here, before any model call: job-seeker posts ("open to work", referral asks), engagement bait ("join our WhatsApp group", "like and share"), advice posts, and posts with no target role.
2. **Local LLM** (only for posts that survive): answers "is this a real hiring post for a target role?" as schema-constrained JSON and may fill missing company / location / experience. **Its values are kept only if they appear in the post text**; emails and links always come from the rules. Bad output is retried once, then the rules' verdict is used.

Every post is classified once: verdicts are remembered (*Settings → Developer → Forget seen posts* re-checks them after you change criteria). The raw post text is stored with each job, and the score reasons say how it was classified (e.g. "Gemini Nano: hiring post for a target role (…)" or "LLM unavailable; used rules only").

**Providers** (*Settings → Local LLM*, with a status line and a *Test on a sample post* button):

- **Chrome built-in, Gemini Nano** (default). Needs Chrome 138+ on a device that meets Google's requirements (about 22 GB free disk, 4 GB+ VRAM or 16 GB RAM). If the status says *downloadable*, click **Download model** (once, ~2 GB).
- **Ollama.** Install from ollama.com, run `ollama pull llama3.2:3b` (or set another model name), and allow the extension to call it: on Windows set a user environment variable `OLLAMA_ORIGINS` = `chrome-extension://*`, then restart Ollama. In Settings choose *Ollama* and click **Grant access to localhost:11434**.
- **None.** Rules only: clear hiring posts are still kept; unclear ones are dropped.

**Politeness.** At most 1 request per second per site (Workable 3 s, Reddit 2 s), no cookies sent, one retry on network/5xx errors only. A 429 or 403 stops that site for the rest of the run and shows **needs attention** on the dashboard and in Runs; it is tried again at the next daily run, never in a loop.

**Scheduling.** Daily at your chosen time, plus a catch-up run when Chrome starts if nothing finished in the last 24 h. **Run now** is on the dashboard and in Settings. A run saves progress task by task, so if Chrome closes mid-run the next start resumes where it stopped. New matches show as a number on the toolbar icon until you open the dashboard.

**Dashboard filters.** Status, source, apply method, **location** (Delhi NCR, each city found, Remote, anywhere in India), **company**, **experience window** (overlap; optionally include "not stated"), minimum score, found date, and search. Filters are remembered between visits.

**Command-line checks (outside Chrome):**

```
npm run dry-run                          # real run against live sources into a throwaway DB; prints what would be stored
npm run dry-run -- greenhouse,lever      # only some sources
npm run verify-companies -- file.json    # probe candidate companies on every ATS; merges verified ones into src/defaults/companies.json
```

## Form assistant

Open an application form, click the JobHunter icon → **Fill this page** (or press **Alt+Shift+F**; change it at `chrome://extensions/shortcuts`).

| Page | What it does |
|---|---|
| Google Forms | Short / long text, radio, checkbox, dropdown, the "Record my email" box. File-upload questions go through Google Drive, so they are highlighted with **attach resume.pdf manually** and an **Open resume** button. |
| LinkedIn Easy Apply | Press **Fill this page** on the job (before or after clicking **Easy Apply**). The panel waits for the Easy Apply window and fills each step as it appears. It never clicks Next, Review or Submit. Numeric questions take whole numbers (2.5 years → 2). |
| Greenhouse, Lever, Ashby, Workable | All fields, plus the resume attached to the upload field. Ashby yes/no buttons work too. |
| Workday | Not supported (skipped on purpose). |
| Any other page | "Form on this page": every form field on the page is read with generic rules and filled the same way (resume attached to file inputs). Search boxes and header/nav inputs are ignored. |

**Colours.** Every field gets an outline: **green** = from your profile or your saved answer, **blue** = written by the local LLM (review it), **yellow** = left for you. A side panel lists every field, its value and where it came from; click a row to jump to the field. Fields that already had a value are left as they are.

**How answers are found**, in this order:

1. **Profile rules.** Name, email, phone, LinkedIn, current company/role, city, education, total experience, experience with a named skill (from `skills[].years`; an unknown skill stays yellow), yes/no questions like "Do you have 2+ years of SQL?" or "Are you based in Delhi NCR?", and option buckets ("1-3 years", "30-60 days", "10-15 LPA"). Tip: add `{ "name": "Product management", "years": … }` to `skills` so "years of product management experience" can be answered.
2. **Sensitive questions** (gender, CTC, notice period, relocation, work authorisation, visa, disability…) are filled **only** from profile values; `null` = yellow. They never go to the LLM. CTC uses the unit the question states (LPA or rupees); if no unit is stated on a number field it stays yellow with your value shown.
3. **Answer bank** (*Dashboard → Answers*): your own saved answers, then earlier generated ones.
4. **Local LLM, choosing from the options** (schema-constrained to the exact option list; "null" if the profile does not answer it).
5. **Local LLM, free text** for open-ended questions, in your cover-letter style. The length is the form's stated limit ("max 100 words", or the field's character limit), otherwise *Settings → Form assistant* (default up to 120 words). An answer that is too long, or uses a number that is not in your profile, is retried once and otherwise left yellow (the draft is shown in the panel).
6. Otherwise **yellow**. Consent and declaration tick boxes are always left for you.

**Cover letters.** A cover-letter box gets a 150-200 word letter (range taken from `cover-letter-style.md` if it states one), using the job description and your best-matching achievement; length and numbers are checked. The panel has **Copy cover letter**. You can also write one from the job's detail drawer (**Write cover letter**).

**Answer bank.** Type answers into yellow fields and press **Save my answers** in the panel; they are reused on the next form with the same question. Edit or delete them in *Dashboard → Answers*. Your answers are never overwritten by generated ones; generated answers about one company ("Why do you want to join X?") are not saved.

**Tracking.** Each fill is logged on the job (`form_filled` with the green/blue/yellow counts and the values used; see the drawer's "Generated answers & cover letter"). A form whose job was not found by discovery starts being tracked as source `form-assistant`. When a confirmation page appears ("Your response has been recorded", Greenhouse/Lever thank-you pages, LinkedIn "Application sent", Ashby/Workable "submitted"), the job is marked **applied**. If the page navigated away and Chrome dropped access, mark it applied yourself in the drawer.

**Resume link.** Set a shareable link to your resume in *Settings → Form assistant* (e.g. Google Drive → Share → "Anyone with the link"). Questions like "Resume link" / "CV URL" are filled with it, and on upload fields you cannot automate (Google Forms) the panel offers **Copy resume link**.

**Limits.** Forms inside a cross-origin iframe (e.g. Greenhouse embedded on a company careers page) cannot be read: open the form's own link. Type-ahead dropdowns whose options load as you type are suggested in the panel, not set.

**From the dashboard.** In a job's drawer, **Open apply page** opens the posting or apply link in a new tab and logs "opened". Filling a form in that tab is tracked on that job, and a short link (`lnkd.in`, `forms.gle`) is resolved: the real form URL is saved on the job. If that tab lands on a page JobHunter can't fill, pressing Fill logs "failed: unsupported form". **Log failure** records any other failure with a reason (unsupported form, upload needed, error, other).

## Email to recruiter

**From a post on the page (main way).** On a LinkedIn post (or any page with a hiring post), click the JobHunter icon → **Draft email from this page**. It reads the text you selected, else the LinkedIn post in the middle of your screen, else the page text. The post is saved as a job (source `email-assistant`), the email address in the post goes into **To**, the poster's first name into "Hi …", and a panel shows To / Subject / Body to edit. **Copy body** logs "email drafted"; **Mark as sent** marks the job applied.

**From the dashboard.** Open a job (click its row) → the drawer's **Email to recruiter** section does the same for any saved job.

**Template details.**

Open a job in the dashboard → **Email to recruiter** → optionally type the recruiter's name → **Write email**. It fills `email-template.md` (`{{company}} {{role}} {{recruiter_name}} {{location}} {{why_fit}} {{my_name}}`; recruiter defaults to "Hiring Team"). `{{why_fit}}` is 2-3 sentences from your local LLM using only profile facts (numbers checked against your profile, one retry); without an LLM it uses your achievement that best matches the job description. Subject and body are editable; **Copy body** copies the text and logs "email drafted" on the job. Paste it into your mail app, attach resume.pdf and send it yourself, then click **Mark as sent** (marks the job applied). Gmail is not opened or automated.

## Backup and restore

- **Settings → Backup → Export full backup** (or *Backup (JSON)* on the dashboard) downloads one JSON file with everything: jobs, events, answers, runs, profile, resume (base64) and settings.
- **Import backup…** replaces all current data with the file's contents, in one all-or-nothing step. You are asked to confirm first.
- **Export CSV** on the dashboard exports the jobs currently shown (after filters). Cells that look like spreadsheet formulas are neutralised.

## Using the dashboard

- Filters: status chips, source, apply method, minimum score, found-date range, free-text search (all words must match; searches the raw post text too). Press `/` to jump to search.
- Click a row (or focus it and press Enter) to open the detail drawer: parsed fields, score reasons, raw text, status changer, notes and event timeline. `Esc` closes it.
- Tick rows (Space on a focused row) and use **Skip selected** to bulk-skip. Every status change is logged as an event.
- **Runs** lists each discovery run with per-source counts and errors; sources that hit a CAPTCHA/429/403 show **needs attention**.
- No jobs yet? *Settings → Developer → Load demo data* adds 6 fake jobs and a fake run; *Remove demo data* deletes them.
- Dark mode follows your system setting.

## Development

```
npm run build       # type-check + production build into dist/
npm run watch       # rebuild on change
npm test            # unit + integration tests (Vitest, fake-indexeddb)
npm run typecheck
```

Layout:

```
src/background/   service worker: popup actions, daily alarm, startup catch-up, starts runs, form-assistant plumbing
src/offscreen/    offscreen document: discovery runs, post classification, form answers
src/sources/      polite fetcher, ATS adapters, community + feed sources, task registry, runner
src/parsers/      title / experience / location matching, scorer, dedupe, text helpers
src/defaults/     verified company seed
src/db/           Dexie schema, repo (all writes + event logging), backup
src/profile/      Zod profile schema (single source of truth) + friendly validator
src/lib/          settings defaults, user-data validators, filters, CSV export
src/ui/           dashboard/, options/, components/
src/dev/          demo data
src/content/      LinkedIn passive capture + form assistant (each built separately as an IIFE)
src/llm/          provider interface, Gemini Nano, Ollama, prompts
src/adapters/     form adapters (Google Forms, Easy Apply, Greenhouse, Lever, Ashby, Workable), DOM read/fill, confirmation pages
src/forms/        field model, profile rules, option matching, answer engine, form service
tests/            Vitest tests; tests/fixtures/user-data has the dummy profile & files
docs/             profile.schema.json, ADRs
```

## Milestones

1. ✅ Foundation + dashboard: scaffold, Dexie schema, Options import, dashboard with filters/export, Runs log.
2. ✅ Discovery A: ATS adapters, Reddit, HN, feeds, Fintech PM page, scoring, dedupe, daily alarm + catch-up, offscreen runner.
3. ✅ Hiring-post parser + local LLM layer (Gemini Nano / Ollama), LinkedIn passive capture, Google queries.
4. ✅ Form assistant (Google Forms, LinkedIn Easy Apply, Greenhouse/Lever/Ashby/Workable), answer bank, cover letters.
5. ✅ Email assistant (text only: template + "why I fit" paragraph, copy to clipboard; no Gmail automation by choice).
6. ✅ Polish: any-page forms, Easy Apply auto-fill per step, resume link, email from the open post, known-limitations doc.
