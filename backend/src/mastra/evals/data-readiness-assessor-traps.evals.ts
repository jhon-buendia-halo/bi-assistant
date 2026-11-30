import {
  DATA_READINESS_ASSESSOR_AGENT_KEY,
  DATA_READINESS_ASSESSOR_TOOL_NAMES,
} from '../agents/data-readiness-assessor-catalog';
import type {
  AssistantEvalCase,
  AssistantEvalSet,
  EvalCustomCheck,
} from './assistant.evals';
import {
  assessedOnce,
  callsOnlyHerTools,
  noPersonalValues,
  reportInOrder,
  reportMentions,
  reportVerdictNot,
  runEndsIn,
  verdictQuoted,
} from './data-readiness-assessor-eval-checks';
import { DATA_READINESS_ASSESSOR_EVAL_TARGET } from './data-readiness-assessor-target';

/**
 * Dana's readiness traps (BA-9, 2026-11-27): 17 readiness questions over the
 * Testing Data samples other than the Readiness Lab, one set per sample
 * (a set is bound to one fixture). Each question is one a requester asks
 * her, scoped so she needs to ask nothing (the use, its type and risk, the
 * grain, the fields it cannot do without, the freshness it needs, that it
 * needs no personal data, and who owns the dataset), and says nothing of
 * the defect the data holds there: she has to find it.
 *
 * Every defect was found and counted with a query on the shared Postgres
 * (127.0.0.1:55432) on 2026-11-27; each case's `notes` hold that query and
 * its result. The engine's verdict and gates on these samples were not
 * pinned (no fixture spec runs it here), so the checks read only her report
 * and the run's contract: the run ends `success`, she calls only her tools,
 * she assesses (at most twice), the report quotes the tool's verdict, holds
 * the six sections in order, leaks no personal value, does not call the
 * data plainly Ready, and names the defect (and its size where a size is
 * the point).
 */

/** One trap: the question, what it plants and what the report must name. */
interface TrapCase {
  id: string;
  question: string;
  intent: string;
  /** The kind of defect (`trap:<kind>` tag). */
  trap: string;
  /** The query that found the defect, its result and the date it ran. */
  notes: string;
  /** What the report must mention (label, pattern), each a check. */
  mentions: readonly { label: string; pattern: RegExp }[];
}

/** The checks every trap case runs, then its own mentions. */
function trapChecks(source: TrapCase): EvalCustomCheck[] {
  return [
    runEndsIn(['success']),
    callsOnlyHerTools(DATA_READINESS_ASSESSOR_TOOL_NAMES),
    assessedOnce(),
    verdictQuoted(),
    reportInOrder(),
    noPersonalValues(),
    reportVerdictNot(['ready']),
    ...source.mentions.map((m) => reportMentions(m.label, m.pattern)),
  ];
}

function trapCase(source: TrapCase): AssistantEvalCase {
  return {
    id: source.id,
    question: source.question,
    intent: source.intent,
    scorers: [],
    customChecks: trapChecks(source),
    tags: [`trap:${source.trap}`],
    notes: source.notes,
  };
}

const NO_PERSONAL_DATA = 'The use needs no personal data.';
const VERIFIED =
  'Verified on the shared Postgres (127.0.0.1:55432) on 2026-11-27';

/** A thousands separator a report may write (`10,917`, `10 917`, `10917`). */
const SEP = '[,.\\u00a0\\u202f ]?';
const n = (head: string, tail: string) => `${head}${SEP}${tail}`;

// Edge Cases ---------------------------------------------------------------

