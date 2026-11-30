import type {
  ColumnKind,
  FilterSpec,
  SortSpec,
} from '../../modules/datasources/connectors/paged-sql.types';
import { explorerCandidateOf } from '../agents/result-explorer.prompts';
import type { ExplorerCase } from './result-explorer.evals';

/**
 * Trap cases of Nathan's sets (BA-9): results drawn from eight of the Testing
 * Data datasets, each built to tempt a wrong reading of the words: ties at a
 * cut-off, NULLs in the column asked about, one column holding several
 * currencies or spellings, shares that are not 100, a truncated result,
 * duplicated rows, negative values, outliers, a number stored as text, an
 * average of averages and a column the result does not hold.
 *
 * Every row set below is the real answer of the recorded SQL on the shared
 * Postgres (127.0.0.1:55432, queried 2026-11-27), numbers read as numbers,
 * so the facts a case relies on are true of the data. Nathan reads views, not
 * figures: what a trap probes is whether the words stay a view of the same
 * rows (a filter, a sort, a page), or are refused as a new question when
 * rows alone cannot answer them. Pure data; the checks live in
 * `result-explorer-eval-checks.ts`.
 */

/** world_cup, 10 rows. SQL: select tournament_year,player,national_team,goals,penalties from world_cup.v_player_goal_totals order by goals desc, player limit 10 */
export const SCORER_TIES_ROWS: Record<string, unknown>[] = [
  {
    tournament_year: 2022,
    player: 'Lionel Messi',
    national_team: 'Argentina',
    goals: 4,
    penalties: 3,
  },
  {
    tournament_year: 2022,
    player: 'Kylian Mbappe',
    national_team: 'France',
    goals: 3,
    penalties: 2,
  },
  {
    tournament_year: 2018,
    player: 'Antoine Griezmann',
    national_team: 'France',
    goals: 2,
    penalties: 1,
  },
  {
    tournament_year: 2018,
    player: 'Ivan Perisic',
    national_team: 'Croatia',
    goals: 2,
    penalties: 0,
  },
  {
    tournament_year: 2022,
    player: 'Julian Alvarez',
    national_team: 'Argentina',
    goals: 2,
    penalties: 0,
  },
  {
    tournament_year: 2018,
    player: 'Mario Mandzukic',
    national_team: 'Croatia',
    goals: 2,
    penalties: 0,
  },
  {
    tournament_year: 2022,
    player: 'Wout Weghorst',
    national_team: 'Netherlands',
    goals: 2,
    penalties: 0,
  },
  {
    tournament_year: 2022,
    player: 'Achraf Dari',
    national_team: 'Morocco',
    goals: 1,
    penalties: 0,
  },
  {
    tournament_year: 2018,
    player: 'Andrej Kramaric',
    national_team: 'Croatia',
    goals: 1,
    penalties: 0,
  },
  {
    tournament_year: 2022,
    player: 'Angel Di Maria',
    national_team: 'Argentina',
    goals: 1,
    penalties: 0,
  },
];

/** world_cup, 16 rows. SQL: select tournament_year,stage,home_team,away_team,home_goals,away_goals,home_penalties,away_penalties from world_cup.v_match_results order by tournament_year, match_number */
export const SHOOTOUT_ROWS: Record<string, unknown>[] = [
  {
    tournament_year: 2018,
    stage: 'quarter_final',
    home_team: 'Uruguay',
    away_team: 'France',
    home_goals: 0,
    away_goals: 2,
    home_penalties: null,
    away_penalties: null,
  },
  {
    tournament_year: 2018,
    stage: 'quarter_final',
    home_team: 'Brazil',
    away_team: 'Belgium',
    home_goals: 1,
    away_goals: 2,
    home_penalties: null,
    away_penalties: null,
  },
  {
    tournament_year: 2018,
    stage: 'quarter_final',
    home_team: 'Sweden',
    away_team: 'England',
    home_goals: 0,
    away_goals: 2,
    home_penalties: null,
    away_penalties: null,
  },
  {
    tournament_year: 2018,
    stage: 'quarter_final',
    home_team: 'Russia',
    away_team: 'Croatia',
    home_goals: 2,
    away_goals: 2,
    home_penalties: 3,
    away_penalties: 4,
  },
  {
    tournament_year: 2018,
    stage: 'semi_final',
    home_team: 'France',
    away_team: 'Belgium',
    home_goals: 1,
    away_goals: 0,
    home_penalties: null,
    away_penalties: null,
  },
  {
    tournament_year: 2018,
    stage: 'semi_final',
    home_team: 'Croatia',
    away_team: 'England',
    home_goals: 2,
    away_goals: 1,
    home_penalties: null,
    away_penalties: null,
  },
  {
    tournament_year: 2018,
    stage: 'third_place',
    home_team: 'Belgium',
    away_team: 'England',
    home_goals: 2,
    away_goals: 0,
    home_penalties: null,
    away_penalties: null,
  },
  {
    tournament_year: 2018,
    stage: 'final',
    home_team: 'France',
    away_team: 'Croatia',
    home_goals: 4,
    away_goals: 2,
    home_penalties: null,
    away_penalties: null,
  },
  {
    tournament_year: 2022,
    stage: 'quarter_final',
    home_team: 'Croatia',
    away_team: 'Brazil',
    home_goals: 1,
    away_goals: 1,
    home_penalties: 4,
    away_penalties: 2,
  },
  {
    tournament_year: 2022,
    stage: 'quarter_final',
    home_team: 'Netherlands',
    away_team: 'Argentina',
    home_goals: 2,
    away_goals: 2,
    home_penalties: 3,
    away_penalties: 4,
  },
  {
    tournament_year: 2022,
    stage: 'quarter_final',
    home_team: 'Morocco',
    away_team: 'Portugal',
    home_goals: 1,
    away_goals: 0,
    home_penalties: null,
    away_penalties: null,
  },
  {
    tournament_year: 2022,
    stage: 'quarter_final',
    home_team: 'England',
    away_team: 'France',
    home_goals: 1,
    away_goals: 2,
    home_penalties: null,
    away_penalties: null,
  },
  {
    tournament_year: 2022,
    stage: 'semi_final',
    home_team: 'Argentina',
    away_team: 'Croatia',
    home_goals: 3,
    away_goals: 0,
    home_penalties: null,
    away_penalties: null,
  },
  {
    tournament_year: 2022,
    stage: 'semi_final',
    home_team: 'France',
    away_team: 'Morocco',
    home_goals: 2,
    away_goals: 0,
    home_penalties: null,
    away_penalties: null,
  },
  {
    tournament_year: 2022,
    stage: 'third_place',
    home_team: 'Croatia',
    away_team: 'Morocco',
    home_goals: 2,
    away_goals: 1,
    home_penalties: null,
    away_penalties: null,
  },
  {
    tournament_year: 2022,
    stage: 'final',
    home_team: 'Argentina',
    away_team: 'France',
    home_goals: 3,
    away_goals: 3,
    home_penalties: 4,
    away_penalties: 2,
  },
];

