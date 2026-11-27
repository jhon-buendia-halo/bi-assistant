import { BI_ANALYST_EVAL_SETS } from './bi-analyst.evals';
import {
  BI_ANALYST_TRAP_EVAL_SETS,
  BI_ANALYST_TRAP_VERIFICATION,
} from './bi-analyst-trap.evals';
import type { AssistantEvalCase } from './assistant.evals';
import type { AcceptedDashboard } from './bi-analyst-eval-checks';
import { biaSeedDraft } from './bi-analyst.evals';

jest.mock('../tool-services', () => ({ getDatasetToolServices: jest.fn() }));

const cases = BI_ANALYST_EVAL_SETS.flatMap((set) => set.cases);
const byId = (id: string): AssistantEvalCase => {
  const found = cases.find((c) => c.id === id);
  if (!found) throw new Error(`no case ${id}`);
  return found;
};

/** A seed-shaped accepted dashboard whose result profile is `patch`. */
function accepted(
  patch: Partial<AcceptedDashboard>,
  columns: string[],
): AcceptedDashboard {
  const draft = biaSeedDraft();
  draft.filters = [{ id: 'f', label: 'F', kind: 'select', column: columns[0] }];
  return {
    draft,
    sql: 'SELECT 1',
    rowCount: 40,
    columns,
    totals: {},
    distinct: {},
    ...patch,
  };
}

/** The reasons the case's checks give for an accepted submission. */
async function failures(
  evalCase: AssistantEvalCase,
  a: AcceptedDashboard,
): Promise<string[]> {
  const out: string[] = [];
  for (const check of evalCase.customChecks ?? []) {
    const result = await check.run({
      details: { output: { submissions: 1, refusals: [], accepted: a } },
    } as never);
    // The bound-to-columns check reads the seed draft: ignore it here.
    if (result && check.id !== 'no-binding-errors')
      out.push(`${check.id}: ${result}`);
  }
  return out;
}

describe('Clara eval sets', () => {
  it('give her at least nine questions over several samples', () => {
    expect(cases.length).toBeGreaterThanOrEqual(9);
    expect(new Set(BI_ANALYST_EVAL_SETS.map((s) => s.fixtureId)).size).toBe(7);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    expect(
      BI_ANALYST_TRAP_EVAL_SETS.flatMap((s) => s.cases).length,
    ).toBeGreaterThanOrEqual(8);
  });

  it('run on Clara, one fixture per set, ids bi-analyst-*', () => {
    const ids = new Set<string>();
    for (const set of BI_ANALYST_EVAL_SETS) {
      expect(set.agentKey).toBe('bi-analyst');
      expect(set.id.startsWith('bi-analyst')).toBe(true);
      expect(ids.has(set.id)).toBe(false);
      ids.add(set.id);
    }
  });

  it('keep code checks only, and every trap case proves its figures in notes', () => {
    for (const c of cases) {
      expect(c.judgeRubric).toBeUndefined();
      expect(c.scorers).toEqual([]);
      if (!c.tags?.includes('trap')) continue;
      expect(c.notes).toContain('Verified 2026-11-27');
      expect(c.notes).toContain(BI_ANALYST_TRAP_VERIFICATION[c.id].sql);
    }
    expect(Object.keys(BI_ANALYST_TRAP_VERIFICATION).sort()).toEqual(
      cases
        .filter((c) => c.tags?.includes('trap'))
        .map((c) => c.id)
        .sort(),
    );
  });
});

describe('the trap cases tell a right dashboard from one that fell in', () => {
  it('health billed: test claims move the total', async () => {
    const c = byId('bia-health-billed-by-plan');
    const cols = ['plan_name', 'claim_type', 'billed_cents'];
    expect(
      await failures(
        c,
        accepted({ totals: { billed_cents: 246596400 } }, cols),
      ),
    ).toEqual([]);
    expect(
      await failures(
        c,
        accepted({ totals: { billed_cents: 253545000 } }, cols),
      ),
    ).toHaveLength(1);
  });

  it('legacy orders: duplicates and unfolded statuses fail', async () => {
    const c = byId('bia-edge-legacy-orders');
    const cols = ['status', 'order_count'];
    expect(
      await failures(
        c,
        accepted(
          { totals: { order_count: 5050 }, distinct: { status: 4 } },
          cols,
        ),
      ),
    ).toEqual([]);
    expect(
      await failures(
        c,
        accepted(
          { totals: { order_count: 5250 }, distinct: { status: 6 } },
          cols,
        ),
      ),
    ).toHaveLength(2);
  });

  it('finance: a currency-mixed sum fails, USD on real accounts passes', async () => {
    const c = byId('bia-finance-txn-value');
    const cols = ['channel', 'amount'];
    expect(
      await failures(c, accepted({ totals: { amount: 652643243 } }, cols)),
    ).toEqual([]);
    expect(
      await failures(c, accepted({ totals: { amount: 685438235 } }, cols)),
    ).toHaveLength(1);
  });

  it('genomics: controls in the calls fail', async () => {
    const c = byId('bia-genomics-pass-calls');
    const cols = ['sample_code', 'genotype', 'calls'];
    expect(
      await failures(c, accepted({ totals: { calls: 3943 } }, cols)),
    ).toEqual([]);
    expect(
      await failures(c, accepted({ totals: { calls: 4454 } }, cols)),
    ).toHaveLength(1);
  });

  it('marketing: an average of cost per lead fails', async () => {
    const c = byId('bia-marketing-cost-per-lead');
    const cols = [
      'channel',
      'quarter',
      'spend_cents',
      'leads',
      'cost_per_lead',
    ];
    const totals = { spend_cents: 243451817, leads: 63409, cost_per_lead: 30 };
    const draft = biaSeedDraft();
    draft.filters = [
      { id: 'f', label: 'F', kind: 'select', column: 'channel' },
    ];
    const good = accepted({ totals }, cols);
    expect(await failures(c, good)).toEqual([]);
    draft.widgets[0].measures[0] = {
      ...draft.widgets[0].measures[0],
      column: 'cost_per_lead',
      aggregation: 'avg',
    };
    expect(await failures(c, { ...good, draft })).toHaveLength(1);
  });

  it('daily revenue: a truncated slice of the store fails', async () => {
    const c = byId('bia-edge-daily-revenue');
    const cols = ['order_status', 'revenue'];
    expect(
      await failures(c, accepted({ totals: { revenue: 1386739307.32 } }, cols)),
    ).toEqual([]);
    expect(
      await failures(c, accepted({ totals: { revenue: 90000000 } }, cols)),
    ).toHaveLength(1);
  });

  it('goals per match: a match counted per team (32) fails', async () => {
    const c = byId('bia-wc-goals-per-match-by-stage');
    const cols = ['stage', 'goals', 'matches'];
    expect(
      await failures(c, accepted({ totals: { goals: 47, matches: 16 } }, cols)),
    ).toEqual([]);
    expect(
      await failures(c, accepted({ totals: { goals: 47, matches: 32 } }, cols)),
    ).toHaveLength(1);
  });
});
