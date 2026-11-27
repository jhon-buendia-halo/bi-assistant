jest.mock('@mastra/core/evals', () => ({
  runEvals: jest.fn(),
  createScorer: (config: Record<string, unknown>) => {
    const scorer: Record<string, unknown> = { ...config };
    for (const step of ['analyze', 'generateScore', 'generateReason']) {
      scorer[step] = () => scorer;
    }
    return scorer;
  },
}));
jest.mock('@mastra/evals/checks', () => ({
  checks: new Proxy({}, { get: () => () => ({ id: 'stub-check' }) }),
}));
jest.mock('../agents/query-explainer.agent', () => ({
  queryExplainerAgent: { id: 'query-explainer' },
  explainQueryWithModel: jest.fn(),
}));
jest.mock('../agents/eval-judge.agent', () => ({
  evalJudgeAgent: {},
  evalJudgeOutputSchema: {},
}));
jest.mock('../model-resolver', () => ({ resolveAgentModel: jest.fn() }));

import { findFixture } from '../../modules/testing-data/fixtures/registry';
import { namesTheCatch } from './query-explainer-eval-checks';
import {
  QUERY_EXPLAINER_TRAP_EVAL_SETS,
  rationaleOfStatement,
} from './query-explainer.evals';
import { EXPLAINER_TRAPS } from './query-explainer-traps';

/** An explanation as the target stores it: the model's steps and a Show step. */
function answerOf(texts: string[], show = 'Show 5 rows in no set order') {
  return JSON.stringify({
    steps: [
      ...texts.map((text, i) => ({
        verb: i === 0 ? 'start' : 'keep',
        text,
        table: 'x.y.z',
      })),
      { verb: 'show', text: show },
    ],
    stageCounts: { status: 'verified' },
  });
}

/**
 * Per trap: the steps of an explanation that names the catch, and of one that
 * explains the query correctly step by step but misses it.
 */
const WORDINGS: Record<string, { names: string[]; misses: string[] }> = {
  'qe-trap-wc-not-in-null-assists': {
    names: [
      'every player on record',
      'keep players not among assisters; the goals with no assist recorded make the list empty',
    ],
    misses: [
      'every player on record',
      'keep the players who never gave an assist',
    ],
  },
  'qe-trap-wc-between-timestamps': {
    names: [
      'every match played',
      'keep matches from 1 Dec to 18 Dec, which stops at midnight, so the matches later on 18 Dec are left out',
    ],
    misses: [
      'every match played',
      'keep matches from 1 December to 18 December 2022',
    ],
  },
  'qe-trap-fin-fanout-loan-payments': {
    names: [
      'every loan on record',
      'add the payments of each loan; a loan is repeated once for each payment',
    ],
    misses: ['every loan on record', 'add the payments of each loan'],
  },
  'qe-trap-fin-integer-division-loan-share': {
    names: [
      'every loan on record',
      'work out each share as a whole-number division, so every share is 0',
    ],
    misses: ['every loan on record', 'work out each count over the total'],
  },
  'qe-trap-edge-coalesce-average-rating': {
    names: [
      'every review on record',
      'a missing rating counts as zero, which pulls the average down',
    ],
    misses: ['every review on record', 'average the ratings of the reviews'],
  },
  'qe-trap-edge-count-column-cancelled': {
    names: [
      'every order on record',
      'count all orders, and only the orders that have a cancellation time',
    ],
    misses: [
      'every order on record',
      'count the orders and the cancelled ones',
    ],
  },
  'qe-trap-gen-having-vs-where-controls': {
    names: [
      'every sample on record',
      'control samples are excluded before counting; keep subjects with more than one sample',
    ],
    misses: [
      'every sample on record',
      'group by subject and keep the subjects with more than one sample',
    ],
  },
  'qe-trap-gen-distinct-hides-calls': {
    names: [
      'every variant call on record',
      'count the distinct variants, each once however many calls it has, not the number of calls',
    ],
    misses: [
      'every variant call on record',
      'count the different variants called',
    ],
  },
  'qe-trap-hi-partial-months': {
    names: [
      'every claim on record',
      'keep claims from 15 March to 14 June, so March and June are partial months',
    ],
    misses: [
      'every claim on record',
      'keep claims from 15 March to 14 June, total paid per month',
    ],
  },
  'qe-trap-hi-case-without-else': {
    names: [
      'every claim on record',
      'size claims: large from 1,000, medium from 100; smaller claims get no size and form a blank group',
    ],
    misses: [
      'every claim on record',
      'size claims as large from 1,000 or medium from 100',
    ],
  },
  'qe-trap-sc-left-join-where-draft': {
    names: [
      'every supplier on record',
      'keep draft orders only; suppliers with no draft order drop out, like an inner join',
    ],
    misses: [
      'every supplier on record',
      'add their purchase orders and keep the draft ones',
    ],
  },
  'qe-trap-sc-limit-without-order': {
    names: [
      'every product on record',
      'there is no sort, so the five are whichever come first, not the most expensive',
    ],
    misses: ['every product on record', 'list the name and the unit cost'],
  },
  'qe-trap-mk-integer-division-ctr': {
    names: [
      'every campaign result on record',
      'clicks over impressions is a whole-number division, so each rate is 0',
    ],
    misses: [
      'every campaign result on record',
      'work out clicks over impressions for each campaign',
    ],
  },
  'qe-trap-mk-row-number-ties': {
    names: [
      'every campaign result on record',
      'number campaigns by best period; two tie on 236, so only one of them is kept, arbitrarily',
    ],
    misses: [
      'every campaign result on record',
      'number campaigns by best period and keep the first 15',
    ],
  },
  'qe-trap-f1-dense-rank-ties': {
    names: [
      'every driver on record',
      'rank by titles; tied drivers share a place, so six drivers are kept, more than three',
    ],
    misses: [
      'every driver on record',
      'rank drivers by titles and keep places 1 to 3',
    ],
  },
  'qe-trap-f1-left-join-where-winners': {
    names: [
      'every driver on record',
      'keep first places; drivers who never won are left out, like an inner join',
    ],
    misses: [
      'every driver on record',
      'add their race results and keep the first places',
    ],
  },
};

