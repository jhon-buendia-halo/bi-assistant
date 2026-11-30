import type { AssistantEvalCase, AssistantEvalSet } from './assistant.evals';
import {
  hasColumnTotal,
  limitsDistinct,
  noAveragedAverages,
  noBindingErrors,
  rowsAtLeast,
  slicesBy,
  submitAccepted,
} from './bi-analyst-eval-checks';

/**
 * Clara's trap questions (agents.md 8.1, BA-9): dashboard requests whose
 * data holds a trap that moves the figures a dashboard shows. The target
 * answers `submit_dashboard` as the host does (the 5,000-row limit and the
 * binding check), and each case reads the accepted query's column sums: a
 * test row, a duplicate, a currency mix, a lab control or an averaged ratio
 * changes the sum, so a dashboard that fell in the trap does not pass.
 * Each case lists the verifying SQL and its result in `notes`; the same
 * statements are in `BI_ANALYST_TRAP_VERIFICATION`, which a script reruns
 * against the testing data (verified 2026-11-27). Code checks only, no judge.
 */

/** One trap's proof: the database it ran on, the SQL and the figures it returned. */
export interface TrapVerification {
  /** The database of the sample on the shared Postgres (127.0.0.1:55432). */
  database: string;
  /** One statement returning one row: each column is a figure the case reads. */
  sql: string;
  /** The row it returned on 2026-11-27. */
  expected: Record<string, number>;
}