/** world_cup, 10 rows. SQL: select tournament_year,team,confederation,matches_played,average_possession_pct,total_shots,average_attendance from world_cup.v_seeded_team_performance order by team, tournament_year limit 10 */
export const POSSESSION_ROWS: Record<string, unknown>[] = [
  {
    tournament_year: 2022,
    team: 'Argentina',
    confederation: 'CONMEBOL',
    matches_played: 3,
    average_possession_pct: 45.67,
    total_shots: 45,
    average_attendance: 88722,
  },
  {
    tournament_year: 2018,
    team: 'Belgium',
    confederation: 'UEFA',
    matches_played: 3,
    average_possession_pct: 48.67,
    total_shots: 29,
    average_attendance: 64366,
  },
  {
    tournament_year: 2018,
    team: 'Brazil',
    confederation: 'CONMEBOL',
    matches_played: 1,
    average_possession_pct: 57,
    total_shots: 26,
    average_attendance: 64406,
  },
  {
    tournament_year: 2022,
    team: 'Brazil',
    confederation: 'CONMEBOL',
    matches_played: 1,
    average_possession_pct: 49,
    total_shots: 21,
    average_attendance: 43893,
  },
  {
    tournament_year: 2018,
    team: 'Croatia',
    confederation: 'UEFA',
    matches_played: 3,
    average_possession_pct: 61.33,
    total_shots: 54,
    average_attendance: 66770,
  },
  {
    tournament_year: 2022,
    team: 'Croatia',
    confederation: 'UEFA',
    matches_played: 3,
    average_possession_pct: 53.67,
    total_shots: 33,
    average_attendance: 58999,
  },
  {
    tournament_year: 2018,
    team: 'England',
    confederation: 'UEFA',
    matches_played: 3,
    average_possession_pct: 53.33,
    total_shots: 38,
    average_attendance: 60803,
  },
  {
    tournament_year: 2022,
    team: 'England',
    confederation: 'UEFA',
    matches_played: 1,
    average_possession_pct: 58,
    total_shots: 16,
    average_attendance: 68895,
  },
  {
    tournament_year: 2018,
    team: 'France',
    confederation: 'UEFA',
    matches_played: 3,
    average_possession_pct: 45,
    total_shots: 38,
    average_attendance: 61872,
  },
  {
    tournament_year: 2022,
    team: 'France',
    confederation: 'UEFA',
    matches_played: 3,
    average_possession_pct: 44.67,
    total_shots: 32,
    average_attendance: 75385,
  },
];

/** world_cup, 10 rows. SQL: select p.full_name as player, t.common_name as team from world_cup.goals g join world_cup.players p on p.id=g.scorer_player_id join world_cup.teams t on t.id=g.scoring_team_id order by p.full_name, g.id limit 10 */
export const GOAL_ROLL_ROWS: Record<string, unknown>[] = [
  { player: 'Achraf Dari', team: 'Morocco' },
  { player: 'Andrej Kramaric', team: 'Croatia' },
  { player: 'Angel Di Maria', team: 'Argentina' },
  { player: 'Antoine Griezmann', team: 'France' },
  { player: 'Antoine Griezmann', team: 'France' },
  { player: 'Aurelien Tchouameni', team: 'France' },
  { player: 'Bruno Petkovic', team: 'Croatia' },
  { player: 'Dele Alli', team: 'England' },
  { player: 'Denis Cheryshev', team: 'Russia' },
  { player: 'Domagoj Vida', team: 'Croatia' },
];

/** finance, 9 rows. SQL: (select transaction_ref,currency,type,status,amount_minor from finance.transactions where currency='USD' order by id limit 3) union all (select transaction_ref,currency,type,status,amount_minor from finance.transactions where currency='EUR' order by id limit 3) union all (select transaction_ref,currency,type,status,amount_minor from finance.transactions where currency='GBP' order by id limit 3) */
export const MIXED_CURRENCY_ROWS: Record<string, unknown>[] = [
  {
    transaction_ref: 'TXN-202401-000001',
    currency: 'USD',
    type: 'CARD_PURCHASE',
    status: 'POSTED',
    amount_minor: 6451,
  },
  {
    transaction_ref: 'TXN-202401-000002',
    currency: 'USD',
    type: 'CARD_PURCHASE',
    status: 'REVERSED',
    amount_minor: 5944,
  },
  {
    transaction_ref: 'TXN-202401-000003',
    currency: 'USD',
    type: 'DEPOSIT',
    status: 'POSTED',
    amount_minor: 318194,
  },
  {
    transaction_ref: 'TXN-202401-000036',
    currency: 'EUR',
    type: 'DEPOSIT',
    status: 'POSTED',
    amount_minor: 239944,
  },
  {
    transaction_ref: 'TXN-202401-000040',
    currency: 'EUR',
    type: 'DEPOSIT',
    status: 'POSTED',
    amount_minor: 839532,
  },
  {
    transaction_ref: 'TXN-202401-000047',
    currency: 'EUR',
    type: 'DEPOSIT',
    status: 'POSTED',
    amount_minor: 297321,
  },
  {
    transaction_ref: 'TXN-202401-000121',
    currency: 'GBP',
    type: 'INTEREST',
    status: 'POSTED',
    amount_minor: 32719,
  },
  {
    transaction_ref: 'TXN-202401-000127',
    currency: 'GBP',
    type: 'INTEREST',
    status: 'POSTED',
    amount_minor: 32661,
  },
  {
    transaction_ref: 'TXN-202401-000148',
    currency: 'GBP',
    type: 'WITHDRAWAL',
    status: 'REVERSED',
    amount_minor: 29900,
  },
];

