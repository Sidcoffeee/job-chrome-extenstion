/**
 * Is this a "thank you / application sent" page? Returns what matched, or null.
 * Self-contained (no imports, no closures) because the service worker also injects it with
 * chrome.scripting.executeScript({ func }) after a form page navigates.
 */
export function detectConfirmation(doc: Document = document, href: string = location.href): string | null {
  const text = (doc.body?.textContent ?? '').replace(/\s+/g, ' ');
  let path = '';
  let host = '';
  try {
    const u = new URL(href);
    path = u.pathname;
    host = u.hostname;
  } catch {
    /* ignore */
  }
  const checks: [boolean, string][] = [
    [host === 'docs.google.com' && /your response has been recorded/i.test(text), 'Google Forms: "Your response has been recorded"'],
    [host === 'www.linkedin.com' && /(your application was sent|application sent|application submitted)/i.test(text) && !!doc.querySelector('[role="dialog"], .artdeco-modal'), 'LinkedIn: "Application sent"'],
    [/greenhouse\.io$/.test(host) && (/\/confirmation$/.test(path) || /thank you for applying|your application has been (submitted|received)/i.test(text)), 'Greenhouse: thank-you page'],
    [/lever\.co$/.test(host) && (/\/thanks\/?$/.test(path) || /application submitted|thanks for applying|we('ve| have) received your application/i.test(text)), 'Lever: thank-you page'],
    [host === 'jobs.ashbyhq.com' && /(thank you for applying|application (was )?(successfully )?submitted|we('ve| have) received your application)/i.test(text), 'Ashby: application submitted'],
    [host === 'apply.workable.com' && /(application (has been )?(submitted|sent)|thank you for (applying|your application))/i.test(text), 'Workable: application submitted'],
  ];
  for (const [hit, why] of checks) if (hit) return why;
  // Any other site you filled: only an explicit thank-you, with no form fields left on screen.
  if (/(thank you for (applying|your application)|your application (has been|was) (submitted|received|sent)|application (submitted|received) successfully)/i.test(text) && !doc.querySelector('form input:not([type=hidden]), textarea'))
    return 'Thank-you page';
  return null;
}
