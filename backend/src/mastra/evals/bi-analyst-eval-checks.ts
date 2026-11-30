import {
  DASHBOARD_ROWS_CAP,
  dashboardBindingErrors,
  type DashboardDraft,
} from '../workflows/bi-dashboard.schemas';
import type { EvalCustomCheck } from './assistant.evals';
import type { EvalRunDetails } from './eval-details';

/**
 * Custom checks of the `bi-analyst` set (agents.md 8.1, 2.22): what Clara's
 * accepted submission must hold. Framework-free: the target
 * (`bi-analyst-eval-target.ts`) records the run as a `BiAnalystRun` on the
 * run details (`output`), and the checks read only that.
 */

/** The submission the host accepted: Clara's draft, query and its result. */
export interface AcceptedDashboard {
  draft: DashboardDraft;
  sql: string;
  rowCount: number;
  /** The columns the query returned. */
  columns: string[];
  /** The sum of every numeric column of the result, by column name. */
  totals: Record<string, number>;
  /** How many distinct values each text column of the result holds. */
  distinct: Record<string, number>;
}

/** What one run of Clara did: every refusal, and the accepted submission. */
export interface BiAnalystRun {
  /** How many times she called submit_dashboard. */
  submissions: number;
  /** The reasons the host refused a submission, in order. */
  refusals: string[];
  accepted?: AcceptedDashboard;
}

/** The host's answer to one submission (what the eval runtime returns). */
export type SubmissionVerdict =
  | {
      accepted: true;
      rowCount: number;
      columns: string[];
      totals: Record<string, number>;
      distinct: Record<string, number>;
    }
  | { accepted: false; error: string };

/** A cell as a number: a number, or text that is only a number. */
function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number')
    return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/**
 * What the result holds, so a check can tell a right figure from a wrong
 * one without keeping the rows: the sum of each numeric column and the
 * distinct values of each text column.
 */
export function profileRows(
  columns: string[],
  rows: Record<string, unknown>[],
): Pick<AcceptedDashboard, 'totals' | 'distinct'> {
  const totals: Record<string, number> = {};
  const distinct: Record<string, number> = {};
  for (const column of columns) {
    const values = rows
      .map((row) => row[column])
      .filter((value) => value !== null && value !== undefined);
    if (!values.length) continue;
    const numbers = values.map(numberOf);
    if (numbers.every((n) => n !== undefined)) {
      totals[column] = numbers.reduce((a, b) => a + b, 0);
    } else if (values.every((value) => typeof value === 'string')) {
      distinct[column] = new Set(values).size;
    }
  }
  return { totals, distinct };
}

/**
 * The host's check of one submission, as the app does it (agents.md 3.17):
 * more than `DASHBOARD_ROWS_CAP` rows are refused, and so is any field that
 * is not bound to a column of the query.
 */
export function judgeSubmission(
  draft: DashboardDraft,
  result: { columns: string[]; rows: Record<string, unknown>[] },
): SubmissionVerdict {
  if (result.rows.length > DASHBOARD_ROWS_CAP) {
    return {
      accepted: false,
      error: `The query returns more than ${DASHBOARD_ROWS_CAP} rows: aggregate it to the grain the widgets need.`,
    };
  }
  const errors = dashboardBindingErrors(draft, result.columns);
  if (errors.length) return { accepted: false, error: errors.join(' ') };
  return {
    accepted: true,
    rowCount: result.rows.length,
    columns: result.columns,
    ...profileRows(result.columns, result.rows),
  };
}

/** The run a target recorded on the details, or an empty one. */
export function biRunOf(details: EvalRunDetails | undefined): BiAnalystRun {
  const output = details?.output as Partial<BiAnalystRun> | undefined;
  return {
    submissions: output?.submissions ?? 0,
    refusals: output?.refusals ?? [],
    accepted: output?.accepted,
  };
}

function acceptedOf(
  details: EvalRunDetails | undefined,
): AcceptedDashboard | string {
  const run = biRunOf(details);
  if (run.accepted) return run.accepted;
  return run.submissions
    ? `submit_dashboard was never accepted; last refusal: ${run.refusals.at(-1) ?? 'none'}`
    : 'submit_dashboard was never called';
}

/** A custom check over the accepted submission. */
function acceptedCheck(
  id: string,
  description: string,
  verdict: (accepted: AcceptedDashboard) => string | undefined,
): EvalCustomCheck {
  return {
    id,
    description,
    run: ({ details }) => {
      const accepted = acceptedOf(details);
      return typeof accepted === 'string' ? accepted : verdict(accepted);
    },
  };
}

/** Clara submitted, and the host accepted. */
export function submitAccepted(): EvalCustomCheck {
  return acceptedCheck(
    'submit-accepted',
    'submit_dashboard was accepted by the host',
    () => undefined,
  );
}

/** Every filter, dimension and measure is bound to a column of the result. */
export function noBindingErrors(): EvalCustomCheck {
  return acceptedCheck(
    'no-binding-errors',
    'the accepted draft has no binding errors against the query columns',
    ({ draft, columns }) => {
      const errors = dashboardBindingErrors(draft, columns);
      return errors.length ? errors.join(' ') : undefined;
    },
  );
}

