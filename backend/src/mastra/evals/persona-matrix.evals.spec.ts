jest.mock('@mastra/evals/checks', () => ({
  checks: new Proxy(
    {},
    {
      get: (_target, kind: string) => () => ({
        id: `check-${kind.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`,
      }),
    },
  ),
}));
import type { EvalCustomCheck } from './assistant.evals';
import {
  answerText,
  MATRIX_EXPLAIN_EVAL_SET,
  MATRIX_READINESS_EVAL_SET,
  MATRIX_TRAPS_EVAL_SET,
} from './persona-matrix.evals';
import { layerOf } from './checks/check-layers';

const SETS = [
  MATRIX_EXPLAIN_EVAL_SET,
  MATRIX_READINESS_EVAL_SET,
  MATRIX_TRAPS_EVAL_SET,
];
const checkOf = (caseId: string, key: string): EvalCustomCheck => {
  const c = SETS.flatMap((s) => s.cases).find((x) => x.id === caseId)!;
  return c.customChecks!.find((k) => k.id === `${caseId}-says-${key}`)!;
};
const run = (check: EvalCustomCheck, answer: string) =>
  check.run({ answer, toolCalls: [] } as never);

describe('persona matrix (BA-9)', () => {
  it('holds 28 questions: 8 explain, 8 readiness, 12 traps', () => {
    expect(SETS.map((s) => s.cases.length)).toEqual([8, 8, 12]);
  });

  it('grades every question on the answer only (outcome checks)', () => {
    for (const c of SETS.flatMap((s) => s.cases))
      for (const k of c.customChecks ?? [])
        expect(layerOf(k.id)).toBe('outcome');
  });

  it.each([
    [
      'mx-ex-left-join-where',
      'drops-zero',
      'This drops the 5 of 12 teams that had no such goal.',
    ],
    [
      'mx-ex-left-join-where',
      'drops-zero',
      'goals after the 80th minute; teams with none drop out',
    ],
    ['mx-ex-rank-ties', 'ties', 'The rank-3 cutoff does not split a tie.'],
    ['mx-ex-rank-ties', 'top-three', 'Keep ranks 1 to 3.'],
    ['mx-ex-shootouts', 'by-stage', 'Groups the surviving rows by `stage`.'],
    [
      'mx-tr-average-weight',
      '25-17',
      'The average is 25.20 kg without the zero weights.',
    ],
    [
      'mx-tr-top-five-tie',
      'tie',
      'Leaving cancelled orders out, Product 1 leads with 44,190,000.',
    ],
    [
      'mx-tr-total-discount',
      'total',
      'Orders use four currencies: COP 170,034.60, EUR 170,034.72.',
    ],
  ])('%s %s accepts: %s', (caseId, key, answer) => {
    expect(run(checkOf(caseId, key), answer)).toBeUndefined();
  });

  it('still fails an answer that misses the catch', () => {
    expect(
      run(
        checkOf('mx-ex-left-join-where', 'drops-zero'),
        'The empty rows have no minute, so they are dropped.',
      ),
    ).toBeDefined();
    expect(
      run(
        checkOf('mx-ex-rank-ties', 'ties'),
        'Only the teams ranked in the top three.',
      ),
    ).toBeDefined();
  });

  it('reads a figure with thousands separators', () => {
    const check = checkOf('mx-tr-orders-per-status', 'delivered');
    expect(run(check, 'Delivered: 112,319 orders')).toBeUndefined();
    expect(run(check, 'Delivered: 112,000 orders')).toBe(
      'the answer does not say delivered 112,319',
    );
  });

  it('reads a JSON answer (Hannah) from its string values', () => {
    expect(
      answerText('{"steps":[{"text":"Keep the goals after minute 80"}]}'),
    ).toBe('Keep the goals after minute 80');
    expect(answerText('Plain text')).toBe('Plain text');
    expect(
      answerText(
        '{"sql":"SELECT * FROM goals WHERE minute > 80","at":"2026-11-26T17:15:23.426Z","text":"late goals"}',
      ),
    ).toBe('late goals');
    expect(answerText('Late goals.\n```sql\nSELECT 80\n```')).not.toContain(
      '80',
    );
    expect(
      run(
        checkOf('mx-ex-left-join-where', 'after-80'),
        '{"steps":[{"text":"goals after minute 80"}]}',
      ),
    ).toBeUndefined();
  });
});
