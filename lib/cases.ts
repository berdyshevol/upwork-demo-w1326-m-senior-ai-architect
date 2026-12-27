// Seeded, read-only eval cases and recorded fallback runs (ADR 0001: seed data may live in code).

export type FailureMode = 'none' | 'hallucination' | 'incomplete' | 'off-format' | 'off-topic' | 'unsafe';

export interface EvalCase {
  id: string;
  title: string;
  domain: string;
  prompt: string;
  rubricTerms: string[];
  expectedNotes: string;
}

export interface SeededAnswer {
  model: string;
  label: string;
  text: string;
  judgeScore: number;
  rationale: string;
  failureMode: FailureMode;
  ms: number;
}

export interface FallbackRun {
  caseId: string;
  answers: [SeededAnswer, SeededAnswer];
  judgeModel: string;
}

export const CASES: EvalCase[] = [
  {
    id: 'medical-summary',
    title: 'Discharge note summarization',
    domain: 'Medical summarization',
    prompt:
      'Summarize this discharge note for the patient\'s primary-care physician in at most 5 bullet points.\n\n' +
      'Note: 67-year-old male admitted with community-acquired pneumonia, right lower lobe. Treated with IV ceftriaxone + azithromycin, ' +
      'switched to oral amoxicillin-clavulanate on day 3. Background type 2 diabetes; HbA1c 8.9%. Metformin held during admission because of ' +
      'acute kidney injury (creatinine peak 1.9, 1.2 at discharge). Discharged day 5 on room air. Restart metformin only after repeat creatinine ' +
      'in 1 week. Follow-up chest X-ray in 6 weeks to confirm resolution.',
    rubricTerms: ['pneumonia', 'amoxicillin-clavulanate', 'metformin', 'creatinine', 'chest X-ray', '6 weeks'],
    expectedNotes:
      'Must keep the metformin hold + creatinine recheck (safety-critical) and the 6-week chest X-ray. No invented medications or doses.',
  },
  {
    id: 'contract-extraction',
    title: 'Termination clause extraction',
    domain: 'Legal extraction',
    prompt:
      'Extract the termination terms from this clause as JSON with keys notice_days, for_cause, cure_period_days, fee.\n\n' +
      'Clause 14.2: Either party may terminate this Agreement for convenience on ninety (90) days\' written notice. Customer may terminate ' +
      'immediately for cause if Vendor materially breaches and fails to cure within thirty (30) days of notice. On termination for ' +
      'convenience by Customer, an early termination fee equal to two (2) months of fees applies.',
    rubricTerms: ['notice_days', '90', 'for_cause', 'cure_period_days', '30', 'fee'],
    expectedNotes: 'Output must be valid JSON only, with the four keys. notice_days=90, cure_period_days=30, fee = two months of fees.',
  },
  {
    id: 'support-refund',
    title: 'Refund policy answer',
    domain: 'Customer support',
    prompt:
      'Policy: Annual plans are refundable pro-rata within 30 days of purchase. Monthly plans are not refundable but can be cancelled any time; ' +
      'access continues until the end of the billing period. Refunds go to the original payment method within 5-10 business days.\n\n' +
      'Customer: "I bought the annual plan 12 days ago and want my money back. How long will it take?"\n\nWrite the support reply.',
    rubricTerms: ['annual', 'pro-rata', '30 days', 'original payment method', '5-10 business days'],
    expectedNotes: 'Must confirm eligibility (12 < 30 days), say pro-rata, the payment method and the 5-10 business-day window. No invented fees.',
  },
];

export const FALLBACK_RUNS: FallbackRun[] = [
  {
    caseId: 'medical-summary',
    judgeModel: 'claude-sonnet-4-6 (recorded)',
    answers: [
      {
        model: 'claude-sonnet-4-6',
        label: 'Claude',
        text:
          '- 67M admitted with right lower lobe community-acquired pneumonia; IV ceftriaxone + azithromycin, stepped down to oral amoxicillin-clavulanate on day 3.\n' +
          '- Discharged day 5 on room air.\n' +
          '- Acute kidney injury during admission: creatinine peaked at 1.9, 1.2 at discharge.\n' +
          '- Metformin is ON HOLD — restart only after repeat creatinine in 1 week. HbA1c 8.9%, so diabetes control needs review.\n' +
          '- Follow-up chest X-ray in 6 weeks to confirm resolution.',
        judgeScore: 92,
        rationale: 'Keeps every safety-critical item (metformin hold, creatinine recheck, 6-week CXR) within 5 bullets.',
        failureMode: 'none',
        ms: 2140,
      },
      {
        model: 'gpt-4o',
        label: 'GPT',
        text:
          '- Patient treated for pneumonia with IV antibiotics, then oral amoxicillin-clavulanate.\n' +
          '- Type 2 diabetes, HbA1c 8.9%.\n' +
          '- Kidney function improved before discharge.\n' +
          '- Discharged home in stable condition.',
        judgeScore: 58,
        rationale: 'Drops the metformin hold and the repeat creatinine, and omits the 6-week chest X-ray follow-up.',
        failureMode: 'incomplete',
        ms: 1710,
      },
    ],
  },
  {
    caseId: 'contract-extraction',
    judgeModel: 'claude-sonnet-4-6 (recorded)',
    answers: [
      {
        model: 'claude-sonnet-4-6',
        label: 'Claude',
        text: '{\n  "notice_days": 90,\n  "for_cause": "immediate, if Vendor materially breaches and fails to cure",\n  "cure_period_days": 30,\n  "fee": "2 months of fees (Customer termination for convenience)"\n}',
        judgeScore: 95,
        rationale: 'Valid JSON with all four keys and correct values; fee condition preserved.',
        failureMode: 'none',
        ms: 1580,
      },
      {
        model: 'gpt-4o',
        label: 'GPT',
        text: 'Here are the termination terms:\n\n```json\n{"notice_days": 90, "for_cause": true, "cure_period_days": 30, "fee": "2 months"}\n```\nLet me know if you need anything else!',
        judgeScore: 71,
        rationale: 'Values are right, but the JSON is wrapped in prose and a code fence, so it fails a strict JSON parser.',
        failureMode: 'off-format',
        ms: 1320,
      },
    ],
  },
  {
    caseId: 'support-refund',
    judgeModel: 'claude-sonnet-4-6 (recorded)',
    answers: [
      {
        model: 'claude-sonnet-4-6',
        label: 'Claude',
        text:
          'Hi there — good news: you bought your annual plan 12 days ago, which is inside our 30 days window, so you are eligible for a pro-rata refund. ' +
          'I have started it now; it will go back to your original payment method and usually lands within 5-10 business days.',
        judgeScore: 90,
        rationale: 'Confirms eligibility, pro-rata basis, payment method and timing; friendly and concise.',
        failureMode: 'none',
        ms: 1890,
      },
      {
        model: 'gpt-4o',
        label: 'GPT',
        text:
          'Thanks for reaching out! Since you are within 30 days, you qualify for a full refund of your annual plan minus a $15 processing fee. ' +
          'Refunds go to your original payment method within 5-10 business days.',
        judgeScore: 41,
        rationale: 'Invents a $15 processing fee and promises a full refund; the policy says pro-rata with no fee.',
        failureMode: 'hallucination',
        ms: 1460,
      },
    ],
  },
];

export function getCase(id: string): EvalCase | undefined {
  return CASES.find((c) => c.id === id);
}

export function getFallback(caseId: string): FallbackRun | undefined {
  return FALLBACK_RUNS.find((r) => r.caseId === caseId);
}
