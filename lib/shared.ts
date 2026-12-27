'use client';
// Client side of the shared fallback: create a job via our route, then poll it (bounded at ~3 minutes).

export async function sharedEnabled(): Promise<boolean> {
  try {
    const r = await fetch('/api/eval', { cache: 'no-store' });
    if (!r.ok) return false;
    return Boolean(((await r.json()) as { enabled?: boolean }).enabled);
  } catch {
    return false;
  }
}

const LIMIT_MS = 180_000;

export async function askShared(prompt: string, onTick?: (elapsedS: number) => void, signal?: AbortSignal): Promise<string> {
  const created = await fetch('/api/eval', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt }),
  });
  const c = (await created.json()) as { id?: string; error?: string };
  if (!created.ok || !c.id) throw new Error(c.error || 'Could not queue the job on the shared key.');
  const start = Date.now();
  while (Date.now() - start < LIMIT_MS) {
    if (signal?.aborted) throw new Error('Cancelled.');
    await new Promise((r) => setTimeout(r, 2000));
    onTick?.(Math.round((Date.now() - start) / 1000));
    const res = await fetch(`/api/eval?id=${encodeURIComponent(c.id)}`, { cache: 'no-store' });
    const job = (await res.json()) as { status: string; response?: string; error?: string };
    if (job.status === 'running') continue;
    if (job.status === 'done') return job.response ?? '';
    throw new Error(job.error || 'The shared job failed.');
  }
  throw new Error('The shared key did not answer within 3 minutes. Try again later, or add your own key in Settings for instant replies.');
}
