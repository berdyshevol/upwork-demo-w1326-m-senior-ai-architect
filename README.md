# LLM Eval Workbench — Claude vs GPT, judged

## Live demo

https://upwork-demo-w1326-m-senior-ai-archi.vercel.app


A small eval harness built with Next.js. You run a prompt against two models, score each answer with an **LLM-as-a-judge** (a 0–100 score, a one-line rationale and a failure-mode tag) plus a **deterministic rubric-coverage metric**, and get a side-by-side verdict that names a winner. You can share a full run as a URL.

## What it demonstrates

- **Eval case library**: three seeded cases (medical discharge summary, legal clause → JSON extraction, support refund reply), each with a prompt, rubric terms and grader notes. You can edit all of them before running.
- **Two candidates and a judge**: each candidate answer is scored by an LLM judge. Coverage % (how many rubric terms appear in the answer) is computed without any LLM. The winner is picked on a 70/30 blend of judge score and coverage.
- **Failure-mode tags**: `pass`, `hallucination`, `incomplete`, `off-format`, `off-topic` and `unsafe`, taken from the judge's output.
- **Share run**: the whole run (inputs and results) is deflate-compressed and base64url-encoded into `/r/<token>`. There is no database and no server memory, so any serverless instance can render the link.
- **Three ways to run the AI**:
  1. **BYOK (fast, preferred)**: in `/settings`, pick Anthropic, OpenAI or Google, paste a key and choose a model. The key is stored only in `localStorage.byok`, and calls go from the browser straight to the provider through the Vercel AI SDK. Your model is candidate A, a sibling model from the same provider is candidate B, and your model acts as the judge.
  2. **No key, shared fallback**: Run instantly shows recorded Claude vs GPT answers. A real live judge call then runs on the author's shared queue, which is slow and queued. It goes through `/api/eval`, which reads `DEMO_LLM_URL` server-side. The browser polls for the result and gives up after 3 minutes.
  3. **No key, no fallback**: the recorded comparison renders with a hint to add a key.

## Run locally

```bash
pnpm install
pnpm dev            # http://localhost:3000
```

No environment variables are needed. You can optionally set `DEMO_LLM_URL` (server-only) to turn on the shared no-key judge.

## Tests

```bash
pnpm exec playwright install --with-deps chromium
pnpm test           # set DEMO_TEST_PORT to change the port (default 3000)
```

The Playwright acceptance tests stub the LLM with a `mock` provider saved in `localStorage.byok`. They run with `DEMO_LLM_URL` unset, so they never call a real model.