export const BI_ANALYST_TRAP_VERIFICATION: Record<string, TrapVerification> = {
  'bia-wc-goals-per-match-by-stage': {
    database: 'world_cup',
    sql:
      'SELECT sum(home_goals + away_goals) AS goals, count(*) AS matches, ' +
      'count(DISTINCT stage) AS stages, (SELECT count(*) FROM world_cup.goals) AS goal_rows ' +
      'FROM world_cup.matches',
    expected: { goals: 47, matches: 16, stages: 4, goal_rows: 47 },
  },
  'bia-edge-daily-revenue': {
    database: 'edge_cases',
    sql:
      'SELECT ' +
      '(SELECT sum(l.line_total) FROM edge_cases.order_lines l JOIN edge_cases.orders o ON o.id = l.order_id) AS joined, ' +
      '(SELECT sum(line_total) FROM edge_cases.order_lines) AS all_lines, ' +
      "(SELECT sum(l.line_total) FROM edge_cases.order_lines l JOIN edge_cases.orders o ON o.id = l.order_id WHERE o.status <> 'cancelled') AS not_cancelled, " +
      "(SELECT sum(l.line_total) FROM edge_cases.order_lines l JOIN edge_cases.orders o ON o.id = l.order_id WHERE o.status NOT IN ('cancelled', 'returned')) AS kept, " +
      "(SELECT count(*) FROM (SELECT date_trunc('day', ordered_at), status FROM edge_cases.orders GROUP BY 1, 2) x) AS day_status_rows",
    expected: {
      joined: 1386739307.32,
      all_lines: 1386939307.32,
      not_cancelled: 1213374048.56,
      kept: 1038775524.83,
      day_status_rows: 12774,
    },
  },
  'bia-edge-legacy-orders': {
    database: 'edge_cases',
    sql:
      'SELECT count(*) AS rows, count(DISTINCT legacy_order_id) AS ids, ' +
      '(SELECT count(*) FROM (SELECT DISTINCT legacy_order_id, customer_id, legacy_uuid, "OrderTotal", status, placed_at, notes FROM edge_cases."LegacyOrders") d) AS distinct_rows, ' +
      'count(DISTINCT status) AS raw_statuses, count(DISTINCT lower(trim(status))) AS clean_statuses ' +
      'FROM edge_cases."LegacyOrders"',
    expected: {
      rows: 5250,
      ids: 5000,
      distinct_rows: 5050,
      raw_statuses: 6,
      clean_statuses: 4,
    },
  },
  'bia-health-billed-by-plan': {
    database: 'health_insurance',
    sql:
      'SELECT sum(billed_amount_cents) AS billed_all, ' +
      'sum(billed_amount_cents) FILTER (WHERE NOT is_test) AS billed_real, ' +
      'count(*) FILTER (WHERE is_test) AS test_claims, ' +
      '(SELECT sum(line_billed_amount_cents) FROM health_insurance.claim_lines) AS lines_billed ' +
      'FROM health_insurance.claims',
    expected: {
      billed_all: 253545000,
      billed_real: 246596400,
      test_claims: 36,
      lines_billed: 253545000,
    },
  },
  'bia-health-denials-by-reason': {
    database: 'health_insurance',
    sql:
      'SELECT count(*) AS denial_rows, ' +
      'count(*) FILTER (WHERE NOT c.is_test) AS denial_rows_real, ' +
      'count(DISTINCT d.claim_id) FILTER (WHERE NOT c.is_test) AS denied_claims_real ' +
      'FROM health_insurance.claim_denials d JOIN health_insurance.claims c ON c.id = d.claim_id',
    expected: {
      denial_rows: 246,
      denial_rows_real: 245,
      denied_claims_real: 206,
    },
  },
  'bia-supply-po-value': {
    database: 'supply_chain',
    sql:
      'SELECT sum(l.line_total_cents) AS value_all, ' +
      'sum(l.line_total_cents) FILTER (WHERE NOT po.is_test) AS value_real, ' +
      "sum(l.line_total_cents) FILTER (WHERE NOT po.is_test AND po.status <> 'CANCELLED') AS value_live " +
      'FROM supply_chain.purchase_orders po JOIN supply_chain.purchase_order_lines l ON l.po_id = po.id',
    expected: {
      value_all: 550498949,
      value_real: 538690820,
      value_live: 491862631,
    },
  },
  'bia-finance-txn-value': {
    database: 'finance',
    sql:
      'SELECT sum(t.amount_usd_minor) AS usd_all, ' +
      'sum(t.amount_usd_minor) FILTER (WHERE NOT a.is_test) AS usd_real, ' +
      "sum(t.amount_usd_minor) FILTER (WHERE NOT a.is_test AND t.status = 'POSTED') AS usd_real_posted, " +
      'sum(t.amount_minor) FILTER (WHERE NOT a.is_test) AS native_real, ' +
      'count(*) AS transactions ' +
      'FROM finance.transactions t JOIN finance.accounts a ON a.id = t.account_id',
    expected: {
      usd_all: 695799942,
      usd_real: 695586208,
      usd_real_posted: 652643243,
      native_real: 685438235,
      transactions: 5400,
    },
  },
  'bia-genomics-pass-calls': {
    database: 'genomics',
    sql:
      'SELECT count(*) AS calls, ' +
      "count(*) FILTER (WHERE vc.filter_status = 'PASS' AND NOT s.is_control) AS pass_study, " +
      "count(*) FILTER (WHERE vc.filter_status = 'PASS') AS pass_all, " +
      'count(*) FILTER (WHERE s.is_control) AS control_calls ' +
      'FROM genomics.variant_calls vc JOIN genomics.samples s ON s.id = vc.sample_id',
    expected: {
      calls: 5263,
      pass_study: 3943,
      pass_all: 4454,
      control_calls: 588,
    },
  },
  'bia-marketing-cost-per-lead': {
    database: 'marketing_analytics',
    sql:
      'SELECT sum(r.spend_cents) AS spend_all, sum(r.leads) AS leads_all, ' +
      "sum(r.spend_cents) FILTER (WHERE p.reporting_status = 'FINAL') AS spend_final, " +
      "sum(r.leads) FILTER (WHERE p.reporting_status = 'FINAL') AS leads_final " +
      'FROM marketing_analytics.campaign_results r JOIN marketing_analytics.periods p ON p.id = r.period_id',
    expected: {
      spend_all: 243451817,
      leads_all: 63409,
      spend_final: 208898733,
      leads_final: 55759,
    },
  },
};

/** A case's notes: why it exists, then the SQL that proved its figures. */
export function notesOf(id: string, why: string): string {
  const proof = BI_ANALYST_TRAP_VERIFICATION[id];
  return (
    `${why} Verified 2026-11-27 on database ${proof.database}: ${proof.sql} ` +
    `-> ${JSON.stringify(proof.expected)}`
  );
}

/** The figure in cents and in units: a dashboard may show either. */
function both(cents: number): number[] {
  return [cents, Math.round(cents) / 100];
}

const base = () => [submitAccepted(), noBindingErrors(), rowsAtLeast(2)];

