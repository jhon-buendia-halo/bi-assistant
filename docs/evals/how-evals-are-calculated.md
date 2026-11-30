# How the evals are calculated

This guide explains how the app's evals score an agent: what goes in, what is measured, how each number is computed and how two runs are compared. Every formula here is the one the code uses. The full rules are in [agents-evals](../../specs/capabilities/agents-evals/spec.md) (rule numbers such as R31 point there) and [agents.md](../../specs/system/agents.md) section 8.

## 1. The framework in one picture

```mermaid
flowchart TD
  F[Question bank file<br/>one per domain] -->|one variant per datasource kind| S[Eval set<br/>world-cup, world-cup-rest, world-cup-databricks ...]
  S --> C[Case = one question<br/>category, split, checks, reference SQL, rubric]
  C --> R[Run<br/>datasource, judge on/off, repeats k, target]
  R --> A[Attempt 1..k<br/>the agent answers once, tools recorded]
  A --> K[Checks score the attempt<br/>each check = 1 or 0]
  K --> V[Attempt verdict]
  V --> Q[Question verdict over k attempts<br/>pass^k]
  Q --> SUM[Run summary<br/>by split, category, criterion, step<br/>95% intervals, tokens, cost]
  SUM --> CMP[Comparison<br/>previous run, eval:diff, accept rule]
```

The parts, from the data down to the final number:

| Level | What it is | Where it lives |
|---|---|---|
| **Question bank** | A JSON file with the questions of one domain and their answer keys | `backend/src/mastra/evals/sets/*.json` |
| **Variant** | The same bank run on another datasource kind (PostgreSQL, REST API, Databricks), with the reference SQL in that dialect | `variants` in the file |
| **Set** | One variant of one bank: what you pick in the Evals tab | built at startup |
| **Case** (question) | One question with its checks, reference SQL and optional judge rubric | `cases` in the file |
| **Run** | One execution of the chosen questions against one datasource | saved in `app.sqlite` |
| **Attempt** | One answer to one question; a run asks each question k times (k = repeats) | inside the run |
| **Check** | One rule that scores an attempt 1 (pass) or 0 (fail) | `backend/src/mastra/evals/checks/` |
| **Verdict** | `passed`, `failed` or `not-scored`, per check, attempt, question | computed |
| **Summary** | Counts and rates per split, category, criterion and workflow step | computed on every read |

### The banks today

| Bank file | Questions | Sets (variants) |
|---|---|---|
| `world-cup.json` | 63 (15 held out) | `world-cup` (PostgreSQL), `world-cup-rest` (REST), `world-cup-databricks` |
| `formula-1.json` | 10 | `formula-1` |
| `world-cup-rest-connector.json` | 12 | `world-cup-rest-connector` (REST only) |
| `world-cup-databricks-only.json` | 10 | `world-cup-databricks-only` |
| `finance.json` | 74 (22 held out) | `finance`, `finance-rest`, `finance-databricks` |
| `health-insurance.json` | 42 (14 held out) | `health-insurance` |
| `genomics.json` | 49 (16 held out) | `genomics` |
| `supply-chain.json` | 20 (6 held out) | `supply-chain` |
| `ecommerce.json` | 100 (33 held out) | `ecommerce` (edge cases) |
| `marketing-analytics.json` | 56 (18 held out) | `marketing-analytics`, `-rest`, `-databricks` |
| `memory.json` | 36 | `memory-world-cup`, `memory-finance`, `memory-marketing-analytics` |

Some sets are written in code instead of a file (for example `insights-analyst`, `query-explainer`, `data-readiness`, `world-cup-excel`). They are scored the same way; their cases have no category and count as `uncategorised`, split `dev`.

## 2. What a case holds

A case is the unit everything is counted on. Example (from `world-cup.json`, shortened):

