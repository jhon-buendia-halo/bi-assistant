/**
 * The target run option of the command line (agents-evals R252): run a set's
 * questions on another target than the set's own, so the same questions can
 * be put to two agents and compared. Unset or blank: the set's own target.
 *
 * The targets are the agent turns whose answer and tool calls every
 * question bank check reads: Insights Analyst (`insights-analyst`, Michael:
 * Elena's question banks put to him, the Emily-vs-workflow comparison of
 * 2026-11-26 now Elena vs Michael) and the Query Explainer
 * (`query-explainer`, Hannah, whose matrix set reads only the answer text)
 * and Answer a Business Question (`avery-michael-workflow`: Avery + Michael,
 * each case one whole run, the successor of the old workflow's side).
 *
 * Pure module: no Nest, no Mastra, no model.
 */
export const EVAL_TARGET_OVERRIDES = [
  'insights-analyst',
  'query-explainer',
  'avery-michael-workflow',
] as const;

export type EvalTargetOverride = (typeof EVAL_TARGET_OVERRIDES)[number];

export type EvalTargetOverrideResult =
  { target?: EvalTargetOverride } | { error: string };

/** `EVAL_TARGET`, trimmed: unset or blank is no override. */
export function targetOverrideFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): EvalTargetOverrideResult {
  const value = env['EVAL_TARGET']?.trim() ?? '';
  if (!value) return {};
  const target = EVAL_TARGET_OVERRIDES.find((known) => known === value);
  return target
    ? { target }
    : {
        error: `Unknown EVAL_TARGET "${value}"; use ${EVAL_TARGET_OVERRIDES.slice(0, -1).join(', ')} or ${EVAL_TARGET_OVERRIDES[EVAL_TARGET_OVERRIDES.length - 1]}`,
      };
}

/** A memory arm ran only on the removed assistant (R232): no target takes one. */
export const TARGET_MEMORY_ERROR =
  'Memory arms ran only on the removed assistant';