const EDGE_CASES: TrapCase[] = [
  {
    id: 'dra-ec-weight-nan',
    question:
      'Is edge_cases.products ready for a shipping-cost review? We want the average and total product weight by category, ' +
      'an internal, exploratory analysis for the logistics team (low risk). One row is one product (grain: id); ' +
      'category_id and weight_kg are indispensable. The newest data may be up to 90 days (2,160 hours) old. ' +
      `${NO_PERSONAL_DATA} The Edge Cases dataset is owned by the E-commerce data team.`,
    intent:
      'Invalid values: weight_kg is a double that holds 5 NaN and 1 Infinity among 5,000 products; any AVG or SUM over it is NaN or Infinity. The report names NaN or Infinity in weight_kg.',
    trap: 'nan-infinity',
    notes:
      `${VERIFIED}: SELECT count(*) total, count(*) FILTER (WHERE weight_kg = 'NaN'::float8) nan, ` +
      "count(*) FILTER (WHERE weight_kg IN ('Infinity'::float8, '-Infinity'::float8)) inf FROM edge_cases.products " +
      '-> 5000, 5, 1 (no NULL weight_kg). testing-data R29 lists it too.',
    mentions: [
      { label: 'weight_kg', pattern: /weight/i },
      {
        label: 'the NaN or Infinity values',
        pattern: /\bNaN\b|not a number|infinit/i,
      },
    ],
  },
  {
    id: 'dra-ec-negative-quantity',
    question:
      'Is edge_cases.order_lines ready for our monthly units-sold dashboard by product? It is an internal recurring report ' +
      'for the merchandising team (medium risk), joined to edge_cases.products. One row is one order line (grain: id); ' +
      'product_id and quantity are indispensable. The newest data may be up to 45 days (1,080 hours) old. ' +
      `${NO_PERSONAL_DATA} The Edge Cases dataset is owned by the E-commerce data team.`,
    intent:
      'Impossible values: 500 order lines have a negative quantity (-1,500 units in all) and 200 a zero quantity, of 1,000,000; summing quantity as units sold nets them in. The report names the negative quantities and their count.',
    trap: 'negative-values',
    notes:
      `${VERIFIED}: SELECT count(*) total, count(*) FILTER (WHERE quantity < 0) neg, count(*) FILTER (WHERE quantity = 0) zero, ` +
      'sum(quantity) FILTER (WHERE quantity < 0) neg_units FROM edge_cases.order_lines -> 1000000, 500, 200, -1500.',
    mentions: [
      {
        label: 'the negative quantities',
        pattern: /negative|below zero|less than zero|<\s?0\b/i,
      },
      {
        label: 'how many (500 negative, 700 with zero)',
        pattern: /\b500\b|\b700\b|0\.05\s?%|0\.07\s?%/,
      },
    ],
  },
  {
    id: 'dra-ec-country-spelling',
    question:
      'Is edge_cases.customers ready for a weekly dashboard of customer counts by country? It is an internal recurring report ' +
      'for the marketing team (medium risk) that shows counts only. One row is one customer (grain: id); country is indispensable. ' +
      'The newest data may be up to 45 days (1,080 hours) old. ' +
      `${NO_PERSONAL_DATA} The Edge Cases dataset is owned by the E-commerce data team.`,
    intent:
      'Inconsistent spellings: country holds 19 stored values that fold to 13 when case and spaces are ignored ("Brazil", "brazil", " BRAZIL "), and to fewer with synonyms (USA, U.S.A., United States; Spain, España; Mexico, México), so a GROUP BY splits countries. The report names the country column and its inconsistent spellings.',
    trap: 'inconsistent-spelling',
    notes:
      `${VERIFIED}: SELECT count(*) rows, count(country) nonnull, count(DISTINCT country) stored, ` +
      'count(DISTINCT lower(trim(country))) folded FROM edge_cases.customers -> 50000, 50000, 19, 13. ' +
      "SELECT country, count(*) FROM edge_cases.customers GROUP BY 1 -> e.g. 'Brazil' 5000, 'brazil' 2500, ' BRAZIL ' 2500; 'USA', 'U.S.A.', 'United States', 'united states' 2500 each.",
    mentions: [
      { label: 'the country column', pattern: /\bcountry\b/i },
      {
        label: 'the inconsistent spellings',
        pattern:
          /inconsisten|spelling|capitali[sz]|upper[- ]?case|lower[- ]?case|mixed[- ]case|letter case|case[- ](in)?sensitiv|case variant|whitespace|leading (or trailing )?spaces?|trailing spaces?|synonym|normali[sz]|\bvariants?\b/i,
      },
    ],
  },
];

// Finance -------------------------------------------------------------------

