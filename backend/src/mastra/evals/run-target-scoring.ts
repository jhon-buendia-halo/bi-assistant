import type { EvalRunRecord } from './eval-details';
import type { answerResult } from './query-explainer-eval-answer';
import { EVAL_OUTCOME_KEY, type TurnOutcome } from './checks/turn';

/**
 * The scored message of a whole-run target (Elena's conversation, Avery +
 * Michael; agents.md 8.1): a stored run read back as the question bank's
 * deterministic checks read an agent's own turn (`checks/turn.ts`), so the
 * same case is graded alike on every target.
 *
 * Pure module: no Nest, no Mastra, no model.
 */

/** One stored call of a run, as a target's view keeps it. */
export interface RunCall {
  tool: string;
  /** A query's statement, a skill's name, or a brief. */
  input?: string;
  rowCount?: number;
  error?: string;
  /** A team call's result: the teammate's reply (Avery's calls to Michael). */
  reply?: string;
}

/** The tool that runs SQL; its stored input is the statement. */
const QUERY_TOOL = 'run_readonly_sql';

/**
 * The run's calls as tool invocations (`calledTool`, `noToolErrors`,
 * `dialect`, `numbersGrounded`, …): a query's stored input is its `sql`
 * argument, and its result is the stored answer's record of the same
 * statement (its rows), else its row count; a team call's result is the
 * teammate's reply.
 */
export function runInvocations(
  calls: readonly RunCall[],
  records: readonly EvalRunRecord[],
  idPrefix: string,
) {
  const unused = [...records];
  return calls.map((call, index) => {
    const at = unused.findIndex(
      (record) => record.tool === call.tool && record.input === call.input,
    );
    const record = at >= 0 ? unused.splice(at, 1)[0] : undefined;
    const args =
      call.input === undefined
        ? {}
        : call.tool === QUERY_TOOL
          ? { sql: call.input }
          : { input: call.input };
    const result = call.error
      ? { error: call.error }
      : record?.rows
        ? { rows: record.rows, rowCount: record.rowCount ?? record.rows.length }
        : call.reply !== undefined
          ? { reply: call.reply }
          : call.rowCount !== undefined
            ? { rowCount: call.rowCount }
            : {};
    return {
      type: 'tool-invocation' as const,
      toolInvocation: {
        state: 'result' as const,
        toolCallId: `${idPrefix}-${index + 1}`,
        toolName: call.tool,
        args,
        result,
      },
    };
  });
}

/** What a run ended on besides its calls: the question it waits on. */
export function waitingOutcome(
  waitingFor: { question: string; options: readonly string[] } | undefined,
): TurnOutcome | undefined {
  return waitingFor
    ? {
        clarification: {
          question: waitingFor.question,
          options: [...waitingFor.options],
        },
      }
    : undefined;
}

/** A scored answer (`answerResult`) whose message carries the run's calls and wait. */
export function withRunTurn(
  scored: ReturnType<typeof answerResult>,
  invocations: ReturnType<typeof runInvocations>,
  outcome: TurnOutcome | undefined,
) {
  return {
    ...scored,
    scoringData: {
      ...scored.scoringData,
      output: scored.scoringData.output.map((message) => ({
        ...message,
        content: {
          ...message.content,
          parts: [...invocations, ...message.content.parts],
          ...(outcome ? { metadata: { [EVAL_OUTCOME_KEY]: outcome } } : {}),
        },
      })),
    },
  };
}
