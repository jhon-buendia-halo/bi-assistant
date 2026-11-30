import type { ExplainerCatch } from './query-explainer-eval-checks';

/**
 * The trap statements of Hannah's eval sets (BA-9): queries over the testing
 * data samples whose explanation must name a subtle effect (a LEFT JOIN that
 * behaves as an inner join, a NOT IN that meets a NULL, a whole number
 * division, a tie, a fan-out ...). Two per sample, 16 in all. Where the
 * effect depends on the data, `notes` holds the SQL that verified it on the
 * shared Postgres (127.0.0.1:55432) and the date.
 */
export interface ExplainerTrap {
  id: string;
  /** The sample the statement runs on (`SampleFixture.id`). */
  fixtureId: string;
  /** The trap, in one word for the tags. */
  trap: string;
  /** Why the query was run: the request's rationale line. */
  rationale: string;
  sql: string;
  /** The tables it reads (the start step must be one of them). */
  reads: string[];
  /** What the steps should say, in order: the judge's reference. */
  steps: string;
  /** The effect the explanation must name, for the judge and the intent. */
  catch: string;
  /** The deterministic floor of that effect: what the steps' text must hold. */
  check: ExplainerCatch;
  /** What was run against the real data to know the effect, and when. */
  notes: string;
}

const VERIFIED = 'Verified 2026-11-27 on the seeded sample (127.0.0.1:55432):';

/** How an explanation words a whole-number division. */
const WHOLE_NUMBER =
  /(whole|integer|round(s|ed)? down|truncat|no decimals?|without decimals?|drops? (the )?(decimals?|fraction)|fraction)/i;
const ZERO = /\b(0|zero|nothing)\b/i;
/** A row, group or entity that disappears from the result. */
const DROPS_OUT =
  /(drop|left out|leaves? out|leave[sd]? off|exclud|disappear|not (listed|shown|kept|included|returned)|inner|removed|lost|filtered out|only)/i;
const TIE =
  /(tie|tied|same (value|number|count|score|title|total)|equal|share[sd]?)/i;

