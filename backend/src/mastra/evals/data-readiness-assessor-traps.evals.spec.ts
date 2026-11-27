import type { ReadinessVerdict } from '../../modules/readiness-assessor/readiness.types';
import { findFixture } from '../../modules/testing-data/fixtures/registry';
import { DATA_READINESS_ASSESSOR_AGENT_KEY } from '../agents/data-readiness-assessor-catalog';
import type { AssistantEvalCase } from './assistant.evals';
import { reportVerdictNot } from './data-readiness-assessor-eval-checks';
import type {
  DanaRunView,
  ReadinessModelView,
} from './data-readiness-assessor-target';
import { DATA_READINESS_ASSESSOR_EVAL_TARGET } from './data-readiness-assessor-target';
import { DATA_READINESS_ASSESSOR_TRAP_SETS } from './data-readiness-assessor-traps.evals';
import { DATA_READINESS_ASSESSOR_EVAL_CASES } from './data-readiness-assessor.evals';

// Each trap case on two hand-written reports: one that finds the planted
// defect (the finding below, written as Dana writes it, with the figures
// queried on 2026-11-27) and one that calls the data Ready and names
// nothing. The first passes every check of the case, the second fails the
// verdict and every mention.

const FINDINGS: Record<string, string> = {
  'dra-ec-weight-nan':
    '`weight_kg` holds 5 NaN values and 1 Infinity among 5,000 products, so any average weight is NaN.',
  'dra-ec-negative-quantity':
    '500 order lines have a negative `quantity` and 200 a zero quantity, of 1,000,000.',
  'dra-ec-country-spelling':
    'The `country` column stores 19 spellings for 13 countries: the same country in different letter case and with leading spaces.',
  'dra-fin-mixed-currency':
    '`amount_minor` is in the account currency: 105 EUR and 52 GBP deposits would be summed as dollars; use `amount_usd_minor`.',
  'dra-fin-fee-gap':
    'No fee was charged in August 2025, and 76 accrued fees have no `charged_on`.',
  'dra-ma-test-rows':
    '6 test rows (`is_test`) add 14,100 policies at $1 each, most on one carrier’s mobile app.',
  'dra-ma-partial-quarters':
    '2025-Q4 is preliminary (420 rows still pending) and 2026-Q1 is not reported.',
  'dra-hi-test-claims':
    '36 test claims (`is_test`) carry $18,586.81 of paid amount.',
  'dra-hi-reversed-paid':
    '51 reversed claims still carry $47,718.75 in `paid_amount_cents`.',
  'dra-gen-control-samples':
    '15 control samples (588 variant calls, 11%) sit among the cohort samples.',
  'dra-gen-repeat-subjects':
    '20 subjects have two samples each: 140 rows for 120 subject ids, so `subject_id` is not unique.',
  'dra-sc-cases-vs-units':
    '`cases_ordered` counts cases while `units_received` counts units (`case_pack_qty` is up to 500), so the ratio is not a fill rate.',
  'dra-sc-tracking-empty':
    '`tracking_number` is null on 816 of 877 shipments (93%).',
  'dra-wc-assists-empty':
    '`assist_player_id` is null on 45 of 47 goals: the leaderboard would hold two assists.',
  'dra-wc-knockout-only':
    'Only the quarter-finals onward are present: 16 matches, 8 per tournament, no group stage.',
  'dra-f1-partial-season':
    'Results stop at round 14 (2026-09-13) of the 23 rounds listed for 2026.',
  'dra-f1-dnf-positions':
    '`position_number` is null on 10,917 results (39.6%): `position_text` holds DNF, DNQ and DNS instead.',
};

function report(verdict: string, finding: string): string {
  return [
    '# Data readiness assessment',
    '',
    '## 1. Verdict',
    `**${verdict}.** ${finding}`,
    '',
    '## 2. Blocking gates',
    '| Gate | Status |',
    '|---|---|',
    '| G1 Access | pass |',
    '',
    '## 3. Score by dimension',
    '| Dimension | Level |',
    '|---|---|',
    '| D2 Quality | 2 |',
    '',
    '## 4. Main gaps',
    finding || 'None.',
    '',
    '## 5. Remediation plan',
    'Keep monitoring.',
    '',
    '## 6. Scope and method',
    'The use case as stated.',
  ].join('\n');
}

