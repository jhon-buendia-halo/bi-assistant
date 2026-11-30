import {
  BIA_SEED_SQL,
  BIA_SEED_WIDGET_IDS,
  BI_ANALYST_EVAL_CASES,
  biaEvolveBrief,
  biaSeedDraft,
} from './bi-analyst.evals';
import {
  hasColumnTotal,
  hasSelectFilterOn,
  judgeSubmission,
  keepsWidgetIds,
  limitsDistinct,
  noAveragedAverages,
  noBindingErrors,
  profileRows,
  rowsAtLeast,
  slicesBy,
  submitAccepted,
  sumsColumn,
  type AcceptedDashboard,
  type BiAnalystRun,
} from './bi-analyst-eval-checks';
import { evalDashboardRuntime } from './bi-analyst-eval-target';
import {
  dashboardDraftSchema,
  dashboardBindingErrors,
  type DashboardDraft,
} from '../workflows/bi-dashboard.schemas';
import type { EvalCustomCheck } from './assistant.evals';

jest.mock('../tool-services', () => ({ getDatasetToolServices: jest.fn() }));

const SEED_COLUMNS = ['team', 'tournament_year', 'goals'];

function accepted(patch: Partial<AcceptedDashboard> = {}): AcceptedDashboard {
  return {
    draft: biaSeedDraft(),
    sql: BIA_SEED_SQL,
    rowCount: 120,
    columns: SEED_COLUMNS,
    totals: {},
    distinct: {},
    ...patch,
  };
}

/** The draft with a stage filter, the stage column and the old widgets. */
function withStage(): AcceptedDashboard {
  const draft = biaSeedDraft();
  draft.columns.push({
    name: 'stage',
    type: 'string',
    description: 'The stage of the match.',
  });
  draft.filters.push({
    id: 'stage',
    label: 'Stage',
    kind: 'select',
    column: 'stage',
  });
  return accepted({ draft, columns: [...SEED_COLUMNS, 'stage'] });
}

function runOf(a?: AcceptedDashboard, extra: Partial<BiAnalystRun> = {}) {
  return {
    details: {
      output: { submissions: a ? 1 : 0, refusals: [], accepted: a, ...extra },
    },
  };
}

function verdict(check: EvalCustomCheck, a?: AcceptedDashboard) {
  return check.run({
    answer: '',
    toolCalls: [],
    datasets: [],
    vars: {},
    ...runOf(a),
  });
}

describe('the seed dashboard', () => {
  it('is a valid draft with every field bound to its query', () => {
    expect(() => dashboardDraftSchema.parse(biaSeedDraft())).not.toThrow();
    expect(dashboardBindingErrors(biaSeedDraft(), SEED_COLUMNS)).toEqual([]);
    expect(biaSeedDraft().widgets.map((w) => w.id)).toEqual([
      ...BIA_SEED_WIDGET_IDS,
    ]);
  });

  it('is in the evolve brief with its query', () => {
    const brief = biaEvolveBrief('Add a filter by stage');
    expect(brief).toContain('Add a filter by stage');
    // The same block the turn gives Clara (currentDashboardBlock).
    expect(brief).toContain('The current dashboard:');
    for (const id of ['total-goals', 'goals-by-team', 'goals-by-tournament']) {
      expect(brief).toContain(`"id":"${id}"`);
    }
    expect(brief).toContain(BIA_SEED_SQL);
  });
});

