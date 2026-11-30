import type { EvalRunView } from '../agents/eval-runs.service';
import type {
  AgentQualityPage,
  AgentQualityRow,
} from './entities/agent-quality.entity';
import { estimateCostUsd } from './model-prices';
import { percentile } from './usage-summary';
import { num } from './span-values';

/** Injection token of the catalogue of agents with eval sets. */
export const AGENT_QUALITY_CATALOGUE = 'AGENT_QUALITY_CATALOGUE';

/** The model of a run that recorded none (monitoring R61). */
export const UNKNOWN_MODEL = 'Unknown';

/** One built-in agent with eval sets, as plain data. */
export interface QualityAgent {
  /** Registry key (`eval_runs.agentKey`). */
  key: string;
  /** Mastra agent id (span `entityId`). */
  agentId: string;
  name: string;
  role: string;
  sets: { id: string; name: string; caseIds: string[] }[];
}

/** One live model call (a `model_generation` outside eval runs). */
export interface LiveCall {
  agentId: string | null;
  startedAt: Date | string;
  endedAt: Date | string | null;
  status: string;
  model: string;
  inputTokens: unknown;
  outputTokens: unknown;
  cacheReadTokens: unknown;
  cacheWriteTokens: unknown;
}

export interface QualityFilter {
  agent?: string;
  set?: string;
  model?: string;
  from: Date | null;
  to: Date;
}

export interface QualityInput {
  agents: QualityAgent[];
  /** Every run of each agent, by registry key; any status. */
  runs: Map<string, EvalRunView[]>;
  /** The live calls in scope (agent ids, period and model already applied). */
  liveCalls: LiveCall[];
  /** Distinct live call models of the agents' ids (never filtered). */
  liveModels: string[];
  filter: QualityFilter;
}

/** A completed run with its set, model and provider read as monitoring R61. */
export interface NormalisedRun {
  run: EvalRunView;
  setId: string | null;
  model: string;
  provider: string | null;
  /** `finishedAt`, else `startedAt`. */
  at: Date;
}

/**
 * The completed runs of one agent, set derived for old runs (the single set
 * whose cases hold every one of the run's `caseIds`), model `Unknown` and
 * provider null when not stored, newest first.
 */
export function normaliseRuns(
  agent: QualityAgent,
  runs: EvalRunView[],
): NormalisedRun[] {
  const out: NormalisedRun[] = [];
  for (const run of runs) {
    if (run.status !== 'completed') continue;
    let setId: string | null;
    if (run.setId !== undefined) {
      setId = run.setId;
    } else {
      const wanted = run.caseIds ?? [];
      const holders = agent.sets.filter(
        (set) =>
          wanted.length > 0 && wanted.every((id) => set.caseIds.includes(id)),
      );
      setId = holders.length === 1 ? holders[0].id : null;
    }
    const at = new Date(run.finishedAt ?? run.startedAt);
    out.push({
      run,
      setId,
      model: run.model ? run.model : UNKNOWN_MODEL,
      provider: run.provider ?? null,
      at: Number.isNaN(at.getTime()) ? new Date(0) : at,
    });
  }
  return out.sort((a, b) => b.at.getTime() - a.at.getTime());
}

function inScope(run: NormalisedRun, filter: QualityFilter): boolean {
  if (filter.set !== undefined && run.setId !== filter.set) return false;
  if (filter.from && run.at < filter.from) return false;
  if (run.at > filter.to) return false;
  if (filter.model !== undefined && run.model !== filter.model) return false;
  return true;
}

type Pass3 = NonNullable<AgentQualityRow['eval']['pass3']>;

type CaseResult = EvalRunView['results'][number];

/** One answer the agent gave: an attempt of a repeated question, else the result. */
interface Answer {
  passed: boolean;
  toolCalls: { error?: unknown }[];
  durationMs: number | null;
  costUsd: number | null;
}

/**
 * Every answer of a question result, newest first (monitoring R63): its
 * attempts when the run repeated the question, else the result itself.
 */