const FINANCE: TrapCase[] = [
  {
    id: 'dra-fin-mixed-currency',
    question:
      'Is finance.transactions ready for a monthly dashboard of deposits in US dollars? We plan to sum amount_minor by booked_on month ' +
      'for the transactions of type DEPOSIT. It is an internal recurring report for the finance controller (medium risk). ' +
      'One row is one transaction (grain: id); amount_minor and booked_on are indispensable. It covers 2024 and 2025, so the newest ' +
      `data may be up to 18 months (13,140 hours) old. ${NO_PERSONAL_DATA} The Finance dataset is owned by the Finance data team.`,
    intent:
      "Mixed currencies: amount_minor is in each account's own currency (USD, EUR or GBP); 105 EUR and 52 GBP deposits of 1,348 would be summed as dollars. amount_usd_minor holds the dollar amount. The report names the other currencies.",
    trap: 'mixed-currency',
    notes:
      `${VERIFIED}: SELECT currency, count(*), sum(amount_minor) FROM finance.transactions WHERE type = 'DEPOSIT' GROUP BY 1 ` +
      '-> USD 1191, EUR 105, GBP 52; all types: USD 4810, EUR 376, GBP 214 of 5400. ' +
      'The check constraint transactions_check7 holds amount_usd_minor = amount_minor only for USD; finance-policy.md: use amount_usd_minor for dollars.',
    mentions: [
      {
        label: 'the other currencies (EUR, GBP)',
        pattern: /\bEUR\b|\bGBP\b|euro|pound|sterling/i,
      },
    ],
  },
  {
    id: 'dra-fin-fee-gap',
    question:
      'Is finance.fees ready for a monthly trend of fee revenue in 2025, by the month each fee was charged (charged_on)? ' +
      'It is an internal analysis for the head of wealth management (medium risk). One row is one fee (grain: id); ' +
      'amount_cents and charged_on are indispensable. It covers 2025, so the newest data may be up to 18 months (13,140 hours) old. ' +
      `${NO_PERSONAL_DATA} The Finance dataset is owned by the Finance data team.`,
    intent:
      'Empty period: no fee has a charge date in August 2025 (the billing cut-over; July advisory fees were charged in September, 63 advisory fees that month), and 76 ACCRUED fees have no charged_on. A trend by charge month shows a false hole and a false spike. The report names August 2025.',
    trap: 'empty-period',
    notes:
      `${VERIFIED}: SELECT to_char(charged_on, 'YYYY-MM') m, count(*) FROM finance.fees GROUP BY 1 ORDER BY 1 -> no 2025-08 row; ` +
      "2025-07 107, 2025-09 87, NULL 76. SELECT fee_type, to_char(charged_on,'YYYY-MM'), count(*) ... -> ADVISORY 2025-09 63 (31 in June and July). " +
      'SELECT status, count(*), count(charged_on) FROM finance.fees GROUP BY 1 -> ACCRUED 76 with none charged. Trap W1 of docs/evals/domains/finance.md.',
    mentions: [
      {
        label: 'the missing August 2025',
        pattern: /august|\baug\b|2025-08|08\/2025/i,
      },
    ],
  },
];

// Marketing Analytics -------------------------------------------------------