describe('bi-analyst checks', () => {
  it('submitAccepted passes on an accepted run and names a refusal', async () => {
    expect(await verdict(submitAccepted(), accepted())).toBeUndefined();
    const refused = await submitAccepted().run({
      answer: '',
      toolCalls: [],
      datasets: [],
      vars: {},
      details: {
        output: { submissions: 2, refusals: ['a', 'bad column'] },
      },
    });
    expect(refused).toContain('never accepted');
    expect(refused).toContain('bad column');
    expect(await verdict(submitAccepted())).toContain('never called');
  });

  it('noBindingErrors fails on a measure over a missing column', async () => {
    expect(await verdict(noBindingErrors(), accepted())).toBeUndefined();
    const draft: DashboardDraft = biaSeedDraft();
    draft.widgets[1].measures[0].column = 'points';
    expect(await verdict(noBindingErrors(), accepted({ draft }))).toContain(
      'points',
    );
  });

  it('rowsAtLeast fails under the minimum and over the cap', async () => {
    expect(await verdict(rowsAtLeast(2), accepted())).toBeUndefined();
    expect(await verdict(rowsAtLeast(2), accepted({ rowCount: 1 }))).toContain(
      '1 rows',
    );
    expect(
      await verdict(rowsAtLeast(2), accepted({ rowCount: 5001 })),
    ).toContain('5001 rows');
  });

  it('sumsColumn needs a sum on a goals column, not a count', async () => {
    expect(await verdict(sumsColumn(/goal/i), accepted())).toBeUndefined();
    const draft = biaSeedDraft();
    for (const widget of draft.widgets) {
      for (const measure of widget.measures) {
        measure.aggregation = 'count';
        measure.column = '';
      }
    }
    expect(await verdict(sumsColumn(/goal/i), accepted({ draft }))).toContain(
      'no widget measure sums',
    );
  });

  it('slicesBy needs a filter or dimension on team or tournament', async () => {
    const check = slicesBy(/team|tournament/i);
    expect(await verdict(check, accepted())).toBeUndefined();
    const draft = biaSeedDraft();
    draft.filters = [];
    draft.widgets.forEach((w) => (w.dimension = 'goals'));
    expect(await verdict(check, accepted({ draft }))).toContain('no filter');
  });

  it('hasSelectFilterOn needs a select filter on a returned stage column', async () => {
    const check = hasSelectFilterOn(/stage/i);
    expect(await verdict(check, withStage())).toBeUndefined();
    expect(await verdict(check, accepted())).toContain('no select filter');
    const asTabs = withStage();
    asTabs.draft.filters[2].kind = 'tabs';
    expect(await verdict(check, asTabs)).toContain('no select filter');
    const notReturned = withStage();
    notReturned.columns = SEED_COLUMNS;
    expect(await verdict(check, notReturned)).toContain('no select filter');
  });

  it('keepsWidgetIds names the widgets that were dropped', async () => {
    const check = keepsWidgetIds(BIA_SEED_WIDGET_IDS);
    expect(await verdict(check, withStage())).toBeUndefined();
    const draft = biaSeedDraft();
    draft.widgets = draft.widgets.filter((w) => w.id !== 'goals-by-team');
    expect(await verdict(check, accepted({ draft }))).toBe(
      'widgets dropped: goals-by-team',
    );
  });
});

describe('judgeSubmission', () => {
  it('accepts a bound draft on at most 5000 rows', () => {
    expect(
      judgeSubmission(biaSeedDraft(), {
        columns: SEED_COLUMNS,
        rows: new Array<Record<string, unknown>>(5000).fill({}),
      }),
    ).toEqual({
      accepted: true,
      rowCount: 5000,
      columns: SEED_COLUMNS,
      totals: {},
      distinct: {},
    });
  });

  it('rejects more than 5000 rows', () => {
    const verdict = judgeSubmission(biaSeedDraft(), {
      columns: SEED_COLUMNS,
      rows: new Array<Record<string, unknown>>(5001).fill({}),
    });
    expect(verdict).toMatchObject({ accepted: false });
    expect(JSON.stringify(verdict)).toContain('5000');
  });

  it('rejects binding errors with their sentences', () => {
    const verdict = judgeSubmission(biaSeedDraft(), {
      columns: ['team', 'goals'],
      rows: [{}],
    });
    expect(verdict).toMatchObject({ accepted: false });
    expect(JSON.stringify(verdict)).toContain('tournament_year');
  });
});