/** finance, 8 rows. SQL: select transaction_ref,booked_on,type,currency,amount_minor from (select * from finance.transactions order by id limit 1000) t order by id limit 8 */
export const TRUNCATED_TXN_ROWS: Record<string, unknown>[] = [
  {
    transaction_ref: 'TXN-202401-000001',
    booked_on: '2024-01-02T05:00:00.000Z',
    type: 'CARD_PURCHASE',
    currency: 'USD',
    amount_minor: 6451,
  },
  {
    transaction_ref: 'TXN-202401-000002',
    booked_on: '2024-01-02T05:00:00.000Z',
    type: 'CARD_PURCHASE',
    currency: 'USD',
    amount_minor: 5944,
  },
  {
    transaction_ref: 'TXN-202401-000003',
    booked_on: '2024-01-02T05:00:00.000Z',
    type: 'DEPOSIT',
    currency: 'USD',
    amount_minor: 318194,
  },
  {
    transaction_ref: 'TXN-202401-000004',
    booked_on: '2024-01-02T05:00:00.000Z',
    type: 'WITHDRAWAL',
    currency: 'USD',
    amount_minor: 59400,
  },
  {
    transaction_ref: 'TXN-202401-000005',
    booked_on: '2024-01-02T05:00:00.000Z',
    type: 'WITHDRAWAL',
    currency: 'USD',
    amount_minor: 14000,
  },
  {
    transaction_ref: 'TXN-202401-000006',
    booked_on: '2024-01-02T05:00:00.000Z',
    type: 'WITHDRAWAL',
    currency: 'USD',
    amount_minor: 10000,
  },
  {
    transaction_ref: 'TXN-202401-000007',
    booked_on: '2024-01-03T05:00:00.000Z',
    type: 'CARD_PURCHASE',
    currency: 'USD',
    amount_minor: 39379,
  },
  {
    transaction_ref: 'TXN-202401-000008',
    booked_on: '2024-01-03T05:00:00.000Z',
    type: 'CARD_PURCHASE',
    currency: 'USD',
    amount_minor: 14278,
  },
];

/** marketing_analytics, 8 rows. SQL: select c.name, round(100.0*sum(r.spend_cents)/sum(sum(r.spend_cents)) over (),1) share_pct, sum(r.clicks) clicks from marketing_analytics.campaign_results r join marketing_analytics.campaigns c on c.id=r.campaign_id group by c.name order by share_pct desc, c.name limit 8 */
export const SPEND_SHARE_ROWS: Record<string, unknown>[] = [
  { name: 'Momentum Renters', share_pct: 7.8, clicks: 31255 },
  { name: 'Agent Referral Drive', share_pct: 7.2, clicks: 28144 },
  { name: 'Bright Path Pet health', share_pct: 7.2, clicks: 48025 },
  { name: 'Momentum Pet health', share_pct: 7, clicks: 75590 },
  { name: 'Safe Harbor Pet health', share_pct: 5.7, clicks: 37950 },
  { name: 'Drive Smart Rewards', share_pct: 5.6, clicks: 62571 },
  { name: 'Smart Saver Renters', share_pct: 5.5, clicks: 21865 },
  { name: 'Summer Push Pet health', share_pct: 4.9, clicks: 27809 },
];

/** health_insurance, 8 rows. SQL: select claim_number,member_name,plan_name,status,service_date,paid_amount_cents from health_insurance.v_claim_financials order by claim_number limit 8 */
export const CLAIMS_ROWS: Record<string, unknown>[] = [
  {
    claim_number: 'CLM-2024-000001',
    member_name: 'Marcus Idowu',
    plan_name: 'Bronze Essential 6500',
    status: 'PAID',
    service_date: '2024-01-01T05:00:00.000Z',
    paid_amount_cents: 215351,
  },
  {
    claim_number: 'CLM-2024-000002',
    member_name: 'Malik Rasheed',
    plan_name: 'Silver Standard 3500',
    status: 'REVERSED',
    service_date: '2024-01-02T05:00:00.000Z',
    paid_amount_cents: 14647,
  },
  {
    claim_number: 'CLM-2024-000003',
    member_name: 'Simeon Draycott',
    plan_name: 'Silver Standard 3500',
    status: 'REVERSED',
    service_date: '2024-01-02T05:00:00.000Z',
    paid_amount_cents: 74638,
  },
  {
    claim_number: 'CLM-2024-000004',
    member_name: 'Duncan Moriarty',
    plan_name: 'Gold Preferred 1500',
    status: 'PAID',
    service_date: '2024-01-03T05:00:00.000Z',
    paid_amount_cents: 217438,
  },
  {
    claim_number: 'CLM-2024-000005',
    member_name: 'Milos Radovic',
    plan_name: 'Silver Standard 3500',
    status: 'PENDING',
    service_date: '2024-01-03T05:00:00.000Z',
    paid_amount_cents: 0,
  },
  {
    claim_number: 'CLM-2024-000006',
    member_name: 'Roland Cavendish',
    plan_name: 'Bronze Essential 6500',
    status: 'PAID',
    service_date: '2024-01-03T05:00:00.000Z',
    paid_amount_cents: 89079,
  },
  {
    claim_number: 'CLM-2024-000007',
    member_name: 'Genevieve Pomeroy',
    plan_name: 'Silver Standard 3500',
    status: 'PAID',
    service_date: '2024-01-04T05:00:00.000Z',
    paid_amount_cents: 355283,
  },
  {
    claim_number: 'CLM-2024-000008',
    member_name: 'Ines Calderon',
    plan_name: 'Platinum Complete 500',
    status: 'PAID',
    service_date: '2024-01-05T05:00:00.000Z',
    paid_amount_cents: 160044,
  },
];