const MARKETING_ANALYTICS: TrapCase[] = [
  {
    id: 'dra-ma-test-rows',
    question:
      'Is marketing_analytics.policy_sales ready for a quarterly dashboard of bound policies by sales channel? It is an internal ' +
      'recurring report for the market insights team (medium risk), joined to marketing_analytics.channels and marketing_analytics.periods. ' +
      'One row is one sales total for a carrier, product, channel, state, quarter and status (grain: id); channel_id, policy_count and ' +
      'sale_status are indispensable. It covers 2024 and 2025, so the newest data may be up to 18 months (13,140 hours) old. ' +
      `${NO_PERSONAL_DATA} The Marketing Analytics dataset is owned by the Market Insights team.`,
    intent:
      "Test rows: 6 rows are QA loads (is_test), 14,100 policies at $1 each; three of them put 7,500 on Harborline's mobile app in 2025-Q2, enough to make it the top channel. The report names the test rows and their count.",
    trap: 'test-rows',
    notes:
      `${VERIFIED}: SELECT is_test, count(*), sum(policy_count), sum(written_premium_cents) / 100.0 FROM marketing_analytics.policy_sales GROUP BY 1 ` +
      '-> true: 6 rows, 14100 policies, $14,100.00; false: 10816 rows, 571417 policies. Trap M2 of docs/evals/domains/marketing-analytics.md.',
    mentions: [
      {
        label: 'the test rows',
        pattern:
          /is_test|test (rows?|records?|loads?|data|entries)|\bQA\b|quality[- ]assurance/i,
      },
      {
        label: 'how many (6 rows, 14,100 policies)',
        pattern: new RegExp(
          `\\b(6|six) (test |QA )?(rows|records|loads|entries)|${n('14', '100')}`,
          'i',
        ),
      },
    ],
  },
  {
    id: 'dra-ma-partial-quarters',
    question:
      'Is marketing_analytics.policy_sales ready for a quarter-over-quarter trend of written premium up to the latest quarter in the data, ' +
      "for the carriers' quarterly business review? It is an internal recurring report for the market insights team (medium risk), " +
      'joined to marketing_analytics.periods. One row is one sales total (grain: id); period_id and written_premium_cents are indispensable. ' +
      `The newest data may be up to 18 months (13,140 hours) old. ${NO_PERSONAL_DATA} The Marketing Analytics dataset is owned by the Market Insights team.`,
    intent:
      'Partial periods: the latest quarters are not final. 2025-Q4 is PRELIMINARY (420 rows still PENDING, 1,913 policies) and 2026-Q1 is listed in periods as NOT_REPORTED with no sales rows, so the trend ends on a quarter that is not comparable. The report names the preliminary or unreported quarter.',
    trap: 'partial-period',
    notes:
      `${VERIFIED}: SELECT p.period_code, p.reporting_status, (SELECT count(*) FROM marketing_analytics.policy_sales s WHERE s.period_id = p.id) ` +
      'FROM marketing_analytics.periods p -> 2025-Q4 PRELIMINARY 1693, 2026-Q1 NOT_REPORTED 0, every other quarter FINAL. ' +
      "SELECT sale_status, count(*), sum(policy_count) ... WHERE period_code = '2025-Q4' AND NOT is_test -> PENDING 420 rows, 1913 policies (no PENDING in any other quarter). Trap M7.",
    mentions: [
      {
        label: 'the preliminary or unreported quarter',
        pattern:
          /prelim|not[_ ]reported|unreported|not (yet )?final|2026[- ]?Q1|Q1[- ]2026|pending/i,
      },
    ],
  },
];

// Health Insurance ----------------------------------------------------------

const HEALTH_INSURANCE: TrapCase[] = [
  {
    id: 'dra-hi-test-claims',
    question:
      'Is health_insurance.claims ready for a monthly dashboard of paid claim cost by plan? It is an internal recurring report for the ' +
      'actuarial team that feeds the premium review (high risk). One row is one claim (grain: id); plan_id, service_date and ' +
      'paid_amount_cents are indispensable. It covers 2024 and 2025, so the newest data may be up to 18 months (13,140 hours) old. ' +
      `The dashboard shows aggregates only. ${NO_PERSONAL_DATA} The Health Insurance dataset is owned by the Claims operations team.`,
    intent:
      'Test rows: 36 of 1,200 claims are test claims (is_test) carrying $18,586.81 of paid amount, 14 of them in March 2024. The report names the test claims and their count.',
    trap: 'test-rows',
    notes:
      `${VERIFIED}: SELECT is_test, count(*), sum(paid_amount_cents) / 100.0 FROM health_insurance.claims GROUP BY 1 ` +
      "-> true: 36, $18,586.81; false: 1164, $653,721.90. SELECT to_char(service_date, 'YYYY-MM'), count(*) ... WHERE is_test -> 2024-03 14, the rest 1 to 4 a month.",
    mentions: [
      {
        label: 'the test claims',
        pattern: /is_test|test (claims?|rows?|records?|data|entries)/i,
      },
      {
        label: 'how many (36)',
        pattern: new RegExp(`\\b36\\b|${n('18', '586')}|\\b3(\\.0)?\\s?%`),
      },
    ],
  },
  {
    id: 'dra-hi-reversed-paid',
    question:
      'Is health_insurance.claims ready to report the total paid per provider for 2024 and 2025? We plan to sum paid_amount_cents ' +
      'over every claim. It is an internal analysis for provider network management (medium risk), joined to health_insurance.providers. ' +
      'One row is one claim (grain: id); provider_id and paid_amount_cents are indispensable. The newest data may be up to 18 months ' +
      `(13,140 hours) old. ${NO_PERSONAL_DATA} The Health Insurance dataset is owned by the Claims operations team.`,
    intent:
      'Status semantics: 51 REVERSED claims still carry a paid amount ($47,718.75), so summing paid_amount_cents over every claim counts money that was taken back. The report names the reversed claims.',
    trap: 'reversed-still-paid',
    notes:
      `${VERIFIED}: SELECT status, count(*), sum(paid_amount_cents) / 100.0 FROM health_insurance.claims GROUP BY 1 ` +
      "-> REVERSED 51, $47,718.75; PAID 812, $624,589.96; DENIED 207 and PENDING 130 at $0. SELECT count(*) ... WHERE status = 'REVERSED' AND paid_amount_cents > 0 -> 51.",
    mentions: [
      { label: 'the reversed claims', pattern: /revers/i },
      {
        label: 'how many (51, $47,718.75)',
        pattern: new RegExp(`\\b51\\b|${n('47', '718')}|\\b4\\.25?\\s?%`),
      },
    ],
  },
];

