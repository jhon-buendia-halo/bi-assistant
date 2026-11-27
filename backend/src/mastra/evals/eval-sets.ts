import type { AssistantEvalSet, EvalTarget } from './assistant.evals';
import {
  INSIGHTS_ANALYST_EVAL_AGENT_KEY,
  INSIGHTS_ANALYST_EVAL_SET,
  insightsAnalystEvalTarget,
} from './insights-analyst.evals';
import {
  RESULT_EXPLORER_EVAL_AGENT_KEY,
  RESULT_EXPLORER_EDGE_EVAL_SET,
  RESULT_EXPLORER_EVAL_SET,
  resultExplorerEvalTarget,
} from './result-explorer.evals';
import {
  QUERY_EXPLAINER_EVAL_AGENT_KEY,
  QUERY_EXPLAINER_EVAL_SET,
  QUERY_EXPLAINER_TRAP_EVAL_SETS,
  queryExplainerEvalTarget,
} from './query-explainer.evals';
import {
  BI_ANALYST_EVAL_AGENT_KEY,
  BI_ANALYST_EVAL_SETS,
} from './bi-analyst.evals';
import { biAnalystEvalTarget } from './bi-analyst-eval-target';
import { INSIGHTS_ANALYST_EDGE_EVAL_SET } from './insights-analyst-edge.evals';
import { INSIGHTS_ANALYST_RETAIL_EVAL_SET } from './insights-analyst-retail.evals';
import { AVERY_EVAL_SET } from './avery-workflow.evals';
import { INSIGHTS_LEAD_EVAL_SET } from './insights-lead.evals';
import { INSIGHTS_LEAD_DATA_EVAL_SETS } from './insights-lead-data.evals';
import {
  INSIGHTS_LEAD_EVAL_TARGET,
  insightsLeadEvalTarget,
} from './insights-lead-target';
import {
  MATRIX_EXPLAIN_EVAL_SET,
  MATRIX_READINESS_EVAL_SET,
  MATRIX_TRAPS_EVAL_SET,
} from './persona-matrix.evals';
import { INSIGHTS_LEAD_AGENT_KEY } from '../agents/insights-lead-catalog';
import { loadEvalSets, type EvalCaseDefinition } from './eval-set-files';
import { toAssistantEvalSets } from './eval-check-scorers';
import {
  AVERY_WORKFLOW_EVAL_TARGET,
  averyWorkflowEvalTarget,
} from './avery-workflow-target';
import { DATA_READINESS_ASSESSOR_EVAL_SET } from './data-readiness-assessor.evals';
import { DATA_READINESS_ASSESSOR_TRAP_SETS } from './data-readiness-assessor-traps.evals';
import {
  DATA_READINESS_ASSESSOR_EVAL_TARGET,
  dataReadinessAssessorEvalTarget,
} from './data-readiness-assessor-target';

/**
 * Every eval set, of every agent that has evals (agents.md 8.1): Insights
 * Analyst's, the Query Explainer's, the Result Explorer's, Clara's, Avery's,
 * Elena's (her own and the four data sets ported from the assistant) and
 * Dana's. A set runs on the agent its `agentKey` names.
 */
/**
 * Whether a bank case can still pass, by the reasons the ported sets dropped
 * theirs (`insights-lead-data.evals.ts`): not one that needs a visual built
 * (`builtVisual` other than `built: false`, `visualKeywords`, a
 * `create_visual` call), as the visual designer is gone, and not one with a
 * tool selection (`agentTools`), which needs a user agent's draft run.
 */
function portable(evalCase: EvalCaseDefinition): boolean {
  if (evalCase.agentTools) return false;
  return !evalCase.checks.some(
    (check) =>
      (check.type === 'builtVisual' && check.args?.built !== false) ||
      check.type === 'visualKeywords' ||
      (check.type === 'calledTool' && check.args.tool === 'create_visual'),
  );
}