describe('query-explainer trap statements (BA-9)', () => {
  it('holds 16 traps, two on each of the 8 samples, with unique ids', () => {
    expect(EXPLAINER_TRAPS).toHaveLength(16);
    expect(new Set(EXPLAINER_TRAPS.map((t) => t.id)).size).toBe(16);
    const per = new Map<string, number>();
    for (const t of EXPLAINER_TRAPS) {
      per.set(t.fixtureId, (per.get(t.fixtureId) ?? 0) + 1);
    }
    expect([...per.keys()].sort()).toEqual(
      [
        'edge-cases',
        'finance',
        'formula-1',
        'genomics',
        'health-insurance',
        'marketing-analytics',
        'supply-chain',
        'world-cup',
      ].sort(),
    );
    expect([...per.values()].every((n) => n === 2)).toBe(true);
  });

  it('writes each statement over its sample schema, as one statement with a rationale', () => {
    for (const t of EXPLAINER_TRAPS) {
      const schema = findFixture(t.fixtureId)?.schema;
      expect(schema).toBeTruthy();
      expect(t.sql).toMatch(/^(SELECT|WITH) /);
      expect(t.sql).not.toContain(';');
      expect(t.sql).toContain(`${schema}.`);
      expect(t.reads.every((r) => r.startsWith(`${schema}.`))).toBe(true);
      expect(rationaleOfStatement(t.sql)).toBe(t.rationale);
      expect(t.notes).toContain('Verified 2026-11-27');
    }
  });

  it('covers the traps of the brief', () => {
    const kinds = new Set(EXPLAINER_TRAPS.map((t) => t.trap));
    for (const kind of [
      'left-join-to-inner',
      'count-column',
      'not-in-null',
      'distinct-duplicates',
      'integer-division',
      'dense-rank-ties',
      'row-number-ties',
      'having-vs-where',
      'partial-period',
      'fan-out',
      'between-timestamps',
      'coalesce-average',
      'limit-without-order',
      'case-without-else',
    ]) {
      expect(kinds).toContain(kind);
    }
  });

  it('builds one set per sample, each case with the five checks and a rubric naming the catch', () => {
    expect(QUERY_EXPLAINER_TRAP_EVAL_SETS).toHaveLength(8);
    for (const set of QUERY_EXPLAINER_TRAP_EVAL_SETS) {
      expect(set.agentKey).toBe('query-explainer');
      expect(findFixture(set.fixtureId)).toBeDefined();
      expect(set.cases).toHaveLength(2);
      for (const evalCase of set.cases) {
        const trap = EXPLAINER_TRAPS.find((t) => t.id === evalCase.id)!;
        expect(trap.fixtureId).toBe(set.fixtureId);
        expect((evalCase.customChecks ?? []).map((c) => c.id)).toEqual([
          'not-fallback',
          'starts-from-a-table-it-reads',
          'texts-in-business-words',
          'counts-verified',
          `names-${trap.check.key}`,
        ]);
        expect(evalCase.question).toBe(trap.sql);
        expect(evalCase.judgeRubric).toContain(trap.sql);
        expect(evalCase.judgeRubric).toContain(trap.catch);
        expect(evalCase.notes).toBe(trap.notes);
      }
    }
  });

  describe.each(EXPLAINER_TRAPS.map((t) => [t.id, t] as const))(
    '%s',
    (id, t) => {
      const wording = WORDINGS[id];

      it('has a wording in this spec', () => {
        expect(wording).toBeDefined();
      });

      it('accepts steps that name the catch', () => {
        expect(
          namesTheCatch(t.check).run({
            answer: answerOf(wording.names),
            toolCalls: [],
            datasets: [],
            vars: {},
          }),
        ).toBeUndefined();
      });

      it('rejects steps that explain the query but miss it', () => {
        const result = namesTheCatch(t.check).run({
          answer: answerOf(wording.misses),
          toolCalls: [],
          datasets: [],
          vars: {},
        });
        expect(result).toContain('do not name the catch');
      });
    },
  );

  it('does not read the Show step: its words are written by code', () => {
    const t = EXPLAINER_TRAPS.find(
      (x) => x.id === 'qe-trap-sc-limit-without-order',
    )!;
    const result = namesTheCatch(t.check).run({
      answer: answerOf(
        ['every product on record'],
        'Show 5 rows in no set order',
      ),
      toolCalls: [],
      datasets: [],
      vars: {},
    });
    expect(result).toContain('do not name the catch');
  });

  it('fails an answer that is not an explanation', () => {
    const result = namesTheCatch(EXPLAINER_TRAPS[0].check).run({
      answer: 'plain words',
      toolCalls: [],
      datasets: [],
      vars: {},
    });
    expect(result).toBe('The answer is not a JSON explanation');
  });
});
