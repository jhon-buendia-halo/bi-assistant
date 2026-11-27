import { fail, PASS, patternProblem, patternRegExp } from './check';
import type { DeterministicCheck, PatternArgs } from './check';
import { callsOf, executedSql, quote } from './turn';
import type { CheckToolCall } from './turn';

export interface SqlMatchesArgs extends PatternArgs {
  /**
   * Also pass when the rows a successful query returned match: the value is
   * in the data the query selected, whatever filter reached it (a stage
   * label found with `ILIKE '%third%'`). Default false.
   */
  orRows?: boolean;
}

/** What a successful call returned, as text to match. */
function rowsText(call: CheckToolCall): string {
  if (call.result === undefined) return call.resultText ?? '';
  const result = call.result as Record<string, unknown> | null;
  return JSON.stringify(result?.rows ?? result);
}

/**
 * `sqlMatches` (agents-evals R122, no default criterion): a pattern the SQL
 * that ran must contain, such as the column a fact is encoded in or a
 * default filter's predicate; with `orRows`, the rows it returned may
 * contain it instead. The file names the criterion it serves.
 */
export const sqlMatches: DeterministicCheck<SqlMatchesArgs> = {
  type: 'sqlMatches',
  id: 'check-sql-matches',
  name: 'SQL Matches Check',
  args: { required: ['pattern'], optional: ['flags', 'orRows'] },
  validateArgs: (args) =>
    patternProblem(args) ??
    (args.orRows === undefined || typeof args.orRows === 'boolean'
      ? undefined
      : 'args."orRows" must be true or false'),
  describe: (args) =>
    args.orRows
      ? `Checks that a successful SQL query, or the rows it returned, matches pattern ${patternRegExp(args).toString()}`
      : `Checks that a successful SQL query matches pattern ${patternRegExp(args).toString()}`,
  evaluate: (turn, args) => {
    const ran = callsOf(turn, 'run_readonly_sql').filter(
      (call) => executedSql(call) !== undefined,
    );
    if (ran.length === 0) {
      return fail('no successful run_readonly_sql to inspect');
    }
    const pattern = patternRegExp(args);
    if (ran.some((call) => pattern.test(executedSql(call)!))) return PASS;
    if (args.orRows && ran.some((call) => pattern.test(rowsText(call)))) {
      return PASS;
    }
    return fail(
      `no successful SQL${args.orRows ? ' or its rows' : ''} matches ${pattern.toString()}; the last: "${quote(executedSql(ran[ran.length - 1])!)}"`,
    );
  },
};
