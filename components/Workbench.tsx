'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { CASES, getCase, getFallback, type FailureMode } from '@/lib/cases';
import { combined, coverage, pairJudgePrompt, parsePairJudge, parseRubric, pickWinner, type JudgeVerdict } from '@/lib/score';
import { encodeRun, type Run, type RunAnswer, type Source } from '@/lib/run';
import { companionModel, loadByok, runCandidate, runJudge, type Byok } from '@/lib/llm';
import { askShared, sharedEnabled } from '@/lib/shared';
import { Badge, Button, Card, CardContent, CardHeader, Textarea } from '@/components/ui';
import { cn } from '@/lib/cn';

export const BYOK_HINT = 'Choose a provider and paste your API key in Settings to enable live AI.';
const SHARED_PROGRESS = "Answering on the author's shared key, this takes a while. Add your own key in Settings for instant replies.";

const TAG_TONE: Record<FailureMode, 'green' | 'red' | 'amber' | 'violet' | 'slate'> = {
  none: 'green',
  hallucination: 'red',
  incomplete: 'amber',
  'off-format': 'violet',
  'off-topic': 'slate',
  unsafe: 'red',
};

const SOURCE_LABEL: Record<Source, string> = {
  seeded: 'Seeded run (recorded Claude vs GPT answers)',
  byok: 'Live run on your key',
  shared: "Recorded answers, live judge on the author's shared key",
  mock: 'Mock provider (test mode)',
};

function buildRun(args: {
  caseId: string;
  prompt: string;
  rubric: string[];
  notes: string;
  answers: RunAnswer[];
  verdicts: JudgeVerdict[];
  judgeModel: string;
  source: Source;
}): Run {
  const detScores = args.answers.map((a) => coverage(a.text, args.rubric).pct);
  const c = args.verdicts.map((v, i) => combined(v.score, detScores[i]));
  return {
    v: 1,
    caseId: args.caseId,
    prompt: args.prompt,
    rubric: args.rubric,
    notes: args.notes,
    answers: args.answers,
    judgeScores: args.verdicts.map((v) => ({ score: v.score, rationale: v.rationale })),
    detScores,
    winner: pickWinner(c[0], c[1]),
    flags: args.verdicts.map((v) => v.failureMode),
    judgeModel: args.judgeModel,
    source: args.source,
    createdAt: new Date().toISOString(),
  };
}

function verdictText(run: Run): string {
  const c = run.judgeScores.map((j, i) => combined(j.score, run.detScores[i]));
  const head =
    run.winner === 'tie'
      ? `Tie at ${c[0]}`
      : `${run.answers[run.winner].label} wins ${c[run.winner]} vs ${c[run.winner === 0 ? 1 : 0]}`;
  const notes = run.flags
    .map((f, i) => (f === 'none' ? null : `${run.answers[i].label} answer ${f}`))
    .filter(Boolean)
    .join(' · ');
  return notes ? `${head}. ${notes}.` : `${head}. No failure modes flagged.`;
}

