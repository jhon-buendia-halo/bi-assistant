import { fail, PASS } from './check';
import type { DeterministicCheck } from './check';
import { callsOf } from './turn';
import type { CheckTurn } from './turn';

export interface AskedClarificationArgs {
  /** False: the turn must NOT end on a clarifying question. Default true. */
  asked?: boolean;
  /**
   * Also count an answer that asks in its text: a question mark, then an
   * option list on the next lines (`?` then `- …`). For records that did
   * not keep the workflow's Plan outcome. Default false.
   */
  inText?: boolean;
}

/** A question followed by a bulleted option list. */
const QUESTION_WITH_OPTIONS = /\?\s*\n\s*-\s/;

/** Who asked a clarifying question this turn, or undefined. */
function askedBy(
  turn: CheckTurn,
  args: AskedClarificationArgs,
): string | undefined {
  if (turn.outcome?.clarification) return "the workflow's Plan";
  const calls = callsOf(turn, 'ask_clarification');
  if (calls.some((call) => call.error === undefined)) {
    return 'ask_clarification';
  }
  return args.inText && QUESTION_WITH_OPTIONS.test(turn.answer)
    ? 'the answer text'
    : undefined;
}

/**
 * `askedClarification` (agents-evals R254, criterion D5): the turn ended on
 * a clarifying question, whoever asked it, or with `asked: false` it did
 * not. An agent asks with a successful `ask_clarification` call; the Answer
 * a Business Question workflow asks in its Plan step, with no tool call,
 * which its target records as the turn's outcome (`outcome.clarification`).
 * Both count, so the same question scores an agent and the workflow alike;
 * how many options it offered is `optionCount`'s part.
 */
export const askedClarification: DeterministicCheck<AskedClarificationArgs> = {
  type: 'askedClarification',
  id: 'check-asked-clarification',
  name: 'Asked Clarification Check',
  criterion: 'D5',
  args: { required: [], optional: ['asked', 'inText'] },
  validateArgs: (args) =>
    (['asked', 'inText'] as const)
      .filter(
        (key) => args[key] !== undefined && typeof args[key] !== 'boolean',
      )
      .map((key) => `"${key}" must be true or false`)[0],
  describe: (args) => {
    const how = args.inText
      ? "ask_clarification, the workflow's Plan or a question with options in the answer"
      : "ask_clarification or the workflow's Plan";
    return args.asked === false
      ? `Checks that the turn did not end on a clarifying question (${how})`
      : `Checks that the turn ended on a clarifying question (${how})`;
  },
  evaluate: (turn, args) => {
    const by = askedBy(turn, args);
    if (args.asked === false) {
      return by ? fail(`a clarifying question was asked (${by})`) : PASS;
    }
    if (by) return PASS;
    return fail(
      callsOf(turn, 'ask_clarification').length > 0
        ? 'ask_clarification was called but failed'
        : `no clarifying question was asked: no ask_clarification call${args.inText ? ', no question with options in the answer' : ''} and no question from the workflow`,
    );
  },
};
