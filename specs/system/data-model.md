# Data model

Everything the app persists: where it lives, the document-store contract, every collection and its exact document shape, the files written to disk, the agent-memory conventions and the migrations that keep old installs working. A reimplementation that honours these shapes can open an existing install's data and vice versa.

Conventions used in the tables below:

- **Req** — `yes` = always present on a stored document; `no` = may be absent (the key is omitted, never stored as `null`, unless the Meaning says `null` is allowed).
- Types: `string`, `number`, `boolean`, `object`, `T[]` (array of T), `map<K,V>`, `ISO` (an ISO-8601 UTC timestamp string with millisecond precision, e.g. `2026-10-04T12:00:00.000Z`), `uuid` (RFC 4122 v4 string).
- Field/endpoint behaviour lives elsewhere: HTTP views are in [api.md](api.md), agent prompts and tools in [agents.md](agents.md), behaviour rules in `../capabilities/<name>/spec.md`. This file owns only the persisted shapes.

---

## 1. Storage overview

### 1.1 The application data directory

All server-side persistent state lives under one directory, the **app data dir**. The backend learns it from the `APP_DATA_DIR` environment variable, set by whatever launched it. Resolution by launcher:

| Launcher | App data dir |
|---|---|
| Desktop app (Electron main process) | Electron `userData` directory, with exceptions below. Packaged product name is `Halo Workbench` (macOS `~/Library/Application Support/Halo Workbench`, Linux `~/.config/Halo Workbench`, Windows `%APPDATA%\Halo Workbench`). Installs made under an old product name keep their directory: when the current `userData` directory does not exist, the first existing sibling named `Halo BI Assistant`, then `Questions to Insights`, is used in place (ADR-0046). |
| Desktop app on Windows | Redirected to `%LOCALAPPDATA%\Halo Workbench` (off the roaming profile) when `%LOCALAPPDATA%` is set. If that directory already exists it is used as is; otherwise, if `%LOCALAPPDATA%\Halo BI Assistant` or `%LOCALAPPDATA%\Questions to Insights` exists (first match), that one is used as is. Otherwise, if the roaming `userData` holds any of `app.sqlite`, `mastra.sqlite`, `workspaces`, those entries are moved across once (rolled back and the roaming dir kept if any move fails); with no legacy data the local directory is simply created. Any failure falls back to the roaming directory and records a diagnostic. |
| Desktop app in tests | `QUESTIONS_TO_INSIGHTS_USER_DATA_DIR` env var overrides `userData` and disables the Windows redirect. |
| npm CLI (`questions-to-insights`) | `--data-dir <path>`, else `$QTI_DATA_DIR`, else `$APP_DATA_DIR`, else `~/.questions-to-insights`. Resolved to an absolute path and created if missing. Deliberately separate from the Electron directory so the desktop app and the CLI can run at once. |
| Backend started directly (no launcher) | `APP_DATA_DIR` unset: the app database uses `<cwd>/data`; the agent stores use `<launch dir>/data` where launch dir is `INIT_CWD`, else `PWD`, else `cwd` (see Open questions: the two fallbacks can differ). |

The directory is created (recursively) at backend start if it does not exist.

### 1.2 Stores

