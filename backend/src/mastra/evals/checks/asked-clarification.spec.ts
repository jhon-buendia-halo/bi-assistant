import { askedClarification } from './asked-clarification';
import type { CheckTurn } from './turn';

const ctx = { dialect: 'postgres' as const };
const answered = (answer: string): CheckTurn => ({
  question: 'Who are our best customers?',
  answer,
  toolCalls: [],
});
const textQuestion = answered(
  'Which meaning of best do you want?\n- Most money spent\n- Most orders',
);

describe('askedClarification inText (R254)', () => {
  it('counts a question with an option list in the answer only when asked to', () => {
    expect(
      askedClarification.evaluate(textQuestion, { inText: true }, ctx).passed,
    ).toBe(true);
    expect(askedClarification.evaluate(textQuestion, {}, ctx).passed).toBe(
      false,
    );
  });

  it('still fails an answer that asks nothing, or a question with no options', () => {
    expect(
      askedClarification.evaluate(
        answered('Your best customers are A and B.'),
        { inText: true },
        ctx,
      ),
    ).toEqual({
      passed: false,
      reason:
        'no clarifying question was asked: no ask_clarification call, no question with options in the answer and no question from the workflow',
    });
    expect(
      askedClarification.evaluate(
        answered('What do you mean by best?'),
        { inText: true },
        ctx,
      ).passed,
    ).toBe(false);
  });

  it('rejects a non-boolean inText', () => {
    expect(askedClarification.validateArgs!({ inText: 'yes' })).toBe(
      '"inText" must be true or false',
    );
  });
});