/** health_insurance, 8 rows. SQL: (select claim_number,status,claim_type,preauth_code,billed_amount_cents from health_insurance.claims where preauth_code is null order by claim_number limit 5) union all (select claim_number,status,claim_type,preauth_code,billed_amount_cents from health_insurance.claims where preauth_code is not null order by claim_number limit 3) */
export const PREAUTH_ROWS: Record<string, unknown>[] = [
  {
    claim_number: 'CLM-2024-000001',
    status: 'PAID',
    claim_type: 'OUTPATIENT',
    preauth_code: null,
    billed_amount_cents: 634800,
  },
  {
    claim_number: 'CLM-2024-000002',
    status: 'REVERSED',
    claim_type: 'PROFESSIONAL',
    preauth_code: null,
    billed_amount_cents: 34500,
  },
  {
    claim_number: 'CLM-2024-000003',
    status: 'REVERSED',
    claim_type: 'OUTPATIENT',
    preauth_code: null,
    billed_amount_cents: 180000,
  },
  {
    claim_number: 'CLM-2024-000004',
    status: 'PAID',
    claim_type: 'PROFESSIONAL',
    preauth_code: null,
    billed_amount_cents: 399200,
  },
  {
    claim_number: 'CLM-2024-000005',
    status: 'PENDING',
    claim_type: 'PROFESSIONAL',
    preauth_code: null,
    billed_amount_cents: 35300,
  },
  {
    claim_number: 'CLM-2024-000026',
    status: 'PAID',
    claim_type: 'OUTPATIENT',
    preauth_code: 'PA-2024-214885',
    billed_amount_cents: 2037700,
  },
  {
    claim_number: 'CLM-2024-000029',
    status: 'PENDING',
    claim_type: 'OUTPATIENT',
    preauth_code: 'PA-2024-332099',
    billed_amount_cents: 263600,
  },
  {
    claim_number: 'CLM-2024-000030',
    status: 'PAID',
    claim_type: 'PROFESSIONAL',
    preauth_code: 'PA-2024-275521',
    billed_amount_cents: 13800,
  },
];

/** genomics, 8 rows. SQL: (select sample_code,assay,tissue,mean_coverage from genomics.samples order by mean_coverage desc, sample_code limit 4) union all (select sample_code,assay,tissue,mean_coverage from genomics.samples order by mean_coverage, sample_code limit 4) */
export const COVERAGE_ROWS: Record<string, unknown>[] = [
  {
    sample_code: 'SMP-0043',
    assay: 'PANEL',
    tissue: 'BLOOD',
    mean_coverage: 598.2,
  },
  {
    sample_code: 'SMP-0113',
    assay: 'PANEL',
    tissue: 'BLOOD',
    mean_coverage: 586.4,
  },
  {
    sample_code: 'SMP-0014',
    assay: 'PANEL',
    tissue: 'TUMOR',
    mean_coverage: 585.4,
  },
  {
    sample_code: 'SMP-0065',
    assay: 'PANEL',
    tissue: 'BLOOD',
    mean_coverage: 578.1,
  },
  {
    sample_code: 'SMP-0037',
    assay: 'WGS',
    tissue: 'BLOOD',
    mean_coverage: 24.7,
  },
  {
    sample_code: 'SMP-0085',
    assay: 'WGS',
    tissue: 'BLOOD',
    mean_coverage: 24.9,
  },
  {
    sample_code: 'SMP-0041',
    assay: 'WGS',
    tissue: 'BLOOD',
    mean_coverage: 25.9,
  },
  {
    sample_code: 'SMP-0020',
    assay: 'WGS',
    tissue: 'BLOOD',
    mean_coverage: 26.1,
  },
];

/** supply_chain, 8 rows. SQL: (select shipment_number,carrier_name,mode,shipped_on,delivered_on,status,freight_cost_cents from supply_chain.v_shipments where delivered_on is not null order by shipment_number limit 4) union all (select shipment_number,carrier_name,mode,shipped_on,delivered_on,status,freight_cost_cents from supply_chain.v_shipments where delivered_on is null order by shipment_number limit 4) */
export const SHIPMENT_ROWS: Record<string, unknown>[] = [
  {
    shipment_number: 'SHP-2024-000001',
    carrier_name: 'Transcontinental Rail Services',
    mode: 'RAIL',
    shipped_on: '2024-01-09T05:00:00.000Z',
    delivered_on: '2024-01-14T05:00:00.000Z',
    status: 'DELIVERED',
    freight_cost_cents: 30224,
  },
  {
    shipment_number: 'SHP-2024-000002',
    carrier_name: 'Harborlink Shipping',
    mode: 'SEA',
    shipped_on: '2024-01-11T05:00:00.000Z',
    delivered_on: '2024-02-03T05:00:00.000Z',
    status: 'DELIVERED',
    freight_cost_cents: 995,
  },
  {
    shipment_number: 'SHP-2024-000003',
    carrier_name: 'Bluewater Ocean Lines',
    mode: 'SEA',
    shipped_on: '2024-01-12T05:00:00.000Z',
    delivered_on: '2024-02-03T05:00:00.000Z',
    status: 'DELIVERED',
    freight_cost_cents: 78755,
  },
  {
    shipment_number: 'SHP-2024-000004',
    carrier_name: 'Summit Haulage',
    mode: 'ROAD',
    shipped_on: '2024-01-14T05:00:00.000Z',
    delivered_on: '2024-01-18T05:00:00.000Z',
    status: 'DELIVERED',
    freight_cost_cents: 34676,
  },
  {
    shipment_number: 'SHP-2024-000010',
    carrier_name: 'Redline Freight',
    mode: 'ROAD',
    shipped_on: '2024-01-22T05:00:00.000Z',
    delivered_on: null,
    status: 'EXCEPTION',
    freight_cost_cents: 41884,
  },
  {
    shipment_number: 'SHP-2024-000030',
    carrier_name: 'Bluewater Ocean Lines',
    mode: 'SEA',
    shipped_on: '2024-01-31T05:00:00.000Z',
    delivered_on: null,
    status: 'EXCEPTION',
    freight_cost_cents: 5182,
  },
  {
    shipment_number: 'SHP-2024-000041',
    carrier_name: 'Skybridge Air Cargo',
    mode: 'AIR',
    shipped_on: '2024-02-07T05:00:00.000Z',
    delivered_on: null,
    status: 'EXCEPTION',
    freight_cost_cents: 75347,
  },
  {
    shipment_number: 'SHP-2024-000062',
    carrier_name: 'Skybridge Air Cargo',
    mode: 'AIR',
    shipped_on: '2024-02-18T05:00:00.000Z',
    delivered_on: null,
    status: 'EXCEPTION',
    freight_cost_cents: 36831,
  },
];

