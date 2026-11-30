// Answer engine. Order per field: profile rules → answer bank → LLM constrained to the option list →
// LLM free text (word-limit + number-grounding check, one retry) → leave blank (yellow).
// Runs in the offscreen document; the content script only sends field descriptors and receives answers.

import type { Answer } from '../db/types';
import { ChoiceSchema, choiceJsonSchema, choicePrompt, COVER_LETTER_JSON_SCHEMA, coverLetterPrompt, CoverLetterSchema, FORM_SYSTEM, profileFacts, TEXT_ANSWER_JSON_SCHEMA, TextAnswerSchema, textPrompt } from '../llm/formPrompts';
import { generateJson, LLMUnavailableError, type LLMProvider } from '../llm/types';
import type { Profile } from '../profile/schema';
import { findSimilarQuestion, isPlaceholderOption, matchOption, normalizeQuestion } from './options';
import { isSensitive, ruleAnswer } from './rules';
import type { FieldAnswer, FieldDescriptor } from './types';

export interface JobContext {
  title?: string;
  company?: string;
  description?: string;
}

export interface EngineInput {
  fields: FieldDescriptor[];
  profile: Profile | null;
  bank: Answer[];
  llm: LLMProvider;
  job: JobContext;
  coverLetterStyle?: string;
  resumeName?: string;
  /** Shareable resume URL (Google Drive etc.) for "resume link" fields. */
  resumeLink?: string;
  /** The adapter can put a file into the upload input (ATS forms). Google Forms / LinkedIn: manual. */
  canAttach: boolean;
  /** Default upper limit for open-ended answers when the form states none. */
  wordLimit: number;
  generateCoverLetter: boolean;
}

export interface EngineOutput {
  answers: FieldAnswer[];
  coverLetter?: string;
  /** New answer-bank entries (LLM answers that are not company-specific). */
  toBank: Omit<Answer, 'id'>[];
  llmNote?: string;
}

export const wordCount = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);

/** "in under 100 words", "max 300 characters", "(150 words)" → limits. */
export function parseLimits(text: string, maxLength?: number): { maxWords?: number; maxChars?: number } {
  const t = text.toLowerCase();
  const w = /(\d{2,4})\s*(?:words?|wds)\b/.exec(t);
  const c = /(\d{2,5})\s*(?:characters?|chars?)\b/.exec(t);
  return { maxWords: w ? Number(w[1]) : undefined, maxChars: c ? Number(c[1]) : maxLength };
}

/** Numbers in `text` (e.g. "35%", "1.8", "12") that appear nowhere in the allowed sources. */
export function ungroundedNumbers(text: string, sources: string): string[] {
  const allowed = new Set([...sources.matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]));
  const bad = new Set<string>();
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)(\s*%)?/g)) {
    const n = m[1]!;
    // Small whole numbers ("2 teams") are ordinary prose; percentages, decimals and big numbers are claims.
    if (allowed.has(n) || (!m[2] && Number.isInteger(Number(n)) && Number(n) <= 10)) continue;
    bad.add(n);
  }
  return [...bad];
}

const OPEN_ENDED = /\b(why|how would|how do you|how have|what|describe|tell us|tell me|explain|share|summar|motivat|interest|example|about yourself|walk us|elaborate|pitch|introduce)\b/;
const NOT_FOR_LLM = /\b(hear about|referr|referred|source|how did you find|pronoun|captcha|signature|initials|today s date|date|resume|cv|password|otp)\b/;

function isOpenEnded(f: FieldDescriptor) {
  const l = normalizeQuestion(f.label);
  if (NOT_FOR_LLM.test(l)) return false;
  if (f.kind === 'textarea') return true;
  return f.kind === 'text' && l.length >= 15 && OPEN_ENDED.test(l) && (f.maxLength ?? 1000) >= 80;
}

const RESUME_LINK = /\b(resume|cv|curriculum vitae)\b.*\b(link|url|drive|google drive|shareable)\b|\b(link|url)\b.*\b(resume|cv)\b/;

