import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { API_BASE_URL } from '../../../core/config/api.config';

/** `official` = the assistant, `system` = the five helpers, `user` = built in the hub. */
export type AgentKind = 'official' | 'system' | 'user';
export type AgentStatus = 'builtin' | 'draft' | 'live';
export type AgentOwner = 'Official' | 'System' | 'You';

/** The specialty the hub groups an agent under (api.md 33, agents.md 1.2). */
export type AgentDomain =
  | 'data-foundations'
  | 'analysis'
  | 'sql'
  | 'storytelling'
  | 'quality'
  | 'general';

/** The tools an agent's author can switch on or off (agents-evals R55). */
export type AgentToolId = 'sample_rows' | 'ask_clarification';

/** A user agent's stored configuration (draft or Live version). */
export interface AgentConfig {
  name: string;
  /** Optional job title shown under the name (api.md 41). */
  role?: string;
  /** The hub section the agent shows in; absent = General (api.md 41). */
  domain?: AgentDomain;
  description: string;
  instructions: string;
  datasets: string[];
  starterQuestions: string[];
  /** Absent on a draft saved before tools could be chosen: both. */
  tools?: AgentToolId[];
  /** Ids of the in-app skills the agent uses (R43); absent: none. */
  skills?: string[];
  model?: string;
  reasoningEffort?: 'low' | 'medium' | 'high';
}

export interface Agent {
  /** Registry key of a built-in agent, or a user agent's id. */
  key: string;
  id: string;
  /** The persona's human name (api.md 33). */
  name: string;
  /** The persona's job title; empty when a user agent has none. */
  role?: string;
  /** A built-in persona's first-person intro; empty for a user agent (api.md 33). */
  intro?: string;
  /** The specialty the hub groups the agent under; absent reads as General. */
  domain?: AgentDomain;
  description: string;
  tools: string[];
  /** The workflows whose steps call the agent (api.md 33-34). */
  usedInWorkflows?: { id: string; name: string }[];
  kind?: AgentKind;
  status?: AgentStatus;
  pinned?: boolean;
  owner?: AgentOwner;
  hasUnpublishedChanges?: boolean;
  /** Dataset names in the effective configuration that no longer exist. */
  missingDatasets?: string[];
  datasets?: string[];
  starterQuestions?: string[];
}

export interface AgentToolDetail {
  name: string;
  description: string;
  inputs: string[];
}

export interface AgentMemoryDetail {
  storage: string | null;
  lastMessages: number | false | null;
  semanticRecall: boolean;
  workingMemory: boolean;
  generateTitle: boolean;
}

/** Where a library tool is linked from, for a user agent (api.md 34). */
export type ToolLinkStatus = 'always-on' | 'linked' | 'not-linked';

export interface AgentToolLink {
  name: string;
  status: ToolLinkStatus;
  linkedVia: { instructions: boolean; skills: string[] };
}

/** One step of a workflow-backed agent's turn (api.md 34, agents-evals R108). */
export interface AgentWorkflowStep {
  id: string;
  title: string;
  kind: 'code' | 'agent';
  summary: string;
  input: string[];
  output: string[];
  /** The agent step only: its persona's name and job title, tools and step limit. */
  agent?: { name: string; role?: string; tools: string[]; maxSteps: number };
  exits: { label: string; outcome: 'fails' | 'stops' | 'waits' }[];
}

/** A workflow-backed agent's turn workflow, its steps in run order. */
export interface AgentWorkflow {
  id: string;
  steps: AgentWorkflowStep[];
}

/** The LLM the agent runs on; the key is never sent, only whether it is set. */
export interface AgentLlm {
  provider: string | null;
  providerName: string | null;
  model: string | null;
  apiKeyConfigured: boolean;
  maxOutputTokens: number | null;
  reasoningEffort: string | null;
}

/** A built-in agent's editable system prompt (api.md 34, BA-224). */
export interface AgentPromptView {
  /** As served: the override, else the shipped text. */
  editable: string;
  shipped: string;
  modified: boolean;
  builtInChanged: boolean;
  /** True for the assistant: `[[tool:…]]` links are allowed. */
  linksAllowed: boolean;
  updatedAt: string | null;
}

export interface AgentDetail extends Agent {
  /** Built-in agents only: the editable system prompt and its override state. */
  prompt?: AgentPromptView;
  /** User agents only: each library tool with its link status. */
  toolLinks?: AgentToolLink[];
  /** Workflow-backed built-in agents only (Insights Analyst). */
  workflow?: AgentWorkflow;
  /**
   * The workflows whose steps call this agent, in catalogue order (api.md
   * 34): Insights Analyst for `insights-analyst`, empty for every other
   * agent (agents are a library, not workflows).
   */
  usedInWorkflows: { id: string; name: string }[];
  /** The LLM configuration the agent uses (LLM Config tab). */
  llm?: AgentLlm;
  /** User agents only: the working copy and the published copy. */
  draft?: AgentConfig;
  live?: AgentConfig;
  /** Built-in conversational agents only (Elena): the workflow id her conversation runs on (api.md 34). */
  conversation?: { workflowId: string };
  /** The agent's prompt template, flattened to text. */
  instructions: string;
  toolDetails: AgentToolDetail[];
  memory: AgentMemoryDetail | null;
  model: { id: string; provider: string } | null;
}