export function answersOf(result: CaseResult): Answer[] {
  const one = (a: {
    passed: boolean;
    toolCalls?: { error?: unknown }[];
    durationMs?: number;
    costUsd?: number | null;
    usage?: { calls: number; unreportedCalls: number }[];
  }): Answer => {
    // Missing usage is not zero usage (eval-usage rule 2): an answer whose
    // calls reported no tokens has no known cost.
    const usage = a.usage ?? [];
    const unreported =
      usage.some((u) => u.unreportedCalls > 0) &&
      usage.every((u) => u.calls === 0);
    return {
      passed: a.passed === true,
      toolCalls: a.toolCalls ?? [],
      durationMs: typeof a.durationMs === 'number' ? a.durationMs : null,
      costUsd: typeof a.costUsd === 'number' && !unreported ? a.costUsd : null,
    };
  };
  if (result.attempts && result.attempts.length > 0) {
    return [...result.attempts].reverse().map(one);
  }
  return [one(result)];
}

/**
 * pass^3: the share of questions whose 3 latest answers on the model all
 * passed; an attempt of a repeated question is one answer (R63). `sets` are
 * the sets whose questions still count (default the agent's own).
 */
export function passCubed(
  agent: QualityAgent,
  runs: NormalisedRun[],
  model: string,
  set: string | undefined,
  sets: QualityAgent['sets'] = agent.sets,
): Pass3 {
  if (model === UNKNOWN_MODEL) return { state: 'unknown-model' };
  const current = new Set(
    sets
      .filter((s) => set === undefined || s.id === set)
      .flatMap((s) => s.caseIds),
  );
  const perCase = new Map<string, boolean[]>();
  for (const { run } of runs) {
    for (const result of run.results) {
      if (!current.has(result.id)) continue;
      const list = perCase.get(result.id) ?? [];
      list.push(...answersOf(result).map((a) => a.passed));
      perCase.set(result.id, list);
    }
  }
  let eligible = 0;
  let allPassed = 0;
  let most = 0;
  for (const list of perCase.values()) {
    most = Math.max(most, Math.min(list.length, 2));
    if (list.length < 3) continue;
    eligible += 1;
    if (list.slice(0, 3).every(Boolean)) allPassed += 1;
  }
  if (eligible === 0) {
    return { state: 'needs-runs', runs: most as 0 | 1 | 2 };
  }
  return {
    state: 'ok',
    value: allPassed / eligible,
    cases: eligible,
    totalCases: perCase.size,
  };
}

const NO_EVAL: AgentQualityRow['eval'] = {
  state: 'none',
  model: null,
  provider: null,
  runs: 0,
  lastRun: null,
  pass3: null,
  questions: 0,
  answers: 0,
  toolCalls: 0,
  toolCallsPerQuestion: null,
  toolErrorRate: null,
  p95Ms: null,
  costPerAnswerUsd: null,
};

/** The eval half of a row (monitoring R61-R64a). */
export function evalFigures(
  agent: QualityAgent,
  all: EvalRunView[],
  filter: QualityFilter,
  sets: QualityAgent['sets'] = agent.sets,
): AgentQualityRow['eval'] {
  const completed = normaliseRuns(agent, all);
  if (completed.length === 0) return { ...NO_EVAL };
  const scoped = completed.filter((run) => inScope(run, filter));
  const model = filter.model ?? scoped[0]?.model;
  const onModel = scoped.filter((run) => run.model === model);
  if (model === undefined || onModel.length === 0) {
    return { ...NO_EVAL, state: 'no-match' };
  }
  const last = onModel[0];
  const results = onModel.flatMap(({ run }) => run.results);
  const answers = results.flatMap(answersOf);
  const calls = answers.flatMap((answer) => answer.toolCalls);
  const failed = calls.filter((call) => !!call.error).length;
  const durations = answers
    .flatMap((a) => (a.durationMs === null ? [] : [a.durationMs]))
    .sort((a, b) => a - b);
  const costs = answers.flatMap((a) => (a.costUsd === null ? [] : [a.costUsd]));
  return {
    state: 'ok',
    model,
    provider: last.provider,
    runs: onModel.length,
    lastRun: {
      jobId: last.run.jobId,
      at: last.at.toISOString(),
      passed: last.run.results.filter((r) => r.passed).length,
      total: last.run.results.length,
    },
    pass3: passCubed(agent, onModel, model, filter.set, sets),
    questions: new Set(results.map((r) => r.id)).size,
    answers: answers.length,
    toolCalls: calls.length,
    toolCallsPerQuestion:
      answers.length === 0 ? null : calls.length / answers.length,
    toolErrorRate: calls.length === 0 ? null : failed / calls.length,
    p95Ms: durations.length === 0 ? null : percentile(durations, 0.95),
    costPerAnswerUsd:
      costs.length === 0
        ? null
        : costs.reduce((sum, c) => sum + c, 0) / costs.length,
  };
}

