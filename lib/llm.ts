'use client';
// BYOK: the visitor's key lives only in their localStorage and calls go browser -> provider directly.
import { generateText, type LanguageModel } from 'ai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { coverage, judgePrompt, parseJudge, type JudgeVerdict } from './score';

export type Provider = 'anthropic' | 'openai' | 'google' | 'mock';

export interface Byok {
  provider: Provider;
  apiKey: string;
  model: string;
}

export const BYOK_KEY = 'byok';

export const PROVIDERS: { id: Exclude<Provider, 'mock'>; label: string; models: string[] }[] = [
  { id: 'anthropic', label: 'Anthropic', models: ['claude-haiku-4-5', 'claude-sonnet-4-6', 'claude-opus-4-7'] },
  { id: 'openai', label: 'OpenAI', models: ['gpt-4o-mini', 'gpt-4o', 'o1-mini'] },
  { id: 'google', label: 'Google', models: ['gemini-2.0-flash', 'gemini-2.5-pro'] },
];

export function loadByok(): Byok | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(BYOK_KEY);
    if (!raw) return null;
    const b = JSON.parse(raw) as Byok;
    if (!b || !b.provider || !b.apiKey || !b.model) return null;
    return b;
  } catch {
    return null;
  }
}

export function saveByok(b: Byok): void {
  window.localStorage.setItem(BYOK_KEY, JSON.stringify(b));
}

export function clearByok(): void {
  window.localStorage.removeItem(BYOK_KEY);
}

/** Second candidate: a sibling model on the same provider, so one key can run a head-to-head. */
export function companionModel(b: Byok): string {
  if (b.provider === 'mock') return 'mock-model-b';
  const models = PROVIDERS.find((p) => p.id === b.provider)?.models ?? [];
  return models.find((m) => m !== b.model) ?? b.model;
}

export function getModel(b: Byok, modelId: string = b.model): LanguageModel {
  // `dangerouslyAllowBrowser` is passed for parity with the vendor SDKs; the AI SDK forwards the key from the browser.
  const common = { apiKey: b.apiKey, dangerouslyAllowBrowser: true } as { apiKey: string };
  switch (b.provider) {
    case 'anthropic':
      return createAnthropic({ ...common, headers: { 'anthropic-dangerous-direct-browser-access': 'true' } })(modelId);
    case 'openai':
      return createOpenAI(common)(modelId);
    case 'google':
      return createGoogleGenerativeAI(common)(modelId);
    default:
      throw new Error(`Unsupported provider: ${b.provider}`);
  }
}

const CANDIDATE_SYSTEM = 'Answer the task exactly as asked. Follow any output-format instructions strictly.';

export async function runCandidate(b: Byok, modelId: string, prompt: string, rubric: string[], idx: 0 | 1): Promise<string> {
  if (b.provider === 'mock') {
    // Deterministic canned answers for tests: A covers every rubric term, B only the first half.
    const terms = idx === 0 ? rubric : rubric.slice(0, Math.ceil(rubric.length / 2));
    return `[${modelId}] Mock answer covering: ${terms.join(', ')}.`;
  }
  const { text } = await generateText({ model: getModel(b, modelId), system: CANDIDATE_SYSTEM, prompt });
  return text;
}

export async function runJudge(b: Byok, prompt: string, rubric: string[], notes: string, answer: string): Promise<JudgeVerdict> {
  if (b.provider === 'mock') {
    const cov = coverage(answer, rubric).pct;
    return {
      score: Math.round(40 + cov * 0.55),
      rationale: cov >= 80 ? 'Mock judge: covers the rubric fully.' : 'Mock judge: misses several rubric terms.',
      failureMode: cov >= 80 ? 'none' : 'incomplete',
    };
  }
  const { text } = await generateText({ model: getModel(b), prompt: judgePrompt(prompt, rubric, notes, answer) });
  return parseJudge(text);
}