/**
 * Elena's data sets (agents.md 8.1): the four ported from the assistant and
 * the question bank files (ADR-0015, BA-9), whose owner, Emily, she
 * replaced. Every bank set runs on her target (one whole run of her
 * conversation); `EVAL_TARGET=insights-analyst` puts the same questions to
 * Michael's turn (R252). A bank set whose id a ported set holds
 * (`world-cup`, `world-cup-rest`, `formula-1`) is merged into it: one set
 * per dataset, the ported set's name, description and cases first, then
 * every bank case whose id it does not hold (a shared id is the same
 * question, so the ported case stays). Left out, as the port left them out:
 * the memory sets, whose arms ran on the removed assistant only, and every
 * case that no run can pass now (`portable`).
 */
function insightsLeadDataSets(): AssistantEvalSet[] {
  const definitions = loadEvalSets().map((set) => ({
    ...set,
    cases: set.cases.filter(portable),
  }));
  const bank = toAssistantEvalSets(definitions, INSIGHTS_LEAD_AGENT_KEY)
    .filter((set) => !set.cases.some((evalCase) => evalCase.memoryChecks))
    .map((set) => ({ ...set, target: INSIGHTS_LEAD_EVAL_TARGET }));
  const bankById = new Map(bank.map((set) => [set.id, set]));
  const merged = INSIGHTS_LEAD_DATA_EVAL_SETS.map((ported) => {
    const extra = bankById.get(ported.id);
    if (!extra) return ported;
    const held = new Set(ported.cases.map((evalCase) => evalCase.id));
    return {
      ...ported,
      cases: [
        ...ported.cases,
        ...extra.cases.filter((evalCase) => !held.has(evalCase.id)),
      ],
    };
  });
  const portedIds = new Set(INSIGHTS_LEAD_DATA_EVAL_SETS.map((set) => set.id));
  return [...merged, ...bank.filter((set) => !portedIds.has(set.id))];
}

export const EVAL_SETS: AssistantEvalSet[] = [
  ...insightsLeadDataSets(),
  INSIGHTS_ANALYST_EDGE_EVAL_SET,
  INSIGHTS_ANALYST_RETAIL_EVAL_SET,
  INSIGHTS_ANALYST_EVAL_SET,
  QUERY_EXPLAINER_EVAL_SET,
  ...QUERY_EXPLAINER_TRAP_EVAL_SETS,
  RESULT_EXPLORER_EVAL_SET,
  RESULT_EXPLORER_EDGE_EVAL_SET,
  ...BI_ANALYST_EVAL_SETS,
  AVERY_EVAL_SET,
  INSIGHTS_LEAD_EVAL_SET,
  DATA_READINESS_ASSESSOR_EVAL_SET,
  ...DATA_READINESS_ASSESSOR_TRAP_SETS,
  MATRIX_EXPLAIN_EVAL_SET,
  MATRIX_READINESS_EVAL_SET,
  MATRIX_TRAPS_EVAL_SET,
];

/** The registry key a set runs on. */
export function evalSetAgentKey(set: Pick<AssistantEvalSet, 'agentKey'>) {
  return set.agentKey;
}

/** The sets of one agent; empty for an agent without evals. */
export function evalSetsFor(agentKey: string): AssistantEvalSet[] {
  return EVAL_SETS.filter((set) => evalSetAgentKey(set) === agentKey);
}

/** Whether an agent has evals to run (agents.md 8). */
export function hasEvals(agentKey: string): boolean {
  return evalSetsFor(agentKey).length > 0;
}

/**
 * The eval targets that an isolated call or a second target of an agent
 * runs on, by target id (`AssistantEvalSet.target`, else the set's
 * `agentKey`). Each factory gets the sets that run on it (`setsOfTarget`),
 * so a set builder registers its set in `EVAL_SETS` and adds nothing here.
 * An agent's own target is not in this map: `evalTargetFor` builds it.
 */
const EVAL_TARGET_FACTORIES: Record<
  string,
  (sets: AssistantEvalSet[]) => EvalTarget
> = {
  [BI_ANALYST_EVAL_AGENT_KEY]: (sets) => biAnalystEvalTarget(sets),
  [AVERY_WORKFLOW_EVAL_TARGET]: (sets) => averyWorkflowEvalTarget(sets),
  [INSIGHTS_LEAD_EVAL_TARGET]: (sets) => insightsLeadEvalTarget(sets),
  [DATA_READINESS_ASSESSOR_EVAL_TARGET]: (sets) =>
    dataReadinessAssessorEvalTarget(sets),
};