export function isCompanySpecific(question: string, company?: string) {
  const l = normalizeQuestion(question);
  if (company && company.length > 2 && l.includes(normalizeQuestion(company))) return true;
  return /\b(this (role|position|company|opportunity|job|team)|join us|join our|our (company|team|mission|product|platform|customers)|about us|why us|why do you want to (work|join)|why are you interested in (us|this|working))\b/.test(l);
}

const yellow = (id: string, note: string): FieldAnswer => ({ id, value: null, source: 'none', color: 'yellow', note });

export async function answerFields(input: EngineInput): Promise<EngineOutput> {
  const { profile, llm, job } = input;
  if (!profile) return { answers: input.fields.map((f) => yellow(f.id, 'Import your profile in Settings first')), toBank: [] };

  const facts = profileFacts(profile);
  const groundSources = `${facts}\n${job.description ?? ''}\n${job.title ?? ''}`;
  const bank = new Map(input.bank.map((a) => [a.questionNormalized, a]));
  const toBank: EngineOutput['toBank'] = [];
  let llmDown: string | undefined;
  let coverLetter: string | undefined;
  let coverTried = false;

  const callLLM = async <T>(fn: () => Promise<T>): Promise<T | null> => {
    if (llmDown) return null;
    try {
      return await fn();
    } catch (e) {
      if (e instanceof LLMUnavailableError) {
        llmDown = e.message;
        return null;
      }
      return null;
    }
  };

  const getCoverLetter = async () => {
    if (coverTried) return coverLetter;
    coverTried = true;
    if (!input.generateCoverLetter) return undefined;
    const r = await callLLM(() => writeCoverLetter(llm, profile, job, input.coverLetterStyle));
    coverLetter = r?.letter;
    return coverLetter;
  };

  const answers: FieldAnswer[] = [];
  for (const f of input.fields) {
    // "Resume link", "Drive link to your CV": the shareable link from Settings → Form assistant.
    if (f.kind !== 'file' && RESUME_LINK.test(normalizeQuestion(f.label))) {
      answers.push(
        input.resumeLink
          ? { id: f.id, value: input.resumeLink, source: 'profile', color: 'green', note: 'Resume link (Settings → Form assistant)' }
          : yellow(f.id, 'Add your resume link in Settings → Form assistant to fill this'),
      );
      continue;
    }
    const rule = ruleAnswer(f, profile);
    if (rule?.kind === 'value') {
      answers.push({ id: f.id, value: rule.value, source: 'profile', color: 'green', note: rule.note });
      continue;
    }
    if (rule?.kind === 'blank') {
      answers.push(yellow(f.id, rule.note));
      continue;
    }
    if (rule?.kind === 'resume') {
      if (!input.resumeName) answers.push(yellow(f.id, 'No resume imported (Settings → Import your data)'));
      else if (!input.canAttach)
        answers.push(
          yellow(
            f.id,
            input.resumeLink
              ? `Upload ${input.resumeName} here yourself (Open resume in the panel). If the form also takes a link, use Copy resume link.`
              : `Attach ${input.resumeName} manually (Open resume in the panel). Tip: add a resume link in Settings → Form assistant.`,
          ),
        );
      else answers.push({ id: f.id, value: input.resumeName, source: 'resume', color: 'green', note: `Attached ${input.resumeName}` });
      continue;
    }
    if (rule?.kind === 'coverLetter') {
      const letter = await getCoverLetter();
      if (f.kind === 'file') answers.push(yellow(f.id, letter ? 'Cover letter upload: paste the generated text into a file, or skip (text is in the panel)' : 'Cover letter upload: attach it yourself'));
      else if (letter) answers.push({ id: f.id, value: letter, source: 'llm', color: 'blue', note: 'Cover letter generated from your profile; review it' });
      else answers.push(yellow(f.id, llmDown ? `Cover letter not generated (${llmDown})` : input.generateCoverLetter ? 'Cover letter could not be generated within the limits' : 'Cover letters are turned off in Settings'));
      continue;
    }

    const opts = (f.options ?? []).filter((o) => !isPlaceholderOption(o));
    const sensitive = isSensitive(`${f.label} ${f.description ?? ''}`);

    // "Which role are you applying for?" → the option that matches this job's title.
    if (job.title && opts.length && /\b(applying for|apply(ing)? to|which (role|position)|role of interest|position of interest|role you are applying|position you are applying)\b/.test(normalizeQuestion(f.label))) {
      const pick = matchOption(opts, job.title) ?? opts.find((o) => normalizeQuestion(job.title!).includes(normalizeQuestion(o)));
      if (pick) {
        answers.push({ id: f.id, value: f.kind === 'checkboxGroup' ? [pick] : pick, source: 'profile', color: 'green', note: `Matches this job's title (${job.title})` });
        continue;
      }
    }

    // Answer bank (your saved answers, and earlier generated ones).
    const saved = bank.get(normalizeQuestion(f.label));
    if (saved && !sensitive) {
      const note = saved.source === 'llm' ? 'Generated earlier (answer bank); review it' : 'Your saved answer (answer bank)';
      const color = saved.source === 'llm' ? 'blue' : 'green';
      if (opts.length && f.kind !== 'text' && f.kind !== 'textarea') {
        const pick = matchOption(opts, saved.answer);
        if (pick) {
          answers.push({ id: f.id, value: f.kind === 'checkboxGroup' ? [pick] : pick, source: 'bank', color, note });
          continue;
        }
      } else if (f.kind === 'checkbox') {
        // single checkbox: saved "Yes"/"No"
        answers.push({ id: f.id, value: /^y/i.test(saved.answer), source: 'bank', color, note });
        continue;
      } else if (f.kind !== 'file') {
        answers.push({ id: f.id, value: saved.answer, source: 'bank', color, note });
        continue;
      }
    }

    // Same question reworded ("How do you use AI tools in your day-to-day work?" vs "Which AI tools do you
    // use…"): open-ended text only, filled blue so you review it.
    if (!saved && !sensitive && isOpenEnded(f) && !isCompanySpecific(f.label, job.company)) {
      const similar = findSimilarQuestion(f.label, input.bank);
      if (similar) {
        const lim = parseLimits(`${f.label} ${f.description ?? ''}`, f.maxLength);
        const text = similar.item.answer;
        const fits = (!lim.maxWords || wordCount(text) <= lim.maxWords) && (!lim.maxChars || text.length <= lim.maxChars);
        if (fits) {
          const who = similar.item.source === 'llm' ? 'generated earlier' : 'your saved answer';
          answers.push({ id: f.id, value: text, source: 'bank', color: 'blue', note: `Reused ${who} to a similar question ("${similar.item.question}", ${Math.round(similar.score * 100)}% match); check it fits` });
          continue;
        }
      }
    }

    if (sensitive) {
      answers.push(yellow(f.id, 'Sensitive question: fill it yourself'));
      continue;
    }
    if (f.kind === 'checkbox') {
      answers.push(yellow(f.id, 'Tick it yourself if it applies (consent and declarations are never ticked for you)'));
      continue;
    }
    if (f.kind === 'file') {
      answers.push(yellow(f.id, 'Upload this yourself'));
      continue;
    }

    // LLM, constrained to the options.
    if ((f.kind === 'select' || f.kind === 'radio' || f.kind === 'checkboxGroup') && opts.length) {
      if (NOT_FOR_LLM.test(normalizeQuestion(f.label))) {
        answers.push(yellow(f.id, 'Not something your profile answers'));
        continue;
      }
      const r = await callLLM(() => generateJson(llm, choicePrompt(facts, job, f.label, opts), ChoiceSchema, choiceJsonSchema(opts), { system: FORM_SYSTEM }));
      const pick = r?.value?.choice ? opts.find((o) => o === r.value!.choice) ?? matchOption(opts, r.value.choice) : undefined;
      if (pick) {
        answers.push({ id: f.id, value: f.kind === 'checkboxGroup' ? [pick] : pick, source: 'llm', color: 'blue', note: `Chosen by ${llm.id === 'ollama' ? 'Ollama' : 'Gemini Nano'} from your profile; review it` });
        if (!isCompanySpecific(f.label, job.company)) toBank.push({ questionNormalized: normalizeQuestion(f.label), question: f.label, answer: pick, source: 'llm', updatedAt: Date.now() });
      } else answers.push(yellow(f.id, llmDown ? `LLM unavailable (${llmDown})` : 'Your profile does not answer this'));
      continue;
    }

    // LLM free text.
    if (isOpenEnded(f)) {
      const lim = parseLimits(`${f.label} ${f.description ?? ''}`, f.maxLength);
      const maxWords = Math.min(lim.maxWords ?? input.wordLimit, lim.maxChars ? Math.max(5, Math.floor(lim.maxChars / 6.5)) : Infinity);
      const minWords = lim.maxWords || lim.maxChars ? undefined : Math.min(80, Math.round(maxWords * 0.66));
      let feedback: string | undefined;
      let draft: string | undefined;
      let done = false;
      for (let attempt = 0; attempt < 2 && !done; attempt++) {
        const r = await callLLM(() =>
          generateJson(llm, textPrompt({ facts, style: input.coverLetterStyle, job, question: f.label, maxWords, minWords: f.kind === 'textarea' ? minWords : undefined, feedback }), TextAnswerSchema, TEXT_ANSWER_JSON_SCHEMA, {
            system: FORM_SYSTEM,
            maxWords,
          }),
        );
        const text = r?.value?.answer?.trim();
        if (!text) break;
        draft = text;
        const n = wordCount(text);
        const bad = ungroundedNumbers(text, groundSources);
        if (n > maxWords) feedback = `it had ${n} words; the limit is ${maxWords}`;
        else if (lim.maxChars && text.length > lim.maxChars) feedback = `it had ${text.length} characters; the limit is ${lim.maxChars}`;
        else if (bad.length) feedback = `it used numbers not in the profile (${bad.join(', ')})`;
        else {
          answers.push({ id: f.id, value: text, source: 'llm', color: 'blue', note: `Generated from your profile (${n} words); review it` });
          if (!isCompanySpecific(f.label, job.company)) toBank.push({ questionNormalized: normalizeQuestion(f.label), question: f.label, answer: text, source: 'llm', updatedAt: Date.now() });
          done = true;
        }
      }
      if (!done) answers.push(yellow(f.id, llmDown ? `LLM unavailable (${llmDown})` : draft ? `Generated answer failed the check (${feedback}); not filled. Draft: ${draft}` : 'Your profile does not answer this'));
      continue;
    }

    answers.push(yellow(f.id, 'No profile fact answers this'));
  }

  return { answers, coverLetter, toBank, llmNote: llmDown };
}

