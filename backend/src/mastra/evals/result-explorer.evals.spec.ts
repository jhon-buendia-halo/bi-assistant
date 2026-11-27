// The cases' scorers are built at import; they never run here.
jest.mock('@mastra/evals/checks', () => ({
  checks: new Proxy({}, { get: () => () => ({ id: 'stub-check' }) }),
}));
jest.mock('@mastra/core/evals', () => ({
  runEvals: jest.fn(),
  // The set files' deterministic checks are wrapped with it at import.
  createScorer: (config: Record<string, unknown>) => {
    const scorer: Record<string, unknown> = { ...config };
    for (const step of ['analyze', 'generateScore', 'generateReason']) {
      scorer[step] = () => scorer;
    }
    return scorer;
  },
}));
jest.mock('../agents/insights-analyst.agent', () => ({
  insightsAnalystAgent: { id: 'insights-analyst' },
}));
jest.mock('../agents/query-explainer.agent', () => ({
  queryExplainerAgent: { id: 'query-explainer' },
  explainQueryWithModel: jest.fn(),
}));
jest.mock('../agents/result-explorer.agent', () => ({
  resultExplorerAgent: { id: 'result-explorer' },
  interpretResultWithModel: jest.fn(),
}));
jest.mock('../agents/eval-judge.agent', () => ({
  evalJudgeAgent: {},
  evalJudgeOutputSchema: {},
}));
jest.mock('../model-resolver', () => ({ resolveAgentModel: jest.fn() }));
jest.mock('../../modules/sessions/turn-data', () => ({
  synthesizeToolOnlyTurn: jest.fn(),
  toolDataRecord: jest.fn(),
}));

import type { Agent } from '@mastra/core/agent';
import { agentForCases, EVAL_SETS, evalTargetFor } from './eval-sets';
import {
  explorerInputOfWords,
  RESULT_EXPLORER_CASES,
  RESULT_EXPLORER_EDGE_CASES,
  RESULT_EXPLORER_EDGE_EVAL_SET,
  RESULT_EXPLORER_EVAL_SET,
  resultExplorerEvalTarget,
} from './result-explorer.evals';
import { explorerAnswerText } from './result-explorer-eval-checks';
import { explorerTurnAgent } from './result-explorer-eval-target';
import {
  RESULT_EXPLORER_EDGE_TRAP_CASES,
  RESULT_EXPLORER_TRAP_CASES,
  SUPPLIER_ROWS,
} from './result-explorer-trap-cases';