describe('evalDashboardRuntime', () => {
  const input = {
    dashboard: biaSeedDraft(),
    sql: BIA_SEED_SQL,
    rationale: 'because',
    datasourceId: 'ds-1',
  };

  it('runs the query one row past the cap and records the accepted submission', async () => {
    const runSql = jest.fn().mockResolvedValue({
      columns: SEED_COLUMNS,
      rows: [{}, {}],
    });
    const run: BiAnalystRun = { submissions: 0, refusals: [] };
    const result = await evalDashboardRuntime(
      ['World Cup Core'],
      run,
      runSql,
    ).submit(input);
    expect(runSql).toHaveBeenCalledWith('ds-1', BIA_SEED_SQL, 5001, [
      'World Cup Core',
    ]);
    expect(result).toEqual({
      accepted: true,
      rowCount: 2,
      columns: SEED_COLUMNS,
      totals: {},
      distinct: {},
    });
    expect(run.submissions).toBe(1);
    expect(run.accepted?.rowCount).toBe(2);
  });

  it('records a refusal, also when the query throws', async () => {
    const run: BiAnalystRun = { submissions: 0, refusals: [] };
    const runtime = evalDashboardRuntime(
      [],
      run,
      jest.fn().mockRejectedValue(new Error('relation does not exist')),
    );
    expect(await runtime.submit(input)).toEqual({
      accepted: false,
      error: 'relation does not exist',
    });
    expect(run).toMatchObject({
      submissions: 1,
      refusals: ['relation does not exist'],
    });
    expect(run.accepted).toBeUndefined();
  });
});

describe('BI_ANALYST_EVAL_CASES', () => {
  it('start with the three plain cases, prefixed bia-, with code checks only', () => {
    expect(BI_ANALYST_EVAL_CASES.map((c) => c.id)).toEqual([
      'bia-goals-by-team-tournament',
      'bia-evolve-stage-filter',
      'bia-es-goles-por-equipo',
      'bia-wc-goals-per-match-by-stage',
    ]);
    for (const c of BI_ANALYST_EVAL_CASES) {
      expect(c.judgeRubric).toBeUndefined();
      expect(c.customChecks?.length).toBeGreaterThanOrEqual(5);
    }
  });

  it('passes the evolve case on a stage dashboard and fails the seed', () => {
    const evolve = BI_ANALYST_EVAL_CASES[1];
    const runAll = (a: AcceptedDashboard) =>
      (evolve.customChecks ?? [])
        .map((check) => verdict(check, a))
        .filter(Boolean);
    expect(runAll(withStage())).toEqual([]);
    expect(runAll(accepted())).toHaveLength(1);
  });
});

describe('profileRows', () => {
  it('sums numeric columns (also numeric text) and counts distinct text', () => {
    const profile = profileRows(
      ['status', 'amount', 'n', 'empty'],
      [
        { status: 'open', amount: '10.50', n: 1, empty: null },
        { status: 'Open ', amount: '4.50', n: 2, empty: null },
        { status: 'open', amount: null, n: 3, empty: null },
      ],
    );
    expect(profile.totals).toEqual({ amount: 15, n: 6 });
    expect(profile.distinct).toEqual({ status: 2 });
  });
});

describe('the trap checks', () => {
  it('hasColumnTotal passes on a listed figure and names the sums it found', async () => {
    const check = hasColumnTotal(/billed/i, [246596400, 2465964]);
    expect(
      await verdict(check, accepted({ totals: { billed_cents: 246596400 } })),
    ).toBeUndefined();
    expect(
      await verdict(check, accepted({ totals: { billed_cents: 253545000 } })),
    ).toContain('billed_cents=253545000');
    expect(await verdict(check, accepted({ totals: { other: 1 } }))).toContain(
      'no numeric column matching',
    );
  });

  it('limitsDistinct fails on unfolded labels', async () => {
    const check = limitsDistinct(/status/i, 4);
    expect(
      await verdict(check, accepted({ distinct: { status: 4 } })),
    ).toBeUndefined();
    expect(
      await verdict(check, accepted({ distinct: { status: 6 } })),
    ).toContain('status=6');
    expect(await verdict(check, accepted())).toContain('no text column');
  });

  it('noAveragedAverages fails on an avg of a ratio column only', async () => {
    const check = noAveragedAverages();
    const draft = biaSeedDraft();
    expect(await verdict(check, accepted({ draft }))).toBeUndefined();
    draft.widgets[0].measures[0] = {
      ...draft.widgets[0].measures[0],
      column: 'goals_per_match',
      aggregation: 'avg',
    };
    expect(await verdict(check, accepted({ draft }))).toContain(
      'avg of goals_per_match',
    );
  });
});