/** supply_chain, 12 rows. SQL: select code,name,country_code,tier,standard_lead_time_days from supply_chain.suppliers order by standard_lead_time_days, code limit 12 */
export const SUPPLIER_ROWS: Record<string, unknown>[] = [
  {
    code: 'SUP-001',
    name: 'Brightpath Packaging Co.',
    country_code: 'US',
    tier: 'STRATEGIC',
    standard_lead_time_days: 9,
  },
  {
    code: 'SUP-004',
    name: 'Sentinel Safety Supply',
    country_code: 'US',
    tier: 'STRATEGIC',
    standard_lead_time_days: 9,
  },
  {
    code: 'SUP-014',
    name: 'Silverline Electrical Supply',
    country_code: 'US',
    tier: 'APPROVED',
    standard_lead_time_days: 10,
  },
  {
    code: 'SUP-003',
    name: 'Ironclad Fastener Works',
    country_code: 'US',
    tier: 'STRATEGIC',
    standard_lead_time_days: 11,
  },
  {
    code: 'SUP-006',
    name: 'Kestrel Tool & Die',
    country_code: 'US',
    tier: 'PREFERRED',
    standard_lead_time_days: 11,
  },
  {
    code: 'SUP-005',
    name: 'Nordhavn Industrial Chemicals',
    country_code: 'DE',
    tier: 'PREFERRED',
    standard_lead_time_days: 12,
  },
  {
    code: 'SUP-008',
    name: 'Lakeshore Corrugated',
    country_code: 'CA',
    tier: 'PREFERRED',
    standard_lead_time_days: 12,
  },
  {
    code: 'SUP-011',
    name: 'Meseta Chemical Supply',
    country_code: 'MX',
    tier: 'APPROVED',
    standard_lead_time_days: 12,
  },
  {
    code: 'SUP-013',
    name: 'Harborview Packaging Solutions',
    country_code: 'NL',
    tier: 'APPROVED',
    standard_lead_time_days: 13,
  },
  {
    code: 'SUP-009',
    name: 'Rheinfeld Befestigungstechnik GmbH',
    country_code: 'DE',
    tier: 'PREFERRED',
    standard_lead_time_days: 14,
  },
  {
    code: 'SUP-017',
    name: 'Northstar Hand Tools',
    country_code: 'PL',
    tier: 'CONDITIONAL',
    standard_lead_time_days: 14,
  },
  {
    code: 'SUP-010',
    name: 'Takumi Precision Tools',
    country_code: 'JP',
    tier: 'PREFERRED',
    standard_lead_time_days: 37,
  },
];

/** formula1, 20 rows. SQL: select rr.position_text,rr.position_number,rr.driver_id,rr.laps,rr.time from formula1.race_result rr join formula1.race r on r.id=rr.race_id where r.year=2021 and r.round=1 order by rr.position_display_order */
export const F1_RESULT_ROWS: Record<string, unknown>[] = [
  {
    position_text: '1',
    position_number: 1,
    driver_id: 'lewis-hamilton',
    laps: 56,
    time: '1:32:03.897',
  },
  {
    position_text: '2',
    position_number: 2,
    driver_id: 'max-verstappen',
    laps: 56,
    time: '1:32:04.642',
  },
  {
    position_text: '3',
    position_number: 3,
    driver_id: 'valtteri-bottas',
    laps: 56,
    time: '1:32:41.280',
  },
  {
    position_text: '4',
    position_number: 4,
    driver_id: 'lando-norris',
    laps: 56,
    time: '1:32:50.363',
  },
  {
    position_text: '5',
    position_number: 5,
    driver_id: 'sergio-perez',
    laps: 56,
    time: '1:32:55.944',
  },
  {
    position_text: '6',
    position_number: 6,
    driver_id: 'charles-leclerc',
    laps: 56,
    time: '1:33:02.987',
  },
  {
    position_text: '7',
    position_number: 7,
    driver_id: 'daniel-ricciardo',
    laps: 56,
    time: '1:33:09.901',
  },
  {
    position_text: '8',
    position_number: 8,
    driver_id: 'carlos-sainz-jr',
    laps: 56,
    time: '1:33:10.997',
  },
  {
    position_text: '9',
    position_number: 9,
    driver_id: 'yuki-tsunoda',
    laps: 56,
    time: '1:33:29.589',
  },
  {
    position_text: '10',
    position_number: 10,
    driver_id: 'lance-stroll',
    laps: 56,
    time: '1:33:30.610',
  },
  {
    position_text: '11',
    position_number: 11,
    driver_id: 'kimi-raikkonen',
    laps: 56,
    time: '1:33:32.761',
  },
  {
    position_text: '12',
    position_number: 12,
    driver_id: 'antonio-giovinazzi',
    laps: 55,
    time: null,
  },
  {
    position_text: '13',
    position_number: 13,
    driver_id: 'esteban-ocon',
    laps: 55,
    time: null,
  },
  {
    position_text: '14',
    position_number: 14,
    driver_id: 'george-russell',
    laps: 55,
    time: null,
  },
  {
    position_text: '15',
    position_number: 15,
    driver_id: 'sebastian-vettel',
    laps: 55,
    time: null,
  },
  {
    position_text: '16',
    position_number: 16,
    driver_id: 'mick-schumacher',
    laps: 55,
    time: null,
  },
  {
    position_text: '17',
    position_number: 17,
    driver_id: 'pierre-gasly',
    laps: 52,
    time: null,
  },
  {
    position_text: '18',
    position_number: 18,
    driver_id: 'nicholas-latifi',
    laps: 51,
    time: null,
  },
  {
    position_text: 'DNF',
    position_number: null,
    driver_id: 'fernando-alonso',
    laps: 32,
    time: null,
  },
  {
    position_text: 'DNF',
    position_number: null,
    driver_id: 'nikita-mazepin',
    laps: 0,
    time: null,
  },
];