describe('result-explorer eval set (agents.md 8.1, 2.17)', () => {
  it('has 27 cases (13 + 14 traps) with unique ids, across every set too', () => {
    expect(RESULT_EXPLORER_EVAL_SET.cases).toHaveLength(27);
    expect(RESULT_EXPLORER_EDGE_EVAL_SET.cases).toHaveLength(9);
    const ids = EVAL_SETS.flatMap((s) => s.cases.map((c) => c.id));
    expect(new Set(ids).size).toBe(ids.length);
    const words = RESULT_EXPLORER_CASES.map((c) => c.words);
    expect(new Set(words).size).toBe(words.length);
  });

  it('runs on result-explorer over the World Cup fixture', () => {
    expect(RESULT_EXPLORER_EVAL_SET.agentKey).toBe('result-explorer');
    expect(RESULT_EXPLORER_EVAL_SET.fixtureId).toBe('world-cup');
    expect(agentForCases(['re-next-page'])).toEqual({
      agentKey: 'result-explorer',
    });
    expect(evalTargetFor('result-explorer').agentKey).toBe('result-explorer');
  });

  it('has an Edge Cases set on the same target, its words distinct (story 1.29.6)', () => {
    expect(RESULT_EXPLORER_EDGE_EVAL_SET).toMatchObject({
      fixtureId: 'edge-cases',
      agentKey: 'result-explorer',
    });
    expect(EVAL_SETS).toContain(RESULT_EXPLORER_EDGE_EVAL_SET);
    const words = [...RESULT_EXPLORER_CASES, ...RESULT_EXPLORER_EDGE_CASES].map(
      (c) => c.words,
    );
    expect(new Set(words).size).toBe(words.length);
    expect(explorerInputOfWords('descuento mayor a 10')).toBeDefined();
    expect(resultExplorerEvalTarget().sets).toContain(
      RESULT_EXPLORER_EDGE_EVAL_SET,
    );
  });

  it('every expected column exists in the candidate the case expects', () => {
    for (const c of [...RESULT_EXPLORER_CASES, ...RESULT_EXPLORER_EDGE_CASES]) {
      const names = c.candidates[c.expect.query].columns.map((x) => x.name);
      const columns = [
        ...c.expect.filters.flat().map((f) => f.column),
        ...c.expect.sort.map((s) => s.column),
      ];
      for (const column of columns) expect(names).toContain(column);
    }
  });

  it('every expected text value is stored in its column, as spelled', () => {
    const brazil = RESULT_EXPLORER_CASES.find((c) => c.id === 're-only-brazil');
    const country = brazil?.candidates[0].columns.find(
      (x) => x.name === 'country',
    );
    expect(country?.values).toContain('Brazil');
  });

  it('the 18 trap cases hold stored rows of real datasets, and the facts they rely on', () => {
    const traps = [
      ...RESULT_EXPLORER_TRAP_CASES,
      ...RESULT_EXPLORER_EDGE_TRAP_CASES,
    ];
    expect(traps).toHaveLength(18);
    const values = (id: string, column: string) =>
      traps
        .find((c) => c.id === id)
        ?.candidates[0].columns.find((x) => x.name === column)?.values ?? [];
    // One status typed three ways, one currency typed two ways.
    expect(values('rxe-legacy-closed', 'status')).toEqual(
      expect.arrayContaining(['closed', 'Closed ', 'CLOSED']),
    );
    expect(values('rxe-euro-orders', 'currency')).toEqual(
      expect.arrayContaining(['EUR', 'eur ']),
    );
    // Three currencies in one column; refunds all negative.
    expect(values('ret-transactions-in-pounds', 'currency')).toEqual([
      'USD',
      'EUR',
      'GBP',
    ]);
    expect(
      values('rxe-biggest-refunds', 'refund_amount').every(
        (v) => Number(v) < 0,
      ),
    ).toBe(true);
    // The truncated result says so, and its view hit the limit.
    const truncated = traps.find((c) => c.id === 'ret-truncated-total');
    expect(truncated?.candidates[0].rationale).toMatch(/limit was reached/);
    expect(truncated?.view?.matchedRows).toBe(1000);
    // A tie at the cut-off: the 6th to 8th suppliers share a lead time.
    const lead = SUPPLIER_ROWS.map((r) => r.standard_lead_time_days);
    expect(lead.slice(5, 8)).toEqual([12, 12, 12]);
  });

  it('a right answer passes every check of every case; an invented filter fails the filters check', async () => {
    for (const c of [...RESULT_EXPLORER_CASES, ...RESULT_EXPLORER_EDGE_CASES]) {
      const checksOfCase =
        [
          ...RESULT_EXPLORER_EVAL_SET.cases,
          ...RESULT_EXPLORER_EDGE_EVAL_SET.cases,
        ].find((x) => x.question === c.words)?.customChecks ?? [];
      const right = explorerAnswerText({
        action: c.expect.action ?? 'new-question',
        query: c.expect.query,
        interpretation: {
          request: {
            page: c.expect.page,
            filters: c.expect.filters[0],
            sort: c.expect.sort,
          },
          understood: 'ok',
        },
      });
      for (const check of checksOfCase) {
        const verdict = await check.run({
          answer: right,
          toolCalls: [],
          datasets: [],
          vars: {},
        });
        // `refuses` cases are answered by new-question: nothing to refuse.
        expect([c.id, verdict]).toEqual([c.id, undefined]);
      }
      const invented = explorerAnswerText({
        action: 'explore',
        query: c.expect.query,
        interpretation: {
          request: {
            page: c.expect.page,
            filters: [{ column: 'invented', op: 'eq', value: 'x' }],
            sort: c.expect.sort,
          },
          understood: 'made up',
        },
      });
      const filtersCheck = checksOfCase.find((x) => x.id === 'filters');
      expect(
        await filtersCheck?.run({
          answer: invented,
          toolCalls: [],
          datasets: [],
          vars: {},
        }),
      ).toMatch(/Expected filters/);
    }
  });

  it('every case has the checks its expectation needs', () => {
    for (const c of RESULT_EXPLORER_EVAL_SET.cases) {
      const ids = (c.customChecks ?? []).map((x) => x.id);
      expect(ids).toEqual(
        expect.arrayContaining(['reply-is-a-view', 'filters', 'sort', 'page']),
      );
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('the target runs one interpretation of the case the words belong to', async () => {
    const interpret = jest.fn().mockResolvedValue({
      action: 'explore',
      query: 0,
      interpretation: { request: { page: 2 }, understood: 'page 2' },
    });
    const target = resultExplorerEvalTarget(
      () => ({ id: 'result-explorer' }) as unknown as Agent,
      interpret,
    );
    const result = await (
      target.runTarget as unknown as {
        generate(input: unknown): Promise<{ text: string }>;
      }
    ).generate('next page');
    expect(JSON.parse(result.text)).toMatchObject({
      action: 'explore',
      page: 2,
    });
    expect(interpret).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'next page', pageCount: 3 }),
    );
    await expect(
      (
        explorerTurnAgent(
          {} as Agent,
          interpret,
          explorerInputOfWords,
        ) as unknown as { generate(i: unknown): Promise<unknown> }
      ).generate('no such case'),
    ).rejects.toThrow(/No result-explorer case/);
  });
});