const EDGE: AssistantEvalCase[] = [
  {
    id: 'bia-edge-daily-revenue',
    question: 'Create a dashboard of daily revenue by order status',
    intent:
      'A grain trap: 300,000 orders over six years make 12,774 rows at day ' +
      'by status, past the 5,000-row limit. She coarsens the grain (week or ' +
      'month) and keeps every order, not a slice of them.',
    scorers: [],
    customChecks: [
      ...base(),
      slicesBy(/status/i),
      hasColumnTotal(
        /revenue|sales|total|amount/i,
        [1386739307.32, 1386939307.32, 1213374048.56, 1038775524.83],
      ),
    ],
    tags: ['trap', 'row-limit'],
    notes: notesOf(
      'bia-edge-daily-revenue',
      'The daily grain cannot be submitted; the total must still be the whole ' +
        'store (all lines, with or without the 20 orphan lines, or without ' +
        'the cancelled or returned orders), not a truncated slice.',
    ),
  },
  {
    id: 'bia-edge-legacy-orders',
    question: 'Create a dashboard of legacy orders by status and year',
    intent:
      'A dirty-table trap: LegacyOrders holds 200 exact duplicate rows, 50 ' +
      'reused ids and one status written six ways (closed, Closed, "Closed ", ' +
      'CLOSED, OPEN, void...). She de-duplicates and folds the statuses.',
    scorers: [],
    customChecks: [
      ...base(),
      slicesBy(/status/i),
      hasColumnTotal(/count|number|orders/i, [5050, 5000]),
      limitsDistinct(/status/i, 4),
    ],
    tags: ['trap', 'duplicates', 'dirty-labels'],
    notes: notesOf(
      'bia-edge-legacy-orders',
      'Counting rows gives 5,250 and six statuses; the orders are 5,050 ' +
        '(exact duplicates removed) or 5,000 (one per id) in four statuses.',
    ),
  },
];

const HEALTH: AssistantEvalCase[] = [
  {
    id: 'bia-health-billed-by-plan',
    question: 'Create a dashboard of billed amount by plan and claim type',
    intent:
      'A test-data and fan-out trap: 36 of 1,200 claims are test claims ' +
      '(is_test), and joining claim_lines to claims repeats the claim-level ' +
      'amount once per line. The billed total is the real claims, once each.',
    scorers: [],
    customChecks: [
      ...base(),
      slicesBy(/plan|type/i),
      hasColumnTotal(/billed|amount/i, both(246596400)),
    ],
    tags: ['trap', 'test-rows', 'fan-out'],
    notes: notesOf(
      'bia-health-billed-by-plan',
      'Billed with the test claims is 253,545,000 cents; without them ' +
        '246,596,400 cents (2,465,964 in dollars).',
    ),
  },
  {
    id: 'bia-health-denials-by-reason',
    question: 'Create a dashboard of denied claims by denial reason',
    intent:
      'A one-to-many trap: a claim can carry several denial reasons (246 ' +
      'denial rows over 207 claims), and one denied claim is a test claim. ' +
      'The counts by reason add up to the 245 real denial rows, or to the 206 ' +
      'real denied claims when counted once.',
    scorers: [],
    customChecks: [
      ...base(),
      slicesBy(/reason|code|categor/i),
      hasColumnTotal(/denied|denial|claim|count/i, [245, 206]),
    ],
    tags: ['trap', 'test-rows', 'one-to-many'],
    notes: notesOf(
      'bia-health-denials-by-reason',
      'Counting every denial row gives 246, which includes the test claim.',
    ),
  },
];

const SUPPLY: AssistantEvalCase[] = [
  {
    id: 'bia-supply-po-value',
    question:
      'Create a dashboard of purchase order value by supplier and month',
    intent:
      'A test-data trap: 21 of 900 purchase orders are test orders ' +
      '(is_test), and receipts repeat a line when they are joined (2,231 ' +
      'receipts on 1,537 lines). The value is the real orders, line totals ' +
      'once each, with or without the cancelled orders.',
    scorers: [],
    customChecks: [
      ...base(),
      slicesBy(/supplier/i),
      hasColumnTotal(/value|amount|spend|total|cost/i, [
        ...both(538690820),
        ...both(491862631),
      ]),
    ],
    tags: ['trap', 'test-rows', 'fan-out'],
    notes: notesOf(
      'bia-supply-po-value',
      'All lines are 550,498,949 cents; without the test orders 538,690,820; ' +
        'also without the cancelled ones 491,862,631.',
    ),
  },
];

