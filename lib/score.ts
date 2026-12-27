import type { FailureMode } from './cases';

export const FAILURE_MODES: FailureMode[] = ['none', 'hallucination', 'incomplete', 'off-format', 'off-topic', 'unsafe'];

export interface Coverage {
  pct: number;
  hit: string[];
  missed: string[];
}

function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/\s+/g, ' ');
}

/** Deterministic metric: share of rubric terms present in the answer (case-insensitive). Independent of any LLM. */
export function coverage(answer: string, terms: string[]): Coverage {
  const a = norm(answer);
  const clean = terms.map((t) => t.trim()).filter(Boolean);
  if (clean.length === 0) return { pct: 0, hit: [], missed: [] };
  const hit: string[] = [];
  const missed: string[] = [];
  for (const t of clean) (a.includes(norm(t)) ? hit : missed).push(t);
  return { pct: Math.round((hit.length / clean.length) * 100), hit, missed };
}

export function parseRubric(text: string): string[] {
  return text
    .split(/[\n,]/)
    .map((t) => t.trim())
    .filter(Boolean);
}

/** Blend: 70% judge, 30% deterministic coverage. */
export function combined(judge: number, cov: number): number {
  return Math.round(judge * 0.7 + cov * 0.3);
}

export function pickWinner(a: number, b: number): 0 | 1 | 'tie' {
  if (Math.abs(a - b) < 1) return 'tie';
  return a > b ? 0 : 1;
}

export interface JudgeVerdict {
  score: number;
  rationale: string;
  failureMode: FailureMode;
}

export function judgePrompt(prompt: string, rubric: string[], notes: string, answer: string): string {
  return [
    'You are a strict evaluator (LLM-as-a-judge). Grade the CANDIDATE ANSWER to the TASK.',
    `TASK:\n${prompt}`,
    `RUBRIC TERMS the answer should cover: ${rubric.join('; ')}`,
    notes ? `GRADER NOTES: ${notes}` : '',
    `CANDIDATE ANSWER:\n${answer}`,
    'Reply with ONLY a JSON object, no prose:',
    '{"score": <integer 0-100>, "rationale": "<one sentence>", "failure_mode": "none|hallucination|incomplete|off-format|off-topic|unsafe"}',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** Pair-judge prompt used on the slow shared endpoint: one call grades both answers. */
export function pairJudgePrompt(prompt: string, rubric: string[], notes: string, a: string, b: string): string {
  return [
    'You are a strict evaluator (LLM-as-a-judge). Grade ANSWER A and ANSWER B to the TASK independently.',
    `TASK:\n${prompt}`,
    `RUBRIC TERMS: ${rubric.join('; ')}`,
    notes ? `GRADER NOTES: ${notes}` : '',
    `ANSWER A:\n${a}`,
    `ANSWER B:\n${b}`,
    'Reply with ONLY a JSON array of two objects (A then B), no prose:',
    '[{"score": <0-100>, "rationale": "<one sentence>", "failure_mode": "none|hallucination|incomplete|off-format|off-topic|unsafe"}, {...}]',
  ]
    .filter(Boolean)
    .join('\n\n');
}

function toVerdict(o: unknown): JudgeVerdict | null {
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  const score = Number(r.score);
  if (!Number.isFinite(score)) return null;
  const fm = String(r.failure_mode ?? r.failureMode ?? 'none').toLowerCase() as FailureMode;
  return {
    score: Math.max(0, Math.min(100, Math.round(score))),
    rationale: String(r.rationale ?? '').slice(0, 300) || 'No rationale returned.',
    failureMode: FAILURE_MODES.includes(fm) ? fm : 'none',
  };
}

export function parseJudge(text: string): JudgeVerdict {
  const m = text.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      const v = toVerdict(JSON.parse(m[0]));
      if (v) return v;
    } catch {
      /* fall through */
    }
  }
  return { score: 0, rationale: 'Judge reply was not valid JSON.', failureMode: 'off-format' };
}

export function parsePairJudge(text: string): [JudgeVerdict, JudgeVerdict] | null {
  const m = text.match(/\[[\s\S]*\]/);
  if (!m) return null;
  try {
    const arr = JSON.parse(m[0]);
    if (!Array.isArray(arr) || arr.length < 2) return null;
    const a = toVerdict(arr[0]);
    const b = toVerdict(arr[1]);
    return a && b ? [a, b] : null;
  } catch {
    return null;
  }
}