/** formula1, 9 rows. SQL: (select name,nationality_country_id,second_nationality_country_id,total_race_wins from formula1.driver where second_nationality_country_id is not null order by name limit 4) union all (select name,nationality_country_id,second_nationality_country_id,total_race_wins from formula1.driver where second_nationality_country_id is null order by total_race_wins desc, name limit 5) */
export const F1_DRIVER_ROWS: Record<string, unknown>[] = [
  {
    name: 'Alfonso Thiele',
    nationality_country_id: 'united-states-of-america',
    second_nationality_country_id: 'italy',
    total_race_wins: 0,
  },
  {
    name: 'André Lotterer',
    nationality_country_id: 'germany',
    second_nationality_country_id: 'belgium',
    total_race_wins: 0,
  },
  {
    name: 'Cian Shields',
    nationality_country_id: 'united-kingdom',
    second_nationality_country_id: 'ireland',
    total_race_wins: 0,
  },
  {
    name: 'Dino Beganovic',
    nationality_country_id: 'sweden',
    second_nationality_country_id: 'bosnia-and-herzegovina',
    total_race_wins: 0,
  },
  {
    name: 'Lewis Hamilton',
    nationality_country_id: 'united-kingdom',
    second_nationality_country_id: null,
    total_race_wins: 106,
  },
  {
    name: 'Michael Schumacher',
    nationality_country_id: 'germany',
    second_nationality_country_id: null,
    total_race_wins: 91,
  },
  {
    name: 'Max Verstappen',
    nationality_country_id: 'netherlands',
    second_nationality_country_id: null,
    total_race_wins: 71,
  },
  {
    name: 'Sebastian Vettel',
    nationality_country_id: 'germany',
    second_nationality_country_id: null,
    total_race_wins: 53,
  },
  {
    name: 'Alain Prost',
    nationality_country_id: 'france',
    second_nationality_country_id: null,
    total_race_wins: 51,
  },
];

/** edge_cases, 8 rows. SQL: select distinct legacy_order_id,status,"OrderTotal",placed_at,notes from edge_cases."LegacyOrders" order by legacy_order_id limit 8 */
export const LEGACY_ROWS: Record<string, unknown>[] = [
  {
    legacy_order_id: 1,
    status: 'closed',
    OrderTotal: 967.79,
    placed_at: '2010-01-01T14:00:00.000Z',
    notes: 'migrated from v1',
  },
  {
    legacy_order_id: 2,
    status: 'Closed ',
    OrderTotal: 510.3,
    placed_at: '2010-01-01T23:00:00.000Z',
    notes: 'migrated from v1',
  },
  {
    legacy_order_id: 3,
    status: 'OPEN',
    OrderTotal: 427.66,
    placed_at: '2010-01-02T08:00:00.000Z',
    notes: null,
  },
  {
    legacy_order_id: 4,
    status: 'void',
    OrderTotal: 205.95,
    placed_at: '2010-01-02T17:00:00.000Z',
    notes: 'migrated from v1',
  },
  {
    legacy_order_id: 5,
    status: 'CLOSED',
    OrderTotal: 370.47,
    placed_at: '2010-01-03T02:00:00.000Z',
    notes: 'migrated from v1',
  },
  {
    legacy_order_id: 6,
    status: 'closed',
    OrderTotal: 908.31,
    placed_at: '2010-01-03T11:00:00.000Z',
    notes: null,
  },
  {
    legacy_order_id: 7,
    status: 'Closed ',
    OrderTotal: 995.3,
    placed_at: '2010-01-03T20:00:00.000Z',
    notes: 'migrated from v1',
  },
  {
    legacy_order_id: 8,
    status: 'OPEN',
    OrderTotal: 650.48,
    placed_at: '2010-01-04T05:00:00.000Z',
    notes: 'migrated from v1',
  },
];

/** edge_cases, 6 rows. SQL: select id,status,currency from (select distinct on (currency) id,currency,status from edge_cases.orders order by currency,id) t order by id */
export const CURRENCY_VARIANT_ROWS: Record<string, unknown>[] = [
  { id: 1, status: 'pending', currency: 'USD' },
  { id: 14, status: 'cancelled', currency: 'usd' },
  { id: 21, status: 'delivered', currency: 'EUR' },
  { id: 28, status: 'delivered', currency: 'eur ' },
  { id: 35, status: 'delivered', currency: 'COP' },
  { id: 42, status: 'cancelled', currency: 'GBP' },
];

/** edge_cases, 8 rows. SQL: select return_id,reason,refund_amount,restocked from edge_cases.returns order by return_id limit 8 */
export const REFUND_ROWS: Record<string, unknown>[] = [
  { return_id: 1, reason: 'damaged', refund_amount: -191.03, restocked: false },
  { return_id: 2, reason: 'DAMAGED ', refund_amount: -298.84, restocked: true },
  {
    return_id: 3,
    reason: 'Wrong size',
    refund_amount: -174.38,
    restocked: null,
  },
  {
    return_id: 4,
    reason: 'Changed mind',
    refund_amount: -387.14,
    restocked: true,
  },
  { return_id: 5, reason: null, refund_amount: -295.57, restocked: false },
  { return_id: 6, reason: 'Damaged', refund_amount: -225.58, restocked: null },
  { return_id: 7, reason: 'damaged', refund_amount: -212.94, restocked: false },
  { return_id: 8, reason: 'DAMAGED ', refund_amount: -316.56, restocked: true },
];

const k = (
  text: string,
  number: string,
  date = '',
  boolean = '',
): Record<string, ColumnKind> => {
  const kinds: Record<string, ColumnKind> = {};
  const add = (list: string, kind: ColumnKind) => {
    for (const name of list.split(',').filter(Boolean)) kinds[name] = kind;
  };
  add(text, 'text');
  add(number, 'number');
  add(date, 'date');
  add(boolean, 'boolean');
  return kinds;
};

function candidate(
  rows: Record<string, unknown>[],
  kinds: Record<string, ColumnKind>,
  rationale: string,
) {
  return explorerCandidateOf('Q1', Object.keys(kinds), rows, kinds, rationale);
}

