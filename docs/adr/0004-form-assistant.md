# ADR 0004: Form assistant

Date: 2026-11-26 · Status: accepted

## Context
The extension must fill application forms (Google Forms, LinkedIn Easy Apply, Greenhouse, Lever, Ashby, Workable) from the user's profile, never submit, never invent facts, and ask for as little permission as possible. Answers come from the profile, a reusable answer bank and a small local LLM.

## Decisions
1. **Injected on request with `activeTab`, not registered on sites.** The toolbar popup's *Fill this page* (or Alt+Shift+F) injects `content/formAssistant.js` into the current tab only. No host permissions for ATS or Google Forms pages are requested.
2. **Content script reads and writes the page; the offscreen document answers.** The script sends plain field descriptors (label, kind, options, limits) to the service worker, which forwards them to the offscreen document. The offscreen document has the database and the LLM (Ollama needs extension-origin fetch; Nano is not exposed in content scripts). Answers come back as values with a source and a colour.
3. **Fixed answer order:** profile rules (label synonyms → profile fields, then option rules such as experience buckets and yes/no) → answer bank → LLM constrained to the option list (JSON schema `enum`) → LLM free text (word/character limit and number-grounding checks, one retry) → yellow.
4. **Sensitive questions never reach the LLM.** Gender, CTC, notice period, relocation, work authorisation, visa, disability and similar are filled only from profile values; `null` means yellow. Prompts contain profile facts without CTC, notice period, gender or contact details.
5. **No silent clobbering, no consent.** Fields already filled on the page are left as they are. Single tick boxes (consent, declarations) are never ticked by the LLM. Next / Review / Submit are never clicked; Easy Apply is filled one step at a time on request.
6. **Adapters behind one interface** (`src/adapters/index.ts`): where the form lives, how to read the job (title, company, LinkedIn job id), whether the flow is stepwise. Reading and filling are shared (`src/adapters/dom.ts`): labels via `aria-labelledby` / `label[for]` / wrapping label / container, open shadow roots and same-origin iframes, native value setter + `input`/`change`/`blur` events, resume via `DataTransfer`. Google Forms has its own reader because its controls are ARIA widgets. Workday is refused by design.
7. **Tracking.** Each fill logs a `form_filled` event with green/blue/yellow counts and the filled values (refills and Easy Apply steps within 30 minutes merge into one event). A confirmation page (detected in the page, or after navigation while `activeTab` still covers the tab) logs `applied`. Pages never seen by discovery start being tracked as source `form-assistant`.
8. **Answer bank.** Your own answers (typed into yellow fields, then *Save my answers*, or edited in Dashboard → Answers) are reused first and are never overwritten by generated ones. Generated answers are cached only when the question is not about one company.

## Consequences
- After a full page navigation (Google Forms submit, Lever `/thanks`) the confirmation can only be read while Chrome keeps the `activeTab` grant; otherwise the user marks the job applied in the dashboard.
- Cross-origin iframes (e.g. a Greenhouse form embedded on a company site) cannot be read; open the form's own URL instead.
- Type-ahead dropdowns whose options are not in the DOM (react-select comboboxes) are suggested in the panel, not set.
- Selectors are fixture-tested against synthetic pages shaped like the real ones; refresh the fixtures from saved real pages when a site changes.
