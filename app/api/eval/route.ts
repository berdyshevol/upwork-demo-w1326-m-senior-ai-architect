// Shared no-key fallback: proxies ONE job to the author's queue at DEMO_LLM_URL.
// Stateless by design (ADR 0001): the job id travels back to the browser, which polls this route.
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const MAX_PROMPT = 6000;

function base(): string | null {
  const u = process.env.DEMO_LLM_URL;
  return u && /^https?:\/\//.test(u) ? u.replace(/\/+$/, '') : null;
}

/** GET /api/eval -> { enabled }   |   GET /api/eval?id=123 -> { status, response?, error? } */
export async function GET(req: Request) {
  const b = base();
  const id = new URL(req.url).searchParams.get('id');
  if (!id) return NextResponse.json({ enabled: Boolean(b) });
  if (!b) return NextResponse.json({ status: 'error', error: 'Shared fallback is not configured.' }, { status: 503 });
  if (!/^[\w-]{1,64}$/.test(id)) return NextResponse.json({ status: 'error', error: 'Bad job id.' }, { status: 400 });
  try {
    const res = await fetch(`${b}/${encodeURIComponent(id)}`, { cache: 'no-store' });
    if (res.status === 429) return NextResponse.json({ status: 'running', rateLimited: true });
    const job = (await res.json()) as { status?: string; response?: string; error?: string };
    if (job.status === 'running' || job.status === 'queued' || job.status === 'pending') return NextResponse.json({ status: 'running' });
    if (job.status === 'done') return NextResponse.json({ status: 'done', response: String(job.response ?? '') });
    return NextResponse.json({ status: 'error', error: job.error || `Job ended with status "${job.status}".` });
  } catch {
    return NextResponse.json({ status: 'error', error: 'Could not reach the shared endpoint.' }, { status: 502 });
  }
}

/** POST /api/eval { prompt } -> { id } | { error, rateLimited? } */
export async function POST(req: Request) {
  const b = base();
  if (!b) return NextResponse.json({ error: 'Shared fallback is not configured.' }, { status: 503 });
  let prompt = '';
  try {
    prompt = String(((await req.json()) as { prompt?: unknown }).prompt ?? '');
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }
  if (!prompt.trim()) return NextResponse.json({ error: 'Empty prompt.' }, { status: 400 });
  try {
    const created = await fetch(b, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: prompt.slice(0, MAX_PROMPT), profile: 'simple' }),
      cache: 'no-store',
    });
    if (created.status === 429) {
      return NextResponse.json({ error: 'The shared key is busy (rate-limited). Retry in a minute, or add your own key in Settings.', rateLimited: true }, { status: 429 });
    }
    if (!created.ok) return NextResponse.json({ error: `Shared endpoint returned ${created.status}.` }, { status: 502 });
    const { id } = (await created.json()) as { id?: string | number };
    if (id === undefined || id === null) return NextResponse.json({ error: 'Shared endpoint returned no job id.' }, { status: 502 });
    return NextResponse.json({ id: String(id) });
  } catch {
    return NextResponse.json({ error: 'Could not reach the shared endpoint.' }, { status: 502 });
  }
}