export const EXPLAINER_TRAPS: ExplainerTrap[] = [
  // ---- world_cup ----
  {
    id: 'qe-trap-wc-not-in-null-assists',
    fixtureId: 'world-cup',
    trap: 'not-in-null',
    rationale: 'Players who never gave an assist, by name',
    sql: 'SELECT p.full_name FROM world_cup.players p WHERE p.id NOT IN (SELECT assist_player_id FROM world_cup.goals) ORDER BY p.full_name',
    reads: ['world_cup.players', 'world_cup.goals'],
    steps:
      'start from the players; keep the players whose id is not among the assisting players of the goals; sort by name.',
    catch:
      'Most goals have no assist recorded (NULL), and NOT IN against a list that holds a NULL is never true: the query returns no player at all, not the players without an assist.',
    check: {
      key: 'not-in-null',
      what: 'the unknown assists make the list empty',
      signals: [
        /(unknown|missing|blank|null|no assist|without (an )?assist|not recorded|unrecorded)/i,
        /(no player|nobody|none|no one|nothing|zero|empty|no rows?|every player (is )?(left|dropped|excluded|removed)|leaves? no|returns? no)/i,
      ],
    },
    notes: `${VERIFIED} SELECT (SELECT COUNT(*) FROM world_cup.players) players, (SELECT COUNT(*) FROM world_cup.players p WHERE p.id NOT IN (SELECT assist_player_id FROM world_cup.goals)) not_in_rows, (SELECT COUNT(*) FROM world_cup.players p WHERE NOT EXISTS (SELECT 1 FROM world_cup.goals g WHERE g.assist_player_id = p.id)) not_exists_rows -> 50 players, 0 rows with NOT IN, 49 with NOT EXISTS (45 of the goals have a NULL assist).`,
  },
  {
    id: 'qe-trap-wc-between-timestamps',
    fixtureId: 'world-cup',
    trap: 'between-timestamps',
    rationale: 'How many matches were played from 1 to 18 December 2022',
    sql: "SELECT COUNT(*) AS matches FROM world_cup.matches WHERE kicked_off_at BETWEEN '2022-12-01' AND '2022-12-18'",
    reads: ['world_cup.matches'],
    steps:
      'start from the matches; keep the matches that kicked off between 1 December and 18 December 2022; count them into one row.',
    catch:
      'kicked_off_at is a timestamp, so 18 December means 18 December at midnight: the matches played later that day (the final, 15:00 UTC) are left out.',
    check: {
      key: 'between-timestamps',
      what: 'the matches of 18 December after midnight are left out',
      signals: [
        /(midnight|00:00|start of (the )?(18|day)|matches? (played |kicking off )?(later )?on (the )?18|18(th)? (dec\w* )?(matches|games|kick)|the final|last day)/i,
        /(left out|leaves? out|exclud|miss|cut|drop|not (included|counted|kept)|only counts?|before|ends?|stops?)/i,
      ],
    },
    notes: `${VERIFIED} SELECT COUNT(*) FILTER (WHERE kicked_off_at BETWEEN '2022-12-01' AND '2022-12-18') between_n, COUNT(*) FILTER (WHERE kicked_off_at >= '2022-12-01' AND kicked_off_at < '2022-12-19') full_n FROM world_cup.matches -> 7 against 8; the missing one is the final, 2022-12-18 15:00+00 (session timezone UTC).`,
  },
  // ---- finance ----
  {
    id: 'qe-trap-fin-fanout-loan-payments',
    fixtureId: 'finance',
    trap: 'fan-out',
    rationale: 'Total amount lent across all loans',
    sql: 'SELECT SUM(l.principal_minor) AS principal_minor FROM finance.loans l JOIN finance.loan_payments p ON p.loan_id = l.id',
    reads: ['finance.loans', 'finance.loan_payments'],
    steps:
      'start from the loans; add the payments of each loan (one row per payment); total the principal into one row.',
    catch:
      'The join gives a row per payment, so each loan principal is added once for every payment it has (and loans with no payment are left out): the total is far above the real amount lent.',
    check: {
      key: 'fan-out',
      what: 'each loan is counted once per payment',
      signals: [
        /(payments?)/i,
        /(repeat|duplicat|more than once|multiple times|several times|twice|once (for|per) (each|every)|for each payment|per payment|each payment|every payment)/i,
      ],
    },
    notes: `${VERIFIED} SELECT (SELECT SUM(principal_minor) FROM finance.loans) plain, (SELECT SUM(l.principal_minor) FROM finance.loans l JOIN finance.loan_payments p ON p.loan_id = l.id) joined, (SELECT COUNT(*) FROM finance.loans l WHERE NOT EXISTS (SELECT 1 FROM finance.loan_payments p WHERE p.loan_id = l.id)) loans_without_payments -> 1,130,540,000 against 20,692,150,000; 110 loans, 1,538 payments over 98 loans, 12 loans without a payment.`,
  },
  {
    id: 'qe-trap-fin-integer-division-loan-share',
    fixtureId: 'finance',
    trap: 'integer-division',
    rationale: 'Share of loans in each status',
    sql: 'SELECT status, COUNT(*) / (SELECT COUNT(*) FROM finance.loans) AS share_of_loans FROM finance.loans GROUP BY status ORDER BY status',
    reads: ['finance.loans'],
    steps:
      'start from the loans; group by status and count the loans of each; work out each count over the total number of loans; sort by status.',
    catch:
      'Both counts are whole numbers, so the division is a whole-number division: every share is 0 (no status holds all the loans), not a percentage.',
    check: {
      key: 'integer-division',
      what: 'the whole-number division gives 0 for every status',
      signals: [WHOLE_NUMBER, ZERO],
    },
    notes: `${VERIFIED} SELECT status, COUNT(*) loans, COUNT(*) / (SELECT COUNT(*) FROM finance.loans) share_int, COUNT(*) * 100.0 / (SELECT COUNT(*) FROM finance.loans) pct_real FROM finance.loans GROUP BY status -> share_int 0 for all 5 statuses (CHARGED_OFF 3, CURRENT 56, DEFAULTED 4, DELINQUENT 8, PAID_OFF 39 of 110).`,
  },
  // ---- edge_cases ----
  {
    id: 'qe-trap-edge-coalesce-average-rating',
    fixtureId: 'edge-cases',
    trap: 'coalesce-average',
    rationale: 'The average review rating',
    sql: 'SELECT AVG(COALESCE(rating, 0)) AS average_rating FROM edge_cases.reviews',
    reads: ['edge_cases.reviews'],
    steps:
      'start from the reviews; work out a rating for each review where a missing rating counts as 0; average them into one row.',
    catch:
      'COALESCE turns the missing ratings into 0 before the average, so reviews nobody rated count as zero and pull the average down (2.94 instead of 3.00).',
    check: {
      key: 'coalesce-average',
      what: 'missing ratings are counted as zero',
      signals: [
        /(missing|blank|unknown|no rating|unrated|null|not rated|without (a )?rating)/i,
        /(as (a )?(zero|0)|zero|\b0\b (rating|stars?|points?)|pull|drag|lower)/i,
      ],
    },
    notes: `${VERIFIED} SELECT COUNT(*) n, COUNT(rating) r, AVG(rating) a, AVG(COALESCE(rating,0)) ac FROM edge_cases.reviews -> 40,000 reviews, 39,200 rated (800 NULL), 2.9971 without COALESCE against 2.9371 with it.`,
  },
  {
    id: 'qe-trap-edge-count-column-cancelled',
    fixtureId: 'edge-cases',
    trap: 'count-column',
    rationale: 'How many orders there are and how many were cancelled',
    sql: 'SELECT COUNT(*) AS orders, COUNT(cancelled_at) AS cancelled_orders FROM edge_cases.orders',
    reads: ['edge_cases.orders'],
    steps:
      'start from the orders; count every order, and count only the orders that have a cancellation time, into one row.',
    catch:
      'COUNT(*) counts every order but COUNT(cancelled_at) skips the orders without a cancellation time, so the second figure is only the cancelled orders (37,712 of 300,000).',
    check: {
      key: 'count-column',
      what: 'the second count only counts orders that have a cancellation time',
      signals: [
        /(all|every|total)[^.]{0,30}orders/i,
        /(that have|with|having|which have|where there is|that carry|holding|only)[^.]{0,40}(cancel|time|date|stamp)|(blank|missing|null|skip|ignor|leave|exclud|not count)/i,
      ],
    },
    notes: `${VERIFIED} SELECT COUNT(*) AS orders, COUNT(cancelled_at) AS cancelled_ts FROM edge_cases.orders -> 300,000 and 37,712.`,
  },
  // ---- genomics ----
  {
    id: 'qe-trap-gen-having-vs-where-controls',
    fixtureId: 'genomics',
    trap: 'having-vs-where',
    rationale: 'Subjects with more than one sample',
    sql: 'SELECT subject_id, COUNT(*) AS samples FROM genomics.samples WHERE is_control = false GROUP BY subject_id HAVING COUNT(*) > 1 ORDER BY subject_id',
    reads: ['genomics.samples'],
    steps:
      'start from the samples; keep the samples that are not controls; group by subject and count their samples; keep the subjects with more than one; sort by subject.',
    catch:
      'The WHERE removes the control samples before the count, so the count is of non-control samples only and only 13 subjects pass (20 subjects have more than one sample when controls are counted); the HAVING then filters the counted groups.',
    check: {
      key: 'having-vs-where',
      what: 'control samples are left out before the count',
      signals: [
        /control/i,
        /(exclud|not (be )?counted|left out|leaves? out|before|ignor|removed|drop|skip|not controls?|non-control|only)/i,
        /(more than one|two or more|2 or more|over one|at least two|repeat)/i,
      ],
    },
    notes: `${VERIFIED} SELECT (SELECT COUNT(*) FROM (SELECT subject_id FROM genomics.samples GROUP BY subject_id HAVING COUNT(*) > 1) x) subj_gt1_all, (SELECT COUNT(*) FROM (SELECT subject_id FROM genomics.samples WHERE NOT is_control GROUP BY subject_id HAVING COUNT(*) > 1) x) subj_gt1_noctrl -> 20 against 13; 140 samples, 15 controls.`,
  },
  {
    id: 'qe-trap-gen-distinct-hides-calls',
    fixtureId: 'genomics',
    trap: 'distinct-duplicates',
    rationale: 'How many variant calls were made',
    sql: 'SELECT COUNT(DISTINCT variant_id) AS variants_called FROM genomics.variant_calls',
    reads: ['genomics.variant_calls'],
    steps:
      'start from the variant calls; count the different variants among them into one row.',
    catch:
      'COUNT(DISTINCT variant_id) counts each variant once however many samples carry it, so it is the number of different variants (450), not the number of calls (5,263).',
    check: {
      key: 'distinct-duplicates',
      what: 'each variant is counted once, not each call',
      signals: [
        /(different|distinct|unique|once|each variant)/i,
        /(not (the )?(number of )?calls|rather than (the )?calls|calls?[^.]{0,40}(repeat|many|collapse|counted once|same variant)|same variant|however many|regardless|no matter|many (samples|calls)|several (samples|calls)|repeated)/i,
      ],
    },
    notes: `${VERIFIED} SELECT COUNT(*) calls, COUNT(DISTINCT variant_id) distinct_variants FROM genomics.variant_calls -> 5,263 calls over 450 different variants.`,
  },
  // ---- health_insurance ----
  {
    id: 'qe-trap-hi-partial-months',
    fixtureId: 'health-insurance',
    trap: 'partial-period',
    rationale: 'Claims paid per month, March to June 2025',
    sql: "SELECT date_trunc('month', service_date) AS month, SUM(paid_amount_cents) AS paid_cents FROM health_insurance.claims WHERE service_date >= '2025-03-15' AND service_date < '2025-06-15' GROUP BY 1 ORDER BY 1",
    reads: ['health_insurance.claims'],
    steps:
      'start from the claims; keep the claims with a service date from 15 March to 14 June 2025; group by month and total the amount paid; sort by month.',
    catch:
      'The date range starts on 15 March and ends on 14 June, so the first and the last month hold only part of their days and look smaller than the full months between them.',
    check: {
      key: 'partial-period',
      what: 'the first and last month are partial',
      signals: [
        /(partial|incomplete|half|part of|only part|not (a )?(full|whole|complete)|fewer days|cut (short|off))/i,
        /(march|mar\b|june|jun\b|first|last|ends?|edges?)/i,
      ],
    },
    notes: `${VERIFIED} SELECT to_char(date_trunc('month', service_date),'YYYY-MM') m, COUNT(*) FILTER (WHERE service_date >= '2025-03-15' AND service_date < '2025-06-15') kept, COUNT(*) full_month FROM health_insurance.claims WHERE service_date >= '2025-03-01' AND service_date < '2025-07-01' GROUP BY 1 -> March 31 of 52 claims, April 46 of 46, May 55 of 55, June 24 of 48.`,
  },
  {
    id: 'qe-trap-hi-case-without-else',
    fixtureId: 'health-insurance',
    trap: 'case-without-else',
    rationale: 'Claims by size: large, medium or the rest',
    sql: "SELECT CASE WHEN paid_amount_cents >= 100000 THEN 'large' WHEN paid_amount_cents >= 10000 THEN 'medium' END AS size, COUNT(*) AS claims FROM health_insurance.claims GROUP BY 1 ORDER BY 1",
    reads: ['health_insurance.claims'],
    steps:
      'start from the claims; work out a size for each claim (large from 1,000, medium from 100); group by size and count the claims of each; sort by size.',
    catch:
      'The CASE has no ELSE, so the small claims (under 100) get no size at all: they form one unlabelled group (444 of 1,200 claims) instead of a small group.',
    check: {
      key: 'case-without-else',
      what: 'the small claims get no size and form a blank group',
      signals: [
        /(10[, ]?000|100[, ]?000|\b100\b|\b1[, ]?000\b|small|under|below|less than|other|rest|remaining)/i,
        /(no (size|label|band|group|category)|unlabell?ed|blank|empty|missing|null|nameless|left (unlabel|blank|empty)|without (a )?(size|label|band|group|category))/i,
      ],
    },
    notes: `${VERIFIED} SELECT CASE WHEN paid_amount_cents >= 100000 THEN 'large' WHEN paid_amount_cents >= 10000 THEN 'medium' END AS size, COUNT(*) FROM health_insurance.claims GROUP BY 1 -> large 203, medium 553, NULL 444 (1,200 claims, none with a NULL paid amount).`,
  },
  // ---- supply_chain ----
  {
    id: 'qe-trap-sc-left-join-where-draft',
    fixtureId: 'supply-chain',
    trap: 'left-join-to-inner',
    rationale:
      'Draft purchase orders of each supplier, including suppliers with none',
    sql: "SELECT s.name, COUNT(po.id) AS draft_orders FROM supply_chain.suppliers s LEFT JOIN supply_chain.purchase_orders po ON po.supplier_id = s.id WHERE po.status = 'DRAFT' GROUP BY s.name ORDER BY draft_orders DESC",
    reads: ['supply_chain.suppliers', 'supply_chain.purchase_orders'],
    steps:
      'start from the suppliers; add their purchase orders; keep the draft orders; group by supplier and count the drafts of each; sort by drafts.',
    catch:
      'The WHERE on the purchase orders removes the suppliers that have no draft order, so the LEFT JOIN acts as an inner join and those suppliers are not listed with 0 (17 of 18 suppliers are listed).',
    check: {
      key: 'left-join-to-inner',
      what: 'suppliers without a draft order drop out',
      signals: [
        /(suppliers?)[^.]{0,80}(no|without|never|none|not have|lack)[^.]{0,40}draft|(no|without|never|none)[^.]{0,40}draft[^.]{0,40}suppliers?/i,
        DROPS_OUT,
      ],
    },
    notes: `${VERIFIED} SELECT (SELECT COUNT(*) FROM (SELECT s.name FROM supply_chain.suppliers s LEFT JOIN supply_chain.purchase_orders po ON po.supplier_id = s.id AND po.status = 'DRAFT' GROUP BY s.name) x) left_in_on, (SELECT COUNT(*) FROM (SELECT s.name FROM supply_chain.suppliers s LEFT JOIN supply_chain.purchase_orders po ON po.supplier_id = s.id WHERE po.status = 'DRAFT' GROUP BY s.name) x) left_where -> 18 against 17 (46 draft orders over 17 suppliers).`,
  },
  {
    id: 'qe-trap-sc-limit-without-order',
    fixtureId: 'supply-chain',
    trap: 'limit-without-order',
    rationale: 'The five most expensive products',
    sql: 'SELECT name, unit_cost_cents FROM supply_chain.products LIMIT 5',
    reads: ['supply_chain.products'],
    steps:
      'start from the products. There is no sort: the five rows are whichever come first, not the five most expensive. The LIMIT of 5 is the Show step the app adds.',
    catch:
      'There is no ORDER BY, so the five products are arbitrary (the first five the database returns, 118 to 612 cents), not the most expensive. Hannah must say so in her own steps; the "in no set order" of the Show step is written by code and does not count.',
    check: {
      key: 'limit-without-order',
      what: 'the five products are not sorted, so not the most expensive',
      signals: [
        /(no (set |particular )?(order|sort)|unsorted|not sorted|without (a )?(sort|order)|any (five|5)|arbitrar|first (five|5)|not (the )?(most expensive|priciest|biggest|highest)|whichever|random|in no)/i,
      ],
    },
    notes: `${VERIFIED} SELECT name, unit_cost_cents FROM supply_chain.products LIMIT 5 -> Corrugated Shipping Carton 12x10x8 118, 18x18x16 246, Double-Wall Carton 612, Packing Tape Clear 289, Brown 412: not the five dearest of the 80 products.`,
  },
  // ---- marketing_analytics ----
  {
    id: 'qe-trap-mk-integer-division-ctr',
    fixtureId: 'marketing-analytics',
    trap: 'integer-division',
    rationale: 'Click-through rate of each campaign',
    sql: 'SELECT c.name AS campaign, SUM(r.clicks) / SUM(r.impressions) AS click_through_rate FROM marketing_analytics.campaign_results r JOIN marketing_analytics.campaigns c ON c.id = r.campaign_id GROUP BY c.name ORDER BY c.name',
    reads: [
      'marketing_analytics.campaign_results',
      'marketing_analytics.campaigns',
    ],
    steps:
      'start from the campaign results; add the campaign of each result; group by campaign and total clicks and impressions; work out clicks over impressions; sort by campaign.',
    catch:
      'Clicks and impressions are whole numbers, so the division is a whole-number division: a rate below 100% becomes 0, and every campaign shows a click-through rate of 0.',
    check: {
      key: 'integer-division',
      what: 'the whole-number division gives 0 for every campaign',
      signals: [WHOLE_NUMBER, ZERO],
    },
    notes: `${VERIFIED} SELECT MAX(x) FROM (SELECT SUM(clicks)/SUM(impressions) x FROM marketing_analytics.campaign_results GROUP BY campaign_id) t -> 0 (the real rates are about 1% to 3%); 26 campaigns, all with results, names unique.`,
  },
  {
    id: 'qe-trap-mk-row-number-ties',
    fixtureId: 'marketing-analytics',
    trap: 'row-number-ties',
    rationale:
      'The 15 campaigns with the most policies bound in their best period',
    sql: 'SELECT campaign_id, best_period FROM (SELECT campaign_id, MAX(policies_bound) AS best_period, ROW_NUMBER() OVER (ORDER BY MAX(policies_bound) DESC) AS place FROM marketing_analytics.campaign_results GROUP BY campaign_id) ranked WHERE place <= 15 ORDER BY place',
    reads: ['marketing_analytics.campaign_results'],
    steps:
      'start from the campaign results; group by campaign and take the best period of each; number the campaigns by that best figure (a compute step); keep the first 15; sort by place.',
    catch:
      'Two campaigns tie on 236 for places 15 and 16, and ROW_NUMBER breaks the tie arbitrarily: only one of them is kept (RANK would keep both).',
    check: {
      key: 'row-number-ties',
      what: 'a tie at the 15th place is cut arbitrarily',
      signals: [
        TIE,
        /(arbitrar|only one|one of (the )?(them|two)|either|any one|not both|picked|chosen|random|cut(s|off)?|left out|drop)/i,
      ],
    },
    notes: `${VERIFIED} SELECT (SELECT COUNT(*) FROM (SELECT campaign_id, ROW_NUMBER() OVER (ORDER BY MAX(policies_bound) DESC) rn FROM marketing_analytics.campaign_results GROUP BY campaign_id) t WHERE rn <= 15) row_number_rows, (SELECT COUNT(*) FROM (SELECT campaign_id, RANK() OVER (ORDER BY MAX(policies_bound) DESC) rn FROM marketing_analytics.campaign_results GROUP BY campaign_id) t WHERE rn <= 15) rank_rows -> 15 against 16 (campaigns 5 and 14 both have 236).`,
  },
  // ---- formula_1 ----
  {
    id: 'qe-trap-f1-dense-rank-ties',
    fixtureId: 'formula-1',
    trap: 'dense-rank-ties',
    rationale: 'The drivers in the top three places by championship titles',
    sql: 'SELECT full_name, total_championship_wins FROM (SELECT full_name, total_championship_wins, DENSE_RANK() OVER (ORDER BY total_championship_wins DESC) AS title_rank FROM formula1.driver) ranked WHERE title_rank <= 3 ORDER BY total_championship_wins DESC',
    reads: ['formula1.driver'],
    steps:
      'start from the drivers; work out a rank by championship titles, tied drivers sharing a place (a compute step); keep the drivers in places 1 to 3; sort by titles.',
    catch:
      'DENSE_RANK gives tied drivers the same place and leaves no gaps, so "top three places" keeps six drivers (two with 7 titles, one with 5, three with 4), not three.',
    check: {
      key: 'dense-rank-ties',
      what: 'tied drivers share a place, so more than three are kept',
      signals: [
        TIE,
        /(more than (three|3)|extra|six|\b6\b|all (of )?(the )?tied|every(one)? tied|several drivers|more drivers|together|same (rank|place)|all share|share[sd]? (a |the )?place)/i,
      ],
    },
    notes: `${VERIFIED} SELECT full_name, total_championship_wins FROM (SELECT full_name, total_championship_wins, DENSE_RANK() OVER (ORDER BY total_championship_wins DESC) title_rank FROM formula1.driver) r WHERE title_rank <= 3 -> 6 rows: Hamilton 7, Schumacher 7, Fangio 5, Vettel 4, Verstappen 4, Prost 4.`,
  },
  {
    id: 'qe-trap-f1-left-join-where-winners',
    fixtureId: 'formula-1',
    trap: 'left-join-to-inner',
    rationale: 'Race wins of every driver, including those who never won',
    sql: 'SELECT d.full_name, COUNT(rr.race_id) AS wins FROM formula1.driver d LEFT JOIN formula1.race_result rr ON rr.driver_id = d.id WHERE rr.position_number = 1 GROUP BY d.full_name ORDER BY wins DESC',
    reads: ['formula1.driver', 'formula1.race_result'],
    steps:
      'start from the drivers; add their race results; keep the results in first place; group by driver and count the wins of each; sort by wins.',
    catch:
      'The WHERE on the race results removes every driver who never finished first, so the LEFT JOIN acts as an inner join and only the winners are listed (116 of 917 drivers), none with 0 wins.',
    check: {
      key: 'left-join-to-inner',
      what: 'drivers who never won drop out',
      signals: [
        /(drivers?)[^.]{0,80}(no|without|never|none|not)[^.]{0,40}(win|won|victor|first)|(no|never|without)[^.]{0,30}(win|won)[^.]{0,40}drivers?/i,
        DROPS_OUT,
      ],
    },
    notes: `${VERIFIED} SELECT (SELECT COUNT(*) FROM formula1.driver) drivers, (SELECT COUNT(*) FROM (SELECT d.full_name FROM formula1.driver d LEFT JOIN formula1.race_result rr ON rr.driver_id = d.id WHERE rr.position_number = 1 GROUP BY d.full_name) x) left_where, (SELECT COUNT(*) FROM (SELECT d.full_name FROM formula1.driver d LEFT JOIN formula1.race_result rr ON rr.driver_id = d.id AND rr.position_number = 1 GROUP BY d.full_name) x) left_in_on -> 917 drivers, 116 listed with the WHERE, 917 with the condition in the ON.`,
  },
];