/** The query returned at least `min` rows (and no more than the cap). */
export function rowsAtLeast(min: number): EvalCustomCheck {
  return acceptedCheck(
    'enough-rows',
    `the data query returned at least ${min} rows`,
    ({ rowCount }) =>
      rowCount >= min && rowCount <= DASHBOARD_ROWS_CAP
        ? undefined
        : `the query returned ${rowCount} rows, expected ${min} to ${DASHBOARD_ROWS_CAP}`,
  );
}

/** A widget sums a column whose name matches `column`. */
export function sumsColumn(column: RegExp): EvalCustomCheck {
  return acceptedCheck(
    'sums-column',
    `a widget measure sums a column matching ${column}`,
    ({ draft }) =>
      draft.widgets.some((widget) =>
        widget.measures.some(
          (measure) =>
            measure.aggregation === 'sum' && column.test(measure.column),
        ),
      )
        ? undefined
        : `no widget measure sums a column matching ${column}`,
  );
}

/** A filter or a widget dimension reads a column whose name matches. */
export function slicesBy(column: RegExp): EvalCustomCheck {
  return acceptedCheck(
    'slices-by',
    `a filter or a dimension reads a column matching ${column}`,
    ({ draft }) =>
      draft.filters.some((filter) => column.test(filter.column)) ||
      draft.widgets.some((widget) => column.test(widget.dimension))
        ? undefined
        : `no filter or dimension reads a column matching ${column}`,
  );
}

/** The dashboard holds a `select` filter on a column matching `column`. */
export function hasSelectFilterOn(column: RegExp): EvalCustomCheck {
  return acceptedCheck(
    'select-filter-added',
    `a select filter reads a column matching ${column}`,
    ({ draft, columns }) =>
      draft.filters.some(
        (filter) =>
          filter.kind === 'select' &&
          column.test(filter.column) &&
          columns.includes(filter.column),
      )
        ? undefined
        : `no select filter on a returned column matching ${column}`,
  );
}

/** Every widget id of the earlier dashboard is still there. */
export function keepsWidgetIds(ids: readonly string[]): EvalCustomCheck {
  return acceptedCheck(
    'keeps-widget-ids',
    `the widgets ${ids.join(', ')} are kept`,
    ({ draft }) => {
      const have = new Set(draft.widgets.map((widget) => widget.id));
      const lost = ids.filter((id) => !have.has(id));
      return lost.length ? `widgets dropped: ${lost.join(', ')}` : undefined;
    },
  );
}

/** What the sums of the columns matching `column` were, for a refusal. */
function totalsMatching(
  totals: Record<string, number>,
  column: RegExp,
): [string, number][] {
  return Object.entries(totals).filter(([name]) => column.test(name));
}

/**
 * A numeric column matching `column` sums to one of the `expected` figures
 * (within half a unit): the right rows were read, once each, in the right
 * unit. The figure is the trap's: a test row, a duplicate or a currency
 * mix moves it.
 */
export function hasColumnTotal(
  column: RegExp,
  expected: readonly number[],
): EvalCustomCheck {
  return acceptedCheck(
    `column-total-${column.source.replace(/\W+/g, '-')}`,
    `a column matching ${column} sums to ${expected.join(' or ')}`,
    ({ totals }) => {
      const found = totalsMatching(totals, column);
      if (
        found.some(([, sum]) =>
          expected.some((value) => Math.abs(sum - value) <= 0.5),
        )
      )
        return undefined;
      return found.length
        ? `no column matching ${column} sums to ${expected.join(' or ')}; found ${found.map(([name, sum]) => `${name}=${sum}`).join(', ')}`
        : `no numeric column matching ${column} in the result`;
    },
  );
}

/**
 * The text columns matching `column` hold at most `max` distinct values:
 * messy labels (case, trailing blanks) were folded to one each.
 */
export function limitsDistinct(column: RegExp, max: number): EvalCustomCheck {
  return acceptedCheck(
    'distinct-values',
    `the text columns matching ${column} hold at most ${max} distinct values`,
    ({ distinct }) => {
      const found = Object.entries(distinct).filter(([name]) =>
        column.test(name),
      );
      if (!found.length)
        return `no text column matching ${column} in the result`;
      const over = found.filter(([, count]) => count > max);
      return over.length
        ? `too many distinct values: ${over.map(([name, count]) => `${name}=${count}`).join(', ')}`
        : undefined;
    },
  );
}

const RATIO_COLUMN =
  /avg|average|mean|ratio|rate|pct|percent|per_|_per|share|cost_per/i;

/**
 * No widget averages a column that is already a ratio or an average: the
 * page folds her rows again, so that mean is wrong (her prompt, step 4).
 */
export function noAveragedAverages(): EvalCustomCheck {
  return acceptedCheck(
    'no-averaged-averages',
    'no widget averages a column that is already an average or a ratio',
    ({ draft }) => {
      const bad = draft.widgets.flatMap((widget) =>
        widget.measures
          .filter(
            (measure) =>
              measure.aggregation === 'avg' &&
              RATIO_COLUMN.test(measure.column),
          )
          .map((measure) => `${widget.id}: avg of ${measure.column}`),
      );
      return bad.length ? bad.join('; ') : undefined;
    },
  );
}