/** The target id a set runs on: its `target`, else its agent's key. */
export function evalSetTargetId(
  set: Pick<AssistantEvalSet, 'agentKey' | 'target'>,
): string {
  return set.target ?? evalSetAgentKey(set);
}

/** The registered sets that run on one target id. */
export function setsOfTarget(targetId: string): AssistantEvalSet[] {
  return EVAL_SETS.filter((set) => evalSetTargetId(set) === targetId);
}

/**
 * The one target id of the sets a run touches, or an error when they span
 * several targets — like samples, one run is one target. `fallback` is the
 * id when there are no sets.
 */
export function targetIdOfSets(
  sets: Pick<AssistantEvalSet, 'agentKey' | 'target'>[],
  fallback: string,
): { targetId: string } | { error: string } {
  const ids = [...new Set(sets.map(evalSetTargetId))];
  if (ids.length === 0) return { targetId: fallback };
  if (ids.length > 1) {
    return {
      error: `The selected questions run on several targets (${ids.join(', ')}) — run one set at a time`,
    };
  }
  return { targetId: ids[0] };
}

/**
 * The target id the selected cases run on (every case of the agent when
 * none are named), or an error when they span several targets.
 */
export function evalTargetIdFor(
  agentKey: string,
  caseIds?: string[],
): { targetId: string } | { error: string } {
  const wanted = caseIds ? new Set(caseIds) : undefined;
  return targetIdOfSets(
    evalSetsFor(agentKey).filter(
      (set) => !wanted || set.cases.some((evalCase) => wanted.has(evalCase.id)),
    ),
    agentKey,
  );
}

/**
 * The eval target of one run of `agentKey`'s sets; `caseIds` names the
 * cases of a selection, which pick the set and so its target. Throws for
 * an agent without evals: `Agent "<key>" has no evals to run`.
 */
export function evalTargetFor(
  agentKey: string,
  caseIds?: string[],
): EvalTarget {
  const picked = evalTargetIdFor(agentKey, caseIds);
  if ('error' in picked) throw new Error(picked.error);
  return evalTargetOf(picked.targetId, agentKey);
}

/** The target of one target id: a registered factory, else the agent's own. */
export function evalTargetOf(targetId: string, agentKey: string): EvalTarget {
  const factory = EVAL_TARGET_FACTORIES[targetId];
  if (factory) return factory(setsOfTarget(targetId));
  // Insights Analyst runs his own sets and `matrix-traps` on his turn, and
  // any other set `EVAL_TARGET=insights-analyst` puts to him (agents.md 8.1).
  if (agentKey === INSIGHTS_ANALYST_EVAL_AGENT_KEY) {
    const own = insightsAnalystEvalTarget();
    const ownIds = new Set(own.sets.map((set) => set.id));
    return {
      ...own,
      sets: [
        ...own.sets,
        ...setsOfTarget(targetId).filter((set) => !ownIds.has(set.id)),
      ],
    };
  }
  if (agentKey === QUERY_EXPLAINER_EVAL_AGENT_KEY)
    return queryExplainerEvalTarget();
  if (agentKey === RESULT_EXPLORER_EVAL_AGENT_KEY)
    return resultExplorerEvalTarget();
  throw new Error(`Agent "${agentKey}" has no evals to run`);
}

/**
 * The agent the named cases run on: the one agent whose sets hold them all.
 * An error when they belong to no set or to several agents' sets.
 */
export function agentForCases(
  caseIds: string[],
): { agentKey: string } | { error: string } {
  const wanted = new Set(caseIds);
  const keys = new Set(
    EVAL_SETS.filter((set) => set.cases.some((c) => wanted.has(c.id))).map(
      evalSetAgentKey,
    ),
  );
  if (keys.size === 0) {
    return { error: 'No question set matches the selected questions' };
  }
  if (keys.size > 1) {
    return {
      error: `The selected questions run on several agents (${[...keys].join(', ')}) — run one agent's questions at a time`,
    };
  }
  return { agentKey: [...keys][0] };
}