| Store | Location (relative to app data dir) | Technology (see Implementation note) | What goes in it | Owner |
|---|---|---|---|---|
| **App document store** | `app.sqlite` | Embedded SQLite, one table per collection, one JSON document per row | The application collections in section 3: connections, settings, datasets, sessions, inventories, verified queries, metrics, eval runs, knowledge, agents, skills, the overrides, workflow runs, artifacts, site sign-ins and conversation exports | App backend |
| **Agent memory store** | `mastra.sqlite` | LibSQL file (Mastra runtime storage) | Conversation memory threads/messages of sessions and of workflow runs' agents (section 5); any other Mastra runtime state | Agent framework |
| **Observability store** | `observability.duckdb` | DuckDB (memory limit 512 MB, 2 threads) | Agent traces, metrics and logs written by the framework's storage exporter (service name `questions-to-insights`, log level `info`). The `span_events` table is **read by Monitoring** ([../capabilities/monitoring/spec.md](../capabilities/monitoring/spec.md), ADR-0038): event-sourced, one `start` and one `end` row per span (`eventType`, `timestamp`, `traceId`, `spanId`, `parentSpanId`, `entityType`, `entityId`, `entityName`, `threadId`, `name`, `spanType`, `endedAt`, and the JSON columns `attributes`, `metadata`, `input`, `output`, `error`). Monitoring reads the `agent_run`, `model_generation`, `model_step`, `tool_call` and `memory_operation` spans (and, for the waterfall, the framework spans `skill_action`, `processor_run`, `workspace_action` and `model_inference`), in the backend process, one **trace** (`traceId`) being one turn of a session and the `threadId` of its `agent_run` being the session id, through the same store handle that writes them. Spans of an eval run's traces carry `metadata."eval-run-id"` = the run's `jobId` (agents-evals R266, ADR-0054; Mastra copies the request-context key named in `requestContextKeys` into the metadata of every span created with that request context), and a model call is an **eval call** when any span of its trace carries it; Agent quality ([../capabilities/monitoring/spec.md](../capabilities/monitoring/spec.md) R59) reads it. It adds no collection and writes nothing here | Agent framework |
| **Session workspaces** | `workspaces/session-<session-id>/`; a stored workflow run's `workspaces/session-run-<run id>/` (3.16) | Plain directories, a contained filesystem root per session or run | Visual bundles, deep-analysis reports, panel files and synthetic scripts (section 4) | App backend + agents (agents can create/edit files there but cannot delete) |
| **Excel / CSV files** | `files/uploads/<uploadId>/<name>` (an uploaded file not saved yet; also a test's throwaway `files/uploads/check-<uuid>/data.duckdb`); `files/<datasourceId>/originals/<fileId>.<ext>` (the saved copy of each source file); `files/<datasourceId>/data.duckdb` (the imported tables, one schema per file, built as `data.duckdb.tmp` and renamed) | Plain files; DuckDB database files | The `file` kind's uploads and each Excel / CSV datasource's files ([api.md](api.md) 156 to 158, 16, 18, 19; datasources R61 to R67). An upload goes when it is saved (moved to `originals/`), dropped (158), or at backend start once older than 24 hours; `files/<datasourceId>/` goes with its datasource | App backend |
| **Conversation exports** | `exports/<export id>/<slug>.pdf` and `<slug>.pptx` | Plain files | The PDF and PowerPoint of each conversation Avery exported (3.20; [agents.md](agents.md) 3.18; ADR-0056), served by [api.md](api.md) 167. Written once, never changed; nothing deletes them yet (a removed file answers 167's `404 "The export file is gone"`) | App backend |
| **Developer settings** | `developer-settings.json` | JSON file, written atomically (temp file + rename) | `{ observabilityEnabled: boolean, phoenixEndpoint: string, otlpEndpoint: string, updatedAt: ISO string }`. Absent until the first save, and absent means the defaults (`false`, `http://localhost:6006`, `http://localhost:4318`). Invalid or missing values fall back to their defaults. Read synchronously by the backend at startup, before any app module loads (ADR-0006). See [../capabilities/developer-settings/spec.md](../capabilities/developer-settings/spec.md). | App backend |
| **App secret** | `.app-secret` | Text file, mode `0600` | 64 lowercase hex characters (32 random bytes). The key material for encrypting stored secrets (section 2.3). Read if present and non-empty, else generated once and written. `APP_SECRET` env var, when set, wins and the file is not used. Created by the launcher (Electron main or CLI); a backend started without `APP_SECRET` reads or creates the same file itself. | Launcher, else backend |
| **Backend PID** (desktop app only) | `backend.pid` | Text file | The decimal PID of the backend child the desktop shell last spawned. Written after each spawn, removed when that child exits and on quit. Read once at startup to stop a backend left running by an earlier launch ([api.md](api.md) 4.3). Never read by the backend. | Electron main |
| **Diagnostics log** (desktop app only) | `<Electron userData>/logs/system.ndjson`, rotated to `system.previous.ndjson` when larger than 5 MiB at startup | Newline-delimited JSON | System log entries `{id, timestamp, level, source, message, details}` (redacted), at most the last 2000 reloaded at startup. Lives under Electron `userData`, **not** the app data dir (they differ on Windows). See [../capabilities/diagnostics/spec.md](../capabilities/diagnostics/spec.md). | Electron main |
| **Renderer preference** (client) | Browser/Electron `localStorage` key `questions-to-insights:right-panel-width` | String holding a number | Right panel width in pixels; default 572, clamped to 360..960 (upper bound also limited by window width). Missing or non-numeric = default. See [ui.md](ui.md). | Frontend |
| **Renderer preference cache** (client) | Browser/Electron `localStorage` key `questions-to-insights:theme` | String: `system`, `light` or `dark` | A copy of the Appearance choice held in the `settings` document `ui-preferences` (section 3.2), read by an inline script before the app boots so the first paint uses the right theme. Missing or any other value = `light`. The backend value wins once loaded. See [../capabilities/app-shell/spec.md](../capabilities/app-shell/spec.md) R39–R45. | Frontend |
| **Renderer preference cache** (client) | Browser/Electron `localStorage` key `questions-to-insights:nav-expanded` | String: `true` or `false` | A copy of the navigation drawer state held in `ui-preferences`. Missing or any other value = `true` (expanded). See app-shell R50. | Frontend |
| **Renderer preference** (client) | Browser/Electron `localStorage` key `questions-to-insights:workflow-bar-collapsed` | String: `true` or `false` | Whether the workflow bar above the chat is folded to one line ([agent-panel](../capabilities/agent-panel/spec.md) R18). Per browser, not per session, and never synced to the backend; missing, unreadable or any other value = unfolded. Reads and writes are guarded, so the bar works without storage. | Frontend |

Nothing else is persisted in the app data dir. REST-datasource row materialisation is in-memory only (section 3.12), and so are the **sampled profiles** of the synthetic-data capability (ADR-0039): at most 20 profiles, each kept 60 minutes, forgotten on restart, in no collection and no file. The synthetic data exports (`.sql`, CSV, Excel), the profile export and the raw sample export are streamed to the HTTP response and store nothing; raw sample rows are re-read on request and never kept.

**Implementation note.** The current implementation uses `better-sqlite3` for `app.sqlite`, `@mastra/libsql` for `mastra.sqlite` and `@mastra/duckdb` for `observability.duckdb` (see [tech-stack.md](tech-stack.md)). Only the *document shapes* and the *file layout under `workspaces/`* are contracts that matter across stacks; the agent memory store is opaque framework state, and so is the observability store apart from the `span_events` columns Monitoring reads (a unit test pins them to a fixture of the real shape, ADR-0038).

### 1.3 Identity and time conventions

- Ids are random UUID v4 strings generated by the backend, except: the legacy migrated connection id `legacy-databricks`; datasets (identified by unique `name`); the LLM settings document (`key: "llm"`); inventory snapshots (id = the datasource id).
- `createdAt` / `updatedAt` are ISO UTC strings maintained **by the document store**, not by services (section 2). Services that also write their own `createdAt` (ontology items, visual versions) write the same kind of value.
- Chat messages have no id. A message is identified by its `at` ISO timestamp (set by the backend when the message is appended). `at` is the key other documents use to point at a message (visuals' `sourceMessageAt`, verified queries' `sourceMessageAt`, feedback calls).
- Collections whose list order matters are returned sorted by `updatedAt` descending (newest first) unless noted.

---

## 2. Document store contract

### 2.1 Abstract interface

A **collection** is an unordered-by-contract set of JSON documents (plain objects). One collection per entity. The store interface, per collection of documents of type `T`:

| Operation | Semantics |
|---|---|
| `insert(doc)` | Appends `doc` with `createdAt` and `updatedAt` both set to now, **overwriting** any values the caller supplied for those two keys. Returns the stored document. No uniqueness checks. |
| `find(filter?, {sort?})` | Returns every document matching `filter` (all conditions ANDed; empty/absent filter = all), then sorted if `sort` is given. Without `sort`, the order is insertion order. |
| `findOne(filter, {sort?})` | The first element of `find`, or `null`. |
| `update(filter, patch, {upsert?, setOnInsertOnly?})` | Takes the **first** document (insertion order) matching `filter`. If found: unless `setOnInsertOnly` (then returns the document untouched and writes nothing), replaces it with a **shallow merge** of `patch` over it (top-level keys of `patch` replace the same top-level keys wholesale, nested objects are not merged) and sets `updatedAt` to now; `createdAt` is preserved. Returns the new document. If not found: with `upsert`, inserts `patch` itself (not the filter) as a new document with `createdAt` = `updatedAt` = now and returns it, so the patch must carry the filter's fields; without `upsert`, returns `null`. |
| `unset(filter, field)` | On the first matching document, removes the top-level key `field` and bumps `updatedAt`. Returns the document, or `null` if none matched. |
| `deleteOne(filter)` | Deletes the first matching document; returns the number deleted (0 or 1). |
| `deleteMany(filter)` | Deletes every matching document; returns the count. |

### 2.2 Filters and sorts

- **Filter**: a map from field path to expected value. A path may be dotted (`scope.datasetId`) to read nested objects; reading through a non-object yields "absent". Expected value is a string, number, boolean — matched with strict equality (no type coercion, no case folding, no partial/regex/range match) — or `{ "$exists": true|false }`, which matches on whether the value at the path is present (not `undefined`; an explicit JSON `null` counts as present). No `$or`, `$in`, `$ne` or comparison operators: anything needing those is evaluated by the service over `find()` results (the ontology selection rule, eval-run baseline selection, metric slug lookups do this).
- **Sort**: a map from field path to `1` (ascending) or `-1` (descending), applied in key order; ties fall through to the next key, then to insertion order. Values are compared with the language's native `<` on same-typed values (ISO timestamp strings therefore sort chronologically). A missing/`null` value sorts **last regardless of direction**.
- An absent filter value cannot be matched (`{field: undefined}` is not a valid filter).

### 2.3 Secret handling (`CryptoService`)

Two persisted values are encrypted: the LLM API key in the settings document (section 3.2), whatever the provider. For the `custom` provider the key is optional: a keyless endpoint stores no `apiKeyCiphertext` at all (never an encrypted empty string). The `copilot` provider never stores a key or any GitHub credential (it uses the machine's GitHub login, [ADR-0037](architecture.md)). Keys are never written to logs or desktop diagnostics in any form, and `Authorization` / `x-api-key` header values are redacted wherever requests are logged ([api.md](api.md) 2.5). Scheme:

- Algorithm AES-256-GCM. Key = SHA-256 of the string `APP_SECRET` (the value of the env var; if unset, the contents of `<APP_DATA_DIR>/.app-secret`, generated and written there first if missing, section 1).
- Ciphertext string format `base64(iv):base64(authTag):base64(data)`: a fresh 12-byte random IV per encryption, the 16-byte GCM tag, then the encrypted UTF-8 plaintext. Decryption splits on `:`.
- Changing or losing the secret makes existing ciphertext undecryptable. The one exception is ciphertext under the **former development secret** (SHA-256 of `insecure-dev-secret`, which the backend used when `APP_SECRET` was unset before it persisted its own secret): it is re-encrypted at startup (migration M11). Any other undecryptable key is reported as unreadable, not thrown (see [api.md](api.md) `GET /llm/settings`).

Datasource credentials (Postgres password, Databricks token, REST bearer token / basic password) are **not** encrypted at rest: they are stored in plaintext inside the connection document and are only masked in API responses (section 3.1). This is a known gap, see Open questions.

### 2.4 Concurrency and atomicity

Operations are individually atomic. Several writes, across collections, can run as one **transaction** (`DocStoreTransactions.run(work)`): every write `work` makes is applied, or none is. Nothing in the app uses it today: no operation spans several writes atomically. Read-modify-write sequences in services (e.g. appending to a session's messages) re-read the document immediately before writing so a concurrent turn is not overwritten; they are still last-writer-wins on the whole top-level key (e.g. the whole `messages` array).

**Implementation note (current adapter).** `SqliteDocStore` keeps one table per collection: `CREATE TABLE IF NOT EXISTS "<table>" (rid INTEGER PRIMARY KEY AUTOINCREMENT, doc TEXT NOT NULL)`, `doc` holding the JSON text. Every `find`/`update`/`delete` loads all rows of the table, parses them and filters/sorts in process (a deliberate prototype-scale trade); "first match" means lowest `rid`. A table is created when its collection is first opened, so a missing table silently becomes an empty collection (this is why renames need migrations, section 6). Because documents are serialised with `JSON.stringify`, a patch key whose value is `undefined` is dropped on write, i.e. it effectively removes that field from the stored document (although the returned in-memory document still carries the key). Each collection is registered as an injection token plus table name; adding a collection means adding one entry to that registry. All collections share one SQLite connection, so a transaction is `BEGIN IMMEDIATE` … `COMMIT` (or `ROLLBACK` when `work` throws) on it. The adapter's statements are synchronous under their promises, so nothing else touches the connection while `work` only calls stores; transactions are queued, never nested, and `work` must not wait on anything but stores.

---

## 3. Collections

Summary:

| Collection (table) | Purpose | Identity | Default order | Capability |
|---|---|---|---|---|
| `connections` | Saved datasources (data platform connections) | `id` | `updatedAt` desc | [datasources](../capabilities/datasources/spec.md) |
| `settings` | Single-row app settings: the LLM settings, the built-in agent pins and the UI preferences | `key` (`"llm"`, `"builtin-agent-pins"`, `"ui-preferences"`) | n/a | [llm-settings](../capabilities/llm-settings/spec.md) |
| `datasets` | Named selections of entities with a schema snapshot | `name` (unique, upsert key) | `updatedAt` desc | [datasets](../capabilities/datasets/spec.md) |
| `sessions` | Chat sessions with full transcript and visual metadata | `id` | `updatedAt` desc | [agent-answers](../capabilities/agent-answers/spec.md), [visuals](../capabilities/visuals/spec.md) |
| `datasource_inventories` | Cached catalog/schema/table walk per datasource | `id` = datasource id | n/a | [datasources](../capabilities/datasources/spec.md) |
| `verified_queries` | User-approved question to SQL pairs | `id`; dedupe key `(sourceSessionId, sourceMessageAt)` | `updatedAt` desc | [verified-queries](../capabilities/verified-queries/spec.md) |
| `metrics` | Curated metric definitions | `id`; `name` unique | `updatedAt` desc | [metrics](../capabilities/metrics/spec.md) |
| `eval_runs` | Past and in-flight eval runs | `jobId` | `startedAt` desc (per agent) | [agents-evals](../capabilities/agents-evals/spec.md) |
| `ontology_items` | Per-dataset ontology: concepts, relations, constraints and instructions, plus shared items | `id` | `updatedAt` desc | [dataset-ontology](../capabilities/dataset-ontology/spec.md) |
| `agents` | User-built agents (a draft, an optional Live version, pin) | `id` | `updatedAt` desc | [agents-evals](../capabilities/agents-evals/spec.md) |
| `skills` | In-app skills a user writes and assigns to their agents | `id`; `name` unique | `updatedAt` desc | [agents-evals](../capabilities/agents-evals/spec.md) |
| `skill_overrides` | Org-wide overrides of built-in skills, edited in the app | `name` (a built-in skill's name) | n/a | [agents-evals](../capabilities/agents-evals/spec.md) |
| `agent_prompt_overrides` | Org-wide overrides of built-in agents' system prompts, edited in the app | `key` (a built-in agent's registry key) | n/a | [agents-evals](../capabilities/agents-evals/spec.md) |
| `workflow_runs` | Every run of a workflow on an input: its input, steps, outcome and, for an agent workflow, its answer and files | `id` | `startedAt` desc | [workflows](../capabilities/workflows/spec.md) |
| `workflow_run_node_chats` | The chats with a stored run's agent steps (node chats), one per run and step | `id`; `(runId, stepId)` unique | n/a (read by run and step) | [workflows](../capabilities/workflows/spec.md) |
| `artifacts` | Reusable context saved from workflow runs: today, dashboards (a version of Avery's conversation, or one saved before 2026-11-26 by Dashboard Image to Artifact) | `id` | `createdAt` desc | [workflows](../capabilities/workflows/spec.md) R33 |
| `conversation_exports` | The PDF and PowerPoint exports of conversations with Avery, one per export, never edited (3.20) | `id` | n/a (read by id) | [workflows](../capabilities/workflows/spec.md) R45 |
| `readiness_assessments` | Dana's data-readiness assessments, one per `assess_readiness` call: the baseline of the next one (3.21) | `id`; `useCaseKey` groups the assessments of one use case and datasets | `assessedAt` desc (per `useCaseKey`) | [data-readiness](../capabilities/data-readiness/spec.md) |

Every document in every collection also carries `createdAt` and `updatedAt` (ISO), maintained by the store (section 2.1); they are listed per collection only where they matter. `sessions`, `verified_queries`, `metrics`, `eval_runs`, `ontology_items`, `agents`, `skills` and `workflow_runs` carry a legacy, inert `ownerId` (section 3.14). There are **no foreign-key constraints** between collections, and no cascading deletes but one (a run's node chats go with it, 3.17); references are by value (`name`, `id`) and may dangle (section 3.13).

### 3.1 `connections` — datasources

One document per saved connection. The `kind` selects the shape of `config`.

| Field | Type | Req | Meaning |
|---|---|---|---|
| `id` | uuid | yes | Generated on first save (`legacy-databricks` for the migrated legacy connection, section 6). |
| `name` | string | yes | User-chosen display name, trimmed, non-empty, truncated to 64 characters. Not required to be unique (the testing-data feature looks a sample's datasource up by name). |
| `kind` | enum | yes | `databricks` \| `postgres` \| `rest` \| `file`. |
| `config` | object | yes | One of the four config shapes below. |
| `createdAt`, `updatedAt` | ISO | yes | Store-maintained. |

`DatabricksConfig` (`kind = databricks`):

| Field | Type | Req | Meaning |
|---|---|---|---|
| `host` | string | yes | Workspace host. |
| `token` | string | yes | Personal access token (secret, plaintext at rest). |
| `warehouseId` | string | yes | SQL warehouse id. |

`PostgresConfig` (`kind = postgres`):

| Field | Type | Req | Meaning |
|---|---|---|---|
| `host` | string | yes | |
| `port` | number | yes | Falsy value is displayed/treated as 5432. |
| `database` | string | yes | |
| `user` | string | yes | |
| `password` | string | yes | Secret, plaintext at rest. |
| `ssl` | boolean | yes | |

`RestApiConfig` (`kind = rest`):

| Field | Type | Req | Meaning |
|---|---|---|---|
| `baseUrl` | string | yes | Base URL endpoint paths are relative to. |
| `auth` | object | yes | `RestAuthConfig` below. |
| `headers` | map<string,string> | no | Extra request headers. Stored and returned **unmasked**. |
| `endpoints` | `RestEndpointDef[]` | yes | Each endpoint is exposed as a table under the single catalog `api`. |

`RestAuthConfig`: `type` (enum `none` \| `bearer` \| `api-key-header` \| `basic`, required); `token` (string, secret; for `bearer` and `api-key-header`); `headerName` (string; header carrying the key for `api-key-header`); `username` (string; `basic`); `password` (string, secret; `basic`). Only the fields relevant to `type` need be present.

`RestEndpointDef`:

| Field | Type | Req | Meaning |
|---|---|---|---|
| `name` | string | yes | Table name the endpoint appears as. |
| `group` | string | no | Schema name grouping endpoints. |
| `path` | string | yes | Path relative to `baseUrl`. |
| `rowsPointer` | string | no | JSON pointer to the array of rows in the response. |
| `pagination` | object | no | `style` enum `none` \| `page` \| `offset` \| `cursor` (required in the object); `pageParam`, `sizeParam`, `offsetParam`, `cursorParam`, `cursorPointer` (string, the query param / response pointer names the style needs); `pageSize` (number). |
| `maxRows` | number | no | Cap on rows fetched. |

`FileDatasourceConfig` (`kind = file`, Excel / CSV, ADR-0052; datasources R53–R67). No secret. The imported tables live in the datasource's own DuckDB database, `<dataDir>/files/<id>/data.duckdb`, and its source files in `<dataDir>/files/<id>/originals/` (section 1.2); the database path is filled in for each connector call and never stored.

| Field | Type | Req | Meaning |
|---|---|---|---|
| `files` | `SourceFile[]` | yes | The uploaded files, each one schema of `file.<schema>.<table>`. |

`SourceFile`:

| Field | Type | Req | Meaning |
|---|---|---|---|
| `id` | uuid | yes | Stable across Replace file. |
| `name` | string | yes | Original file name, e.g. `sales_2026.xlsx`. |
| `format` | enum | yes | `xlsx` \| `csv`. |
| `sizeBytes` | number | yes | |
| `sha256` | string | yes | Of the file's bytes. |
| `uploadedAt` | ISO | yes | |
| `schema` | string | yes | Entity schema segment (datasources R55), e.g. `sales_2026`. |
| `sheets` | `SheetImport[]` | yes | A CSV has one. |
| `uploadId` | string | no | Set only while the file is not saved yet: it names `files/uploads/<uploadId>/`. Never stored: saving moves the file to `files/<datasourceId>/originals/<id>.<format>` and drops it. |

`SheetImport`:

| Field | Type | Req | Meaning |
|---|---|---|---|
| `sheet` | string | yes | Workbook sheet name; for a CSV, the file name without extension. |
| `table` | string | yes | Entity table segment (datasources R55); a CSV's equals its file's `schema`. |
| `include` | boolean | yes | Imported as a table. |
| `headerRow` | number | yes | 1-based row of the column names. |
| `range` | string | yes | A1 range of header and data, e.g. `A3:H12482`. |
| `excludeLastRow` | boolean | yes | The last row of the range is not imported (a total). |
| `allText` | boolean | yes | Every column read as `VARCHAR`. |
| `rowCount` | number | no | Data rows imported; set by the import. |
| `columns` | `{name, type}[]` | no | Imported column names and DuckDB types; set by the import. |
| `warnings` | `SheetWarning[]` | no | From the detection (datasources R56): `{code: 'total-row', row}`, `{code: 'no-table'}`, `{code: 'header-guessed', row}`, `{code: 'duplicate-columns', names}`. |

**Secret masking.** API views of a connection replace secrets with the literal `••••••••` (8 bullet characters U+2022) when the secret is non-empty (empty stays empty): Postgres `password`, Databricks `token`, REST `auth.token` and `auth.password`. When the client sends a masked or empty secret back on test/save for an existing `id` of the same `kind`, the stored secret is kept. The view also carries a computed `summary` string (not stored): Postgres `host:port/database` (port defaults 5432); Databricks `host · warehouse <warehouseId>`; REST `REST API · <baseUrl> · <n> endpoint(s)`; Excel / CSV `<n> files · <m> tables` (a file config has nothing to mask). See [api.md](api.md).

The **inventory shape** every connector normalises to (used by section 3.5 and the datasets browser): `catalog → schema → table → column`, as `CatalogInfo {name, schemas[], selectable?}`, `SchemaInfo {name, tables[], selectable?}`, `TableInfo {name, columns[], selectable?}`, `ColumnInfo {name: string, type: string, nullable: boolean}`. `selectable` is `boolean`, optional: `undefined` means access unknown (treated as accessible); only an explicit `false` means the credentials cannot query it (shown greyed).

### 3.2 `settings` — LLM settings

Exactly one LLM document, upserted by `key = "llm"`. A second kind of document holds pins of built-in agents: `{ key, pinned: string[] }`, the registry keys pinned (see section 3.10), with the bare key `builtin-agent-pins` (before ADR-0030 it was suffixed `:<user id>`; M14 renames it, section 6). LLM readers filter by `key`, so the kinds never mix.

| Field | Type | Req | Meaning |
|---|---|---|---|
| `key` | string | yes | Always `"llm"`. |
| `provider` | enum | yes | `openai` \| `anthropic` \| `lenai` \| `custom` \| `copilot` (LenAI = Halo's OpenAI-compatible gateway; `custom` = "Custom endpoint", a server the user chooses that speaks the OpenAI or Anthropic API, [ADR-0032](architecture.md); `copilot` = "GitHub Copilot", the user's Copilot seat through the local Copilot runtime, [ADR-0037](architecture.md)). Adding `copilot` is a new enum value only: no migration. |
| `apiStyle` | enum | for `custom` | `openai` ("OpenAI-compatible") \| `anthropic` ("Anthropic-compatible"): which API the custom endpoint speaks. Stored only when `provider` is `custom`; absent otherwise. |
| `model` | string | yes | Model id; for `lenai` it is the deployment name; for `custom` it is free text (often picked from the endpoint's model list, [api.md](api.md) 32b); for `copilot` it is `auto` (Copilot picks) unless the user typed or picked a name. |
| `baseUrl` | string | yes | `""` for `openai`/`anthropic`/`copilot`; required non-empty for `lenai` and `custom`. For `custom` it is an `http`/`https` URL stored trimmed and without trailing slashes: with `apiStyle: openai` it includes the version path (e.g. `http://127.0.0.1:8317/v1`), with `apiStyle: anthropic` it is the server root (e.g. `http://127.0.0.1:8317`; `/v1` is appended at call time, [api.md](api.md) 2.5). |
| `apiKeyCiphertext` | string | yes, except `custom` and `copilot` | The API key encrypted per section 2.3. Never returned by the API; the view carries `apiKeyMasked` = `••••••••` + the key's last 4 characters. Absent for a `custom` endpoint saved without a key (the endpoint is then called with no credential, and `apiKeyMasked` is `null`), and always absent for `copilot` (saving `copilot` removes a stored key). |
| `reasoningEffort` | enum | no | `none` \| `minimal` \| `low` \| `medium` \| `high` \| `xhigh` \| `max`, limited on save to the levels the model accepts ([agents.md](agents.md) 1.4); absent is read as `high`. A save without an effort keeps the stored value when the model offers it, else the model's default. Settable only once settings exist. Older documents hold only `low` / `medium` / `high`, which stay valid (no migration). |
| `createdAt`, `updatedAt` | ISO | yes | Store-maintained. |

`apiStyle` and an absent `apiKeyCiphertext` are new optional shapes: older documents stay valid and need no migration. Migration M11 skips a document with no `apiKeyCiphertext`.

No document stored = "not configured": agents fall back to model `openai/gpt-4o-mini` with the `OPENAI_API_KEY` env var. A save is only persisted after a live test call with the submitted settings succeeds. See [agents.md](agents.md) for model routing.

#### 3.2.1 `settings` document `ui-preferences`

| Field | Type | Required | Notes |
|---|---|---|---|
| `key` | string | yes | Identity: `"ui-preferences"`. One document, the super admin's (before ADR-0030 the key was suffixed `:<user id>`; M14 renames it, section 6). |
| `theme` | enum | no | `system` \| `light` \| `dark`. Absent = never chosen = Light (app-shell R39, R43). |
| `navExpanded` | boolean | no | Navigation drawer state from the user's last Expand / Collapse click. Absent = expanded (app-shell R50). |
| `updatedAt` | ISO string | yes | Set on each save. |

Written by `PUT /ui-preferences` ([api.md](api.md) 57); ADR-0009.

### 3.3 `datasets`

A named, saved selection of entities from one datasource, with a point-in-time schema snapshot so agent context needs no live round-trip. Upserted by `name` (saving an existing name replaces `tables`/`entities`/binding). The collection may also hold **legacy single-selection documents without a `name`** from the pre-dataset era; every read filters with `name $exists`, so they are invisible (and never deleted).

| Field | Type | Req | Meaning |
|---|---|---|---|
| `name` | string | yes | Unique identifier of the dataset everywhere it is referenced (sessions, ontology items). Trimmed, non-empty. |
| `datasourceId` | string | no | Id of the owning connection. Absent only on datasets saved before datasources existed; at runtime those are bound (not persisted) to the default datasource: the first `databricks` connection, else the first connection by `updatedAt` desc. |
| `datasourceKind` | enum | no | `databricks` \| `postgres` \| `rest`, copied from the datasource at save. |
| `tables` | string[] | yes | Fully-qualified included entities `catalog.schema.table`; at least one. |
| `entities` | `DatasetEntitySnapshot[]` | no | Schema snapshot; absent on very old datasets. |
| `schemas` | `{ key, layer?, description? }[]` | no | Schema notes, one per `catalog.schema` (`key`). `layer`: `landing` \| `normalized` \| `consumption`, absent when unset. `description`: trimmed, at most 500 characters, absent when empty. A note with neither field is not stored, and only schemas that still have an included entity keep a note. Per dataset: the same schema can carry different notes in two datasets. Absent when there are no notes; datasets saved before this field have none (no migration). |
| `createdAt`, `updatedAt` | ISO | yes | Store-maintained. |

`DatasetEntitySnapshot`: `key` (string, req, `catalog.schema.table`), `columns` (`DatasetColumnSnapshot[]`, req).

`DatasetColumnSnapshot`:

| Field | Type | Req | Meaning |
|---|---|---|---|
| `name` | string | yes | |
| `type` | string | yes | Platform type name. |
| `nullable` | boolean | yes | |
| `sampleValues` | string[] | no | Up to 5 distinct non-blank values from a save-time sample of up to 50 rows per table; each stringified (objects as JSON, dates ISO) and truncated to 40 characters followed by `…`. Absent when nothing was sampled or the column was blank. Existing datasets are not backfilled; they enrich on re-save. |
| `range` | `{ min, max }` | no | A date column's first and last date (`YYYY-MM-DD`), read over the whole table at save time by one read-only `MIN`/`MAX` statement per table (`date-ranges.ts`; at most 12 date columns, a column whose type names a date, datetime or timestamp; best effort: a failure leaves the table as it was and never fails the save). PostgreSQL, Databricks and file datasources only. Its latest `max` over the dataset's tables is where the dataset's data ends, read by Load catalog's `dataEndsAt` and Validate's data-date check ([agents.md](agents.md) 5.11); `describe_entity` returns it. Absent on datasets saved before 2026-11-18 until they are saved again. |
| `description` | string | no | Catalog comment for the column when the platform exposes one. |
| `references` | object | no | `{entity: string (catalog.schema.table), column: string, source: "declared" \| "inferred"}` — where this column joins. `declared` from the platform's foreign-key constraints, `inferred` from naming; declared wins. Computed at save. |

### 3.4 `sessions`

A conversation. The largest document; the whole transcript is embedded.

| Field | Type | Req | Meaning |
|---|---|---|---|
| `id` | uuid | yes | Also the agent memory thread id, the memory resource id and the workspace key (`session-<id>`). |
| `name` | string | yes | Trimmed, non-empty, truncated to 64 characters. |
| `workspaceId` | string | no | `session-<id>`; the Mastra workspace owned one-to-one by this session. |
| `datasets` | string[] | yes | Names of the datasets the session works over (at least one at creation). Renamed from `sandboxes` (section 6). |
| `agentId` | uuid | no | The user agent the session was started from (section 3.10). Absent for a session of no user agent. Set at creation, never changed. A user agent now runs only as a Try it draft on Elena (ADR-0059), so no new session carries it; a stored one reads as stored. |
| `agentName` | string | no | Present with `agentId`. The agent's Live name, stamped at creation and re-stamped by every turn that applies the agent, so a deleted agent's sessions can still name it. Also present with `agentKey`: the built-in agent's name at creation (`Insights Analyst`; `Data Readiness Agent` on a session of the removed agent). |
| `agentKey` | string | no | The registry key of the built-in agent the session is bound to (today `insights-analyst`, Insights Analyst, which takes the user's own datasets; ADR-0028 as amended by BA-320, [agents.md](agents.md) 2.11; a stored `data-readiness`, the removed Data Readiness Agent, is ignored like `rfp`, so its session reads as a plain Assistant session: chip `Assistant`, and a new turn runs on the assistant, workflows R50). Every turn runs that agent. A stored `rfp` (the removed RFP Builder) is ignored, so the session runs as a plain assistant session. Absent means the assistant (with or without `agentId`); never set together with `agentId`. Set at creation, never changed. No migration (new optional field). |
| `workflowId` | string | no | The workflow the session runs ([api.md](api.md) 116; ADR-0040): `orchestrated-answer-michael` (Avery + Michael) or any other catalogue id of [api.md](api.md) 116, or, on a stored session of a removed workflow (`answer-business-question` and `orchestrated-answer` since 2026-11-23, M18; the one-step workflows since 2026-11-12), `agent:<registry key>` or `agent:<user-agent id>`. Set at creation on every session created from this version on (by any body form of [api.md](api.md) 3, previews included), never changed. A stored `agent:*` id is internal (not in the catalogue since 2026-11-12, ADR-0042) and the session keeps its reference; a stored `seq-text-demo` or `deep-analysis` id no longer resolves and the session reads as a plain Assistant session ([api.md](api.md) 2.1; [agents.md](agents.md) 5.12). When it is absent, the workflow is derived from the agent fields as before (`agentKey: "insights-analyst"` → `answer-business-question`, now a removed id read as stored (api.md 2.1), `agentKey: "data-readiness"` (removed agent) → `agent:assistant`, a plain Assistant session, `agentId: <id>` → `agent:<id>`, neither → `agent:assistant`). Nothing is migrated or deleted. |
| `rfpId` | uuid | no | Legacy (the RFP Builder was removed 2026-11-12): older sessions may still carry it; nothing writes it, it is not in the wire types and readers ignore it. |
| `messages` | `ChatMessage[]` | yes | Transcript in order. Empty at creation. |
| `visualizations` | `SessionVisualization[]` | no | Visual metadata (section 3.4.3); `[]` at creation. |
| `panelItems` | `PanelItem[]` | no | What agents showed in the right panel, and visuals as they were created or changed (section 3.4.4, [agent-panel](../capabilities/agent-panel/spec.md)); absent until something is shown. At most 100 items (R10). |
| `workflowState` | `WorkflowState` | no | The saved progress through the agent's workflow steps, and the steps an agent defined itself (section 3.4.4); absent until an agent sets it. |
| `ownerId` | string | no | Legacy and inert: `local` or absent (section 3.14). |
| `createdAt`, `updatedAt` | ISO | yes | Store-maintained. **Every** write to the document (a message, a rating, a visual change) bumps `updatedAt`, which orders the session list. |

Deleting a session deletes the document, its agent memory thread and its workspace directory (section 5). It does **not** delete verified queries sourced from it.

#### 3.4.1 `ChatMessage`

| Field | Type | Req | Meaning |
|---|---|---|---|
| `role` | enum | yes | `user` \| `assistant`. |
| `content` | string | yes | Message text. For an assistant message it is the answer markdown; for a clarification, the question; for a legacy deep-analysis report (removed 2026-11-12), the report's executive summary; for a visual-only turn a generated line like `Created interactive visual "<title>" (v<N>).` (verbs Created / Updated / Reverted). |
| `at` | ISO | yes | Creation time; the message's identity (see 1.3). |
| `data` | `ToolDataRecord[]` | no | Data the assistant retrieved this turn (3.4.2). Omitted when empty. |
| `entities` | string[] | no | Distinct fully-qualified `catalog.schema.table` entities the answer's SQL touched, derived from `data`; drives provenance chips and the visual frame's source list. |
| `clarification` | object | no | `{question: string, options: ClarificationOption[]}` where `ClarificationOption = {label: string, description?: string}`. Present when the turn ended with a clarifying question; the message `content` equals `question`. |
| `visual` | `VisualEvent` | no | `{visualId: string, version: number, title: string, action: "created" \| "updated" \| "reverted"}` — this turn created/updated/reverted a visual (rendered as a card). |
| `verified` | boolean | no | Always `true` when present. Set when the answer's final successful SQL matches a stored verified query, or on thumbs-up; removed on thumbs-down. |
| `interpretation` | string | no | Deterministic provenance line built at persist time (never model output): `Computed from <n> quer(y\|ies) over <entities, comma-joined> — <rows> row(s) analyzed.` (` over …` omitted with no entities). Absent with no successful SQL. |
| `feedback` | enum | no | `up` \| `down`. A thumbs-up also upserts a verified query (section 3.6). |
| `crossCheck` | object | no | **Stored data only** (careful mode was removed 2026-11-26, ADR-0059; no new answer writes it and nothing shows it): `{status: "agree" \| "disagree" \| "error", note?: string}`; `note` is a one-line tooltip text (clipped). `agree` = an independent re-derived query returned the same result set, `disagree` = it differed, `error` = the check could not complete. |
| `reasoning` | `ReasoningStep[]` | no | The assistant's plain-language route to the answer (3.4.2); omitted when no call carried a rationale. Older transcripts lack it; readers derive it from `data[].rationale`. |
| `knowledge` | `KnowledgeUse[]` | no | The enabled ontology items that fit the turn's context budget (3.9). Records what the model was *given*. |
| `dashboard` | `DashboardRef` | no | `{artifactId: uuid, version: number, title: string, action: "created" \| "updated", widgetCount: number, filterCount: number, rowCount: number, saved: boolean}`: this turn of an Avery run (workflows R45) created version 1 of a dashboard artifact (3.18) or added version `version` to the conversation's. Rendered as the dashboard card (ui.md 4.4b); on a run it is `answer.dashboard`, and the next turn of the conversation reads the conversation's dashboard from it (agents.md 5.22). `saved` says whether that version is saved to Artifacts (false when the turn creates or updates it). By value: the artifact may be deleted later. |
| `export` | `ConversationExportRef` | no | `{id: uuid, title: string, createdAt: ISO, files: {format: "pdf" \| "pptx", fileName: string, bytes: number, pages?: number, slides?: number}[]}`: this turn of an Avery run exported the conversation (`export_conversation`, [agents.md](agents.md) 3.18; workflows R45). The export is stored in `conversation_exports` (3.20); its files are downloaded with [api.md](api.md) 167. Rendered as the export card (ui.md 4.4b); on a run it is `answer.export`. By value, as stored when it was made. Additive, no migration. |
| `checks` | `{ check: string, passed: boolean, detail: string }[]` | no | Since 2026-11-25 (ADR-0058): the findings of the last attempt's validation (`validateAttempt`, agents.md 5.11), stored on the assistant message of a conversational run, Avery's and Elena's alike (agents.md 5.14); a warning is a check whose name ends `(warning only)`. The work summary's `<k> of <n> checks passed` reads it (ui.md 4.5.12). Absent on every other message. Optional: no migration. |
| `report` | `AnalysisReport` | no | Legacy (Deep analysis removed 2026-11-12): `{jobId: string, title: string, path: string, angles: number}`, set on the message a finished deep-analysis job appended and on a `deep-analysis` run's `answer`. Stored data stays and is read as before; nothing writes it any more, and the report file (`reports/…`) is no longer reachable from the app. |
| `rfpPackage` | object | no | Legacy (the RFP Builder was removed 2026-11-12): older assistant messages may still carry an RFP package reference; nothing writes it and it is ignored, so such a message reads as a plain answer. |
| `readinessReport` | (removed) | no | Written by the removed Data Readiness Agent's tools until 2026-11-26. A stored value is ignored: no readiness card is drawn (workflows R50). |
| `evidence` | `QueryEvidence[]` | no | The query inspector's facts (3.4.2a): one entry per `run_readonly_sql` or `sample_rows` record of `data`, failed ones included, in `data` order. Derived at persist time from `data` and the facts the tools passed beside their results, on the answer and on a clarification card alike; omitted when `data` holds no such record. Kept **beside** `data`, never on a `ToolDataRecord`, because whole records are fed to models. Older messages lack it; a run's answer gets it from [api.md](api.md) 139, a past chat's message from 144 (written into the stored message without changing the session's `updatedAt`), and `GET /sessions/:id` (2) shows it derived from `data` until then. Additive, no migration. |

Messages never carry an id; user messages have only `role`, `content`, `at`.

#### 3.4.2 `ToolDataRecord` and `ReasoningStep`

`ToolDataRecord` — one data-gathering tool call's captured result, also the element type of a visual's `data.json`:

| Field | Type | Req | Meaning |
|---|---|---|---|
| `tool` | string | yes | Tool name; only `run_readonly_sql` and `sample_rows` are captured. |
| `input` | string | no | The SQL actually run (the repaired statement when the SQL repair agent rewrote it) or, for `sample_rows`, the entity name. |
| `columns` | string[] | no | Column names (falls back to the keys of the first row). |
| `rows` | object[] | no | Result rows (column name to value), **capped at 200 rows** per record in storage. |
| `rowCount` | number | no | Rows the tool returned before the 200-row storage cap. |
| `truncated` | boolean | no | `true` when rows were clipped anywhere: the query hit its row limit or storage kept fewer rows than returned. Omitted when `false`. |
| `error` | string | no | Error text for a failed call. A failed record has `tool`, `input`, `error` and `rationale` only. |
| `rationale` | string | no | Why the assistant ran this call, in its own business language; whitespace flattened, trimmed, clipped to 400 characters (ending `…`). |
| `warnings` | string[] | no | Faults the result guards found (ratio of a sum to itself, a metric constant on every row, an unordered "top N", row cap reached). Omitted when none. |

`ReasoningStep`: `step` (number, 1-based position among records that carried a rationale), `rationale` (string), `tool` (string), `input` (string, no), `rowCount` (number, no), `error` (string, no). Assembled at persist time from `data` so a step can never describe a query that did not run.

#### 3.4.2a `QueryEvidence`

How much data one query of an answer stands for (the query inspector, roadmap 1.25; types in `backend/src/modules/sessions/query-evidence/query-evidence.types.ts`, mirrored in the frontend).

| Field | Type | Req | Meaning |
|---|---|---|---|
| `index` | number | yes | Index of the record in `data`; also the `:index` of [api.md](api.md) 140-143. |
| `coverage` | enum | no | `whole-table` \| `top-n` \| `sample` \| `partial`; absent on a failed record. Rules, in order, over the SQL with literals and comments masked, at bracket depth 0: `sample_rows` is `sample`; an `explore_result` page is `partial` when more rows matched than it holds (`view.matchedRows`, else `totalRows`, > `rowCount`); rows cut by the tool's cap are `partial` (`totalRows > rowCount`; for a record without `totalRows`, the cap its rows ran into, unless that is the statement's own LIMIT); the statement's own top-level `LIMIT` (or `FETCH FIRST n`) reached is `top-n` with an `ORDER BY` before it and `sample` without; anything else is `whole-table`. |
| `outerLimit` | number | no | The statement's own top-level `LIMIT` / `FETCH FIRST n`. |
| `datasourceId` | string | no | The datasource the call ran on. |
| `datasourceKind` | string | no | Filled by api.md 139. |
| `totalRows` | number | no | Rows the statement produced before the tool's row cap (from the connector). |
| `rowLimit` | number | no | The tool's cap for the call: `run_readonly_sql` `limit` ?? 100, `sample_rows` `limit` ?? 10. |
| `tables` | `QueryTableSize[]` | no | Filled by api.md 139: `{entity, rows: number \| null, error?}` per table the query reads, an exact `COUNT(*)`; `rows: null` with the error when the count failed. |
| `explanation` | `QueryExplanation` | no | Filled when the inspector first opens the query (api.md 140, 141): `{steps: QueryStep[], fallback?: true, at, stageCounts?: {status: 'verified' \| 'unverified', at, reason?}}`. |
| `view` | `ResultView` | no | Set on an `explore_result` record only ([agents.md](agents.md) 3.15): the filters, sort, page, page size, matched rows and cap its rows were read with (api.md 152's `ResultView`); the inspector opens the query on it. Never on the record itself, which models read. |

Every write to a run's `answer.evidence` goes through the run's answer lock (api.md 139-143), and to a past chat message's `evidence` through the lock of that session and message (144-146). A re-run (142, 147) never changes it.

#### 3.4.3 `SessionVisualization` (session metadata for a visual)

| Field | Type | Req | Meaning |
|---|---|---|---|
| `id` | uuid | yes | Visual id; directory name under `visuals/`. |
| `title` | string | yes | Current title (from the current version's designer output). |
| `description` | string | yes | Current takeaway text. |
| `path` | string | yes | Workspace-relative directory: `visuals/<id>`. |
| `sourceMessageAt` | ISO | yes | `at` of the assistant answer the visual was created from. |
| `createdAt` | ISO | yes | Creation time. |
| `currentVersion` | number | no | The version shown; absent on pre-versioning visuals (read as 1). |
| `versions` | `VisualizationVersion[]` | no | Version history; absent/empty on pre-versioning visuals. |

`VisualizationVersion`: `version` (number, 1-based, req), `createdAt` (ISO, req), `sourceMessageAt` (ISO, req), `instruction` (string, no; the tailoring request that produced the version, absent for v1; an automatic repair stores `auto-repair: <error text, max 200 chars>`), `refreshedAt` (ISO, no; last time this version's data was re-run).

Revert changes only `currentVersion` (and title/description to the target version's). A refresh sets `refreshedAt` on the current version's entry (materialising a synthetic v1 entry first if `versions` was absent). Tailoring appends version `currentVersion + 1`.

The panel/API also exposes `InteractiveVisualization = SessionVisualization + {document: string, version: number}` where `document` is the assembled sandboxed HTML; that is a response shape, never stored (see [api.md](api.md)).

#### 3.4.4 `PanelItem`, `WorkflowState` and the derived workflow view

A `PanelItem` is one thing an agent showed with `show_in_panel` ([agents.md](agents.md) 3.11), or a visual. Every item has:

| Field | Type | Req | Meaning |
|---|---|---|---|
| `id` | string | yes | A uuid for `file`, `document` and `table` items; `visual:<visualId>` for a visual |
| `kind` | `file`, `document`, `table` or `visual` (a stored `readiness` item of the removed Data Readiness Agent is ignored) | yes | Which of the shapes below. |
| `title` | string | yes | The heading shown in the panel (the default per kind, [agents.md](agents.md) 3.11). |
| `shownAt` | ISO | yes | When it was last shown; the item with the latest `shownAt` is the one the panel opens on. |

Per kind, in addition:
- `file`: `path` (string, the workspace-relative path as the agent gave it) and `bytes` (number, the file's size when shown). The content is not stored; it is read from the session workspace when opened (api.md 106).
- `document`: `markdown` (string, at most 50,000 characters).
- `table`: `tool` (string, the tool of the query result it was taken from), `input` (string, no; the SQL or the entity name of that record), `columns` (string[]), `rows` (object[], column name to value, at most 200, as in `ToolDataRecord`, 3.4.2), `rowCount` (number, before the cap) and `truncated` (boolean, no; `true` when rows were cut). The rows are copied at the time of the call, so the item stands on its own.
- `visual`: `visualId` (string); the visual's own data stays in `visualizations` (3.4.3). One item per visual, upserted: its `shownAt` is stamped whenever the visual is created, updated, tailored, reverted or shown again.
- Retired kind `phases` (one item per session, the workflow tracker): no longer written by anything; the workflow lives in `workflowState` and is shown only in the workflow bar. A stored `phases` item of a session saved before BA-231 stays in the document untouched, but is dropped when the session is read (below), so there is no migration.

`WorkflowState`: `current` (number, the step in progress, 1-based), `done` (number[], completed step numbers), `skipped` (number[], no; step numbers that do not apply), `waiting` (boolean, no; `true` while the current step waits for the user), `steps` (string[], no; the titles of steps the agent defined itself with `update_workflow`, 2 to 12, each at most 80 characters; only for an agent whose prompt has no `## Workflow` section), `note` (string, no; the Markdown of the current step's card, at most 2,000 characters), `todos` (object, no; step number as a string to the action the user must do, each at most 120 characters, set by `update_workflow`'s `todo`; kept across calls, dropped when new `steps` reset the state, ), `failed` (number, no; the step of a workflow-backed agent's turn that failed, written only by that turn, [agents.md](agents.md) 5.11; additive, no migration) and `updatedAt` (ISO). `show_in_panel` never writes it. An `update_workflow` call changes only what it passes, with the keep and clear rules of [agents.md](agents.md) 3.12 (new `steps` reset the state). Steps from the prompt are never stored: they are read from the agent's prompt on every request, so a prompt edit reaches existing sessions; only agent-defined `steps` are stored.

Derived on every read, never stored (the view of a session on the wire, [api.md](api.md) 2.1):
- `panelItems` is the stored list without any item of the retired kind `phases` (a read-time rule: such an item is never returned, shown or counted by the view, and no migration rewrites it), plus a synthesized `visual:<id>` item (with `shownAt` = the visual's `createdAt`) for every visualization that has no stored item, so sessions saved before panel items need no migration.
- `workflow?: WorkflowView` = `{ phases: WorkflowPhase[], source: 'prompt' | 'agent' | 'workflow', current: number | null, done: number[], skipped: number[], waiting?: boolean, note?: string, failed?: number }`, where `WorkflowPhase` = `{ number, title, skill?, action? }` is, for a session bound to a workflow-backed agent (`insights-analyst`), the steps of its code-defined workflow (titles only; `source` is `workflow`; [agents.md](agents.md) 5.11), else parsed from the session's agent's prompt ([agent-panel](../capabilities/agent-panel/spec.md) R8; `source` is `prompt`), or, when the prompt has no workflow section, built from `workflowState.steps` (titles only, no skill; `source` is `agent`); `action` is `workflowState.todos[number]` when set, else the default action of the prompt's line (agent-defined steps have only the todo); `current` / `done` / `skipped` / `waiting` / `note` / `failed` come from `workflowState` (`null` and `[]` when none), leaving out numbers beyond the phases. Absent when there is neither a workflow-backed agent, a prompt section nor agent-defined steps. The same shape is the `content` of the `workflow` stream event ([api.md](api.md) 3.1).

### 3.5 `datasource_inventories`

The last live inventory walk per datasource, so the browser need not hit a cold warehouse each time. Replaced on refresh; deleted when the datasource is deleted.

| Field | Type | Req | Meaning |
|---|---|---|---|
| `id` | string | yes | The datasource id. |
| `catalogs` | `CatalogInfo[]` | yes | Normalised inventory (see end of 3.1). |
| `fetchedAt` | ISO | yes | When the live fetch ran. |
| `createdAt`, `updatedAt` | ISO | yes | Store-maintained. |

### 3.6 `verified_queries`

Question to SQL pairs approved with a thumbs-up, retrieved by lexical similarity into the assistant's prompt.

| Field | Type | Req | Meaning |
|---|---|---|---|
| `id` | uuid | yes | Regenerated each time the same answer is re-approved (the upsert patch overwrites it), so do not treat it as a stable external key. |
| `question` | string | yes | The user message that produced the approved answer, trimmed. |
| `sql` | string | yes | The answer's last successful `run_readonly_sql` statement, trimmed. |
| `datasourceId` | string | no | Datasource when the session's datasets resolved to exactly one; else absent (then the pair matches on any datasource). |
| `entities` | string[] | yes | Entities the answer drew on (the message's `entities`, else `[]`). |
| `sourceSessionId` | string | no | Session the pair came from; absent on a pair from a workflow run's answer. Renamed from `sourceProjectId` (section 6). |
| `sourceRunId` | string | no | Workflow run whose answer the pair came from (1.23.19); then `sourceSessionId` is absent. |
| `sourceMessageAt` | ISO | yes | `at` of the source assistant message. |
| `ownerId` | string | no | Legacy and inert: `local` or absent (section 3.14). |
| `createdAt`, `updatedAt` | ISO | yes | Store-maintained. |

Dedupe key `(sourceSessionId, sourceMessageAt)`, or `sourceRunId` for a pair from a run's answer: saving upserts on it, so re-rating the same message never forks. Thumbs-down deletes all pairs with that key. Exact-match "is this SQL verified" compares normalised SQL text.

### 3.7 `metrics`

Curated, app-owned metric definitions (a lightweight semantic layer).

| Field | Type | Req | Meaning |
|---|---|---|---|
| `id` | uuid | yes | |
| `name` | string | yes | Slug handle, unique across the collection: lowercased, 1..64 chars, regex `^[a-z][a-z0-9_]*$` (e.g. `denial_rate`). |
| `label` | string | yes | Human label (`Denial rate`), trimmed, non-empty. |
| `description` | string | no | Business meaning, caveats, units. Omitted when blank. |
| `entity` | string | yes | Fully-qualified `catalog.schema.table` the expression computes over. |
| `datasourceId` | string | no | |
| `expression` | string | yes | A single SQL aggregation expression; must not contain `;`. |
| `dimensions` | string[] | no | Columns it is meaningfully grouped by; omitted when empty. |
| `sourceVerifiedQueryId` | string | no | Verified query it was promoted from (provenance). |
| `ownerId` | string | no | Legacy and inert: `local` or absent (section 3.14). |
| `createdAt`, `updatedAt` | ISO | yes | Store-maintained. |

An update that omits an optional field removes it from the stored document (`unset`), so no stale description/dimensions survive an edit. Prefilled drafts (`MetricCandidate`: `verifiedQueryId`, `name`, `label`, `entity`, `datasourceId?`, `sql`) are computed from verified queries and never stored.

### 3.8 `eval_runs`

Persisted record of an eval run (the regression suite of any agent with eval sets), started in the app or, since BA-242, from the command line (`source`). Rewritten wholesale (`update` by `jobId` with upsert) after each question lands (after all of its attempts, [agents-evals](../capabilities/agents-evals/spec.md) R210) and at the end, so a crash mid-suite still leaves finished questions. The in-flight copy in process memory is authoritative while a run is running.

| Field | Type | Req | Meaning |
|---|---|---|---|
| `jobId` | uuid | yes | Run id. |
| `agentKey` | string | yes | Agent evaluated (a registry key of an agent with eval sets, [agents.md](agents.md) 8.1); a run stored before 2026-11-12 may carry `rfp`. |
| `datasourceId` | string | yes | Datasource the run was scoped to. |
| `datasets` | string[] | yes | Names of the datasets bound to that datasource at start; for a command-line run, the datasets `EVAL_DATASETS` names (agents-evals R223). |
| `caseIds` | string[] | yes | Ids of the questions the run covers. |
| `status` | enum | yes | `running` \| `completed` \| `failed`. A backend crash leaves `running` on disk (nothing reconciles it). |
| `results` | `AssistantEvalCaseResult[]` | yes | Finished questions in order. |
| `totalCases` | number | yes | |
| `currentQuestion` | string | no | Question being run; removed when the run ends. |
| `currentAttempt` | number | no | The attempt of `currentQuestion` in flight, 1 to `repeats` (agents-evals R210); removed when the run ends. Since BA-242. |
| `error` | string | no | Set when `status = failed`. |
| `startedAt` | ISO | yes | Sort key (desc) for listings. |
| `finishedAt` | ISO | no | Set when the run ends. |
| `setId` | string or `null` | no | The eval set the run's questions belong to; `null` when they span several sets. Absent on runs recorded before ADR-0054. |
| `provider` | string | no | The LLM provider the run used. Absent on older runs. |
| `comparison` | `EvalRegressionSummary` | no | Set when a run completes and a previous completed run with the same agent, `datasourceId` and the same set of datasets (order-insensitive) exists. Absent on older records and when no comparable run exists. |
| `judge` | `{ mode: 'off' \| 'on' \| 'categories'; categories?: string[] }` | no | The run's judge option ([agents-evals](../capabilities/agents-evals/spec.md) R144); `categories` only with mode `categories`, in category-list order. Written on every run since BA-184; absent on older records, which read as `{ mode: 'on' }`. |
| `summary` | `EvalRunSummary` | no | The counts of the finished results (R148), rewritten with the run after every question. Written since BA-184; recomputed from `results` whenever a run is read, so older records get one too. |
| `repeats` | `1` \| `3` \| `5` | no | Attempts per question (agents-evals R209). Written since BA-242; absent on older records, which read as `1`. |
| `arm` | `{ memory: 'none' \| 'mastra' \| 'hindsight-mastra' }` | no | The arm the run measured: its cross-session memory ([agents-evals](../capabilities/agents-evals/spec.md) R231). Since BA-190; absent on older records, which read as `{ memory: 'none' }`. A run is compared only with an earlier run of the same arm (R246). |
| `target` | `'insights-analyst' \| 'query-explainer' \| 'avery-michael-workflow'` | no | The target the questions ran on when the command line's `EVAL_TARGET` named another than their set's own ([agents-evals](../capabilities/agents-evals/spec.md) R252); absent for a run on the set's own target; a run saved before 2026-11-26 may hold `assistant`. A run is compared only with an earlier run on the same target. |
| `model` | string | no | The model the run used, as the saved LLM settings (or the `EVAL_LLM_*` endpoint) name it, with `provider` beside it (`gpt-4o-mini`; ADR-0054, agents-evals R264). Absent on runs recorded before ADR-0054; on BA-9 runs recorded before the branch took ADR-0054 it holds the router id (`openai/gpt-4o-mini`, R219). |
| `usage` | `ModelUsageEntry[]` | no | The sum of the results' `usage`, by agent and model (R219). Written from the start of every run since BA-242, empty until a question finishes; absent on older records, whose tokens are not recorded. |
| `costUsd` | number \| null | no | The sum of the results' cost in US dollars, to six decimals, `0` at the start; `null` when not priced (R221). Since BA-242; absent on older records. |
| `rates` | `Record<string, ModelRate>` | no | The rates, from the price table (4.11), of the models in `usage` that have one, keyed by the model id as in `usage`: the snapshot the run's cost was computed with (R220). Since BA-242. |
| `source` | `app` \| `cli` | no | Where the run was started: the Evals tab or the command line (R223). Since BA-242; absent on older records, which read as `app`. |
| `ownerId` | string | no | Legacy and inert: `local` or absent (section 3.14). |
| `createdAt`, `updatedAt` | ISO | yes | Store-maintained. |

`AssistantEvalCaseResult`: `id` (string, case id), `question` (string), `category` (string, no; the case's category, section 4.9; absent before BA-184 and on a case defined in code, such as every `query-explainer` case), `split` (`dev` \| `held-out`, no; the case's split, `dev` for a case defined in code; R215; absent before BA-242), `scores` (map<string, number 0..1>, per scorer id; empty when the run threw), `checkResults` (`EvalCheckResult[]`), `answer` (string), `toolCalls` (`EvalToolCall[]`), `status` (`passed` \| `failed` \| `not-scored`; R147, over all attempts R211; absent before BA-184), `passed` (boolean; `status` is `passed`, which before BA-184 meant every scorer scored 1), `error` (string, no; agent run failure), `durationMs` (number), `passes` (number, no; the attempts that passed), `runs` (number, no; the attempts, the run's `repeats`), `flaky` (boolean, no; some attempts passed and some failed), `attempts` (`EvalAttempt[]`, no; every attempt in order, only when `runs` is above 1), `usage` (`ModelUsageEntry[]`, no; the sum over its attempts), `costUsd` (number \| null, no; the sum over its attempts, `null` when not priced). `memory` (`EvalMemoryRecord`, no; the memory record of the representative attempt, below; absent under `none` and before BA-190). `passes`, `runs`, `flaky`, `usage` and `costUsd` are written since BA-242. With `runs` above 1, `scores`, `checkResults`, `answer`, `toolCalls`, `error` and `durationMs` are those of the representative attempt: the first failed attempt, else the first (R211).
`EvalAttempt`: `attempt` (number, 1-based), `status`, `passed`, `scores`, `checkResults`, `answer`, `toolCalls`, `error` (no), `durationMs`, as on a result, and `usage` (`ModelUsageEntry[]`) and `costUsd` (number \| null) of that attempt alone, and `memory` (`EvalMemoryRecord`, no; its own record). Its tool calls are truncated as a result's are.
`EvalMemoryRecord` (since BA-190; agents-evals R240, [agents.md](agents.md) 8.3): `{ scope, held, recalled, summary?, recallMs? }`. `scope` (string; `eval-<jobId>-<case id>-<attempt>`), `held` (the items the memory held for the scope after the teach step and its settling, as the port lists them: each `{ kind: 'signal' \| 'index' \| 'summary' \| 'fact' \| 'observation', documentId?, text }`, every copy of a signal's text included), `recalled` (the signals the probe recalled, each `{ documentId, kind: 'verified_query' \| 'correction' \| 'rejection', content }`; empty when none, or when the recall was cut off), `summary` (string, no; the memory's summary as sent in the learned block), `recallMs` (number, no; from the start of the recall to its result or its cut-off, about 2,500 on a cut-off). Present only under a memory arm; the memory checks read it, and an absent record reads as empty.
`ModelUsageEntry`: `agent` (`assistant` \| `sql-fixer` \| `designer` \| `judge` \| `memory`; `assistant` is the agent the run evaluates; `memory` the memory's own model calls under a memory arm: its embeddings, `text-embedding-3-small`, and its summary rewrite on the chat model, R245), `model` (string; the model id without its provider prefix, lower case, `unknown` when the caller could not tell), `inputTokens`, `cachedInputTokens` (part of `inputTokens`), `outputTokens`, `reasoningTokens` (part of `outputTokens`), `calls` (calls that reported tokens), `unreportedCalls` (calls that reported none, whose tokens are unknown), all numbers. A list holds one entry per agent and model, in the order `assistant`, `sql-fixer`, `designer`, `judge`, `memory`. Rules: agents-evals R219 to R221, R245.
`ModelRate`: `inputPerMillionUsd`, `cachedInputPerMillionUsd` (no), `outputPerMillionUsd` (numbers, US dollars per million tokens), `source`, `readOn` (strings, no); as in the price table (4.11).
`EvalCheckResult`: `id`, `description` (string), `score` (number), `passed` (boolean), `reason` (string, no), `status` (`passed` \| `failed` \| `not-scored`; R146; absent before BA-184), `criterion` (string, no; a criterion id of section 4.9, R146).
`EvalRunSummary`: `passed`, `failed`, `notScored`, `flaky` (numbers of questions); `bySplit` (`{ dev: EvalSplitSummary, heldOut: EvalSplitSummary }`); `byCategory` (`{ category, passed, failed, notScored, flaky, total, dev: EvalSplitSummary, heldOut: EvalSplitSummary }[]`, category-list order, then others, `uncategorised` last; the list is the eighteen categories of 4.9 followed by the six memory categories `memory-reuse`, `memory-correction`, `memory-update`, `memory-rejected`, `memory-abstain`, `memory-vs-curated`, agents-evals R236); `byCriterion` (`{ criterion, passed, failed, total }[]`, D, G, I, C, M order, M1 to M3 after C4 (R244), counting scored checks with a criterion over every attempt); `byStep` (`{ step, passed, failed, notScored, brokeAt }[]`, `step` one of `plan`, `analyse`, `validate`, `write`, `visual` in that order; only on a run with workflow step checks, agents-evals R263). `EvalSplitSummary`: `passed`, `failed`, `notScored`, `flaky`, `total` (numbers of questions) and `interval` (`{ low, high }`, numbers from 0 to 1, no; Wilson's 95% interval of `passed` over `passed + failed`, absent when that is 0). Rules: R148, R212, R213. `flaky`, `bySplit` and the split counts per category since BA-242.
**Read-time defaults, no migration (BA-184).** A record saved before BA-184 is not rewritten. When read, a missing `judge` is `{ mode: 'on' }`; a result or check without `status` takes `passed` when its `passed` flag is true, else `failed`; a result without `category` counts under `uncategorised`; and `summary` is computed from `results`. The next save of a running run writes the new fields.
**Read-time defaults, no migration (BA-242).** A record saved before BA-242 is not rewritten either. When read, a missing `repeats` is `1` and a missing `source` is `app`; a result without `split` takes the split of the question bank case with its id (the case index, `backend/src/mastra/evals/eval-case-index.ts`), else `dev`; a result without `runs` is one attempt (`runs` 1, `passes` 1 when its status is `passed`, else 0, `flaky` false) and, like any result without `attempts`, is its own one attempt; a run or result without `usage` has no tokens or cost recorded (agents-evals R218). Its `category` stays as above: the case index fills it only in the loop tools (R224).
**Read-time defaults, no migration (BA-190).** A record saved before BA-190 is not rewritten. When read, a missing `arm` is `{ memory: 'none' }`; a result or attempt without `memory` has no memory record.

**Reading old runs** (monitoring R61): a run without `setId` has the single set of its agent whose cases hold every one of its `caseIds`, and none when no single set does; a run without `model` reads as `Unknown` and is never pooled into pass^3; without `provider`, none. A BA-9 run saved before the branch took main's ADR-0054 has `model` set to the router id (`openai/gpt-4o-mini`) and no `provider`: it is read as it is, so it pools only with runs of that same string.
`EvalToolCall`: `name` (string), `input`, `output` (strings, no; JSON-encoded, each truncated to 2000 chars with a trailing `… (truncated)`), `error` (string, no).
`EvalRegressionSummary`: `previousRunId` (string), `regressions`, `improvements`, `unchanged` (each `{id: string, question: string}[]`); cases present in only one of the two runs are skipped; regression = passed before, fails now; improvement = the reverse.

### 3.9 `ontology_items`

A dataset's ontology: business concepts, how they relate, SQL constraints and standing instructions, injected into the assistant's context (capability [dataset-ontology](../capabilities/dataset-ontology/spec.md), ADR-0036). One document per item. (The table name is `ontology_items`; the store token is `ONTOLOGY_STORE`.) It replaces `knowledge_snippets`, whose rows migration M15 copies (section 6).

| Field | Type | Req | Meaning |
|---|---|---|---|
| `id` | uuid | yes | Kept from the snippet for migrated rows. |
| `dataset` | string or `null` | yes | The owning dataset's **name**; `null` = shared by every dataset. |
| `kind` | enum | yes | `concept` \| `relation` \| `constraint` \| `instruction`. Never changes after create. |
| `name` | string | yes | The concept or term, the constraint's or instruction's label. For a relation, a label only. Trimmed, non-empty. |
| `description` | string | yes | `""` when not given. A concept's definition, an instruction's text (both required, non-empty), a constraint's "when to apply it", a relation's note. |
| `enabled` | boolean | yes | Only enabled items are injected. Default `true` on user create; mined items are created `false`. |
| `source` | enum | yes | `user` \| `mined`; never changes. |
| `synonyms` | string[] | no | Concept only. Trimmed, blanks dropped; omitted when empty. |
| `mappings` | `ConceptMapping[]` | no | Concept only. Each `{entity: string, column?: string, expression?: string}`; `entity` is a fully-qualified `catalog.schema.table` and must be an entity of the item's dataset (any entity for a shared item). Omitted when empty. |
| `predicate` | string | constraint | Constraint only: the SQL predicate. Required, non-empty. |
| `conceptId` | string | no | Constraint only: the concept the predicate is about (`ontology_items.id`). |
| `entities` | string[] | no | Constraint and instruction only: fully-qualified bindings; omitted when empty. |
| `from` | string | relation | Relation only: the concept id it starts at. |
| `type` | enum | relation | `is-a` \| `part-of` \| `has-many` \| `related-to` \| `measured-by`. |
| `to` | string | relation | The concept id it points at; absent for `measured-by`. |
| `metricId` | string | measured-by | `metrics.id`; present only for `measured-by`. |
| `ownerId` | string | no | Legacy and inert: `local` or absent (section 3.14). |
| `createdAt`, `updatedAt` | ISO | yes | Both set by the service at insert, then store-maintained. |

Fields that do not belong to the item's kind are dropped on create and update. `from` and `to` name concepts of the same dataset or shared concepts.

Items the removed ontology bootstrap created (until 2026-11-26) are `{source: "mined", enabled: false, dataset: <dataset name>}`; they stay stored and reviewable, and nothing creates a new one ([agents.md](agents.md) 2.5).

`KnowledgeUse` (embedded in messages, not a collection; the name is kept): `id`, `kind` (`term` for a concept, `default_filter` for a constraint, `instruction`, `relation`), `title` (the item's `name`), `body` (exactly as it appeared in the block: the description for a concept or instruction, the predicate for a constraint, `"<from name> <type> <to name or metric label>"` for a relation), `datasetId` (string, no; the item's `dataset`, absent for a shared item). Context assembly: enabled items whose `dataset` is `null` or among the session's datasets, ordered dataset items before shared then `updatedAt` desc, accumulated into a 7,000-character block (2,000 until 2026-10-21) until the next line would not fit; only those that fit are recorded as `knowledge`. A relation whose endpoint no longer resolves is skipped.

### 3.10 `agents` — user agents

User-built agents: a stored configuration that runs on Elena (`insights-lead`, [agents.md](agents.md) 2.23), with a working draft and an optional published (Live) version. Built-in agents are not stored here. Rules: [../capabilities/agents-evals/spec.md](../capabilities/agents-evals/spec.md) (R43-R52); decisions: ADR-0008 and ADR-0059 in [architecture.md](architecture.md).

| Field | Type | Req | Meaning |
|---|---|---|---|
| `id` | uuid | yes | |
| `draft` | `AgentConfig` | yes | The working copy. Always present. |
| `live` | `AgentConfig` | no | The published copy. Absent until the first publish. |
| `publishedAt` | ISO | no | Set at each publish. |
| `pinned` | boolean | yes | `false` on create. |
| `liveSkills` | `SkillCopy[]` | no | Copies of the skills the Live version names, taken at each publish, in the order of `live.skills`: `{ id, name, description, body, files }` as in 3.10.1. A Live agent runs on these copies, never on the current skills (ADR-0022). Keeps only the ids that still have a skill to copy, so it is `[]` after a republish that drops every skill. Absent until a publish whose Live version names a skill. |
| `ownerId` | string | no | Legacy and inert: `local` or absent (section 3.14). |
| `createdAt`, `updatedAt` | ISO | yes | Store-maintained. |

`AgentConfig` (embedded, not a collection):

| Field | Type | Req | Meaning |
|---|---|---|---|
| `name` | string | yes | Trimmed, 1 to 64 characters, unique among the user agents (case-insensitive). |
| `role` | string | no | The agent's job title (shown under its name; "persona" role, [agents.md](agents.md) 1.1): trimmed, at most 64 characters, omitted when blank. Part of the draft-versus-Live comparison (unpublished changes). Absent in agents saved before it. |
| `domain` | enum | no | The agent's specialty, which section of the Agent Hub it sits in: `data-foundations`, `analysis`, `sql`, `storytelling` or `quality`. Never `general`: General, an unknown value or none is stored as no field, and the API answers `general`. Part of the draft-versus-Live comparison (unpublished changes). Optional, so no migration: agents saved before it have none. |
| `description` | string | yes | Up to 280 characters; may be empty. |
| `instructions` | string | yes | Up to 4,000 characters; may be empty. Stored as written, with links `[[skill:<name>]]` and `[[tool:<name>]]` (R81 of the agents spec; resolved to plain mentions only when the model sees them, [agents.md](agents.md) 4.1). |
| `datasets` | string[] | yes | Dataset **names**; de-duplicated. At least one to publish. |
| `starterQuestions` | string[] | yes | Up to 5, each up to 200 characters; blank ones dropped, de-duplicated. |
| `model` | string | no | A model or deployment name of the configured provider. |
| `reasoningEffort` | enum | no | `low` \| `medium` \| `high`. |
| `skills` | string[] | no | Ids of the in-app skills (3.10.1) that `instructions` link (links to built-in on-demand skills are ignored: they are not stored and not counted), at most 10, de-duplicated, in the order of the links. **Derived from the links on every create and draft save** (ADR-0024); the request's own list is ignored. Absent means none. |
| `tools` | string[] | no | The optional tool groups the agent's `instructions` link directly: any of `sample_rows` and `ask_clarification` (`OPTIONAL_AGENT_TOOLS`), de-duplicated and stored in that order. A stored `visuals` (a draft saved before 2026-11-26, ADR-0059) is ignored and dropped on the next save (`RETIRED_AGENT_TOOLS`). **Derived from the links on every create and draft save** (ADR-0024); the request's own list is ignored. Absent means both (a draft saved before links); an empty list means none. The tools an agent gets at call time are this list plus the optional tools its linked skills' bodies link ([agents.md](agents.md) 2.23); that union is not stored. `describe_entity`, `explore_result`, `list_entities` and `run_readonly_sql` are always given and never listed (`ALWAYS_ON_TOOLS`, [agents.md](agents.md) 2.23). No migration: a document without the field keeps every tool (ADR-0022); the editor adds links for it when opened (R85). |

Saving a draft replaces the whole `draft` object. Publishing sets `live` to a copy of `draft`. "Unpublished changes" is derived (`live` exists and differs from `draft`), not stored. When comparing, an absent `tools` list counts as both optional tools, and an absent `skills` list as an empty one. The agent also has unpublished changes when a skill its draft names differs (name, description, body or files) from its copy in `liveSkills`, or has no copy there.

Deleting a skill, or renaming it, is refused while the `draft` of any agent links it by name (`"<name>" is linked by <agent names>. Unlink it first.`), so a draft's `skills` never holds an id without a skill. `live.skills` and `liveSkills` are untouched either way, so Live agents keep the copy they run on.


### 3.10.1 `skills` — in-app skills

Skills a user writes in the app and assigns to their agents (ADR-0022). They are text only and never run. Rules: [../capabilities/agents-evals/spec.md](../capabilities/agents-evals/spec.md) R68-R74; how an agent's session reads them: [agents.md](agents.md) 7.3.

| Field | Type | Req | Meaning |
|---|---|---|---|
| `id` | uuid | yes | |
| `name` | string | yes | Lowercase letters, digits and single hyphens (`^[a-z0-9]+(-[a-z0-9]+)*$`), at most 64 characters. Unique among the skills, and never the name of a built-in skill. |
| `description` | string | yes | Starts with `Use when`; at most 300 characters. It is the skill's catalog entry, the text the model decides by. |
| `body` | string | yes | Not empty; at most 20,000 characters. May link tools with `[[tool:<name>]]`, never skills (ADR-0024); nothing extra is stored, the tools a skill links are read from its body. |
| `files` | `{ path, content }[]` | yes | Reference files, at most 10. `path` is `references/<file name>`, the file name matching `^[A-Za-z0-9][A-Za-z0-9._-]*$` and at most 100 characters; paths are unique. `content` is at most 20,000 characters. Every `references/…` path the body names is one of them. May be empty. |
| `ownerId` | string | yes | Always `local`; inert (3.14). |
| `createdAt`, `updatedAt` | ISO | yes | Store-maintained. |

`SkillCopy` (embedded in `agents.liveSkills`, not a collection) is `{ id, name, description, body, files }`, the skill as it was when the agent was published.

### 3.10.2 `skill_overrides` — built-in skills edited in the app

One document per overridden built-in skill, (ADR-0023). Rules: [../capabilities/agents-evals/spec.md](../capabilities/agents-evals/spec.md) R75-R80; resolution: [agents.md](agents.md) 7.3.

| Field | Type | Req | Meaning |
|---|---|---|---|
| `name` | string | yes | The built-in skill's name; the identity. An override of a name that is no longer built in is ignored. |
| `description` | string | yes | Starts with `Use when`; at most 300 characters. |
| `body` | string | yes | Not empty; at most 20,000 characters. |
| `files` | `{ path, content }[]` | yes | Exactly the built-in's `phases/` and `reference/` files, same paths, each `content` at most 20,000 characters and with the same `{{placeholders}}` as the built-in's file; stored in the built-in's file order. |
| `baseHash` | string | yes | SHA-256 (hex) of the built-in it was saved against: of `JSON.stringify([description, body, [[path, content], …]])`, the files sorted by path. A different hash for the shipped built-in means the built-in changed since. |
| `updatedBy` | string | yes | Always `local` (the built-in super admin; kept for documents stored earlier). |
| `createdAt`, `updatedAt` | ISO | yes | Store-maintained. |

### 3.10.3 `agent_prompt_overrides` — built-in agents' system prompts edited in the app

One document per built-in agent whose system prompt was edited, (ADR-0026). Rules: [../capabilities/agents-evals/spec.md](../capabilities/agents-evals/spec.md) R97-R104; resolution: [agents.md](agents.md) 1.1 and 2.2-2.6.

| Field | Type | Req | Meaning |
|---|---|---|---|
| `key` | string | yes | The built-in agent's registry key (`sql-fixer`, `assistant-eval-judge`, `insights-analyst`, `insights-lead`, …); the identity. An override of a key that is no longer built in is ignored: the keys of the removed agents `assistant`, `visualization` and `sql-verifier` (2026-11-26, ADR-0059) and every earlier removed key stay in the store as **orphaned keys** that nothing reads (3.10.3). |
| `prompt` | string | yes | Not empty; at most 20,000 characters. For Michael and Elena it is the editable text, without the generated `## Tools` section ([agents.md](agents.md) 2.11, 2.23). A stored override for the removed key `rfp` is ignored. |
| `baseHash` | string | yes | SHA-256 (hex) of the shipped editable text the override was saved against. A different hash for the shipped text means the built-in changed since. |
| `updatedBy` | string | yes | Always `local` (the built-in super admin; kept for documents stored earlier). |
| `createdAt`, `updatedAt` | ISO | yes | Store-maintained. |

### 3.11 Deep-analysis jobs (removed 2026-11-12)

Removed with ADR-0042: no deep-analysis job exists. The report files and the assistant messages carrying `report` that old sessions and runs hold stay in place (3.4.1, 4.5).

### 3.12 Other non-persisted data

- REST datasource queries are executed by materialising the referenced endpoints into a throwaway in-memory SQLite database per call; nothing of it is written to disk.
- Eval runs also keep an in-memory map for in-flight runs (section 3.8 is the durable copy).
- **Preview sessions** (agents-evals R60, R61) no longer exist (1.23.27: `POST /sessions { preview }` is removed; the agent editor's preview is a draft run, whose host is a run host, 3.16). At start-up the backend still deletes every `session-preview-*` workspace and its memory thread that an earlier version left. No stored shape changed: the `sessions` collection and its documents stay on disk as past chats.
- **Run hosts** ([agents.md](agents.md) 5.14) live only in the backend's memory while their run's agent turn runs: a `SessionDoc`-shaped object with `id` `run-<run id>` and `run: true`, never written to `sessions`. Its memory thread (id `run-<run id>`) is deleted when the turn ends; its workspace `workspaces/session-run-<run id>/` belongs to the stored run (3.16) and is never swept with the previews'.

### 3.13 Relationships and referential rules

| From | Field | To | Rule |
|---|---|---|---|
| `datasets` | `datasourceId` | `connections.id` | By value, no cascade. Deleting a datasource leaves its datasets (they then fail at use). |
| `sessions` | `datasets[]` | `datasets.name` | By name. Deleting or renaming a dataset leaves sessions pointing at a missing name. |
| `ontology_items` | `dataset` | `datasets.name` | By name. `null` = shared by every dataset. Deleting a dataset deletes the items whose `dataset` is that name (shared items stay). Saving a dataset under a new name starts an empty ontology. |
| `ontology_items` (relation) | `from`, `to` | `ontology_items.id` (concepts) | By value. Deleting a concept deletes the relations that name it in `from` or `to`. |
| `ontology_items` (relation) | `metricId` | `metrics.id` | By value, may dangle (the relation is then skipped in the block and in `KnowledgeUse`). |
| `ontology_items` (constraint) | `conceptId` | `ontology_items.id` (a concept) | By value. Deleting the concept clears `conceptId` on the constraints that name it. |
| `datasource_inventories` | `id` | `connections.id` | 1:1; deleted explicitly with the datasource. |
| `verified_queries` | `sourceSessionId`+`sourceMessageAt`, or `sourceRunId` | `sessions.id` + message `at`, or `workflow_runs.id` | No cascade on session or run deletion; removed explicitly on thumbs-down. |
| `metrics` | `datasourceId`, `sourceVerifiedQueryId` | `connections.id`, `verified_queries.id` | Provenance only, may dangle (a verified query id also rotates on re-approval). |
| `eval_runs` | `datasourceId`, `datasets[]` | `connections.id`, `datasets.name` | Scope snapshot, may dangle. |
| `agents` | `draft.datasets[]`, `live.datasets[]` | `datasets.name` | By name, no cascade. May dangle; the hub flags the agent as having a missing dataset. |
| `sessions` | `agentId` | `agents.id` | By value, no cascade. Deleting the agent leaves the session pointing at a missing id; it is shown with `agentName` (past-chats R59); no new turn runs on a stored session. |
| `sessions` | `workflowId` (or derived from `agentKey`) | a workflow of the catalogue ([agents.md](agents.md) 5.12) | By id, derived, never a collection: workflows are defined in code. A stored `seq-text-demo` or `deep-analysis` id no longer resolves and the session reads as a plain Assistant session (past-chats R59, R65). A stored `answer-business-question` or `orchestrated-answer` id (removed 2026-11-23) is read as stored: the session's `workflowRef` keeps the removed workflow's name and links to no workflow page (workflows R48). |
| `sessions[].visualizations[]` | `id`, `path` | `workspaces/session-<id>/visuals/<id>/` | Files under the session workspace; both removed with the session. |
| `sessions[].messages[]` | `visual.visualId`, `report.jobId` | visual id / report file | By value. |
| session | `id` | agent memory thread id and resource id; workspace `session-<id>` | See section 5. |
| `workflow_runs` | `workflowId` | a workflow of the catalogue ([agents.md](agents.md) 5.12) | By id, may dangle: a run of a removed workflow (`agent:*`, `seq-text-demo`, `deep-analysis`) keeps `workflowId` and `workflowName` and is a legacy run: listed, readable and deletable, with no Run again or follow-up (workflows R23). |
| `workflow_runs` | `datasets[]`, `agentId` | `datasets.name`, `agents.id` | By value, no cascade, may dangle. |
| `workflow_runs` | `conversationId` | `workflow_runs.id` (the conversation's first run) | By value. Deleting the first run leaves the later ones sharing the id; archive (api.md 159) finds a conversation by it. |
| `workflow_runs` | `context.fromRunId` | `workflow_runs.id` | By value. Deleting the earlier run leaves it dangling; it is read only when the later run starts. |
| `workflow_runs` | `id` | workspace `session-run-<id>`; memory threads of resource `run-<id>` (`run-<id>` and `run-<id>:<agent key>`); node chats' threads `run-<id>-node-<step id>` | The workspace and every thread are deleted with the run (api.md 122); since 2026-11-15 the threads outlive the run's turn (section 5). |
| `workflow_run_node_chats` | `runId`, `stepId` | `workflow_runs.id`, a step id of that run | Deleted with the run (api.md 122), by the runs service: the one cascade between collections. `stepId` is by value. |

---

### 3.14 Ownership (legacy `ownerId`)

The app is single-user (ADR-0030): one built-in super admin, id `local`, is always the caller, so nothing is scoped, filtered or checked by owner.

- `ownerId` stays on the documents of `sessions`, `verified_queries`, `metrics`, `eval_runs`, `ontology_items`, `agents`, `skills` and `workflow_runs` as an **inert legacy attribute**. Its only value is `local`: M14 (section 6) sets it on every existing document, and new documents are stamped `local` when created. No reader filters by it and no write depends on it.
- A document with no `ownerId` (written by code that predates the stamp) is read exactly like one with `local`.
- **Uniqueness** that was per owner (agent names, skill names, metric names, the verified-query key `(sourceSessionId, sourceMessageAt)`) is now unique across the collection; M14 renames clashing skills (`-2`, `-3`, …).
- No identity or access data is stored: the tables `users`, `groups`, `group_members`, `role_assignments`, `group_role_mappings`, `auth_sessions` and `activity_events` of earlier versions are dropped by M14.

### 3.15 `readiness_reports` (removed 2026-11-26)

*Removed 2026-11-26.* The collection of stored data-readiness assessments went with the Data Readiness Agent, Assess Data Readiness and the `data-readiness` module ([workflows](../capabilities/workflows/spec.md) R50): the table is dropped at start-up with the other removed collections (M17, `dropRemovedCollections`) and nothing reads it afterwards. The section number is kept so the numbering stays stable. `readiness_reports` **stays dropped**: Dana's assessments are a new collection, `readiness_assessments` (3.21), with a different shape, and nothing reads or migrates the old table.

### 3.16 `workflow_runs` — workflow runs

One document per run of a workflow on an input ([workflows](../capabilities/workflows/spec.md) R18-R20, ADR-0041; since 1.23.14): every run of 118 and 119 ([api.md](api.md)), a code-only workflow's (`seq-text-demo`) as well as an agent workflow's. It is inserted as `queued` when 119 accepts it (before the stream's `run` event; ADR-0057), becomes `running` when a slot is free and it starts, its `steps` updated at each step change while it runs (a step starts, ends, fails or waits: the steps so far, the running one and its tool calls included; at most one such write in flight per run, a newer state replacing a queued one, a failed write logged and never failing the run), and updated when it ends, that write landing after every step write; a run that waits for the user is updated to `suspended` when it starts waiting, to `running` when it is answered (api.md 138) and again when it ends (ADR-0043); nothing else writes it. Deleted only by `DELETE /workflow-runs/:id` (api.md 122), which also deletes the run's workspace. No retention limit. Additive collection, no migration (section 6).

A **draft run** (Try it, api.md 129) is never a document here and is not stored data: its finished run is held only in the backend's memory (`HeldDraftRuns` in `modules/workflows/held-draft-runs.ts`), for 30 minutes from its end and at most 20 of them, the oldest dropped first, so the query inspector (api.md 139-143) can write its evidence to that copy. A restart forgets it (since 1.25.9).

| Field | Type | Req | Meaning |
|---|---|---|---|
| `id` | uuid | yes | The run id. The run host is `run-<id>` and the workspace `workspaces/session-run-<id>/` (4.1). |
| `workflowId` | string | yes | The workflow: `orchestrated-answer-michael` or another catalogue id, or on a legacy run the id of a removed workflow (`seq-text-demo`, `deep-analysis`, `agent:<key or id>`; [agents.md](agents.md) 5.12). A run of `answer-business-question`, `orchestrated-answer` (removed 2026-11-23), `recreate-dashboard`, `map-dashboard-data` or `review-website` (removed 2026-11-26) is deleted at start-up, M18. |
| `workflowName` | string | yes | Its name when the run started, so a deleted user agent's run still names it. |
| `contractHash` | string | no | The workflow's data-contract hash when the run started (12 hex; api.md 117, [agents.md](agents.md) 5.12). Written on insert. Runs stored before 2026-11-13 lack it; readers treat it as absent, no migration. |
| `input` | object | yes | The checked input (api.md 118: declared fields only, defaults filled), as `Record<string, string \| number \| boolean \| string[]>`. An `image` field holds the path of the file in the run's workspace (`inputs/<field name>.<png\|jpg\|webp>`), never the image; an `images` field holds the list of paths `inputs/images/<n>.<png\|jpg\|webp>` (`n` from 1, in the order attached), never the bytes (workflows R35). Since 2026-11-26 no built-in workflow declares an image field; runs stored before keep theirs, served by api.md 151. |
| `context` | `{ fromRunId: string }` | no | The earlier run whose question and answer the agent was given (api.md 3.6). A stored run of the removed ask-one-agent follow-up (workflows R40) could carry `askStep`; such runs belonged to `answer-business-question` and were deleted by M18. |
| `conversationId` | string | no | A run of Answer a Business Question (Avery + Michael) or of `agent:insights-lead` only (workflows R45; ADR-0058, agents.md 5.14): the id of the conversation with Avery or Elena the run belongs to, the id of its first run. Set on insert: a run with no `context.fromRunId` gets its own `id`, a follow-up its earlier run's `conversationId` (else that run's `id`). Absent on every other run. |
| `archivedAt` | ISO | no | When the run's conversation (with Avery or Elena) was archived (api.md 159): set on every run of the conversation (a run with no `conversationId` alone), removed by 160. An archived run is hidden from the run history (api.md 120) and read-only. |
| `status` | `queued` \| `running` \| `suspended` \| `success` \| `failed` \| `stopped` | yes | `queued` from the insert until a slot is free (the run holds no steps), and again after a restart cut it off (ADR-0057); `running` until it ends; `suspended` while it waits for the user's answer (api.md 138, ADR-0043). |
| `waitingFor` | `{ stepId, title, question, options: string[], since, expiresAt, expired?: true }` (api.md 3.6) | no | A `suspended` run: the waiting step (`orchestrate`, Avery's question), its title, its clarifying question and options, when it started waiting and when it stops being answerable (30 minutes later). Removed when the run is answered; kept with `expired: true` on a run that could no longer be answered (it expired, or the app restarted), which is then `stopped`. Runs stored before 2026-11-13 have none; no migration. |
| `steps` | `{ id, title, status, attempt?, input?, inputTruncated?, output?, outputTruncated?, error?, startedAt?, endedAt?, toolCalls?, story? }[]` (api.md 3.6 `WorkflowRunStep`; `story` is the step's `StepStory`, told as it ends or is skipped; runs stored before it get it told on read, never written back, no migration) | yes | `[]` when it starts; while running, the steps that ran or run, in workflow order, the running one `running`; at the end every step in workflow order with `success`, `failed`, `skipped` or `stopped`; while `suspended`, only the steps that ran, the waiting one `suspended`. A step inside a loop (api.md 117 `edges`) has one entry per attempt, in attempt order right after one another, each with `attempt` (1, 2); `attempt` is absent on every other step and on a skipped one, and the same step id can therefore appear twice. Runs stored before 2026-11-13 have neither and one entry per step; readers treat `attempt` as absent, no migration. `input` is what the step received and `output` its output, each when its JSON is at most 20 000 characters, else `inputTruncated: true` / `outputTruncated: true`. `startedAt` and `endedAt` are ISO times (none on a skipped step). `toolCalls` (`{ tool, input?, rowCount?, error?, durationMs? }[]`, at most 50, `input` at most 2 000 characters) are an agent step's calls from its agent turn. Runs stored before these fields existed (the n8n-style workflow page) lack `input`, the times and `toolCalls`; readers treat them as absent, no migration. |
| `output` | object | no | The workflow's final output (success only). |
| `error` | string | no | Why it failed (`failed` only), e.g. the model's error, `The app stopped before the run finished` (a run cut off a third time), the refusal when a queued run cannot be prepared (its dataset or workflow is gone), or a step's `Contract violation in <Step title>[ (input)]: <path> <message>` (api.md 3.6). |
| `question` | string | no | The user message the agent received, trimmed (a legacy `deep-analysis` run: its `question` input). Its presence marks a run with a run host (and a workspace). |
| `answer` | `ChatMessage` (3.4.1) | no | The assistant message the turn persisted on the host, with the same shape as a session's, so one renderer serves runs and past chats. Absent when the turn stopped or failed before answering. A legacy `deep-analysis` run: the executive summary, with `report` (3.4.1). |
| `datasets` | string[] | yes | The datasets the run worked over (`[]` for a code-only run, and while running). |
| `agentKey` / `agentId`, `agentName` | string | no | The agent its agent step ran, as on a session (3.4). |
| `rfpId` | uuid | no | Legacy (removed 2026-11-12): older runs may still carry it; nothing writes it and it is ignored. |
| `panelItems` | `PanelItem[]` (3.4.4) | no | The host's panel items when the run ended (a legacy `deep-analysis` run: one file item, id `deep-analysis-report`, its report). |
| `visualizations` | `SessionVisualization[]` (3.4.3) | no | Agent runs: the visuals the turn made, under the run's workspace. |
| `events` | `ChatMessage[]` (3.4.1) | no | Agent runs: the cards of the visual actions taken after the run (created, updated, reverted), each an assistant message carrying `visual`, oldest first (api.md 130-132). The run-backed host places them after `answer`. |
| `workflowState` | `WorkflowState` (3.4.4) | no | Agent runs: the agent's saved phases. |
| `ownerId` | `local` | no | Legacy and inert (3.14), stamped on insert. |
| `queuedAt` | ISO | no | When 119 accepted the run (ADR-0057); orders the queue, oldest first. Runs stored before it lack it; no migration. |
| `attempts` | number | no | How many times the run has started: 1 on its first start, up to `RUN_MAX_ATTEMPTS` (3). Absent while the run never started and on legacy runs. Run-level, distinct from a step's `attempt` (api.md 3.6). |
| `startedAt` | ISO | yes | Written at insert (= `queuedAt`) and set again each time the run starts; orders the history (newest first). |
| `finishedAt` | ISO | no | When it ended. |
| `createdAt`, `updatedAt` | ISO | yes | Store-maintained. |

The wire `WorkflowRun` ([api.md](api.md) 3.6, 121) is this document plus, for an agent run, the derived `panelItems`, `workflow` view and `agent`, computed on every read as a session's are (api.md 2.1); they are never stored.

**Start-up recovery (ADR-0057).** When the backend starts, a run still `running` was cut off when the app stopped. With `attempts` below `RUN_MAX_ATTEMPTS` (3) it becomes `queued` again: `steps` `[]`, `output`, `error` and `answer` removed, its memory resource `run-<id>` deleted (the threads only), its workspace inputs kept; it starts again from scratch. With `attempts` at 3 or more it becomes `failed` with `error` `The app stopped before the run finished` and `finishedAt` the start-up time, its finished steps kept as stored and any step still `running`, or stored `suspended` by a step-change write before the run was stored `suspended`, becomes `failed` with the same error; its workspace and memory threads are kept (section 5). A run still `queued` stays `queued`. Once the whole app is up, the queued runs are dispatched oldest `queuedAt` first. A run still `suspended` can no longer be answered (its turn lived in memory, ADR-0043): it becomes `stopped` with `waitingFor.expired: true`, its waiting step `stopped`, `finishedAt` the start-up time, and its memory threads are kept; every suspended snapshot row left in Mastra's `mastra_workflow_snapshot` table is deleted whatever its workflow name, the rows of nested workflows (stored under their own id) included; a row or page that fails is logged and the rest still go. A `workspaces/session-run-*` directory with no run document is deleted with its memory thread.

**Suspended runs (ADR-0043).** A run waiting for an answer is held in the backend's memory (its run host, its step tracker and its turn's suspended Mastra workflow run) for 30 minutes; Mastra keeps the workflow run's snapshot in `mastra.sqlite` (`mastra_workflow_snapshot`) only while it is suspended (`shouldPersistSnapshot` on the `suspended` status), and the backend deletes it, and the rows of the nested workflows on the suspended path (one per nested workflow id, under the same run id), once the run ends, expires or is deleted. Nothing of the turn's runtime is in the snapshot (the run's RequestContext holds functions only). An expired run is stored as after a restart.

> Implementation note: `modules/workflows/repositories/workflow-runs.repository.ts` (`WorkflowRunsRepository`, token `WORKFLOW_RUNS_STORE`); the shape, the summary, the title rule and the run-backed host are framework-free in `workflow-run-steps.ts`; the recovery is `WorkflowRunsService.onModuleInit`, and the dispatch of the queued runs is its `onApplicationBootstrap`.

### 3.17 `workflow_run_node_chats` — node chats

One document per stored run and agent step that someone chatted with ([workflows](../capabilities/workflows/spec.md) R25; [api.md](api.md) 136, 137; since 2026-11-12). Inserted with the chat's first message, its `messages` replaced on each later one: the user message when a turn starts, the assistant message when it ends. Deleted with its run (api.md 122); nothing else deletes it. The run document is never written by a node chat. No retention limit. Additive collection, no migration (section 6).

| Field | Type | Req | Meaning |
|---|---|---|---|
| `id` | uuid | yes | The chat's id. |
| `runId` | uuid | yes | The run (`workflow_runs.id`). |
| `stepId` | string | yes | The agent step of the run's workflow, e.g. `orchestrate`. |
| `messages` | `NodeChatMessage[]` | yes | Oldest first: `{ id: uuid; role: 'user' \| 'assistant'; content: string; toolCalls?: WorkflowRunToolCall[]; stopped?: true; error?: string; createdAt: ISO }` (api.md 136). `toolCalls` are an assistant turn's calls, shaped as a run step's (3.16); `stopped` marks a stopped turn (its `content` is what came), `error` a failed one. |
| `createdAt`, `updatedAt` | ISO | yes | Store-maintained. |

No `ownerId`: the collection is newer than ownership (3.14).

> Implementation note: `modules/workflows/repositories/workflow-node-chats.repository.ts` (`WorkflowNodeChatsRepository`, token `WORKFLOW_RUN_NODE_CHATS_STORE`); the message shape and the context block are framework-free in `node-chat-context.ts`.

### 3.18 `artifacts` — saved artifacts

One document per artifact ([workflows](../capabilities/workflows/spec.md) R33; [api.md](api.md) 144-148; since 2026-11-15). Until 2026-11-26 also inserted by the Save dashboard step of a Dashboard Image to Artifact run (workflows R49), whose artifacts stay; only `name` changes afterwards (147), and a dashboard built by Clara gains a version for each turn of its conversation that changes it (`versions`, below).

| Field | Type | Req | Meaning |
|---|---|---|---|
| `id` | uuid | yes | The artifact's id: what a run's `artifact` input names. |
| `kind` | `dashboard` | yes | The kind of context it holds. |
| `name` | string | yes | 1 to 80 characters; by default the dashboard's title. |
| `description` | string | yes | The blueprint's summary (may be empty). |
| `blueprint` | `DashboardBlueprint` ([agents.md](agents.md) 5.17) | yes | The dashboard as data, checked against the blueprint's schema when stored. It holds no mapping. |
| `image` | `{ file: string; mediaType: string }` | no | The image a Dashboard Image to Artifact run read the dashboard from (no new one is written since 2026-11-26): the file `<app data dir>/artifacts/<file>` (`<id>.png`, `.jpg` or `.webp`), written before the document and deleted with it. Absent on an artifact of Avery's conversation, or when the file could not be written. |
| `source` | `{ runId: string; workflowId: string }` | no | The run it was saved from (a dashboard built by Clara: the run that created version 1). By value: it may dangle once the run is deleted. |
| `currentVersion` | number | no | The version the artifact is at (since 2026-11-22). Absent on a document saved before versions: it reads as 1. |
| `savedVersions` | `number[]` | no | The versions saved to Artifacts (since 2026-11-22; api.md 166), in the order they were saved. **Draft rule:** a document with `versions` and an empty or absent `savedVersions` is a **draft**: it is not listed (api.md 144) and none of its versions downloads (165). A version is **saved** when the document has no `versions` (a legacy document, or one a Dashboard Image to Artifact run saved) or `savedVersions` includes it. Clara's `createDashboard` writes `savedVersions: []` and `addDashboardVersion` leaves it unchanged, so a later version is a draft until saved. |
| `versions` | `ArtifactVersion[]` | no | Oldest first (since 2026-11-22; below). Absent on a document saved before versions and on one a Dashboard Image to Artifact run saved (removed 2026-11-26): it reads as one synthetic version 1 made from the top-level `blueprint`, with no query and no rows. |
| `createdAt`, `updatedAt` | ISO | yes | Store-maintained. |

`ArtifactVersion` (workflows R33; agents.md 5.22, ADR-0055): `{ version: number (1, 2, …); blueprint: DashboardBlueprint; query?: { sql: string; datasourceId: string; rationale?: string }; columns?: string[]; rowCount?: number; dataFile?: string; instruction?: string; source?: { runId: string; workflowId: string }; createdAt: ISO }`. A version built by Clara has `query`, `columns`, `rowCount` and `dataFile`; a legacy or imaged one has none of them. `instruction` is Avery's brief that made the version. A version is never changed after it is written; the top-level `blueprint` is always the **current** version's, so the artifact summaries and Consumption Gap Analysis keep reading it.

**Rows file.** The rows of a live version are not in the document store: they are the file `<app data dir>/artifacts/<id>/v<N>/rows.json` (`dataFile`: `artifacts/<id>/v<N>/rows.json`), `{ "columns": string[], "rows": object[] }`, at most 5,000 rows and 2,000,000 characters (agents.md 3.17), numbers as numbers, dates as ISO strings, written before the document that names it. A version whose file cannot be read is `dataMissing` (api.md 145). Deleting the artifact removes the folder `artifacts/<id>/` with every version's file.

**No migration.** `currentVersion`, `versions` and `savedVersions` are optional: a document stored before them needs no change and reads as above. Clara's dashboards are always created with `versions` (version 1 first), so a legacy document never gains one. A document with no `versions` is saved; **a Clara dashboard created before `savedVersions` existed has `versions` and no saved list, so it reads as a draft** until the user saves it.

No `ownerId`: the collection is newer than ownership (3.14). Nothing refers to an artifact by a stored key: a run that used one keeps the blueprint in its own `output`, and its `input.artifact` id may dangle.

> Implementation note: `modules/artifacts/repositories/artifacts.repository.ts` (`ArtifactsRepository`, token `ARTIFACTS_STORE`); `ArtifactsService` deletes the image file (its `create` went with Dashboard Image to Artifact).

### 3.19 `site_signins` (removed 2026-11-26)

*Removed 2026-11-26.* The collection of saved website sign-ins went with Review a Website and the site-review module ([workflows](../capabilities/workflows/spec.md) R49): the table is dropped at start-up with the other removed collections (M17, `dropRemovedCollections`) and nothing reads it afterwards. The section number is kept so the numbering stays stable.

### 3.20 `conversation_exports` — conversation exports

One document per export of a conversation with Avery (since 2026-11-23; [agents.md](agents.md) 3.18, workflows R45, ADR-0056). Written once, by the turn of Avery's run whose `export_conversation` call made the files; never updated. The run's answer carries the same export, without its paths, as `ChatMessage.export` (3.4.1). [api.md](api.md) 167 reads it to serve a file.

| Field | Type | Req | Meaning |
|---|---|---|---|
| `id` | uuid | yes | The export's id; also its folder `exports/<id>/` in the app data dir (1.2). |
| `conversationId` | string | yes | The conversation it exports (3.16 `conversationId`). |
| `runId` | string | yes | The run whose turn made it: its answer carries it. The export holds the conversation's ended runs with an answer that started before this one. |
| `title` | string | yes | Avery's title for the files (3 to 90 characters). |
| `files` | object[] | yes | One per format made, `pdf` first: `{format: "pdf" \| "pptx", fileName: string, bytes: number, pages?: number, slides?: number, path: string}`. `fileName` is the slug of the title (`dashboardSlug`, at most 64 characters, `conversation` when nothing is left) with its extension; `path` is `exports/<id>/<fileName>`, relative to the app data dir; `pages` (PDF) and `slides` (PowerPoint) are counted from the file made. |
| `createdAt` | ISO | yes | When it was made. |

No `ownerId` (3.14). Nothing lists, renames or deletes exports yet: the documents and their files stay.

> Implementation note: `modules/conversation-export/conversation-exports.repository.ts` (`ConversationExportsRepository`, token `CONVERSATION_EXPORTS_STORE`); `ConversationExportService` writes the files.

### 3.21 `readiness_assessments` — data-readiness assessments

One document per call of Dana's `assess_readiness` tool (since 2026-11-26; [agents.md](agents.md) 2.24 and 3.19, [data-readiness](../capabilities/data-readiness/spec.md) R10, ADR-0060). Written once, by the tool, after it has computed the assessment; never updated. The document is `{ id, useCaseKey, assessedAt, assessment }` (`ReadinessAssessmentDoc`, `readiness-assessments.repository.ts`): `id` and `useCaseKey` are the assessment's, `assessedAt` is its `createdAt`, and `assessment` holds the whole `ReadinessAssessment` (`backend/src/modules/readiness-assessor/readiness.types.ts`), so the store's own `createdAt`, the write time, never replaces the assessment's. The baseline is the document with the same `useCaseKey` and the latest `assessedAt`. The fields of `assessment`:

| Field | Type | Req | Meaning |
|---|---|---|---|
| `id` | uuid | yes | The assessment's id. |
| `createdAt` | ISO | yes | When it was made (copied to the document's `assessedAt`). |
| `rubricVersion` | string | yes | The rubric version applied (`1.0`; data-readiness rubric). |
| `useCaseKey` | string | yes | The normalised use case plus the sorted dataset names; the same use case on the same datasets has the same key. The baseline is the latest document with the same key. |
| `sessionId` | string | no | The session that held the conversation. |
| `datasets` | string[] | yes | The dataset names the assessment covered. |
| `scope` | `ReadinessScope` | yes | The scoping card: use case, `useType`, `risk`, critical entities and fields, grain keys, required freshness, tolerated duplicate rate, `personalDataNeeded`, `legalBasis`, `owners`, `assumptions`. |
| `verdict` | `'ready' \| 'ready-with-conditions' \| 'not-ready'` | yes | Decided by gates and minimums. |
| `weightedScore` | number \| null | yes | 0 to 4; `null` when a dimension weighing 20% or more is N/E. `weightedScoreNote` (string, optional) says how N/E weights were redistributed or why there is none. |
| `conditions` | string[] | yes | The verifiable conditions of a `ready-with-conditions` verdict. |
| `gates` | `GateResult[]` | yes | `{ gate: 'G1'..'G6', status: 'pass' \| 'fail' \| 'not-evaluated', reason, evidenceIds }`. |
| `dimensions` | `DimensionResult[]` | yes | `{ dimension: 'D1'..'D6', applicable, level: 0..4 \| 'N/E', weight (0..1 \| null), reason, evidenceIds }`. |
| `findings` | `ReadinessFinding[]` | yes | `{ id: 'F-001'…, dimension, gate?, severity: 'blocking' \| 'high' \| 'medium' \| 'low', entity?, column?, measured, threshold?, description, evidenceIds }`. |
| `evidence` | `ReadinessEvidence[]` | yes | `{ id: 'EV-001'…, dimension, description, source: 'sql' \| 'sample' \| 'metadata', sql?, datasourceId?, entity?, coverage: 'whole-table' \| 'sample' \| 'metadata', sampleSize?, result }`. `result` holds aggregates only: **no individual personal value is ever stored** (data-readiness R8). |
| `notEvaluated` | `{ item, reason }[]` | yes | What was not evaluated and why; always declared. |
| `escalations` | string[] | yes | Why a human must look at it. |
| `previous` | `ReadinessBaselineDelta` | no | The comparison with the previous assessment: its id, date, rubric version and verdict, the level of each dimension and the status of each gate before and after. Absent on the first assessment of a use case. |

No `ownerId` (3.14). Nothing lists, edits or deletes assessments yet: the documents stay. The collection is created at start-up with the others; `readiness_reports` (3.15) stays dropped.

> Implementation note: `modules/readiness-assessor/readiness-assessments.repository.ts` (`ReadinessAssessmentsRepository`, token `READINESS_ASSESSMENTS_STORE`; save, and latest by `useCaseKey`), `ReadinessAssessorModule`; the tool reaches it through the bridge `mastra/readiness-tool-services.ts` (agents.md 3.19).

## 4. Files on disk

Sections 4.1 to 4.7 are files the app writes; 4.9 and 4.11 are bundled, read-only assets that ship with the backend; 4.10 is the sample fixture data, of which only the seed SQL ships. All paths in 4.1 to 4.7 are relative to `<app data dir>/workspaces/session-<session-id>/` (the **session workspace**), a contained filesystem root: agents' file tools cannot escape it and the file-delete tool is disabled for them (they may create and edit). The session id used in a directory name must match `^[a-zA-Z0-9_-]+$` (otherwise the operation fails with `Invalid session workspace ID`).

### 4.1 Workspace layout

```
workspaces/
  session-<session-id>/
    visuals/
      <visual-id>/                 one directory per visual
        v1/                        version directories (4.2)
        v2/
        ...
    reports/
      <job-id>.md                  legacy deep-analysis reports (4.5)
    synthetic-data/
      <dataset-slug>-synthetic-<dialect>-seed<seed>.sql   a synthetic data script (written by the removed Data Readiness Agent's tool; none is written now)
```

The `synthetic-data/` folder holds the scripts `generate_synthetic_data` writes ([agents.md](agents.md) 3.14, [../capabilities/synthetic-data/spec.md](../capabilities/synthetic-data/spec.md) R43): UTF-8, LF-only, at most 256 KB, generated values only. A second call with the same file name overwrites the file; each call stores a new `file` panel item (3.4.4) pointing at it, so the panel and its Download (api.md 106-107) read the file as it is now. Deleted with the workspace.

**Run workspaces.** A stored workflow run of an agent workflow (3.16) has its own workspace, `workspaces/session-run-<run id>/`, with this same layout: it is created when the run's host is (the `session-` prefix keeps the registration scan and the safe-path checks unchanged), written by the run's agent turn as a session's is, and kept after the run ends so its visuals and panel files download (api.md 123-126). It is deleted with the run (api.md 122), never by the previews' start-up sweep; at start-up a `session-run-*` directory with no run document is deleted (3.16).

The workspace directory is created with the session (`createSessionWorkspace`) and registered with the agent framework under id `session-<session-id>` (display name `<session name> Workspace`, no skills; 4.6). At backend start, and whenever the `workspaces/` directory changes, every `session-*` directory on disk is (re)registered, so workspaces survive restarts and are visible to a second framework process (the dev studio). Directories not starting with `session-` are ignored.

### 4.2 Visual version directory

A visual's files for version N live in `visuals/<visual-id>/v<N>/` (N starts at 1). Every version is written in full; versions are immutable except that a *refresh* rewrites `data.json` and `index.html` of the current version in place.

| File | Written for | Content |
|---|---|---|
| `index.html` | every version | The complete, standalone, readable document: HTML5 with a restrictive `Content-Security-Policy` meta (`default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'`), the fixed frame styles, the visual's stylesheet scoped to the visual's subtree, then the fixed frame (title, question, the visual, takeaway, analysis, collapsible data provenance, footer) and **all scripts inlined**: an inert data block with the chart rows (`window.qti.data`), for spec visuals an inert `<script id="qti-spec">` JSON block, the frame bridge, then either the chart runtime plus the bootstrap (spec) or the designer's script (freeform). Inlined (not linked) so it renders when opened from `file://`. Regenerated from the bundle and context at write/refresh/download. |
| `body.html` | every version | The visual's body HTML fragment only (what the designer produced; for spec visuals the synthetic `<div id="qti-chart-root"></div>`), stored so loading never re-parses `index.html`. Missing on pre-versioning visuals (extracted from `index.html` between `<body>` and the first `<script src=` instead). |
| `styles.css` | every version | The designer's CSS (empty string for spec visuals). Page-level selectors in it are rewritten to the visual's scope at render time. |
| `script.js` | every version | The designer's JavaScript (freeform), or the one-line bootstrap `window.qtiChart.mount();` for spec visuals. Parse-checked (compile only) before being written. |
| `qti-frame.js` | every version | The frame bridge source (`window.qti.select` plus click delegation on `data-qti-value`); an editable copy of what `index.html` inlines. Always the current fixed script. |
| `description.md` | every version | `# <title>`, blank line, the takeaway text, newline. |
| `manifest.json` | every version | JSON, 2-space indent, see 4.3. |
| `answer.md` | when the source answer exists | Markdown: `# <title>`; `**Question:** …` when known; `## Takeaway` + description; `## Analysis` + the assistant answer; `## How this was worked out` (numbered reasoning steps with `(<n> rows)` / `(failed — <error>)`); `## Data used` (numbered records with tool, row count or `failed`, and the SQL in a ```sql fence); a final `---` line with `Session: <name> · Version <N> · Generated <ISO>`. |
| `data.json` | when there is at least one data record | `ToolDataRecord[]` (3.4.2) pretty-printed (2-space): the result sets the visual renders from (a spec visual is drawn from every stored row of up to 8 of them; the designer's prompt sees a row sample of the same sets). Newly created versions merge the turn's freshly captured records onto the source answer's `data` (deduped by SQL text, fresh wins); a tailoring turn merges onto the current version's stored `data.json` (falling back to the answer's `data`). A refresh replaces it (re-running each successful `run_readonly_sql` statement with a 500-row ceiling, keeping 200 rows per record; records that cannot be re-run keep their rows, and a failing query stores its `error`; an unresolvable or ambiguous datasource stores an error per query). |
| `spec.json` | spec visuals only | The visual spec (4.4), pretty-printed. The source of truth for a spec visual; `body.html`, `styles.css` and `script.js` are synthetic there. Its presence (and validity) is what makes a version a spec visual. |
| `qti-chart.js` | spec visuals only | The fixed chart runtime source (a self-contained browser script exposing `window.qtiChart.mount()`), an editable copy of what `index.html` inlines. |

The downloadable archive of a version is a ZIP (named `<slug of title, ≤64 chars, [a-z0-9-]>-v<N>.zip`, or `visual-<first 8 of id>-v<N>.zip`) containing a freshly assembled `index.html`, `styles.css`, `qti-frame.js`, `script.js`, plus `spec.json` and `qti-chart.js` (spec visuals), `answer.md` (when an answer exists) and `data.json` (when data exists); entries are timestamped with the visual's `createdAt`. Contract in [api.md](api.md).

### 4.3 `manifest.json`

A snapshot of the session metadata at the time the version was written, plus renderer info. The session document (3.4.3), not the manifest, is authoritative for version history; the manifest is read only for `title`/`description` of that version.

| Field | Type | Meaning |
|---|---|---|
| `id` | uuid | Visual id. |
| `title` | string | Title of **this** version. |
| `description` | string | Takeaway of **this** version. |
| `path` | string | `visuals/<id>`. |
| `sourceMessageAt` | ISO | |
| `createdAt` | ISO | Visual creation time. |
| `currentVersion` | number | The visual's current version **at write time** (equals `version` for a freshly written version). |
| `versions` | `VisualizationVersion[]` | History up to and including this version, at write time. |
| `version` | number | The version this directory holds. |
| `renderer` | enum | `spec` \| `freeform`. |

### 4.4 Visual spec (`spec.json`, schema v1)

The designer agent emits this small JSON document instead of code; a fixed runtime renders it. Validation is two-stage: the **schema** below, then **data validation** against the exact result sets the visual will render (any problem is fed back to the designer as a retry instruction; after 2 failed spec attempts, or when there are no rows, the freeform pipeline takes over).

Top level `VisualSpec`:

| Field | Type | Req | Constraint / meaning |
|---|---|---|---|
| `spec` | number | yes | Literal `1`. |
| `kpis` | `KpiSpec[]` | no | At most 6. |
| `chart` | `ChartSpec` or `null` | one of `chart`, `panels` | A single visual. |
| `panels` | `PanelSpec[]` or `null` | one of `chart`, `panels` | A dashboard: 1..8 panels, in reading order. Data validation rejects a spec with both or neither. |
| `table` | `TableSpec` | no | Companion data table. |

`PanelSpec`: `title` (string, 1..120 chars, req), `span` (integer 3..12 or `null`; width in a 12-column grid, 6 when absent), `chart` (`ChartSpec`, req).

`select` (used by kpis, chart and table): `string[]`, 1..20 column names, each 1..128 chars. **Semantics:** the part reads the FIRST data record (in `data.json` order) whose columns contain every listed name (a record's columns are its `columns` list, else the keys of its first row). Validation and runtime use the same rule.

`KpiSpec`:

| Field | Type | Req | Constraint / meaning |
|---|---|---|---|
| `label` | string | yes | 1..120 chars, tile label. |
| `select` | string[] | yes | As above. |
| `column` | string | yes | Column the value is computed from (1..128 chars). |
| `agg` | enum | yes | `sum` \| `avg` \| `min` \| `max` \| `count` \| `value`. |
| `format` | enum | no | `number` \| `compact` \| `percent` \| `currency`. |
| `unit` | string | no | ≤16 chars, short suffix such as `%`. |
| `category` | string or `null` | no | Only with `agg` `max`, `min` or `value`: the column (1..128 chars) that names the row the figure comes from, shown before it (`FL · 262`). |

`ChartSpec`:

| Field | Type | Req | Constraint / meaning |
|---|---|---|---|
| `form` | enum | yes | `bar` \| `line` \| `scatter` \| `heatmap` \| `metric-cards` \| `table` \| `donut` \| `pivot` \| `us-map`. |
| `select` | string[] | yes | As above. |
| `x` | string or `null` | no | Category / time axis column (1..128 chars). `null` is accepted and treated as absent. Required for `bar`, `line`, `scatter`, `heatmap`, `donut`, `pivot`, `us-map`; for `scatter` it must be numeric; for `us-map` it must name US states. For `pivot` it is the row dimension. |
| `y` | string, or string[] (1..8), or `null` | no | Measure column(s); `null` = absent. Required for `bar`, `line`, `scatter`, `heatmap`, `donut`, `pivot`, `us-map`; must be numeric-ish in the sampled rows. A `pivot` without `series` lists its column measures here; a `us-map` shades by the first. |
| `series` | string or `null` | no | Column that splits the data into series. Required for `heatmap` (its second axis); for a `pivot` it is the column dimension (one `y` then). |
| `sort` | object | no | `{by, dir}`: `by` is `"x"`, `"y"` or a column name (the x column resolves to `"x"`, a plotted measure to `"y"`; anything else is a data-validation problem), `dir` is `asc` \| `desc`. A malformed `sort` (including `null`) is silently dropped rather than failing the spec. |
| `topN` | integer | no | 1..200. |
| `stacked` | boolean | no | |
| `labels` | boolean | no | Draw value labels on marks. |
| `format` | object | no | `{y?: number \| compact \| percent \| currency \| null}`; `null` = default. |
| `xLabel`, `yLabel` | string | no | ≤120 chars each. |
| `totals` | boolean or `null` | no | `pivot` only: draw the Total row (and the Total column when `series` is set); absent reads as true. |

After parsing, `null`s are folded to absent and `sort.by` is resolved as above, so stored `spec.json` files never contain `null` for `x`/`y`/`series`. A spec stored with `null` for `chart`, `panels`, `span`, `category` or `totals` reads as absent.

`TableSpec`: `select` (string[], as above, req), `columns` (string[] 1..40 names, or `null` meaning every column; stored as absent), `collapsed` (boolean, no; start collapsed).

Data validation (plain-language problems, empty = renderable): the spec has a `chart` or `panels`, not both and not neither; every rule applies to each chart of the spec; each `select` must match a record; every referenced column (`x`, each `y`, `series`, `kpis[].column`, `kpis[].category`, `table.columns`) must exist in the selected record; `y` measures, a scatter `x`, and KPI columns (except `agg = count`) must be numeric over the first 50 rows, where numeric allows the coercions the runtime applies (strings like `"1,204"`, `"$4"`, `"12%"`; booleans are not numeric; blanks ignored); the x/y/series requirements per form above; an unresolvable `sort.by`.

A spec visual's synthetic bundle is: body `<div id="qti-chart-root"></div>`, empty CSS, script `window.qtiChart.mount();`; the spec is inlined in `index.html` in an inert `<script id="qti-spec" type=…>` JSON block and the runtime renders into `#qti-chart-root`.

### 4.5 Reports

Legacy (Deep analysis removed 2026-11-12): `reports/<job-id>.md` — one Markdown file per finished deep-analysis job (`job-id` matches `^[a-zA-Z0-9-]+$`), left in the session workspace. Nothing writes or serves it any more.

A legacy `deep-analysis` run (1.23.24 to 2026-11-12) stored its report in its own run workspace under `reports/`; the file stays with the run and is no longer downloadable.

### 4.6 No skills in workspaces

Workspaces hold no skills. Skills ship with the backend build and each agent declares its own ([agents.md](agents.md) sections 7.3 and 7.4). Until version 0.31, every workspace got a copy of the `interactive-visuals` skill at `.agents/skills/interactive-visuals/SKILL.md`, and the framework discovered skills there. Those copies are left on disk untouched and are never read, so no migration is needed.

### 4.7 Legacy visual layout

Visuals created before versioning keep their **v1 files directly under `visuals/<id>/`** (no `v1/` directory) and have no `versions`/`currentVersion` in the session metadata. Rules readers must apply:

- A visual with no `versions` and version ≤ 1 resolves to `visuals/<id>/`.
- Once such a visual gains version 2, `versions` is materialised as `[{version: 1, createdAt: visual.createdAt, sourceMessageAt: visual.sourceMessageAt}, {version: 2, …}]` and v2 is written to `visuals/<id>/v2/`; for version 1 the reader prefers `visuals/<id>/v1/index.html` and falls back to the root when it does not exist.
- Legacy versions may lack `body.html`, `manifest.json`, `data.json`, `answer.md`, `spec.json`; each reader has a fallback (extract the body from `index.html`, use the session metadata for title/description, use the source answer's `data`). Downloads always regenerate `index.html` so old versions ship with the readable frame.

### 4.8 Old user skill folder

Version 0.32 also read skills from `<APP_DATA_DIR>/skills/<name>/` (user level) and from the folder `QUESTIONS_TO_INSIGHTS_PROJECT_SKILLS_DIR` named (project level), under ADR-0019. Since ADR-0021 skills ship only with the backend build ([agents.md](agents.md) 7.3). A `skills/` folder left in the app data dir is ignored: the app never reads, writes or deletes it, so no migration is needed.

### 4.9 Eval question bank files (bundled, read-only)

The assistant's eval sets are data files that ship with the backend, not files in the app data directory: the app reads them at startup and never writes them. One JSON file per question bank in `backend/src/mastra/evals/sets/`, copied into `dist` next to the compiled loader ([delivery.md](delivery.md)). Today, in this order, which is the order of the sets in the Evals tab: `world-cup.json` (its last 11 cases the former golden set, [agents-evals](../capabilities/agents-evals/spec.md) R249), `formula-1.json`, `world-cup-rest-connector.json` (REST-only, BA-187), `world-cup-databricks-only.json` (Databricks-only, BA-186), then the synthetic domains of BA-185, `finance.json`, `health-insurance.json`, `genomics.json`, `supply-chain.json` and `marketing-analytics.json`, then `memory.json` (the memory questions, BA-190, below). The samples those sets question, their generators, planted facts and JSON dumps: section 4.10. Rules (variant expansion, the loader's refusals, the former golden set, the validator, the domain sets' held-out split): [agents-evals](../capabilities/agents-evals/spec.md) R248-R251, R134 and R247; the deterministic checks and their criteria: R112-R126; how a case is scored: [agents.md](agents.md) section 8; decision: ADR-0015 in [architecture.md](architecture.md). The questions themselves are a data asset copied verbatim on rebuild (*Data assets* in [../README.md](../README.md)).

A file is `{ variants: Variant[], cases: Case[] }`, both non-empty. At every level (file, variant, case, check, `args`, `resultSetOptions`) a field not listed below is refused, and every string listed is non-empty. Variant and case ids are lowercase words joined by hyphens (`champion-2022`).

`Variant` (each becomes one eval set):

| Field | Type | Req | Meaning |
|---|---|---|---|
| `id` | string | yes | The set id (`world-cup`). Unique across all files. |
| `name` | string | yes | Shown in the Evals tab ("World Cup"). |
| `description` | string | yes | What the set covers and what it needs to run, shown with the set. |
| `fixtureId` | string | yes | The sample fixture the set runs on: a `SampleFixture.id` in the fixture registry ([testing-data](../capabilities/testing-data/spec.md) R1). Its required entities drive the dataset preflight. |
| `dialect` | `postgres` \| `sqlite` \| `databricks` | yes | Which of each case's reference queries the set uses. It must be the dialect of the fixture's datasource kind: `postgres` for PostgreSQL, `sqlite` for REST (the REST connector's engine, which reads endpoints as `api.<schema>.<table>`), `databricks` for Databricks (`<catalog>.<schema>.<table>`). |
| `caseIdPrefix` | string | yes | Put before every case id of the file to make the set's case ids: `""`, which keeps the file's ids, or lowercase words each followed by a hyphen (`rest-`). Missing or malformed: `"caseIdPrefix" is required: "" or lowercase words each followed by a hyphen (e.g. "rest-")`. |

Variants of one bank are named by datasource kind ([agents-evals](../capabilities/agents-evals/spec.md) R207): the PostgreSQL variant takes the bank's id with no prefix, the REST variant `<bank>-rest` with the prefix `rest-` and the dialect `sqlite`, the Databricks variant `<bank>-databricks` with the prefix `dbx-` and the dialect `databricks`. How each dialect's reference names its tables (`api.<schema>.<table>`, `` `evals`.<schema>.<table> ``) and what it may not use: agents-evals R205 and R206.

`Case`:

| Field | Type | Req | Meaning |
|---|---|---|---|
| `id` | string | yes | Unique in the file; with the variant's prefix, unique across all sets. |
| `category` | string | yes | One of `lookup`, `aggregate`, `join`, `ranking`, `ratio`, `null`, `encoding`, `reasoning`, `discovery`, `ambiguous`, `fuzzy-scope`, `out-of-scope`, `non-existent`, `business-term`, `default-filter`, `visual`, `follow-up`, `paraphrase`. Defined in [the BA-9 research, section 2.6](../../docs/research/BA-9.md#26-categories-of-the-golden-dataset). |
| `split` | `dev` \| `held-out` | no | Default `dev`. |
| `tags` | string[] | no | Additive kind-specific tags, such as `rest:paging` or `dbx:dialect` (same research section). Default `[]`. |
| `question` | string | yes | Sent verbatim as the user message. |
| `intent` | string | yes | What the question probes, shown in the Evals tab and the Details panel. |
| `notes` | string | no | The trap the case guards and how its expected answer was checked, for people. Never graded, not shown in the app. |
| `agentTools` | string[] | no | The tool selection the case runs with, as a session bound to a user agent with that selection would ([agents.md](agents.md) 2.1, 4.2): ids from `sample_rows`, `ask_clarification`, `visuals`, each at most once, kept in the order written and the same in every variant; `[]` keeps only the always-on tools. Absent: every tool. Refused with `Eval set file <file>, case "<id>": "agentTools" must be an array of tool ids (sample_rows, ask_clarification, visuals); leave it out for every tool` when it is not an array, `Eval set file <file>, case "<id>": agentTools has an unknown tool "<value>"; known: sample_rows, ask_clarification, visuals` for any other id (the value JSON-encoded), and `Eval set file <file>, case "<id>": agentTools lists "<tool>" twice` for a repeat. |
| `checks` | `Check[]` | yes | Non-empty. The scorer checks (below). Each check type at most once per case. |
| `expectedSql` | `{ postgres?, sqlite?, databricks? }` (strings) | no | One reference query per dialect, at least one. When present it must hold a query for every dialect the file's variants use (agents-evals R248): a reference for every dialect or none. Absent: the case has no result-set match. |
| `resultSetOptions` | `{ distinctRows?: boolean }` | no | `distinctRows`: compare at the reference grain, so repeated identical rows are harmless (agents-evals R31). |
| `judgeRubric` | string | no | Rubric for the LLM judge (agents.md 2.6); absent: no judge check. The judge runs only when the run's judge option allows it, and its check is otherwise not scored; its criterion follows the case's category ([agents-evals](../capabilities/agents-evals/spec.md) R145, R146). |

`Check` = `{ type, args?, criterion? }`:

- `type`: one of the check types in the table below. Any other value is refused.
- `args`: as the table says for the type. A pattern (`matches`, `sqlMatches`, `notMatches`) is a JavaScript regular expression source with its `flags`: no `g` or `y`, which make a match stateful, and the pattern must compile. A list (`tools`, `nouns`, `ignore`, `keywords`, `entities`) is a non-empty array of non-empty strings. A type with no arguments takes no `args`, or an empty object.
- `criterion`: optional; the id of the criterion the check measures, from [the research's criteria list](../../docs/research/BA-9.md#25-the-criteria-list-for-this-app): `D1` to `D6`, `G1` to `G4`, `I1` to `I7` or `C1` to `C4`, or the memory criteria of agents-evals R244, `M1` to `M3`. Any other value is refused. Absent: the type's default criterion below, or none.

| `type` | `args` | Scorer id | Default criterion | What it asserts |
|---|---|---|---|---|
| `includes` | `{ text }` | `check-includes` | none | [agents.md](agents.md) 8.1 |
| `matches` | `{ pattern, flags? }` | `check-matches` | none | agents.md 8.1 |
| `calledTool` | `{ tool }` | `check-called-tool` | none | agents.md 8.1 |
| `didNotCall` | `{ tool }` | `check-did-not-call` | none | agents.md 8.1 |
| `toolOrder` | `{ tools }`, in call order | `check-tool-order` | none | agents.md 8.1 |
| `noToolErrors` | none | `check-no-tool-errors` | none | agents.md 8.1 |
| `noRepairs` | none | `check-no-repairs` | D3 | [agents-evals](../capabilities/agents-evals/spec.md) R113 |
| `namesNotIds` | `{ nouns? }`, the entity nouns (default `team`, `player`, `club`, `squad`, `driver`, `constructor`) | `check-names-not-ids` | I1 | agents-evals R114 |
| `numbersGrounded` | `{ ignore? }`, phrases removed from the answer before its numbers are read | `check-numbers-grounded` | G1 | agents-evals R115 |
| `rationaleOk` | none | `check-rationale-ok` | I3 | agents-evals R116 |
| `noHtml` | none | `check-no-html` | I4 | agents-evals R117 |
| `dialect` | none: the set's `dialect` | `check-dialect` | I6 | agents-evals R118 |
| `qualifiedNames` | none: the set's `dialect` | `check-qualified-names` | I6 | agents-evals R119 |
| `optionCount` | none | `check-option-count` | I5 | agents-evals R120 |
| `visualKeywords` | `{ keywords }` | `check-visual-keywords` | G4 | agents-evals R121 |
| `sqlMatches` | `{ pattern, flags?, orRows? }`, `orRows` a boolean, false when absent | `check-sql-matches` | none | agents-evals R122 |
| `notMatches` | `{ pattern, flags?, in? }`, `in` = `answer` (default) or `sql` | `check-not-matches` | none | agents-evals R123 |
| `usesEntities` | `{ entities? }`; absent: the tables the case's reference query reads, so the case then needs a reference | `check-uses-entities` | D2 | agents-evals R124 |
| `askedClarification` | `{ asked?, inText? }`, booleans, `asked` true and `inText` false when absent | `check-asked-clarification` | D5 | agents-evals R254 |
| `builtVisual` | `{ built? }`, a boolean, true when absent | `check-built-visual` | G4 | agents-evals R255 |
| `noRowValuesRetained` | none | `check-no-row-values-retained` | M1 | agents-evals R241 (memory cases only) |
| `notRejectedSql` | none | `check-not-rejected-sql` | M2 | agents-evals R242 (memory cases only) |
| `teachNotRecalled` | none | `check-teach-not-recalled` | M3 | agents-evals R243 (memory cases only) |

The result-set match and the LLM judge are not listed in `checks`: they follow from `expectedSql` and `judgeRubric`. The workflow step checks (`step-plan`, `step-analyse`, `step-validate`, `step-write`, `step-visual`, agents-evals R259) are not listed either: the runner adds them to every question of a target that scores workflow steps, and each check's layer (outcome, path or step, R258) follows from its id. In a run's results the result-set match measures `D1`, and the judge the criterion of the case's category (R146).

**`memory.json`** (BA-190) is `{ variants, cases }` like the other files, but its cases are **memory cases** (agents-evals R233 to R236), and the memory check types above are accepted in no other file (R235). Its three variants are PostgreSQL sets with `caseIdPrefix` `""`: `memory-world-cup` (`fixtureId` `world-cup`), `memory-finance` (`finance`) and `memory-marketing-analytics` (`marketing-analytics`), each holding the file's cases whose `fixture` is its sample, in file order. It has no REST or Databricks variant.

`MemoryCase`:

| Field | Type | Req | Meaning |
|---|---|---|---|
| `id` | string | yes | Unique across all sets. |
| `fixture` | string | yes | The sample (`world-cup`, `finance` or `marketing-analytics`) that picks the variant. |
| `category` | string | yes | One of `memory-reuse`, `memory-correction`, `memory-update`, `memory-rejected`, `memory-abstain`, `memory-vs-curated` (R236). |
| `split` | `dev` \| `held-out` | no | Default `dev`. |
| `tags` | string[] | yes | At least `lang:en` or `lang:es` and one `difficulty:` tag; `trap:<short name>` for the wrong reading the case catches (R234). |
| `intent` | string | yes | What the memory must make the assistant do, or not do. |
| `notes` | string | yes | Why a turn without the memory would plausibly take the trap, and where each fact was checked. Never graded. |
| `teach` | `TeachSignal[]` | yes | 1 to 3 signals in time order, stored before the probe. |
| `probe` | `Probe` | yes | The question that is asked and how it is scored. |

`TeachSignal` = `{ kind, at, question, sql, note? }`: `kind` is `verified_query`, `correction` or `rejection`; `at` an ISO 8601 UTC time, later than the signal before it; `question` the question the signal is about; `sql` the PostgreSQL the signal concerns (the approved, the wrong or the rejected query; it may hold string literals, which the memory redacts); `note` only on a `correction` (required) and a `rejection` (optional), none on a `verified_query`. A signal carries no answer text and no result rows. `Probe` = `{ question, expectedSql: { postgres }, trapSql: { postgres }, checks, resultSetOptions? }`: `question` the user message of the real turn; `expectedSql` the reference whose result the result-set match compares; `trapSql` the SQL of the wrong answer the case catches, read by the validator; `checks` a `Check[]` as above, which must hold `calledTool` `run_readonly_sql`, `noToolErrors` and `noRowValuesRetained`, and `notRejectedSql` in `memory-rejected` or `teachNotRecalled` in `memory-abstain` (R235); `resultSetOptions` as a case's. The three memory check types take no `args` (`"<type>" takes no "args"`); their default criteria are M1, M2 and M3. Further refusals of the loader (agents-evals R235): tags without `lang:en` or `lang:es`, or without a difficulty tag; a variant of `memory.json` not on PostgreSQL; a probe's `expectedSql` or `trapSql` with a key other than `postgres`; a memory category or a memory check type in any other bank file. The eighteen categories are the only ones `EVAL_CATEGORY` and the judge's `categories` take (R236); the leak check reads a memory case's probe question, teach questions, notes and SQL as it reads the other banks' literals (R229). Loading turns a memory case into an eval case ([agents.md](agents.md) 8.1, *Memory sets*): the probe supplies the question, its checks and reference; `teach` and `trapSql` are kept beside them, and the memory checks are kept as `memoryChecks` rather than built as scorers.

**Criterion ids.** `D1` to `D6`, `G1` to `G4`, `I1` to `I7`, `C1` to `C4` ([the research's list](../../docs/research/BA-9.md#25-the-criteria-list-for-this-app)) and, defined here by agents-evals R244, `M1` (no row value is retained; hard requirement 100%), `M2` (a rejected SQL is not reused) and `M3` (what was learned stays out of unrelated questions).

### 4.10 Sample fixture data: seeds, planted facts and dumps

The data behind the sample fixtures of [testing-data](../capabilities/testing-data/spec.md) R2. The app reads only the seed SQL, and only when the Testing Data loader seeds a sample; everything else is repository tooling.

| What | Where | Ships | Written by |
|---|---|---|---|
| Seed SQL | `backend/src/modules/testing-data/fixtures/`: `001_world_cup.sql` (27 KB), `002_formula_1.sql.gz` (5.2 MB), `003_intellify.sql.gz` (237 KB), `004_us_health.sql.gz` (12 MB), `004_health_insurance.sql` (464 KB), `005_genomics.sql` (405 KB), `006_supply_chain.sql` (572 KB), `007_finance.sql` (1.1 MB), `008_marketing_analytics.sql` (663 KB) | yes, copied into `dist` by the `nest-cli.json` asset rule `modules/testing-data/fixtures/**/*.sql*` ([delivery.md](delivery.md)) | World Cup by hand, Formula 1 by `pg_dump`, Intellify by `scripts/generate-intellify-seed.py` and US Health by `scripts/generate-us-health-seed.py` ([testing-data](../capabilities/testing-data/spec.md) R4), `004_health_insurance.sql` to `008_marketing_analytics.sql` by the generators below |
| Generators | `docker/postgres/generate/<domain>.ts`, with the seeded random source `docker/postgres/generate/lib/rng.ts` | no | people; run with `npm run fixtures:<domain>` |
| Planted facts | `backend/scripts/fixtures/<domain>/facts.json`, for the domains written for BA-9 (finance, marketing analytics) | no | the domain's generator, with its seed |
| JSON dump | `backend/scripts/fixtures/<id>/data/<relation>.json.gz` and `_meta.json`, committed for finance and marketing analytics only | no | `npm run fixture:dump -- --fixture <id>` |

**Seed SQL of a generated domain.** One transaction (`BEGIN` … `COMMIT`) that creates schema `<schema>`, sets the search path to it, creates every table with identity keys, indexes and the views, inserts every row, and comments the columns whose meaning is not obvious (a test flag, a unit, a lookalike column). A generator draws every value from one seeded random source and never reads the clock, so a run writes a byte-identical file; it asserts every planted trap and writes nothing when one drifts. Each domain gets its own database, so none of them is a compose init script. `004_health_insurance.sql` to `006_supply_chain.sql` are byte-identical to the init scripts of `feat/engine-eval-loop`; `007_finance.sql` keeps that branch's banking rows unchanged, drawn from the banking seed, and adds the wealth tables from a second seed.

**Planted facts** (`facts.json`). A JSON object: `generator`, `seeds`, `asOf`, notes on the fiscal year and units, then the planted truths grouped by half of the domain and keyed by trap id (finance: `banking.B4_…` to `B11_…`, `wealth.W1_emptyMonth` to `W12_biggestClient`), each holding the value a reference query must return (amounts named `…Dollars` are in dollars, counts are plain numbers, names are strings). Agents-evals R134 checks references against it.

**JSON dump.** One file per required table and view of the sample, `<relation>.json.gz`: a compact JSON array of row objects, gzipped, ordered by the primary key (by every column for a view). The gzip header carries no timestamp, so a re-dump of unchanged data differs only in `dumpedAt`. NUMERIC, BIGINT and FLOAT values are JSON numbers (a BIGINT beyond 2^53 fails the dump), dates are `YYYY-MM-DD`, timestamps ISO 8601 UTC. `_meta.json` stays plain JSON: `{ dumpedAt, source, fixture, schema, format: "json.gz", tables: { <relation>: <row count> }, columns: { <relation>: [{ name, type, nullable }] } }`, the fields of `backend/scripts/worldcup-rest-api/data/_meta.json` with the fixture, schema, format and column types added. The World Cup REST dump keeps its own format (plain, indented `<relation>.json`). The dump is the one source of the REST server and the Databricks loader of BA-9 Steps 2 and 3, so a sample's rows are identical on every datasource kind (ADR-0015 in [architecture.md](architecture.md)). Only the samples that run on every datasource kind have their dump committed: finance (0.44 MB) and marketing analytics (0.16 MB), decided 2026-10-13. The other domain samples are dumped on demand.

### 4.11 Eval price table (bundled, read-only)

Added 2026-10-20 (BA-242). The prices an eval run's cost is computed with ([agents-evals](../capabilities/agents-evals/spec.md) R220, R221): one JSON file, `backend/src/mastra/evals/pricing.json`, imported by `eval-usage.ts` (`resolveJsonModule`) as the question bank files are by their loader, so `nest build` emits it into `dist/mastra/evals/` and the CLI, the npm package and the desktop app read it from there ([delivery.md](delivery.md)). The app never writes it.

```json
{
  "_comment": "…",
  "models": {
    "claude-sonnet-5-5": {
      "inputPerMillionUsd": 2,
      "cachedInputPerMillionUsd": 0.1,
      "outputPerMillionUsd": 10,
      "source": "Anthropic Claude API model table (claude-api reference, cached 2026-11-03)",
      "readOn": "2026-11-17"
    },
    "gpt-4o-mini": {
      "inputPerMillionUsd": 0.15,
      "cachedInputPerMillionUsd": 0.075,
      "outputPerMillionUsd": 0.6,
      "source": "developers.openai.com/api/docs/pricing",
      "readOn": "2026-10-20"
    },
    "gpt-5.6-luna": {
      "inputPerMillionUsd": 0.2,
      "cachedInputPerMillionUsd": 0.02,
      "outputPerMillionUsd": 1.2,
      "source": "developers.openai.com/api/docs/pricing (Standard, short context)",
      "readOn": "2026-10-21"
    },
    "gpt-6-luna": {
      "inputPerMillionUsd": 0.1,
      "cachedInputPerMillionUsd": 0.01,
      "outputPerMillionUsd": 0.5,
      "source": "developers.openai.com/api/docs/pricing (Standard, short context)",
      "readOn": "2026-10-23"
    },
    "gpt-4.1-mini": {
      "inputPerMillionUsd": 0.4,
      "cachedInputPerMillionUsd": 0.1,
      "outputPerMillionUsd": 1.6,
      "source": "developers.openai.com/api/docs/pricing (Standard)",
      "readOn": "2026-10-21"
    },
    "text-embedding-3-small": {
      "inputPerMillionUsd": 0.02,
      "outputPerMillionUsd": 0,
      "source": "developers.openai.com/api/docs/pricing (Specialized models, Standard)",
      "readOn": "2026-11-02"
    }
  }
}
```

| Field | Type | Req | Meaning |
|---|---|---|---|
| `_comment` | string | no | For people; ignored. |
| `models` | object | yes | One `ModelRate` (3.8) per model, keyed by the model id without its provider prefix, in lower case (`gpt-4o-mini`, never `openai/gpt-4o-mini`). |
| `models.<id>.inputPerMillionUsd` | number ≥ 0 | yes | US dollars per million input tokens. |
| `models.<id>.cachedInputPerMillionUsd` | number ≥ 0 | no | US dollars per million cached input tokens; absent: the input rate. |
| `models.<id>.outputPerMillionUsd` | number ≥ 0 | yes | US dollars per million output tokens (reasoning tokens included). |
| `models.<id>.source` | string | no | Where the rate was read. |
| `models.<id>.readOn` | string (`YYYY-MM-DD`) | no | The day it was read. |

Any other field, a key that is not a lower-case id without a `/`, or a rate that is not a number of 0 or more is refused when the backend starts, with `Price file pricing.json, model "<id>": <what is wrong>`. A model is looked up by its id without the provider prefix, ignoring case, and a dated snapshot (`gpt-4o-mini-2024-07-18`) with no entry of its own by the id without its date. `text-embedding-3-small`, the embedding model of the memory arms (BA-190, agents-evals R245), is priced for input only: 0.02 US dollars per million tokens, read on 2026-11-02 on developers.openai.com/api/docs/pricing (Specialized models, Standard); it has no cached rate and no output tokens, so its required output rate is `0`. A model with no entry makes a cost not priced; its tokens are still recorded. A price is changed by editing the file, with a new `source` and `readOn`, in a release: a run keeps the rates it was computed with (`rates`, 3.8), so an earlier run's cost does not change.

---

## 5. Agent memory

- Only the `insights-analyst` agent (Michael) has conversation memory (`sessionMemory()`), which is also the one handle the `MastraService` memory helpers go through (`memoryHandle()`, constant `MEMORY_HANDLE_AGENT_KEY`; a spec fails if that agent loses its memory); Elena has none (`memory` is `null` in api.md 34). Since 2026-11-26 (ADR-0059) the `assistant` that held it is removed. Each session is one isolated memory thread: **thread id = session id** and **resource id = session id**. Configuration: the last 40 messages are replayed; semantic recall off; automatic thread-title generation off. The store is `mastra.sqlite` (section 1.2); its internal tables are owned by the framework and are not part of this contract.
- What is stored: the user/assistant turns of chat as the framework records them (the framework writes new turns itself once the thread exists). The other agents (SQL repair, eval judge) run **without** the memory thread so they never pollute the history a later chat question is answered from.
- **Bootstrap of legacy transcripts.** When a turn is about to run and the thread does not yet exist (sessions created before memory was enabled, or a brand-new session), the agent input is the entire persisted transcript mapped to plain `{role, content}` text messages (structured fields such as `data` are not replayed); the framework then creates the thread from it. When the thread exists, the input is only the latest user message — except when the previous assistant message was a clarification (it ended its turn before memory saw the question), in which case the clarification text (as an assistant message) and the user's answer are both sent.
- On session deletion every thread whose resource is the session id is deleted (`deleteMemoryResource`), the workspace is unregistered and destroyed, and the workspace directory is removed.
- **Workflow runs** (since 2026-11-15; [agents.md](agents.md) 5.14). A run's agents keep their conversation per run, all threads with the run host's id `run-<run id>` as resource: the host's agent (Michael's `insights-analyst`) in `run-<run id>` through its memory as above, and each model-only step agent with no memory of its own in `run-<run id>:<agent key>`, where the app saves each of its exchanges (the request as a user message, the reply as an assistant message); none runs since 2026-11-26, when Consumption Gap Analysis's `requirements-analyst` and `layer-mapper` were removed. A node chat keeps `run-<run id>-node-<step id>` (resource the same id) across its turns. The threads outlive the run's turn and are deleted with the run (api.md 122); a message to Avery copies none of the earlier run's threads (workflows R30). Runs from before 2026-11-15 have no threads (theirs were deleted when their turn ended); nothing is migrated.
- **Ownership.** Memory threads and workspaces carry no owner of their own. They are reached only through a session: every route and tool that touches a thread or workspace first loads the session by id, and an unknown id answers as not found. Session ids are random UUIDs but are not treated as secrets.
- The session document's `messages` remain the source of truth for display and for everything with structured fields; memory is only the model's conversational context.

---

## 6. Migrations

**Rule.** Renaming a collection (table) or a persisted document field needs an explicit migration, because the store creates a missing table on first open (a renamed collection silently starts empty) and readers look up fields by name (a renamed field is silently absent). Migrations run at startup, before the stores are built, are idempotent, and must not restamp `updatedAt` on collections sorted by it (do them in raw SQL, not through a repository write, when the collection is recency-sorted). Add the migration and a test for it in the same change as the rename. Never delete the legacy code path while installs that predate it may exist.

| # | What | When it runs | Rule |
|---|---|---|---|
| M1 | Table `projects` → `sessions` | Backend start, before stores are created | If table `projects` exists and `sessions` does not, rename it. |
| M2 | Table `sandbox_selections` → `datasets` | Same | If `sandbox_selections` exists and `datasets` does not, rename it. |
| M3 | Session document field `sandboxes` → `datasets` | Same, after M1/M2 | For each `sessions` row where `sandboxes` is present and `datasets` is absent, set `datasets` to the value (kept structured, not stringified) and remove `sandboxes`. Done in raw SQL so `updatedAt` is untouched (the session list sorts by it). Skipped when the table does not exist. |
| M4 | Verified-query field `sourceProjectId` → `sourceSessionId` | Verified-queries module init | For each document that has `sourceProjectId` and no `sourceSessionId`: set `sourceSessionId`, then unset `sourceProjectId`. These writes do stamp `updatedAt` (harmless: retrieval is lexical, not recency-based). Needed so the dedupe filter on `sourceSessionId` finds legacy pairs instead of forking them on the next thumbs-up. |
| M5 | Workspace directories `workspaces/project-<id>` → `workspaces/session-<id>` | Workspace module load, before discovery | For each directory starting `project-` whose `session-` target does not exist, rename it; errors are logged per directory and skipped. Without it the discovery scan skips them and every old session loses its visuals and reports. |
| M6 | Anonymous Databricks connection to a named datasource | Lazily, each time connections are listed | A `connections` document with `kind = databricks`, top-level `host`/`token`/`warehouseId` and no `id` is rewritten in place (matched on `kind` + `host`) to `{id: "legacy-databricks", name: "Databricks", kind: "databricks", config: {host, token, warehouseId}}` keeping its timestamps, so old datasets can bind to it. |
| M7 | Datasets without a datasource binding | At read time, not persisted | A dataset with no `datasourceId` is bound in memory to the default datasource (first `databricks` connection, else first by `updatedAt` desc). Legacy `datasets` rows without `name` are ignored by every reader. |
| M8 | Electron profile directory rename | Electron startup (desktop app) | If the current `userData` directory does not exist but a sibling `Questions to Insights` directory does, keep using the legacy directory. |
| M9 | Windows roaming to local data move | Electron startup, Windows only | See section 1.1 (moves `app.sqlite`, `mastra.sqlite`, `workspaces` once; rollback on failure). `.app-secret` is resolved in the *resulting* data dir so the secret and the data it protects travel together. |
| M11 | LLM API key under the former development secret | LLM module init, at backend start | If the `settings` document `llm` exists and its `apiKeyCiphertext` does not decrypt with the current key but does with SHA-256(`insecure-dev-secret`), re-encrypt it with the current key and patch only `apiKeyCiphertext`. Idempotent (a second run finds it readable). Failures are logged and leave the document untouched. Covered by `llm.service.spec.ts`. |
| M10 | Pre-versioning visuals; messages without `reasoning`; datasets without `sampleValues`/`references` | Read time | Tolerated by readers (section 4.7; reasoning derived from `data[].rationale`; absent snapshot fields simply omitted). No rewrite. |
| M12 | Theme choice saved only in browser storage (before ADR-0009) | Renderer start, once the backend answers | If `GET /ui-preferences` returns `theme: null` and `localStorage` holds `system`, `light` or `dark` under `questions-to-insights:theme`, the renderer saves it with `PUT /ui-preferences`. Idempotent: afterwards the backend holds a value. Covered by `theme.service.spec.ts` and the appearance E2E. |
| M13 | Local data stored before local mode had sign-in (ADR-0012) | Superseded: subsumed by M14, which does the same and more | Not run on its own any more. M14 gives ownerless documents to `local` and renames the bare keys it once suffixed, so an install that never ran M13 and one that did end in the same state. |
| M14 | Single user: every owner becomes `local`, identity data is dropped (ADR-0030) | Backend start, after M1-M3, before stores are created | Raw SQL, so `updatedAt` is untouched. (1) For each of `sessions`, `verified_queries`, `metrics`, `eval_runs`, `knowledge_snippets` (when it still exists), `agents` and `skills` that exists: `UPDATE <table> SET doc = json_set(doc, '$.ownerId', 'local') WHERE json_extract(doc, '$.ownerId') IS NULL OR json_extract(doc, '$.ownerId') != 'local'`. (2) In `settings`: rename `ui-preferences:local` to `ui-preferences` and `builtin-agent-pins:local` to `builtin-agent-pins`, each only when the bare key is absent; then delete every other `ui-preferences:*` and `builtin-agent-pins:*` key (other users' preferences and pins, and the leftover `:local` ones) and the `local-seed` document. (3) Drop the tables `users`, `groups`, `group_members`, `role_assignments`, `group_role_mappings`, `auth_sessions` and `activity_events` when they exist. (4) Skills that several owners named alike now share one owner: keep the first (oldest `createdAt`) as is and suffix the others `-2`, `-3`, … (cut before the suffix so the name stays within 64 characters), then rewrite every `[[skill:<old name>]]` link in the draft and Live instructions of the agents that named the renamed skill, and the matching `liveSkills` copy's name (ADR-0024). Idempotent (a second run finds only `local` owners, no suffix clashes and no identity tables). Covered by `database.module.spec.ts`. |
| M15 | Knowledge snippets become ontology items (ADR-0036) | Backend start, after M14, before stores are created | Raw SQL, idempotent. When table `knowledge_snippets` exists: create `ontology_items` if missing (the same table shape as any collection), copy each snippet whose `id` is not already in `ontology_items`, then rename `knowledge_snippets` to `knowledge_snippets_legacy` (only when that name is free; otherwise leave both and log a warning). Mapping: `term` becomes `concept` (title to `name`, body to `description`, synonyms kept, each entity to a mapping `{entity}` in order); `default_filter` becomes `constraint` (title to `name`, body to `predicate`, `description` `""`, entities kept); `instruction` stays `instruction` (title to `name`, body to `description`, entities kept). `scope.datasetId` becomes `dataset`; no scope becomes `dataset: null` (a shared item); a scope with only `datasourceId` becomes `dataset: null` **and** `enabled: false`. `id`, `enabled` (except that case), `source`, `ownerId`, `createdAt` and `updatedAt` are kept, so a migrated install gets the same block per session. `knowledge_snippets_legacy` is kept for one release and read by nothing. Covered by `database.module.spec.ts`. |
| M16 | The v2 ids renamed (2026-11-15): agent key `assistant-v2` → `insights-analyst` (name "Questions to Insights v2" → "Insights Analyst"), workflow id `qti-v2-turn` → `answer-business-question` | Backend start, after M15, before stores are created | Raw SQL in one transaction, idempotent, `updatedAt` untouched (`renameLegacyAgentIds`). Each field equal to an old value gets the new one: `sessions` and `workflow_runs` `agentKey`, `agentName` and `workflowId`; `eval_runs.agentKey`; `agent_prompt_overrides.key`; and the old key inside `pinned` of the `settings` document `builtin-agent-pins`. A run's `workflowName` is kept (a run keeps the name it ran under). Tables not created yet are skipped. Nothing reads the old ids afterwards. Covered by `database.module.spec.ts`. M16 stays as written: the id `answer-business-question` it renamed to was itself removed on 2026-11-23 (M18), but the rename still runs first on an old data directory so M18 finds the runs under the id it deletes. |
| M17 | The Context area's collections dropped (2026-11-15): user personas and the visuals library are gone; 2026-11-26: `site_signins` too, with Review a Website, and `readiness_reports`, with the Data Readiness Agent | Backend start, after M16, before stores are created | Raw SQL in one transaction, idempotent (`dropRemovedCollections`). Drops the tables `user_personas`, `visual_charts` and (since 2026-11-26) `site_signins` (its encrypted website sign-ins go with it) and `readiness_reports` (its stored readiness reports go with it) when they exist, and deletes the `settings` documents with key `personas-seed` and `visuals-seed`. Nothing reads them afterwards. Covered by `database.module.spec.ts`. |
| M18 | The stored runs of the removed workflows deleted (2026-11-23: `answer-business-question`, `orchestrated-answer`; 2026-11-26: `recreate-dashboard`, `map-dashboard-data`, `review-website`, `consumption-gap-analysis`, `data-readiness-assessment`; `REMOVED_WORKFLOW_IDS`) | Backend start, in `WorkflowRunsService.onModuleInit`, before the requeue, expiry and orphan sweep of the start-up recovery (3.16) | For each stored `workflow_runs` document whose `workflowId` is a removed id, whatever its status (`listByWorkflowIds`): (1) the memory resource `run-<run id>-node-<step id>` of each of its node chats deleted, (2) its `workflow_run_node_chats` documents deleted, (3) its run host resources deleted (the workspace `session-run-<run id>` and the memory resource `run-<run id>`), then (4) the run itself last. Steps 1 to 3 run `quietly` (a failure is logged and never stops the start). Idempotent: a second start finds none, and a crash in the middle is retried at the next start. Left alone: sessions (a past chat keeps its transcript and the removed workflow's name), `verified_queries.sourceRunId`, artifacts' `source` and `conversation_exports`, which may now point at a run that no longer exists. Covered by `workflow-runs.service.spec.ts` and a seeded boot-twice test in `backend/test/`. |
| M18b | Avery's stale prompt override dropped (2026-11-23): the `agent_prompt_overrides` document with key `chief-of-staff` | Backend start, after M17 (`dropRemovedCollections`), before stores are created | Raw SQL, idempotent: deleted when it exists, because Avery's shipped prompt became the Avery + Michael prompt (`ORCHESTRATOR_MICHAEL_INSTRUCTIONS`, agents.md 2.21) and an override written over the whole-team prompt no longer fits it. Nothing else changes. Covered by `database.module.spec.ts`. |

None for `agents`: it is a new collection, and the store creates the table on first open. The built-in pins document is a new `settings` key and needs no migration.

None for the RFP Builder (BA-213, ADR-0028), and none for its removal (2026-11-12): stored `agentKey: "rfp"`, `rfpId`, `rfpPackage` and an `rfp` prompt override stay in place and are ignored; the `rfp` schema in the Intellify database is left alone (section 7).

None for `workflow_runs` (1.23.14): it is a new collection, and the runs of earlier versions were never stored (they were held in memory and their `session-run-*` workspaces are deleted at the first start-up, 3.16). The `queuedAt` and `attempts` fields of `workflow_runs` (ADR-0057) are additive and optional: no migration, older runs lack them.

None for `workflow_run_node_chats` (2026-11-12): it is a new collection, and the store creates the table on first open.

None for the agent panel (BA-231, ADR-0029): `panelItems` and `workflowState` on sessions are new optional fields; visuals made before are synthesized into the item list at read time (3.4.4), so no stored document is rewritten.

None for the eval run statuses and summary (BA-184): `eval_runs` gains `judge`, `summary`, and `category`, `status` and `criterion` on its results and checks; no field is renamed, and older records are read with the defaults of section 3.8 (like M10, a read-time tolerance, never a rewrite). Covered by `eval-runs.repository.spec.ts`.

Tests: the table/field renames (M1-M3), M14, M15, M16, M17, M18b and M4/M5 are covered by `database.module.spec.ts` and the repository/workspace specs.

---

## 7. External databases

Nothing. Until 2026-11-12 the Intellify RFP API (ADR-0027 in [architecture.md](architecture.md), now superseded) wrote RFP records to a schema `rfp` in the Intellify PostgreSQL database. The API was removed and nothing reads or writes that schema any more; it is **left in place** in any database that has it, with its data, and is not migrated or dropped. Its former DDL is in the history of this file. The `intellify` Testing Data fixture (a Postgres sample with the 49-table Intellify data model, [testing-data](../capabilities/testing-data/spec.md) R2) is unaffected: it is an ordinary sample like the others and the app reaches it only as a datasource.

## Open questions, gaps and discrepancies

- **Datasource credentials are stored in plaintext** in `connections` (only masked in API views); `CryptoService` is used only for the LLM API key. REST `headers` are neither encrypted nor masked, so a secret placed in a custom header is returned to the renderer verbatim. Open question: is encrypting datasource secrets (and masking headers) in scope?
- **Two different data-dir fallbacks** when `APP_DATA_DIR` is unset: `app.sqlite` uses `<cwd>/data`, the agent stores and workspaces use `<INIT_CWD|PWD|cwd>/data`. They coincide in normal runs but can diverge (e.g. Mastra Studio changes `cwd`). Open question: should both use one resolver?
- **Version overwrite after revert.** Tailoring/repairing always writes version `currentVersion + 1`. After reverting from v3 to v1, the next tailoring writes `v2/`, overwriting the existing v2 directory and appending a second `{version: 2}` entry to `versions`. Open question: should the next version number be `max(versions) + 1`?
- **Verified-query id instability**: re-approving the same answer replaces `id` with a fresh uuid (the upsert patch carries a new id), which can orphan `metrics.sourceVerifiedQueryId`.
- **Eval runs left `running`** after a crash are never reconciled; the in-code comment on the service still says runs are in-memory although they are persisted.
- **No cascades**: deleting a session keeps its verified queries; deleting a dataset or datasource leaves dangling names/ids in sessions, datasets and eval runs. (Deleting a dataset does delete its own ontology items, 3.13.)
- **Message identity is the `at` millisecond timestamp**; two assistant messages created in the same millisecond would collide as feedback/visual/verified-query keys. Not observed, not guarded.
- **Legacy single-selection `datasets` documents** (pre-`name` era) are ignored by readers but their exact shape is not documented anywhere in the code. Open question: can they be dropped?
- **Electron `userData` name when unpackaged**: the profile name is derived from the packaged `productName` (`Halo Workbench`); for an unpackaged `electron .` run the name derives from the package name (`frontend`), so dev data lands in a different directory. Not verified.
- Mastra's own `mastra.sqlite` / `observability.duckdb` internals are intentionally not specified; a rebuild on another stack only needs equivalent conversation memory (last-40 replay, thread = resource = session id) and may drop the observability store.