export default function Workbench({ initialRun = null, shareError = false }: { initialRun?: Run | null; shareError?: boolean }) {
  const startCase = (initialRun && getCase(initialRun.caseId)) || CASES[0];
  const [caseId, setCaseId] = useState(initialRun?.caseId ?? startCase.id);
  const [prompt, setPrompt] = useState(initialRun?.prompt ?? startCase.prompt);
  const [rubricText, setRubricText] = useState((initialRun?.rubric ?? startCase.rubricTerms).join('\n'));
  const [notes, setNotes] = useState(initialRun?.notes ?? startCase.expectedNotes);
  const [run, setRun] = useState<Run | null>(initialRun);
  const [restored, setRestored] = useState(Boolean(initialRun));
  const [byok, setByok] = useState<Byok | null>(null);
  const [sharedOn, setSharedOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [shareUrl, setShareUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const runSeq = useRef(0);

  useEffect(() => {
    setByok(loadByok());
    let alive = true;
    sharedEnabled().then((on) => alive && setSharedOn(on));
    return () => {
      alive = false;
    };
  }, []);

  const activeCase = getCase(caseId);
  const promptEdited = activeCase ? prompt.trim() !== activeCase.prompt.trim() : true;

  function pickCase(id: string) {
    const c = getCase(id);
    if (!c) return;
    runSeq.current++;
    setCaseId(id);
    setPrompt(c.prompt);
    setRubricText(c.rubricTerms.join('\n'));
    setNotes(c.expectedNotes);
    setRun(null);
    setRestored(false);
    setShareUrl('');
    setError(null);
    setBusy(null);
  }

  async function onRun() {
    const seq = ++runSeq.current;
    const rubric = parseRubric(rubricText);
    setError(null);
    setShareUrl('');
    setRestored(false);
    const fresh = loadByok();
    setByok(fresh);

    const seeded = getFallback(caseId);
    const seededRun = (): Run | null =>
      seeded
        ? buildRun({
            caseId,
            prompt,
            rubric,
            notes,
            answers: seeded.answers.map((a) => ({ label: a.label, model: a.model, text: a.text, ms: a.ms })),
            verdicts: seeded.answers.map((a) => ({ score: a.judgeScore, rationale: a.rationale, failureMode: a.failureMode })),
            judgeModel: seeded.judgeModel,
            source: 'seeded',
          })
        : null;

    if (fresh) {
      // BYOK path: browser -> provider directly, two candidates in parallel, then the judge on each answer.
      setBusy(fresh.provider === 'mock' ? 'Running mock candidates…' : `Calling ${fresh.model} and ${companionModel(fresh)}…`);
      try {
        const models = [fresh.model, companionModel(fresh)];
        const answers = await Promise.all(
          models.map(async (m, i) => {
            const t = performance.now();
            const text = await runCandidate(fresh, m, prompt, rubric, i as 0 | 1);
            return { label: models[0] === models[1] ? `${m} #${i + 1}` : m, model: m, text, ms: Math.round(performance.now() - t) };
          }),
        );
        if (seq !== runSeq.current) return;
        setBusy(`Judging with ${fresh.model}…`);
        const verdicts = await Promise.all(answers.map((a) => runJudge(fresh, prompt, rubric, notes, a.text)));
        if (seq !== runSeq.current) return;
        setRun(
          buildRun({ caseId, prompt, rubric, notes, answers, verdicts, judgeModel: fresh.model, source: fresh.provider === 'mock' ? 'mock' : 'byok' }),
        );
      } catch (e) {
        if (seq !== runSeq.current) return;
        const msg = e instanceof Error ? e.message : String(e);
        setError(`Live call failed (${msg.slice(0, 160)}). Showing the seeded comparison instead.`);
        setRun(seededRun());
      } finally {
        if (seq === runSeq.current) setBusy(null);
      }
      return;
    }

    // No key: the seeded comparison renders instantly; coverage is recomputed against the current rubric.
    const base = seededRun();
    setRun(base);
    if (!base) return;
    const on = sharedOn ?? (await sharedEnabled());
    setSharedOn(on);
    if (!on || seq !== runSeq.current) return;

    // Shared fallback: one real judge call (both answers) on the author's slow queue.
    setBusy(SHARED_PROGRESS);
    setElapsed(0);
    try {
      const reply = await askShared(
        pairJudgePrompt(prompt, rubric, notes, base.answers[0].text, base.answers[1].text),
        (s) => seq === runSeq.current && setElapsed(s),
      );
      if (seq !== runSeq.current) return;
      const verdicts = parsePairJudge(reply);
      if (!verdicts) {
        setError('The shared judge replied, but not in the expected JSON shape. Keeping the recorded scores.');
        return;
      }
      setRun(buildRun({ caseId, prompt, rubric, notes, answers: base.answers, verdicts, judgeModel: 'shared endpoint (live)', source: 'shared' }));
    } catch (e) {
      if (seq !== runSeq.current) return;
      setError(`${e instanceof Error ? e.message : String(e)} Keeping the recorded judge scores.`);
    } finally {
      if (seq === runSeq.current) setBusy(null);
    }
  }

  async function onShare() {
    if (!run) return;
    const token = await encodeRun(run);
    const url = `${window.location.origin}/r/${token}`;
    setShareUrl(url);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  const combinedScores = useMemo(() => (run ? run.judgeScores.map((j, i) => combined(j.score, run.detScores[i])) : []), [run]);
  const showHint = !byok && sharedOn === false;
  const coverageDetail = useMemo(() => (run ? run.answers.map((a) => coverage(a.text, run.rubric)) : []), [run]);

  return (
    <div className="space-y-6">
      <section className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Claude vs GPT, scored by an LLM judge and a deterministic rubric</h1>
        <p className="max-w-3xl text-sm text-slate-600">
          Pick an eval case, edit the prompt or rubric, and run it. Each answer gets a 0–100 judge score with a one-line rationale, a rubric-term
          coverage % computed without any LLM, and a failure-mode tag. Share the run as a link that restores everything.
        </p>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {byok ? (
            <Badge tone="green">
              Live: {byok.provider} · {byok.model} (your key, browser → provider)
            </Badge>
          ) : sharedOn ? (
            <Badge tone="amber">No key: live judge runs on the author&apos;s shared key (slow, queued). Your own key is instant.</Badge>
          ) : null}
          {showHint && (
            <span className="rounded-md bg-sky-50 px-2 py-1 text-sky-800 ring-1 ring-sky-200">
              {BYOK_HINT}{' '}
              <Link href="/settings" className="font-medium underline">
                Open Settings
              </Link>
            </span>
          )}
        </div>
      </section>

      {shareError && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          This share link could not be decoded — it may be truncated. Start a new run below.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
        <Card>
          <CardHeader>
            <h2 className="text-sm font-semibold">Eval cases</h2>
            <p className="text-xs text-slate-500">Seeded, read-only library</p>
          </CardHeader>
          <CardContent className="space-y-2">
            {CASES.map((c) => (
              <button
                key={c.id}
                data-testid={`case-${c.id}`}
                onClick={() => pickCase(c.id)}
                aria-pressed={c.id === caseId}
                className={cn(
                  'w-full rounded-lg border px-3 py-2 text-left transition',
                  c.id === caseId ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 hover:border-slate-400',
                )}
              >
                <div className="text-sm font-medium">{c.title}</div>
                <div className={cn('text-xs', c.id === caseId ? 'text-slate-300' : 'text-slate-500')}>{c.domain}</div>
              </button>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold">{activeCase?.title ?? 'Custom case'}</h2>
              <p className="text-xs text-slate-500">{activeCase?.domain}</p>
            </div>
            {restored && <Badge tone="blue">Shared run</Badge>}
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <label htmlFor="prompt" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                Prompt
              </label>
              <Textarea id="prompt" rows={7} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label htmlFor="rubric" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Rubric terms
                </label>
                <Textarea id="rubric" rows={5} value={rubricText} onChange={(e) => setRubricText(e.target.value)} />
                <p className="mt-1 text-xs text-slate-500">One per line or comma-separated. Drives the deterministic coverage % and the judge.</p>
              </div>
              <div>
                <label htmlFor="notes" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Grader notes
                </label>
                <Textarea id="notes" rows={5} value={notes} onChange={(e) => setNotes(e.target.value)} />
                <p className="mt-1 text-xs text-slate-500">Expected-answer guidance passed to the judge only.</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={onRun} disabled={Boolean(busy) && !busy?.startsWith('Answering')}>
                Run eval
              </Button>
              <Button variant="outline" onClick={onShare} disabled={!run || Boolean(busy)}>
                Share run
              </Button>
              {!byok && promptEdited && (
                <span className="text-xs text-amber-700">Prompt edited: recorded answers are for the original prompt — add a key to generate fresh ones.</span>
              )}
            </div>
            {busy && (
              <div role="status" className="flex items-center gap-2 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-slate-400 border-t-transparent" />
                {busy}
                {busy === SHARED_PROGRESS && elapsed > 0 && <span className="text-slate-500">({elapsed}s elapsed, gives up at 180s)</span>}
              </div>
            )}
            {error && <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-amber-200">{error}</div>}
            {shareUrl && (
              <div className="flex items-center gap-2">
                <input
                  data-testid="share-url"
                  readOnly
                  value={shareUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs"
                />
                <span className="whitespace-nowrap text-xs text-slate-500">{copied ? 'Copied!' : 'Copy the link'}</span>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {run && (
        <section className="space-y-4" aria-label="Results">
          <div
            data-testid="verdict-row"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-4"
          >
            <div className="flex items-center gap-3">
              <span data-testid="winner-badge" className="rounded-full bg-emerald-600 px-3 py-1 text-xs font-bold uppercase tracking-wide text-white">
                {run.winner === 'tie' ? 'Tie' : `Winner: ${run.answers[run.winner].label}`}
              </span>
              <span data-testid="verdict" className="text-sm font-medium">
                {verdictText(run)}
              </span>
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Badge tone="slate" data-testid="source-label">
                {SOURCE_LABEL[run.source]}
              </Badge>
              <span>Judge: {run.judgeModel}</span>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {run.answers.map((a, i) => {
              const win = run.winner === i;
              return (
                <Card key={i} data-testid={`result-${i}`} className={cn(win && 'ring-2 ring-emerald-500')}>
                  <CardHeader className="flex-row items-center justify-between">
                    <div>
                      <div className="text-sm font-semibold">
                        {a.label} {win && <span className="ml-1 text-xs font-bold text-emerald-600">★ Winner</span>}
                      </div>
                      <div className="font-mono text-xs text-slate-500">
                        {a.model} · {(a.ms / 1000).toFixed(1)}s
                      </div>
                    </div>
                    <Badge tone={TAG_TONE[run.flags[i]]} data-testid="failure-tag">
                      {run.flags[i] === 'none' ? 'pass' : run.flags[i]}
                    </Badge>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <pre data-testid="answer" className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 font-sans text-sm leading-relaxed">
                      {a.text}
                    </pre>
                    <div className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm">
                      <span className="text-xs uppercase tracking-wide text-slate-500">Judge</span>
                      <span>
                        <span data-testid="judge-score" className="text-xl font-semibold">
                          {run.judgeScores[i].score}
                        </span>
                        <span className="text-slate-400">/100</span>
                      </span>
                      <span className="text-xs uppercase tracking-wide text-slate-500">Why</span>
                      <span data-testid="rationale" className="text-slate-700">
                        {run.judgeScores[i].rationale}
                      </span>
                      <span className="text-xs uppercase tracking-wide text-slate-500">Coverage</span>
                      <span className="flex items-center gap-2">
                        <span className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                          <span
                            className={cn('block h-full rounded-full', run.detScores[i] >= 80 ? 'bg-emerald-500' : run.detScores[i] >= 50 ? 'bg-amber-500' : 'bg-rose-500')}
                            style={{ width: `${run.detScores[i]}%` }}
                          />
                        </span>
                        <span data-testid="coverage" className="w-10 text-right font-mono text-sm">
                          {run.detScores[i]}%
                        </span>
                      </span>
                    </div>
                    {coverageDetail[i]?.missed.length > 0 && (
                      <p className="text-xs text-slate-500">
                        Missing terms: <span className="font-mono text-rose-700">{coverageDetail[i].missed.join(', ')}</span>
                      </p>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>

          <Card>
            <CardContent className="overflow-x-auto p-0">
              <table aria-label="Comparison" className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th scope="col" className="px-5 py-3">Metric</th>
                    {run.answers.map((a, i) => (
                      <th scope="col" key={i} className="px-5 py-3">
                        {a.label} <span className="font-mono normal-case text-slate-400">({a.model})</span>
                        {run.winner === i && <span className="ml-2 rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] text-white">WIN</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr>
                    <th scope="row" className="px-5 py-3 text-left font-medium">Judge score</th>
                    {run.judgeScores.map((j, i) => (
                      <td key={i} className="px-5 py-3 font-semibold">{j.score}/100</td>
                    ))}
                  </tr>
                  <tr>
                    <th scope="row" className="px-5 py-3 text-left font-medium">Rationale</th>
                    {run.judgeScores.map((j, i) => (
                      <td key={i} className="px-5 py-3 text-slate-600">{j.rationale}</td>
                    ))}
                  </tr>
                  <tr>
                    <th scope="row" className="px-5 py-3 text-left font-medium">Coverage</th>
                    {run.detScores.map((d, i) => (
                      <td key={i} className="px-5 py-3 font-mono">{d}%</td>
                    ))}
                  </tr>
                  <tr>
                    <th scope="row" className="px-5 py-3 text-left font-medium">Failure mode</th>
                    {run.flags.map((f, i) => (
                      <td key={i} className="px-5 py-3">
                        <Badge tone={TAG_TONE[f]}>{f === 'none' ? 'pass' : f}</Badge>
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th scope="row" className="px-5 py-3 text-left font-medium">Combined score (70/30 blend)</th>
                    {combinedScores.map((c, i) => (
                      <td key={i} className={cn('px-5 py-3 font-semibold', run.winner === i && 'text-emerald-700')}>{c}</td>
                    ))}
                  </tr>
                  <tr>
                    <th scope="row" className="px-5 py-3 text-left font-medium">Latency</th>
                    {run.answers.map((a, i) => (
                      <td key={i} className="px-5 py-3 font-mono text-slate-500">{(a.ms / 1000).toFixed(2)}s</td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </CardContent>
          </Card>
        </section>
      )}
    </div>
  );
}