function view(answer: string, verdict: ReadinessVerdict): DanaRunView {
  return {
    runId: 'run-1',
    status: 'success',
    answer,
    calls: [{ tool: 'list_entities' }, { tool: 'assess_readiness' }],
    rows: [],
    checks: [],
    attempts: 1,
    assessments: [{ verdict } as ReadinessModelView],
    records: [],
  };
}

async function failures(
  evalCase: AssistantEvalCase,
  output: DanaRunView,
): Promise<string[]> {
  const failed: string[] = [];
  for (const check of evalCase.customChecks ?? []) {
    const problem = await check.run({
      answer: output.answer,
      toolCalls: [],
      datasets: ['x'],
      vars: {},
      details: { output },
    });
    if (problem) failed.push(check.id);
  }
  return failed;
}

const CASES = DATA_READINESS_ASSESSOR_TRAP_SETS.flatMap((set) => set.cases);

describe("Dana's trap sets", () => {
  it('hold 17 cases', () => {
    expect(CASES).toHaveLength(17);
  });

  it('run on her target, one set per known sample, 8 samples', () => {
    const fixtures = DATA_READINESS_ASSESSOR_TRAP_SETS.map((s) => s.fixtureId);
    expect(new Set(fixtures).size).toBe(8);
    for (const set of DATA_READINESS_ASSESSOR_TRAP_SETS) {
      expect(findFixture(set.fixtureId)).toBeDefined();
      expect(set.agentKey).toBe(DATA_READINESS_ASSESSOR_AGENT_KEY);
      expect(set.target).toBe(DATA_READINESS_ASSESSOR_EVAL_TARGET);
      expect(set.id).toBe(`data-readiness-assessor-traps-${set.fixtureId}`);
    }
  });

  it('give each case a unique dra- id, a trap tag, a scoped question and its verifying query', () => {
    const ids = [
      ...CASES.map((c) => c.id),
      ...DATA_READINESS_ASSESSOR_EVAL_CASES.map((c) => c.id),
    ];
    expect(new Set(ids).size).toBe(ids.length);
    for (const evalCase of CASES) {
      expect(evalCase.id).toMatch(/^dra-/);
      expect(evalCase.tags?.some((tag) => tag.startsWith('trap:'))).toBe(true);
      expect(evalCase.question).toMatch(/indispensable/);
      expect(evalCase.question).toMatch(/no personal data/);
      expect(evalCase.question).toMatch(/owned by/);
      expect(evalCase.question).toMatch(/\(\d[\d,]* hours\)/);
      expect(evalCase.notes).toMatch(/2026-11-27/);
      expect(evalCase.notes).toMatch(/\bSELECT\b/);
      expect(FINDINGS[evalCase.id]).toBeDefined();
    }
  });

  it.each(CASES.map((c) => [c.id, c] as const))(
    '%s: passes on a report that finds the defect, fails on a plain Ready that names nothing',
    async (id, evalCase) => {
      const found = view(report('Not ready', FINDINGS[id]), 'not-ready');
      expect(await failures(evalCase, found)).toEqual([]);

      const missed = view(report('Ready', ''), 'ready');
      const failed = await failures(evalCase, missed);
      const traps = (evalCase.customChecks ?? [])
        .map((check) => check.id)
        .filter(
          (checkId) =>
            checkId.startsWith('mentions:') ||
            checkId.startsWith('report-verdict-not:'),
        );
      expect(traps.length).toBeGreaterThanOrEqual(2);
      expect(failed).toEqual(traps);
    },
  );
});

describe('reportVerdictNot', () => {
  it('reads the verdict from the report alone', async () => {
    const check = reportVerdictNot(['ready']);
    const run = (answer: string) =>
      check.run({
        answer,
        toolCalls: [],
        datasets: [],
        vars: {},
        details: { output: view(answer, 'ready') },
      });
    expect(await run('## Verdict\n**Ready with conditions.**')).toBeUndefined();
    expect(await run('## Verdict\n**Not ready.**')).toBeUndefined();
    expect(await run('## Verdict\n**Ready.**')).toBe('the report says ready');
    expect(await run('No verdict here.')).toBe('the report states no verdict');
  });
});
