/**
 * Churnce commercial: storyboard v2 (56 s, 8 chapters x 7 s).
 *
 * Every claim below is taken from the shipped product (backend/app/*, dashboard/src/*):
 *  - review gate = 30 s (config.review_seconds), with edit / extend +30 s / inject now / discard
 *  - flagged chunks are never auto-approved; embeddings = NVIDIA Nemotron, retrieval = pgvector + rerank, reasoning = Gemma
 *  - roles = Admin, Data Analyst, Developer, Website Owner; an Admin can open any connected website's metrics
 *  - Premium = KES 333, 72-hour free trial per website, all money in KES
 *  - emails are drafted, policy-checked and approved by a person (sending is simulated until a provider is connected)
 *  - outcome evidence is graded insufficient | low | moderate | strong
 * Figures drawn in the film are illustrative and carry a "SAMPLE DATA" tag on screen.
 */
export interface FilmChapter {
  id: string;
  index: number;
  start: number;
  end: number;
  /** Label used by the login page chapter navigation. */
  nav: string;
  headline: string;
  /** Narration text. Also shown as the on-screen caption. */
  voiceover: string;
  /** What the chapter shows, mapped to a real product feature. */
  shows: string[];
}

export const FILM_TOTAL_DURATION = 56;
export const FILM_FPS = 30;
export const FILM_SIZE = { width: 1920, height: 1080 } as const;

export const FILM_CHAPTERS: FilmChapter[] = [
  {
    id: 'problem', index: 1, start: 0, end: 7, nav: 'Problem',
    headline: 'Customers rarely leave without a reason.',
    voiceover: 'Customers rarely leave without a reason. A discount cannot fix a broken checkout.',
    shows: ['Repeated clicks on Pay now', 'POST /checkout timeout', 'Abandoned cart in KES'],
  },
  {
    id: 'observe', index: 2, start: 7, end: 14, nav: 'Observe',
    headline: 'Consent first. Then only the signal.',
    voiceover: 'The Churnce observer runs only where the owner consents. Sensitive values are redacted before anything is stored.',
    shows: ['Session, Cookies, User data, Transactions permissions', 'Card, email and phone redaction', 'Events grouped into a chunk'],
  },
  {
    id: 'review', index: 3, start: 14, end: 21, nav: 'Review',
    headline: 'Thirty seconds to review before indexing.',
    voiceover: 'Every chunk waits at a thirty-second review gate. Edit it, extend it, inject it now, or discard it.',
    shows: ['30 s countdown', 'Edit / Extend +30 s / Inject now / Discard', 'Pending review -> Approved -> Indexed'],
  },
  {
    id: 'diagnose', index: 4, start: 21, end: 28, nav: 'Diagnose',
    headline: 'Evidence in. Likely cause out.',
    voiceover: 'Retrieval you can inspect. Gemma separates symptoms from root causes, and says what is still unknown.',
    shows: ['NVIDIA Nemotron embeddings', 'pgvector retrieval + rerank', 'Gemma reasoning with evidence IDs and unknowns'],
  },
  {
    id: 'act', index: 5, start: 28, end: 35, nav: 'Act',
    headline: 'Approve the fix. Find where it starts.',
    voiceover: 'Actions are scored, policy-checked and approved by a person. Critical bugs open the codebase analyser.',
    shows: ['Next-best-action scoring and policy checks', 'Open codebase analyser (Premium)', 'Bug origin and blast radius'],
  },
  {
    id: 'verify', index: 6, start: 35, end: 42, nav: 'Verify',
    headline: 'Verified fix first. Then an invitation back.',
    voiceover: 'Outreach unlocks only after the fix is verified, and only for customers who consented.',
    shows: ['Release + passing tests + improved latency', 'Benefit-focused draft', 'Consent, suppression, frequency cap, holdout'],
  },
  {
    id: 'liquidity', index: 7, start: 42, end: 49, nav: 'Liquidity',
    headline: 'See what failed payments cost, in KES.',
    voiceover: 'Premium adds finance and liquidity: cashflow, forecasts, a weekly report and Cents AI. Start with a 72-hour trial.',
    shows: ['Cashflow, failed payments at risk, cash health', 'Weekly report and Cents AI', 'KES 333 Premium, 72-hour trial per website'],
  },
  {
    id: 'measure', index: 8, start: 49, end: 56, nav: 'Measure',
    headline: 'Prove it worked. Then do it again.',
    voiceover: 'Outcomes are graded by strength of evidence. Churnce. Understand the friction. Bring customers back.',
    shows: ['Before / after with evidence strength', 'Four roles; Admin can open any website', 'Brand close'],
  },
];

export function getChapterAtTime(t: number): FilmChapter {
  const c = Math.max(0, Math.min(FILM_TOTAL_DURATION - 0.001, t));
  return FILM_CHAPTERS.find((s) => c >= s.start && c < s.end) ?? FILM_CHAPTERS[FILM_CHAPTERS.length - 1];
}

/** Narration style for the existing /api/tts-full endpoint (unchanged contract). */
export const DEFAULT_NARRATOR_VOICE = 'Charon';
export const DEFAULT_NARRATOR_STYLE =
  'Warm, confident commercial narrator, calm and clear, steady pace, a short natural pause between lines';