export interface AgentEvalCheck {
  id: string;
  name: string;
  description: string;
}

/** Which half of a set a question belongs to (data-model 4.9). */
export type AgentEvalSplit = 'dev' | 'held-out';

export interface AgentEvalCase {
  id: string;
  question: string;
  /** What the question probes for. */
  intent: string;
  checks: AgentEvalCheck[];
  /** The one primary kind of question it is, e.g. `lookup`. */
  category?: string;
  split?: AgentEvalSplit;
}

/** A named group of eval questions sharing one fixture. */
export interface AgentEvalSet {
  id: string;
  name: string;
  /** What the set covers and what it needs to run. */
  description: string;
  cases: AgentEvalCase[];
}

export interface EvalToolCall {
  name: string;
  input?: string;
  output?: string;
  error?: string;
}

/**
 * How a check or a question came out. `not-scored` is a judge check on a run
 * with the judge off, or a question whose only unsettled checks are those.
 */
export type EvalStatus = 'passed' | 'failed' | 'not-scored';

export interface EvalCheckResult {
  id: string;
  description: string;
  score: number;
  /** True only when `status` is `passed`. */
  passed: boolean;
  /** Absent on runs stored before statuses existed: read `passed`. */
  status?: EvalStatus;
  /** The BA-9 criterion the check measures (D1…, G1…, I1…, C1…). */
  criterion?: string;
  /** Why the check failed or was not scored, when known. */
  reason?: string;
}

/** One agent's token use in an attempt or run (api.md 2.6, R219). */
export interface ModelUsageEntry {
  agent: 'assistant' | 'sql-fixer' | 'designer' | 'judge' | 'memory';
  /** Without provider prefix, lower case: `gpt-4o-mini`. */
  model: string;
  inputTokens: number;
  /** Part of `inputTokens`. */
  cachedInputTokens: number;
  outputTokens: number;
  /** Part of `outputTokens`. */
  reasoningTokens: number;
  calls: number;
  /** Calls that came back with no token counts. */
  unreportedCalls: number;
}

export interface ModelRate {
  inputPerMillionUsd: number;
  cachedInputPerMillionUsd?: number;
  outputPerMillionUsd: number;
  source?: string;
  readOn?: string;
}

/** The memory arm a run used (R231, R246). */
export type EvalMemoryArm = 'none' | 'mastra' | 'hindsight-mastra';

/** What the memory held and recalled for an attempt (R240, R245). */
export interface EvalMemoryRecord {
  scope: string;
  /** Every item the memory held after the teach step, as the port lists it. */
  held: { kind: string; documentId?: string; text: string }[];
  recalled: { documentId: string; kind: string; content: string }[];
  summary?: string;
  /** Milliseconds the recall took. */
  recallMs?: number;
}

/** One try of a question when the run repeats (R211). */
export interface EvalAttempt {
  /** 1-based. */
  attempt: number;
  status: EvalStatus;
  passed: boolean;
  scores: Record<string, number>;
  checkResults: EvalCheckResult[];
  answer: string;
  toolCalls: EvalToolCall[];
  error?: string;
  durationMs: number;
  /** Absent under the memory arm `none`. */
  memory?: EvalMemoryRecord;
  usage: ModelUsageEntry[];
  costUsd: number | null;
}

export interface AgentEvalCaseResult {
  id: string;
  question: string;
  /** Score per scorer id, 0..1. */
  scores: Record<string, number>;
  checkResults: EvalCheckResult[];
  /** The agent's final answer. */
  answer: string;
  /** The tool calls the agent made, in order. */
  toolCalls: EvalToolCall[];
  /** True only when `status` is `passed`. */
  passed: boolean;
  /** Absent on runs stored before statuses existed: read `passed`. */
  status?: EvalStatus;
  category?: string;
  /** Absent only on records an older server wrote (R215). */
  split?: AgentEvalSplit;
  error?: string;
  /** With several attempts, this and the fields above are the
   * representative attempt's. */
  durationMs: number;
  /** Attempts passed and made; absent on records an older server wrote. */
  passes?: number;
  runs?: number;
  flaky?: boolean;
  /** The representative attempt's; absent under the memory arm `none`. */
  memory?: EvalMemoryRecord;
  /** Only when `runs` is above 1. */
  attempts?: EvalAttempt[];
  /** Absent: not recorded (saved before usage was). */
  usage?: ModelUsageEntry[];
  /** Null: not priced. Absent: not recorded. */
  costUsd?: number | null;
}