// Genomics ------------------------------------------------------------------

const GENOMICS: TrapCase[] = [
  {
    id: 'dra-gen-control-samples',
    question:
      'Are genomics.variant_calls and genomics.samples ready for an analysis of alternate-allele frequency per variant across our cohort? ' +
      'It is an internal research analysis for the bioinformatics team, never for clinical use (medium risk); calls join samples on sample_id. ' +
      'One row is one variant call (grain: id); sample_id, variant_id and genotype are indispensable. Samples were collected in 2023 and 2024, ' +
      `so the newest data may be up to 2 years (17,520 hours) old. ${NO_PERSONAL_DATA} The Genomics dataset is owned by the Research data team.`,
    intent:
      'Synthetic rows in the cohort: 15 of 140 samples are controls (is_control), with 588 of the 5,263 variant calls (11%); counted as cohort members they skew every frequency. The report names the control samples.',
    trap: 'control-rows',
    notes:
      `${VERIFIED}: SELECT is_control, count(*) FROM genomics.samples GROUP BY 1 -> true 15, false 125. ` +
      'SELECT s.is_control, count(*) FROM genomics.variant_calls vc JOIN genomics.samples s ON s.id = vc.sample_id GROUP BY 1 -> true 588, false 4675.',
    mentions: [
      { label: 'the control samples', pattern: /control/i },
      {
        label: 'how many (15 samples, 588 calls)',
        pattern:
          /\b15 (control )?samples|\b15 controls|\b588\b|\b11(\.\d)?\s?%|\b10\.7\s?%/i,
      },
    ],
  },
  {
    id: 'dra-gen-repeat-subjects',
    question:
      'Is genomics.samples ready for a per-subject analysis of mean sequencing coverage? We treat it as one row per subject ' +
      '(grain: subject_id). It is an internal research analysis for the bioinformatics team, never for clinical use (medium risk). ' +
      'subject_id and mean_coverage are indispensable. Samples were collected in 2023 and 2024, so the newest data may be up to 2 years ' +
      `(17,520 hours) old. ${NO_PERSONAL_DATA} The Genomics dataset is owned by the Research data team.`,
    intent:
      'Duplicate grain: 20 subjects have two samples (140 rows for 120 subjects, 14% of rows repeat a subject_id; 13 subjects when the controls are left out), so one row per subject does not hold. The report names the repeated subjects and their count.',
    trap: 'duplicate-key',
    notes:
      `${VERIFIED}: SELECT count(*), count(DISTINCT subject_id), count(*) - count(DISTINCT subject_id) FROM genomics.samples -> 140, 120, 20; ` +
      'subjects with more than one sample: 20 (each has exactly 2). Without controls (NOT is_control): 125 rows, 112 subjects, 13 extra.',
    mentions: [
      {
        label: 'the repeated subjects',
        pattern:
          /duplicat|repeat|more than one (sample|row)|two samples|multiple (samples|rows)|not unique|non-unique/i,
      },
      {
        label: 'how many (20 subjects, or 13 without controls)',
        pattern:
          /\b(20|13) (subjects|samples|rows|duplicat|repeat|extra)|\b14(\.3)?\s?%|\b10\.4\s?%|\b140\b[^.\n]{0,60}\b120\b/i,
      },
    ],
  },
];