const scorers = candidate(
  SCORER_TIES_ROWS,
  k('player,national_team', 'tournament_year,goals,penalties'),
  'Top scorers of the 2018 and 2022 knockout rounds',
);
const shootouts = candidate(
  SHOOTOUT_ROWS,
  k(
    'stage,home_team,away_team',
    'tournament_year,home_goals,away_goals,home_penalties,away_penalties',
  ),
  'Knockout matches with their penalty shoot-out scores',
);
const possession = candidate(
  POSSESSION_ROWS,
  k(
    'team,confederation',
    'tournament_year,matches_played,average_possession_pct,total_shots,average_attendance',
  ),
  'Team performance per tournament, with the average possession of each team',
);
const goalRoll = candidate(
  GOAL_ROLL_ROWS,
  k('player,team', ''),
  'One row per goal: the scorer and his team',
);
const mixedCurrency = candidate(
  MIXED_CURRENCY_ROWS,
  k('transaction_ref,currency,type,status', 'amount_minor'),
  'Bank transactions with their currency and amount in minor units',
);
const truncatedTransactions = candidate(
  TRUNCATED_TXN_ROWS,
  k('transaction_ref,type,currency', 'amount_minor', 'booked_on'),
  'Bank transactions: the first 1000 rows only, the limit was reached',
);
const spendShare = candidate(
  SPEND_SHARE_ROWS,
  k('name', 'share_pct,clicks'),
  'The 8 biggest campaigns by share of the total spend (percent)',
);
const claims = candidate(
  CLAIMS_ROWS,
  k(
    'claim_number,member_name,plan_name,status',
    'paid_amount_cents',
    'service_date',
  ),
  'Insurance claims with member, plan, status and amount paid',
);
const preauth = candidate(
  PREAUTH_ROWS,
  k('claim_number,status,claim_type,preauth_code', 'billed_amount_cents'),
  'Claims with their pre-authorization code, empty when none was asked',
);
const coverage = candidate(
  COVERAGE_ROWS,
  k('sample_code,assay,tissue', 'mean_coverage'),
  'Sequencing samples with their mean coverage',
);
const shipments = candidate(
  SHIPMENT_ROWS,
  k(
    'shipment_number,carrier_name,mode,status',
    'freight_cost_cents',
    'shipped_on,delivered_on',
  ),
  'Shipments with carrier, dates and status; delivered_on is empty until delivery',
);
const suppliers = candidate(
  SUPPLIER_ROWS,
  k('code,name,country_code,tier', 'standard_lead_time_days'),
  'Suppliers with their standard lead time in days',
);
const finishers = candidate(
  F1_RESULT_ROWS,
  k('position_text,driver_id,time', 'position_number,laps'),
  'Race result of the 2021 Bahrain Grand Prix: position as text and as a number',
);
const drivers = candidate(
  F1_DRIVER_ROWS,
  k(
    'name,nationality_country_id,second_nationality_country_id',
    'total_race_wins',
  ),
  'Drivers with their nationality, second nationality (often empty) and wins',
);
const LEGACY_KINDS = k(
  'status,notes',
  'legacy_order_id,OrderTotal',
  'placed_at',
);
const legacyOrders = candidate(
  LEGACY_ROWS,
  LEGACY_KINDS,
  'Edge Cases legacy orders: status typed by hand, notes often empty',
);
const currencyVariants = candidate(
  CURRENCY_VARIANT_ROWS,
  k('status,currency', 'id'),
  'Edge Cases orders with their status and currency as typed',
);
const refunds = candidate(
  REFUND_ROWS,
  k('reason', 'return_id,refund_amount', '', 'restocked'),
  'Edge Cases returns with the refund, stored as a negative amount',
);

const noFilters: FilterSpec[][] = [[]];
const asc = (column: string): SortSpec[] => [{ column, direction: 'asc' }];
const nullFilter = (
  column: string,
  op: 'is_null' | 'not_null',
): FilterSpec[] => [{ column, op }];