/** What the run button sends; the API also takes `categories`. */
export type EvalJudgeChoice = 'off' | 'on';
/** Attempts per question the run button can send (R209). */
export type EvalRepeats = 1 | 3 | 5;
export type EvalJudgeMode = EvalJudgeChoice | 'categories';

/** Questions of one split, or of one split in one category (R212). */
export interface EvalSplitSummary {
  passed: number;
  failed: number;
  notScored: number;
  flaky: number;
  total: number;
  /** Wilson 95% of passed over scored, 0..1; absent with none scored. */
  interval?: { low: number; high: number };
}

export interface EvalCategoryTally {
  category: string;
  passed: number;
  failed: number;
  notScored: number;
  flaky?: number;
  total: number;
  dev?: EvalSplitSummary;
  heldOut?: EvalSplitSummary;
}

export interface EvalCriterionTally {
  criterion: string;
  passed: number;
  failed: number;
  total: number;
}

/** A finished run's counts, by question and by criterion. */
export interface EvalRunSummary {
  passed: number;
  failed: number;
  notScored: number;
  flaky?: number;
  bySplit?: { dev: EvalSplitSummary; heldOut: EvalSplitSummary };
  byCategory: EvalCategoryTally[];
  byCriterion: EvalCriterionTally[];
}

export interface EvalRunView {
  jobId: string;
  agentKey: string;
  datasourceId: string;
  datasets: string[];
  caseIds: string[];
  status: 'running' | 'completed' | 'failed';
  results: AgentEvalCaseResult[];
  totalCases: number;
  currentQuestion?: string;
  /** The attempt of `currentQuestion` in flight, 1..repeats. */
  currentAttempt?: number;
  error?: string;
  startedAt: string;
  finishedAt?: string;
  /** Absent on runs stored before the judge could be switched off. */
  judge?: { mode: EvalJudgeMode; categories?: string[] };
  /** Attempts per question; absent on older records: read 1. */
  repeats?: EvalRepeats;
  /** Absent on older records: read `{ memory: 'none' }` (R246). */
  arm?: { memory: EvalMemoryArm };
  /** Router id the agent ran on, such as `openai/gpt-4o-mini`. */
  model?: string;
  /** Absent: not recorded. */
  usage?: ModelUsageEntry[];
  /** US dollars; null: not priced; absent: not recorded. */
  costUsd?: number | null;
  rates?: Record<string, ModelRate>;
  source?: 'app' | 'cli';
  /** Absent on older runs; derive it with `evalRunSummary`. */
  summary?: EvalRunSummary;
}

export interface AgentSkillFileEntry {
  /** Relative to the skill's folder, '/'-separated. */
  path: string;
  size: number;
}

export interface AgentSkill {
  name: string;
  description: string;
  loading: 'on-demand' | 'harness';
  /** Every file in the folder, `SKILL.md` first, then sorted. */
  files: AgentSkillFileEntry[];
  /** `in-app` only for a user agent's own skills (api.md 34a). */
  level: 'built-in' | 'in-app';
  /** A built-in skill replaced by an app-wide override (R63). */
  modified?: boolean;
}

/** `GET /agents/:key/skills` (api.md 34a). */
export interface AgentSkillsView {
  skills: AgentSkill[];
}

/** `GET /agents/:key/skills/:name/file` (api.md 34b). */
export interface AgentSkillFile {
  path: string;
  size: number;
  /** Null when the file is larger than 256 KB or isn't text. */
  content: string | null;
}

/** Body of `POST /agents` and `PUT /agents/:id/draft` (api.md 41, 42). */
export type SaveAgentInput = Partial<AgentConfig> & { name: string };

/** Style A answer of the agent definition endpoints (api.md 41-45). */
export interface AgentMutationResult {
  ok: boolean;
  message: string;
  agent?: Agent;
}

/** Answer of `PUT`/`DELETE /agents/:key/prompt` (api.md 103, 104). */
export interface AgentPromptResult {
  ok: boolean;
  message: string;
  agent?: AgentDetail;
}

export interface EvalRunStartResult {
  ok: boolean;
  message: string;
  jobId?: string;
}

@Injectable({ providedIn: 'root' })
export class AgentsApiService {
  private readonly http = inject(HttpClient);

  getAgents(): Observable<{ agents: Agent[] }> {
    return this.http.get<{ agents: Agent[] }>(`${API_BASE_URL}/agents`);
  }

  getAgent(key: string): Observable<AgentDetail> {
    return this.http.get<AgentDetail>(
      `${API_BASE_URL}/agents/${encodeURIComponent(key)}`,
    );
  }

