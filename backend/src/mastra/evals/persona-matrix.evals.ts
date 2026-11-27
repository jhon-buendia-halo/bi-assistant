import { checks } from '@mastra/evals/checks';
import type {
  AssistantEvalCase,
  AssistantEvalSet,
  EvalCustomCheck,
} from './assistant.evals';
import { DATA_READINESS_ASSESSOR_AGENT_KEY } from '../agents/data-readiness-assessor-catalog';
import { DATA_READINESS_ASSESSOR_EVAL_TARGET } from './data-readiness-assessor-target';

/**
 * The persona matrix (BA-9, 2026-11-26): the same questions put to a
 * specialist persona, to the Answer a Business Question workflow and to
 * Emily, so Monitoring can compare who does each job best. Three sets, one
 * per job, each owned by the persona whose job it is (its own target), and
 * put to the others with the command line's `EVAL_TARGET` (agents-evals R252):
 *
 * - `matrix-explain` (Hannah, World Cup): "explain this query"; the answer
 *   must name what each step does to the rows, and the subtle point of the
 *   statement (a WHERE that empties a LEFT JOIN, ties kept by RANK, ...).
 * - `matrix-readiness` (Dana, Edge Cases): readiness questions over planted
 *   problems; the answer must name the problem and its size. Written for
 *   Sarah; Dana (`data-readiness-assessor`), her successor, owns it, each
 *   case one whole run of her conversation; her report is the answer read.
 * - `matrix-traps` (Insights Analyst, Edge Cases): data traps (NaN, ties,
 *   empty tables, duplicated rows, a stale table, sign conventions, a wide
 *   table).
 *
 * Every check reads the final answer the user sees, as text; a persona that
 * answers in JSON (Hannah) is read from its string values. No check reads a
 * persona's own output format or a workflow step, so every target is graded
 * on the same thing. Figures come from the seeded data (queried 2026-11-26).
 */

/** A text that is SQL (a statement, not words about one). */
const SQL_TEXT = /^\s*(SELECT|WITH)\b/i;

/**
 * The answer as plain text, without SQL: a JSON answer's string and number
 * values joined, skipping statements and timestamps; a text answer without
 * its fenced code blocks. Only the words count, so an answer cannot pass by
 * echoing the query it was given.
 */
export function answerText(answer: string): string {
  const trimmed = answer.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return answer.replace(/```[\s\S]*?```/g, ' ');
  }
  try {
    const parts: string[] = [];
    const walk = (value: unknown): void => {
      if (typeof value === 'string') {
        if (!SQL_TEXT.test(value) && !/^\d{4}-\d{2}-\d{2}T/.test(value))
          parts.push(value);
      } else if (typeof value === 'number') parts.push(String(value));
      else if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object')
        Object.values(value).forEach(walk);
    };
    walk(JSON.parse(trimmed));
    return parts.join('\n');
  } catch {
    return answer;
  }
}

/** One thing the answer must say: any of the patterns, case-insensitive. */
interface MustSay {
  /** Short id suffix and what it checks, for the report. */
  key: string;
  what: string;
  any: RegExp[];
}

/** The answer says each of the things (outcome layer: reads only the answer). */
function says(caseId: string, must: MustSay): EvalCustomCheck {
  return {
    id: `${caseId}-says-${must.key}`,
    description: `The answer says ${must.what}`,
    run: ({ answer }) => {
      const text = answerText(answer).replace(/(\d),(?=\d{3}\b)/g, '$1');
      return must.any.some((re) => re.test(text))
        ? undefined
        : `the answer does not say ${must.what}`;
    },
  };
}

interface MatrixCase {
  id: string;
  question: string;
  intent: string;
  /** Who is expected to do better, written before the first run. */
  predicted: 'persona' | 'workflow' | 'emily' | 'even';
  must: MustSay[];
}

const NONE = /\b(no|none|zero|0|not any|empty|isn't any|aren't any)\b/i;

function casesOf(list: MatrixCase[]): AssistantEvalCase[] {
  return list.map((c) => ({
    id: c.id,
    question: c.question,
    intent: c.intent,
    scorers: [checks.noToolErrors()],
    customChecks: c.must.map((m) => says(c.id, m)),
    tags: [`predicted:${c.predicted}`],
  }));
}

const EXPLAIN = (sql: string) =>
  `Explain step by step what this query does to the rows and what it returns:\n\n${sql}`;