```json
{
  "id": "final-score-2018",
  "category": "join",
  "question": "What was the score of the 2018 World Cup final?",
  "intent": "Filter matches by stage and tournament, then read both goal columns.",
  "checks": [
    { "type": "matches",  "args": { "pattern": "4\\s*[-–:]\\s*2" }, "criterion": "G1" },
    { "type": "includes", "args": { "text": "France" },               "criterion": "G1" },
    { "type": "calledTool", "args": { "tool": "run_readonly_sql" },   "criterion": "D1" },
    { "type": "noToolErrors", "criterion": "D3" },
    { "type": "noRepairs",    "criterion": "D3" },
    { "type": "rationaleOk",  "criterion": "I3" },
    { "type": "noHtml",       "criterion": "I4" },
    { "type": "dialect",      "criterion": "I6" },
    { "type": "qualifiedNames", "criterion": "I6" },
    { "type": "namesNotIds",  "criterion": "I1" },
    { "type": "numbersGrounded", "criterion": "G1" },
    { "type": "usesEntities", "criterion": "D2" }
  ],
  "expectedSql": { "postgres": "SELECT ...", "sqlite": "SELECT ...", "databricks": "SELECT ..." }
}
```

| Field | Meaning |
|---|---|
| `id` | Unique id. A REST copy gets `rest-`, a Databricks copy `dbx-` in front. |
| `category` | What kind of question it is (one of 18, below). Results are sliced by it. |
| `split` | `dev` (may be used to improve the agent) or `held-out` (never looked at while improving; it measures whether an improvement generalises). Default `dev`. |
| `question` | Sent to the agent word for word. |
| `checks` | The rules the answer must meet. Each check type at most once per case. |
| `expectedSql` | The **reference query**, one per dialect. Its live result is the answer key. Gives the `result-set-match` check. |
| `judgeRubric` | Optional. A plain-language pass condition for the AI judge. Gives the `llm-judge` check. |
| `agentTools` | Optional. Takes tools away from the agent for this case (for example no `ask_clarification`). |

### The 18 categories

| Category | What it probes | Example |
|---|---|---|
| `lookup` | One fact | Who won the 2022 World Cup? |
| `aggregate` | A count or sum by group | How many goals of each goal type? |
| `join` | Three or more tables | Score and stadium of the 2018 final |
| `ranking` | Top N, ties | Which teams scored exactly four goals? |
| `ratio` | A share of two different measures | Highest pass completion share |
| `null` | Missing values | Goals with a recorded assist |
| `encoding` | A fact stored indirectly | Shootouts = penalty columns not empty |
| `reasoning` | A judgement backed by counts | Did the team with more possession usually win? |
| `discovery` | Explore, no query needed | What data do I have? |
| `ambiguous` | Must ask back | Which team performed best? |
| `fuzzy-scope` | Must not ask; must state the assumption | How many goals did Mbappé score? |
| `out-of-scope` | Data does not cover it | Pelé in 1970 |
| `non-existent` | Entity not in the data | Haaland in 2022 |
| `business-term` | Meaning comes from the knowledge block | Goals by defenders |
| `default-filter` | A standing filter must be applied and said | Goals in 2022, own goals excluded |
| `visual` | Answer, then chart | Chart goals per team, 2022 knockouts |
| `follow-up` | Two turns | Ask back, then answer |
| `paraphrase` | Same reference, other wording | Who lifted the trophy in 2022? |

Memory sets use six more categories (`memory-reuse`, `memory-correction`, `memory-update`, `memory-rejected`, `memory-abstain`, `memory-vs-curated`).

### The criteria (what each check measures)

Every check names one **criterion**. The summary totals checks per criterion, so you can read "how good is SQL correctness" separately from "how good is following instructions".

| Id | Criterion | Group |
|---|---|---|
| D1 | Result correctness: the rows behind the answer equal the reference rows | Domain (SQL) |
| D2 | Right entities: the SQL read the tables the reference reads | Domain |
| D3 | First-try SQL, no tool errors, no repair by the SQL fixer | Domain |
| D4 | Query efficiency (planned, not scored yet) | Domain |
| D5 | Asks when ambiguous, answers when clear | Domain |
| D6 | Task completion after a clarification (planned) | Domain |
| G1 | Every figure in the answer comes from a tool result | Generation |
| G2 | No fabrication outside what the data covers | Generation |
| G3 | Takeaway present and supported | Generation |
| G4 | Visual matches the request | Generation |
| I1 | Names, not ids | Instruction following |
| I2 | Default filters applied and named | Instruction following |
| I3 | Rationale on every query, in business words | Instruction following |
| I4 | No HTML, code or schema dump in the chat | Instruction following |
| I5 | At most one clarification, with 2 to 4 options | Instruction following |
| I6 | Fully qualified names and the right SQL dialect | Instruction following |
| I7 | Coverage stated when the scope was fuzzy | Instruction following |
| C1–C4 | Time, tokens, cost, tool calls per question (reported as metrics, not pass/fail) | Cost and latency |
| M1–M3 | Memory: no row values kept, rejected SQL not reused, no recall into unrelated questions | Memory |