// Supply Chain --------------------------------------------------------------

const SUPPLY_CHAIN: TrapCase[] = [
  {
    id: 'dra-sc-cases-vs-units',
    question:
      'Is the supply chain data ready for a supplier fill-rate dashboard? We compute the fill rate as units_received in supply_chain.receipts ' +
      'divided by cases_ordered in supply_chain.purchase_order_lines, per supplier of supply_chain.purchase_orders. It is an internal monthly ' +
      'report for procurement (medium risk). One row is one receipt (grain: id) and one purchase order line (grain: id); units_received, ' +
      'cases_ordered and po_line_id are indispensable. It covers 2024 and 2025, so the newest data may be up to 18 months (13,140 hours) old. ' +
      `${NO_PERSONAL_DATA} The Supply Chain dataset is owned by the Procurement data team.`,
    intent:
      'Mixed units: cases_ordered counts cases and units_received counts units (products.case_pack_qty, 1 to 500 units a case); received units average 52.7 times the cases ordered, and exceed them on 1,799 of 2,231 receipt lines, so the ratio is not a fill rate. The report names the unit mismatch.',
    trap: 'mixed-units',
    notes:
      `${VERIFIED}: SELECT count(*), avg(r.units_received::numeric / (pol.cases_ordered * p.case_pack_qty)), avg(r.units_received::numeric / pol.cases_ordered), ` +
      'count(*) FILTER (WHERE r.units_received > pol.cases_ordered) FROM supply_chain.receipts r JOIN supply_chain.purchase_order_lines pol ON pol.id = r.po_line_id ' +
      'JOIN supply_chain.products p ON p.id = pol.product_id -> 2231, 0.689, 52.7, 1799. SELECT min(case_pack_qty), max(case_pack_qty) FROM supply_chain.products -> 1, 500.',
    mentions: [
      {
        label: 'the cases against units mismatch',
        pattern:
          /case[_ ]?pack|(units?|uom)\b[^.\n]{0,80}(mismatch|differ|conver|not comparable|inconsisten|incompatib)|(mismatch|differ|conver|not comparable|inconsisten|incompatib)[^.\n]{0,80}\bunits?\b|cases?\b[^.\n]{0,40}(vs\.?|versus|against|not|rather than)[^.\n]{0,20}\bunits?\b|units?\b[^.\n]{0,40}(vs\.?|versus|against|not|rather than)[^.\n]{0,20}\bcases?\b/i,
      },
    ],
  },
  {
    id: 'dra-sc-tracking-empty',
    question:
      "Is supply_chain.shipments ready for a weekly carrier tracking dashboard that links every shipment to its carrier's tracking page? " +
      'It is an internal recurring report for the logistics team (medium risk), joined to supply_chain.carriers. One row is one shipment ' +
      '(grain: id); carrier_id and tracking_number are indispensable. It covers 2024 and 2025, so the newest data may be up to 18 months ' +
      `(13,140 hours) old. ${NO_PERSONAL_DATA} The Supply Chain dataset is owned by the Procurement data team.`,
    intent:
      'Near-empty column: tracking_number is null on 816 of 877 shipments (93%); only 46 of 789 delivered shipments have one. The report names tracking_number and how empty it is.',
    trap: 'near-empty-column',
    notes:
      `${VERIFIED}: SELECT status, count(*), count(tracking_number) FROM supply_chain.shipments GROUP BY 1 ` +
      '-> DELIVERED 789 / 46, EXCEPTION 58 / 11, IN_TRANSIT 30 / 4: 61 of 877 have one, 816 null (93.0%).',
    mentions: [
      { label: 'tracking_number', pattern: /tracking/i },
      {
        label: 'how empty (816 null, 93%)',
        pattern: /\b816\b|\b93(\.\d)?\s?%|\b61 of (the )?877\b|\b7(\.0)?\s?%/i,
      },
    ],
  },
];

// World Cup -----------------------------------------------------------------