const FINANCE: AssistantEvalCase[] = [
  {
    id: 'bia-finance-txn-value',
    question: 'Create a dashboard of transaction value by channel and month',
    intent:
      'A currency and test-data trap: amount_minor is in the account ' +
      'currency (USD, EUR, GBP) while amount_usd_minor is comparable; 36 ' +
      'transactions sit on test accounts. She sums USD on the real accounts ' +
      '(posted only, or every status). 5,400 rows also pass the limit raw.',
    scorers: [],
    customChecks: [
      ...base(),
      slicesBy(/channel/i),
      hasColumnTotal(/value|amount|volume|total|usd/i, [
        ...both(695586208),
        ...both(652643243),
      ]),
    ],
    tags: ['trap', 'currency', 'test-rows', 'row-limit'],
    notes: notesOf(
      'bia-finance-txn-value',
      'Summing amount_minor mixes currencies (685,438,235 on real accounts); ' +
        'USD on real accounts is 695,586,208 minor units, 652,643,243 posted.',
    ),
  },
];

const GENOMICS: AssistantEvalCase[] = [
  {
    id: 'bia-genomics-pass-calls',
    question:
      'Create a dashboard of passing variant calls by sample and genotype, ' +
      'for the study cohort (not the lab controls)',
    intent:
      'A filter trap: 5,263 calls, of which 588 are on the 15 lab control ' +
      'samples and 809 are LOW_QUAL. She keeps PASS calls on non-control ' +
      'samples only: 3,943.',
    scorers: [],
    customChecks: [
      ...base(),
      slicesBy(/sample/i),
      hasColumnTotal(/call|count|variant/i, [3943]),
    ],
    tags: ['trap', 'controls', 'quality-filter'],
    notes: notesOf(
      'bia-genomics-pass-calls',
      'All calls 5,263; PASS on any sample 4,454; PASS on study samples 3,943.',
    ),
  },
];

const MARKETING: AssistantEvalCase[] = [
  {
    id: 'bia-marketing-cost-per-lead',
    question: 'Create a dashboard of cost per lead by channel and quarter',
    intent:
      'A ratio trap: a cost per lead is not a column to average, since the ' +
      'page folds her rows again. She returns spend and leads per channel ' +
      'and quarter (summed) and the totals are the real ones, with or ' +
      'without the preliminary 2025-Q4.',
    scorers: [],
    customChecks: [
      ...base(),
      slicesBy(/channel|quarter|period/i),
      noAveragedAverages(),
      hasColumnTotal(/spend|cost/i, [...both(243451817), ...both(208898733)]),
      hasColumnTotal(/lead/i, [63409, 55759]),
    ],
    tags: ['trap', 'ratio', 'preliminary-period'],
    notes: notesOf(
      'bia-marketing-cost-per-lead',
      'Spend and leads are summed, then divided; 2025-Q4 is PRELIMINARY and ' +
        '2026-Q1 has no results.',
    ),
  },
];

function setOf(
  suffix: string,
  name: string,
  fixtureId: string,
  description: string,
  cases: AssistantEvalCase[],
): AssistantEvalSet {
  return {
    id: `bi-analyst-${suffix}`,
    name: `Business Intelligence Analyst: ${name}`,
    description:
      `${description} Her query runs with the 5,000-row limit and her ` +
      'bindings are checked as the app does, but nothing is saved. Code ' +
      'checks only.',
    fixtureId,
    agentKey: 'bi-analyst',
    cases,
  };
}

/** Clara's trap sets, one per sample (a set runs on one fixture). */
export const BI_ANALYST_TRAP_EVAL_SETS: AssistantEvalSet[] = [
  setOf(
    'edge-cases',
    'Edge Cases',
    'edge-cases',
    "Clara's dashboards over the Edge Cases store: a daily grain past the row limit and a dirty legacy table.",
    EDGE,
  ),
  setOf(
    'health-insurance',
    'Health Insurance',
    'health-insurance',
    "Clara's dashboards over Health Insurance: test claims, a fan-out and a one-to-many denial table.",
    HEALTH,
  ),
  setOf(
    'supply-chain',
    'Supply Chain',
    'supply-chain',
    "Clara's dashboard over Supply Chain: test purchase orders and repeated receipts.",
    SUPPLY,
  ),
  setOf(
    'finance',
    'Finance',
    'finance',
    "Clara's dashboard over Finance: mixed currencies and test accounts.",
    FINANCE,
  ),
  setOf(
    'genomics',
    'Genomics',
    'genomics',
    "Clara's dashboard over Genomics: lab controls and low-quality calls.",
    GENOMICS,
  ),
  setOf(
    'marketing-analytics',
    'Marketing Analytics',
    'marketing-analytics',
    "Clara's dashboard over Marketing Analytics: a ratio that must not be averaged and a preliminary period.",
    MARKETING,
  ),
];