/** Cover letter in the style notes' word range (default 150-200), with length and number-grounding checks and one retry. */
export async function writeCoverLetter(llm: LLMProvider, profile: Profile, job: JobContext, style?: string): Promise<{ letter?: string; error?: string }> {
  const facts = profileFacts(profile);
  const groundSources = `${facts}\n${job.description ?? ''}\n${job.title ?? ''}`;
  const range = /(\d{2,3})\s*(?:-|–|to)\s*(\d{2,3})\s*words/i.exec(style ?? '');
  const [minW, maxW] = range ? [Number(range[1]), Number(range[2])] : [150, 200];
  let feedback: string | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await generateJson(llm, coverLetterPrompt({ facts, style, job, minWords: minW, maxWords: maxW, feedback }), CoverLetterSchema, COVER_LETTER_JSON_SCHEMA, { system: FORM_SYSTEM });
    const letter = r.value?.letter?.trim();
    if (!letter) return { error: r.error ?? 'the model returned no letter' };
    const n = wordCount(letter);
    const bad = ungroundedNumbers(letter, groundSources);
    if (n > maxW * 1.15) feedback = `it had ${n} words; the maximum is ${maxW}`;
    else if (n < minW * 0.7) feedback = `it had only ${n} words; write ${minW}-${maxW}`;
    else if (bad.length) feedback = `it used numbers not in the profile (${bad.join(', ')})`;
    else return { letter };
  }
  return { error: `rejected twice: ${feedback}` };
}