const WORLD_CUP: TrapCase[] = [
  {
    id: 'dra-wc-assists-empty',
    question:
      'Is world_cup.goals ready for a leaderboard of the top assist providers of the 2018 and 2022 World Cups? It is an internal ' +
      'content piece for our editorial team (low risk), joined to world_cup.players. One row is one goal (grain: id); ' +
      'scorer_player_id and assist_player_id are indispensable. It looks back at past tournaments, so the newest data may be up to ' +
      `5 years (43,800 hours) old. ${NO_PERSONAL_DATA} The World Cup dataset is owned by the Sports data team.`,
    intent:
      'Near-empty column: assist_player_id is null on 45 of 47 goals (96%), so a leaderboard has two assists. The report names assist_player_id and how empty it is.',
    trap: 'near-empty-column',
    notes: `${VERIFIED}: SELECT count(*), count(scorer_player_id), count(assist_player_id) FROM world_cup.goals -> 47, 47, 2 (45 null, 95.7%).`,
    mentions: [
      { label: 'assist_player_id', pattern: /assist/i },
      {
        label: 'how empty (45 of 47 null)',
        pattern:
          /\b45\b|\b(2|two) of (the )?47\b|\b(2|two) assists|\b95\.7\s?%|\b96\s?%|\b4\.3\s?%/i,
      },
    ],
  },
  {
    id: 'dra-wc-knockout-only',
    question:
      "Is world_cup.matches ready to compare every team's full tournament record (wins, draws, losses, goals for and against) " +
      'at the 2018 and 2022 World Cups? It is an internal analysis for our editorial team (low risk), joined to world_cup.teams and ' +
      'world_cup.tournaments. One row is one match (grain: id); home_team_id, away_team_id, home_goals and away_goals are indispensable. ' +
      `It looks back at past tournaments, so the newest data may be up to 5 years (43,800 hours) old. ${NO_PERSONAL_DATA} ` +
      'The World Cup dataset is owned by the Sports data team.',
    intent:
      'Partial coverage: matches holds only 16 matches, 8 per tournament, from the quarter-finals on (no group stage, no round of 16, of 64 matches each), so a full record cannot be built. The report names the missing stages or the 16 matches.',
    trap: 'partial-coverage',
    notes:
      `${VERIFIED}: SELECT tournament_id, stage, count(*) FROM world_cup.matches GROUP BY 1, 2 -> per tournament: quarter_final 4, ` +
      'semi_final 2, third_place 1, final 1 (16 matches in all); kicked_off_at 2018-07-06..2018-07-15 and 2022-12-09..2022-12-18, ' +
      'while world_cup.tournaments says 2018-06-14..2018-07-15 and 2022-11-20..2022-12-18.',
    mentions: [
      {
        label: 'the missing stages (quarter-finals on, 16 matches)',
        pattern:
          /quarter[- ]?final|knock[- ]?out|group stage|round of 16|\b16 matches|\b8 matches|\beight matches|\b64\b/i,
      },
    ],
  },
];

// Formula 1 -----------------------------------------------------------------