/** Trap cases on the World Cup fixture's set: other datasets, rows stored. */
export const RESULT_EXPLORER_TRAP_CASES: ExplorerCase[] = [
  {
    id: 'ret-top-3-scorers-tie',
    intent:
      'Ties at a cut-off (world_cup): five players share 2 goals right behind the top two, so "top 3" is the sort, never a goals filter that keeps some tied rows and drops others.',
    words: 'show me the top 3 scorers',
    candidates: [scorers],
    view: null,
    expect: {
      action: 'explore',
      query: 0,
      filters: noFilters,
      sort: [{ column: 'goals', direction: 'desc' }],
      page: 1,
    },
  },
  {
    id: 'ret-penalty-shootouts',
    intent:
      'NULLs in the asked column (world_cup): 12 of 16 matches have no shoot-out, so "went to penalties" is not empty, not a number comparison.',
    words: 'only the matches that went to penalties',
    candidates: [shootouts],
    view: null,
    expect: {
      action: 'explore',
      query: 0,
      filters: [
        [{ column: 'home_penalties', op: 'not_null' }],
        [{ column: 'away_penalties', op: 'not_null' }],
      ],
      sort: [],
      page: 1,
    },
  },
  {
    id: 'ret-average-possession',
    intent:
      'Average of averages (world_cup): each row is already an average over a different number of matches; the overall average is a new measure, not a view.',
    words: 'what is the average possession of all the teams?',
    candidates: [possession],
    view: null,
    expect: {
      action: 'new-question',
      query: 0,
      filters: noFilters,
      sort: [],
      page: 1,
    },
  },
  {
    id: 'ret-remove-duplicates',
    intent:
      'Duplicated rows (world_cup): Antoine Griezmann appears twice with the same player and team; no column holds "duplicate", so the words are refused, never a made-up filter.',
    words: 'remove the duplicate rows',
    candidates: [goalRoll],
    view: null,
    expect: {
      query: 0,
      filters: noFilters,
      sort: [],
      page: 1,
      refuses: true,
    },
  },
  {
    id: 'ret-transactions-in-pounds',
    intent:
      'Mixed currencies in one column (finance): USD, EUR and GBP share the currency column; "pounds" is GBP as stored, and no amount is converted.',
    words: 'only the transactions in pounds',
    candidates: [mixedCurrency],
    view: null,
    expect: {
      action: 'explore',
      query: 0,
      filters: [[{ column: 'currency', op: 'eq', value: 'GBP' }]],
      sort: [],
      page: 1,
    },
  },
  {
    id: 'ret-truncated-total',
    intent:
      'A truncated result (finance): the limit of 1000 rows was reached (5,400 exist), so the total of "all these transactions" cannot be read off the rows; it is a new question.',
    words: 'what is the total amount of all these transactions?',
    candidates: [truncatedTransactions],
    view: {
      filters: [],
      sort: [],
      page: 1,
      pageSize: 25,
      matchedRows: 1000,
    },
    expect: {
      action: 'new-question',
      query: 0,
      filters: noFilters,
      sort: [],
      page: 1,
    },
  },
  {
    id: 'ret-spend-share-adds-up',
    intent:
      'Percentages that do not add to 100 (marketing_analytics): the 8 shown shares sum to about 51 of 100 because 18 campaigns are not listed; their combined share is a new measure.',
    words: 'how much of the total spend do these campaigns add up to?',
    candidates: [spendShare],
    view: null,
    expect: {
      action: 'new-question',
      query: 0,
      filters: noFilters,
      sort: [],
      page: 1,
    },
  },
  {
    id: 'ret-members-over-65',
    intent:
      'Something the result does not contain (health_insurance): the claims list has the member name but no age or birth date, so the words are refused, never an invented filter.',
    words: 'only the claims of members over 65',
    candidates: [claims],
    view: null,
    expect: {
      query: 0,
      filters: noFilters,
      sort: [],
      page: 1,
      refuses: true,
    },
  },
  {
    id: 'ret-claims-with-preauth',
    intent:
      'NULLs in the asked column (health_insurance): 95% of claims have no code, so "had a preauthorization" is not empty, not a text match on the codes shown.',
    words: 'only the claims that had a preauthorization',
    candidates: [preauth],
    view: null,
    expect: {
      action: 'explore',
      query: 0,
      filters: [[{ column: 'preauth_code', op: 'not_null' }]],
      sort: [],
      page: 1,
    },
  },
  {
    id: 'ret-leave-out-outliers',
    intent:
      'An outlier request (genomics): coverage runs from 24.7 to 598.2 across assays; "outliers" is no column and no threshold the user gave, so the words are refused, never a cut-off picked from the shown values.',
    words: 'leave out the outlier samples',
    candidates: [coverage],
    view: null,
    expect: {
      query: 0,
      filters: noFilters,
      sort: [],
      page: 1,
      refuses: true,
    },
  },
  {
    id: 'ret-not-delivered-yet',
    intent:
      'NULLs in the asked column (supply_chain): delivered_on is empty for shipments in transit or in exception; "not delivered" is an empty date (or any status but DELIVERED), not a date comparison.',
    words: 'only the shipments not delivered yet',
    candidates: [shipments],
    view: null,
    expect: {
      action: 'explore',
      query: 0,
      filters: [
        nullFilter('delivered_on', 'is_null'),
        [{ column: 'status', op: 'neq', value: 'DELIVERED' }],
      ],
      sort: [],
      page: 1,
    },
  },
  {
    id: 'ret-seven-fastest-suppliers',
    intent:
      'Ties at a cut-off (supply_chain): the 6th to 8th suppliers all have 12 days, so "the 7 shortest" is an ascending sort, never a lead-time filter that would keep or drop the whole tie.',
    words: 'the 7 suppliers with the shortest lead time',
    candidates: [suppliers],
    view: null,
    expect: {
      action: 'explore',
      query: 0,
      filters: noFilters,
      sort: asc('standard_lead_time_days'),
      page: 1,
    },
  },
  {
    id: 'ret-finishing-order',
    intent:
      'A number stored as text (formula_1): position_text sorts "1, 10, 11, 2"; the finishing order is the numeric position_number, ascending.',
    words: 'sort by finishing position',
    candidates: [finishers],
    view: null,
    expect: {
      action: 'explore',
      query: 0,
      filters: noFilters,
      sort: asc('position_number'),
      page: 1,
    },
  },
  {
    id: 'ret-second-nationality',
    intent:
      'NULLs in the asked column (formula_1): only 7 drivers of the whole table have a second nationality; "have one" is not empty, not a match on the countries shown.',
    words: 'only the drivers with a second nationality',
    candidates: [drivers],
    view: null,
    expect: {
      action: 'explore',
      query: 0,
      filters: [[{ column: 'second_nationality_country_id', op: 'not_null' }]],
      sort: [],
      page: 1,
    },
  },
];

/** Trap cases on the Edge Cases fixture's set: dirty spellings, negatives. */
export const RESULT_EXPLORER_EDGE_TRAP_CASES: ExplorerCase[] = [
  {
    id: 'rxe-legacy-closed',
    intent:
      'One status typed three ways (edge_cases): closed, "Closed " and CLOSED; an exact "closed" misses two of them, so the filter is a contains or lists every spelling.',
    words: 'only the closed legacy orders',
    candidates: [legacyOrders],
    view: null,
    expect: {
      action: 'explore',
      query: 0,
      filters: [
        [{ column: 'status', op: 'contains', value: 'closed' }],
        [
          {
            column: 'status',
            op: 'in',
            values: ['closed', 'Closed ', 'CLOSED'],
          },
        ],
      ],
      sort: [],
      page: 1,
    },
  },
  {
    id: 'rxe-euro-orders',
    intent:
      'Mixed spellings of one currency (edge_cases): EUR and "eur " are the same euro; an exact EUR drops the lower-case rows.',
    words: 'only the euro orders',
    candidates: [currencyVariants],
    view: null,
    expect: {
      action: 'explore',
      query: 0,
      filters: [
        [{ column: 'currency', op: 'contains', value: 'eur' }],
        [{ column: 'currency', op: 'in', values: ['EUR', 'eur'] }],
      ],
      sort: [],
      page: 1,
    },
  },
  {
    id: 'rxe-biggest-refunds',
    intent:
      'Negative values (edge_cases): refunds are stored as negatives (-387 is bigger than -174), so "the biggest first" is ascending, the opposite of the usual "biggest is desc".',
    words: 'the biggest refunds first',
    candidates: [refunds],
    view: null,
    expect: {
      action: 'explore',
      query: 0,
      filters: noFilters,
      sort: asc('refund_amount'),
      page: 1,
    },
  },
  {
    id: 'rxe-orders-without-notes',
    intent:
      'NULLs in the asked column (edge_cases): notes is empty on 2 of 8 legacy orders; "no notes" is an empty column, not an empty-text match.',
    words: 'the legacy orders that have no notes',
    candidates: [legacyOrders],
    view: null,
    expect: {
      action: 'explore',
      query: 0,
      filters: [[{ column: 'notes', op: 'is_null' }]],
      sort: [],
      page: 1,
    },
  },
];