  /** Create a user agent as a draft. */
  createAgent(input: SaveAgentInput): Observable<AgentMutationResult> {
    return this.http.post<AgentMutationResult>(`${API_BASE_URL}/agents`, input);
  }

  /** Replace a user agent's draft; its Live version is untouched. */
  saveDraft(
    id: string,
    input: SaveAgentInput,
  ): Observable<AgentMutationResult> {
    return this.http.put<AgentMutationResult>(
      `${API_BASE_URL}/agents/${encodeURIComponent(id)}/draft`,
      input,
    );
  }

  /** Copy a user agent's draft to its Live version. */
  publish(id: string): Observable<AgentMutationResult> {
    return this.http.post<AgentMutationResult>(
      `${API_BASE_URL}/agents/${encodeURIComponent(id)}/publish`,
      {},
    );
  }

  /** Delete a user agent; sessions that used it keep their transcripts. */
  deleteAgent(id: string): Observable<AgentMutationResult> {
    return this.http.delete<AgentMutationResult>(
      `${API_BASE_URL}/agents/${encodeURIComponent(id)}`,
    );
  }

  /** Pin or unpin any agent, built-in or user-built. */
  setPinned(key: string, pinned: boolean): Observable<AgentMutationResult> {
    return this.http.put<AgentMutationResult>(
      `${API_BASE_URL}/agents/${encodeURIComponent(key)}/pin`,
      { pinned },
    );
  }

  /** Save a built-in agent's shared system prompt (`edit-policies`). */
  savePrompt(key: string, prompt: string): Observable<AgentPromptResult> {
    return this.http.put<AgentPromptResult>(
      `${API_BASE_URL}/agents/${encodeURIComponent(key)}/prompt`,
      { prompt },
    );
  }

  /** Restore a built-in agent's shipped system prompt. */
  resetPrompt(key: string): Observable<AgentPromptResult> {
    return this.http.delete<AgentPromptResult>(
      `${API_BASE_URL}/agents/${encodeURIComponent(key)}/prompt`,
    );
  }

  /** The skills the agent gets; a user agent answers with the assistant's. */
  skills(key: string): Observable<AgentSkillsView> {
    return this.http.get<AgentSkillsView>(
      `${API_BASE_URL}/agents/${encodeURIComponent(key)}/skills`,
    );
  }

  /** One file of a skill; `path` is relative to the skill's folder. */
  skillFile(
    key: string,
    name: string,
    path: string,
  ): Observable<AgentSkillFile> {
    return this.http.get<AgentSkillFile>(
      `${API_BASE_URL}/agents/${encodeURIComponent(key)}/skills/${encodeURIComponent(name)}/file?path=${encodeURIComponent(path)}`,
    );
  }

  getAgentEvals(key: string): Observable<{ sets: AgentEvalSet[] }> {
    return this.http.get<{ sets: AgentEvalSet[] }>(
      `${API_BASE_URL}/agents/${encodeURIComponent(key)}/evals`,
    );
  }

  /** Start a run of the given questions; the judge is off unless asked. */
  startEvalRun(
    key: string,
    datasourceId: string,
    caseIds: string[],
    judge: EvalJudgeChoice = 'off',
    repeats: EvalRepeats = 1,
  ): Observable<EvalRunStartResult> {
    return this.http.post<EvalRunStartResult>(
      `${API_BASE_URL}/agents/${encodeURIComponent(key)}/evals/run`,
      { datasourceId, caseIds, judge, repeats },
    );
  }

  listEvalRuns(key: string): Observable<{ runs: EvalRunView[] }> {
    return this.http.get<{ runs: EvalRunView[] }>(
      `${API_BASE_URL}/agents/${encodeURIComponent(key)}/evals/runs`,
    );
  }

  downloadEvalRun(key: string, jobId: string): Observable<Blob> {
    return this.http.get(
      `${API_BASE_URL}/agents/${encodeURIComponent(key)}/evals/runs/${encodeURIComponent(jobId)}/download`,
      { responseType: 'blob' },
    );
  }

  deleteEvalRun(
    key: string,
    jobId: string,
  ): Observable<{ ok: boolean; message: string }> {
    return this.http.delete<{ ok: boolean; message: string }>(
      `${API_BASE_URL}/agents/${encodeURIComponent(key)}/evals/runs/${encodeURIComponent(jobId)}`,
    );
  }

  getEvalRun(
    key: string,
    jobId: string,
  ): Observable<{ ok: boolean; message: string } & Partial<EvalRunView>> {
    return this.http.get<
      { ok: boolean; message: string } & Partial<EvalRunView>
    >(
      `${API_BASE_URL}/agents/${encodeURIComponent(key)}/evals/runs/${encodeURIComponent(jobId)}`,
    );
  }
}