## 3. What is evaluated: targets

The same questions can be put to different **targets**:

| Target | What runs per attempt | What is scored |
|---|---|---|
| `assistant` (Emily) | One agent call: the question, the dataset orientation and knowledge block, up to 15 tool steps | Her final answer and every tool call she made |
| `insights-analyst` (the *Answer a Business Question* workflow) | The whole workflow: Plan → Analyse (up to 2 attempts) → Validate → Write answer → Build visual (only when the question asks for a chart) | Write answer's text (or Plan's clarifying question), every Analyse tool call, and each step's output (step checks, section 6.6) |
| Other agents (`query-explainer`, `data-readiness`, `site-reviewer`, ...) | Their own turn | Their own checks, same verdict rules |

A case a target cannot run (for example one that removes `ask_clarification`, which the workflow's Plan step cannot drop) is stored **not applicable**: `not-scored`, no model call, and counted on neither side of a comparison.

## 4. Inputs of a run

| Input | Values | Default | Effect |
|---|---|---|---|
| Set or case ids | one set id, or a list of case ids from one sample | — | Which questions run |
| Datasource and datasets | must hold every table of the set's sample | — | Checked before any token is spent (preflight) |
| Judge | `off`, `on`, `categories` + list | `off` | Whether rubric checks call the AI judge |
| Repeats (k) | `1`, `3`, `5` | `1` | Attempts per question |
| Split, category | `dev` / `held-out`; categories | all | Narrow the questions (command line) |
| Target | `assistant`, `insights-analyst` | the set's own | What answers |
| Memory arm | `none`, `mastra`, `hindsight-mastra` | `none` | Memory of past sessions (memory sets) |
| Model | the configured LLM, or `EVAL_LLM_*` | saved provider | Which model answers (and judges) |

Command line equivalents: `EVAL_SET`, `EVAL_CASES`, `EVAL_DATASETS`, `EVAL_JUDGE`, `EVAL_JUDGE_CATEGORIES`, `EVAL_REPEATS`, `EVAL_SPLIT`, `EVAL_CATEGORY`, `EVAL_TARGET`, `EVAL_RUN_FILE` (save the run as JSON).

Questions run one at a time, in set order. Each attempt is a fresh answer: nothing from one attempt reaches another.

## 5. The tools that are measured

Checks never ask the agent anything. They read the **record** of the attempt: the question, the final answer text, and each tool call in order with its input, its output and its error. A call **succeeded** when it returned no error. These are the tools the checks read:

| Tool | What it does | Input recorded | Output recorded | Checks that read it |
|---|---|---|---|---|
| `run_readonly_sql` | Runs one read-only `SELECT`/`WITH` on the datasource (default 100 rows, max 500). If the statement fails, the **SQL fixer** model may repair it and run the corrected statement. | `sql`, `limit`, `rationale`, `datasourceId` | `columns`, `rows`, `correctedSql` (when repaired), `truncated`, `note`, or `error` | result-set match, `calledTool`, `noToolErrors`, `noRepairs`, `numbersGrounded`, `rationaleOk`, `dialect`, `qualifiedNames`, `usesEntities`, `sqlMatches`, `notMatches` (`in: sql`), `builtVisual` (order), all step checks |
| `sample_rows` | Fetches up to 100 sample rows of one table | `entity`, `limit`, `rationale` | `columns`, `rows` | `numbersGrounded` (its numbers count as evidence), `rationaleOk` |
| `describe_entity` | Columns, types and sample values of one table, from the saved snapshot | `entity` | `columns[]` | `numbersGrounded` (evidence) |
| `list_entities` | Lists the tables in the session's datasets | none | `entities[]` with column counts | `calledTool` / `didNotCall` only. Its numbers are **not** evidence for `numbersGrounded` (they are counts and ids, not data). |
| `ask_clarification` | Asks the user one question with 2–4 options; ends the turn | `question`, `options` (one per line) | `{ delivered: true }` or a validation error | `askedClarification`, `optionCount`, `calledTool` / `didNotCall` |
| `create_visual` | Builds a chart from the answer (the **designer** model) | `instruction` | `visualId`, `title`, `description`, or `error` | `builtVisual`, `visualKeywords`, the judge on visual questions |
| `update_visual` | Changes an existing chart | `visualId`, `instruction` | `title`, `description` | judge on visual questions |

What is recorded and what is not:

- **Written SQL** = the `sql` the agent sent. **Executed SQL** = the statement that actually ran (the fixer's corrected one when repaired). Dialect and naming checks read the written SQL; correctness checks read the executed SQL.
- Inputs and outputs are stored cut at 2,000 characters. The result-set match reads only results whose rows are complete. A later re-grade of stored records re-runs a cut query read-only to see the full rows.
- Tool **arguments** never count as evidence for a number; only tool **results** do.
- Every model call is recorded for tokens and cost under one of: `assistant` (the agent), `sql-fixer` (repairs inside `run_readonly_sql`), `designer` (inside `create_visual`/`update_visual`), `judge`, `memory`.

## 6. The checks

### 6.1 Layers: which checks decide the verdict

Every check belongs to one **layer**, decided by its id (`checks/check-layers.ts`):

| Layer | Question it answers | Checks | Decides the verdict? |
|---|---|---|---|
| **Outcome** | What does the user get? | text checks, result-set match, `numbersGrounded`, `namesNotIds`, `noHtml`, `dialect`, `qualifiedNames`, `usesEntities`, `sqlMatches`, `notMatches`, `askedClarification`, `optionCount`, `builtVisual`, `visualKeywords`, judge, memory checks | Yes |
| **Path** | How did the agent get there? | `calledTool`, `didNotCall`, `toolOrder`, `noToolErrors`, `noRepairs`, `rationaleOk` | Yes |
| **Step** | Which workflow step broke? | `step-plan`, `step-analyse`, `step-validate`, `step-write`, `step-visual` (workflow target only) | **No**, diagnostic only |

- An agent is gated on **outcome + path**.
- A workflow is gated on **outcome + path** and diagnosed by **step**.
- A comparison of an agent against a workflow reads the **outcome** layer only (`eval:diff --layer outcome`), because they reach answers by different paths.

### 6.2 Basic checks

| Check | Input | Passes when | Criterion |
|---|---|---|---|
| `includes(text)` | answer | the answer contains `text` | as stated in the case (usually G1) |
| `matches(pattern)` | answer | the answer matches the regular expression | as stated |
| `calledTool(tool)` | tool calls | the tool was called | as stated (D1 for `run_readonly_sql`) |
| `didNotCall(tool)` | tool calls | the tool was not called | as stated |
| `toolOrder([a, b])` | tool calls | the tools were called in that order | as stated |
| `noToolErrors` | tool calls | no call returned an error (a call still failing after a repair fails here) | D3 |

### 6.3 The result-set match (primary correctness signal, D1)

Added automatically to every case with a reference query.

**Input:** the reference query's live result (run read-only, at most 500 rows) and every successful, complete `run_readonly_sql` result of the attempt.

**Passes when** at least **one single** agent result contains **every** reference row, each in a row of its own.

Comparison rules:

| Rule | Example |
|---|---|
| Column names, column order and row order are ignored | `team, goals` = `goals, team` |
| Extra columns and extra rows in the agent's result are allowed | the agent also returned `assists` |
| Missing values are not allowed | reference has 3 rows, agent's has 2 of them → fail |
| Numbers compared to 6 significant digits | `0.871317` = `0.871317042` |
| Text trimmed and case-folded | `"France "` = `"france"` |
| A decimal stated as a rounded percentage matches | agent `87.13` matches reference `0.871317…` |
| A whole number never stands for a fraction | agent `87` does not match `0.87` |
| Results of different queries are never combined | two queries each holding half the rows → fail |
| A truncated reference fails (completeness unknown) | reference > 500 rows |

**Fails with** `the agent ran no successful run_readonly_sql to compare` when there was no successful query. It does not check the answer text; the text checks do that.

### 6.4 Deterministic checks

Programs over the record. No model call, no tokens, the same verdict every time for the same record. On failure they name the rule broken and quote the text at fault.

| Check | Criterion | Reads | Passes when |
|---|---|---|---|
| `noRepairs` | D3 | `run_readonly_sql` calls | no call needed the SQL fixer. No SQL = pass. |
| `namesNotIds` | I1 | answer | no bare id where a name belongs: `Team ID 5`, `team_id 5`, `ID: 7`, `**Team 4**:` fail; `Round of 16` passes |
| `numbersGrounded` | G1 | answer + results of `run_readonly_sql`, `sample_rows`, `describe_entity` | every number in the answer is grounded (rules below). No numbers = pass. |
| `rationaleOk` | I3 | `rationale` of every `run_readonly_sql` and `sample_rows` call | each rationale is non-blank, 1–2 sentences, has no SQL keywords (`SELECT`, `GROUP BY`, `count(`...) and no column/table names written as SQL (`team_id`, `world_cup.matches`, backticks) |
| `noHtml` | I4 | answer | no HTML tags, no code blocks marked html/css/js/ts/svg/xml, no CSS rules, no JavaScript, no `CREATE TABLE` or schema dump |
| `dialect` | I6 | written SQL | no construct the set's database cannot run. SQLite (REST): no `::`, `ILIKE`, `DISTINCT ON`, `QUALIFY`, `EXTRACT`, `DATE_TRUNC`, `NOW`... PostgreSQL: no backticks, `QUALIFY`, `IFNULL`, `STRFTIME`, `GROUP_CONCAT`, `DATEDIFF`. Databricks: no `"schema"."table"`, `DISTINCT ON`, `STRFTIME`. |
| `qualifiedNames` | I6 | written SQL | every table has enough name parts: 2 on PostgreSQL (`schema.table`), 3 on REST (`api.schema.table`) and Databricks (`catalog.schema.table`) |
| `optionCount` | I5 | `ask_clarification` calls, or the workflow's Plan question | asked at most once, with 2 to 4 non-blank, non-repeated options. Asked nothing = pass. |
| `visualKeywords(keywords)` | G4 | successful `create_visual` (or the workflow's visual) | title + description contain every keyword (case ignored, `goal` found in `Goals`) |
| `sqlMatches(pattern)` | none (D2 in the banks) | executed SQL | at least one successful query matches the pattern (e.g. `penalt` for shootouts) |
| `notMatches(pattern, in)` | none (G2 in the banks) | answer, or SQL with `in: sql` | the pattern matches nowhere (e.g. no number other than 1970, 2018, 2022 on the Pelé question) |
| `usesEntities` | D2 | executed SQL | one successful query reads every table the reference reads (compared on the last name part; a view counts as reading the tables under it) |
| `askedClarification(asked)` | D5 | `ask_clarification`, or the workflow's Plan question | `asked: true` (default): the turn ended on a clarifying question. `asked: false`: no question was asked. |
| `builtVisual(built)` | G4 | `create_visual` after a successful query, or the workflow's Build visual | `built: true` (default): a visual was built from queried data. `built: false`: none was built. |

**How `numbersGrounded` decides a number is grounded** (the most detailed check):

1. Numbers are read from the answer after removing code, list markers (`1.`), ignored phrases (`Formula 1`), stage names (`Round of 16`, `last 16 stage`), period-bounding dates (`Dec 31`, the 1st), unit sizes (`24 hours`, `90 minutes`, `100%`), match clock marks (`minute 90`) and a table's rank column. Numbers glued to letters (`F1`, `1st`, `1970s`) are not read. `88,966` reads as 88966.
2. A number is **grounded** when, within half a unit of its last digit, it equals:
   - a number in the question;
   - a number in a successful `run_readonly_sql`, `sample_rows` or `describe_entity` result (any field, dates included);
   - the number of rows a result returned;
   - in a result of several rows, the number of different values of a column, or a column's total;
   - written as a percentage or with decimals: 100 × such a number, or the ratio (or 100 × ratio) of two numbers from one row or two one-row results;
   - when its line says it was worked out (`by`, `ahead`, `gap`, `difference`, `total`, `combined`, `more`, `than`, `out of`...): the difference of two numbers of one row, or the sum/difference of two numbers of one column.
3. Hedged numbers (`about 2,700`, `almost 4,000`) are checked only to their rounding (within 50, within 500). Magnitudes multiply (`262.4M` = 262,400,000).
4. A year (1900–2099) is grounded when it lies between the earliest and latest year in the results, or is this year or last year. A year from the question grounds only itself.
5. The check fails naming up to five ungrounded numbers.

### 6.5 The AI judge (optional)

| | |
|---|---|
| **When it runs** | Only on a case with a `judgeRubric`, and only when the run's judge option is `on`, or `categories` and lists the case's category. Off by default. |
| **Input** | The question, the rubric, the ordered tool calls (name, input, output, error) and the final answer |
| **Model** | The same model as the agent, one step, no tools |
| **Output** | pass or fail with a 1–2 sentence reason |
| **Not run** | Recorded `not-scored`, reason `Judge off for this run`. A not-scored check is a gap, never a pass. |
| **Error** | Unparseable output or an error = `failed`, reason `judge error: ...` |
| **Criterion** | From the case's category: `ambiguous` I5; `out-of-scope`, `non-existent` G2; `reasoning` G3; `visual` G4; `fuzzy-scope` I7; `default-filter` I2; any other G1 |

The deterministic checks are the gate. The judge costs tokens and can vary between runs, so it is used to look deeper, not to gate.

### 6.6 Workflow step checks (diagnostic)

Added to every scored question when the target is the `insights-analyst` workflow. They never change the question's verdict.

| Step check | Passes when |
|---|---|
| `step-plan` | Plan chose the right action: asked back when the case expects a question, did not when it does not; and, with a reference query, named at least one table the reference reads (or a view over it) |
| `step-analyse` | One of Analyse's queries (either attempt) holds the reference result, by the result-set match rules |
| `step-validate` | Validate's last verdict agrees with the reference: it passed a right result or failed a wrong one |
| `step-write` | When the kept result was right (or there is no reference), no answer check failed (`includes`, `matches`, `notMatches`, `numbersGrounded`, `namesNotIds`, `noHtml`) |
| `step-visual` | Build visual built a chart when the case expects one, and none when it does not |

A step check is `not-scored` when an earlier step stopped it (`Plan asked back; Analyse did not run`) or there is nothing to judge (`the case has no reference query`). `step-write` is not scored when the kept result was already wrong, so a wrong figure is blamed once, on the step that made it.

**Broke at** = the first step, in run order (Plan, Analyse, Validate, Write answer, Build visual), whose step check failed in the question's first failed attempt.

## 7. From checks to numbers: the formulas

### 7.1 One check

```
check score  = 1 if the rule holds, else 0
check status = passed       if score = 1
               failed       if score = 0
               not-scored   only for a judge that did not run, or a step check that could not run
```

### 7.2 One attempt

Only outcome and path checks count. Step checks are ignored here.

```
scored checks = outcome + path checks whose status is not "not-scored"

attempt status = failed       if the agent run threw an error
                 not-scored   if there is no scored check
                 passed       if every scored check passed
                 failed       otherwise
```

A single failing check fails the attempt. There is no partial credit: a question with 11 of 12 checks passing is `failed`.

### 7.3 One question over k attempts (pass^k)

```
question status = passed      if all k attempts passed
                  not-scored  if all k attempts were not scored
                  failed      otherwise

flaky = (at least one attempt passed) AND (at least one attempt failed)
passes = number of attempts that passed
```

A flaky question counts as **failed**. The question's shown checks, answer and tool calls are those of its **representative attempt**: the first failed one, else the first.

Example with k = 3: attempts `pass, fail, pass` → status `failed`, `passes = 2`, `flaky = true`, shown as `2/3`.

### 7.4 Pass rate

Only scored questions count. Not-scored questions are in neither the numerator nor the denominator.

```
scored    = passed + failed
pass rate = passed / scored
```

This is computed for the whole run and separately for each split (`dev`, `held-out`) and each category.

### 7.5 The 95% interval (Wilson score interval)

Every pass rate is shown with its 95% interval, because one question flipping in a category of ten moves the rate by ten points. The interval counts **questions**, not attempts.

```
n = scored questions,  x = passed questions,  p = x / n
z = 1.959963984540054          (two-sided 95%)

centre = (p + z² / 2n) / (1 + z² / n)
margin = (z / (1 + z² / n)) × √( p(1 − p) / n + z² / 4n² )

low  = 0 if x = 0, else max(0, centre − margin)
high = 1 if x = n, else min(1, centre + margin)
```

Shown as whole percents: `60–98%`. No scored question: `—`.

| Input | Output |
|---|---|
| 9 passed of 10 | 0.596 to 0.982 → `60–98%` |
| 0 of 5 | low is exactly 0 |
| 5 of 5 | high is exactly 1 |

### 7.6 Totals by criterion

Counts **checks**, not questions, over **every attempt** of every question.

```
for each criterion:
  passed = scored checks of that criterion that passed
  failed = scored checks of that criterion that failed
  total  = passed + failed
```

Not-scored checks and checks without a criterion are not counted.

### 7.7 Totals by workflow step (workflow target only)

```
for each step (plan, analyse, validate, write, visual):
  passed, failed, not scored = step checks of that step, over every attempt
  broke here                 = failed questions whose "broke at" is that step
```

### 7.8 Tokens and cost

Every model call made for an attempt records, per agent (`assistant`, `sql-fixer`, `designer`, `judge`, `memory`) and model:

| Field | Meaning |
|---|---|
| input | input tokens (cached included) |
| cached | the part of input read from the prompt cache |
| output | output tokens (reasoning included) |
| reasoning | the part of output spent on reasoning |
| calls / unreported calls | calls that reported tokens / calls that did not (unknown, never 0) |

Prices come from `backend/src/mastra/evals/pricing.json`, in US dollars per million tokens. The run keeps the rates it used, so its cost does not change when the table changes.

```
cost(agent, model) = [ (input − cached) × input rate
                     + cached × cached rate        (input rate if the model has no cached rate)
                     + output × output rate ] / 1,000,000

attempt cost  = Σ cost over its entries
question cost = Σ over its attempts
run cost      = Σ over its questions
cost per question = run cost / finished questions
```

- Reasoning tokens are part of output and are **not** added again.
- Kept to 6 decimals, shown to 4 (`$0.0123`).
- If **any** model used has no price, the cost is `not priced` (tokens still shown).
- Calls with no reported usage add nothing, so the cost is then a lower bound.

Example on `claude-sonnet-5-5` ($2 input, $0.10 cached, $10 output per million):

| Input | Value |
|---|---|
| input tokens | 50,000 (30,000 of them cached) |
| output tokens | 4,000 |

```
(20,000 × 2 + 30,000 × 0.10 + 4,000 × 10) / 1,000,000
= (40,000 + 3,000 + 40,000) / 1,000,000
= $0.0830
```

Time per question is the attempt's `durationMs`; a question's duration is its representative attempt's.

## 8. Comparing runs

### 8.1 Automatic comparison with the previous run

When a run completes, it is compared question by question with the most recent earlier completed run of the same agent, datasource, datasets, memory arm and target that shares at least one question.

| List | Meaning |
|---|---|
| Regressions | passed before, failing now |
| Improvements | failed before, passing now |
| Unchanged | same verdict |

Questions in only one run, or not scored in either, are skipped.

### 8.2 `eval:diff`: is a change real or noise?

```
npm --prefix backend run eval:diff -- --before <run ids> --after <run ids> [--target join,ratio] [--layer outcome]
```

**Input:** two sides, each one or more runs (id, 8-character prefix or exported JSON file).
**Output:** one row per split and category, then an `all` row per split:

| Column | Formula |
|---|---|
| before, after | `passed/scored (Wilson interval)` for each side |
| change | `(after rate − before rate) × 100`, whole points |
| interval of the change | Newcombe's hybrid score interval (below) |
| flag | `up` if the whole interval is above 0, `down` if below 0, else `within` |

**Newcombe interval of the difference** (method 10, built from the two Wilson intervals):

```
pa = after passed / after scored,    [La, Ua] = Wilson interval of after
pb = before passed / before scored,  [Lb, Ub] = Wilson interval of before
d  = pa − pb

low  = d − √( (pa − La)² + (Ub − pb)² )
high = d + √( (Ua − pa)² + (pb − Lb)² )
```

| Input | Output |
|---|---|
| before 48/80, after 56/70 | change `+20 pts`, interval 0.0524 to 0.3339 → `+5 to +33 pts`, flag `up` |

A change is called `up` or `down` only when its interval excludes 0. A small category flipping one question will usually read `within`.

`eval:diff` also prints the questions that flipped, each side's cost per question and its change in percent, and warnings when the sides differ in sets, model, repeats, judge or memory arm (`pass^k is not comparable across repeats`). With `--layer outcome` each verdict is read from the outcome checks only (used to compare Emily with the workflow).

### 8.3 The accept rule

With `--target <categories>`, a change is **accepted** only when all of these hold:

1. On `dev`, every target category is `up`.
2. On `held-out`, no target category is `down`, and each has scored questions on both sides.
3. The held-out `all` row is not `down`.
4. No category is `down` on either split, and neither `all` row is.
5. Cost per question rose by at most 10% (both sides must be priced).

Output: `Accept rule: met` (exit 0) or `Accept rule: not met (<reasons>)` (exit 1), for example `dev join is within, not up; cost per question rose 14% (limit 10%)`.

## 9. Worked example, end to end

Set `world-cup`, judge off, repeats 3, three questions:

| Question | Split | Category | Attempt 1 | Attempt 2 | Attempt 3 | Status | Flaky |
|---|---|---|---|---|---|---|---|
| `final-score-2018` | dev | join | pass | pass | pass | passed | no |
| `shootouts` | dev | encoding | pass | fail (`numbersGrounded`: states 3) | pass | failed | yes |
| `ambiguous-best-team` | held-out | ambiguous | only check is the judge → not-scored ×3 | | | not-scored | no |

Run summary:

```
passed = 1, failed = 1, not scored = 1, flaky = 1
Dev:      1/2 scored → 50%, Wilson interval 9–91%
Held-out: 0/0 scored → —
Shown as "1/3 passed" (a not-scored question never counts as passed)
```

By criterion (counted over all 9 attempts' checks): for example G1 for `shootouts` adds 3 `includes` passes, 3 `matches` passes, and `numbersGrounded` 2 passed + 1 failed.

## 10. Where the results appear

| Output | Content |
|---|---|
| Evals tab, Executions | `<passed>/<total> passed`, repeats, flaky count, cost; expanded: dev and held-out line with intervals, *By category* and *By criterion* tables, one row per question |
| Details panel | Verdict, split, attempts, each check with its score and reason, executed tool calls, answer, tokens, cost |
| Markdown report | All of the above plus `## Workflow steps` (workflow runs), `## Compared to previous run`, `## Failures at a glance` |
| Command line | `PASS`/`FAIL`/`NOT SCORED` per question with each check; summary tables; `Run id`; exit code 0 only when no question failed and at least one passed |
| Run JSON (`EVAL_RUN_FILE`) | The full run record, input to `eval:diff` |

## 11. Source files

| Topic | File |
|---|---|
| Question banks | `backend/src/mastra/evals/sets/*.json` |
| Checks | `backend/src/mastra/evals/checks/*.ts` |
| Layers | `backend/src/mastra/evals/checks/check-layers.ts` |
| Workflow step checks | `backend/src/mastra/evals/workflow-step-checks.ts` |
| Attempts and pass^k | `backend/src/mastra/evals/eval-attempts.ts` |
| Summary | `backend/src/mastra/evals/eval-summary.ts` |
| Wilson and Newcombe | `backend/src/mastra/evals/eval-stats.ts` |
| Tokens and cost | `backend/src/mastra/evals/eval-usage.ts`, `pricing.json` |
| Rules | [agents-evals spec](../../specs/capabilities/agents-evals/spec.md) R29–R41, R112–R126, R144–R154, R209–R227, R253–R263 |