/** The live half of a row (monitoring R65). */
export function liveFigures(calls: LiveCall[]): AgentQualityRow['live'] {
  const durations: number[] = [];
  let cost = 0;
  let priced = 0;
  for (const call of calls) {
    if (call.status !== 'running' && call.endedAt) {
      const ms =
        new Date(call.endedAt).getTime() - new Date(call.startedAt).getTime();
      if (Number.isFinite(ms)) durations.push(ms);
    }
    const estimate = estimateCostUsd(call.model, {
      inputTokens: num(call.inputTokens),
      outputTokens: num(call.outputTokens),
      cacheReadTokens: num(call.cacheReadTokens),
      cacheWriteTokens: num(call.cacheWriteTokens),
    });
    if (estimate !== null) {
      cost += estimate;
      priced += 1;
    }
  }
  durations.sort((a, b) => a - b);
  return {
    calls: calls.length,
    p95Ms: durations.length === 0 ? null : percentile(durations, 0.95),
    pricedCalls: priced,
    costPerCallUsd: priced === 0 ? null : cost / priced,
  };
}

/**
 * The runs regrouped by the agent that answered (R61): a run whose questions
 * went to another target (`EVAL_TARGET`, agents-evals R252) belongs to that
 * target's row, not to the set's agent. An old run with no `setId` gets its
 * set from the set's agent first, the only agent whose sets hold its cases.
 */
export function byRunTarget(
  runs: Map<string, EvalRunView[]>,
  agents: QualityAgent[] = [],
): Map<string, EvalRunView[]> {
  const out = new Map<string, EvalRunView[]>();
  for (const [key, list] of runs) {
    if (!out.has(key)) out.set(key, []);
    const own = agents.find((a) => a.key === key);
    for (const run of list) {
      const owner = run.target ?? key;
      const into = out.get(owner) ?? [];
      const setId =
        run.target && run.setId === undefined && own
          ? (normaliseRuns(own, [run])[0]?.setId ?? undefined)
          : undefined;
      into.push(setId ? { ...run, setId } : run);
      out.set(owner, into);
    }
  }
  return out;
}

function byName(a: string, b: string): number {
  return a.localeCompare(b);
}

/** The whole page. */
export function buildAgentQualityPage(input: QualityInput): AgentQualityPage {
  const { agents, liveCalls, filter } = input;
  const runs = byRunTarget(input.runs, agents);
  const sorted = [...agents].sort((a, b) => byName(a.name, b.name));
  const allSets = agents.flatMap((a) => a.sets);

  // A set's row is its owner's, plus every agent that ran its questions as
  // another target (R60a).
  const ranSet = (agent: QualityAgent): boolean =>
    normaliseRuns(agent, runs.get(agent.key) ?? []).some(
      (run) => run.setId === filter.set,
    );
  const shown = sorted.filter((agent) => {
    if (filter.agent !== undefined && agent.key !== filter.agent) return false;
    if (filter.set === undefined) return true;
    return agent.sets.some((s) => s.id === filter.set) || ranSet(agent);
  });

  const rows: AgentQualityRow[] = shown.map((agent) => ({
    agentKey: agent.key,
    agentId: agent.agentId,
    name: agent.name,
    role: agent.role,
    eval: evalFigures(agent, runs.get(agent.key) ?? [], filter, allSets),
    live: liveFigures(liveCalls.filter((c) => c.agentId === agent.agentId)),
  }));

  const models = new Set<string>(input.liveModels.filter((m) => m !== ''));
  let unknown = false;
  for (const agent of sorted) {
    for (const run of normaliseRuns(agent, runs.get(agent.key) ?? [])) {
      if (run.model === UNKNOWN_MODEL) unknown = true;
      else models.add(run.model);
    }
  }
  const facetModels = [...models].sort(byName);
  if (unknown) facetModels.push(UNKNOWN_MODEL);

  return {
    from: filter.from ? filter.from.toISOString() : null,
    to: filter.to.toISOString(),
    rows,
    facets: {
      agents: sorted.map((a) => ({ key: a.key, name: a.name })),
      sets: sorted.flatMap((a) =>
        [...a.sets]
          .sort((x, y) => byName(x.name, y.name))
          .map((s) => ({ id: s.id, name: s.name, agentKey: a.key })),
      ),
      models: facetModels,
    },
  };
}
