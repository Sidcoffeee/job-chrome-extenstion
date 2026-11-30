# Known limitations

What JobHunter does not do, or does only partly, and what to do instead.

## Form assistant
- **Workday is skipped on purpose.** Fill those yourself.
- **File uploads on Google Forms and LinkedIn** cannot be automated (Google Drive picker / LinkedIn's own resume list). The field is highlighted; use **Open resume** (drag the PDF in) or **Copy resume link** (set the link in *Settings → Form assistant*).
- **Forms inside a frame from another site** (e.g. a Greenhouse form embedded on a company careers page) cannot be read. Open the form's own link.
- **Type-ahead dropdowns** whose options appear only as you type are suggested in the panel ("Pick …"), not set.
- **Other sites** ("Form on this page") are read with generic rules: labels are guessed from `<label>`, `aria-label` and nearby text, so check every field. Search boxes and header/nav inputs are ignored.
- **Fields already filled on the page are never overwritten**, even if your profile says something different (the panel shows the profile value).
- **Consent / declaration tick boxes** are always left for you.
- **Years for a skill** come only from `skills[].years` in your profile. A question about a skill that is not listed (e.g. "product management") stays yellow: add the skill.
- **Applied detection after a page reload** (Google Forms, Lever) works only while Chrome still lets the extension see that tab. If the job is not marked applied, mark it in the dashboard.
- Site markup changes break selectors. The adapters are tested against synthetic pages shaped like the real ones; fix by saving a real page as a fixture.

## Email
- **Text only.** JobHunter does not open Gmail or attach the resume: copy the body, paste it into your mail app, attach `resume.pdf`, send, then click **Mark as sent**.
- The post is read from your **selection**, else the **LinkedIn post in the middle of the screen**, else the page's main text. If it picks the wrong post, select the post text first.
- The recruiter name defaults to the post author's first name (LinkedIn) or "Hiring Team"; change it and press **Rewrite**.

## Local LLM
- **Gemini Nano** needs a supported device; on unsupported hardware use **Ollama**.
- Small models make mistakes. Generated text is blue for a reason: read it. Answers with numbers not in your profile are rejected, but wording can still be off.
- Sensitive questions (CTC, notice period, gender, relocation, visa…) never go to the LLM.

## Discovery
- Reddit often refuses non-browser clients (403) and is then marked "needs attention".
- Google queries stop at a CAPTCHA/consent page until you press *Resume*.
- LinkedIn capture reads only content-search and Jobs pages you open; it never scrolls or clicks.
- Many Indian startups use ATSs other than Greenhouse/Lever/Ashby/Workable/SmartRecruiters and are not covered by the company list.