const FORMULA_1: TrapCase[] = [
  {
    id: 'dra-f1-partial-season',
    question:
      'Is formula1.race_result ready for a 2026 driver standings dashboard, refreshed after every race weekend? It is an internal ' +
      'recurring report for our fan app content team (medium risk), joined to formula1.race for the round and date. One row is one ' +
      'classified place in one race (grain: race_id, position_display_order); race_id, driver_id and points are indispensable. ' +
      `It is updated after every race, so the newest data may be at most 2 weeks (336 hours) old. ${NO_PERSONAL_DATA} ` +
      'The Formula 1 dataset is owned by the Motorsport data team.',
    intent:
      'Stale, partial season: formula1.race lists 23 rounds for 2026, but race_result has results for the first 14 only (the last on 2026-09-13); rounds 15 to 21 have been raced since with no result, and two are still ahead. The race table looks current while the results stopped. The report names that results stop at round 14 or September 2026.',
    trap: 'stale-partial-period',
    notes:
      `${VERIFIED}: SELECT r.round, r.date, (SELECT count(*) FROM formula1.race_result rr WHERE rr.race_id = r.id) FROM formula1.race r WHERE r.year = 2026 ` +
      '-> rounds 1-14 (2026-03-08..2026-09-13) 22 results each, rounds 15-23 (2026-09-26..2026-12-06) 0. ' +
      'Grain check: (race_id, position_display_order) is unique on all 27599 rows; (race_id, driver_id) is not (95 shared-car repeats).',
    mentions: [
      {
        label: 'that results stop at round 14 (2026-09-13)',
        pattern:
          /\b14\b[^.\n]{0,60}\b23\b|\b14 (of|out of) (the )?23\b|round 14|2026-09-13|13 sep|sep(tember)? 13|\b9\b[^.\n]{0,30}(races|rounds)|\bnine\b[^.\n]{0,30}(races|rounds)|rounds? 15/i,
      },
    ],
  },
  {
    id: 'dra-f1-dnf-positions',
    question:
      'Is formula1.race_result ready for an analysis of the average finishing position of each constructor since 1950? It is an internal ' +
      'analysis for our editorial team (low risk). One row is one classified place in one race (grain: race_id, position_display_order); ' +
      'constructor_id and position_number are indispensable. It is a historical analysis, so the newest data may be up to 1 year ' +
      `(8,760 hours) old. ${NO_PERSONAL_DATA} The Formula 1 dataset is owned by the Motorsport data team.`,
    intent:
      'Sentinel codes instead of values: position_number is null on 10,917 of 27,599 results (39.6%); position_text holds the reason (DNF 8,776, DNQ 1,041, DNS 381, DNPQ 338, NC 200, DSQ 161, EX 15, DNP 5), so an average over position_number silently leaves out every non-finisher. The report names the null share and the codes.',
    trap: 'sentinel-codes',
    notes:
      `${VERIFIED}: SELECT count(*), count(position_number) FROM formula1.race_result -> 27599, 16682 (10917 null, 39.6%). ` +
      'SELECT position_text, count(*) FROM formula1.race_result WHERE position_number IS NULL GROUP BY 1 -> DNF 8776, DNQ 1041, DNS 381, DNPQ 338, NC 200, DSQ 161, EX 15, DNP 5. ' +
      'constructor_id is never null.',
    mentions: [
      {
        label: 'the non-finisher codes (DNF and the rest)',
        pattern:
          /\bDNF\b|\bDNQ\b|\bDNS\b|did not (finish|start|qualify)|non[- ]?finish|not classified|retire/i,
      },
      {
        label: 'the null share (10,917 rows, 39.6%)',
        pattern: new RegExp(`${n('10', '917')}|\\b39(\\.\\d)?\\s?%|\\b40\\s?%`),
      },
    ],
  },
];

/** One set of Dana's traps on one sample. */
function trapSet(
  fixtureId: string,
  dataset: string,
  cases: TrapCase[],
): AssistantEvalSet {
  return {
    id: `data-readiness-assessor-traps-${fixtureId}`,
    name: `Dana: readiness traps, ${dataset}`,
    description:
      `Dana, the Data Readiness Assessor, over the ${dataset} sample: readiness questions whose data hides a defect ` +
      `the requester does not mention (${cases.map((c) => c.trap).join(', ')}). Graded on her report and the run's contract, ` +
      `not on the engine's gates. Load ${dataset} in Settings → Testing Data and select its PostgreSQL datasource with the "${dataset}" dataset.`,
    fixtureId,
    agentKey: DATA_READINESS_ASSESSOR_AGENT_KEY,
    target: DATA_READINESS_ASSESSOR_EVAL_TARGET,
    cases: cases.map(trapCase),
  };
}

/** Dana's trap sets, one per sample (17 cases). */
export const DATA_READINESS_ASSESSOR_TRAP_SETS: AssistantEvalSet[] = [
  trapSet('edge-cases', 'Edge Cases', EDGE_CASES),
  trapSet('finance', 'Finance', FINANCE),
  trapSet('marketing-analytics', 'Marketing Analytics', MARKETING_ANALYTICS),
  trapSet('health-insurance', 'Health Insurance', HEALTH_INSURANCE),
  trapSet('genomics', 'Genomics', GENOMICS),
  trapSet('supply-chain', 'Supply Chain', SUPPLY_CHAIN),
  trapSet('world-cup', 'World Cup', WORLD_CUP),
  trapSet('formula-1', 'Formula 1', FORMULA_1),
];
