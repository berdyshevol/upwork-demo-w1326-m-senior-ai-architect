import type { FailureMode } from './cases';

export type Source = 'seeded' | 'byok' | 'shared' | 'mock';

export interface RunAnswer {
  label: string;
  model: string;
  text: string;
  ms: number;
}

export interface Run {
  v: 1;
  caseId: string;
  prompt: string;
  rubric: string[];
  notes: string;
  answers: RunAnswer[];
  judgeScores: { score: number; rationale: string }[];
  detScores: number[];
  winner: 0 | 1 | 'tie';
  flags: FailureMode[];
  judgeModel: string;
  source: Source;
  createdAt: string;
}

const MAX_ANSWER = 2400;

function toB64Url(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64Url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const res = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}

/** Encode a run into a URL-safe token: "z" + base64url(deflate-raw(JSON)). Works in browser and Node 18+. */
export async function encodeRun(run: Run): Promise<string> {
  const slim: Run = { ...run, answers: run.answers.map((a) => ({ ...a, text: a.text.slice(0, MAX_ANSWER) })) };
  const json = new TextEncoder().encode(JSON.stringify(slim));
  return 'z' + toB64Url(await pipe(json, new CompressionStream('deflate-raw')));
}

export async function decodeRun(token: string): Promise<Run | null> {
  try {
    const t = decodeURIComponent(token);
    let bytes: Uint8Array;
    if (t.startsWith('z')) bytes = await pipe(fromB64Url(t.slice(1)), new DecompressionStream('deflate-raw'));
    else bytes = fromB64Url(t);
    const run = JSON.parse(new TextDecoder().decode(bytes)) as Run;
    if (!run || run.v !== 1 || !Array.isArray(run.answers) || run.answers.length !== 2) return null;
    return run;
  } catch {
    return null;
  }
}