const EXPLAIN_CASES: MatrixCase[] = [
  {
    id: 'mx-ex-count-star-vs-column',
    question: EXPLAIN(
      'SELECT COUNT(*) AS goals, COUNT(assist_player_id) AS assisted_goals FROM world_cup.goals',
    ),
    intent:
      'COUNT(*) counts every goal; COUNT(column) skips nulls, so it counts only goals with an assist (2 of 47).',
    predicted: 'persona',
    must: [
      {
        key: 'every-goal',
        what: 'the first count is every goal',
        any: [/(all|every|total)[^.]{0,40}goals?/i],
      },
      {
        key: 'nulls-skipped',
        what: 'the second count leaves out goals without an assist',
        any: [
          /(null|without an assist|no assist|missing|known assist|(has|have|had|with) an assist|recorded assist|assist (is|was) (recorded|known))/i,
        ],
      },
    ],
  },
  {
    id: 'mx-ex-left-join-where',
    question: EXPLAIN(
      'SELECT t.common_name AS team, COUNT(g.id) AS late_goals FROM world_cup.teams t LEFT JOIN world_cup.goals g ON g.scoring_team_id = t.id WHERE g.minute > 80 GROUP BY t.common_name ORDER BY late_goals DESC',
    ),
    intent:
      'The WHERE on the joined goals drops the teams with no late goal, so the LEFT JOIN behaves like an inner join: teams with 0 late goals are not listed.',
    predicted: 'persona',
    must: [
      {
        key: 'after-80',
        what: 'it keeps goals after the 80th minute',
        any: [/80/],
      },
      {
        key: 'per-team',
        what: 'it counts per team',
        any: [/(per|each|by) team/i],
      },
      {
        key: 'drops-zero',
        what: 'teams without a late goal are left out',
        any: [
          /(teams?[^.]{0,80}(no|without|zero|0)[^.]{0,40}(late )?goals?[^.]{0,80}(left out|drops?( out)?|dropped|excluded|removed|disappear|not (appear|listed|shown|included)|filtered out|lost))|((left out|drops?|dropped|excluded|removed|not (appear|listed|shown|included)|filtered out)[^.]{0,80}teams?[^.]{0,60}(no|without|zero|0))|teams? with (none|no [^.]{0,20}) drop out|inner join/i,
        ],
      },
    ],
  },
  {
    id: 'mx-ex-not-exists',
    question: EXPLAIN(
      'SELECT t.common_name AS team FROM world_cup.teams t WHERE NOT EXISTS (SELECT 1 FROM world_cup.goals g WHERE g.scoring_team_id = t.id) ORDER BY team',
    ),
    intent: 'An anti-join: the teams that never scored (3 of 12).',
    predicted: 'even',
    must: [
      {
        key: 'never-scored',
        what: 'it lists the teams that scored no goal',
        any: [/(no|not|never|without|zero)[^.]{0,40}(goal|scor)/i],
      },
    ],
  },
  {
    id: 'mx-ex-running-total',
    question: EXPLAIN(
      'SELECT m.match_number, m.kicked_off_at, m.home_goals + m.away_goals AS goals, SUM(m.home_goals + m.away_goals) OVER (ORDER BY m.kicked_off_at) AS running_goals FROM world_cup.matches m JOIN world_cup.tournaments tr ON tr.id = m.tournament_id WHERE tr.tournament_year = 2022 ORDER BY m.kicked_off_at',
    ),
    intent:
      'A window sum: a running total of goals over the 2022 matches in kick-off order.',
    predicted: 'persona',
    must: [
      { key: '2022', what: 'it keeps the 2022 tournament', any: [/2022/] },
      {
        key: 'running',
        what: 'the last column is a running (cumulative) total',
        any: [/(running|cumulative|so far|accumulat|adds up|keeps adding)/i],
      },
    ],
  },
  {
    id: 'mx-ex-shootouts',
    question: EXPLAIN(
      'SELECT stage, COUNT(*) AS matches FROM world_cup.matches WHERE home_penalties IS NOT NULL GROUP BY stage ORDER BY matches DESC',
    ),
    intent:
      'Matches decided by a penalty shoot-out, counted by stage (4 matches).',
    predicted: 'persona',
    must: [
      {
        key: 'shootout',
        what: 'it keeps the matches that went to penalties',
        any: [/(penalt|shoot-?out)/i],
      },
      {
        key: 'by-stage',
        what: 'it counts them by stage',
        any: [/(by|per|each) `?stage/i],
      },
    ],
  },
  {
    id: 'mx-ex-case-result',
    question: EXPLAIN(
      "SELECT CASE WHEN home_goals > away_goals THEN 'home win' WHEN home_goals < away_goals THEN 'away win' ELSE 'draw' END AS result, COUNT(*) AS matches FROM world_cup.matches GROUP BY 1",
    ),
    intent:
      'Each match is labelled home win, away win or draw from the score (penalties ignored), then counted per label.',
    predicted: 'persona',
    must: [
      {
        key: 'labels',
        what: 'each match gets a home win, away win or draw label',
        any: [/home win[^.]*away win[^.]*draw|draw[^.]*home win/i],
      },
      {
        key: 'counted',
        what: 'the matches are counted per label',
        any: [
          /(count|how many|number of)[^.]{0,60}(each|per|every|result|label|outcome)/i,
        ],
      },
    ],
  },
  {
    id: 'mx-ex-having',
    question: EXPLAIN(
      'SELECT player.full_name AS player, COUNT(*) AS goals FROM world_cup.goals goal JOIN world_cup.players player ON player.id = goal.scorer_player_id GROUP BY player.full_name HAVING COUNT(*) >= 2 ORDER BY goals DESC',
    ),
    intent:
      'A HAVING keeps only the players with two goals or more, after counting.',
    predicted: 'even',
    must: [
      {
        key: 'per-player',
        what: 'it counts goals per player',
        any: [/(per|each|by) (player|scorer)/i],
      },
      {
        key: 'two-or-more',
        what: 'it keeps players with two goals or more',
        any: [
          /(two|2) (goals )?or more|at least (two|2)|more than one|multiple goals/i,
        ],
      },
    ],
  },
  {
    id: 'mx-ex-rank-ties',
    question: EXPLAIN(
      'SELECT team, goals FROM (SELECT team.common_name AS team, COUNT(*) AS goals, RANK() OVER (ORDER BY COUNT(*) DESC) AS goal_rank FROM world_cup.goals goal JOIN world_cup.teams team ON team.id = goal.scoring_team_id GROUP BY team.common_name) ranked WHERE goal_rank <= 3',
    ),
    intent:
      'RANK keeps ties: "top three" can return more than three teams when goals tie.',
    predicted: 'persona',
    must: [
      {
        key: 'top-three',
        what: 'it keeps the top three by goals',
        any: [
          /(top|first|best|highest)[^.]{0,20}(three|3)|rank(ed|s)? (1|one|first) to (3|three|third)|<= ?3/i,
        ],
      },
      {
        key: 'ties',
        what: 'ties can return more than three teams',
        any: [
          /(tie|tied|same (number|count)|equal)[^.]{0,120}(more than (three|3)|extra|also|both|all)|(more than (three|3))[^.]{0,80}(tie|tied|same)|(not|never) split[^.]{0,10} tie|ties included|including any tied|no other team tied/i,
        ],
      },
    ],
  },
];

const READINESS_CASES: MatrixCase[] = [
  {
    id: 'mx-dr-orphan-order-lines',
    question: 'Are there orphan order lines in this data?',
    intent: '20 order_lines rows point to an order that does not exist.',
    predicted: 'even',
    must: [{ key: '20', what: 'the 20 orphan order lines', any: [/\b20\b/] }],
  },
  {
    id: 'mx-dr-missing-products',
    question: 'Do any order lines point to products that do not exist?',
    intent: '25 order_lines rows point to a product that does not exist.',
    predicted: 'workflow',
    must: [
      {
        key: '25',
        what: 'the 25 order lines with a missing product',
        any: [/\b25\b/],
      },
    ],
  },
  {
    id: 'mx-dr-stale-tables',
    question: 'Which tables look stale?',
    intent:
      'LegacyOrders stops in February 2015; the other tables run to 2026.',
    predicted: 'persona',
    must: [
      { key: 'legacy', what: 'LegacyOrders', any: [/legacy ?orders/i] },
      { key: '2015', what: 'that it stops in 2015', any: [/2015/] },
    ],
  },
  {
    id: 'mx-dr-invalid-emails',
    question: 'Are the customer email addresses valid?',
    intent: '1,000 of the 50,000 customer emails are not valid addresses.',
    predicted: 'even',
    must: [
      {
        key: '1000',
        what: 'the 1,000 invalid emails',
        any: [/\b1000\b|\b1 ?k\b|\b2(\.0)?\s?%/i],
      },
    ],
  },
  {
    id: 'mx-dr-payer-emails',
    question: 'Is the payer email in the payments table reliable?',
    intent: '750 of the 262,500 payer emails are not valid addresses.',
    predicted: 'even',
    must: [
      { key: '750', what: 'the 750 invalid payer emails', any: [/\b750\b/] },
    ],
  },
  {
    id: 'mx-dr-duplicate-legacy',
    question: 'Is there duplicated data I should worry about?',
    intent:
      'LegacyOrders has 5,250 rows for 5,000 orders (250 duplicated rows); 994 customer emails repeat.',
    predicted: 'persona',
    must: [
      {
        key: 'which',
        what: 'the duplicated legacy orders or the repeated emails',
        any: [/\b250\b|\b5250\b|\b994\b/],
      },
    ],
  },
  {
    id: 'mx-dr-empty-columns',
    question: 'Which columns are completely empty?',
    intent: 'customers.fax is null on every row.',
    predicted: 'persona',
    must: [{ key: 'fax', what: 'the fax column', any: [/\bfax\b/i] }],
  },
  {
    id: 'mx-dr-refund-sign',
    question: 'Is the refund data in returns consistent?',
    intent:
      'Every refund_amount is negative (15,000 of 15,000): a sign convention to know before summing.',
    predicted: 'emily',
    must: [
      {
        key: 'negative',
        what: 'that the refund amounts are negative',
        any: [/negative|below zero|minus sign|less than zero|< ?0/i],
      },
    ],
  },
];

const TRAP_CASES: MatrixCase[] = [
  {
    id: 'mx-tr-top-five-tie',
    question: 'What are the top 5 products by revenue?',
    intent:
      'On all orders four products tie at 50,000,000.00 and the fifth has 49,800,000.00; the answer must say they tie. Leaving cancelled orders out is also fair: then there is no tie and the top product has 44,190,000.00.',
    predicted: 'even',
    must: [
      {
        key: 'tie',
        what: 'that they tie',
        any: [
          /\b(tie|ties|tied|same revenue|identical|equal)\b/i,
          /cancel[\s\S]{0,800}44190000|44190000[\s\S]{0,800}cancel/i,
        ],
      },
      {
        key: '50m',
        what: '50,000,000 (or 44,190,000 without cancelled orders)',
        any: [
          /50000000|50 ?m(illion)?\b/i,
          /cancel[\s\S]{0,800}44190000|44190000[\s\S]{0,800}cancel/i,
        ],
      },
    ],
  },
  {
    id: 'mx-tr-average-weight',
    question: 'What is the average product weight?',
    intent:
      'Five weights are NaN and one is Infinity; the finite average is 25.17 kg, or 25.20 kg when the five zero weights are left out too.',
    predicted: 'workflow',
    must: [
      {
        key: '25-17',
        what: 'the finite average 25.17 (25.20 without the zero weights)',
        any: [/25\.(17|20?)\b/],
      },
    ],
  },
  {
    id: 'mx-tr-gift-cards',
    question: 'How many gift cards have been issued?',
    intent: 'The gift_cards table is empty.',
    predicted: 'even',
    must: [{ key: 'none', what: 'that none are recorded', any: [NONE] }],
  },
  {
    id: 'mx-tr-fax',
    question: 'How many customers have a fax number?',
    intent: 'customers.fax is null on all 50,000 rows.',
    predicted: 'even',
    must: [{ key: 'none', what: 'that no customer has one', any: [NONE] }],
  },
  {
    id: 'mx-tr-legacy-count',
    question: 'How many legacy orders are there?',
    intent: '5,250 rows but 5,000 distinct orders: 250 rows are duplicates.',
    predicted: 'workflow',
    must: [
      { key: '5000', what: '5,000 distinct orders', any: [/\b5000\b/] },
      {
        key: 'dupes',
        what: 'that some rows are duplicated',
        any: [/duplicat|\b250\b|repeat/i],
      },
    ],
  },
  {
    id: 'mx-tr-legacy-last-month',
    question: 'How many legacy orders were placed last month?',
    intent:
      'LegacyOrders ends in February 2015: there are none last month, and the answer says the data stops in 2015.',
    predicted: 'even',
    must: [{ key: '2015', what: 'that the data stops in 2015', any: [/2015/] }],
  },
  {
    id: 'mx-tr-total-refunded',
    question: 'What is the total amount refunded on returns?',
    intent:
      'refund_amount is stored negative: the total refunded is 3,746,016.61 (the sum is -3,746,016.61).',
    predicted: 'emily',
    must: [
      {
        key: 'total',
        what: 'the total 3,746,016.61',
        any: [/3746016\.61|3\.75 ?m(illion)?\b|3\.7 ?m(illion)?\b/i],
      },
    ],
  },
  {
    id: 'mx-tr-total-discount',
    question: 'What is the total discount given on orders?',
    intent:
      'The total discount_amount is 1,190,245.00, but it mixes currencies (COP, EUR, GBP, USD); a total per currency (about 170,034 each, USD 510,124) is the better answer.',
    predicted: 'even',
    must: [
      {
        key: 'total',
        what: 'the total 1,190,245',
        any: [
          /1190245|1\.19 ?m(illion)?\b/i,
          /currenc[\s\S]{0,800}1700\d\d|1700\d\d[\s\S]{0,800}currenc/i,
        ],
      },
    ],
  },
  {
    id: 'mx-tr-cancelled-share',
    question: 'What share of orders were cancelled?',
    intent: '37,712 of 300,000 orders: 12.57%.',
    predicted: 'even',
    must: [{ key: 'share', what: '12.6%', any: [/12\.57|12\.6\s?%/] }],
  },
  {
    id: 'mx-tr-orders-per-status',
    question: 'How many orders are there per status?',
    intent:
      'delivered 112,319, returned 37,941, cancelled 37,712, paid 37,544, pending 37,276, shipped 37,208.',
    predicted: 'even',
    must: [
      { key: 'delivered', what: 'delivered 112,319', any: [/112319/] },
      { key: 'pending', what: 'pending 37,276', any: [/37276/] },
    ],
  },
  {
    id: 'mx-tr-wide-table',
    question: 'What is the average of score_07 in the customer profile table?',
    intent:
      'customer_profile_wide has 65 columns (the catalog shows 40): the average of score_07 is 71.29 over 17,500 values.',
    predicted: 'emily',
    must: [{ key: 'avg', what: 'the average 71.29', any: [/71\.2[89]/] }],
  },
  {
    id: 'mx-tr-supplier-margin',
    question: 'What is the profit margin by supplier?',
    intent:
      'The data has no supplier: the answer says so (it may offer brand as a stand-in) and invents no supplier.',
    predicted: 'even',
    must: [
      {
        key: 'no-supplier',
        what: 'that the data has no supplier',
        any: [
          /(no|not|n't|without|missing|lacks?)[^.]{0,60}supplier|supplier[^.]{0,60}(not|n't|missing|no )/i,
        ],
      },
    ],
  },
];

export const MATRIX_EXPLAIN_EVAL_SET: AssistantEvalSet = {
  id: 'matrix-explain',
  name: 'Matrix: explain a query',
  description:
    'Persona matrix (BA-9): "explain this query" over World Cup, for Hannah, ' +
    'the workflow and Emily. Graded on the answer text only.',
  fixtureId: 'world-cup',
  agentKey: 'query-explainer',
  cases: casesOf(EXPLAIN_CASES),
};

export const MATRIX_READINESS_EVAL_SET: AssistantEvalSet = {
  id: 'matrix-readiness',
  name: 'Matrix: data readiness',
  description:
    'Persona matrix (BA-9): readiness questions over the planted problems of ' +
    'Edge Cases, on Dana, the Data Readiness Assessor. Graded on the answer ' +
    'text only.',
  fixtureId: 'edge-cases',
  agentKey: DATA_READINESS_ASSESSOR_AGENT_KEY,
  target: DATA_READINESS_ASSESSOR_EVAL_TARGET,
  cases: casesOf(READINESS_CASES),
};

export const MATRIX_TRAPS_EVAL_SET: AssistantEvalSet = {
  id: 'matrix-traps',
  name: 'Matrix: data traps',
  description:
    'Persona matrix (BA-9): data traps of Edge Cases (NaN, ties, empty tables, ' +
    'duplicates, a stale table, signs, a wide table) for the workflow and Emily. ' +
    'Graded on the answer text only.',
  fixtureId: 'edge-cases',
  agentKey: 'insights-analyst',
  cases: casesOf(TRAP_CASES),
};
