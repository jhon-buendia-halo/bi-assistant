# Changelog

Running log of every meaningful change, newest first. One entry per epic, written when its PR opens; see step 10 of the `workflow-gate` skill. Release versions come from Conventional Commits (`version-on-merge.yml`); this file records what shipped and links to the evidence.

## 2026-11-17

### Fixed
- **A workflow run no longer hangs, loses its progress on a restart, or ignores Stop** (free style, no roadmap story, PR #138; rules in [workflows](specs/capabilities/workflows/spec.md) R16, R18 and *Edge cases and errors*, ADR-0048 amended).
  - A run that reports nothing for 15 minutes is ended as failed (`WORKFLOW_RUN_IDLE_MINUTES`; 0 turns it off). Stop always ends the run: after 10 seconds it is stored stopped even when its work has not unwound.
  - A run's steps are stored at each step change, so a restart no longer leaves a failed run with no steps.
  - Stop reaches a running SQL statement (Postgres, Databricks, files), Build visual's designer calls and Review a Website's browser.
  - The LLM retry also covers status 504, 520 to 524 and 529, never waits more than 30 seconds and ends its wait on Stop. Every event stream sends a heartbeat every 15 seconds.
  - Start-up deletes the leftover suspended snapshots of every workflow, nested ones included.
- **A workflow step survives a slow, failed or cut model call** (free style, PR #140; [workflows](specs/capabilities/workflows/spec.md) R43, [agents.md](specs/system/agents.md) 1.6). Every single model call of a step has a deadline (5 minutes; 10 for Map requirements) and is tried once more after a network error or a reply cut at the output cap; a cut reply is no longer read as an empty result. A streamed agent turn fails when the model sends nothing for 5 minutes while no tool runs.
- **Review a Website keeps its report when a template's review fails** (PR #140): the template is shown as not reviewed with the reason, and the step fails only when none was reviewed.

### Changed
- **The analysis retry of Answer a Business Question reuses its first attempt** (PR #140; workflows R27, agents.md 5.11). The retry is shown the earlier queries and runs only what the failed checks need; the answer and the visual rest on the kept queries, and attempt 1 is kept when the retry is worse or fails. Analyse is given each entity's columns, so the Analyst no longer describes entities before it queries.
  - Evals, three runs per set on `main` (v0.83.0) and on the branch, `claude-sonnet-5-5`: `insights-analyst` 10/10, 10/10, 9/10 on `main` and 11/11, 10/11, 10/11 on the branch; `insights-analyst-edge` 8/8, 8/8, 7/8 on both; `readiness-workflow` 6/6 three times on both. The three failures on the branch were faults of the eval harness with correct answers (the new retry case's rubric, and a check that read "Excluded: NaN" as a value); each case passed 3 of 3 when re-run after the fix. The judge is now given the catalogue the Analyst was given.
- **Independent work runs at the same time in Consumption Gap Analysis and Assess Data Readiness** (PR #140; agents.md 5.13, 5.20). The step order of both changes: the free refusal comes before any paid call, the lineage checks and the finding rows start early and are collected later, and the dashboard images are read together. A step that waits reports a progress line per finished query.
- **Explain report is given the readiness report's summary** (PR #140; data-readiness R4), so the agent calls `get_readiness_report` only for what the summary lacks: 12 calls across the readiness eval set, down from 20.
- **At most 8 runs run at a time** (`WORKFLOW_MAX_LIVE_RUNS`, PR #138): a streamed start beyond that answers 429; a resume is never refused.
- **SQL batches run four at a time, in query order** (PR #138): the lineage checks and probes of Consumption Gap Analysis and the finding rows of Assess Data Readiness. Postgres and Databricks no longer hold a whole result in memory: a 2,000,000-row result peaks at about 231 MB, down from about 526 MB.

## 2026-11-15

### Added
- **Query inspector: every figure of an answer links to the query behind it** (epic M1-25, repo only, roadmap 1.25.1–1.25.7, PR #109; [specs/epics/M1-25/spec.md](specs/epics/M1-25/spec.md), plan [m1-25-query-inspector.md](docs/plans/m1-25-query-inspector.md); rules in [agent-answers](specs/capabilities/agent-answers/spec.md), *Query inspector*). A user of Answer a Business Question could not tell how its queries were built and distrusted an answer after seeing a `LIMIT 100`.
  - 1.25.1: each query of an answer is stored with how much data it stands for (`whole-table`, `top-n`, `sample`, `partial`), the rows the statement produced before the tool's row cap and, on demand, the size of each table it reads; endpoints 139, 142 and 143. No tool result a model reads changed.
  - 1.25.2: in a host that shows the inspector, each figure carries a chip (`Q1`) linked in code to the query whose rows hold it, and a coverage line and one row per query replace "How I worked this out" and "Data used".
  - 1.25.3: the System agent `query-explainer` (Hannah) explains a query step by step when it is first opened; exact row counts per step are shown only when they pass the checks (endpoints 140, 141).
  - 1.25.4: the inspector sheet beside the Run panel: Step by step, Result, SQL, with Download all rows (CSV), Re-run and Copy SQL.
  - 1.25.5: the run detail page hosts the inspector too (since PR #108 a finished run opens on its workflow page, so this serves a run still running).
  - `CLAUDE.md`: every agent that answers from data shows its evidence through this pattern.

- **The query inspector in past chats and in Try it** (epic M1-25, roadmap 1.25.9–1.25.11; plan [m1-25-query-inspector.md](docs/plans/m1-25-query-inspector.md) section 5).
  - 1.25.9: the inspector's backend works on any answer the app can show. A past chat's message gets endpoints 144 to 148, with its evidence and explanations stored in the message; a Try it run, still never stored, is kept in memory for 30 minutes behind 139 to 143.
  - 1.25.10: every answer of a past chat that read data, of any agent, shows its figure chips, coverage and queries and opens the inspector. Scenario: `frontend/e2e/runs.spec.ts`, `@story-1.25.10`. Demo: [evidence/1.25.10/demo.webm](evidence/1.25.10/demo.webm).
  - 1.25.11: Try it, the only place a user agent runs, shows the same; after 30 minutes the sheet asks to run the draft again. Scenario: `frontend/e2e/agent-editor.spec.ts`, `@story-1.25.11`. Demo: [evidence/1.25.11/demo.webm](evidence/1.25.11/demo.webm).
  - The inspector loads deferred in every host, so it stays out of the initial bundle (974 kB against a 1 MB budget).
- **Evals for the query explainer** (1.25.12): the set `query-explainer`, 8 statements over the World Cup data; her steps are checked for form and her step counts against the real data. First measured runs (`claude-sonnet-5-5`): 6, 6 and 5 of 8; after one line added to her instructions (a total without groups leaves one row) and a rubric reduced to one pass condition: 8, 7 and 8 of 8, every code check 3 of 3.

### Fixed
- **An answer that lists more than 50 rows shows all of them** (1.25.6). Write answer read 50 rows of each query, so a list of 100 stopped at 50 and said the rest was missing. It now puts a marker where the list goes and code writes the table from the stored rows (up to 200).
- **Validate fails an attempt that rests on a sample** (1.25.7): a `LIMIT` with no `ORDER BY` that was reached, with no later query over the whole data, is run again instead of written up.
- **A result that lands exactly on the row limit is no longer called cut** (1.25.8). A `LIMIT 100` that returned 100 rows under the default limit of 100 was told `row limit reached` and warned as cut short. The connector's count of the rows the statement produced now decides. Evals of `assistant` (sets `world-cup`, `formula-1`, `schema-notes`), `insights-analyst` and `data-readiness`, 3 runs per case per build (`claude-sonnet-5-5`): code checks 130 of 131 on the branch against 128 of 130 on the base; judged 88 of 89 against 89 of 89. Known-flaky on both builds at the same rate: `f1-monaco-2024-podium` (`result-set-match`, 2 of 3 on each). `f1-pole-to-win-2023` failed the judge once on the branch and passed 6 of 6 on each build when re-run. Runs lost to errors of the model endpoint: 2 on the base, 1 on the branch (re-run 3 of 3). The set `world-cup-rest` was not run: the local instance has no REST datasource.
- Checks for 1.25.1–1.25.7 (Free style, no evidence folder): `qa.mjs --free` 6/6 on the branch merged with `main` (3,156 backend and 1,088 frontend unit tests, 37 selected Playwright tests) plus the `runs`, `workflows`, `data-readiness` and `visual-tailoring` specs (32); axe on the Run panel and the inspector's tabs in both themes; web only, desktop not run. Evals of `insights-analyst` (`claude-sonnet-5-5`, 10 cases, 3 runs per build): every code check passed in every run that reached the model. Known-flaky, not from the change, each re-run 3 of 3: two runs lost to errors of the model endpoint, one run where the model called a tool that does not exist, and one judged failure of `v2-no-clarify-total-goals` (5 of 6 on the branch, 5 of 5 judged on the base).

### Changed
- **A workflow's agent steps read like an artifact** (Free style, no roadmap story; [ui.md](specs/system/ui.md) 4.4b). Double-clicking Plan, Analyse, Check data quality or Write answer opens the step's chat beside a report of its run. Its **Preview** tells what the step received, what it did (one line per tool call, with the query's rationale and its SQL on demand), the last query's result with bars, and what it returned; it is built from the stored run data, without a model call. **Data** holds the Input and Output, **Config** the Parameters and Settings, and **Copy** copies the report as Markdown. The chat opens with the step's own words, a card to the report and suggested questions. Every other node's dialog stacks Input, its Parameters and Settings tabs and Output, with Input and Output collapsed.
- **A workflow page's header fits on one line**: `Workflows / <name>`, the steps chip and the id; the canvas starts 62 px higher.
- No evidence folder or demo (Free style); `qa.mjs --free` 6/6, the workflows E2E 14/14 and the agent-hub, navigation, workflow-runs and runs E2E 48/48 (web; desktop not run).

## 2026-11-12

### Added
- **Two development workflows, Strict and Free style** (epic M0-6, repo only, roadmap 0.6.1–0.6.5, [specs/epics/M0-6/spec.md](specs/epics/M0-6/spec.md)). No app behaviour changes.
  - 0.6.1: in a new session Claude asks which workflow to follow and saves the answer in `.context/workflow-mode`; "switch to strict/free style" changes it. `CLAUDE.md` went from 88 to 56 lines: a router with only the rules both workflows share. Evidence: [0.6.1](evidence/0.6.1/).
  - 0.6.2: the eleven-step workflow moved, unchanged, into the `workflow-strict` skill. Evidence: [0.6.2](evidence/0.6.2/).
  - 0.6.3: the `workflow-free-style` skill (understand, clarify, implement, checks; the other steps optional). Evidence: [0.6.3](evidence/0.6.3/).
  - 0.6.4: `node scripts/qa.mjs --free` runs the gate's checks with no roadmap id and no evidence. Evidence: [0.6.4](evidence/0.6.4/).
  - 0.6.5: the `workflow-steps` pane reads its steps from `workflow-strict`, then `CLAUDE.md`. Evidence: [0.6.5](evidence/0.6.5/).
  - No UI and no Playwright specs touched; no demo (`--no-demo`).

### Changed
- **Workflow-first: every workflow runs on an input, chats are retired, and a faster development workflow** (epic M1-23, repo only, roadmap 1.23.1–1.23.33 and 1.23.26b, ADR-0040 and ADR-0041, [specs/epics/M1-23/spec.md](specs/epics/M1-23/spec.md); plans [m1-23-workflow-first.md](docs/plans/m1-23-workflow-first.md), [m1-23-retire-chats.md](docs/plans/m1-23-retire-chats.md), [m1-23-dev-speedup.md](docs/plans/m1-23-dev-speedup.md); new capabilities [workflows](specs/capabilities/workflows/spec.md), [agent-answers](specs/capabilities/agent-answers/spec.md), [past-chats](specs/capabilities/past-chats/spec.md)). Each story's evidence is in `evidence/<id>/`; demos were not published as Claude artifacts (no Artifact tool in the lead session) and play from each `demo-page.html`.
  - **Workflows.**
    - 1.23.1: v2's Graph tab draws its turn.
    - 1.23.2: ADR-0040 makes the app workflow-first.
    - 1.23.3: the workflow catalogue (`GET /workflows`, `GET /workflows/:id`).
    - 1.23.4: every turn runs as a workflow run (`agent-turn`), with what reaches the model unchanged.
    - 1.23.5: a **Workflows** rail area.
    - 1.23.9: run workflows on a typed input, with the `seq-text-demo` test workflow.
    - 1.23.10: **the workflow page is a designer.** The graph sits on a canvas (Start → steps → End, zoom, pan, selection), and the right panel holds the Workflow, Step, Run and Code tabs.
    - Evidence: [1.23.1](evidence/1.23.1/), [1.23.2](evidence/1.23.2/), [1.23.3](evidence/1.23.3/), [1.23.4](evidence/1.23.4/), [1.23.5](evidence/1.23.5/), [1.23.9](evidence/1.23.9/), [1.23.10](evidence/1.23.10/).
  - **Chats retired (ADR-0041).**
    - 1.23.11: the decision and plan.
    - 1.23.12: streamed runs of every agent workflow, sending the same model requests as a chat turn.
    - 1.23.13: `AnswerView` extracted.
    - 1.23.14: stored runs and the `/workflow-runs` API.
    - 1.23.15: run the Assistant, v2 and user agents from the Run tab, with live steps, the answer, Follow up and Stop.
    - 1.23.16: run the Data Readiness Agent on a dataset.
    - 1.23.17: run the RFP Builder one exchange at a time, with Continue.
    - 1.23.19: rating a run's answer saves a verified query.
    - 1.23.20: Monitoring attributes calls to runs.
    - 1.23.21: **Runs** replaces Sessions, past chats open read-only, and Run again.
    - 1.23.22: chats can no longer start; the home page points to workflows, and the desktop probe moves to `GET /health`.
    - 1.23.23: **Try it** runs an agent's draft.
    - 1.23.24: deep analysis becomes a four-step workflow.
    - 1.23.25: visual actions on a run's result.
    - 1.23.26 and 1.23.26b: the turn engine is extracted (`sessions.service.ts` 3,496 → 1,498 lines), and evals and dev scripts move to run hosts.
    - 1.23.27: the chat write routes (3, 5–8, 10–13, 46, 47) are removed and now answer 404. Past chats stay readable, and stored sessions are never migrated or lost.
    - The agents' prompts and tool lists are byte-identical before and after (hashes in [evidence/1.23.4](evidence/1.23.4/), [1.23.12](evidence/1.23.12/), [1.23.26](evidence/1.23.26/), [1.23.26b](evidence/1.23.26b/)), so no eval run was needed.
    - Evidence: `evidence/1.23.11/`–`evidence/1.23.27/`.
  - **Agents and sessions on the way there** (later superseded by retiring chats):
    - 1.23.6: the composer picked a workflow;
    - 1.23.7: agents became a library with "Used in";
    - 1.23.8: the four showcase agents were removed.
    - Evidence: [1.23.6](evidence/1.23.6/), [1.23.7](evidence/1.23.7/), [1.23.8](evidence/1.23.8/).
  - **A faster, cheaper development workflow.**
    - 1.23.28: the lean story lane, model and effort routing, decide-before-build and Gherkin once; builders default to Sonnet.
    - 1.23.29: `story-pack.mjs` and the generated `specs/INDEX.md`.
    - 1.23.30: `roadmap.md` 277 KB → 40 KB, with `roadmap-archive.md` and `roadmap-backlog.md`.
    - 1.23.31: `qa.mjs --wave`.
    - 1.23.32: Playwright with 3 workers (full web suite 508 s → 186 s).
    - 1.23.33: `app.ts`/`app.html` split by area (1,567 → 270 and 1,091 → 336 lines).
    - Evidence: [1.23.28](evidence/1.23.28/)–[1.23.33](evidence/1.23.33/), wave reports in [evidence/waves/](evidence/waves/).
  - **Gate (2026-11-12, macOS, web target).** One `qa.mjs --wave` over all 34 stories against `main`, plus the full suites on the final build:
    - backend `tsc` clean, unit 3,078/3,078, e2e 87/87 (after merging `main` at v0.48.2, desktop readiness probe on `/health` with the `X-Backend-Instance` check);
    - frontend unit 736/736;
    - the full web Playwright suite 266 passed, 2 skipped, with the one known failure below;
    - backend eslint on the changed files, clean after three test-file errors were fixed at the gate; `check-specs` green; initial bundle 935.7 kB (budget 1 MB).
    - **Desktop not run.**
  - **Known gaps:**
    - `layout-accessibility`'s application-shell visual baseline has no darwin web image and its Linux image predates the Workflows rail item (no CI runs Playwright).
    - An agent creating a visual inside a one-shot run fails as a chat's first turn always did (visuals R1).
    - A document's PDF download exists only for past chats.

## 2026-11-11

### Added
- **Sampled profiling and synthetic data** (epic M1-22, repo only, roadmap 1.22.1–1.22.6, ADR-0039 and its 2026-11-11 amendment, [specs/epics/M1-22/spec.md](specs/epics/M1-22/spec.md), [synthetic-data](specs/capabilities/synthetic-data/spec.md) R1–R44, [api.md](specs/system/api.md) 2.18 (111–114), [ui.md](specs/system/ui.md) 4.3, 4.3a, [agents.md](specs/system/agents.md) 2.10 (D12, D14), 3.13, 3.14, [data-readiness](specs/capabilities/data-readiness/spec.md) Concepts and R3, [data-model.md](specs/system/data-model.md), [tech-stack.md](specs/system/tech-stack.md), [glossary](specs/product/glossary.md); plan [docs/plans/m1-22-synthetic-data.md](docs/plans/m1-22-synthetic-data.md)).
  - 1.22.1: a third dataset-editor tab, **Profile & synthesize**, profiles up to 1,000 rows per table of a PostgreSQL or Databricks dataset with native sampling: a full read of small tables, `TABLESAMPLE BERNOULLI`/`SYSTEM … REPEATABLE (7)` on PostgreSQL (estimate from `reltuples`), `TABLESAMPLE (p PERCENT)` on Databricks with a `LIMIT` read at 50 GiB or more (52 s cold on a 160 GB table, [sampling-timings.md](evidence/1.22.1/sampling-timings.md)), and `LIMIT` for views. Per column: type, null %, distinct, range or length, categorical values (only ≤ 20 distinct, each seen ≥ 3 times) or character-class patterns, and how it will be generated. The profile is approximate, separate from Data Readiness (R29 unchanged), kept 60 min in memory and never stored. `POST /synthetic-data/profiles`. Evidence: [evidence/1.22.1/](evidence/1.22.1/), demo https://claude.ai/artifact/XmNDHjkDkrynx74CNuQua2.
  - 1.22.2: **Generate .sql** downloads a deterministic, seeded synthetic copy as a PostgreSQL script (`CREATE SCHEMA`, `CREATE TABLE`, `INSERT`s in batches of 500, FK constraints after the inserts): keys first so every foreign key resolves (composite keys, cycles and self-references included), per-column strategies, null rates kept, no LLM, and no real identifier, name or free text. Unique integers that are not keys stay in their observed range (`unique-range`, requested 2026-11-11). Same profile and seed give the same `X-Script-Sha256`. `POST /synthetic-data/scripts`. Evidence: [evidence/1.22.2/](evidence/1.22.2/) (the replay scenario loads the script into a scratch database), demo https://claude.ai/artifact/6VM8BvAdknGckXTf39Qh4L.
  - 1.22.3: a Databricks dataset's Generate downloads Databricks SQL (backticks, Spark string escaping, typed literals, `USING DELTA`, informational Unity Catalog constraints, `catalog.schema` targets), checked by inline golden specs and a statement smoke check. Not yet run live in a Databricks workspace (plan Q1). Evidence: [evidence/1.22.3/](evidence/1.22.3/), demo https://claude.ai/artifact/Xu1XJN5jpHLZM12etmtN7u.
  - 1.22.5: the synthetic copy also as a **CSV zip** (one RFC 4180 file per table plus `README.txt`) or an **Excel workbook** (an About sheet plus one sheet per table, typed cells), with the same values as the script for the same seed; **Export profile** as CSV or Excel. New backend dependencies `exceljs` 4.4.0 and `fflate` 0.8.3. `POST /synthetic-data/profile-exports`. Evidence: [evidence/1.22.5/](evidence/1.22.5/), demo https://claude.ai/artifact/WM5957VQ44HVjxL1i5jQ1E.
  - 1.22.6: **Export sample rows** downloads the real sampled rows (`.sql` into a `sample` schema without constraints, CSV or Excel) after a confirm that the file holds real data. The rows are read again with the same sampling seed and streamed; they are never logged, cached, written to a session file or sent to a model. `POST /synthetic-data/sample-exports` refuses without `confirmRealData: true`. Evidence: [evidence/1.22.6/](evidence/1.22.6/), demo https://claude.ai/artifact/MuBFZgf81uTBBxeJTiRbuG.
  - 1.22.4: the **Data Readiness Agent** gains `profile_data_sample` and `generate_synthetic_data` (chat limits 20 tables, 1,000 rows per table, a 256 KB script); the script is saved under `synthetic-data/` in the session and shown in the panel for download. Prompt D12 widened and D14 added (+1,040 characters). Evals: the `data-readiness` set 11/11 in each of 3 runs ([evals](evidence/1.22.4/evals/README.md)). Evidence: [evidence/1.22.4/](evidence/1.22.4/), demo https://claude.ai/artifact/AD2MCYtcqHcHXjLLvPjgzF.
  - Gate (2026-11-11, Windows, web target): builds, frontend unit 631/631, backend lint, `check-specs` and every story's step-6 Playwright list passed (`tests.md` in each folder). Backend unit: 38 failures in 9 suites, all of them failing on `main` on this Windows checkout too (CRLF fixtures, file mode, symlink permission); none in the new code. `layout-accessibility`'s visual baseline has no Windows image in the repo, so it cannot pass here. Desktop not run.
  - Known gaps: columns are generated independently (a start date can follow its end date); views are generated as plain tables; the Databricks script has not been run live.

### Changed
- **Faster workflow, repo-only planning** (epic M0-5, roadmap 0.5.1–0.5.5, [specs/epics/M0-5/spec.md](specs/epics/M0-5/spec.md), [delivery.md](specs/system/delivery.md) 2, 10–13). No app behaviour changes.
  - 0.5.1: **Jira is no longer used.** The Jira MCP server, its skill, `.mcp.json`, the Jira settings and `.env.example` are removed. An epic is a roadmap milestone with the ID `M<R>-<M>` at the end of its heading and a spec in `specs/epics/`; `check-specs.py` checks those IDs (26 epics). Evidence: [evidence/0.5.1/](evidence/0.5.1/).
  - 0.5.2: `CLAUDE.md` sizes every change **S / M / L**; an S change skips the new epic spec, the demo video, most of the gate and the retrospective. **`lessons.md`** (about 75 lines) replaces the 1,300-line `retrospective.md` as the first read. One changelog entry and one retrospective **per epic**. Nine workflow skills become four (`workflow-start`, `workflow-implement`, `verify`, `workflow-gate`); `builder` and `reviewer` skip `CLAUDE.md`; the `workflow-steps` mod treats `lessons.md` as the first action. Evidence: [evidence/0.5.2/](evidence/0.5.2/).
  - 0.5.3: **`qa.mjs`** runs backend unit tests, lint and `check-specs` in parallel and the Karma suite alone after them; skips `build:all` when nothing changed (`--rebuild` forces it); holds the cross-worktree lock only around Playwright; adds `--draft-impact`, `--no-demo` and `--dry-run`. A full gate ran in about 50 s. Evidence: [evidence/0.5.3/](evidence/0.5.3/).
  - 0.5.4: the **eval bar** in `verify`: three runs per build in parallel on data-dir copies; code checks 3 of 3; judged cases at least 2 of 3 and no worse than the base; cases flaky on both builds are listed, not chased. Evidence: [evidence/0.5.4/](evidence/0.5.4/).
  - 0.5.5: **`scripts/bootstrap.mjs`** installs both packages, Playwright's Chromium and builds in one command (about 22 s on a clean copy); `.conductor/settings.toml` runs it when a workspace is created and adds a **web** run action. Evidence: [evidence/0.5.5/](evidence/0.5.5/).
  - Gate (2026-11-11, macOS, web target, `--gate --no-demo` per story): builds, backend unit 2,808/2,808, frontend unit 631/631, backend lint, `check-specs`, and `builtin-agent-prompts.spec.ts` 7/7 for 0.5.5. Desktop not run.
- **The Ontology panel loads lazily** in the dataset editor and on Context (roadmap 1.22.1). The initial frontend bundle had reached 1 MB + 196 bytes after merging main's Monitoring work on top of the new tab, failing the build budget; it is now 930.80 kB, the Ontology panel a 70 kB chunk.

### Fixed
- **No leftover desktop backend** (Bug Fixes BA-11, roadmap 1.7.21; [api.md](specs/system/api.md) 4.3, [delivery.md](specs/system/delivery.md) 1–2, [data-model.md](specs/system/data-model.md) 1.2, [app-shell](specs/capabilities/app-shell/spec.md) R54–R55). On Windows a backend could outlive its window (crash, End task) and keep port 3000, so the next launch or an upgraded version talked to the stale backend. The backend now exits within about 2 s of its window process ending; startup stops a backend recorded in `backend.pid` that is still running as the app's executable; the readiness probe accepts only the backend it just started (`X-Backend-Instance`); a second launch focuses the running window; and the installer and uninstaller (`frontend/build/installer.nsh`) force-end any `Halo BI Assistant.exe` the user still runs after the usual close prompt. Evidence: [evidence/1.7.21/](evidence/1.7.21/) ([tests.md](evidence/1.7.21/tests.md), [desktop-lifecycle.txt](evidence/1.7.21/desktop-lifecycle.txt): 11/11 against the real Electron app on macOS). Desktop not run in Playwright; the Windows installer was compiled locally but not installed on Windows.
- **Windows install wrote 47,000 files** (Bug Fixes BA-11, roadmap 1.7.22; [delivery.md](specs/system/delivery.md) 2). Backend staging now prunes build-time leftovers from `node_modules` (type declarations, TypeScript sources, source maps, docs, lint/CI configs), keeping licences and leaving `@github/copilot-sdk*` whole: 46,955 → 22,906 installed files and a 301 → 259 MB installer on a local `--win nsis` build of 0.48.1. Install time on a Windows machine not yet measured. Evidence: [evidence/1.7.22/](evidence/1.7.22/) ([tests.md](evidence/1.7.22/tests.md), [pruned-backend-check.txt](evidence/1.7.22/pruned-backend-check.txt): every production dependency imports and 15 endpoints answer).
- **A fresh install failed to build the web UI** (`Could not resolve "@floating-ui/dom"`): `npm ci --legacy-peer-deps` skips peer dependencies, and `@tiptap/suggestion`'s peer was not a direct dependency. It now is (roadmap 0.5.5).
- **`setup-local.mjs` could not register the Intellify RFP API** on a fresh machine: it loaded the Intellify sample into `intellify` while the API reads `intellify_mercer_demo`. It now loads it where the API reads it and says to restart the app once (roadmap 0.5.5).
- **Two flaky frontend unit tests**: `UiPreferencesService` depended on a theme other specs left in `localStorage`, and `PromptEditor` "inserts the chosen link" on document focus another spec left elsewhere. Both now set up their own state. Before: 5 failed runs in 10 under load, 1 in 12 alone; after: 0 in 12 alone and 5 green gates (roadmap 0.5.3).

## 2026-11-10

### Added
- **Monitoring area: LLM calls, the call's context window and the session execution flow** (epic [BA-320](https://halo-powered.atlassian.net/browse/BA-320), roadmap 1.21.13–1.21.16, ADR-0038, [monitoring](specs/capabilities/monitoring/spec.md), [app-shell](specs/capabilities/app-shell/spec.md) R3, R3b, R37, [api.md](specs/system/api.md) 2.8c, [data-model.md](specs/system/data-model.md), [ui.md](specs/system/ui.md) 4.8d–4.8h).
  - 1.21.13: a **Monitoring** item on the rail after Sessions opens the Monitoring page. Evidence: [evidence/1.21.13/](evidence/1.21.13/), demo https://claude.ai/artifact/1AM7aay5ZtepxSTgA3f3T9.
  - 1.21.14: the **LLM calls** table, one row per agent run's model call read in-process from Mastra's trace store (`observability.duckdb`, `span_events`): started, agent, model and provider, session, tokens in / out, duration, estimated cost (a shipped price table of Claude models, cache reads and writes priced apart), status. Filters for agent, model, provider, status, session and date range with Clear filters; 25 / 50 / 100 rows per page. `GET /monitoring/llm-calls`. Evidence: [evidence/1.21.14/](evidence/1.21.14/), demo https://claude.ai/artifact/AboL8p2paoviyVzicp6MyJ.
  - 1.21.15: a call's page with its facts, the **context window** as a stacked bar and seven boxes (System prompt, Skill injection, Tools injection: US Health; Chat history, Dataset, User prompt, Tool calls and results: Custom) with estimated tokens and the exact text, and the run's steps; Back keeps the filters and page. `GET /monitoring/llm-calls/:id`. Evidence: [evidence/1.21.15/](evidence/1.21.15/), demo https://claude.ai/artifact/9KVEKfADQYge7sHbBKQYtC.
  - 1.21.16: a **Sessions** tab (one row per session with turns, wall and model time, tool calls, tokens, cost and status); the session page shows each turn as a trajectory (question, each model request with what it said, grouped tool calls, the answer) with Open call per request, and **Open timeline** shows the turn's trace as a waterfall with a detail panel and a **Show framework spans** switch. The answer is the last request's text, not the call's output, which joins every request's commentary. `GET /monitoring/sessions`, `GET /monitoring/sessions/:id`, `GET /monitoring/traces/:traceId`. Evidence: [evidence/1.21.16/](evidence/1.21.16/), demo https://claude.ai/artifact/4zrihEbPH6rcvJKu65TnjW.
  - Known gaps: a run cut off before it ended stays **Running**, and an agent run with no session (no thread id) is listed as a call but under no session.
- **GitHub Copilot as an LLM provider** (epic BA-159, roadmap 1.10.3, ADR-0037, [specs/epics/BA-159/spec.md](specs/epics/BA-159/spec.md), [llm-settings](specs/capabilities/llm-settings/spec.md) R55–R66).
  - Settings → LLM Configuration offers **GitHub Copilot**: every agent runs on the developer's own Copilot seat, signed in with the GitHub login already on the machine (GitHub CLI, Copilot CLI or app). No API key, base URL or API style; the form shows who is signed in, or how to sign in. Model `auto` lets Copilot choose; **Load models** lists the seat's models (none on a Free seat). Test connection, real streaming, reasoning effort by model name, and `<model> · GitHub Copilot` in the composer, the agent page and the catalogue. Saving Copilot removes any stored API key.
  - Backend: the official `@github/copilot-sdk` 1.0.30 (pinned) drives one local Copilot runtime per process. An AI SDK model over it declares the agents' tools without handlers, so Mastra keeps the tool loop; Copilot's built-in tools stay off and the system prompt is replaced. New `GET /llm/copilot/status`; `POST /llm/models` and the effort levels take the provider ([api.md](specs/system/api.md), [agents.md](specs/system/agents.md), [data-model.md](specs/system/data-model.md), [ui.md](specs/system/ui.md), [tech-stack.md](specs/system/tech-stack.md)).
  - R66, found by the evals: when the model writes a tool's arguments as its message instead of calling the tool, the message is never shown and the model is asked once, in the same session, to make the call.
  - Evidence: [evidence/1.10.3/](evidence/1.10.3/): [tests.md](evidence/1.10.3/tests.md), [demo.webm](evidence/1.10.3/demo.webm), [evals.md](evidence/1.10.3/evals.md) (custom endpoint 100%; GitHub Copilot on a Free seat 32/36 after R66, the rest answer quality of the auto-routed model, documented), [unit-baseline.txt](evidence/1.10.3/unit-baseline.txt). E2E `llm-copilot.spec.ts` runs against a stub of the Copilot runtime written from a recorded trace of the real one. Desktop not run; the installers and the npm package are story 1.10.4.
  - Demo: https://claude.ai/artifact/3mMmBUs1DtfRaTjP91gBDh
- **Visuals library on the Context page** (epic [BA-320](https://halo-powered.atlassian.net/browse/BA-320), roadmap 1.21.12, [visuals-library](specs/capabilities/visuals-library/spec.md), [app-shell](specs/capabilities/app-shell/spec.md) R3a, [api.md](specs/system/api.md) 2.8b, [data-model.md](specs/system/data-model.md) 3.9b, [ui.md](specs/system/ui.md) 4.8c).
  - A **Visuals** card, third on Context, opens a library of chart types grouped by what they show: 30 defaults in 9 categories (Comparison, Change over time, Part-to-whole, Distribution, Relationship, Ranking, Flow, Spatial, Numbers and tables), each with a drawn preview thumbnail, description, when to use, when to avoid, the data it needs and a "Drawn by the app" badge for the 10 charts the visual runtime draws.
  - Search and category chips narrow the list; a card opens its editor in place; charts can be added, disabled (faded) and deleted. Backend module `visuals`, collection `visual_charts` seeded once (`visuals-seed`; a deleted default stays deleted), `GET/POST /visuals`, `PATCH/DELETE /visuals/:id`. Agents do not use the library yet.
  - Evidence: [evidence/1.21.12/](evidence/1.21.12/): [demo.webm](evidence/1.21.12/demo.webm), [tests.md](evidence/1.21.12/tests.md). Demo: https://claude.ai/artifact/SPwXiaHjCn6NQL92pzbN1d.
- **The demo is part of the fast loop** (roadmap 1.21.12, [CLAUDE.md](CLAUDE.md), [delivery.md](specs/system/delivery.md) 13). Dev tooling. Requested on 2026-11-10 after the 1.21.12 hand-off came without a video.
  - CLAUDE.md's fast loop now writes the story's main scenario as the `@demo` test, runs `qa.mjs <id> --fast` and publishes the demo page before the app is handed over with its link.
  - `qa.mjs --gate` adds a **demo evidence** step that fails a story without `demo.webm` (when a test carries its tag), without any demo, or without the artifact link in its evidence README.
  - A `PreToolUse` hook (`scripts/hooks/demo-reminder.mjs`) reminds the session when it starts the app from a worktree while a story the branch marked in progress has no demo. It never blocks.
  - Evidence: `node --test scripts/qa-lib.test.mjs scripts/demo-page-lib.test.mjs` 24/24; the hook pipe-tested with and without a demo, Git Bash and Windows paths, and from the main checkout.
- **Questions to Insights v2 agent** (epic [BA-320](https://halo-powered.atlassian.net/browse/BA-320), roadmap 1.21.1, story [BA-321](https://halo-powered.atlassian.net/browse/BA-321), [specs/epics/BA-320/spec.md](specs/epics/BA-320/spec.md)).
  - A second built-in agent, `assistant-v2` ("Questions to Insights v2"), Official in the Agent Hub: an identity-only prompt (overridable, ADR-0026), the tools `list_entities`, `describe_entity` and `run_readonly_sql`, the assistant's memory settings, no skills, no evals; sessions started from it are bound to it (ADR-0028). The current assistant's prompt and tools are unchanged ([agents.md](specs/system/agents.md), [api.md](specs/system/api.md), [agents-evals](specs/capabilities/agents-evals/spec.md), [sessions-chat](specs/capabilities/sessions-chat/spec.md)).
  - Evidence: [evidence/1.21.1/](evidence/1.21.1/): E2E passed ([evidence/1.21.7/e2e-results.txt](evidence/1.21.7/e2e-results.txt)).
- **Setup script for local instances** (roadmap 1.21.2, story [BA-325](https://halo-powered.atlassian.net/browse/BA-325), [delivery.md](specs/system/delivery.md)). Dev tooling: `scripts/setup-local.mjs [baseUrl]` saves the LLM settings from the gitignored `.env.llm.local` (documented in `.env.llm.example`) and loads every seedable Testing Data fixture and the Intellify RFP API, skipping those already loaded. Evidence: [evidence/1.21.2/](evidence/1.21.2/) (no UI, no E2E).
- **v2 turns run as a Mastra workflow, shown in the workflow bar** (roadmap 1.21.3, ADR-0034, [agents.md](specs/system/agents.md), [agent-panel](specs/capabilities/agent-panel/spec.md), [sessions-chat](specs/capabilities/sessions-chat/spec.md)).
  - The workflow `qti-v2-turn` runs every v2 turn in four steps: Receive question, Load catalog, Analyse (the agent, streamed) and Wrap up (turn summary). The saved workflow state is written from the run's step events, so the bar shows the steps from the first turn.
  - The bar gains a **Failed** status (agent-panel R8a); a model error fails the Analyse step. The non-streamed turn stays a single agent call.
  - Evidence: [evidence/1.21.3/](evidence/1.21.3/): E2E passed ([evidence/1.21.7/e2e-results.txt](evidence/1.21.7/e2e-results.txt)).
- **Context area on the navigation rail** (roadmap 1.21.4, [app-shell](specs/capabilities/app-shell/spec.md) R3, R3a, R37, [ui.md](specs/system/ui.md) 2, 3, 4.8, 4.8a). The rail reads Datasets, Agents, Context, Sessions; Context opens a page of section cards like the Agent Hub's, and a card opens its section under a Context back control. Evidence: [evidence/1.21.4/](evidence/1.21.4/): E2E passed ([evidence/1.21.7/e2e-results.txt](evidence/1.21.7/e2e-results.txt)); the `application-shell` screenshot baseline is refreshed.
- **Data Readiness Agent drill-down with read-only SQL** (roadmap 1.21.5, ADR-0035, [agents.md](specs/system/agents.md) 2.10, 3.13, 7.4, [data-readiness](specs/capabilities/data-readiness/spec.md) R3, R4).
  - The agent gains `describe_entity`, `run_readonly_sql` and a second built-in skill `readiness-drilldown` (a SQL recipe per dimension for PostgreSQL and Databricks). It shows the records behind a finding (count first, then a capped table) and declines general analysis with a pointer to Questions to Insights; scores stay engine-only.
  - Block D1 now carries each dataset's `datasourceId` and an example entity key, because live runs showed queries fanned out to every datasource of a multi-dataset session.
  - Evidence: [evidence/1.21.5/](evidence/1.21.5/): two live runs on Formula 1 (drill-down answered, general question declined); E2E passed ([evidence/1.21.7/e2e-results.txt](evidence/1.21.7/e2e-results.txt)); Data Readiness evals: base (main `be7c455`) 7/8, failing only on an eval bug fixed on the branch; branch 9/9 in each of 3 full runs, `dr-drilldown-nulls` 9/9 after the prompt rule ([evidence/1.21.5/evals/](evidence/1.21.5/evals/)).
- **User personas in the Context area** (roadmap 1.21.6, [user-personas](specs/capabilities/user-personas/spec.md), [app-shell](specs/capabilities/app-shell/spec.md) R3a, [api.md](specs/system/api.md), [data-model.md](specs/system/data-model.md)).
  - A **User personas** card opens a list with a New persona button and an editor: name, role, description, goals, up to 10 typical questions, expertise and answer style. Backend module `personas`, collection `user_personas`, `GET/POST /personas`, `PATCH/DELETE /personas/:id`. Agents do not use personas yet.
  - Every data dir starts with a **Demo Finance Analyst** persona, seeded once; deleting it is permanent (R13).
  - Evidence: [evidence/1.21.6/](evidence/1.21.6/): `user-personas.spec.ts` 9 passed, two screenshots.
- **Dataset ontology** (roadmap 1.21.7–1.21.9, ADR-0036, [dataset-ontology](specs/capabilities/dataset-ontology/spec.md), [docs/plans/ba-320-dataset-ontology.md](docs/plans/ba-320-dataset-ontology.md)). Design approved from a review page before the build.
  - 1.21.7: the model and API. Collection `ontology_items` (concepts with column mappings, relations, constraints, instructions), migration M15, `GET/POST /datasets/:name/ontology` and `PATCH/DELETE /ontology/:id`, per-kind validation, items removed with their dataset. The per-turn context block is byte-identical for migrated data. Evidence: [evidence/1.21.7/](evidence/1.21.7/) (carries the step-6 E2E impact list for the whole epic): backend e2e 8 passed.
  - 1.21.8: Schema and Ontology tabs on a saved dataset, with shared items ("All datasets"), filters, Pending suggestions and an editor per kind; the chat reads "Ontology in context". Evidence: [evidence/1.21.8/](evidence/1.21.8/).
  - 1.21.9: Generate suggestions drafts concepts, relations, constraints and instructions from the schema, samples, relationships and metrics; drafts arrive disabled in Pending suggestions and bad mappings are dropped ([agents.md](specs/system/agents.md) 2.5). Evidence: [evidence/1.21.9/](evidence/1.21.9/): live run on World Cup (15 drafts), unit tests of the post-processing, `dataset-ontology.spec.ts` generate and failure scenarios with the LLM stub; the Ontology Bootstrap has no eval set (agents.md 8).
  - Evidence for the E2E: `dataset-ontology.spec.ts` 14 passed.
- **Ontology graph** (roadmap 1.21.10, [dataset-ontology](specs/capabilities/dataset-ontology/spec.md) R38, R39, [ui.md](specs/system/ui.md) 4.8). A Graph option on the Ontology tab's filter row draws concepts, metrics and labelled relation arrows as SVG (no new dependency), with pan, zoom and drag; disabled and pending items are faded and dashed; selecting a node or arrow highlights its neighbours, and Edit opens the editor. Evidence: [evidence/1.21.10/](evidence/1.21.10/).
- **Ontologies on the Context page** (roadmap 1.21.11, [dataset-ontology](specs/capabilities/dataset-ontology/spec.md) R40, [app-shell](specs/capabilities/app-shell/spec.md) R3a, [ui.md](specs/system/ui.md) 4.8a). An Ontologies card first on Context lists every dataset with its ontology size and pending suggestions, and opens the same Ontology panel as the dataset's tab. Evidence: [evidence/1.21.11/](evidence/1.21.11/).
- **Deterministic QA, demo videos and demo artifacts** (epic [BA-119](https://halo-powered.atlassian.net/browse/BA-119), roadmap [0.4.5](roadmap.md), [specs/epics/BA-119/spec.md](specs/epics/BA-119/spec.md), [delivery.md](specs/system/delivery.md) 13). Dev tooling, no app code.
  - `scripts/qa.mjs <id> --fast|--gate` is the single QA lane (a lock in git's common dir) and selects tests mechanically. `--fast` records `evidence/<id>/demo.webm` (1280x720, Gherkin captions from `scenarioStep`; over 5 MB fails) or `demo.txt` for a story with no UI. `--gate` runs the builds, the full unit suites, backend lint, `check-specs`, the step-6 list from `evidence/<id>/e2e-impact.md` with Playwright JSON/HTML reporters, and writes `tests.md` with counts read from the reports; a listed spec that did not run fails the gate and is named. Reports and logs go to the git-ignored `.qa-reports/<id>/`.
  - `scripts/demo-page.mjs <id>` generates `evidence/<id>/demo-page.html` from the roadmap, changelog, `tests.md` and the demo; the session publishes it as a Claude artifact with `demo.webm`, and the link goes in the evidence README and the changelog (new `workflow-ship` step). The `verify`, `workflow-ship` and `workflow-e2e` skills call these scripts.
  - Showcase on story 1.21.6: [demo.webm](evidence/1.21.6/demo.webm), [tests.md](evidence/1.21.6/tests.md), [demo-page.html](evidence/1.21.6/demo-page.html), artifact https://claude.ai/artifact/PaHnv76hriE2S6pcxkkMVJ.
  - Evidence: [evidence/0.4.5/](evidence/0.4.5/). Demo: https://claude.ai/artifact/65qnf5rhRJsGams5PfQg28.

### Changed
- **Knowledge is replaced by the dataset ontology** (roadmap 1.21.7, 1.21.8, ADR-0036). The `knowledge` module, its API, the Knowledge screen and its capability spec are removed. Existing snippets become ontology items on first start (M15) and the old table is kept as `knowledge_snippets_legacy`; the `knowledge-bootstrap` agent keeps its key and is shown as Ontology Bootstrap; the Context page's Knowledge card moved into datasets (the Ontology tab) and Ontologies (1.21.11). Roadmap 1.3.1 and 1.3.2 moved from BA-4 to BA-320. Evidence: [evidence/1.21.7/](evidence/1.21.7/), [evidence/1.21.8/](evidence/1.21.8/).
- **The cross-session memory ADR is ADR-0038** (roadmap 1.3.5 and 1.3.6, [BA-123](https://halo-powered.atlassian.net/browse/BA-123), [BA-124](https://halo-powered.atlassian.net/browse/BA-124), epic [BA-4](https://halo-powered.atlassian.net/browse/BA-4)). `main` (v0.44.0, merged into this branch) took ADR-0033 for BA-323 and ADR-0034 to ADR-0036 for BA-320, and PR #91 claims ADR-0037 for BA-159, so the memory ADR that BA-124 adds, ADR-0033 since 2026-11-04, is ADR-0038; [docs/research/BA-4.md](docs/research/BA-4.md) section 8 cites it so. The 2026-11-04 entry, the retrospective and evidence keep the number they were written with.
  - **Roadmap 1.3.1 and 1.3.2** ([BA-78](https://halo-powered.atlassian.net/browse/BA-78), [BA-79](https://halo-powered.atlassian.net/browse/BA-79)) follow `main`: moved to BA-320 (1.21.7 to 1.21.9, ADR-0036) on 2026-11-09 and `🚫 Cut` in this epic. The [BA-4 epic spec](specs/epics/BA-4/spec.md) lists 1.3.5 and 1.3.6 next to them, with `main`'s ontology notes.
  - Evidence: `check-specs` passes; no app change.

### Fixed
- **Ontology suggestions failed with "Too big"** (1.21.9): the bootstrap's structured output capped drafts at 15, which the model exceeded (`Structured output validation failed: drafts: Too big`); the cap now applies after post-processing. Evidence: [evidence/1.21.9/](evidence/1.21.9/).
- **A failed v2 workflow step no longer wipes the chat** (1.21.3): the failed-step `workflow` event replaced the open session just before the error frame, and the chat re-synced the server copy over the user's question and the error bubble; a same-id refresh now re-syncs only when the transcript itself changed. Found by the new `agent-panel.spec.ts` failed-step scenario. Evidence: [evidence/1.21.3/](evidence/1.21.3/).
- **Removing a constraint's concept now clears it** (1.21.8): the editor left `conceptId` out of the update when the concept was removed, so the old link stayed; it now sends an empty value, which the backend drops. Evidence: [evidence/1.21.8/](evidence/1.21.8/).
- **Ontology tab heading order** (1.21.8): the dataset editor header is hidden on the Ontology tab, which broke heading order for axe; the tab now has its own heading ([layout-accessibility](frontend/e2e/layout-accessibility.spec.ts)). Evidence: [evidence/1.21.8/](evidence/1.21.8/).
- **Lint errors merged by BA-320, and `check-specs` on Windows** (roadmap 0.4.5). The new gate found 6 Prettier errors on `main` in `backend/src/mastra/evals/assistant.evals.spec.ts` and `narrowDatasets` in `backend/src/modules/sessions/sessions.service.ts`; fixed. `check-specs.py` now compares paths with forward slashes, so it passes on Windows. Evidence: [evidence/0.4.5/](evidence/0.4.5/).

## 2026-11-09

### Added
- **Token-minimal agent org: plan and agent roles** (epic [BA-119](https://halo-powered.atlassian.net/browse/BA-119), roadmap 0.4.3, [specs/epics/BA-119/spec.md](specs/epics/BA-119/spec.md)).
  - A new way of running the workflow, modelled on an org chart and planned as roadmap 0.4.3–0.4.8: an LLM only where judgment is needed (building, reviewing, talking to the human), and scripts and hooks for the rest (dispatch, checks, QA, demo video, board, "ship it"). Stories 0.4.4–0.4.8 stay `📋 Planned`.
  - Three agent definitions in `.claude/agents/`, described in [delivery.md](specs/system/delivery.md) section 12. `builder` works one story in a temporary worktree on a `unit/<EPIC>-<id>` branch and writes the failing unit test first. `reviewer` is read-only, runs on Sonnet, and sees only the diff and the story. `manager` (`claude --agent manager`) has only Read, Grep, Glob, AskUserQuestion and PushNotification, and answers "what needs me?" with one question, recommended option first. `workflow-plan` exempts unit worktrees from the epic worktree naming rule.
  - A dry run with two throwaway stories (a backend helper and an Appearance UI line) went through build, mechanical checks, review, quick QA and the manager's question for $0.62 and $0.89 of LLM use. The UI story produced a captioned demo video.
  - Evidence: [evidence/0.4.3/](evidence/0.4.3/): headless sessions (the manager's tools, the reviewer catching a planted bug), the dry-run table and its demo video.
- **Layer and description on dataset schemas** (epic [BA-318](https://halo-powered.atlassian.net/browse/BA-318), roadmap 1.20.1, story [BA-319](https://halo-powered.atlassian.net/browse/BA-319), [specs/epics/BA-318/spec.md](specs/epics/BA-318/spec.md)).
  - In Edit dataset, selecting a schema shows a **Layer** dropdown (None / Landing / Normalized / Consumption) and a **Description** in the details panel; the tree row shows the layer as a chip. Notes are saved per dataset with Save dataset ([datasets](specs/capabilities/datasets/spec.md) R40–R47).
  - `POST /datasets` takes `schemas`: an array replaces the notes, anything else keeps them (Testing Data reloads keep them); notes for schemas with no included entity, malformed keys and empty notes are dropped; an unknown layer is rejected.
  - The assistant gets a "Schema notes" section in its dataset context, with a hint to prefer the Consumption schema; without notes its context is byte-identical ([agents.md](specs/system/agents.md)). New eval set `schema-notes`.
  - A first cut put the fields on datasources after a misread of the request; it was reverted on the branch the same day.
  - Evidence: [evidence/1.20.1/](evidence/1.20.1/): new `dataset-schema-notes.spec.ts`, screenshot, evals (`schema-notes` 3/3, `world-cup` and `data-readiness` at 100 % with a `main` baseline).
- **Live progress while a Data Readiness assessment runs** (roadmap 1.20.4, story [BA-324](https://halo-powered.atlassian.net/browse/BA-324), ADR-0033). The assess tool streams its phases ("Listing tables…", "Profiling <entity> (n/N)…", "Checking relationships…", "Running checks…", "Writing the report…") as a new `tool-progress` SSE event, shown on the running tool row and never seen by the model ([api.md](specs/system/api.md) 3.1). Evidence: [evidence/1.20.4/](evidence/1.20.4/) (live frame timings; E2E asserts the frames in phase order).

### Changed
- **Faster Data Readiness assessments** (roadmap 1.20.3, story [BA-323](https://halo-powered.atlassian.net/browse/BA-323), ADR-0033). One pooled profiling session per assessment instead of one per statement, format checks folded into the per-table statistics statement and normalized distinct counts in one second statement for the R10 window columns, 8 concurrent Databricks tables (PostgreSQL 4), and tables above 100 M rows listed as **not profiled** (`too-large`) instead of silently timing out; statements that time out are listed too (`timed-out`), and the report panel has a "Not profiled (n)" section. Stop or reload now cancels in-flight statements and stores no report. Databricks `samples` (124 tables): profiling 42 s instead of about 280 s; World Cup and US Health scores identical to `main`. `READINESS_MAX_PROFILED_ROWS` lowers the cap for tests ([delivery.md](specs/system/delivery.md)). Evidence: [evidence/1.20.3/](evidence/1.20.3/).
- **All text in the app can be selected and copied** (roadmap 1.20.5, story [BA-326](https://halo-powered.atlassian.net/browse/BA-326)). The root no longer sets `user-select: none`; only the Electron drag region and the page during a splitter drag do ([ui.md](specs/system/ui.md), [app-shell](specs/capabilities/app-shell/spec.md) R53). Evidence: [evidence/1.20.5/](evidence/1.20.5/).

### Fixed
- **Data Readiness on a Databricks host saved with `https://`** (roadmap 1.20.2, bug [BA-322](https://halo-powered.atlassian.net/browse/BA-322)). The profiler passed the raw host to the driver, which built `https://https//…`; every Databricks connection now normalises the host, and saves store the bare hostname. Evidence: [evidence/1.20.2/](evidence/1.20.2/) (`main` fails live with `ENOTFOUND https`, the branch profiles).
- **The chat SSE streams declare `charset=utf-8`** (1.20.4), so clients that don't default to UTF-8 (Chromium's network layer, as seen by Playwright) no longer decode "…" as Windows-1252.

## 2026-11-04

### Added
- **US Health sample as a Testing Data fixture** (epic [BA-305](https://halo-powered.atlassian.net/browse/BA-305), roadmap 1.19.1, story [BA-306](https://halo-powered.atlassian.net/browse/BA-306), [specs/epics/BA-305/spec.md](specs/epics/BA-305/spec.md)).
  - A fifth sample, **US Health** (`us-health`): a synthetic Mercer US Health & Benefits business in schema `us_health` (database `us_health` on the sample server), registered as datasource "US Health PostgreSQL" and dataset "US Health".
  - 41 tables and 4 views (45 entities) in 8 domains: firm and clients, benefit programs, members and claims, benchmarking, employee surveys, life/absence/disability, strategy and data feeds.
  - 60 fictional clients over plan years 2023–2027, with census and claims for 8 of them: 713,760 rows and 55 foreign keys.
  - National benchmark means follow Mercer's published National Survey headlines; everything else is invented.
  - Planted business signals and about 0.5% deliberate data-quality defects give the Assistant, the Data Readiness Agent and the US Health showcase agents something real to find.
  - The seed `004_us_health.sql.gz` is generated byte for byte by `scripts/generate-us-health-seed.py`, and checked by `scripts/test_us_health_signals.py` and `scripts/test_us_health_structure.py`.
  - Spec updates: [testing-data](specs/capabilities/testing-data/spec.md) R2–R4, the Feature and acceptance; [glossary](specs/product/glossary.md) "Sample fixture".
  - The design was reviewed on a page before the build.
  - Evidence: [evidence/1.19.1/](evidence/1.19.1/): Testing Data E2E 4 passed (new US Health load scenario); generator tests 29 passed; load 45/45 in about 8 s.

### Changed
- **The product page offers only the Windows installer** (epic [BA-302](https://halo-powered.atlassian.net/browse/BA-302), roadmap 1.18.2, story [BA-304](https://halo-powered.atlassian.net/browse/BA-304)). bi-assistant.halo-powered-labs.com drops the two macOS download cards and the Gatekeeper note, and its badge, download intro and Platforms line say Windows; `/download/mac-*` stay, unlinked, for old links. [delivery.md](specs/system/delivery.md) §8, `site/README.md` and the BA-302 epic spec (scope widened, re-confirmed) match. Evidence: [evidence/1.18.2/](evidence/1.18.2/).
- **v0.38.1 is the first release from the Windows-only workflow** (1.18.1): one Windows build, published with `publish=true`. Evidence: [evidence/1.18.2/](evidence/1.18.2/).
- **Only the Windows installer is built and published** (epic [BA-302](https://halo-powered.atlassian.net/browse/BA-302), roadmap 1.18.1, story [BA-303](https://halo-powered.atlassian.net/browse/BA-303), [specs/epics/BA-302/spec.md](specs/epics/BA-302/spec.md)). `build-desktop.yml` drops the macOS Apple Silicon and macOS Intel targets and the platform checkboxes; manual runs and `v*` tag pushes build Windows x64 only. N1 in [non-functional.md](specs/product/non-functional.md) now ships Windows x64; [delivery.md](specs/system/delivery.md) §5, the README and the `version-on-merge.yml` comment match. macOS `.dmg` files can still be built locally; the product page's macOS buttons stay on v0.16.1. Evidence: [evidence/1.18.1/](evidence/1.18.1/) (branch test run: one Windows job, one 227 MB artifact).
- **The cross-session memory ADR is ADR-0033** (roadmap 1.3.5 and 1.3.6, [BA-123](https://halo-powered.atlassian.net/browse/BA-123), [BA-124](https://halo-powered.atlassian.net/browse/BA-124), epic [BA-4](https://halo-powered.atlassian.net/browse/BA-4)). `main` (v0.38.0, merged into this branch) took ADR-0031 for BA-251 and ADR-0032 for BA-281, so the memory ADR that BA-124 adds, numbered ADR-0031 until today, is ADR-0033; [docs/research/BA-4.md](docs/research/BA-4.md) section 8 cites it so. Retrospective and evidence entries keep the id they were written with. Evidence: `check-specs` passes; no app change.

### Fixed
- **Last macOS release** (1.18.2): the 1.18.1 entries in this section, N1, the BA-302 epic spec and the roadmap named v0.16.1 as the last release with macOS installers; it is **v0.13.1**; every later release (v0.15.0, v0.15.1, v0.16.1, v0.38.0, v0.38.1) carries only the Windows `.exe`, checked with `gh release view`. The specs and roadmap are corrected; those entries are left as written.

### Removed
- **macOS installers from releases** (1.18.1): v0.38.0 was published by hand with the Windows installer only, after a GitHub Actions outage left its macOS Intel job queued.

## 2026-11-03

### Added
- **Custom LLM endpoint provider** (epic [BA-281](https://halo-powered.atlassian.net/browse/BA-281), roadmap 1.17.1 to 1.17.20, stories [BA-282](https://halo-powered.atlassian.net/browse/BA-282) to [BA-301](https://halo-powered.atlassian.net/browse/BA-301), ADR-0032, [specs/epics/BA-281/spec.md](specs/epics/BA-281/spec.md)).
  - A fourth provider, **Custom endpoint** (`custom`), with an API style: OpenAI-compatible (base URL with `/v1`, key as `Authorization: Bearer`) or Anthropic-compatible (server root, key as `x-api-key`, models built with `@ai-sdk/anthropic` outside Mastra's router). The key is optional, encrypted and masked; another provider's key is never sent to a custom endpoint (llm-settings R44 to R54).
  - **Load models** lists the endpoint's models through `POST /llm/models` (api.md 32b); **Test connection** probes per API style, tolerates servers without strict JSON-schema output, and names the fix for an unreachable host, a 404 path, a rejected key, a rate limit and a timeout (1.17.1 to 1.17.6, 1.17.12, 1.17.13).
  - Every agent, the visual designer, effort levels (by model name) and the eval runner (`EVAL_LLM_*`) use the custom endpoint; the agent page and the composer chip show "Custom endpoint" and `<model> · <host>`; chat errors on a failing endpoint name its host (1.17.7 to 1.17.10, 1.17.14, 1.17.19).
  - API keys and auth headers are redacted in logs and diagnostics (1.17.11). A live smoke script (`backend/scripts/custom-endpoint-smoke/`) and user docs for common servers (1.17.18, 1.17.20).
  - Playwright `llm-custom-endpoint.spec.ts` covers both API styles against local stubs (`helpers/llm-stub.ts` with `/models`, new `helpers/anthropic-stub.ts`) (1.17.15 to 1.17.17).
  - Evidence: [evidence/1.17/](evidence/1.17/): impacted E2E 74 passed (1 desktop-only skipped), live smoke 18/18 against a real relay, World Cup evals on the custom Anthropic-compatible route 100% (each case at least 3 consecutive passes, final run 12/12) with a `main` baseline on the same model.

### Fixed
- **`ambiguous-best-team` eval judge** (1.17.19, [BA-300](https://halo-powered.atlassian.net/browse/BA-300)): the rubric now accepts a clarification with concrete options on one dimension (metric or year), as its example intended; the judge had failed identical metric-only clarifications about 1 run in 4 on `main` too. [specs/capabilities/agents-evals/spec.md](specs/capabilities/agents-evals/spec.md) eval table updated. Evidence: [evidence/1.17/](evidence/1.17/).

- **Data Readiness Agent** (epic [BA-251](https://halo-powered.atlassian.net/browse/BA-251), roadmap 1.16.1 to 1.16.12, stories [BA-252](https://halo-powered.atlassian.net/browse/BA-252) to [BA-263](https://halo-powered.atlassian.net/browse/BA-263); ADR-0031, [specs/epics/BA-251/spec.md](specs/epics/BA-251/spec.md), [specs/capabilities/data-readiness/spec.md](specs/capabilities/data-readiness/spec.md)).
  - A deterministic engine scores a PostgreSQL or Databricks datasource on the DMBOK dimensions (completeness, validity, consistency, uniqueness, integrity, accessibility, timeliness, reasonability; accuracy and currency listed, not assessed), with a golden conformance suite (1.16.1 to 1.16.4).
  - Aggregate-only profiling queries for Postgres and Databricks and the adapters that turn them into profiles (1.16.5 to 1.16.7).
  - Reports are stored and served by `POST` / `GET /data-readiness/assessments` and `GET /data-readiness/assessments/:id` (1.16.8).
  - The Official `data-readiness` agent, its prompt, skill and the tools `assess_data_readiness`, `get_readiness_report` and `list_readiness_reports`; the model sees only each report's summary (1.16.9).
  - Start chat is offered when a PostgreSQL or Databricks dataset exists; the session runs the agent and streams the report to the panel (1.16.10). The scorecard with dimension bars and a filterable findings table, the chat card (1.16.11) and Past assessments (1.16.12).
  - The `data-readiness` eval set (8 cases) passes 8/8 over 3 runs. The acceptance gate fixed one agent fault it found: the prompt and D9 now define the weakest dimension as the lowest assessed score, not the one with the most severe findings.
  - Evidence: [evidence/1.16/](evidence/1.16/) (114 impacted E2E tests green, eval runs, live smoke, scorecard screenshot).

## 2026-10-29

### Added
- **Knowledge Store research** (roadmap 1.3.5, [BA-123](https://halo-powered.atlassian.net/browse/BA-123), epic [BA-4](https://halo-powered.atlassian.net/browse/BA-4)): [docs/research/BA-4.md](docs/research/BA-4.md), the research story's deliverable, converted from the *Knowledge Store Ontology* artifact (version 3, 2026-10-07) and re-checked against `main` at 3012e34 (v0.24.2). Findings, options and recommendation up front; then theory and the market, how it applies to this app (what is on `main`, what is on a branch, what is missing), Hindsight memory, the concept and relation design, further reading, every source by type and the vendor appendix. The execution part and the "after" story of the artifact go to `docs/plans/BA-4.md` under BA-124. [specs/epics/BA-4/spec.md](specs/epics/BA-4/spec.md) links the research. Evidence: [evidence/1.3.5/](evidence/1.3.5/) — spec check and link check; no code or UI change, no E2E affected.
  - Written on 2026-10-07 against v0.24.2 and merged on 2026-10-29. Its new section 8 records what changed since: the evals that measured the knowledge seeds, Mastra's own memory, Hindsight 1.x, and the memory recommendation that moved to "Mastra only first, Hindsight + Mastra only if the eval of ADR-0038 says so". Evidence: [evidence/1.3.5/](evidence/1.3.5/).

## 2026-10-16

### Changed
- **Harness: CLAUDE.md split into workflow-stage skills** (roadmap 0.4.1, [BA-236](https://halo-powered.atlassian.net/browse/BA-236), epic [BA-119](https://halo-powered.atlassian.net/browse/BA-119), [specs/epics/BA-119/spec.md](specs/epics/BA-119/spec.md)).
  - [CLAUDE.md](CLAUDE.md) keeps only the always-on core: the mandatory first action, the eleven steps (each naming its skill), the fast loop and acceptance gate, *Hard gates*, versioning and model usage. It went from 208 to 68 lines.
  - The conventions moved verbatim, as the RFP Builder loads a stage's skill, to the project skills `workflow-understand`, `workflow-plan`, `workflow-architecture`, `workflow-specs`, `workflow-e2e`, `workflow-implement`, `verify` (now also step 9), `workflow-ship` and `workflow-retrospective`.
  - *Model usage*: plans are made by Opus 5.5 at high effort (was Fable), at the user's request.
  - `check-specs.py` checks the links inside the skills. [delivery.md](specs/system/delivery.md) section 10 lists the skills, and the specs that cited a CLAUDE.md convention point at its skill.
  - Evidence: [evidence/0.4.1/](evidence/0.4.1/).

### Added
- **Harness: `.claude/tools/` and a Jira MCP server** (roadmap 0.4.2, [BA-237](https://halo-powered.atlassian.net/browse/BA-237), epic [BA-119](https://halo-powered.atlassian.net/browse/BA-119)).
  - `.claude/tools/` holds developer tools, each an MCP server or a script ([delivery.md](specs/system/delivery.md) section 11).
  - The first tool is `jira`, a dependency-free stdio MCP server registered in `.mcp.json` and enabled in `.claude/settings.json`. It provides:
    - `create_epic`
    - `create_issue`: a Story or Bug must name an Epic, which is checked before anything is created.
    - `update_issue`, `add_comment` and `transition_issue`.
    - the reads `jira.sh` had: `whoami`, `get_project`, `search_issues`, `get_issue` (with the parent's type, for the Epic gate), `list_statuses` and `list_transitions`.
  - Read tools run without asking; write tools ask every time. From a worktree it reads the main checkout's `.env`; `setup.mjs` writes the credentials from the developer's terminal.
  - Evidence: [evidence/0.4.2/](evidence/0.4.2/).

### Removed
- **`jira.sh`** (0.4.2, [BA-237](https://halo-powered.atlassian.net/browse/BA-237)). Replaced by the `jira` MCP tools, so a Jira call no longer needs `jq`, careful quoting, `JIRA_CONFIG_FILE` in a worktree, or `raw` to set a parent. The `jira` skill is now the guide to the tools. Evidence: [evidence/0.4.2/](evidence/0.4.2/).

## 2026-10-15

### Added
- **US Health demo** (epic [BA-233](https://halo-powered.atlassian.net/browse/BA-233), roadmap 1.15.1 and 1.15.2, [specs/epics/BA-233/spec.md](specs/epics/BA-233/spec.md)):
  - **Banner** ([BA-234](https://halo-powered.atlassian.net/browse/BA-234)): the top banner reads "US Health Agentic Hub"; the window title, drawer label, welcome heading and build identity keep "Agentic Hub" (app-shell R7). The `application-shell` baseline is refreshed. Evidence: [evidence/1.15.1/](evidence/1.15.1/).
  - **Showcase agents** ([BA-235](https://halo-powered.atlassian.net/browse/BA-235)): Benchmarking, LAD COE (Life, Absence and Disability Center of Excellence), Strategy and Survey agents, Official cards with inferred, editable prompts and no tools, dataset or chat. A "Showcase" chip, Start chat and the New conversation picker disabled with "Showcase agent: not available to chat yet.", sessions refused with that reason, and their page opening on the System Prompt (agents-evals R106; agents.md 2.9). The Official section now shows every card, showcase agents after the Assistant and the RFP Builder (R3). Evidence: [evidence/1.15.2/](evidence/1.15.2/).
- **Agent tools and skills, the RFP Builder, the agent panel and a single-user app** (epic [BA-213](https://halo-powered.atlassian.net/browse/BA-213), roadmap 1.14.2 to 1.14.19, PR #78; ADR-0022, ADR-0024, ADR-0026 to ADR-0030). Merged with E2E green and the **eval gate deferred** by the user's decision: stories whose acceptance needs the evals (1.14.2, 1.14.4, 1.14.5, 1.14.6, 1.14.10, 1.14.11, 1.14.15, 1.14.17, 1.14.18) stay `🚧 In progress` until world-cup, formula-1 and rfp pass at 100% over 3 runs; a first, partial pass (cut short when the OpenAI credits ran out) is in [evidence/1.14.15/eval-partial-2026-10-15.md](evidence/1.14.15/eval-partial-2026-10-15.md).
  - **Tools and skills** (1.14.2 [BA-217](https://halo-powered.atlassian.net/browse/BA-217), 1.14.3 [BA-215](https://halo-powered.atlassian.net/browse/BA-215), 1.14.4 [BA-216](https://halo-powered.atlassian.net/browse/BA-216), 1.14.5 [BA-218](https://halo-powered.atlassian.net/browse/BA-218), 1.14.6 [BA-219](https://halo-powered.atlassian.net/browse/BA-219), 1.14.7 [BA-220](https://halo-powered.atlassian.net/browse/BA-220)): an agent gets only the tools and skills its instructions link (`[[tool:…]]`, `[[skill:…]]`), skills are written in the app and link tools, built-in skills can be edited and reset. The skills library and a user agent's Skills tab list only the built-in skills every agent gets (R75 fix). Evidence: [evidence/1.14.2/](evidence/1.14.2/) to [evidence/1.14.7/](evidence/1.14.7/).
  - **Agent page** (1.14.8 [BA-221](https://halo-powered.atlassian.net/browse/BA-221), 1.14.9 [BA-222](https://halo-powered.atlassian.net/browse/BA-222), 1.14.10 [BA-223](https://halo-powered.atlassian.net/browse/BA-223), 1.14.11 [BA-224](https://halo-powered.atlassian.net/browse/BA-224)): Tools library, Graph and LLM Config tabs; Chat Box, editable System Prompt and Skills tabs; skills reach the model through Mastra's skill tool; every agent's System Prompt is editable, built-in ones included. Evidence: [evidence/1.14.8/](evidence/1.14.8/) to [evidence/1.14.11/](evidence/1.14.11/).
  - **RFP Builder and the Intellify RFP API** (1.14.12 [BA-225](https://halo-powered.atlassian.net/browse/BA-225) to 1.14.16 [BA-229](https://halo-powered.atlassian.net/browse/BA-229)): the Official RFP Builder agent with seven stage skills over the embedded Intellify RFP API (`X-API-Key`), RFP records, the package and a DRAFT export from the chat. The package card downloads `rfp-<title>.zip`, links no `manifest.json` and toasts "RFP package downloaded" (gate fixes). The RFP Builder keeps stage tables in its reply and says when it can't run SQL (agents.md R16, R17). Evidence: [evidence/1.14.12/](evidence/1.14.12/) to [evidence/1.14.16/](evidence/1.14.16/).
  - **Theme-aware visuals and shell** (1.14.17 [BA-230](https://halo-powered.atlassian.net/browse/BA-230)): visuals follow Light and Dark in place; a welcome page, the Sessions page, the New conversation Agent picker, compact chrome and 14/22 px chat text; the `application-shell` baseline updated. Evidence: [evidence/1.14.17/](evidence/1.14.17/).
  - **Agent panel and workflow bar** (1.14.18 [BA-231](https://halo-powered.atlassian.net/browse/BA-231), ADR-0029): `show_in_panel` and `update_workflow`, panel items saved per session, the workflow bar with Details and the next step. Evidence: [evidence/1.14.18/](evidence/1.14.18/).

### Removed
- **Authentication and authorization** (1.14.19 [BA-232](https://halo-powered.atlassian.net/browse/BA-232), ADR-0030): one built-in super admin; no sign-in, roles, permissions, org server mode, SCIM, Admin area or sharing; migration M14 moves every owned document to `local` and drops the identity collections. Final run of the whole web suite: 164 passed, 2 desktop-only skipped (desktop not run); backend API e2e 66/66. Evidence: [evidence/1.14.19/](evidence/1.14.19/).

### Changed
- **Sectioned assistant prompt and the app's own skill catalog** (roadmap 1.13.9, [BA-207](https://halo-powered.atlassian.net/browse/BA-207), epic [BA-198](https://halo-powered.atlassian.net/browse/BA-198), ADR-0020):
  - **Prompt.** Identity, then `## Tools` (generated from the tools), `## Working rules`, then `## Skills` with an `<available_skills>` catalog the app renders (name, description, `SKILL.md` path).
  - **Tools.** `read_file` reads only listed skills' files, and replaces the framework's `skill`/`skill_search`/`skill_read`. `run_skill_script` runs a built-in skill's Node scripts with no shell, a minimal environment and a timeout; none ships yet.
  - **`curated-knowledge` on demand.** The knowledge block travels without its rules, and the model reads them with `read_file`.
  - **Descriptions.** A `SKILL.md` description may wrap.
  - Specs: agents.md 2.1, 3.9, 3.10, 7.3-7.5 and Appendix A; sessions-chat "Skills the assistant is given". Evidence: [evidence/1.13.9/](evidence/1.13.9/).
- **Eval checks** (roadmap 1.13.11, [BA-209](https://halo-powered.atlassian.net/browse/BA-209)). `result-set-match` passes a single complete query that holds every reference row, with extra rows and columns allowed. `schema-discovery` and `f1-schema-discovery` no longer require `list_entities`. Specs: agents-evals R31, agents.md 8. Evidence: [evidence/1.13.11/](evidence/1.13.11/).
- **Workflow eval bar** ([CLAUDE.md](CLAUDE.md) step 9). The evals must pass at 100%: every case in 3 runs out of 3.

### Fixed
- **Assistant reliability** (roadmap 1.13.12, [BA-210](https://halo-powered.atlassian.net/browse/BA-210)):
  - **Rules.** A4: asks when "best" has no measure. A12: adds nothing from general knowledge about what the data doesn't cover. A32: joins names in the same query. A35: answers "what data do I have" without a query.
  - **`create_visual`.** With no instruction it uses the user's request (`turn-question`).
  - **Designer data.** The designer is shown the result sets the instruction is about, not the largest.
  - **`ask_clarification`.** It takes one string with one option per line, and a malformed call is retried instead of shown as a card with no options.
  - Specs: agents.md 2.1, 3.5, 3.6, 4.2, 5.1, 6.2; sessions-chat R42 and a new scenario; visuals "Skills the designer is given". World-cup evals at 10/10 in 3 of 3 runs. Evidence: [evidence/1.13.12/](evidence/1.13.12/).
- **Backend lint, format and types** (roadmap 1.13.10, [BA-208](https://halo-powered.atlassian.net/browse/BA-208)). ESLint went from 217 errors to 0, Prettier is clean and `tsc` reports 0 errors, with no behaviour change. Evidence: [evidence/1.13.10/](evidence/1.13.10/).

## 2026-10-14

### Removed
- **User and project skill levels** (roadmap 1.13.13, [BA-211](https://halo-powered.atlassian.net/browse/BA-211), epic [BA-198](https://halo-powered.atlassian.net/browse/BA-198), ADR-0021 superseding ADR-0019). Agents use only the skills that ship with the app:
  - **Backend.** Skills load only from the bundle. `<data dir>/skills/` is ignored (not read, not deleted) and `QUESTIONS_TO_INSIGHTS_PROJECT_SKILLS_DIR` is gone, with no overrides, skipped skills or warnings. A broken built-in skill still stops startup.
  - **API.** `GET /agents/:key/skills` answers `{ skills: [{ name, description, loading, files }] }`.
  - **Skills tab.** Drops "Where skills come from", the level badges, "Overrides …", the warnings, the Skipped section and the "Restart the app" line.
  - The assistant's prompt, catalog and tools are unchanged (byte-identical prompt).
  - Specs: architecture ADR-0021; agents.md 2.2, 7.2-7.4; api.md 34a and environment table; ui.md 4.5; data-model.md 4.8; glossary *Skill*; agents-evals R63-R67 and "Agent skills"; sessions-chat "Skills the assistant is given"; BA-198 epic spec. Evidence: [evidence/1.13.13/](evidence/1.13.13/).

### Added
- **Agent tools and skills planned** (roadmap 1.14.1, [BA-214](https://halo-powered.atlassian.net/browse/BA-214), epic [BA-213](https://halo-powered.atlassian.net/browse/BA-213)):
  - **ADR-0022.** User agents choose their tools from the assistant's own set (`list_entities`, `describe_entity` and `run_readonly_sql` always on), and get skills written in the app, stored per user and copied into the Live version on publish. The assistant's prompt and tools are to be built per call. ADR-0008's status notes the narrowing.
  - **Epic spec** [specs/epics/BA-213/spec.md](specs/epics/BA-213/spec.md), confirmed with five decisions: a Skills button in the Agent Hub header, Visuals as one switch, no in-app skills for the plain assistant, size limits, and skill copies on agent transfer. It records the prompt measured section by section (8,729 characters; `## Skills` 904; about 160 per catalog entry).
  - **Roadmap.** Milestone 1.14 with features 1.14.1 to 1.14.4; the epic row in [specs/README.md](specs/README.md). Evidence: [evidence/1.14.1/](evidence/1.14.1/).
- **Intellify sample in Testing Data** (roadmap 1.1.2, [BA-212](https://halo-powered.atlassian.net/browse/BA-212), epic [BA-9](https://halo-powered.atlassian.net/browse/BA-9)). Settings → Testing Data lists a fourth sample, "Intellify": one click creates the `intellify` database on the sample server, seeds schema `intellify` and registers datasource "Intellify PostgreSQL" and dataset "Intellify" (`49/49 entities`, 52 declared joins).
  - **Model.** The Halo × Marsh Intellify ERD and data dictionary (49 entities, 243 attributes) converted to PostgreSQL: snake_case columns, `char(24)` ObjectIds, `jsonb` embedded objects, every table and column commented with its source field and description. All rows are synthetic (40 clients, 355 plan designs, 306 coverages with premiums, census 2024–2026, credits, fees, surveys, events).
  - **Seed.** `fixtures/003_intellify.sql.gz` is written by `scripts/generate-intellify-seed.py`, deterministically: rerunning it reproduces the file byte for byte.
  - **Tests.** `fixtures/registry.spec.ts` checks every bundled seed creates its required tables; `frontend/e2e/testing-data.spec.ts` automates two scenarios of the Testing data Feature. Specs: [testing-data](specs/capabilities/testing-data/spec.md) R2–R4, Flows and Acceptance; glossary; [BA-9 epic spec](specs/epics/BA-9/spec.md). Evidence: [evidence/1.1.2/](evidence/1.1.2/).
- **Skill levels** (roadmap 1.13.7, [BA-205](https://halo-powered.atlassian.net/browse/BA-205), epic [BA-198](https://halo-powered.atlassian.net/browse/BA-198), ADR-0019). Agents read skills from three levels, and a later level overrides an earlier one by name:
  - **Levels.** Built-in (the bundle) < user (`<data dir>/skills/`) < project (the folder `QUESTIONS_TO_INSIGHTS_PROJECT_SKILLS_DIR` names).
  - **Targeting.** A new user or project skill is on demand for the agents its `agents:` key names (default `assistant`). An override keeps the agents and loading mode of the skill it replaces.
  - **Broken skills.** A broken user or project skill is skipped and logged, and the backend keeps running; a broken built-in still stops startup.
  - **Override checks.** An override of a harness-loaded skill must keep its phase and reference files and their placeholders.
  - **Text only.** User and project skills are never run as scripts. `interactive-visuals/references/` became `reference/`.
  - Specs: agents.md §7.3-7.4, api.md environment table, data-model.md §4.8. Evidence: [evidence/1.13.7/](evidence/1.13.7/).
- **Skills tab on the agent page** (roadmap 1.13.8, [BA-206](https://halo-powered.atlassian.net/browse/BA-206)). It's read-only:
  - **What it shows.** Where each level's skills come from, the agent's skills (level, loading, what each overrides, description, warnings), each skill's files and their content, and the skipped skills with their problems.
  - **API.** New routes `GET /agents/:key/skills` and `GET /agents/:key/skills/:name/file`. A user agent shows the assistant's skills.
  - Specs: api.md 34a/34b, ui.md §4.5, agents-evals R63-R67 and the Feature "Agent skills". Evidence: [evidence/1.13.8/](evidence/1.13.8/).

### Changed

- **Workflow: fast loop, then acceptance gate** ([CLAUDE.md](CLAUDE.md) *Workflow*). A requested change now goes through steps 1–5 and 8 plus quick checks, and the running app is handed over for a manual test. Steps 6, 7, 9, 10 and 11 run once the user has accepted the change, once per story. Step 9 runs only the impacted E2E specs, and the evals must pass (no case regresses against the base commit) whenever an agent's prompt, skills, tools, context or model routing changes. The *E2E test convention* follows suit. Evidence: process change, no app behaviour change; `check-specs` passes and the `workflow-steps` mod still reads all eleven steps.

## 2026-10-13

### Fixed
- **`npm run evals:assistant` runs again** (roadmap 1.13.6, [BA-204](https://halo-powered.atlassian.net/browse/BA-204), epic [BA-198](https://halo-powered.atlassian.net/browse/BA-198)):
  - The CLI passed no case ids, so every set was selected and the one-fixture preflight always refused.
  - It now takes `EVAL_SET` (a set id) or `EVAL_CASES` (case ids). With neither, both or an unknown id, it exits 1 before booting or calling a model.
  - Specs: agents.md §8.5, api.md environment table, delivery.md scripts table.
  - Test: `eval-cli-selection.spec.ts`.
  - Evidence: [evidence/1.13.6/](evidence/1.13.6/).

### Changed
- **The designer reads only the instructions for the mode it runs** (roadmap 1.13.5, [BA-203](https://halo-powered.atlassian.net/browse/BA-203), epic [BA-198](https://halo-powered.atlassian.net/browse/BA-198)):
  - `interactive-visuals/SKILL.md` is now a 918-character router. The spec rules are in `references/spec-mode.md` and the freeform fallback in `references/freeform.md`, both moved verbatim.
  - A spec call carries the router plus `spec-mode.md`, about 4.1k characters instead of the whole 12k skill. A freeform call, including the fallback after two failed spec attempts, carries the router plus `freeform.md`.
  - Specs: agents.md §2.2, §6.4, §7.2 and §7.4; visuals R5 and the Feature "Skills the designer is given".
  - Tests: `frontend/e2e/designer-skills.spec.ts` (recording stub) and `visualization.service.spec.ts`.
  - Evidence: [evidence/1.13.5/](evidence/1.13.5/), including the epic's before and after evals.
- **Deep-analysis prompts live in a phased skill** (roadmap 1.13.4, [BA-202](https://halo-powered.atlassian.net/browse/BA-202)):
  - `skills/deep-analysis/` holds a phase map plus `phases/1-plan.md`, `2-investigate.md` and `3-report.md`.
  - The service loads one phase per call and fills its `{{placeholders}}`. A placeholder left unfilled fails the call.
  - Golden tests prove that the prompts sent to the model are byte-identical to before.
  - Specs: agents.md §2.7 and §7.4.
  - Evidence: [evidence/1.13.4/](evidence/1.13.4/).
- **Curated-knowledge rules reach the model only with the knowledge they govern** (roadmap 1.13.2, [BA-200](https://halo-powered.atlassian.net/browse/BA-200)):
  - The assistant's base prompt drops its "Curated knowledge:" section, going from 7,380 to 5,694 characters.
  - The section is now the `curated-knowledge` skill. `knowledgeContext()` sends it right after the knowledge block on every call that carries one: chat turn, grounding pass, deep analysis and evals.
  - Specs: agents.md §2.1, §4.1, Appendix A and the new Appendix B; knowledge R19; two scenarios in sessions-chat "Skills the assistant is given".
  - Evidence: [evidence/1.13.2/](evidence/1.13.2/).
- **Each agent gets only its own skills, from the app bundle, checked at startup** (roadmap 1.13.1, [BA-199](https://halo-powered.atlassian.net/browse/BA-199), epic [BA-198](https://halo-powered.atlassian.net/browse/BA-198)):
  - Session workspaces no longer seed or discover skills. Before, every session got a copy of `interactive-visuals`, so the assistant's catalog listed the designer's skill and it was offered the `skill`, `skill_search` and `skill_read` tools. Now the assistant gets no catalog and none of those tools.
  - The designer reads `interactive-visuals/SKILL.md` from the bundle. Its description now starts with "Use when".
  - New `mastra/app-skills.ts` loads `skills/<name>/`. Each agent declares its on-demand skills in one table, which is empty for now. Every skill is validated when the backend starts: front matter, name equal to its folder, a "Use when" description and every linked `phases/` / `references/` file. A broken skill stops the backend with `Invalid app skills:`.
  - Workspace copies left by earlier versions stay on disk and are never read.
  - Specs: ADR-0018; agents.md §2.1, §2.2, §3.8 (the workspace tools the assistant is really offered, closing an open question), §7.1–§7.4; data-model §4.1 and §4.6; sessions-chat Feature "Skills the assistant is given"; the BA-198 epic spec and Milestone 1.13. The epic was re-scoped with the user: `visual-tailoring` and `sql-dialects` are cut, and 1.13.3 is merged into 1.13.2.
  - Tests: `frontend/e2e/assistant-skills.spec.ts`, `mastra/app-skills.spec.ts`, a designer skill test in `visualization.service.spec.ts`.
  - Evidence: [evidence/1.13.1/](evidence/1.13.1/).

### Cut
- **1.13.3 curated-knowledge and sql-dialects skills** ([BA-201](https://halo-powered.atlassian.net/browse/BA-201)): curated-knowledge was merged into 1.13.2. sql-dialects was dropped because the app has no dialect guidance to move. The on-demand `visual-tailoring` skill planned in 1.13.2 was also cut: its 427 characters of rules would have cost a catalog and usage note of about 1,045 characters on every turn. Both were decided with the user on 2026-10-13.

## 2026-10-12

### Added
- **Workflow pane: click a task to see its summary, agents and completion** (roadmap 1.11.3, [BA-174](https://halo-powered.atlassian.net/browse/BA-174), epic [BA-169](https://halo-powered.atlassian.net/browse/BA-169)); the `workflow-steps` mod is 0.3.0:
  - Every row of the queue (done, running, tentative and queued) shows its agent (`main`, `main +k`, `~main` expected for a queued step), tokens, cost, a completion bar with its %, and a one-line summary when the pane has room; the header adds `overall <p>%`, the mean of the rows.
  - Rows are `Button`s: a click, or Enter after `ctrl+x tab`, opens a detail under the row (the summary, the step's checklist with each check met or not, the agents with their own tokens, the cost and the confidence), and pressing again closes it; several rows can stay open. A queued step's detail shows what CLAUDE.md expects of it.
  - Completion is the share of the step's checklist met, from facts read off the task's calls (`roadmap.md` edited with `Acceptance` and a status for step 3, tests run and the last run passed for step 9, and so on); step 1's checks are the session's. A subagent's own `turn.complete` (its `agentId`) credits its tokens to it and to the task it was spawned under, and marks it finished. Cost stays at task level: no cost per agent, no price table.
  - A row is never wider than the pane: columns drop in a fixed order (duration and step first) and the summary only shows with 12 columns to spare, because a `Button` does not truncate its children. A live session in a 72-column sidebar found both this and the step-1 case before the tests did.
  - Specs: `delivery.md` §9 (rows, summary, completion table, details, figures, widths), the BA-169 epic spec (scope, stories, out of scope) and the mod README; Jira BA-174 created under BA-169 and the epic's out-of-scope line updated.
  - Evidence: [evidence/1.11.3/](evidence/1.11.3/).

## 2026-10-11

### Added
- **Local mode: sign in as a seeded persona, roles enforced** (roadmap 2.1.7, epic [BA-161](https://halo-powered.atlassian.net/browse/BA-161); Jira story key pending):
  - Local mode (the npx web app and the desktop app) no longer runs as one implicit user with every permission. At startup the backend seeds five directory users: Demo User (`local`, always Platform admin, keeps every item stored before this change), Uma User (User), Mark Maker (Maker), Dana Data Owner (Data owner of every datasource, also each new one) and Avery Approver (Approver). Each seeded role is applied once, so a role removed in Admin stays removed. Admin R69–R74.
  - The app opens on a sign-in page with a **Sign in as** dropdown; no password. `GET /auth/local/users`, `POST /auth/local/sign-in`, `POST /auth/local/sign-out` (api 91–93, 404 on an org server). The session token travels as `Authorization: Bearer`, so the same path works from the web app and the desktop's `file://` renderer; it ends at Sign out or after 30 days. `GET /me` answers 401 with `mode` when nobody is signed in, in both modes, and the frontend no longer falls back to a local user when the backend is unreachable.
  - Roles, permissions, owner scoping, activity events and the Admin area now apply in local mode exactly as on an org server; Admin copy that named Entra ID reads for local mode. Migration M13 stamps `ownerId: "local"` on ownerless private documents and moves the per-user settings keys to `…:local`. The Electron readiness probe is `GET /me` (200 or 401).
  - Specs: ADR-0012; admin R2, R10, R11, R18, R21, R33, R34, R36, R40, R54, R60 amended, R69–R74 added with the Feature "Sign in to local mode"; app-shell R4/R50; api.md 1.9, 2.13 (64, 91–93), 2.15, 4.3; data-model 3.2.2, 3.14, 3.15, M13; ui.md 1.3–1.6, 4.17.1, 4.18.6; glossary, vision, non-functional (local sign-in is not a security boundary), tech-stack, delivery, agents; owner-scoping rules in the other capability specs now say "in both modes".
  - Tests: `frontend/e2e/local-sign-in.spec.ts` (8 scenarios); the fixture signs every other web scenario in as Demo User (`autoSignIn`, `autoSignInAs`); `org-sign-in.spec.ts` gains "an org server never offers the local sign-in"; backend `local-auth.e2e-spec.ts` rewritten; unit tests for seeding, the guard, sessions, M13 and the sign-in page.
  - Evidence: [evidence/2.1.7/](evidence/2.1.7/).

### Added
- **Admin panel: Users & groups** (roadmap 2.1.4, [BA-165](https://halo-powered.atlassian.net/browse/BA-165), epic [BA-161](https://halo-powered.atlassian.net/browse/BA-161)): the Users · n / Groups · n views, search over name, email and group, the six role chips with counts, the users table (roles, IdP groups, agents owned, last active, status Active / Inactive / Not signed in / Deactivated), 25 rows a page, the "Last sync" note from the newest SCIM request, and the Assign role dialog. `GET /admin/users` and `GET /admin/groups` (api 83, 87). Admin R39, R49–R57. Tests: `frontend/e2e/org-admin-users.spec.ts` (8 scenarios), the completed "A bootstrap admin sees the Admin area", and `backend/test/org-admin.e2e-spec.ts`. Evidence: [evidence/2.1.4/](evidence/2.1.4/).
- **Admin panel: Edit a user** (roadmap 2.1.5, [BA-166](https://halo-powered.atlassian.net/browse/BA-166)): a detail panel with role checkboxes and their descriptions, Data owner per datasource, group-mapped and bootstrap roles locked with their reason, your own Platform admin locked, read-only groups, agents owned, **Transfer ownership** and an all-or-nothing **Save changes**. `GET /admin/users/:id`, `PUT /admin/users/:id/roles`, `POST /admin/agents/transfer` (api 84–86). Saving runs in a new document-store transaction (`DocStoreTransactions`, data-model 2.4). A transferred agent acts as deleted in its former owner's sessions; a name clash answers 409. Admin R58–R64. The users table narrows to at least 480 px while the panel is open, so both fit at 1440 px (the panel overflowed by 38 px at 560 px). Tests: `org-admin-edit-user.spec.ts` (9 scenarios, one now checking the panel fits). Evidence: [evidence/2.1.5/](evidence/2.1.5/).
- **Admin panel: Roles & permissions** (roadmap 2.1.6, [BA-167](https://halo-powered.atlassian.net/browse/BA-167)): the read-only matrix of five roles and eleven permissions, and the Entra ID group → role mappings with Add mapping and remove with confirmation. `GET` / `POST` / `DELETE /admin/role-mappings` (api 88–90); `mapping.added` / `mapping.removed` events. Admin R65–R68. Tests: `org-admin-roles.spec.ts` (6 scenarios). Evidence: [evidence/2.1.6/](evidence/2.1.6/).
- **Admin panel: Overview** (roadmap 2.1.3, [BA-164](https://halo-powered.atlassian.net/browse/BA-164)): tiles for active users (30 days) and agents live; Needs attention with Assign (transfer an ownerless agent), Inspect (read-only list of failed turns) and Clean up (remove direct Maker from users inactive 90+ days); the weekly active users chart (8 weeks); Recent activity; **Export report** as CSV, guarded against spreadsheet formula injection. A failed turn in a session started from an agent records `agent.turn-failed`. `GET /admin/overview` and its export (api 81, 82). Admin R35–R48. Tests: `org-admin-overview.spec.ts` (7 scenarios). Evidence: [evidence/2.1.3/](evidence/2.1.3/).

### Fixed
- **A Data owner role whose datasource was deleted no longer grants anything** ([BA-163](https://halo-powered.atlassian.net/browse/BA-163)), as data-model 3.13 already said. Edit a user shows it as "Data owner · datasource removed" so the admin can untick it. Admin R20, R59; api 64, 84. Evidence: [evidence/2.1.5/](evidence/2.1.5/).
- **Streamed and action POST routes answer 200 as specified** (chat stream, knowledge bootstrap, developer-settings test endpoint, testing-data load); they answered Nest's default 201. api.md 1.4 now lists every POST that answers 200. Test: `backend/test/response-status.e2e-spec.ts`. Evidence: [evidence/2.1.4/](evidence/2.1.4/).

## 2026-10-10

### Added
- **Org server mode: sign-in with Entra ID, directory sync, roles and enforcement** (roadmap 2.1.2, [BA-163](https://halo-powered.atlassian.net/browse/BA-163), epic [BA-161](https://halo-powered.atlassian.net/browse/BA-161)):
  - With the `ORG_*` configuration the backend runs as an org server: OIDC sign-in and sign-out with Entra ID (`/auth/login`, `/auth/callback`, `POST /auth/logout`), an opaque session cookie, an Origin check on writes, just-in-time users, and SCIM 2.0 Users and Groups under `/scim/v2` behind a bearer token. A partial configuration or a multi-tenant issuer stops startup.
  - Five roles and eleven permissions (admin R21) are resolved per request from direct assignments, group mappings and the bootstrap admins, and a global guard checks one requirement on every route; a startup self-check refuses to boot if a route has none. `GET /me` answers the signed-in user, or the local user with every permission in local mode. `POST` / `DELETE /admin/role-assignments`.
  - Sessions, agents, built-in agent pins, knowledge, verified queries, metrics, eval runs, UI preferences and in-memory jobs (previews, eval runs, deep analysis) are private to their owner through an owner-scoped document store; datasources, datasets and the LLM configuration are shared and managed by Platform admins.
  - Users are matched by token subject, then UPN, never by the `email` claim; a UPN now held by a different subject is refused, and SCIM gives a departed user's name to a new record (decided with the user, against the "nOAuth" account-takeover class).
  - Frontend: a sign-in page, the rail avatar with an account menu and **Sign out**, an **Admin** rail item for Platform admins opening the admin area's shell, a toast on 403, and controls hidden by permission. Local mode looks and behaves as before.
  - Specs: ADR-0010 and ADR-0011; the new [admin capability](specs/capabilities/admin/spec.md) R1–R36 with three Playwright Features and the API Feature; [api.md](specs/system/api.md) 1.9, 2.12–2.15 and 6; [data-model.md](specs/system/data-model.md) 3.14–3.15; [ui.md](specs/system/ui.md) 1.3, 1.6, 4.17, 4.18; owner-scoping rules in the affected capability specs; tech-stack, delivery, non-functional and the glossary.
  - Tests: Playwright `org` project (`npm run test:e2e:org`, 16 scenarios) with an in-test OIDC stub; backend API tests `org-auth`, `scim`, `owner-isolation`, `local-auth`; unit tests for the guard, matrix, owned store, sign-in, SCIM and config.
  - Evidence: [evidence/2.1.2/](evidence/2.1.2/).
- **Admin Panel epic: multi-user vision, ADR-0010 and epic spec** (roadmap 2.1.1, [BA-162](https://halo-powered.atlassian.net/browse/BA-162), epic [BA-161](https://halo-powered.atlassian.net/browse/BA-161)):
  - The vision drops "Not multi-user". The app now has two modes: local mode (default, unchanged, no sign-in) and org server mode, which an organisation self-hosts. There are new principles on server-enforced permissions, private-by-default data and Entra ID as the identity owner, and a Platform admin persona. [vision.md](specs/product/vision.md).
  - ADR-0010 (Accepted): one build for both modes; OIDC sign-in with Entra ID and a backend session cookie; SCIM 2.0 inbound; five roles enforced by a global permission guard; `ownerId` on private data; datasources, datasets and the LLM configuration org-wide; SQLite kept. [architecture.md](specs/system/architecture.md).
  - The epic spec [specs/epics/BA-161/spec.md](specs/epics/BA-161/spec.md) (confirmed) covers screens P1–P4 of the Figma board *Agent Hub — E2E lifecycle (proposed)*. Requests, Registry, Policies, Audit log, custom roles and desktop-as-client are out of scope.
  - A new Release 2 (Multi-user) with Milestone 2.1 and features 2.1.1–2.1.6 in [roadmap.md](roadmap.md), and the epic row in [specs/README.md](specs/README.md). Jira: epic BA-161 with stories BA-162 to BA-167.
  - Evidence: [evidence/2.1.1/](evidence/2.1.1/). Planning only: no code, UI or test change.
- **Inferred task queue in the workflow pane** (roadmap 1.11.2, [BA-171](https://halo-powered.atlassian.net/browse/BA-171), epic [BA-169](https://halo-powered.atlassian.net/browse/BA-169)). Developer tooling, no application change:
  - The **Workflow** pane of the `workflow-steps` mod (version 0.2.0) is now a task queue inferred from tool calls, with nothing asked of Claude and no prompt changed. Task `#1` (Understand the goal) runs from session start; each tool call is mapped to a step by file or command (`roadmap.md` → 3, `specs/system/architecture.md` → 4, `specs/**` → 5, `evidence/*/e2e-impact.md` → 6, Playwright and API E2E files → 7, `frontend/src`, `backend/src` and `.claude` → 8, test, build, lint and check-specs commands → 9, `changelog.md` and `evidence/**` → 10, `retrospective.md` → 11; any unmatched call before the first write → 1; `AskUserQuestion` → 2). Shell commands count too: a path named in a `Bash` command stands for the file, strongly when the command writes (a redirect, `tee`, `sed -i`, `cp`, `mv`, a heredoc), and paths inside a `.claude/worktrees/<name>/` checkout are matched past that prefix.
  - A step change opens a tentative task (`#n?`) that earns its number after three matched calls or one strong signal (a write, a question or a test command) and is dropped after three unmatched calls or a call for the running step. A step that runs again gets a new number. Done rows show step, agent, duration, tokens, cost, a confidence bar and the evidence (`Edit roadmap.md ×4`); the running row lists its subagents; step-9 tasks are marked `passed` or `failed`; the remaining steps are queued with the numbers they will get; steps without a signal are listed apart; done rows beyond the last twelve fold into one line. `/workflow reset` starts the queue over.
  - Tokens are each turn's input and output tokens, added to the running task; cost is the session cost delta between a task's start and end, as `/cost` counts it. Nothing is stored across sessions.
  - Specs: epic spec [specs/epics/BA-169](specs/epics/BA-169/spec.md) (new story, scope); [delivery.md](specs/system/delivery.md) §9 (the rule table, queue, rows, figures and commands); the mod README. No capability spec, Gherkin or Playwright impact (step 6: none).
  - Tests: `hooks/rules.ts` is a pure module with seven tests of its own; ten queue tests drive the hooks with the test kit (start, strong and weak signals, threshold and drop, repeats and pass/fail, usage and cost, subagents, the fold, reset, the fallback). Written first and red ([evidence/1.11.2/plugin-test-first-run.txt](evidence/1.11.2/plugin-test-first-run.txt)).
  - Evidence: [evidence/1.11.2/](evidence/1.11.2/): validation, the tests red then green, the spec checks, a type-check of the hooks against the engine declarations, and screen captures of a live session in which one read and one shell write moved the queue from `#1` to `#2 Update changelog with evidence`. Three live runs each found a call shape the tests had not (a shell search, a shell write, a worktree's absolute path); each became a rule and a test. Desktop app not run; the pane was seen in the terminal.
- **Claude Code workflow mod in the repository** (roadmap 1.11.1, [BA-170](https://halo-powered.atlassian.net/browse/BA-170), epic [BA-169](https://halo-powered.atlassian.net/browse/BA-169)). Developer tooling, no application change:
  - `.claude/mods/workflow-steps/`: a Claude Code mod that opens a **Workflow** pane beside the transcript listing the eleven-step workflow from [CLAUDE.md](CLAUDE.md) (number, title, first sentence) and its mandatory first action. It reads the file at session start and on `/workflow`, which also focuses the pane; without a readable `## Workflow` section it shows a built-in copy and says so. Static checklist, nothing stored. Four tests run with `claude plugin test`.
  - The repository is a plugin marketplace (`.claude-plugin/marketplace.json`, name `bi-assistant`) and the committed `.claude/settings.json` registers it from GitHub and enables `workflow-steps@bi-assistant`, so Claude Code offers the install to a developer who trusts the folder. Developers changing the mod load it with `claude --plugin-dir .claude/mods/workflow-steps`.
  - Specs: epic spec [specs/epics/BA-169](specs/epics/BA-169/spec.md); [delivery.md](specs/system/delivery.md) §9 (mods layout, marketplace, project settings, develop and verify recipes, the mod's behaviour); README *Development*. No capability spec, Gherkin or Playwright impact (step 6: none).
  - Evidence: [evidence/1.11.1/](evidence/1.11.1/): validation of the mod and the marketplace, the tests (first red run and green), the spec checks, a marketplace install from the branch's path, and screen captures of the pane in a live Claude Code session, at start and after `/workflow`. Desktop app not run; the pane was seen in the terminal.
- **Per-model reasoning effort in LLM Settings** (roadmap 1.10.1, [BA-160](https://halo-powered.atlassian.net/browse/BA-160), epic [BA-159](https://halo-powered.atlassian.net/browse/BA-159)):
  - Settings → LLM has a **Reasoning effort** select under the model. It lists only the levels the typed model accepts, for example `Minimal / Low / Medium / High` for `gpt-5`, and is hidden for models without reasoning (`gpt-4.1`). Unknown names get `Low / Medium / High`. Save stores the chosen effort with the connection.
  - Fixed along the way: reasoning models such as `gpt-5` failed **Test connection** (and therefore Save) with `LLM request timed out after 30s`. The probe now asks for the model's lowest level (`minimal` on `gpt-5`), so it answers within the limit; answers use the chosen effort.
  - Every model call maps its effort to the nearest level the model accepts, so fixed efforts such as the SQL fixer's `low` still work on models that only take `high`. Claude Haiku 5.5 now receives effort (it was dropped with the older Haiku models).
  - Backend: a built-in level table in `backend/src/mastra/effort-levels.ts`, checked against the OpenAI model pages and Anthropic's *Effort* page; `GET /llm/effort-levels`; `PUT /llm/settings` accepts `reasoningEffort`. No migration: stored `low` / `medium` / `high` values stay valid.
  - Specs: epic spec [specs/epics/BA-159](specs/epics/BA-159/spec.md); llm-settings R7, R16, R23 and new R36–R41 with three Gherkin scenarios; [agents.md](specs/system/agents.md) 1.4 (level table); [api.md](specs/system/api.md) 30–32a; [data-model.md](specs/system/data-model.md); [ui.md](specs/system/ui.md) 4.9; the glossary.
  - Tests: three new scenarios in `frontend/e2e/llm-settings.spec.ts`; the LLM stub records probes and `reasoning_effort`; new backend unit tests for the table, the mapping, the probe and save.
  - Evidence: [evidence/1.10.1/](evidence/1.10.1/).
- **Light theme and open navigation drawer by default, remembered in the database** (roadmap 1.10.2, [BA-168](https://halo-powered.atlassian.net/browse/BA-168), shipped in the BA-159 PR at the user's request):
  - A fresh install opens in the Light theme (even with a dark OS) and with the navigation drawer expanded. System, Light and Dark are still the Theme choices.
  - The Theme choice and the drawer's Expand / Collapse state are stored in the backend (`settings` document `ui-preferences`, `GET` / `PUT /ui-preferences`), so they survive another browser profile or port on the same data. A browser-storage copy still applies them before the first paint; the backend wins once loaded. A theme saved only in browser storage before this change moves to the backend once (M12). Opening the drawer by clicking Sessions isn't remembered.
  - ADR-0009 (supersedes ADR-0007's preference storage and default); app-shell R2, R39, R43, new R50 and the drawer and appearance scenarios; [api.md](specs/system/api.md) 2.12; [data-model.md](specs/system/data-model.md) 3.2.1 and M12.
  - Tests: 4 new and 5 updated E2E scenarios (navigation, appearance, and the axe scans now choose System before switching the OS theme); the web visual baseline regenerated for the expanded drawer; backend and frontend unit tests for the preferences.
  - Evidence: [evidence/1.10.2/](evidence/1.10.2/).

### Changed
- **The Reasoning effort select is always visible** (roadmap 1.10.1, [BA-160](https://halo-powered.atlassian.net/browse/BA-160)), at the user's request: hiding it for models without levels left users unaware it existed. It now shows disabled as `Default — enter a model first` or `Default — not available for this model`, with a hint linked as its accessible description saying why. It is labelled with its own `<label for>`, so its accessible name is exactly "Reasoning effort" (a wrapping label had added the option text, which also matched "Model"). Specs: llm-settings R37 and new R42, the Gherkin "Offers the effort levels of the chosen model", [ui.md](specs/system/ui.md) 4.9. Evidence: [evidence/1.10.1/](evidence/1.10.1/) (three new screenshots, E2E re-run 71 passed).
- **Worktree naming and cleanup rules** ([CLAUDE.md](CLAUDE.md) *Branching convention*, shipped with epic [BA-159](https://halo-powered.atlassian.net/browse/BA-159) at the user's request): a worktree folder must be named after its epic, `.claude/worktrees/<EPIC-ID>-<short-description>`, and an app-created worktree is moved to that name before the first commit; once the PR merges, deleting the worktree folder and branch (and the worktree's isolated resources) is mandatory, with the exact commands. This branch's own worktree keeps its app-given name (`bridge-cse_01DwV7bpMzhV2fENvvXtnvJo`), an exception the user chose. Evidence: documentation only, no app change.

## 2026-10-09

### Added
- **Agent editor with a preview chat** (roadmap 1.9.5, [BA-155](https://halo-powered.atlassian.net/browse/BA-155), epic [BA-150](https://halo-powered.atlassian.net/browse/BA-150)):
  - **New agent** on the hub and **Edit** on your own agents open a full-page editor: name, description, instructions, dataset checkboxes (a dataset that no longer exists stays listed as `<name> (missing)`), up to 5 starter questions, a model override and a reasoning effort.
  - **Save** keeps a draft; **Publish** saves and makes it Live. Editing a Live agent shows `Unpublished changes`, and its sessions keep the Live version until you publish. Leaving with unsaved changes asks `Discard unsaved changes?`.
  - **Preview** opens a chat in the Details panel that runs the saved draft. Sending saves the form first. **Reset preview** starts over. Leaving the editor discards the preview with its memory and workspace, and previews left by a crash are swept at the next start.
  - Backend: a preview is an in-memory session (`POST /sessions { agentId, preview: true }`, `DELETE /sessions/:id` → `Preview discarded`), never in the sessions collection (ADR-0008). It runs through the normal chat routes, so the chat component is reused.
  - Specs: agents-evals R1, R5 and R54–R61 and the Feature "Agent editor"; sessions-chat R54; app-shell R3 and R10; [api.md](specs/system/api.md) §2.1 and endpoint 3; [data-model.md](specs/system/data-model.md) §3.12; [agents.md](specs/system/agents.md) Block 5 and `agent-overrides`; [ui.md](specs/system/ui.md) §1.4, §4.4, §4.5 and the new §4.5.1; glossary.
  - Tests: new `frontend/e2e/agent-editor.spec.ts` (8 scenarios, including an axe scan in both themes); two hub scenarios updated; preview tests added to `backend/test/agent-sessions.e2e-spec.ts` (now 9, including the sweep after a restart); 2 backend and 21 frontend unit tests. Full web suite: 68 passed, 2 skipped (desktop only). Desktop not run.
  - Evidence: [evidence/1.9.5/](evidence/1.9.5/).
- **Start a session from an agent** (roadmap 1.9.3, [BA-153](https://halo-powered.atlassian.net/browse/BA-153), epic [BA-150](https://halo-powered.atlassian.net/browse/BA-150)):
  - **Start chat** sits on the Official card, on every Live user agent's card and in their detail views. On a Live agent it creates the session at once, named after the agent, over those of its datasets that still exist. On the Official agent it opens the new-session screen. It is disabled when none of the agent's datasets exist.
  - Every turn applies the agent's current Live version: its instructions as a labelled, user-supplied context block after every other block, and its model and reasoning-effort overrides, which apply to the assistant only. This covers chat turns, the grounding pass and deep analysis. A draft never applies. The read-only guard still rejects writes the instructions ask for.
  - The page header shows an **Agent** chip, the session row reads `<agent> · <datasets>`, and the welcome block offers the agent's description and starter questions. When the agent is deleted, its sessions keep their transcript, continue with the plain assistant and read `<name> · agent deleted`.
  - API and data: `POST /sessions` accepts `{ agentId }`; sessions gain optional `agentId` and `agentName` (no migration); every session the API returns carries a derived `agent`. The model resolver takes an optional model override, read by the assistant from the new `agent-overrides` requestContext key.
  - Specs: sessions-chat R52–R59 and the Feature "Sessions started from an agent"; agents-evals R1, R5 and R53; [api.md](specs/system/api.md) §2.1 and endpoint 3; [data-model.md](specs/system/data-model.md) §3.4 and §3.13; [agents.md](specs/system/agents.md) §1.2–1.4 and §4.1–4.2 (Block 5); [ui.md](specs/system/ui.md) §1.2, §1.3, §4.4, §4.5 and §4.12; app-shell R49; glossary.
  - Tests: new `frontend/e2e/agent-sessions.spec.ts` (6 scenarios, driven by a recording LLM stub, `e2e/helpers/llm-stub.ts`, which `llm-settings.spec.ts` now shares); the hub's detail-actions scenario updated; new backend API test `backend/test/agent-sessions.e2e-spec.ts` (7, including a restart), with the backend process harness moved to `test/backend-process.ts`; 10 backend and 17 frontend unit tests. Full web suite: 60 passed, 2 skipped (desktop only). Desktop not run.
  - Evidence: [evidence/1.9.3/](evidence/1.9.3/).
- **Agent Hub screen** (roadmap 1.9.4, [BA-154](https://halo-powered.atlassian.net/browse/BA-154), epic [BA-150](https://halo-powered.atlassian.net/browse/BA-150)):
  - The Agents screen is now the Agent Hub, following the mockup:
    - a full-width search over name and description;
    - the filter pills All, Pinned, Official and Mine;
    - card sections Official, Mine and System, three cards to a row with `Show more (<n>)`.
  - Cards show the name, description, owner (`You`, `Official` or `System`), the `Draft`/`Live` chip, `Unpublished changes` and `Missing dataset: <names>`.
  - Pins apply at once, put the card first in its own section, survive a restart, and revert with a toast if saving fails.
  - The detail view gains Publish and Delete (with confirmation) for user agents. **New agent** is shown but disabled until the editor (1.9.5). Start chat arrives with 1.9.3.
  - The old agent list component is removed.
  - Specs: agents-evals R1–R9 rewritten, plus the Feature "Agent Hub"; [ui.md](specs/system/ui.md) §4.4–4.5; glossary.
  - Tests: new `frontend/e2e/agent-hub.spec.ts` (9 scenarios, including an axe scan); `agents.spec.ts` updated for Show more; 12 unit tests for the section and filter logic. Full web suite: 44 passed, 2 skipped (desktop only). Desktop not run.
  - Evidence: [evidence/1.9.4/](evidence/1.9.4/).
- **Agent definitions: storage and API** (roadmap 1.9.2, [BA-152](https://halo-powered.atlassian.net/browse/BA-152), epic [BA-150](https://halo-powered.atlassian.net/browse/BA-150)):
  - New `agents` collection and `user-agents` backend module. A user agent keeps a draft and an optional Live version (name, description, instructions, datasets, starter questions, an optional model and reasoning effort) and a pin. Built-in pins live in a `builtin-agent-pins` settings document. No migration.
  - New endpoints: `POST /agents`, `PUT /agents/:id/draft`, `POST /agents/:id/publish`, `DELETE /agents/:id` and `PUT /agents/:key/pin`. `GET /agents` lists built-in and user agents together, with kind, status, owner, pin, unpublished changes and missing datasets. `GET /agents/:key` also resolves user-agent ids. Built-in agents can't be edited or deleted.
  - Specs: rules R43–R52 and the Feature "Agent definitions (API)" in [specs/capabilities/agents-evals/spec.md](specs/capabilities/agents-evals/spec.md); [api.md](specs/system/api.md) endpoints 41–45 (later ones renumbered 46–57); [data-model.md](specs/system/data-model.md) §3.2 and §3.10; glossary terms for user, official and system agents, draft, Live and pin.
  - Tests: backend e2e `backend/test/user-agents.e2e-spec.ts` (9 tests, including a real backend restart on the same data dir) and 23 new unit tests. The Agents screen is unchanged; `agents.spec.ts` still passes 9/9.
  - Test harness: `E2E_BACKEND_PORT` lets the Playwright suite run beside a desktop app that holds port 3000 ([tech-stack.md](specs/system/tech-stack.md)).
  - Evidence: [evidence/1.9.2/](evidence/1.9.2/).
- **Agent Hub planned** (roadmap 1.9.1, [BA-151](https://halo-powered.atlassian.net/browse/BA-151), epic [BA-150](https://halo-powered.atlassian.net/browse/BA-150)):
  - New epic spec [specs/epics/BA-150/spec.md](specs/epics/BA-150/spec.md), confirmed by the user. Users build agents on top of the assistant (instructions, datasets, starter questions, model override), test them as drafts, publish them, pin them and start chats from them. The Agents screen becomes a hub with the filters All, Pinned, Official and Mine, plus a System section for the helper agents.
  - ADR-0008 in [specs/system/architecture.md](specs/system/architecture.md): a user agent is a stored configuration (a draft and a Live version) applied to the assistant on each turn, not an agent registered at runtime. So the read-only guard and the grounding checks always hold.
  - Milestone 1.9 in [roadmap.md](roadmap.md), with one feature per story (1.9.1–1.9.5), and the epic row in [specs/README.md](specs/README.md).
  - Decisions: teams, the org and sharing are out (the app stays local-first); the epic is inside the 1.0 Beta; the hub UI is built with today's styles and restyled later by BA-141.
  - Evidence: [evidence/1.9.1/](evidence/1.9.1/).
- **Aligned with the Insight Agent AI Figma design** (roadmap 1.8.8, [BA-158](https://halo-powered.atlassian.net/browse/BA-158), epic [BA-141](https://halo-powered.atlassian.net/browse/BA-141)):
  - Light tokens now come from the Figma variables (brand `#0B41AD`, text `rgba(0,0,0,.85)`, headings `#001F52`, radius 12, Figma shadows), and the navy dark set is re-derived from them.
  - Shell: the Figma's teal gradient frame with its texture, a 64 px translucent rail (menu, logo, workspace items, avatar, system logs, Settings, divider, LenAI mark and "Powered by LenAI"), and a 136 px banner with the Figma image, still reading "Agentic Hub".
  - The menu button expands the rail into a 240 px drawer with labels and the session list. This replaces the 1.8.5 session pane; choosing Sessions opens it.
  - The Sessions area has a page header: an icon, a 24 px light title, the datasource context and "Start New Conversation".
  - The details panel is closed on launch and opens on demand: a dataset element, an eval question, a visual, or "Expand right panel".
  - Chat restyled to the Figma: the user bubble with an avatar, answers with the sparks mark at 16/24 px, Figma tables, "Data used" styled as the Data Sources row, feedback icons always visible, the bordered prompt, and the AI disclaimer.
  - Buttons are 40 px tall at 14 px. Screen titles are 24 px light.
  - The 19 Figma assets are in `frontend/public/brand/agentic-hub/`, with the photos re-encoded as WebP (8.4 MB → 0.5 MB).
  - Specs: app-shell R1–R4, R10, R37 and R46–R49 with new Navigation rail scenarios; agents-evals R37 and its scenario; [ui.md](specs/system/ui.md) §1, §3, §4.12, §6, §7 and §9; sessions-chat UI; api.md `window:theme`; tech-stack.md.
  - Evidence (with a side-by-side against the Figma): [evidence/1.8.8/](evidence/1.8.8/).
- **Chat, visual panel, system logs and toasts in both themes** (roadmap 1.8.7, [BA-148](https://halo-powered.atlassian.net/browse/BA-148), epic [BA-141](https://halo-powered.atlassian.net/browse/BA-141)):
  - The session chat (including its `.prose-dark` Markdown styles and tooltips), the interactive visual panel frame, the system logs dialog, toasts and the backend banner now use theme tokens and the shared classes.
  - Toasts sit in a "Notifications" region (`aria-live="polite"`) with a "Dismiss notification" button (app-shell R30).
  - `SessionChat` unit tests assert token classes.
  - ui.md is synced to tokens throughout: §2 conventions, §3 shared components, §4 screens, §6.1 colour usage (the legacy dark palette section is retired) and §8.
  - Evidence: [evidence/1.8.7/](evidence/1.8.7/).
- **Feature screens in both themes** (roadmap 1.8.6, [BA-147](https://halo-powered.atlassian.net/browse/BA-147), epic [BA-141](https://halo-powered.atlassian.net/browse/BA-141)):
  - These screens now use only theme tokens and the shared `btn`, `chip`, `card`, `field`, `menu` and `list-row` classes: datasets, the catalog browser, metrics, entity details, agents (list, detail, eval trace), knowledge, and the datasource, LLM, testing-data and developer settings. The dataset editor header now wraps.
  - New E2E scenario: axe finds no violations on any screen in Light or Dark.
  - Fixed along the way: names for the Datasets and Agents search, layout and row-options buttons.
  - Evidence: [evidence/1.8.6/](evidence/1.8.6/).
- **Collapsible Sessions list pane** (roadmap 1.8.5, [BA-146](https://halo-powered.atlassian.net/browse/BA-146), epic [BA-141](https://halo-powered.atlassian.net/browse/BA-141)):
  - The pane has "Collapse session list" / "Expand session list" (not remembered between launches).
  - Rows show the session's datasets under its name, and the empty list reads "No sessions yet."
  - The new-session composer uses tokens and shared classes.
  - Specs: app-shell R46, R47 and R37, plus the Navigation rail scenario "Collapses and expands the session list".
  - Evidence: [evidence/1.8.5/](evidence/1.8.5/).
- **Agentic Hub shell: gradient frame, banner and navigation rail** (roadmap 1.8.3, [BA-144](https://halo-powered.atlassian.net/browse/BA-144), epic [BA-141](https://halo-powered.atlassian.net/browse/BA-141)):
  - The 296 px sidebar is replaced by a gradient frame. The always-visible icon rail holds Datasets, Agents, Knowledge and Sessions at the top, and the avatar, system logs and Settings at the bottom. Beside it, a canvas card holds the 72 px "Agentic Hub" banner (the page's only `h1`) over the page card (`main`) and the details panel card. The collapse and expand sidebar controls are gone.
  - **Sessions** is now a rail area, with a list pane beside the composer or chat.
  - **Settings** is now a rail area, with a section list beside the chosen form. "Back" is gone, and leaving and returning keeps the chosen section.
  - The window and document titles read "Agentic Hub". The OS app name, installers and data directory stay "Halo BI Assistant".
  - Theme switches suppress transitions for one frame, so every surface changes at once. Screen titles are now `h2`.
  - Specs: app-shell R1–R7, R32, R33, R36, R37 and R46, the new Feature "Navigation rail" (`frontend/e2e/navigation.spec.ts`), [ui.md](specs/system/ui.md) §1, §3.4, §7, §8, §9 and §10, and the sidebar references in the datasets, knowledge, metrics, diagnostics, sessions-chat, llm-settings, developer-settings and datasources specs, plus vision.md and non-functional N59/N60.
  - The web visual baseline is regenerated. Merged `main` (BA-156, E2E on the web target) and moved the Appearance spec to `app.fixture`.
  - Evidence: [evidence/1.8.3/](evidence/1.8.3/).
- **Shared component classes** (roadmap 1.8.4, [BA-145](https://halo-powered.atlassian.net/browse/BA-145), epic [BA-141](https://halo-powered.atlassian.net/browse/BA-141)):
  - Tailwind v4 `@utility` classes in [frontend/src/styles/components.css](frontend/src/styles/components.css), built from the theme tokens only: pill buttons (`btn` with primary, secondary, outline, ghost and danger variants, plus `btn-icon`), status chips (`chip-warning|info|neutral|success|danger`), `card`, `card-muted`, `list-row`, `filter-pill`, `field`, `field-label`, `section-header`/`section-title` and `menu`/`menu-item`.
  - Documented in [ui.md](specs/system/ui.md) §3.6. The Appearance section now uses `card` and `field-label`.
  - Evidence: [evidence/1.8.4/](evidence/1.8.4/).
- **Light and dark themes with an Appearance setting** (roadmap 1.8.2, [BA-143](https://halo-powered.atlassian.net/browse/BA-143), epic [BA-141](https://halo-powered.atlassian.net/browse/BA-141)):
  - Settings → **Appearance** (fifth section) offers System, Light and Dark. System is the default and follows the OS live. The choice applies at once and is kept in `localStorage` under `questions-to-insights:theme`.
  - Semantic theme tokens with a light set and an approved navy dark set, in [frontend/src/styles/tokens.css](frontend/src/styles/tokens.css), mapped into Tailwind v4 with `@theme inline` (ADR-0007). Every text pair meets WCAG AA in both themes.
  - An inline boot script in `index.html` applies the theme before the app renders. `ThemeService` keeps it in sync. The desktop window background follows the theme through the new `desktop.setWindowTheme` / `window:theme` IPC.
  - Noto Sans (`@fontsource/noto-sans` 5.3.0) is bundled and is now the app's font.
  - Only the page background and the Appearance section use the tokens so far. The other screens move over in 1.8.3–1.8.7.
  - Specs: app-shell R39–R45 and Feature "Appearance" (`frontend/e2e/appearance.spec.ts`, new), [ui.md](specs/system/ui.md) §4.16, §6.0 and §6.5, and updates to [data-model.md](specs/system/data-model.md), [api.md](specs/system/api.md), [tech-stack.md](specs/system/tech-stack.md) and [non-functional.md](specs/product/non-functional.md) N64.
  - The E2E helper `createWorldCupDatasource` honours `WORLD_CUP_DB_PORT`, so a worktree can run the suite against its own compose stack.
  - Evidence: [evidence/1.8.2/](evidence/1.8.2/).
- **Agentic Hub look and feel planned** (roadmap 1.8.1, [BA-142](https://halo-powered.atlassian.net/browse/BA-142), epic [BA-141](https://halo-powered.atlassian.net/browse/BA-141)):
  - New epic spec [specs/epics/BA-141/spec.md](specs/epics/BA-141/spec.md), confirmed by the user. It plans a light theme and a navy dark theme (System by default), a gradient frame, an "Agentic Hub" banner, an icon rail, a sessions list pane and pill and chip components. Only the look changes.
  - ADR-0007 in [specs/system/architecture.md](specs/system/architecture.md): semantic design tokens mapped into Tailwind v4, a System / Light / Dark preference applied before first paint, and a bundled webfont.
  - Milestone 1.8 in [roadmap.md](roadmap.md), with one feature per story (1.8.1–1.8.7), and the epic row in [specs/README.md](specs/README.md).
  - Decisions: `productName`, the installers and the data directory stay "Halo BI Assistant"; only the window title, document title and settings footer become "Agentic Hub". The mockup's "Powered by LenAI" footer is left out.
  - Evidence: [evidence/1.8.1/](evidence/1.8.1/).

### Fixed
- **Reopening a session showed its transcript as it was before that visit's turns** (found while building roadmap 1.9.3, [BA-153](https://halo-powered.atlassian.net/browse/BA-153)): the session list kept the copy loaded before the first turn. A finished turn now refreshes the shell's copies (`SessionChat` emits `sessionUpdated`; same id, so an in-flight stream is never disturbed). Covered by `agent-sessions.spec.ts` "deleting the agent keeps its sessions on the plain assistant". Evidence: [evidence/1.9.3/](evidence/1.9.3/).
- **Agent Hub's active filter pill readable in dark** (roadmap 1.9.4, [BA-154](https://halo-powered.atlassian.net/browse/BA-154), epic [BA-150](https://halo-powered.atlassian.net/browse/BA-150)):
  - Merging `main` (v0.25.0, BA-141) moved the hub onto the theme tokens. The shared `filter-pill-active` kept `primary` text, which is 4.34:1 on the selected fill in dark, so the axe scan failed. It now uses `on-primary-soft` in both themes (`components.css`, [ui.md](specs/system/ui.md) §3).
  - Full web suite after the merge: 54 passed, 2 skipped (desktop only). Desktop not run.
  - Evidence: [evidence/1.9.4/](evidence/1.9.4/) (`merge-main-*`).
- **Shared component classes could lose to Tailwind's base reset** (roadmap 1.8.4, [BA-145](https://halo-powered.atlassian.net/browse/BA-145)):
  - The classes in `frontend/src/styles/components.css` moved from `@utility` to `@layer components` and now reference the raw `--qti-*` tokens, so utilities on the same element override them without `!`.
  - `index.html` declares `@layer theme, base, components, utilities;` before anything else. Otherwise Angular's inlined critical CSS can name `components` first, and Tailwind's button reset then wins.
  - Evidence: the screenshots in [evidence/1.8.6/](evidence/1.8.6/).

### Changed
- **The E2E suite can run against any World Cup database** (with roadmap 1.9.5, [BA-155](https://halo-powered.atlassian.net/browse/BA-155)): `E2E_WORLD_CUP_DB_*`, loaded from a git-ignored `.env.e2e.local`, point the suite at a database such as a per-worktree one from the infra MCP service, and global setup then leaves Docker alone. The helpers derive catalog test ids and entity keys from the database name, and the read-only guard scenario counts rows over SQL instead of `docker exec`. Defaults are unchanged (the compose database). See [tech-stack.md](specs/system/tech-stack.md). Evidence: [evidence/1.9.5/](evidence/1.9.5/) (the whole run used such a database).
- **Agent Hub branch synced with `main`** (epic [BA-150](https://halo-powered.atlassian.net/browse/BA-150)): merged BA-156's web E2E harness into `feat/BA-150-agent-hub`. The `E2E_BACKEND_PORT` option added under 1.9.2 is removed, because the web target already gives each test its own free port and data dir. 1.9.2's checks were re-run on the web target; see [evidence/1.9.2/](evidence/1.9.2/).
- **Local test deploys check the default ports first** (roadmap 0.2.7, [BA-157](https://halo-powered.atlassian.net/browse/BA-157), epic [BA-89](https://halo-powered.atlassian.net/browse/BA-89)):
  - CLAUDE.md *Worktree deploy convention* gains a rule. Before starting the app for the user, check the default ports (3000, 55432, 6006, 3001, 4317, 4318) and reuse the shared World Cup Postgres. Work around any other busy port with flags or environment variables only. Keep tracked-file tweaks made only to run locally out of every commit. Stop processes by PID, never with `pkill -f`.
  - Evidence: [evidence/0.2.7/](evidence/0.2.7/).
- **E2E and testing run against the web app; the desktop app only on request** (roadmap 0.2.6, [BA-156](https://halo-powered.atlassian.net/browse/BA-156), epic [BA-89](https://halo-powered.atlassian.net/browse/BA-89)):
  - CLAUDE.md *Test target convention*: during epic development, E2E, evidence screenshots and manual checks use the web app built from the epic branch. Desktop runs only when the user asks; otherwise the evidence and PR list desktop as not run. Workflow step 9, the Evidence and E2E conventions point at it.
  - Playwright now has two projects sharing [`e2e/fixtures/app.fixture.ts`](frontend/e2e/fixtures/app.fixture.ts), which replaces `electron.fixture.ts`. `web` (the default, `npm run test:e2e`) starts the npm CLI per test on a free port and a temp data dir and drives it in Chromium at 1440×900. `desktop` (`npm run test:e2e:desktop`) launches Electron as before. The port-3000 check moved into the desktop launch, so web runs never need that port.
  - Desktop-only tests are skipped on web with "Desktop only: …": the diagnostics redaction and export test, and the "Restart backend" test. New browser scenarios cover the "Restart the CLI to apply" notice and a CLI restart. The observability export and LLM-settings relaunch tests restart or relaunch according to the target.
  - New web visual baseline `application-shell-web-linux.png`.
  - Specs: Gherkin in [developer-settings](specs/capabilities/developer-settings/spec.md) and [diagnostics](specs/capabilities/diagnostics/spec.md) (`@desktop-only` tags), plus [delivery.md](specs/system/delivery.md), [tech-stack.md](specs/system/tech-stack.md), [ui.md](specs/system/ui.md) and the READMEs.
  - Web suite: 35 passed, 2 skipped (desktop only). Desktop not run. Evidence: [evidence/0.2.6/](evidence/0.2.6/).
- **One branch, one worktree and one PR per epic** (roadmap 0.2.5, [BA-149](https://halo-powered.atlassian.net/browse/BA-149), epic [BA-89](https://halo-powered.atlassian.net/browse/BA-89)):
  - CLAUDE.md *Branching convention*: all of an epic's stories are built on one branch, `<type>/<EPIC-ID>-<short-description>`, in one worktree, and ship as one PR that lists every story. Commits stay scoped to their story. The branch type is the highest-impact commit type in the epic.
  - Bugs: a Bug whose epic has an open branch is fixed there. A Bug against shipped work keeps its own `fix/<BUG-ID>` branch and PR.
  - Workflow step 3 and the Epic gate now point at the epic branch. [specs/system/delivery.md](specs/system/delivery.md) explains the version bump for a mixed-type epic PR. Story added to [specs/epics/BA-89/spec.md](specs/epics/BA-89/spec.md).
  - Evidence: [evidence/0.2.5/](evidence/0.2.5/).

## 2026-10-05

### Added
- **Developer guide for local observability** (roadmap 0.3.7, [BA-118](https://halo-powered.atlassian.net/browse/BA-118), epic [BA-111](https://halo-powered.atlassian.net/browse/BA-111)):
  - [docs/observability.md](docs/observability.md) covers starting Phoenix and Grafana, turning on **Settings → Developer → Developer observability** and restarting, and where to find each signal: Phoenix projects, Tempo search and TraceQL, Loki with its "Trace: <id>" link, and Prometheus. It also covers turning it off and troubleshooting (ingest lag, unreachable endpoints, worktree isolation).
  - Linked from README *Development*.
  - Verified by following it with the npm CLI against the real tools.
  - Evidence: [evidence/0.3.7/](evidence/0.3.7/).
- **Developer observability now exports backend logs, linked to their traces** (roadmap 0.3.6, [BA-117](https://halo-powered.atlassian.net/browse/BA-117), epic [BA-111](https://halo-powered.atlassian.net/browse/BA-111)):
  - When the active developer setting is on, the OpenTelemetry SDK also exports logs to `<OTLP endpoint>/v1/logs`.
  - Nest logs: [`developer-nest-logger.ts`](backend/src/infrastructure/telemetry/developer-nest-logger.ts) wraps `ConsoleLogger.prototype.printMessages`. Each line prints exactly as before and is also emitted as a log record.
  - Mastra's Pino logs: sent through `@opentelemetry/instrumentation-pino`, with stdout field injection disabled.
  - A line logged during a request or agent run carries that trace's id. Verified in real Grafana: a Loki line resolves to its Tempo trace.
  - Console output is byte-identical whether the setting is on or off, so the desktop system-logs panel is unaffected.
  - **Scope change:** `nestjs-pino` was dropped from the plan, because it would have turned the console output into JSON even with the setting off.
  - Specs: R24–R26 and a logs scenario in [specs/capabilities/developer-settings/spec.md](specs/capabilities/developer-settings/spec.md), plus tech-stack.md and the container diagram.
  - Evidence: [evidence/0.3.6/](evidence/0.3.6/).
- **Developer observability now sends agent traces to Arize Phoenix** (roadmap 0.3.5, [BA-116](https://halo-powered.atlassian.net/browse/BA-116), epic [BA-111](https://halo-powered.atlassian.net/browse/BA-111)):
  - When the active developer setting is on, [`backend/src/mastra/developer-exporters.ts`](backend/src/mastra/developer-exporters.ts) adds `@mastra/arize`'s `ArizeExporter` next to `MastraStorageExporter`. It sends OpenInference spans in OTLP protobuf to `<Phoenix endpoint>/v1/traces`, under the project `questions-to-insights`.
  - `observability.duckdb` keeps receiving every trace. When the setting is off, the exporter is never `require`d, so no OpenTelemetry module loads.
  - Specs: R21–R23 and a Phoenix scenario in [specs/capabilities/developer-settings/spec.md](specs/capabilities/developer-settings/spec.md), agents.md §1.7, tech-stack.md (`@mastra/arize` 1.3.16, pinned to match `@mastra/observability` 1.17.8), and the container diagram.
  - Verified against real Phoenix: the `questions-to-insights` project shows the assistant's `invoke_agent` → model and memory spans.
  - Evidence: [evidence/0.3.5/](evidence/0.3.5/).
- **Developer observability now exports backend traces and metrics to an OTLP endpoint** (roadmap 0.3.4, [BA-115](https://halo-powered.atlassian.net/browse/BA-115), epic [BA-111](https://halo-powered.atlassian.net/browse/BA-111)):
  - When the active developer setting is on, `main.ts` and `cli.ts` start the OpenTelemetry Node SDK **before** they import the app. It instruments HTTP, Express, NestJS, `pg` and undici, with fs, dns and net disabled. Traces go to `<OTLP endpoint>/v1/traces` and metrics every 10 s to `/v1/metrics`, both in OTLP protobuf, as `questions-to-insights`.
  - When the setting is off, nothing from OpenTelemetry is imported and nothing is sent. A failure to start logs one warning, and the backend runs without telemetry.
  - Code: [`backend/src/infrastructure/telemetry/developer-telemetry.ts`](backend/src/infrastructure/telemetry/developer-telemetry.ts). New pinned dependencies: `@opentelemetry/*` 0.222.0 / 2.11.0, `auto-instrumentations-node` 0.80.0.
  - Specs: R17–R20 and the Feature "Developer observability export" (`frontend/e2e/developer-observability.spec.ts`) in [specs/capabilities/developer-settings/spec.md](specs/capabilities/developer-settings/spec.md). The packages are listed in tech-stack.md, and the container diagram shows the developer-only OTLP edge.
  - Verified against real Grafana: Tempo shows http → NestJS → `pg.query` spans.
  - Evidence: [evidence/0.3.4/](evidence/0.3.4/).
- **Settings → Developer: a developer observability switch with restart to apply** (roadmap 0.3.2, [BA-113](https://halo-powered.atlassian.net/browse/BA-113), epic [BA-111](https://halo-powered.atlassian.net/browse/BA-111)):
  - **Settings:** a fourth row, "Developer", holds the "Developer observability" switch (off by default) and editable Phoenix (`http://localhost:6006`) and OTLP (`http://localhost:4318`) endpoints. The form and the backend both reject a value that isn't an http(s) URL.
  - **Test:** probes the typed endpoint from the backend with an empty OTLP protobuf export to `/v1/traces`. It reports "Reachable", a wrong status, or "Unreachable".
  - **Storage:** the setting is saved to `<APP_DATA_DIR>/developer-settings.json` (atomic write), not the document store, so entry points can read it before bootstrap (ADR-0006).
  - **Applying it:** the backend keeps the copy it read at startup as the active setting. A "Restart to apply" notice appears while the saved setting differs from it. In the desktop app, **Restart backend** respawns the backend through a new `backend:restart` IPC channel, outside the crash-restart budget. The browser (npm CLI) shows "Restart the CLI to apply" instead.
  - **Scope:** nothing is exported yet. The exporters arrive in 0.3.4–0.3.6.
  - **API:** new `GET`/`PUT /developer-settings` and `POST /developer-settings/test-endpoint`.
  - **Specs:** the new [developer-settings](specs/capabilities/developer-settings/spec.md) capability (Gherkin + `frontend/e2e/developer-settings.spec.ts`), plus api.md, data-model.md, ui.md §4.12, app-shell R5, the glossary and tech-stack.md.
  - Evidence: [evidence/0.3.2/](evidence/0.3.2/).
- **Opt-in `observability` Docker Compose profile** (roadmap 0.3.3, [BA-114](https://halo-powered.atlassian.net/browse/BA-114), epic [BA-111](https://halo-powered.atlassian.net/browse/BA-111)):
  - `docker-compose.yml` gains `phoenix` (`arizephoenix/phoenix:version-20.19.0`, port 6006) and `otel-lgtm` (`grafana/otel-lgtm:0.35.0`; Grafana on 3001, OTLP gRPC 4317, OTLP HTTP 4318), each behind `profiles: [observability]`. Host ports are overridable. A plain `docker compose up` and the E2E global setup still start only Postgres.
  - Verified against the real images: Phoenix UI 200, Grafana health ok, OTLP HTTP `/v1/traces` 200 on both. Phoenix accepts OTLP protobuf only (JSON gets 415), which 0.3.5 must account for.
  - Documented in [specs/system/delivery.md](specs/system/delivery.md) (section 6 and the isolation table in section 7) and in the CLAUDE.md *Worktree deploy convention*.
  - Evidence: [evidence/0.3.3/](evidence/0.3.3/).
- **Local development observability is planned** (roadmap 0.3.1, [BA-112](https://halo-powered.atlassian.net/browse/BA-112), epic [BA-111](https://halo-powered.atlassian.net/browse/BA-111)):
  - New Jira epic BA-111 with stories BA-112 to BA-118, mirrored as roadmap Milestone 0.3 (features 0.3.1–0.3.7).
  - **ADR-0006** in [specs/system/architecture.md](specs/system/architecture.md):
    - Arize Phoenix and Grafana `otel-lgtm` are used only when a Developer setting is on. It is off by default.
    - The setting is stored as a file under `APP_DATA_DIR`, so the entry points can read it before the app loads.
    - Exporters are added next to the DuckDB store, not instead of it.
    - Changes apply on restart.
  - The epic spec [specs/epics/BA-111/spec.md](specs/epics/BA-111/spec.md) is confirmed by the user and listed in [specs/README.md](specs/README.md).
  - No product code changed.
  - Evidence: [evidence/0.3.1/](evidence/0.3.1/).
- **PRs into `main` need an approving review; only the repo owner can merge without one** (roadmap 0.2.4, [BA-110](https://halo-powered.atlassian.net/browse/BA-110), epic [BA-89](https://halo-powered.atlassian.net/browse/BA-89)):
  - A second ruleset, "main: PR approval, admin may merge without", requires a PR with 1 approving review and dismisses stale approvals. The *Repository admin* role bypasses it in *pull requests only* mode, so the owner can merge without approval but can't push directly to `main`. The spec-check ruleset is unchanged and still applies to everyone.
  - [`version-on-merge.yml`](.github/workflows/version-on-merge.yml) now pushes its release commit and tag over SSH with a repo-scoped write deploy key (`RELEASE_DEPLOY_KEY` secret). Deploy keys are on the new ruleset's bypass list, because GitHub Actions can't be in a personal-account repo.
  - Documented under *Branch rulesets on `main`* and *Release push* in [specs/system/delivery.md](specs/system/delivery.md), in the BA-89 epic spec, and as a **Review** bullet in the CLAUDE.md *Branching convention*.
  - Evidence: [evidence/0.2.4/](evidence/0.2.4/).

### Fixed
- **LLM API key no longer lost or broken when the app secret changes** (roadmap 1.7.9, [BA-106](https://halo-powered.atlassian.net/browse/BA-106), epic [BA-11](https://halo-powered.atlassian.net/browse/BA-11)):
  - Found from a desktop diagnostics report: the first launch of a data dir after Electron started persisting `.app-secret` (commit `a3ef363`) could not read a key saved under the backend's fixed development secret. `GET /llm/settings` failed with `Unsupported state or unable to authenticate data` (a 500), and so did every agent turn.
  - [`crypto.service.ts`](backend/src/infrastructure/crypto/crypto.service.ts): a backend started without `APP_SECRET` now reads or creates `<APP_DATA_DIR>/.app-secret` (mode 0600), like Electron main and the CLI. The fixed development secret is never used to encrypt again. `decrypt` throws `UnreadableSecretError`, and `reencryptFormerSecret` re-encrypts a value only the former development secret opens.
  - [`llm.service.ts`](backend/src/modules/llm/llm.service.ts): at startup a key under the former development secret is re-encrypted with the current one (migration M11). A key no known secret opens is reported as `configured: false`, `keyUnreadable: true` with provider, model and base URL kept. Agent calls, and tests or saves without a typed key, fail with a "re-enter the key" message instead of the crypto error.
  - LLM Configuration screen: an amber notice asks for the key again and the other fields stay filled. It clears after a successful save.
  - `.app-secret` added to `.gitignore`, because a bare backend run now writes one into `backend/data/`.
  - Specs: R11 rewritten and R33–R35 plus two scenarios in [specs/capabilities/llm-settings/spec.md](specs/capabilities/llm-settings/spec.md) (its Feature now has an E2E file); api.md (`keyUnreadable`, no more 500), data-model.md (2.3, app-secret owner, M11), non-functional.md (N15, N16a; open question resolved), delivery.md and ui.md.
  - Tests: new `frontend/e2e/llm-settings.spec.ts` (4 scenarios against a local LenAI stub), `crypto.service.spec.ts`, and new cases in `llm.service.spec.ts`. The E2E fixture gained `launchElectronApp` / `readyWindow` so a spec can relaunch the app on the same data dir.
  - Evidence: [evidence/1.7.9/](evidence/1.7.9/).
- **Merging no longer starts an installer build** (roadmap 0.2.4, [BA-110](https://halo-powered.atlassian.net/browse/BA-110)). The first release after the rollout (v0.20.7) pushed its tag with the deploy key, and `build-desktop.yml` runs on any pushed `v*` tag, so an installer build started on its own. It was cancelled before publishing a release. [`version-on-merge.yml`](.github/workflows/version-on-merge.yml) now pushes the tag with `GITHUB_TOKEN`, whose pushes start no workflows. Only the branch pushes use the deploy key. The *Chaining* row in [specs/system/delivery.md](specs/system/delivery.md) is corrected. Evidence: [evidence/0.2.4/release-run.txt](evidence/0.2.4/release-run.txt).

## 2026-10-04

### Changed
- Roadmap 0.1.1 (the renderer ignoring a non-default `BACKEND_PORT`) is now **1.7.20** under Bug Fixes. It is tracked as Jira bug [BA-109](https://halo-powered.atlassian.net/browse/BA-109) under epic BA-11, because Milestone 0.1 has no epic and the Epic gate would block it. 0.1.1 is marked `🚫 Cut` with a pointer to the new entry. References in CLAUDE.md, the BA-11 epic spec and the specs (`non-functional.md`, `delivery.md`, `api.md`) are updated. Evidence: docs only; `python3 scripts/check-specs.py` passes and the spec check is green on the PR.

### Added
- **The spec check is now required on `main`** (roadmap 0.2.3, [BA-108](https://halo-powered.atlassian.net/browse/BA-108)):
  - A repository ruleset requires "Specs match the code" before a PR can merge. Direct pushes without that status are rejected.
  - [`version-on-merge.yml`](.github/workflows/version-on-merge.yml) still pushes its release commit straight to `main`. Before pushing, it runs `scripts/check-specs.py` on the bump commit, stages the commit on `release-staging/<sha>` and reports the status itself.
  - Documented under *Branch ruleset on `main`* in [specs/system/delivery.md](specs/system/delivery.md).
  - Evidence: [evidence/0.2.3/](evidence/0.2.3/).
- **Rebuildable system specs** (roadmap 0.2.2, [BA-90](https://halo-powered.atlassian.net/browse/BA-90), epic [BA-89](https://halo-powered.atlassian.net/browse/BA-89)). New [specs/](specs/README.md) tree, written so an LLM given only that folder can rebuild the app:
  - product specs: vision, glossary, non-functional requirements;
  - system specs: architecture, tech stack, data model, API (all 52 routes, the chat stream, IPC, CLI), agents (every prompt, tool and model rule), UI and delivery;
  - 13 capability specs, each with rules, edge cases, contracts and Gherkin;
  - epic specs for all BA epics. The existing ones are `Status: Draft` until their owners confirm them.

  [specs/README.md](specs/README.md) defines the formats, the stack-neutrality rule, the lifecycle, the files a rebuild copies verbatim, and the rebuild prompt. Evidence: [evidence/0.2.2/](evidence/0.2.2/).
- CLAUDE.md **Epic gate**: no code change without a Jira epic. Every epic gets a spec at `specs/epics/<EPIC-ID>/spec.md`, confirmed before its stories start.
- CLAUDE.md **Spec convention**: specs change on the same branch as the code, so `main` always describes the shipped app.
- **Spec checks in CI:** [`.github/workflows/spec-checks.yml`](.github/workflows/spec-checks.yml) runs [`scripts/check-specs.py`](scripts/check-specs.py) on every PR and every push to `main`. It fails when a backend route, collection, agent, Playwright spec, capability or roadmap epic has no spec, or a link breaks. It is the repo's first pull-request check. A drift test with 7 faults injected failed all 7 matching checks: [evidence/0.2.2/check-specs-negative-test.txt](evidence/0.2.2/check-specs-negative-test.txt).
- Roadmap Milestone 0.2 now mirrors the new Jira epic BA-89 (Delivery Process). BA-84 is linked to it in Jira.
- The user waived confirmation, as a one-time exception, for the eight draft epic specs (BA-2, BA-4, BA-5, BA-9, BA-10, BA-11, BA-12, BA-82). Their stories, including the new bugs, can start. The exception is recorded under *Epic gate* in [CLAUDE.md](CLAUDE.md) and in each spec's status line.
- Filed the backfill's 10 likely bugs and 7 security gaps as Jira bugs BA-91 to BA-107 under BA-11. They are mirrored in roadmap Milestone 1.7 as features 1.7.3 to 1.7.19, security first. Details: [evidence/0.2.2/findings.md](evidence/0.2.2/findings.md).

### Changed
- `architecture.md` moved to [specs/system/architecture.md](specs/system/architecture.md).
- The five Gherkin Features moved verbatim from `gherkin.md` into their capability specs. The *Gherkin convention* became part of the *Spec convention*, and the E2E convention now mirrors the capability specs.
- CLAUDE.md went from 329 to about 170 lines. Its how-it-works sections (Electron delivery, versioning, npm package, folder layout, datastore, Mastra, visuals) moved into `specs/system/` and were checked against the code. A short *Code rules* list replaces them. Workflow steps 3, 4, 5, 9 and 10 and the worktree deploy convention were updated. Drift fixed:
  - Docker is started by the E2E global setup.
  - Only the Electron main process reads `BACKEND_PORT`.
  - Desktop isolation uses `QUESTIONS_TO_INSIGHTS_USER_DATA_DIR`.
- README.md now links to `specs/` instead of CLAUDE.md for packaging and architecture details.
- Roadmap 0.2.1 (BA-84) marked `✅ Done`; it merged in PR #43.

### Removed
- `gherkin.md`. Every scenario now lives in exactly one capability spec.

## 2026-10-01

### Added
- Adopted the eleven-step delivery workflow in [CLAUDE.md](CLAUDE.md) (retrospective-first, roadmap → ADR → Gherkin → E2E impact analysis → tests-first → implement → green → changelog + evidence → retrospective) and seeded [roadmap.md](roadmap.md), [architecture.md](architecture.md), [gherkin.md](gherkin.md), [retrospective.md](retrospective.md), [evidence/](evidence/).
- Filled in the harness resources that were still missing: C4 Mermaid diagrams for all four levels in [architecture.md](architecture.md) (system context, containers, backend + frontend components, visual tailoring loop); Given/When/Then steps for all 20 scenarios in [gherkin.md](gherkin.md).
- Corrected [CLAUDE.md](CLAUDE.md) where it had drifted from the code:
  - The frontend is not routed yet. Features have no `pages/`, routes or store, and some `core/` folders are empty placeholders.
  - Lists every registered Mastra agent, plus the DuckDB observability store and the `infrastructure/crypto` key encryption.
  - Visuals: spec-first designer with a freeform fallback, the full version-folder file list inside the session workspace, and the tailor/refresh/repair endpoints.
  - The chat stream is `POST …/messages/stream` read with `fetch`.
  - Flags the hardcoded renderer port as a known gap.
- Added the **Branching convention** to [CLAUDE.md](CLAUDE.md): every PR is built in its own `<type>/<US-ID>-<short-description>` feature branch and git worktree, tied to an existing Jira user story.
- Roadmap: imported the **1.0 Beta** plan from Jira BA (target 2026-10-31) as Release 1. There are 7 milestones (one per epic: Evals, Data Model DSL, Knowledge Store, Reliability Signals, Data Connectors, User Testing, Bug Fixes) and 13 features, linked to the BA issues. Agent Routines (BA-82) is in the Backlog.
- Roadmap: added Release 0 / Milestone 0.1 with 0.1.1, the renderer ignoring `BACKEND_PORT` (`📋 Planned`).
- Evidence: process/docs-only change, no code or UI change. Diagrams rendered cleanly with `@mermaid-js/mermaid-cli` v12.
