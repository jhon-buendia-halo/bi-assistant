# Architecture

Architectural decisions recorded against the [C4 model](https://c4model.com/) (System Context → Containers → Components → Code). See *Architecture convention* in [CLAUDE.md](../../CLAUDE.md). This file describes the current implementation; see *Stack neutrality* in [specs/README.md](../README.md). ADRs are never edited in substance — supersede them with a new ADR.

ADR template:

```
#### ADR-NNNN — <Title>
- **Status:** Proposed | Accepted | Superseded by ADR-NNNN
- **Date:** YYYY-MM-DD
- **Context:**
- **Decision:**
- **Consequences:**
```

The ADRs below marked *retroactive* document decisions already in place when this file was created. Their operational detail lives in the other system specs: [tech-stack.md](tech-stack.md), [delivery.md](delivery.md), [data-model.md](data-model.md), [agents.md](agents.md) and [api.md](api.md).

## Level 1 — System Context

```mermaid
flowchart LR
  analyst["Analyst<br/>(person)"]

  subgraph qti["Questions to Insights"]
    system["Questions to Insights<br/>(Electron desktop app<br/>or npx web app)"]
  end

  subgraph sources["User datasources"]
    pg[("PostgreSQL")]
    dbx[("Databricks SQL warehouse")]
    rest["REST / OpenAPI services"]
  end

  subgraph llms["LLM providers"]
    lenai["LenAI<br/>(OpenAI-compatible gateway)"]
    anthropic["Anthropic API"]
    openai["OpenAI API<br/>(configured, or OPENAI_API_KEY fallback)"]
    custom["Custom model endpoint<br/>(self-hosted or gateway; OpenAI- or Anthropic-compatible; ADR-0032)"]
    copilot["GitHub Copilot<br/>(user's seat via the local Copilot runtime; ADR-0037)"]
  end

  subgraph gh["GitHub (distribution)"]
    releases["GitHub Releases<br/>(desktop installers)"]
    packages["GitHub Packages<br/>(npm package)"]
  end

  analyst -->|"asks questions, tailors visuals"| system
  analyst -->|"downloads installer"| releases
  analyst -->|"npx / npm i -g (read:packages PAT)"| packages
  system -->|"read-only SQL, schema discovery, sample rows"| pg
  system -->|"read-only SQL, catalog discovery"| dbx
  system -->|"HTTP requests, OpenAPI discovery"| rest
  system -->|"chat completions (HTTPS)"| lenai
  system -->|"messages API (HTTPS, API key)"| anthropic
  system -->|"chat completions (HTTPS)"| openai
  system -->|"chat completions or messages API (HTTP or HTTPS, optional key)"| custom
  system -->|"Copilot SDK over a local runtime (machine's GitHub login)"| copilot
```

*System context: the analyst uses Questions to Insights, which queries the user's datasources (PostgreSQL, Databricks, REST/OpenAPI), calls the configured LLM provider (a public API, LenAI or a custom model endpoint the user points it at), and is distributed through GitHub Releases and GitHub Packages.*


The user asks questions of their data in plain language; Questions to Insights answers with SQL, results, and interactive visuals. External systems: the user's datasources (PostgreSQL, Databricks SQL, REST/OpenAPI), an LLM provider (OpenAI-compatible / LenAI, Anthropic, OpenAI, or a custom endpoint that speaks the OpenAI or Anthropic API, such as Ollama, LM Studio, vLLM, LiteLLM or a relay; ADR-0032, or the user's GitHub Copilot seat through the official Copilot SDK; ADR-0037), GitHub (releases, GitHub Packages). There is one user, a built-in super admin who is always the caller and never signs in (ADR-0030).

## Level 2 — Containers

```mermaid
flowchart TB
  analyst["Analyst"]

  subgraph desktop["Desktop delivery (Electron)"]
    main["Electron main process<br/>(frontend/electron/main.cjs)"]
    preload["Preload bridge<br/>(electron/preload.cjs)"]
    renderer["Angular renderer<br/>(frontend/src)"]
  end

  subgraph web["Web delivery (npm package)"]
    browser["Browser tab<br/>(bundled Angular build)"]
    cli["npm CLI<br/>(backend/src/cli.ts)"]
  end

  backend["NestJS backend<br/>(backend/src, createApp)<br/>API + Mastra agents"]

  subgraph data["APP_DATA_DIR (userData, or ~/.questions-to-insights for the CLI)"]
    appdb[("app.sqlite<br/>(better-sqlite3 DocStore)")]
    mastradb[("mastra.sqlite<br/>(LibSQL memory, threads)")]
    obsdb[("observability.duckdb<br/>(Mastra traces)")]
    ws["workspaces/session-id<br/>(filesystem: visuals, reports)"]
  end

  ext["External: datasources, LLM providers"]
  devtools["Developer only: OTLP endpoint<br/>(Grafana otel-lgtm)"]
  phoenix["Developer only: Arize Phoenix"]

  analyst --> renderer
  analyst --> browser
  main -->|"spawns child process<br/>(ELECTRON_RUN_AS_NODE=1, PORT, APP_DATA_DIR, APP_SECRET)"| backend
  main -->|"readiness probe: HTTP GET /sessions"| backend
  main -->|"loadFile index.html over file://<br/>(dev: http://localhost:4200)"| renderer
  main <-->|"IPC: diagnostics, backend-status"| preload
  preload <-->|"contextBridge"| renderer
  renderer -->|"HTTP JSON + SSE (fetch stream)<br/>http://localhost:3000, CORS on"| backend
  browser -->|"HTTP same-origin: UI (public/), API, SSE"| cli
  cli -->|"in-process createApp()<br/>--port (default 3000), --host 127.0.0.1"| backend
  cli -->|"opens URL (unless --no-open)"| browser
  backend -->|"SQL (better-sqlite3)"| appdb
  backend -->|"LibSQL (@mastra/libsql)"| mastradb
  backend -->|"DuckDB (@mastra/duckdb)"| obsdb
  backend -->|"fs read/write (Mastra workspace)"| ws
  backend -->|"pg / @databricks/sql / HTTPS"| ext
  backend -.->|"OTLP traces, metrics + logs,<br/>only when developer observability is on"| devtools
  backend -.->|"agent traces (OpenInference),<br/>only when developer observability is on"| phoenix
```

*Containers: the two delivery modes (Electron spawning the backend as a child process, or the npm CLI serving backend + bundled UI to a browser) share one NestJS backend and its on-disk stores under `APP_DATA_DIR`.*


- **Electron main process** (`frontend/electron/main.cjs`) — window shell; spawns and kills the backend.
- **Angular renderer** (`frontend/src/`) — the UI.
- **NestJS backend** (`backend/src/`) — API, Mastra agents, SQLite app store, per-session workspaces.
- **npm CLI** (`backend/src/cli.ts`) — serves the same backend + bundled UI in a browser. It binds `127.0.0.1` by default (ADR-0030). How to run it: [delivery.md](delivery.md) section 4.1.

#### ADR-0001 — Electron desktop app with an Angular renderer and a NestJS child-process backend *(retroactive)*
- **Status:** Accepted
- **Date:** 2026-10-01
- **Context:** A single installable app is needed with no system Node dependency.
- **Decision:** Electron main spawns the NestJS backend with `ELECTRON_RUN_AS_NODE=1` on port 3000; the renderer talks to it over HTTP.
- **Consequences:** Packaging must stage backend `node_modules` as `extraResources`; native modules (better-sqlite3) must match Electron's ABI.

#### ADR-0002 — Ship the same app as an npm package served in the browser *(retroactive)*
- **Status:** Accepted
- **Date:** 2026-10-01
- **Context:** Developers want to run the app without installing a desktop build.
- **Decision:** The backend is the npm package; it bundles the Angular build and serves it same-origin via `createApp()` with a SPA fallback.
- **Consequences:** Separate default data dir (`~/.questions-to-insights`) to avoid SQLite lock contention with the desktop app; `API_BASE_URL` differs by runtime.

#### ADR-0006 — Opt-in developer observability through OpenTelemetry, Arize Phoenix and Grafana `otel-lgtm`
- **Status:** Accepted
- **Date:** 2026-10-05
- **Context:**
  - Agent traces only reach `observability.duckdb`, which has no viewer. Nest and agent logs are two unlinked streams, and HTTP, Postgres and connector calls aren't traced at all. Developers need a local view of all of it ([BA-111](https://halo-powered.atlassian.net/browse/BA-111)).
  - End-user installs must not change: no new exporters, no network traffic, the same embedded stores.
  - OpenTelemetry auto-instrumentation only patches modules loaded after the SDK starts. `APP_DATA_DIR` is already read at import time.
- **Decision:**
  - Two new external systems, used only on a developer's machine: **Arize Phoenix** for agent and LLM traces, and **Grafana `otel-lgtm`** (OTLP collector, Tempo, Loki, Prometheus) for HTTP, NestJS, Postgres and connector traces, metrics and logs. Both run from an opt-in `observability` Docker Compose profile.
  - A **Developer observability** setting (enabled flag, Phoenix endpoint, OTLP endpoint), off by default and edited in a "Developer" Settings section. It is stored as a JSON file under `APP_DATA_DIR`, not in `app.sqlite`, so the entry points can read it synchronously before any app module loads.
  - The backend entry points (`main.ts`, `cli.ts`) read the file first. Only when it is enabled do they start the OpenTelemetry Node SDK with auto-instrumentation. Then they dynamically import the app. When it is off, no OpenTelemetry or exporter module is imported.
  - When it is enabled, the Mastra `Observability` config adds a Phoenix exporter **next to** `MastraStorageExporter`, so `observability.duckdb` keeps receiving every trace.
  - Changes apply on the next backend start. The desktop app's Restart respawns the backend child process; the npm CLI asks the developer to restart it.
  - Logs go through one pino stream with trace ids. They are exported over OTLP only when the setting is on.
- **Consequences:**
  - Each export path is behind one flag read at startup, so "off" is easy to verify: no module is loaded and no request is made.
  - `main.ts` stops importing the app statically. Load order becomes a contract that the entry points own.
  - Live switching isn't possible; the UI must make the restart explicit.
  - The developer-settings file is a new persisted shape under `APP_DATA_DIR` that the data model must record. A new dependency set (OpenTelemetry SDK, Phoenix exporter, `nestjs-pino`) ships in the package but stays unloaded by default.
  - Unreachable endpoints must never fail startup or requests. Exporters drop data instead.

#### ADR-0010 — Multi-user org server mode with Entra ID sign-in and server-enforced roles
- **Status:** Superseded by ADR-0030 (local mode amended by ADR-0012 before that)
- **Date:** 2026-10-10
- **Context:**
  - The vision used to rule out multi-user use ("no login, no roles and no shared server"). The Admin Panel epic ([BA-161](https://halo-powered.atlassian.net/browse/BA-161)) reverses that, from the Figma board "Agent Hub — E2E lifecycle (proposed)", section *Admin panel (draft)*.
  - Decisions taken with the user on 2026-10-10:
    - the organisation self-hosts the server, and Halo operates nothing;
    - today's single-user local mode stays;
    - only datasources and datasets are shared across users, plus one org-wide LLM configuration set by Platform admins;
    - the server keeps SQLite.
  - The backend already runs as a standalone web server through the npm CLI (ADR-0002) and stores everything behind `DocStore<T>` (ADR-0003). Neither has a notion of a user.
  - ADR-0008 tied a user agent's owner to "this machine" and deferred any sharing that needs a new container or sync format.
- **Decision:**
  - **Two modes, one build.** The same backend and renderer run in either mode, chosen at startup.
    - **Local mode** is the default and today's behaviour: no sign-in, and one implicit local user who holds every permission. The desktop app always runs in local mode.
    - **Org server mode** is enabled by server configuration: the identity provider's issuer, client id and secret, the public base URL, and the SCIM token. It is started through the npm CLI or its container image.
  - **No new container.** The org server is the existing web-mode backend, which serves the UI and the API from one origin. TLS and the public hostname are the organisation's reverse proxy's job. Users reach the org server from a browser. A desktop app connecting to a remote org server is out of scope for BA-161.
  - **Identity: OpenID Connect against Microsoft Entra ID**, authorization code flow with PKCE, run by the backend.
    - The backend issues its own session as an `HttpOnly`, `Secure`, `SameSite=Lax` cookie. No tokens are held in the renderer.
    - Generic OIDC is used, so another provider can follow without a new ADR.
  - **Directory: SCIM 2.0 inbound.** The backend exposes `/scim/v2/Users` and `/scim/v2/Groups`, protected by a bearer token, and Entra ID's provisioning service pushes to them.
    - A user who signs in before being provisioned is created just in time from their ID token claims.
    - Groups from the directory are read-only in the app.
  - **Authorization: roles and permissions in the backend.**
    - Five built-in roles: User, Maker, Data owner (scoped to one datasource), Approver and Platform admin. A fixed permission matrix maps roles to permissions.
    - A user's roles are the union of direct assignments and group-to-role mappings.
    - Every route declares the permission it needs, and one global guard checks it. The renderer reads the caller's permissions only to show or hide controls.
  - **Data ownership.**
    - Private documents gain an `ownerId`: sessions, visuals and their workspaces, memory threads, agents, ontology items, verified queries, metrics and eval runs. Repositories scope every read and write to the caller.
    - Datasources and datasets are org-wide, with no owner filter.
    - In local mode, every document belongs to the local user, so existing data needs no rewrite: a missing `ownerId` reads as the local user.
  - **Storage stays SQLite (ADR-0003).** New collections hold users, groups, group memberships, role assignments, group-to-role mappings, sign-in sessions and activity events. Activity events feed the admin overview's active-user counts and recent activity.
- **Consequences:**
  - ADR-0008's "owner is this machine" becomes "owner is a user". Agent ownership can be transferred. Sharing agents beyond their owner stays out of scope, for a later Requests/Registry epic.
  - Every repository must apply the owner scope. A missed one leaks one user's data to another, so an API test per collection must prove isolation between two users.
  - SQLite has a single writer, which limits concurrency. That is acceptable for one organisation's server at expected team sizes. Moving to PostgreSQL behind `DocStore<T>` would need its own ADR.
  - The server now accepts traffic beyond `127.0.0.1`, so the web-mode binding (non-functional N3) gains an org-server setting. CSRF protection and secure cookies become requirements.
  - The agent memory store (Mastra) must also be scoped per user. In org server mode the LLM configuration is org-wide and only Platform admins can change it, coordinated with [BA-159](https://halo-powered.atlassian.net/browse/BA-159).
  - The E2E harness needs a local OIDC stub and a SCIM client to drive org server mode without a real Entra ID tenant.

#### ADR-0011 — Backend-run OIDC with `openid-client`, an opaque session cookie and an Origin check
- **Status:** Superseded by ADR-0030
- **Date:** 2026-10-10
- **Context:**
  - ADR-0010 puts sign-in in the backend, and Entra ID is the first provider.
  - The backend compiles to CommonJS and Jest can't load ESM-only packages (see the BA-152 retrospective).
  - The renderer calls the API with `HttpClient` and with raw `fetch` for streams. It sends no custom header today.
  - `openid-client@5` is already present through `@databricks/sql`, but that version is maintenance-only.
- **Decision:**
  - **OIDC client:** `openid-client@6`, imported lazily (`await import()`), the same way `cli.ts` and `main.ts` load ESM. It sits behind an `OidcClient` interface so unit tests mock it. The flow is the authorization code flow with PKCE, `state` and `nonce`, held during the round trip in a short-lived `HttpOnly` cookie.
  - **Session:**
    - The backend keeps no JWT. A session is an opaque 32-byte random id stored in an `auth_sessions` collection (SQLite, ADR-0003) and sent as an `HttpOnly; SameSite=Lax; Path=/` cookie.
    - The cookie is `Secure` unless the public base URL is `http://` (development and E2E only).
    - Behind the organisation's TLS proxy the app sets `trust proxy`.
  - **CSRF:** `SameSite=Lax`, plus a check that every non-GET request in org mode carries an `Origin` (or `Referer`) matching the public base URL. SCIM is exempt, because it uses a bearer token and no cookie.
  - **SCIM:** a hand-written controller covering the subset Entra ID's provisioning service sends. No library.
  - **Current user:** propagated with `AsyncLocalStorage`, so tool calls, SSE streams and background jobs started inside a request run as the caller without request-scoped providers.
- **Consequences:**
  - One new runtime dependency (`openid-client`). The E2E tests use a hand-rolled OIDC stub on `node:http` and `node:crypto` instead of a full provider.
  - A session can be revoked at once by deleting its document. Every request in org mode costs one store read.
  - Background jobs must capture the owner when they start, and re-enter it if they outlive the request.

#### ADR-0012 — Local mode signs in as one of five seeded personas, with a bearer-token auth session
- **Status:** Superseded by ADR-0030
- **Date:** 2026-10-11
- **Context:**
  - ADR-0010 kept local mode as "no sign-in, and one implicit local user who holds every permission". So local mode and the desktop app had no roles, no owner scoping and no Admin area: nobody could try what a User, a Maker or an Approver sees without standing up an org server.
  - In local mode no document carried an `ownerId`, and owner scoping was skipped ("a missing `ownerId` reads as the local user").
  - The desktop renderer is loaded from `file://`, so ADR-0011's `SameSite=Lax` session cookie set by `http://localhost:3000` never reaches the backend on its requests.
  - The user delegated the decisions on 2026-10-11, after PR #69 shipped the org server: local and org mode should behave the same.
- **Decision:**
  - **Five seeded personas.** In local mode the backend ensures five directory users with fixed ids: Demo User (`local`), Uma User (`local-uma`), Mark Maker (`local-mark`), Dana Data Owner (`local-dana`) and Avery Approver (`local-avery`). Mark, Avery and Dana get their roles once; Dana is Data owner of every datasource. Demo User is always a Platform admin, as a bootstrap admin.
  - **A sign-in page without a password.** It lists the active directory users; choosing one starts an auth session. There's no automatic sign-in.
  - **Same session, different transport.** Local auth sessions are the same `auth_sessions` documents as on an org server, but the token is answered in the sign-in response, kept in browser storage and sent as `Authorization: Bearer <token>`. The cookie is org-only, and local mode has no `Origin` check. A local session has no idle timeout and ends at Sign out or 30 days after sign-in.
  - **Same enforcement.** Roles, the permission guard and owner scoping apply in local mode exactly as on an org server. Migration M13 gives every ownerless document to Demo User (`ownerId: "local"`), so existing data stays with the user who had it.
  - **One mechanism for desktop and web.** The desktop app and the npx web app in local mode sign in the same way, so the web E2E suite covers the desktop path. The desktop app's readiness probe becomes `GET /me`, ready on 200 or 401.
- **Consequences:**
  - Local mode is not a security boundary: anyone who can reach the local backend can sign in as any persona. It's a way to see each role, not to protect data (non-functional N67).
  - `GET /me` answers 401 when nobody is signed in, in both modes. For Demo User it reports Platform admin with source `bootstrap`.
  - Nothing runs as the local user by default any more. Code outside a request, such as the eval CLI, must run as Demo User explicitly.
  - A data folder used in local mode and then opened by an org server shows none of its private items there: they belong to `local`, which is no org user.

#### ADR-0027 — The Intellify RFP API: a second NestJS service in the backend package, API-key protected, with its own `rfp` schema
- **Status:** Superseded (2026-11-12): the RFP Builder and the Intellify RFP API were removed from the product (roadmap "Remove the RFP Builder and the Intellify RFP API"). The text below is kept as history; the `rfp` schema in an existing Intellify database and any stored RFP data are left in place and unused.
- **Date:** 2026-10-14
- **Context:**
  - The RFP Builder agent (ADR-0028) must reach the Intellify data model (the `intellify` fixture, BA-212) only through a REST API that we build, and must save the state of an RFP so a consultant can resume it.
  - The app reaches external data only through datasources (ADR-0005's connectors; the REST kind reads OpenAPI specs and sends an API key header), and its SQL path is read-only by design (datasources R33-R35). The RFP needs writes.
  - The backend already runs as one NestJS application in three deliveries (Electron child process, npm CLI, org server; ADR-0001, ADR-0002). A second process would need supervision in each.
- **Decision:**
  - **A second NestJS application** lives at `backend/src/intellify-api/`, compiled by the same build, with its own module tree, port (`INTELLIFY_API_PORT`, default 3100), authentication (`X-API-Key`), error shape, OpenAPI document (`GET /openapi.json`) and PostgreSQL pool. It imports nothing from the app's modules and the app calls it only over HTTP.
  - **Embedded by default, standalone on demand.** `createApp()` starts it in-process after the app listens unless `INTELLIFY_API=off`; `node dist/intellify-api/main.js` runs it alone. The only in-process link is a value (`IntellifyApiInfo`: URL and key) that the Testing Data loader uses to register the API as a REST datasource.
  - **Reads are read-only, writes are confined.** Reads over `intellify.*` run in `READ ONLY` transactions. Writes go only to a new `rfp` schema in the same database (`rfp.rfps`, `rfp_lines`, `rfp_carriers`, `rfp_requirements`, `rfp_timeline`, `rfp.schema_migrations`), created by versioned SQL migrations the API applies at start under an advisory lock. No foreign key crosses the schemas, because the Intellify loader drops `intellify` with CASCADE.
  - **The package is a projection of the record.** The API renders the RFP document (Markdown, and PDF with pdfkit), the exhibits (CSV) and a zip from the stored record and the live Intellify data, so any client gets the same package.
- **Consequences:**
  - Two new dependencies (`@nestjs/swagger`, `pdfkit`), both pure JavaScript; the packaged desktop app grows accordingly.
  - A new container in the C4 model and a new external database coordinate set (`INTELLIFY_DB_*`); data-model.md documents the `rfp` schema and api.md the API's routes, since `check-specs.py` covers every controller under `backend/src`.
  - The API key is the whole access boundary: records carry `created_by` as an attribute only. Per-user access would need the app's auth to be forwarded, which is deferred.
  - A missing or stopped database degrades the API (503, `/health` down) without stopping the app.

## Level 3 — Components

**Backend**

```mermaid
flowchart LR
  subgraph modules["Feature modules (backend/src/modules)"]
    sessions["SessionsModule<br/>(SessionsService)"]
    visualization["VisualizationService<br/>(sessions module)"]
    agentsmod["AgentsModule<br/>(AgentsService, EvalRunsService)"]
    deep["DeepAnalysisModule"]
    ontology["OntologyModule"]
    datasets["DatasetsModule"]
    datasources["DatasourcesModule<br/>(postgres, databricks, rest connectors)"]
    testing["TestingDataModule"]
    synthdata["SyntheticDataModule<br/>(sampled profile, generator, dialect writers, CSV and Excel exports; ADR-0039)"]
    metrics["MetricsModule"]
    verified["VerifiedQueriesModule"]
    llm["LlmModule<br/>(LlmService)"]
  end

  subgraph infra["infrastructure"]
    docstore[("DatabaseModule<br/>DocStore tokens, app.sqlite")]
    crypto["CryptoModule"]
  end

  subgraph mastra["mastra/"]
    mastrasvc["MastraService<br/>(getAgent, streamWorkflow, ensureSessionWorkspace)"]
    turnwf["workflows/<br/>(qti-v2-turn; ADR-0034, ADR-0040, ADR-0042)"]
    toolsvc["tool-services<br/>(setDatasetToolServices bridge)"]
    resolver["model-resolver<br/>(setAgentModelResolver)"]
    assistant["assistant agent"]
    designer["visualization agent"]
    sqlagents["sql-fixer, sql-verifier agents"]
    tools["tools/<br/>(dataset, create/update_visual, ask_clarification)"]
    skills["skills/<br/>(built-in only; declared per agent; ADR-0018, ADR-0021)"]
    evals["evals/<br/>(assistant evals, eval-judge agent)"]
  end

  sessions --> visualization
  sessions --> datasets
  sessions --> datasources
  sessions --> llm
  sessions --> verified
  sessions --> metrics
  sessions --> ontology
  sessions -->|"assistant, sql-fixer, sql-verifier"| mastrasvc
  sessions -->|"every streamed turn: one workflow run"| mastrasvc
  sessions -->|"installs on init"| toolsvc
  visualization -->|"visualization agent, workspace fs"| mastrasvc
  agentsmod --> sessions
  agentsmod --> ontology
  agentsmod --> datasources
  agentsmod --> datasets
  agentsmod -->|"list agents"| mastrasvc
  agentsmod -->|"runs eval cases"| evals
  deep --> sessions
  deep -->|"assistant"| mastrasvc
  ontology --> datasets
  datasets --> datasources
  testing --> datasources
  testing --> datasets
  synthdata -->|"RowSampler on the profilers"| datasources
  synthdata --> datasets
  metrics --> verified
  llm --> crypto
  llm -->|"installs on init"| resolver
  modules -->|"repositories inject collection tokens"| docstore

  mastrasvc --> assistant
  mastrasvc --> designer
  mastrasvc --> sqlagents
  mastrasvc --> turnwf
  turnwf -.->|"agent step calls back into the session turn"| sessions
  assistant --> tools
  assistant -.->|"its skills (catalog + skill tools)"| skills
  designer -.->|"interactive-visuals (pipeline-loaded)"| skills
  tools -->|"getDatasetToolServices()"| toolsvc
  evals --> assistant
  assistant -.->|"model: async resolveAgentModel()"| resolver
```

*Since 2026-11-26 (ADR-0059) the `assistant`, `visualization` and `sql-verifier` nodes below are historical: user agents run on Elena (`insights-lead`).* *Backend components: NestJS feature modules and their constructor-level dependencies, the `DocStore` behind every repository, and the `mastra/` harness reached only through `MastraService` plus the two DI bridges (`tool-services`, `model-resolver`) installed on module init. Every streamed chat turn is one run of a registered turn workflow ([agents.md](agents.md) 5.1): `agent-turn` (one `answer` step) for every other session; the turn workflow of Answer a Business Question (`qti-v2-turn`, then `answer-business-question`) was removed on 2026-11-23, and Avery + Michael's own workflow `orchestrated-answer-michael` (agents.md 5.23) runs the turns of the run host. `SessionsService` starts the run through `MastraService.streamWorkflow` and hands it the turn's agent call on the run's `RequestContext`; the agent step calls back into it, so the agent, its context and its tools are chosen by the session code, never per registered workflow (ADR-0040).*

**Frontend**

```mermaid
flowchart LR
  subgraph shell["App shell (app.ts, single page, no routes)"]
    app["App component<br/>(layout, panel wiring)"]
  end

  subgraph features["features/"]
    sessions["sessions<br/>(session-chat, interactive-visual-panel, sessions-api)"]
    datasets["datasets<br/>(catalog-browser, dataset-list, entity-details, metrics-panel)"]
    datasources["datasources<br/>(datasource-config, datasources-api)"]
    ontology["ontology<br/>(ontology-panel, ontology-form)"]
    llm["llm<br/>(llm-config, llm-api)"]
    agents["agents<br/>(agent-hub, agent-card, agent-detail, eval-trace)"]
    testing["testing-data<br/>(testing-data-config)"]
    synthdata["synthetic-data<br/>(synthetic-data-panel, sampled-table-card, synthetic-data-api)"]
  end

  subgraph core["core/"]
    config["config<br/>(API_BASE_URL, app-version)"]
    toast["toast<br/>(ToastService)"]
    diagnostics["diagnostics<br/>(DiagnosticsService, log-runs)"]
    status["backend-status<br/>(BackendStatusService)"]
  end

  subgraph shared["shared/"]
    sharedui["components: backend-status-banner,<br/>system-logs-panel, toast-container, app-logo;<br/>pipes: markdown"]
  end

  backend["NestJS backend<br/>(HTTP + SSE)"]
  desktop["Electron preload<br/>(window.desktop, window.systemDiagnostics)"]

  app --> sessions
  app --> datasets
  app --> datasources
  app --> llm
  app --> agents
  app --> testing
  app --> sharedui
  app --> diagnostics
  datasets --> datasources
  datasets --> ontology
  datasets --> synthdata
  ontology --> datasets
  agents --> datasources
  testing --> datasources
  sessions --> sharedui
  features -->|"API_BASE_URL"| config
  features -->|"notifications"| toast
  toast --> diagnostics
  sharedui --> status
  sharedui --> diagnostics
  features -->|"*-api services: HTTP JSON, SSE stream"| backend
  status -.->|"onBackendStatus IPC"| desktop
  diagnostics -.->|"IPC: list, record, export"| desktop
```

*Frontend components: a single-page shell (`app.ts`, no routes) composes every feature directly; features call the backend through their own `*-api` services using `core/config`, and `core` services talk to Electron via the preload bridge.*


#### ADR-0003 — SQLite document store behind a `DocStore<T>` interface *(retroactive)*
- **Status:** Accepted
- **Date:** 2026-10-01
- **Context:** Small embedded persistence with flexible documents.
- **Decision:** One better-sqlite3 table per collection, JSON documents, injection token per collection (`database.module.ts`).
- **Consequences:** Renaming collections or persisted fields needs explicit migrations (`LEGACY_TABLE_NAMES`, `LEGACY_DOC_FIELDS`).

#### ADR-0004 — Mastra as the agentic harness *(retroactive)*
- **Status:** Accepted; amended by ADR-0040 (the instance registers the `agent-turn` workflow too, and since its 1.23.9 amendment the `seq-text-demo` run workflow); amended by ADR-0042 (only `qti-v2-turn` remains a workflow; `seq-text-demo` is removed); amended by ADR-0041 (one workspace per run; runs keep no lasting memory)
- **Date:** 2026-10-01
- **Context:** Agents need tools, memory, and a provider-agnostic model layer.
- **Decision:** Standalone Mastra instance wrapped by `MastraService`; models resolved at call time from persisted LLM settings; LibSQL memory; one filesystem workspace per session.
- **Consequences:** The rest of the backend stays Mastra-agnostic; provider quirks are handled in `model-compat.ts`.

#### ADR-0005 — Visuals as versioned conversation participants *(retroactive)*
- **Status:** Accepted; amended by ADR-0041 (visuals are created by runs); amended by ADR-0059 (2026-11-26: nothing creates or tailors a visual any more; stored visuals are viewed, reverted and refreshed)
- **Date:** 2026-10-01
- **Context:** Users tailor visuals iteratively from the chat.
- **Decision:** `create_visual` / `update_visual` tools drive a designer sub-agent; each edit writes a new `v<N>` directory; revert moves a pointer; a fixed, transcript-derived frame provides readable context.
- **Consequences:** Readability does not depend on designer-model output; storage grows per version.

#### ADR-0007 — Themeable renderer: semantic design tokens, a bundled webfont and a System / Light / Dark preference
- **Status:** Accepted; its *Preference* storage and default superseded by ADR-0009; its token values and Noto Sans superseded by ADR-0044
- **Date:** 2026-10-09
- **Context:**
  - The renderer is dark-only. Its colours are hardcoded per component as Tailwind arbitrary values (`bg-[#232323]`, `zinc-*`), and it has no theme file and no CSS variables ([ui.md](ui.md) §6).
  - The Agentic Hub look and feel of the time (since replaced by Halo Powered, ADR-0044) ([BA-141](https://halo-powered.atlassian.net/browse/BA-141)) needs a light theme and a navy dark theme derived from it, switchable at runtime. With hardcoded values, each theme would need a second class on every element.
  - The renderer loads over `file://` in the desktop app and must work offline, so it can't fetch fonts from a CDN.
- **Decision:**
  - **Semantic tokens.** Colours, radii and shadows become CSS custom properties named by role (surface, card, text, border, primary, status), not by value. A `data-theme="light" | "dark"` attribute on the root element selects one of two token sets. The tokens are mapped into Tailwind v4 through `@theme`, so components use role utilities (`bg-surface`, `text-muted`), never hex values or palette shades.
  - **Preference.** System (the default), Light or Dark, stored on the renderer like the right-panel width. System follows `prefers-color-scheme` and updates live when the OS changes. The resolved theme is set before first paint, so there is no flash of the wrong theme. The Electron window background matches the resolved theme.
  - **Webfont.** One open-licence sans-serif family is bundled with the renderer as local assets and loaded with `@font-face`. The system font stack stays as the fallback.
- **Consequences:**
  - Every component that uses hardcoded colours must move to tokens. The BA-141 stories do this screen by screen, and finished screens must have no arbitrary colour values left.
  - Both themes have to pass the axe scan, and visual baselines are captured per theme.
  - The renderer bundle grows by the font files.
  - The theme preference is a new persisted renderer key that [data-model.md](data-model.md) must record.
  - The theme is per renderer origin, so the desktop app and the npm CLI's browser tab can hold different preferences.

#### ADR-0008 — User-built agents are stored configurations of the assistant
- **Status:** Accepted; which tools and skills a user agent gets is narrowed by ADR-0022; the core prompt it layers on becomes editable by ADR-0026; narrowed by ADR-0028 (sessions may bind to a built-in agent); amended by ADR-0040 (a user agent's sessions run its one-step workflow, removed by ADR-0042); amended by ADR-0041 (user agents run as one-step run workflows; the preview becomes a draft run); amended by ADR-0059 (2026-11-26): a user agent no longer runs on the `assistant` (removed) but on Elena's conversation engine; the stored configuration, the Live/draft split and the Try it draft are unchanged
- **Date:** 2026-10-09
- **Context:**
  - The Agent Hub ([BA-150](https://halo-powered.atlassian.net/browse/BA-150)) lets users build their own agents: a name, a description, instructions, datasets, starter questions and an optional model override. Each one is drafted, published and chatted with.
  - Mastra agents are registered in code at startup (ADR-0004, `src/mastra/index.ts`). Registering an agent per user definition at runtime would mean re-registering on every edit and would bypass the assistant's tools, memory and guards.
  - The assistant's safety comes from code that must hold whatever the prompt says: the read-only SQL guard, grounding checks, SQL repair and trust signals. Its prompt must still start with the fixed identity line, and an E2E asserts this.
  - The app is local-first with no accounts, so "owner" can only mean "this machine".
- **Decision:**
  - A user agent is a **document** in a new `agents` collection, not a Mastra agent. Each document holds a `draft` and an optional `live` version of the configuration, plus `pinned`. Pin state for the built-in agents is stored separately, keyed by registry key.
  - A session started from an agent stores the agent id. Each turn runs the existing `assistant` and applies the agent's **Live** configuration:
    - its instructions as an extra, labelled per-turn system context block after the base prompt and the knowledge block;
    - its datasets as the session's datasets;
    - its model or reasoning-effort override through the turn's request context, read by `resolveAgentModel()`.
  - Try it (since 1.23.23, ADR-0041) applies the **draft** the same way, as a draft run (api.md 129) on a host and workspace that are discarded when the run ends; the preview chat it replaced was a thread that was not stored as a session.
  - The built-in agents stay in the code registry. The hub merges them (Official: `assistant`; System: the helpers) with the user agents from the collection.
- **Consequences:**
  - User agents inherit every assistant tool, guard and fix automatically. They can't add tools or relax the guard.
  - Editing a Live agent never changes a running session until it is published. Deleting an agent leaves sessions pointing at a missing id, so they fall back to the plain assistant.
  - Adds a collection, and an optional field on `sessions` (no migration: absent means the plain assistant).
  - Sharing across machines, teams and owners would need a new container or a sync format. That is deferred and would supersede the "this machine" ownership here.


#### ADR-0009 — UI preferences live in the backend, with a browser cache for the first paint
- **Status:** Accepted; the per-user document (ADR-0010) removed by ADR-0030
- **Date:** 2026-10-10
- **Context:**
  - ADR-0007 stored the theme choice in the renderer's browser storage, defaulting to System, and the navigation drawer was never remembered (app-shell R2).
  - The user wants the app to open in the Light theme with the drawer expanded, and any change the user makes to either to be stored in the database ([BA-168](https://halo-powered.atlassian.net/browse/BA-168)).
  - Browser storage is per renderer origin and per port, so the desktop app, a CLI tab on another port and a fresh browser profile each lose the choice.
  - The theme must still apply before the first paint (app-shell R42), which a backend round trip can't guarantee.
- **Decision:**
  - **Source of truth.** One `ui-preferences` document in the existing `settings` collection holds the theme choice and the drawer state, read and written through `GET` / `PUT /ui-preferences`. It belongs to the data directory, so every renderer on that data shares it.
  - **Defaults.** Nothing stored means Light and an expanded drawer. System stays a choice, no longer the default.
  - **First-paint cache.** The renderer keeps a browser-storage copy of the theme (and of the drawer state) and applies it before boot, then reconciles with the backend once it answers; the backend wins.
  - **One-time move.** A theme chosen before this change, found in browser storage while the backend has none, is written to the backend once.
- **Consequences:**
  - A new `settings` key and two endpoints; no new collection and no table migration.
  - A renderer whose cache disagrees with the backend (another renderer changed the choice) shows its cached theme for one frame, then switches.
  - Existing users who never chose a theme move from System to Light.

#### ADR-0015 — Golden dataset as data files with one reference query per dialect; Databricks as a register-only fixture kind
- **Status:** Accepted (2026-10-13, with the BA-9 epic spec)
- **Date:** 2026-10-12
- **Context:**
  - Three eval harnesses exist, each with its own format: the in-app suite (30 cases written as TypeScript in `backend/src/mastra/evals/assistant.evals.ts`), the golden set (`backend/eval/golden-set.json`, 9 cases, `npm run eval`) and the answer-quality gate (`backend/scripts/check-answers.ts`, 4 checks). They give no shared number and carry no category; adding a question is a code change; a wrong reference query is found only during a run that has already spent model tokens ([research 2.1](../../docs/research/BA-9.md#21-what-exists-on-main-at-v0300)).
  - The same questions must run on PostgreSQL, Databricks SQL and SQLite (the REST connector's engine), so that a regression on one datasource kind shows as that kind's regression. Today a case holds one reference query, the REST set swaps in SQLite references for 5 of its 10 cases, and the dataset preflight rejects a Databricks datasource.
  - A Databricks warehouse is external and billed per second; Docker Compose cannot start it the way it starts the World Cup PostgreSQL. The REST fixture already solves the same problem: it is register-only and names a setup script ([BA-9](https://halo-powered.atlassian.net/browse/BA-9), plan in [docs/plans/BA-9.md](../../docs/plans/BA-9.md)).
- **Decision:**
  - **Cases are data, not code.** One file per question set under `backend/src/mastra/evals/sets/`, loaded by the suite. A case is `{ id, category, tags, question, intent, checks: [{ type, args, criterion }], judgeRubric, expectedSql: { postgres, databricks, sqlite }, resultSetOptions, knowledge, turns }`, plus its dev or held-out split. The loader refuses a case without a category, or one missing a reference for a dialect its set supports.
  - **One reference query per dialect**, each run on its fixture by a validator (`npm run eval:validate`) with no model call, before it is committed.
  - **Databricks is a fixture kind.** `SampleFixture.datasourceKind` gains `'databricks'`. Like REST, the fixture is register-only: the Testing Data panel refuses to load it and names the setup script, `backend/scripts/setup-fixture-databricks.ts`, which loads a fixture's rows into `<catalog>.<schema>` and registers the datasource and dataset in a running backend. The eval preflight accepts the kind.
  - **One source of truth per fixture, the same rows on every kind** (added 2026-10-13). World Cup, finance and marketing analytics each run on PostgreSQL, Databricks and REST. The fixture's seeded PostgreSQL generator writes the rows; a dump script exports the schema to JSON; the local REST server serves that dump (`--fixture <name>`, with the same behaviour switches) and the Databricks loader, `backend/scripts/setup-fixture-databricks.ts --fixture <name>` in place of a World Cup-only script, loads it into `<catalog>.<schema>`.
- **Consequences:**
  - A question is added and reviewed in a pull request without reading code, and a broken reference fails in seconds at no token cost.
  - Every case needs up to three reference queries; a set declares which dialects it supports, and the validator holds it to that.
  - A difference between kinds on the same question points at the connector or the dialect, not at the data, because the rows are identical by construction. Every domain fixture costs a dump and a reference per dialect.
  - Databricks runs depend on a workspace, warehouse, token and catalog outside the repository, and stay on demand rather than in the nightly CI because of cost.
  - The case shape and the new run fields are recorded in [data-model.md](data-model.md) when they land; runs made before them compare on verdicts only, as today.
  - `npm run eval` and `backend/eval/` are removed when the cases move; `check-answers.ts` retires once runs have repeats.
  - Cases stored as inputs plus expectations keep an export to Databricks Genie benchmarks or MLflow evaluation datasets possible later.

#### ADR-0018 — Agent know-how as app-owned skills with progressive disclosure, declared per agent
- **Status:** Accepted; partly superseded by ADR-0019 (where skills come from, and scripts) and ADR-0020 (how on-demand skills are listed and read). ADR-0021 supersedes ADR-0019, so skills again come only from the bundle.
- **Date:** 2026-10-13
- **Context:**
  - The `assistant` sends one ~160-line system prompt on every call. It mixes rules every question needs (grounding, SQL safety) with rules only some turns need: curated knowledge, visuals, dialects. Deep analysis inlines its own phase prompts in `DeepAnalysisService`, and the designer gets the whole `interactive-visuals` skill (spec mode and freeform) on every call.
  - Mastra (ADR-0004) implements Agent Skills. A `SKILL.md` front matter holds a `name` and `description`, and the framework injects only those into an `<available_skills>` catalog. A `skill` tool loads a skill's body and `skill_read` loads any file in its folder. An agent can declare its own skills (`skills`, paths on disk, resolved per request), and they merge with the skills of its workspace.
  - Today the one skill is copied into every session workspace and discovered from there. Every agent bound to the workspace, the assistant included, sees it in its catalog, although only the designer pipeline uses it.
  - Loading by the model is probabilistic. A rule that must hold on a given turn can't depend on the model noticing it.
  - The user asked on 2026-10-13 for the SKILL.md, `phases/`, `references/` and `scripts/` layout. The workspace has no sandbox, and the packaged app ships no interpreter.
- **Decision:**
  - **App-owned skills in the bundle.** Skills live in `backend/src/mastra/skills/<name>/` and the build copies them to `dist/`. A skill is a `SKILL.md` (front matter `name` equal to the folder and a `description` that starts with "Use when", then a short phase map or router) plus the `phases/*.md` and `references/*.md` files it links.
  - **Declared per agent.** Each agent lists its skills by name in one table in code. Session workspaces no longer seed or discover skills, so an agent sees only its own catalog. Copies already in old workspaces are ignored.
  - **Two loading modes.** A skill is *on demand* when only the model can tell it applies: it is listed in the agent's catalog and loaded with `skill` / `skill_read`. A skill is *harness-loaded* when code knows the condition, such as a knowledge block being present, a deep-analysis phase or the designer's mode. The code then sends the needed body or file as a system message, and the skill is kept out of the catalog.
  - **No scripts the model runs.** Checks that have to be exact stay in TypeScript (the read-only guard, the result guards, visual-spec validation). A skill names the tool or guard that applies its rule. `scripts/` is not part of the layout.
  - **Fail at startup.** The backend validates every skill when it loads: front matter, the "Use when" description, name equal to the folder, and every linked file present. An invalid skill or a missing skills folder stops the backend before it serves.
- **Consequences:**
  - The assistant's every-turn prompt shrinks to the rules every data question needs. What a turn sends depends on the turn, and the specs say which skill reaches which call ([agents.md](agents.md) section 7).
  - On-demand skills add a tool round trip when they load, and they can fail to trigger. That's why only rules the model must judge go on demand, and evals measure them.
  - Editing a skill is a prompt change. It ships with the build and is covered by the same evals and E2E as an edit to an agent's instructions.
  - Mastra's skill catalog, tools and agent-level `skills` are framework behaviour (1.66). A Mastra upgrade re-runs the request-recording E2E that asserts what each call carries.

#### ADR-0019 — Built-in, user and project skill levels that override by name; scripts reserved for built-in skills
- **Status:** Superseded by ADR-0021 (built-in skills only). Before that, partly superseded by ADR-0020 (the script runner is built)
- **Date:** 2026-10-14
- **Context:**
  - ADR-0018 made every skill app-owned: the only skills an agent can get ship in the build, and nobody can add or adjust one without a release.
  - The user asked on 2026-10-14 for the layout of Agent Skills tools: user-level skills, and project-level skills that override them by name, each a `SKILL.md` with `phases/`, `reference/` and `scripts/`.
  - The backend runs as the desktop app, the npx CLI or a multi-user org server, so "user" and "project" need one meaning that holds in all three. The app has no organization record: one org server is one organization.
  - A script is code the model runs on the backend host. A folder anyone can drop files into would make that arbitrary code execution, on the org server as the server's own account.
- **Decision:**
  - **Three levels, later overrides earlier by name:** built-in (the bundle) < user (`<data dir>/skills/`) < project (the folder `QUESTIONS_TO_INSIGHTS_PROJECT_SKILLS_DIR` names, e.g. a checkout of the organization's skills repo). The levels mean the same in every mode. On the org server both folders are server-wide; there are no per-person skills.
  - **Read at startup.** The backend reads all three levels once when it starts. The app never writes the user or project folders.
  - **Targeting.** A new user or project skill is on demand, for the agents its optional `agents` front-matter key names (default `assistant`). Only an agent that can load a skill on demand may be named. An override keeps the agents and the loading mode of the skill it replaces.
  - **Failure isolation.** A broken built-in skill still stops the backend. A broken user or project skill is skipped, logged and shown on the agent page. An override of a harness-loaded built-in must carry every phase and reference file the built-in has, each with the same placeholders; otherwise it is skipped and the built-in stays.
  - **Scripts only for built-in skills, not built yet.** `scripts/` is reserved for built-in skills, which ship with reviewed code. They would run through one tool: arguments only (no shell), only files in the skill's `scripts/` folder, a timeout, and the output returned verbatim. No built-in skill needs a script today, so the runner is not built. User and project skills are text only: their `scripts/` is never run.
  - **Read-only Skills tab.** The agent page shows each agent's skills, the level each comes from, what it overrides, its files and their contents, and the skipped skills with their problems.
- **Consequences:**
  - A user or administrator can change an agent's instructions without a release. Such a change has no eval or review gate in the app: the Skills tab is the only place it shows, and an override of a harness-loaded skill changes chat, deep analysis or visuals for every session.
  - The first on-demand skill added at the user or project level gives the assistant the skill catalog, its usage note and the skill tools on every turn (about 1,000 characters, agents.md 7.3).
  - Eval runs and user agents run on the assistant, so they get its user and project skills too.
  - Picking up a changed skill needs a restart.
  - Adding the script runner later is one story inside the rules above.

#### ADR-0020 — A sectioned assistant prompt with the app's own skill catalog, read through `read_file`; built-in scripts run through `run_skill_script`
- **Status:** Superseded by ADR-0025 (the sectioned prompt's identity, `## Tools` and `## Working rules` stay). Its mentions of user and project skills no longer apply since ADR-0021
- **Date:** 2026-10-14
- **Context:**
  - Under ADR-0018 the framework renders the on-demand catalog, with its own usage note and a `<source>` tag, and offers `skill`, `skill_search` and `skill_read`. Neither the wording nor the tools are ours to shape.
  - The user asked on 2026-10-14 for the system prompt of Agent Skills tools: identity, `## Tools`, `## Working rules` and `## Skills`. The Skills section has fixed instructions and an `<available_skills>` list giving each skill's name, description and the path to its `SKILL.md`. The model reads skills with a file tool and runs bundled scripts instead of reading them.
  - ADR-0019 reserved scripts for built-in skills behind a restricted runner but didn't build it. A shell would run as the backend's account, for every user on the org server. The packaged app ships Node (the backend's own runtime), not Python.
- **Decision:**
  - **Sectioned prompt.** The assistant's prompt is the identity paragraph, then `## Tools` (one line per tool, generated from the tools it is given), then `## Working rules` (the existing rules, word for word), then `## Skills` when it has on-demand skills. The Skills section holds the instructions and the catalog, rendered by the app.
  - **Own catalog and `read_file`.** The assistant is no longer given framework skills, so the framework adds no catalog, usage note or skill tools. The app gives it `read_file(path)` instead: read-only, and limited to the regular files inside the folders of the skills its catalog lists.
  - **`run_skill_script`.** A built-in skill in the catalog can bundle Node scripts under `scripts/` (`.js`, `.mjs`, `.cjs`). They run through `run_skill_script(skill, script, args)`:
    - with the backend's own Node and no shell;
    - only listed files under that skill's `scripts/`, with arguments passed as an argument list;
    - with a minimal environment that carries no app secrets, the skill folder as working directory and a 30-second timeout;
    - with stdout, stderr and the exit code returned verbatim (capped).

    The tool is offered only when such a skill exists. User and project skills stay text only.
  - **`curated-knowledge` becomes on demand** (added the same day, at the user's request, before the change shipped). The built-in skill is listed in the assistant's catalog, and the knowledge block travels without its rules: the model reads them with `read_file`. `deep-analysis` stays harness-loaded, because its phase files are templates that the deep-analysis service fills and calls one by one. `interactive-visuals` stays harness-loaded, because the designer runs without tools and can't read a file.
- **Consequences:**
  - The prompt the model sees, and the one the Prompt tab shows, are the same text, catalog included. A framework upgrade can no longer change the skill wording.
  - `read_file` and `run_skill_script` are app code that touches the disk and spawns processes. Both are covered by unit tests on their limits (paths, symbolic links, size, extensions, timeout, environment).
  - No built-in skill ships a script today, so `run_skill_script` isn't offered until one does. It is tested with a fixture skill.
  - Every assistant call carries the Tools section (about 1,000 characters) and, since `curated-knowledge` is always listed, the Skills section and `read_file`.
  - Whether a knowledge rule applies now depends on the model reading the skill, which ADR-0018 avoided by loading it in code. The evals must pass at 100% before the PR (the workflow rule of 2026-10-14).

#### ADR-0021 — Built-in skills only; user and project skill levels removed
- **Status:** Accepted
- **Date:** 2026-10-14
- **Context:**
  - ADR-0019 added user (`<data dir>/skills/`) and project (`QUESTIONS_TO_INSIGHTS_PROJECT_SKILLS_DIR`) skill levels that override the built-in skills by name. Version 0.32 shipped them, with the Skills tab showing levels, overrides, warnings and skipped skills.
  - Such a skill is an unreviewed prompt change: no eval or review gate covers it, and an override of a harness-loaded skill changes chat, deep analysis or visuals for every session. On an org server it applies to every user.
  - The user decided on 2026-10-14: "delete user and project skills, for now we are going to use only the built-in skills."
- **Decision:**
  - **Built-in only.** The backend loads skills only from the bundle (`backend/src/mastra/skills/<name>/`), as ADR-0018 set out. It reads no user or project folder and no `QUESTIONS_TO_INSIGHTS_PROJECT_SKILLS_DIR`. There are no overrides by name, no skipped skills and no per-skill warnings.
  - **Fail at startup, as before.** A broken built-in skill still stops the backend.
  - **Old folders ignored.** A `<data dir>/skills/` folder left by 0.32 is neither read nor deleted, so no migration is needed.
  - **Unchanged.** Which agents get which skill and how they load (ADR-0018 as amended by ADR-0020), the sectioned prompt and catalog, `read_file` and `run_skill_script` (ADR-0020).
  - **Skills tab.** It shows each agent's skills, their loading mode, files and contents, without levels, overrides, warnings or a Skipped section. `GET /agents/:key/skills` drops the matching fields.
- **Consequences:**
  - Every skill an agent gets is reviewed in a PR and covered by the evals and E2E, like any other prompt change.
  - Changing an agent's know-how needs a release again. Someone who dropped skills into the data dir loses them silently after the update; the folder stays on disk.
  - The startup loader, the skills endpoint and the Skills tab get simpler: no targeting front matter (`agents`), no override checks, no level paths.
  - Bringing user or project skills back later needs a new ADR.

#### ADR-0022 — User agents choose their tools from the assistant's set and get skills written in the app, stored per user and copied into the Live version
- **Status:** Accepted; how tools and skills are chosen (checkboxes) is superseded by ADR-0024 (links); ownership and the Platform-admin restriction removed by ADR-0030; amended by ADR-0059 (2026-11-26): the tool selection is chosen from Elena's optional tools (`sample_rows`, `ask_clarification`); `visuals` is retired and ignored
- **Date:** 2026-10-14
- **Context:**
  - ADR-0008 made a user agent a stored configuration of the `assistant`. It "can't add tools or relax the guard", and in practice it gets all of the assistant's tools and skills. Its only lever is a block of instructions.
  - The user asked on 2026-10-14 for agents whose builders choose their tools, write new skills and reuse them across agents.
  - The assistant's prompt and tools are built once, when its module loads (ADR-0020). Only its model is resolved per call, from the requestContext.
  - [BA-211](https://halo-powered.atlassian.net/browse/BA-211) removes the user and project skill folders (ADR-0019), so the folders are no source for a user's own skills. On the org server they were shared by everyone, and the app never writes them.
  - Measured on 2026-10-14: the prompt is 8,729 characters. `curated-knowledge` is on demand, so every call already carries the `## Skills` section (904) and `read_file`. A catalog entry costs about 160 characters.
- **Decision:**
  - **Tools are a subset of the assistant's own.** An agent's configuration names its optional tools: `sample_rows`, `ask_clarification`, and Visuals (`create_visual` with `update_visual`). `list_entities`, `describe_entity` and `run_readonly_sql` are always given. No configuration adds a tool, and none can switch off a guard enforced in code (ADR-0008 stands on that).
  - **The prompt and tools are built per call.** The `assistant` resolves `tools` and `instructions` from the requestContext, as it already does for `model`. A call with no agent configuration, or with every tool on, gets today's prompt and tools unchanged. A working rule that names a tool that is off is replaced, as a whole block, by tool-free wording.
  - **In-app skills are documents.** A new owner-scoped `skills` collection holds each skill's name, description, body and reference files, checked with the rules file skills follow (ADR-0018, ADR-0019): a `Use when` description, no name shared with a built-in skill, and every linked file present. They are text only and never run.
  - **Skills reach a call only through an agent.** An agent's draft names skills from its owner's library. Publishing copies their content into the Live version, so a Live agent changes only when it is republished, as with its instructions. The catalog of an agent's session is the built-in on-demand skills plus the agent's skills. `read_file` reads an in-app skill through a virtual location resolved from the call's agent configuration, never from the disk.
- **Consequences:**
  - ADR-0008's "user agents inherit every assistant tool" becomes "every tool their configuration selects". Its guarantee that no configuration relaxes a guard is unchanged.
  - Up to eight prompt variants exist. The plain assistant's prompt stays byte-identical (a golden test), and the most restrictive variants get eval cases that must pass at 100%.
  - The eval harness can run a case under an agent configuration.
  - A skill's content lives in a draft reference and in each Live copy, so deleting or editing a skill never breaks a Live agent. The cost is duplicated text in the `agents` collection, bounded by the skill size limits.
  - In-app skills are prompt content written by their owner and read only by that owner's agents, so they add no cross-user injection path. Sharing them waits for a later epic, as agent sharing does (ADR-0010).
  - Transferring an agent (ADR-0010) must carry its draft's skill references to the new owner.
  - In `@mastra/core` 1.66 a function-valued `tools` is not copied into the Mastra instance's tool registry, so the assistant's tools no longer appear there as standalone tools (Mastra's dev studio). No app code reads that registry.

#### ADR-0023 — Built-in skills are edited in the app as org-wide overrides stored in the database, by Platform admins
- **Status:** Accepted; ownership and the Platform-admin restriction removed by ADR-0030
- **Date:** 2026-10-14
- **Context:**
  - The user asked on 2026-10-14 for every skill to be editable in the app, the built-in ones (`curated-knowledge`, `deep-analysis`, `interactive-visuals`) included. ADR-0022 kept built-ins out of the app.
  - Built-ins shape every assistant session and two app pipelines: `deep-analysis` phase files and `interactive-visuals` references are templates the app fills, with `{{placeholders}}` (ADR-0018, ADR-0019).
  - ADR-0019 already lets a folder override a built-in by name, with checks that keep the placeholders intact. [BA-211](https://halo-powered.atlassian.net/browse/BA-211) removes those folders. On an org server the folders were server-wide and unmanaged.
  - Per-user versions of the assistant's know-how would make answers differ by user and couldn't be evaluated.
- **Decision:**
  - **Override, never edit the bundle.** Saving a built-in in the app stores an **override** in a new shared `skill_overrides` collection, keyed by the skill's name. The bundled skill stays as the fallback, and **Reset to built-in** deletes the override.
  - **It wins over the bundled skill** with that name and is read per call, so it applies to the next call without a restart. It keeps the built-in's agents and loading mode, and the built-in's file locations: the assistant's catalog changes only in the description, and `read_file` answers the built-in's paths from the override.
  - **The same checks as a folder override** (ADR-0019): a `Use when` description, a body that isn't empty, exactly the built-in's `phases/` and `reference/` files, each with the same `{{placeholders}}`. A failing save is refused, so a broken override never reaches a call.
  - **Org-wide, Platform admin only.** One override per skill serves every user and agent. Changing it needs `edit-policies`; in local mode the local user holds it.
  - **Drift is shown, not merged.** The override records a hash of the built-in it was made from. When a newer app version ships a different built-in, the library and the editor say so; the override keeps serving until it is saved again or reset.
- **Consequences:**
  - An override changes what the plain assistant, every user agent, deep analysis and the visual designer receive, and the shipped eval baseline no longer describes them. Eval runs use the current overrides, so an admin can measure an edit from the Evals tab. The editor warns that a save applies to every session at once.
  - The loader resolves the winning skill per call (a database read, cached until an override changes) instead of once at startup.
  - ADR-0021 removed the folder levels, so this is the one way to change a built-in.

#### ADR-0024 — Links in an agent's instructions decide its skills and tools; skills link tools
- **Status:** Accepted
- **Date:** 2026-10-14
- **Context:**
  - The user asked on 2026-10-14 to follow the agent-poc *Agent configurator guide*: a rich editor where `/` links skills and tools as chips, saved as `[[skill:name]]` and `[[tool:name]]`; the links decide what the agent gets; skills link tools; a Graph tab shows the chain.
  - The guide stores the prompt and skills as files, makes the whole system prompt editable and uses Mastra's `skill` tool. This app is multi-user (ADR-0010), layers an agent's instructions on a fixed core prompt (ADR-0008), keeps skills in the database (ADR-0022) and renders its own catalog read with `read_file` (ADR-0020). The user chose the guide's behaviour on this architecture.
  - ADR-0022 made an agent's tools and skills two checkbox lists, separate from its instructions.
- **Decision:**
  - **Links are the single source of truth.** An agent's instructions may contain `[[skill:<name>]]` (the owner's in-app skills) and `[[tool:<name>]]` (any assistant tool). On every save the backend derives the agent's `tools` and `skills` from them and refuses unknown links. The checkbox pickers go.
  - **Skills link tools.** An in-app skill's body may link tools, never skills. A user agent gets the always-on data tools, the optional tools its instructions link, and the optional tools its linked skills link. Linking either visual tool gives both (ADR-0022).
  - **The model never sees the syntax.** Each link becomes a plain mention (`the "x" tool`, `the "x" skill`) in the agent's context block and in a skill's body when `read_file` serves it.
  - **A linked skill can't be deleted or renamed** while a draft links it; Live agents keep their copies (ADR-0022).
  - **Rich editor:** Tiptap 3.31.3, pinned, loaded lazily so it stays out of the initial bundle.
  - **Unchanged:** database storage and ownership, the fixed core prompt, the app's catalog and `read_file`, built-in skills (every agent gets them; ADR-0023 overrides).
- **Consequences:**
  - ADR-0022's tool and skill selection is now derived from text, so an agent's behaviour is readable in one place, and the Graph and Tools tabs can show why each tool is there.
  - An agent saved before links had every tool (no `tools` list). The editor adds links for what such an agent had when it opens, so a save keeps its behaviour; until then the legacy rule holds.
  - A new frontend dependency (Tiptap and ProseMirror, about 350 kB, lazy).

#### ADR-0025 — On-demand skills reach the assistant through Mastra's agent skills, as in the agent-poc reference
- **Status:** Accepted; amended by ADR-0059 (2026-11-26): the agent whose on-demand skills the framework carries is Elena; a user agent's in-app skills are appended after hers
- **Date:** 2026-10-14
- **Context:**
  - ADR-0020 replaced Mastra's skill catalog and tools with the app's own `## Skills` section, `read_file` and `run_skill_script`, so the app owned the wording.
  - The user asked on 2026-10-14 for skills to be called as in the agent-poc reference: the agent declares `skills`, Mastra lists them in its `<available_skills>` system message, and the model calls `skill({ name })` to load one.
  - Mastra 1.66 supports this: `AgentConfig.skills` accepts inline skills from `createSkill` (instructions and reference files, no filesystem), as a function resolved per request.
  - ADR-0024 resolves links to plain mentions before the model sees them, and in-app skills live in the database (ADR-0022), with built-in overrides (ADR-0023).
- **Decision:**
  - **The `assistant` declares its on-demand skills per request** through Mastra's `skills` option: the built-in on-demand skills (with an in-app override's content when there is one) and, for a call bound to a user agent, that agent's in-app skills (Live copies, or current ones in a preview). Each is a `createSkill` with its links resolved and its reference files as `references`.
  - **Mastra renders the catalog and provides the skill tools.** The app's `## Skills` section, `read_file`, `run_skill_script` and the `/in-app-skills/` paths are removed.
  - **Harness-loaded skills don't change:** `deep-analysis` and `interactive-visuals` are still read by code and sent as system messages.
- **Consequences:**
  - Supersedes ADR-0020. The catalog's wording and the skill tools are framework behaviour again: a Mastra upgrade re-runs the evals and the request-recording E2E that asserts what each call carries.
  - The plain assistant's prompt changes (no `## Skills` section, no `read_file` line), so the golden fixture and Appendix A are regenerated, and the evals must pass at 100% on the branch.
  - No built-in skill ships a script, so dropping `run_skill_script` loses nothing today. A skill that needs exact checks still names the tool or guard that applies them (ADR-0018).

#### ADR-0026 — Every built-in agent's system prompt is editable as an org-wide override, by Platform admins
- **Status:** Accepted; ownership and the Platform-admin restriction removed by ADR-0030
- **Date:** 2026-10-14
- **Context:**
  - The user asked on 2026-10-14 for every agent to be editable, as in the agent-poc reference, whose System Prompt tab edits the agent's prompt in place. User agents already edit their instructions (ADR-0024). The built-in agents' prompts were fixed in code: the assistant's core prompt (ADR-0008 layered user agents on it) and the five System agents'.
  - ADR-0023 already edits built-in skills as org-wide overrides in the database, read per call, with Reset and drift detection.
  - The assistant's `## Tools` section is generated from the tools a call offers (ADR-0020, BA-217), and every user agent runs on the assistant.
- **Decision:**
  - **Same pattern as built-in skills.** Saving a built-in agent's prompt stores an override in a shared `agent_prompt_overrides` collection keyed by the registry key; the shipped prompt stays as the fallback and **Reset to built-in** deletes the override. Read per call; a save applies to the next call. Platform admins only (`edit-policies`). A hash of the shipped text shows drift.
  - **The assistant's editable text excludes `## Tools`**, which stays generated and is inserted before `## Working rules`. Its override may link tools as chips, as mentions only: the assistant keeps all its tools, because gating it would strip every user agent. Skills can't be linked there: the prompt is shared and in-app skills are private.
  - **System agents' overrides replace their static instructions.** Their output schemas, harness-loaded skills and per-call instruction overrides are code and don't change.
- **Consequences:**
  - Supersedes ADR-0008's fixed core prompt: the core can change without a release, for every session and user agent. The code-enforced guards (read-only SQL, dataset scoping, grounding, repair) still hold whatever a prompt says.
  - The shipped eval baseline describes the shipped prompts only; eval runs use the overrides, so an admin can measure an edit. The editor warns that a save applies at once.
  - A System agent's prompt edit can degrade a structured-output pipeline (designer, fixer, verifier, bootstrap, judge); their callers' existing fallbacks for unusable output still apply.

#### ADR-0028 — A built-in RFP Builder agent with dedicated HTTP tools, resolved through a REST datasource; sessions can bind to a built-in agent
- **Status:** Superseded (2026-11-12): the RFP Builder agent was removed from the product together with the Intellify RFP API (ADR-0027); the sessions-bind-to-a-built-in-agent mechanism it introduced stays for the Data Readiness Agent and Questions to Insights v2. Kept as history. Earlier status: Accepted; amended 2026-11-09 (BA-320, see the amendment at the end of this ADR); amended by ADR-0040 (sessions bind to a workflow; Start chat moves to the workflow); amended by ADR-0041 (the RFP Builder runs one exchange per run)
- **Date:** 2026-10-14
- **Context:**
  - The user asked for an agent that walks a benefits consultant through building a carrier RFP, built in code with its own prompt, skill and tools (not a user agent, which can only configure the assistant's tools; ADR-0022, ADR-0024).
  - Sessions bind to user agents only (ADR-0008); every turn runs the `assistant`, with its SQL repair, grounding guard and careful mode. Start chat is offered to the Official assistant (which opens the composer) and to Live user agents.
  - The BA-213 epic listed new tools as out of scope; the user amended it on 2026-10-14.
- **Decision:**
  - **A registered agent `rfp`** (`mastra/agents/rfp.agent.ts`), kind `official` in the hub, with a generated `## Tools` section and an editable prompt like the assistant's (ADR-0026), the on-demand built-in skill `rfp-process` (one reference file per stage, through the framework's skill tool; ADR-0025), conversation memory as the assistant's, and its own tools in `mastra/tools/rfp.tools.ts`: read tools over the Intellify API, write tools for the RFP record, `export_rfp_package`, and the shared `ask_clarification`. It has no SQL tool and no workspace tools.
  - **Tools resolve the API from the session's datasets:** the REST datasource bound to the session's dataset gives the base URL and the key; nothing is read from the environment or settings.
  - **Sessions bind to a built-in agent** through a new `agentKey` field (`agentId` stays for user agents). Start chat on an official agent that declares a required dataset creates the session over that dataset; the Official assistant keeps opening the composer. A turn runs the session's agent; the assistant-only passes (grounding guard, careful mode, result guards) apply only to the assistant. The session records the active RFP (`rfpId`) from the tools' results so a resumed chat starts at the right stage.
  - **The package reaches the consultant from the chat:** `export_rfp_package` stores the API's package in the session workspace (`rfp/<rfpId>/`) and the answer carries an `rfpPackage` reference with a download route, as deep-analysis reports do.
- **Consequences:**
  - ADR-0008's "every turn runs the assistant" narrows to "runs the session's agent"; its guarantees stay for assistant sessions, and the RFP agent's safety comes from having no SQL path (ADR-0027).
  - The hub has two Official agents; Start chat semantics depend on whether the agent declares a dataset.
  - The eval harness runs a case on the set's agent, and an `rfp` eval set exists; prompt, skill or tool changes to the agent must pass it at 100% over 3 runs.
  - Evals that create RFPs write to `rfp.*`; they tag records with `created_by = eval:<jobId>` and delete them afterwards.
  - Note (2026-10-14, not a new decision): the single `rfp-process` skill with one reference file per stage was split into seven on-demand stage skills, one per stage; the loading mechanism is unchanged (agents.md 7.4).
- **Amendment, 2026-11-09 (BA-320):** a bound built-in agent may also take **user-picked datasets**. Questions to Insights v2 (`assistant-v2`, [agents.md](agents.md) 2.11) is bound like `rfp` and `data-readiness` (`agentKey`, every turn runs it, the assistant-only passes do not apply), but it declares no dataset of its own: Start chat opens the New conversation screen with it preselected, and `POST /sessions` with `agentId: "assistant-v2"` takes `name` and `datasets` from the body like a plain session ([api.md](api.md) 3). The decision above is otherwise unchanged. The rule "the assistant keeps the composer" now reads "an agent that declares no dataset keeps the composer". The session code's per-agent branches grow by one.

#### ADR-0029 — One built-in panel tool for every agent; panel items persisted on the session; a `## Workflow` prompt convention; a workflow status bar with its own tool
- **Status:** Accepted; amended by ADR-0040 (a one-step workflow never writes the bar); amended by ADR-0041 (the bar and the panel belong to a run); amended by ADR-0059 (2026-11-26): `show_in_panel` and `update_workflow` leave with the `assistant`, so no agent has them; stored panel items and workflow states stay readable, and a `## Workflow` section of a user agent's instructions is plain text
- **Date:** 2026-10-14
- **Context:**
  - Only `create_visual` and `update_visual` reach the right panel (the `visual-updated` event). The RFP Builder writes the RFP document into the session workspace, but the consultant has to download it to read it; no agent can put a document, a file, a table or its progress beside the chat.
  - The user asked on 2026-10-14 for a built-in tool that lets the agents decide what the right panel shows.
  - The same day the user asked for a status bar showing where the workflow defined in the system prompt stands, and a tool for the agent to create the stepper and update it as the user interacts, with its own tool. A tracker inside the right panel is not always visible and shows nothing when the panel is closed or on another item.
- **Decision:**
  - **One always-on tool, `show_in_panel`,** in the assistant's core tools (never optional, like `run_readonly_sql`), in the RFP Builder's tools and so in every user agent (they run on the assistant). It is in the Tools library and linkable as a mention. It shows a workspace file, a Markdown document the agent composes, a query result of the turn as a table, an existing visual, or the agent's workflow phases ([agent-panel](../capabilities/agent-panel/spec.md), [agents.md](agents.md) 3.11).
  - **What an agent shows is a panel item persisted on the session** (`panelItems`, additive, no migration), with a `shownAt` that picks the latest. Visuals join the same history (derived at read time for sessions saved before) so one menu lists everything shown.
  - **A prompt's `## Workflow` section is a convention the app parses** (one parser, in the backend) to show every phase from the first turn; the agent only moves the marker (`kind: phases`). The RFP Builder's stages move into that section, and its saved stage also drives the tracker.
  - **A workflow bar with its own always-on tool, `update_workflow`,** for every agent like `show_in_panel` ([agents.md](agents.md) 3.12). The bar is pinned under the page header above the chat, so it is visible whatever the right panel shows, and it renders the same saved workflow state as the tracker. Steps from a `## Workflow` section are fixed and the agent only sets their status; an agent without the section may define its own steps (stored in the state, 2 to 12). `show_in_panel` keeps its `phases` kind and writes the same state, so both stay valid. The new `workflow` stream event carries the whole view; `update_workflow` creates no panel item and does not open the panel. The state gains `steps`, `skipped` and `waiting`, all additive, no migration.
- **Rejected:**
  - One tool per kind: five tool lines on every turn and five stream events.
  - One tool for both the panel and the bar: the bar's inputs (steps, skipped, waiting) do not belong to a panel item, and a call to move the bar would re-open the panel.
  - A tool-free panel that guesses from the chat: it would not be agent-driven.
  - Storing phase lists per session: prompt edits would not reach existing sessions.
  - Table items as pointers into a message's data: the answer is saved after the tool runs, so the pointer would dangle on an aborted turn.
- **Consequences:**
  - The assistant's and the RFP Builder's prompts change, so their eval sets must pass at 100% over 3 runs; an existing prompt override shows the drift notice (ADR-0026).
  - `visual-updated` stays for compatibility and `panel-item` is the general stream event; `workflow` is a second, whole-view event.
  - The assistant's prompt gains a Workflow block and the RFP Builder's Process rule names `update_workflow`, so the same eval sets cover it; a prompt that overrides these (ADR-0026) shows the drift notice.
  - The bar's folded state is a per-browser preference in local storage, not a backend setting.
  - Session documents grow by table snapshots, capped at 200 rows each as an answer's data already is.
  - Stack-neutral: any rebuild needs one tool, one stored item list per session, one phase parser over the prompt, one workflow state shared by two tools, the bar, and the two extra stream events.

#### ADR-0030 — One built-in super admin; authentication, authorization and the Admin area removed
- **Status:** Accepted
- **Date:** 2026-10-14
- **Context:**
  - ADR-0010 added org server mode (Entra ID OpenID Connect sign-in, SCIM provisioning, five roles, owner scoping, the Admin area), ADR-0011 its backend session and Origin check, and ADR-0012 local personas with a bearer-token session.
  - The user decided on 2026-10-14 to keep only a super admin and remove everything related to authentication and authorization (roadmap 1.14.19, [BA-232](https://halo-powered.atlassian.net/browse/BA-232)). The app is used by one person on one machine; every request paid a session read, a role resolution and an owner filter for that one user.
- **Decision:**
  - **One built-in super admin is always the caller.** A constant (`id: local`, display name "Super admin") replaces the current-user lookup. There is no sign-in page, no `/me`, no `/auth/*`, `/scim/*` or `/admin/*`, no roles, permissions, permission guard or decorators, no Origin check and no cookies, no `ORG_*` configuration and no org server mode. The Admin area is removed from the UI and from the specs. Nothing in the UI shows a user name.
  - **Data.** The seven identity collections (users, groups, group memberships, role assignments, group-to-role mappings, auth sessions, activity events) are dropped, and private data is consolidated under the super admin by migration M14 ([data-model.md](data-model.md) section 6). `ownerId` stays on documents as an inert attribute; UI preferences and built-in agent pins become one bare-keyed document each.
  - **Delivery unchanged.** The web CLI keeps binding `127.0.0.1`. The desktop readiness probe goes back to `GET /sessions` answering 200, and the CLI banner loses its `Mode:` line.
- **Consequences:**
  - **Security boundary is the host.** Anyone who can reach the port has full access, the stored LLM key and the developer settings included. The web CLI binds `127.0.0.1`; the desktop backend keeps its current bind (all interfaces) by the user's choice, so on the desktop anyone on the network who reaches its port has full access; `--host 0.0.0.0` on the CLI likewise. See [delivery.md](delivery.md) and [non-functional.md](../product/non-functional.md).
  - A data folder from an org server opened by this version shows every user's data under the one owner; identity, roles and auth sessions are deleted at first start. RFP records keep `created_by` as a label.
  - Supersedes ADR-0010, ADR-0011 and ADR-0012 and the per-user clause of ADR-0009. Narrows ADR-0022 (skills are no longer per owner), ADR-0023 and ADR-0026 ("Platform admins" becomes "the user").
  - Org-mode E2E (the Playwright `org` project, the OIDC stub, the SCIM client) is deleted. The retired dependencies `openid-client` and `cookie` go if nothing else uses them.
  - Re-introducing multi-user access later needs a new ADR; ADR-0010 to ADR-0012 stay as the record of the design that was removed.

#### ADR-0031 — A deterministic DMBOK readiness engine owns every score; the Data Readiness Agent only presents stored reports; profiling is a connector capability
- **Status:** Superseded (2026-11-26): the user removed the Data Readiness Agent (Sarah), Assess Data Readiness, the readiness engine, saved reports and the `data-readiness` module (workflows R50). The text below is kept as history. Earlier amendment: "the agent has no SQL" amended by ADR-0035 (2026-11-09): it may run read-only SQL to drill into findings, and scores stay engine-only. Note (ADR-0039, 2026-11-11): "profiling reads no row values" holds for readiness profiling; row samples are read only by the separate sampler of ADR-0039, and no sampled statistic feeds a score.
- **Date:** 2026-11-03
- **Context:**
  - The user asked on 2026-11-03 for a Data Readiness Agent that uses only the deterministic DMBOK metrics of the separate `data-readiness-agent` project ([BA-251](https://halo-powered.atlassian.net/browse/BA-251)).
  - That project computes readiness with a pure engine over pre-aggregated statistics: eight assessed dimensions, proportional scoring and a maturity band. Its LLM features only read stored reports, and they are out of scope here.
  - Letting a model compute or adjust scores would make them unrepeatable and impossible to evaluate. Letting it run free-form SQL to profile would put whole-table scans through the user's read-only SQL path, which is built for answers, row-capped and repaired by the SQL Fixer.
- **Decision:**
  - **A deterministic engine owns every number.** A pure module takes a *source profile* (aggregate statistics only, no row values), the fixed default thresholds and the time `now`, and returns the dimension scores, the overall score, the band and the findings ([data-readiness](../capabilities/data-readiness/spec.md) R12-R23).
    - It has no framework, database or model imports.
    - `now` is an input, so the same profile at the same time always gives the same report.
    - A golden suite copied from the reference corpus holds it to the reference precision and recall (R27).
  - **The agent presents, never computes.** The new Official agent `data-readiness` ([agents.md](agents.md) 2.10) has three tools: assess, read a report, list reports. They call the engine through the tool-services bridge.
    - The full report reaches the user through the panel and an answer card.
    - The model sees a compact summary, and its prompt forbids stating any score not in a tool result, or adjusting one.
  - **Profiling is a connector capability, outside the user SQL path.**
    - The PostgreSQL and Databricks connectors gain an optional *profiling* interface: column stats, keys and duplicate counts, orphan counts, invalid-format counts, normalized distinct counts, table privileges and last-altered time.
    - Each method issues fixed, aggregate-only SELECT statements with quoted identifiers, a 15 s statement timeout and the existing read-only guard.
    - These statements never go through `run_readonly_sql`, its row cap, SQL repair or result guards.
    - A profile adapter per dialect turns them into a source profile, inferring format rules and join candidates by name.
  - **Reports are stored** in a new `readiness_reports` collection, append-only, keyed by id and listed per datasource ([data-model.md](data-model.md)).
    - A chat answer references its report (`readinessReport`), and the panel gets a `readiness` item kind.
    - Both changes are additive, with no migration.
  - Sessions bind to the agent like the RFP Builder (ADR-0028). Its required dataset is any dataset on a PostgreSQL or Databricks datasource, not a named one, and Start chat binds the session to all of them.
- **Rejected:**
  - Model-computed or model-adjusted scores: unrepeatable and impossible to evaluate.
  - Profiling through `run_readonly_sql`: row caps, repair and result guards are wrong for aggregate scans, and it would let the model choose what is measured.
  - Porting the reference project's connectors as a second connector stack: the app already has PostgreSQL and Databricks connectors with secrets, pooling and the read-only guard.
  - Editable thresholds: out of the epic's scope, and they would make stored reports incomparable without storing the thresholds with each one.
- **Consequences:**
  - Full-table aggregates can be slow on large Databricks tables. Each statement times out on its own, and a missing statistic only skips the checks that need it.
  - Timeliness and reasonability depend on `now`, so live scores drift as data ages, while tests stay stable.
  - The agent needs an eval set (`data-readiness`). Its prompt, tools or skill changes must pass it at 100 % over 3 runs.
  - A third built-in session agent: the session code's per-agent branches (ADR-0028) grow by one.
  - Stack-neutral: a rebuild needs the pure engine, a profiling interface per supported dialect, one stored report collection, three tools, a scorecard view and the stream event that opens it.

#### ADR-0032 — Custom LLM endpoints: an OpenAI- or Anthropic-compatible server at any base URL, Anthropic-style models built by the app with `@ai-sdk/anthropic`
- **Status:** Accepted
- **Date:** 2026-11-03
- **Context:**
  - The user asked to run the app on any model server they control or choose, not only OpenAI, Anthropic and LenAI: a self-hosted model (Ollama, LM Studio, vLLM), a gateway (LiteLLM) or a relay that speaks the OpenAI or the Anthropic API ([BA-281](https://halo-powered.atlassian.net/browse/BA-281), [epic spec](../epics/BA-281/spec.md)). Such servers often run on the user's machine over plain HTTP, and many need no key.
  - Models are resolved at call time through Mastra's model router (ADR-0004; [agents.md](agents.md) 1.3). The router takes plain data (a `provider/model` id, or `{ id, url, apiKey, headers }`) and can point an OpenAI-compatible model at any URL, which is how LenAI already works. It has no way to point an **Anthropic** model at a base URL other than Anthropic's own, so an Anthropic-compatible server cannot be reached through it.
  - The per-call tuning (reasoning effort, token caps; [agents.md](agents.md) 1.4) and the visual designer's model swap (1.5) read the resolved config as plain data: its id, whether it has a `url`. A built model object would hide that.
  - Mastra 1.66 bundles several `@ai-sdk/provider` majors and resolves one by default; a provider package built on another major produces a model the framework rejects or mis-drives.
  - The security boundary is the host (ADR-0030): one super admin on one machine, and anyone who reaches the port already has full access, including the stored key.
- **Decision:**
  - **A fourth provider, `custom` ("Custom endpoint"),** stored in the same single LLM settings document with an `apiStyle` (`openai` | `anthropic`), a required base URL, a model and an **optional** key ([data-model.md](data-model.md); [llm-settings](../capabilities/llm-settings/spec.md)). New optional fields only, so no migration.
  - **OpenAI style goes through the router** as LenAI does: `{ id: "custom/<model>", url: <base URL without trailing slashes>, apiKey }`. The user's base URL includes the version path (`…/v1`).
  - **Anthropic style is built by the app.** The resolver returns plain data, `{ kind: "custom-anthropic", id: "anthropic/<model>", baseUrl: <root>/v1, apiKey? }` (the app appends `/v1` unless the URL already ends in it), and a **model factory** turns it at call time into a model instance from `@ai-sdk/anthropic` (`createAnthropic({ baseURL, apiKey })`), which Mastra accepts in place of a router config.
  - **The resolver is split in two.** `resolveAgentModelConfig` returns the plain-data config for every provider; tuning and the visual designer work on it. `resolveAgentModel` returns what an agent is given: the same config for router-backed providers, the built instance for `custom-anthropic`. Built instances never flow back into tuning.
  - **New dependency `@ai-sdk/anthropic`,** pinned to the major whose `@ai-sdk/provider` is the one `@mastra/core` 1.66 resolves by default (provider 3.x, so `@ai-sdk/anthropic` 3.x when this was written), recorded in [tech-stack.md](tech-stack.md). A Mastra upgrade re-checks the match.
  - **Keyless endpoints are allowed.** With no key stored for `custom`, requests carry no credential (no `Authorization`, no `x-api-key`). A given key is encrypted at rest and masked as every other key.
  - **Any http or https URL is allowed**, loopback and private addresses included; there is no SSRF allow-list. Pointing the backend at an internal address is exactly the use case (a model on `127.0.0.1`), and the caller is the super admin on the host that is the boundary (ADR-0030).
  - **Model discovery** is a non-persisted backend call (`POST /llm/models`, [api.md](api.md)) to the server's own models list, so the renderer never talks to the endpoint directly and the stored key never leaves the backend.
- **Alternatives considered:**
  - Treating every custom server as OpenAI-compatible only: rejected, many relays and gateways expose only the Anthropic Messages API, and the user asked for both.
  - Routing the Anthropic style through the router's `anthropic/…` id with a patched global `fetch` that rewrites `api.anthropic.com` to the custom root: rejected, it would silently redirect every Anthropic call in the process and is invisible in the config.
  - Building every provider's model with AI SDK packages and dropping the router: rejected, a larger change to working routes (OpenAI, Anthropic, LenAI) with no benefit to this request.
  - Having the resolver return only built models: rejected, tuning and the visual designer need the id and the presence of a `url` (1.4, 1.5).
  - An allow-list of hosts or a block on private addresses: rejected, it would block the main use case and protects nothing on a single-user host (ADR-0030).
- **Consequences:**
  - The LLM settings, the connection test, the chat error texts, the agent catalogue and the composer chip learn a fourth provider ([llm-settings](../capabilities/llm-settings/spec.md)). OpenAI-style tuning follows the OpenAI-compatible rules, Anthropic-style tuning the Anthropic bucket ([agents.md](agents.md) 1.4); a custom config is never swapped to a public OpenAI model by the visual designer (1.5).
  - Anthropic-style calls bypass the router's provider registry: the factory owns their base URL and headers (`x-api-key`, `anthropic-version: 2023-06-01`), and the outbound retry wrapper still applies because it patches the process-wide `fetch` ([agents.md](agents.md) 1.6).
  - Keys of any provider never appear in API responses, logs or desktop diagnostics; `Authorization` and `x-api-key` values are redacted wherever requests are logged.
  - With a keyless or plain-HTTP endpoint the prompts and data samples travel unencrypted to whatever the user points the app at. That is the user's choice and is not prevented.
  - The eval runner can target a custom endpoint from environment variables, so a prompt change can be gated on a self-hosted model as on the public ones ([agents-evals](../capabilities/agents-evals/spec.md)).
  - Stack-neutral: any rebuild needs a resolver that yields plain data for tuning, plus a way to build an Anthropic-protocol model at an arbitrary base URL.

#### ADR-0033 — Long tools stream progress through Mastra's tool writer as `tool-progress` events; readiness profiling uses one session per assessment, a row-count gate and the turn's abort signal
- **Status:** Partly superseded (2026-11-26): the `tool-progress` event and readiness profiling went with the Data Readiness Agent (workflows R50); no tool emits progress now. The text below is kept as history.
- **Date:** 2026-11-09
- **Context:**
  - A Data Readiness assessment of the 125-table Databricks `samples` catalog took 296 s, of which the model was about 13 s ([BA-323](https://halo-powered.atlassian.net/browse/BA-323), measured 2026-11-09). The chat showed only a spinner for the whole tool call, and the session stream sends nothing during a tool call (no keepalive).
  - The time went to profiling transport, not to the engine (ADR-0031): every SQL statement opened its own Databricks client and session (about 0.6 s each over about 560 statements), each text column had its own full-scan statement, and about 14 tables of more than 100 M rows each burned the 15 s statement timeout and contributed nothing, silently.
  - Stop and reload abort the model turn, but the abort never reached the profiler, so warehouse queries ran on and the report was stored anyway.
  - Mastra 1.66 gives every tool `execute` a `writer` whose custom chunks surface in the agent's `fullStream`, which the session loop already iterates ([BA-324](https://halo-powered.atlassian.net/browse/BA-324)).
- **Decision:**
  - **Tool progress is a stream event, not a tool result.** A long tool reports progress through `writer.custom({ type: 'data-<tool>-progress', data })`. The session loop forwards it to the browser as a new SSE event `tool-progress` (`{ tool, phase, message, done?, total?, entity? }`) between the tool's `tool` and `tool-result` events ([api.md](api.md) 3.1). The model never sees progress. The first user is `assess_data_readiness`; other long tools may adopt the same event. Progress frames also act as keepalive.
  - **Progress is ephemeral.** It is not persisted on the message; after a reload the tool row shows its final state as today.
  - **One profiling session per assessment.** The profiling interface (ADR-0031) gains a session scope: the adapter opens one connection and session (Databricks) or one client and read-only transaction (PostgreSQL) per worker and reuses it for every statement of the assessment. The statements, the 15 s per-statement timeout and the read-only guard are unchanged.
  - **Per-table statements.** The per-text-column probes (normalized distinct counts, invalid-format counts) are folded into the per-table statistics statement, with a fallback to split statements when the folded one fails. Exact aggregates only: no approximate counts and no sampling.
  - **A row-count gate.** The adapter counts rows first; a table above 100 000 000 rows is not column-profiled and is recorded in the report as not profiled, with its reason (`too-large`, or `timed-out` when its statistics statement times out). Its checks are skipped exactly as they are today when statistics are missing, so no score formula changes.
  - **Concurrency per dialect:** 8 tables at a time on Databricks, 4 on PostgreSQL. The inventory is read once per assessment, scoped to the dataset's catalogs and schemas.
  - **The turn's abort signal reaches the profiler.** Stop or reload cancels in-flight statements, stops scheduling tables and stores no report.
- **Rejected:**
  - Approximate distinct counts and `TABLESAMPLE`: measured slower on medium tables and still too slow on billion-row ones, and they would break the readiness rules that compare exact counts.
  - Running the assessment as a background job with a progress endpoint and polling (as deep analysis does): survives reloads, but a larger change than "show what it is doing", and Stop is meant to cancel.
  - A progress callback on the request context instead of the tool writer: kept only as the fallback if the writer's chunks do not reach `fullStream`.
- **Consequences:**
  - ADR-0031's "a missing statistic only skips the checks that need it" now applies visibly: a stored report lists its not-profiled entities (an additive field on `readiness_reports`, no migration; [data-model.md](data-model.md)).
  - The SSE grammar gains one event type; clients that ignore unknown events are unaffected.
  - The `data-readiness` eval set re-runs once: no prompt or tool description changes, but the tool's behaviour does.
  - Stack-neutral: a rebuild needs a way for a tool to push progress to the client during a call, and connection reuse in its profiling layer.
#### ADR-0034 — Questions to Insights v2 runs each turn as a code-defined Mastra workflow; the workflow bar shows the run's steps
- **Status:** Accepted; amended by ADR-0040 (its second turn path becomes the only one); amended by ADR-0041 (v2 runs on an input). Renamed 2026-11-15: the agent `assistant-v2` is `insights-analyst` (Insights Analyst) and the workflow `qti-v2-turn` is `answer-business-question` (Answer a Business Question), with their files; stored ids are rewritten by data-model M16. This ADR keeps the names of its time. Removed 2026-11-23: the workflow `answer-business-question` this ADR made the turn path was deleted by the user (workflows R48); `orchestrated-answer-michael` is the one Answer a Business Question left.
- **Date:** 2026-11-09
- **Context:**
  - Every agent today runs a turn as one agent call; the order of the work lives in the prompt (the assistant's method rules), and the workflow bar is driven by the model calling `update_workflow` under the prompt's `## Workflow` convention (ADR-0029). The model can skip, reorder or misreport steps.
  - On 2026-11-09 the user asked that Questions to Insights v2 (roadmap 1.21) use a workflow defined in code with Mastra, not one defined in its system prompt: some steps deterministic, only some answered by the LLM, and the workflow rendered in the workflow bar. The first version is an example with four steps; the real steps come later.
- **Decision:**
  - **A v2 turn is a Mastra workflow run** (`createWorkflow` / `createStep` from `@mastra/core/workflows`, registered on the `Mastra` instance), not a direct `agent.stream` call. Each step is either deterministic code or a bounded call to the `assistant-v2` agent; the step order is fixed in code.
  - **The workflow's steps are the session's workflow** in the existing saved workflow state (ADR-0029, R15): the step titles come from the workflow definition, and their status (current, done, failed) is written by the orchestrator from the run's step events, never by the model. v2 is not given `update_workflow`, and its prompt has no `## Workflow` section.
  - **The LLM step streams as a normal turn**: its text, reasoning and tool calls reach the chat through the same stream events, so the transcript, memory thread and stop button behave as for any bound agent.
  - Only v2 changes. The assistant, the RFP Builder, the Data Readiness Agent and user agents keep the prompt-driven workflow of ADR-0029.
- **Rejected:**
  - **A `## Workflow` section in v2's prompt with `update_workflow`:** that is the prompt-defined workflow the user asked to move away from.
  - **A Mastra workflow per agent call inside a tool** (the agent calls a tool that runs the workflow): the model would still decide whether to run it.
- **Consequences:**
  - The session service gains a second turn path for workflow-backed agents; the workflow bar needs no new UI, only state written from step events. A step failure stops the run, marks that step failed and ends the turn with the error, as a failed turn does today.
  - Steps can later be added, removed or swapped between deterministic and LLM without touching the prompt or the bar.
  - Stack-neutral: any rebuild needs an engine that runs typed steps in a fixed order and reports each step's start and end.

#### ADR-0035 — The Data Readiness Agent may run read-only SQL to drill into findings; scores stay engine-only
- **Status:** Superseded (2026-11-26) with ADR-0031: the Data Readiness Agent and its `readiness-drilldown` skill were removed (workflows R50). Kept as history.
- **Date:** 2026-11-09
- **Context:**
  - ADR-0031 gave the Data Readiness Agent three tools and no SQL: it only presented stored reports. A finding says "12 % of `driver.second_nationality_country_id` is null", and the user's next question is which rows. The agent could not answer it.
  - The assistant already has the tools to read rows safely: `describe_entity` and `run_readonly_sql`, session-scoped, behind the read-only guard, the SQL Fixer and the result guards ([agents.md](agents.md) 3.2, 3.4).
- **Decision:**
  - **The agent gains the shared `describe_entity` and `run_readonly_sql`**, unchanged, after its three readiness tools ([agents.md](agents.md) 2.10). Nothing new is built for them.
  - **A new on-demand skill `readiness-drilldown`** holds one SQL recipe per assessed dimension for PostgreSQL and Databricks and the presentation rules: the count first, then a table of up to 20 rows ([agents.md](agents.md) 7.4).
  - **Scores stay engine-only.** A query result never changes, recomputes or replaces a score or a finding. When a query's count differs from a finding's, the agent gives both and says the data may have changed since the report was generated.
  - **The scope is narrow.** SQL is for the records behind findings and for data-quality questions about the session's data. General analysis (totals, trends, rankings) is declined in one sentence with a pointer to Questions to Insights.
  - **Profiling is unchanged.** "Reads no row values" ([data-readiness](../capabilities/data-readiness/spec.md) R6) is about the assessment's profiler. The chat's drill-down queries are separate and run through the user SQL path.
- **Rejected:**
  - **A dedicated drill-down tool per dimension:** one more tool surface to build and keep, when `run_readonly_sql` with a recipe does the same.
  - **Leaving SQL out and sending the user to Questions to Insights for every "which rows" question:** it loses the finding's context and makes the user retype it.
  - **Open SQL access with no scope rule:** the agent would become a second Questions to Insights.
- **Consequences:**
  - The agent now reads row values in chat, within the same limits as the assistant (row cap, read-only guard, SQL repair).
  - The `data-readiness` eval set changes: the case that expected "cannot run queries" now expects the general count to be declined with a pointer, and it re-runs at 100 % over 3 runs (ADR-0031).
  - Stack-neutral: a rebuild needs the read-only dataset tools available to this agent and a skill with the per-dimension recipes.

#### ADR-0036 — Knowledge becomes a per-dataset ontology of concepts, relations, constraints and instructions; the per-turn block is rendered from it unchanged
- **Status:** Accepted
- **Date:** 2026-11-09
- **Context:**
  - Curated knowledge was a flat library of snippets (`term`, `default_filter`, `instruction`), global or scoped to one dataset, edited on its own screen under Context. A term could not say which columns it means, nothing could say how two business concepts connect, and a metric could not be tied to a concept.
  - On 2026-11-09 the user asked to refactor knowledge into each dataset's ontology (roadmap 1.21.7–1.21.9, moving 1.3.1–1.3.2). The design was approved from a review page, decisions A–E below.
  - The assistant's prompt must not change: the curated-knowledge block, its character budget and the `curated-knowledge` skill were tuned and evaluated (ADR-0021, ADR-0022).
- **Decision:**
  - **The store is `ontology_items`, one document per item, four kinds:** `concept` (a business term with optional synonyms and column mappings), `relation` (two concepts joined by `is-a`, `part-of`, `has-many` or `related-to`, or a concept `measured-by` a governed metric), `constraint` (a SQL predicate plus when to apply it, optionally about a concept) and `instruction` (a standing rule). An item belongs to one dataset by name, or is shared (`dataset: null`).
  - **The per-turn block is rendered from the ontology and stays byte-identical for migrated data.** Concepts render as the old `[term]` line (with `maps to` added only when a mapping has a column or expression), constraints as `[default_filter]`, instructions as `[instruction]`, and relations as a new `[relation]` line. Selection, order, header and the 2,000-character budget are unchanged; the `knowledge-used` context key, the message field `knowledge` and the `KnowledgeUse` shape keep their names.
  - **A. Global snippets become shared items** (`dataset: null`), shown in every dataset's Ontology tab as "All datasets".
  - **B. The `/knowledge` routes are replaced**, with no aliases: `GET/POST /datasets/:name/ontology`, `PATCH/DELETE /ontology/:id` and the two bootstrap routes.
  - **C. The skill keeps the name `curated-knowledge`** and gains one bullet explaining `[relation]` lines.
  - **D. Deleting a dataset deletes its own items; shared items stay.** Saving a dataset under a new name starts an empty ontology. Deleting a concept deletes the relations from or to it and clears the concept on constraints that name it.
  - **E. Migration M15 copies each snippet into `ontology_items` and renames `knowledge_snippets` to `knowledge_snippets_legacy`**, kept for one release ([data-model.md](data-model.md) section 5). A snippet scoped only to a datasource becomes a disabled shared item, since the old selection never used it.
  - **The bootstrap agent keeps its registry key `knowledge-bootstrap`** (in-app prompt overrides are keyed by it) and its display name becomes Ontology Bootstrap. It drafts the four kinds; the service resolves relations and mappings and drops what does not resolve. Drafts stay disabled and `mined`.
- **Rejected:**
  - **Copies of each global snippet into every dataset:** edits would have to be repeated, and new datasets would start without them. Shared items keep one copy.
  - **Keeping `/knowledge` as an alias of the new routes:** the two shapes differ (kinds, fields), so the alias would translate forever; the only client is the app itself.
  - **Renaming the skill to match:** it is a built-in, overridable by name and evaluated at 100 %; a rename buys nothing for the assistant.
  - **Rewriting the block format for the ontology:** it would change every prompt and force the evals to be re-baselined for no benefit.
- **Consequences:**
  - An upgraded install starts with the same items and the same block per session; the old table stays one release as `knowledge_snippets_legacy`.
  - The Knowledge card leaves the Context page; the dataset editor gains Schema and Ontology tabs. (Same day, roadmap 1.21.11: an **Ontologies** card on Context lists every dataset's ontology and opens the same panel, so the ontology still has one editor.)
  - Retrieval by question relevance and SQL checks against the ontology (roadmap 1.3.3) and provenance and feedback (1.3.4) can build on stored concepts and relations.
  - Stack-neutral: a rebuild needs a per-dataset item store with four item kinds, a shared flag, per-kind validation, concept-delete cascades and a block renderer with the line formats in [agents.md](agents.md) 4.1.

#### ADR-0037 — GitHub Copilot as an LLM provider through the official Copilot SDK, wrapped as an AI SDK model that leaves the tool loop to Mastra
- **Status:** Accepted
- **Date:** 2026-11-09
- **Context:**
  - The user asked that developers with a GitHub Copilot seat run the app on that seat, picked in Settings → LLM Configuration, with no API key and no spend beyond the seat (BA-159, story 1.10.3, [epic spec](../epics/BA-159/spec.md)).
  - Copilot has no public chat-completions API. The ways in are reverse-engineered proxies over an undocumented API (terms-of-service and account risk), and GitHub's official **Copilot SDK** (`@github/copilot-sdk`, generally available June 2026). GitHub Models, the official OpenAI-compatible API, was retired on 2026-07-30.
  - The SDK is not a model API. It drives a local **Copilot runtime** process over JSON-RPC, which runs its own agent loop with its own built-in tools (shell, files, a `skill` tool, sub-agents) and authenticates with the GitHub login already on the machine (gh CLI, Copilot CLI or Copilot app) or a token.
  - The app's agents are Mastra agents (ADR-0004): Mastra runs the tool loop, calls a model per step through the AI SDK model interface (`LanguageModelV3`), executes the app's tools itself, and asks for JSON-schema structured output. ADR-0032 already lets the resolver return plain data that a factory builds into a model instance at call time.
  - A spike on 2026-11-09 (SDK 1.0.30, Mastra 1.66, a Copilot Free seat) showed the SDK can: switch off every built-in tool and replace the system prompt; declare tools **without handlers**, so a tool request surfaces as an `external_tool.requested` event and is answered later with `session.rpc.tools.handlePendingToolCall`; return schema-valid structured output (`responseFormat`); stream text deltas. With that, the real assistant answered 6 of 7 World Cup eval cases (the seventh was a wrong answer) and a streamed chat turn.
- **Decision:**
  - **A fifth provider, `copilot` ("GitHub Copilot"),** in the same LLM settings document: provider, model (default `auto`) and reasoning effort; no API key, no base URL, no API style ([llm-settings](../capabilities/llm-settings/spec.md), [data-model.md](data-model.md)). New provider value only, so no migration.
  - **Plain data, built at call time.** The resolver returns `{ kind: "copilot", id: "copilot/<model>" }`; the model factory (ADR-0032) builds it into a **Copilot model**: an app-owned `LanguageModelV3` over the SDK. Tuning and the visual designer read the plain config as before; the visual designer never swaps a Copilot config to another provider.
  - **Mastra keeps the tool loop.** Each model step the Copilot model receives becomes a turn on a Copilot session created with: the step's system messages as a replaced system prompt; the step's tools declared without handlers, permission-free and allowed to override a built-in of the same name; only those tools enabled (every built-in off); the step's JSON schema as the response format. A tool request ends the step with finish reason `tool-calls`; the Copilot session stays open, keyed by tool-call id. When Mastra's next step carries those tool results, they are handed back with `handlePendingToolCall` and the same session continues. A step that starts without a live session renders the earlier messages into one prompt.
  - **One Copilot runtime per backend process,** started on first use and stopped when the backend shuts down. Sessions are short-lived: closed when a step ends with text, after 10 minutes waiting for tool results, or when the turn's abort signal fires.
  - **Sign-in is the machine's GitHub login.** The backend reports the runtime's auth status (signed in, login, how) to the settings form; with no login, Test connection fails with how to sign in. The app stores no GitHub credential.
  - **Model `auto` lets Copilot choose** from the seat's plan; a named model is passed through. **Load models** asks the runtime for the seat's models.
  - **Streaming:** the Copilot model emits text deltas as the runtime streams them.
  - **New dependency `@github/copilot-sdk`, pinned exactly,** with its platform runtime package; bundled in the desktop installers and the npm package (story 1.10.4; [delivery.md](delivery.md)).
- **Alternatives considered:**
  - A local proxy (`copilot-api` and similar) behind the existing Custom endpoint: no app change, but reverse-engineered, outside GitHub's terms, and an account-suspension risk for every user; rejected for a shipped feature (fine for personal experiments).
  - Calling Copilot's internal chat API directly with the user's GitHub token: same terms-of-service risk, undocumented and liable to change.
  - Letting the Copilot runtime run the whole agent (its own loop, the app's tools registered with handlers): rejected, it would bypass Mastra's memory, tool-call records, `turn-data-records`, skills, step limits and the session stream that the app is built on, and would need a second agent path.
  - GitHub Models: retired 2026-07-30.
- **Consequences:**
  - The LLM settings, the connection test, the model list, the agent catalogue and the composer chip learn a fifth provider; a GET reports the Copilot sign-in status ([api.md](api.md)).
  - Each prompt counts against the user's Copilot allowance; a Copilot Free seat cannot choose its model and has about 200 chat credits a month (about 0.4 per assistant question in the spike).
  - Steps without a live session send earlier turns as one rendered prompt, not as separate messages, so provider-side prompt caching and role structure are lost on those steps.
  - `handlePendingToolCall` is marked experimental in SDK 1.0.30; an SDK upgrade re-runs the adapter's tests and the assistant evals.
  - The runtime is a native binary of about 180 MB per platform, which grows each installer.
  - Stack-neutral: a rebuild needs a model adapter over an agent runtime that can disable its own tools, hand tool calls back to the caller and accept a response schema.

#### ADR-0038 — Monitoring reads Mastra's trace store in-process; the app records no LLM calls of its own
- **Status:** Accepted; amended by ADR-0041 (a run's agent call is grouped by its run host id)
- **Date:** 2026-11-10
- **Context:**
  - On 2026-11-10 the user asked for a Monitoring area that lists every LLM call the agents make, with its tokens, duration, cost and status, and shows what filled each call's context window (roadmap 1.21.13–1.21.15).
  - Mastra already records this. `MastraStorageExporter` writes every span of every agent run to `<APP_DATA_DIR>/observability.duckdb`, table `span_events`, event-sourced: one `start` row and one `end` row per span. A `model_generation` span holds the model, the provider, the usage, the tool definitions and the exact messages sent; its `tool_call` spans hold the tool arguments and results (ADR-0006).
  - The backend process keeps that file open, so another process cannot read it while the app runs.
- **Decision:**
  - **A `MonitoringModule` reads the trace store in-process**, through the same `DuckDBStore` the exporter writes to (`observabilityStorage` in `backend/src/mastra/storage.ts`), with parameterised SQL. Filters and paging run in SQL. A fresh data dir, where the table does not exist yet, gives an empty page.
  - **One table row is one `model_generation` span**, the model call of one agent run. Its `model_step` children give the steps and the real input tokens of the largest request. Its `tool_call` spans give the tool results.
  - **The context window is rebuilt from the recorded messages** into seven boxes, with token counts estimated from characters and scaled to the real input tokens ([monitoring](../capabilities/monitoring/spec.md) R17–R22).
  - **Cost is computed on read** from a price table shipped as code (`model-prices.ts`, USD per million tokens, dated 2026-11-03). A model not in the table has no cost.
  - **Read-only endpoints:** `GET /monitoring/llm-calls`, `GET /monitoring/llm-calls/:id`, and for the session flow (roadmap 1.21.16) `GET /monitoring/sessions`, `GET /monitoring/sessions/:id` and `GET /monitoring/traces/:traceId` ([api.md](api.md) 2.8c). No new collection and no migration.
- **Rejected:**
  - **A new `llm_calls` collection written by the app on every call:** it would duplicate what Mastra already stores, add a write on the hot path of every turn, and need hooks into every place a model is called (agents, sub-calls, evals). Calls from before the feature would be missing.
  - **Reading Phoenix or the OTLP stack:** both are developer-only, run from an opt-in Docker profile and are off by default (ADR-0006). End-user installs must not need them.
  - **Opening `observability.duckdb` from a second process or a script:** the running backend holds the file.
- **Consequences:**
  - Monitoring is coupled to Mastra's `span_events` shape (event-sourced rows, the JSON columns `attributes`, `input`, `output`, `error`). A unit test pins the reader to a fixture of that real shape, so a Mastra upgrade that changes it fails the test instead of the page.
  - Only what Mastra traces is shown. Model calls that bypass it are not listed. The same reader also serves the session flow (sessions, a turn's trajectory and the waterfall, [monitoring](../capabilities/monitoring/spec.md) R26–R44) from the same table, with no new store.
  - Calls recorded before this feature show too, because the data was already there.
  - Prices are code, not settings: a change of price needs a release. The table says "as of 2026-11-03", and a model without a price shows a dash for cost and no context limit.
  - Token counts per box are estimates ("≈" in the UI). Only the total is real.
  - Stack-neutral: a rebuild needs a trace store that records, per model call, its usage, its tool definitions, its input messages and its tool calls, a read path inside the process that owns the store, and a price table.
#### ADR-0039 — Sampled profiling and synthetic data: a separate, approximate profile read from row samples, and a deterministic generator that writes a SQL script; the app stays read-only on datasources
- **Status:** Accepted (2026-11-11, with the M1-22 epic spec). Amended 2026-11-26: the Data Readiness Agent and its two chat tools were removed (workflows R50); the dataset editor's Profile & synthesize tab, the sampler and the generator stay, and the shared profiling helpers live in `backend/src/modules/synthetic-data/profile/`.
- **Date:** 2026-11-11
- **Context:**
  - The user asked on 2026-11-11 to profile data by sampling and to generate synthetic data exported in the datasource's dialect.
  - Readiness profiling (ADR-0031, ADR-0033) is aggregate-only and exact, and data-readiness R29 forbids sampling there. Its interface "reads no row values".
  - Synthesis needs value-level information that aggregates do not give: shapes of text, quantiles, categorical frequencies.
  - The app is read-only on datasources.
- **Decision:**
  - **A second, separate profile.** A new `RowSampler` interface is implemented additively by the PostgreSQL and Databricks profilers.
    - It reads up to 1,000 rows per table with the engine's native `TABLESAMPLE … REPEATABLE`. Small tables are read whole, and tables where TABLESAMPLE is refused fall back to `LIMIT`.
    - It reuses the profilers' pooled read-only sessions, statement timeout and abort.
    - Readiness profiling, the engine and its scores are unchanged, and a sampled statistic never feeds a readiness score.
  - **Raw rows stay in the request.** A pure builder turns them into a `SampledProfile`.
    - The profile holds statistics, character-class shapes and only the categorical values seen at least 3 times in columns of at most 20 distinct values.
    - The rows are never logged, cached, persisted or sent to a model.
    - The profile is kept in memory for 60 minutes (20 at most) so a script can be generated from exactly what the user saw. It is never persisted.
  - **A deterministic generator with no model.** Seeded per column, keys generated first so FKs always resolve, constraints added after the inserts so FK cycles load.
  - **One dialect writer per platform** emits a UTF-8, LF-only script: `CREATE SCHEMA`, `CREATE TABLE`, batched `INSERT`, FK constraints. It is downloaded by the user.
    - The app never executes it. The datasource connections keep their read-only guard, and no write path is added.
  - **Agents reach the same service through a tool bridge.** The Data Readiness Agent gets two tools. The script reaches the user as a session file in the panel.
- **Rejected:**
  - Sampling inside readiness profiling: it would make readiness scores approximate and unrepeatable, contrary to R29.
  - Exposing sampled rows to the LLM or letting an LLM generate the data: unrepeatable, it leaks values, and it is costly.
  - Loading synthetic data into a datasource: it breaks the read-only guarantee and needs write credentials.
  - A third-party fake-data library (faker): it adds a dependency and locale-dependent output, and it has no notion of the observed shapes. A small built-in word list is enough.
  - Round-tripping the profile in the generate request: it exceeds the default JSON body limit (api.md G9) on wide datasets.
  - Persisting profiles: not needed, and it would store more data about the user's tables.
- **Consequences:**
  - Sampled statistics are approximate, and the UI says so next to every profile.
  - `TABLESAMPLE` cost and behaviour differ per engine and per table kind, and must be timed live (Databricks especially).
  - Databricks PK and FK constraints are informational and need Unity Catalog. The script header says so, and the constraints can be switched off.
  - The Data Readiness Agent's prompt and tools change, so its eval set must pass at 100 % over 3 runs.
  - Stack-neutral: a rebuild needs a sampler per dialect, the pure profile builder, the generator, a writer per dialect, two endpoints, one UI tab and two tools.
  - Capability: [synthetic-data](../capabilities/synthetic-data/spec.md).
- **Amendment (2026-11-11, stories 1.22.2, 1.22.5 and 1.22.6): exports, raw sample rows and unique integers.** The user asked to export the profile, the synthetic data and the sample in `.sql`, CSV and Excel.
  - **(a) Raw rows may leave the server only through one explicit, confirmed download.**
    - The endpoint `POST /synthetic-data/sample-exports` re-reads the profile's tables (same keys, sample size and `REPEATABLE (7)`) and streams the real rows to the response, after the UI's confirm dialog and a request carrying `confirmRealData: true`. The rows are dropped when the response ends.
    - They are never logged, cached, written to a session file or sent to a model. The cache still holds statistics only, and the agent tools have no raw export.
    - The statement "raw rows never leave the service" of the decision above holds for everything except this download.
    - Rejected: keeping the raw rows in the cache for 60 minutes so an export would not re-read. It would put up to 1,000 real rows per table in process memory for an hour, a much larger exposure than a user-requested download, and the cache is the thing a log or a crash dump might reach.
  - **(b) Two new backend dependencies** for the CSV and Excel formats, `exceljs` (the streaming `WorkbookWriter`, for `.xlsx`) and `fflate` (a dependency-free streamed zip, for the CSV files). The browser only receives a blob, so the frontend gains none. CSV needs no library (RFC 4180 by hand).
    - Rejected: SheetJS (the `xlsx` package on npm is frozen at 0.18.5 with open advisories, and newer builds ship only from the vendor's CDN); hand-written OOXML (styles, shared strings and date serials are easy to get wrong); `archiver` (heavier and Node-streams only, where fflate is dependency-free).
    - All formats consume the same generator stream, so the values are identical across `.sql`, CSV and Excel for the same seed.
  - **(c) `unique-range`.** An integer column that is only unique (not a primary or foreign key) is generated as distinct integers drawn without replacement within its observed range, so `tournament_year` gives years, not 1, 2, 3. When the range is smaller than the rows asked for, it falls back to a sequence from the observed minimum, and the script header says so. Only key integers stay a `sequence`.
  - Consequences: the privacy rules of the capability gain the raw-export rule; the new endpoints are 112 (with `format`), 113 and 114 ([api.md](api.md) 2.18); the stack gains the two packages ([tech-stack.md](tech-stack.md)).

#### ADR-0040 — Workflow-first: a session runs a workflow defined in code; agents are the steps' building blocks; an agent without a workflow gets a one-step workflow, never registered per agent
- **Status:** Accepted (2026-11-11, with the widened M1-23 epic spec); partly superseded by ADR-0041 (sessions no longer bind to workflows; workflows run on an input) and by ADR-0042 (2026-11-12: agents are no longer workflows; the one-step workflow is gone and the catalogue is `qti-v2-turn` only). Plan: [docs/plans/m1-23-workflow-first.md](../../docs/plans/m1-23-workflow-first.md); amended by ADR-0059 (2026-11-26): the `agent-turn` workflow is the turn of node chats only; Try it runs on Elena's engine
- **Date:** 2026-11-11
- **Context:**
  - A session is bound to an agent. A user agent is bound by `agentId` and runs the `assistant` with its configuration (ADR-0008). A built-in agent is bound by `agentKey` and runs that agent (ADR-0028).
  - Questions to Insights v2 runs each streamed turn as a Mastra workflow defined in code (ADR-0034). That gave the session service a second turn path, used for v2 only.
  - The workflow bar is fed in one of two ways:
    - from the agent's prompt (`## Workflow`, `update_workflow`, the RFP stage auto-drive; ADR-0029);
    - from the code-defined workflow's step events (v2, ADR-0034).
  - On 2026-11-11 the user decided that the app becomes **workflow-first**, with the hierarchy workflows → agents → skills → tools:
    - workflows are defined only in code and are never edited in the app;
    - every agent without a workflow is wrapped in an automatic one-step workflow, so every session runs a workflow and there is one turn path;
    - a chat starts from a workflow (a Workflows rail item, Start chat on the workflow's page, a Workflow field on the new-session screen);
    - agents stay as a library and show which workflows use them.
  - ADR-0008 explains why agents are not registered per user definition: it would mean re-registering on every edit, and it would bypass the assistant's tools, memory and guards.
- **Decision:**
  - **A session is bound to a workflow.** A workflow is a fixed sequence of steps defined in code. Each step is deterministic code or one bounded call to an agent.
  - **Workflow ids:**
    - a code-defined workflow keeps its own id (`qti-v2-turn`);
    - the one-step workflow of a built-in agent is `agent:<registry key>` (`agent:assistant`, `agent:rfp`, `agent:data-readiness`);
    - the one-step workflow of a user agent is `agent:<user-agent id>`.
  - **Which agents get a one-step workflow:** the agents a session can run that have no code-defined workflow of their own (the assistant, the RFP Builder, the Data Readiness Agent and every Live user agent). System agents have none.
  - **One registered engine for every one-step workflow.** The Mastra instance registers a single workflow, `agent-turn`, with one agent step, `answer`. The orchestrator picks the agent for each run and passes it through the run's request context. A one-step workflow is a descriptor, computed at read time from the agent registry and the `agents` collection. Nothing is registered per agent or per user agent, so publishing, editing or deleting a user agent needs no re-registration.
  - **One turn path.** Every streamed turn is one run of the session's workflow. Its agent step runs today's agent turn unchanged: the context blocks, request context, tools, memory thread, clarification interception, tool-only synthesis, the assistant-only grounding guard and careful mode, the RFP stage tracking, visuals and panel items. Which of these apply still depends on the agent the step runs, never on the workflow.
  - **The workflow bar keeps its two sources.**
    - A code-defined workflow's steps drive the bar from its step events (ADR-0034).
    - A one-step workflow never writes the bar. The agent's prompt-defined phases, `update_workflow` and the RFP stage auto-drive keep driving it, exactly as before (ADR-0029).
  - **Storage.** A new session stores `workflowId`, plus the agent fields it stores today (`agentKey`, or `agentId` and `agentName`) for the workflow's agent. A session without `workflowId` derives it at read time from those fields. There is no migration.
  - **Read-only catalogue.** The app lists workflows, shows each one's steps and agents, and starts chats from them. It never creates, edits, reorders or deletes a workflow.
- **Rejected:**
  - **One registered Mastra workflow per agent** (built-in agents at startup, user agents at runtime). User agents would be registered and re-registered on every publish and delete, for the same reason ADR-0008 rejects registering agents, and there would be two kinds of wrapper.
  - **No Mastra run for one-step workflows** (the orchestrator treats "one agent step" as a workflow by itself). That keeps two engines: step events and run results would exist only for code-defined workflows, and each turn feature would still need its own branch per engine.
  - **Showing the one-step workflow's single step in the workflow bar.** A lone `Answer` step would replace the assistant's and the RFP Builder's phases and fight the RFP stage auto-drive.
  - **Persisted or user-edited workflows.** Out of this version, by the user's choice.
  - **A migration that writes `workflowId` into existing sessions.** Deriving the id is deterministic and cheap, and a migration adds risk for no gain.
- **Consequences:**
  - **Amends ADR-0008.** A user agent's session runs its one-step workflow `agent:<id>`. The agent still runs on the `assistant` and is still not registered. Deleting the agent removes its workflow, and its sessions continue with the plain assistant, as before.
  - **Amends ADR-0028.** Sessions bind to a workflow, and `agentKey` records the workflow's agent. Start chat moves from the agent to the workflow.
  - **Amends ADR-0029.** The bar's sources gain the rule above. No behaviour changes.
  - **Amends ADR-0034.** Its "second turn path" becomes the only path, and `qti-v2-turn` becomes one entry of the workflow catalogue.
  - **Amends ADR-0004:** the Mastra instance registers two workflows.
  - **Cost per turn.** Every turn runs one more Mastra workflow, with snapshot persistence off. The trace store may record workflow spans around the agent run, and Monitoring must keep showing one turn per question.
  - **Adding a code-defined workflow** takes its Mastra workflow, its step catalogue and one catalogue entry. It then appears in the Workflows list and the new-session picker with no UI change.
  - **Evals keep calling agents directly.** The legacy non-streamed turn stayed a direct agent call until 1.23.27 removed it.
  - **Stack-neutral:** any rebuild needs an engine that runs typed steps in a fixed order and reports each step's start and end, a catalogue of workflows built from code and from stored agents, and the rule that derives a session's workflow from its stored agent binding.
- **Amendment (2026-11-11, 1.23.9):** the user decided the same day that workflows trigger **runs**, not chats ([plan](../../docs/plans/m1-23-workflow-first.md) section 9).
  - **Every workflow has a trigger, `chat` or `run`.** A `chat` workflow runs on every message of a chat, as above. A `run` workflow runs once on a typed input and returns a result. Every one-step workflow and `qti-v2-turn` are `chat` workflows.
  - **A run workflow's input is defined in code** with its catalogue entry: a list of typed fields (`text`, `textarea` or `number`, with a label, whether it is required and a placeholder). The inputs will grow over time.
  - **A run is never stored.** `POST /workflows/:id/runs` ([api.md](api.md) 118) checks the input against the fields, runs the registered workflow once through `MastraService.runWorkflow` (snapshot persistence off) and answers each step's result and the final output. A failing step fails the run, and the steps after it are skipped. The workflow's page shows the result until the user leaves it. A run is not a session, writes no workflow bar and is not listed anywhere.
  - **The two triggers never cross.** A chat workflow can't be run (`Workflow "<id>" runs in a chat`), and a run workflow can't start a chat (`Workflow "<id>" can't start a chat`). The New conversation screen lists chat workflows only.
  - **A run workflow may call no agent**, so `primaryFor` becomes optional. The first one is `seq-text-demo` ([agents.md](agents.md) 5.13), three code steps and no LLM. Converting the four chat workflows to run workflows, and how chats start afterwards, is story 1.23.10.
  - **Amends ADR-0004:** the Mastra instance registers three workflows (`agent-turn`, `qti-v2-turn`, `seq-text-demo`).
  - **Stack-neutral:** a rebuild needs the same engine to run a workflow once, synchronously, on an input validated against fields declared in code, and to report each step's status, output and error.

#### ADR-0041 — Chats retired: every workflow runs once on a typed input; runs are stored; existing sessions become read-only past chats
- **Status:** Accepted (2026-11-11, with the M1-23 amendment that keeps every phase in this epic). Plan: [docs/plans/m1-23-retire-chats.md](../../docs/plans/m1-23-retire-chats.md); amended by ADR-0059 (2026-11-26): a user agent's draft run (Try it) is a run of Elena's engine that can suspend and resume and is still never stored (its stored `workflow_runs` rule is unchanged); the `careful` flag and the visual endpoints 130, 131 and 134 are gone
- **Date:** 2026-11-11
- **Context:**
  - ADR-0040 bound every session to a workflow and started chats from workflows. Its amendment (1.23.9) added run workflows: a workflow with typed input fields defined in code runs once and shows each step's result.
  - On 2026-11-11 the user decided that workflows trigger runs, not chats, that all workflows become run workflows (the Assistant, Questions to Insights v2, the RFP Builder, the Data Readiness Agent and every user agent's one-step workflow), and that chats are retired.
  - Users' machines hold sessions with transcripts, memory threads, visuals, reports, RFP packages, readiness reports and verified queries sourced from answers.
  - The turn path (agents.md 5.1) holds every reliability feature: grounding guard, SQL repair, result guards, careful mode, tool-only synthesis, clarification interception, visuals, panel items and the RFP stage drive. It operates on a session document.
- **Decision:**
  - **No chat can start.** The app has no composer, no New conversation screen and no Start chat. A workflow is used by running it on its input.
  - **Every workflow runs on a typed input defined in code**, with field types text, textarea, number, boolean, datasets and dataset. A run streams its step events and its agent's events, and ends with a stored result.
  - **Runs are stored** in a `workflow_runs` collection, with their files in a run workspace. The Runs area lists them; a run is deleted only by the user.
  - **A run of an agent workflow is one agent turn.** In this version it executes on an in-memory run host with the session shape, through the unchanged turn path, and is then projected into the run document. So every turn feature applies to a run exactly as it applied to a chat turn, and no agent's input changes. Runs keep no memory thread after they end.
  - **Context from one earlier run** (a follow-up, an answer to a clarifying question, the RFP Builder's Continue) is given as that run's question and answer before the new message, through the existing transcript bootstrap. Nothing else carries over between runs.
  - **The RFP Builder runs one exchange per run.** The RFP record in the Intellify RFP API carries the state between runs; the run stores the RFP id it worked on.
  - **Existing sessions are kept, read-only.** No migration, no deletion, no new writes. Past chats open read-only with their visuals and downloads. The user may delete one, which removes its transcript, memory thread and workspace as before.
- **Rejected:**
  - **Keeping one chat workflow** (e.g. the Assistant as a chat): contradicts the user's decision.
  - **Unstored runs for agent workflows** (as 1.23.9's test workflow): an answer, its visuals and its RFP package would be lost when the page is left, which is worse than the chats they replace.
  - **Migrating sessions into runs:** a multi-turn transcript is not one run, and a migration risks data for no gain.
  - **Deleting existing sessions:** silent data loss.
  - **A new turn engine for runs from day one:** it would duplicate every reliability feature and make parity unprovable. It is extracted later, behind the same tests (Phase C).
  - **Runs with lasting memory** (a thread per workflow, or chained runs): that is a chat by another name.
- **Consequences:**
  - **Partly supersedes ADR-0040:** "a session is bound to a workflow" and "a chat starts from a workflow" no longer describe new work. The catalogue, the ids, `agent-turn`, code-defined workflows and the derivation rule (kept for past chats) stand.
  - **Amends ADR-0028:** the RFP Builder's runs replace its sessions, `rfpId` lives on the run, and packages are stored in the run workspace.
  - **Amends ADR-0029:** panel items and workflow state belong to the run. The workflow bar's place is taken by the run's step list, and a one-step workflow's agent phases show inside its agent step. The tools are unchanged.
  - **Amends ADR-0034:** v2's step events drive the run's step list.
  - **Amends ADR-0005:** visuals belong to the run that made them. Tailoring in a chat is gone; tailoring a run's visual returns in Phase B.
  - **Amends ADR-0008:** a user agent runs as its one-step run workflow. The preview becomes a run of the draft (Phase B).
  - **Amends ADR-0004:** one workspace per run; memory is used only within a run.
  - **Amends ADR-0038:** a run's agent call is grouped under its run host id, and Monitoring names it from the run.
  - Unchanged: ADR-0031 (readiness reports gain `runId`), ADR-0033 (`tool-progress` is forwarded in the run stream; Stop cancels the assessment), ADR-0035.
  - Deep analysis becomes a code-defined run workflow (Phase B); it is unavailable until then.
  - The desktop readiness probe moves from `GET /sessions` to `GET /health`.
  - Evals keep calling agents directly with a throwaway run host (1.23.26b); the dev scripts (`run-eval`, `check-answers`, `custom-endpoint-smoke`) run on run hosts too.
  - **Chat write paths removed (1.23.27):** `POST /sessions`, the chat message routes, the session visual actions, preview sessions, the non-streamed turn and the deep-analysis start and poll routes are gone; a stored session is only read, downloaded from and deleted. The `sessions` collection and every stored shape are unchanged, and the turn engine still reads a stored session in the sessions unit suites (a test seam), never at runtime.
  - **Stack-neutral:** a rebuild needs typed inputs per workflow, a streamed run that reports step starts and ends and the agent's events, a stored run with its files, and a read-only view of the conversations stored before.

#### ADR-0042 — Workflows and agents are separate; only Questions to Insights v2 is a workflow
- **Status:** Accepted (2026-11-12). Partly supersedes ADR-0040 (the one-step workflow of every agent) and amends ADR-0041. Amended 2026-11-13: the catalogue gains a second code workflow, **Assess Data Readiness** (`data-readiness-assessment`, agents.md 5.13), with real steps (four code steps run the deterministic engine, one step runs the Data Readiness Agent); agents stay a library and no one-step workflow comes back. The Data Readiness Agent's sessions and evals keep its agent turn. Amended 2026-11-26: **Assess Data Readiness** and its agent Sarah were removed (workflows R50); the Data Readiness Agent's past chats read as plain Assistant sessions, and its evals went with her.; amended by ADR-0059 (2026-11-26): the internal `agent-turn` workflow serves node chats only; a user agent's Try it and the eval runner use `insights-lead-conversation`; the turn engine answers `Agent "<key>" not found` for an unregistered key instead of falling back to the assistant
- **Date:** 2026-11-12
- **Context:**
  - ADR-0040 gave every agent without a workflow of its own an automatic one-step workflow (`agent:<key or id>`), so the Workflows area listed the assistant, the Data Readiness Agent and every Live user agent next to Questions to Insights v2. The agent page also ran that workflow (**Run**).
  - Only Questions to Insights v2 has real steps. The other entries were an agent in a workflow's clothes, and the Sequential test workflow (`seq-text-demo`) and Deep analysis were a test fixture and an early code workflow.
  - On 2026-11-12 the user asked to separate agents from workflows, keep only the Questions to Insights v2 workflow for now, and delete the others.
- **Decision:**
  - **The workflow catalogue is `[qti-v2-turn]`.** An agent is not a workflow. The one-step workflow, its `agent:<key or id>` ids, the Sequential test workflow and Deep analysis are removed from the code, the API and the UI.
  - **Agents are a library.** The Agents area configures them (prompt, tools, skills, evals, versions). A user agent keeps **Try it** (a draft run, not a workflow run); no agent has a **Run** on its page. The `assistant-v2` agent keeps being called by the `analyse` step of `qti-v2-turn`; `GET /agents/:key` `usedInWorkflows` lists `qti-v2-turn` for it and is empty for every other agent.
  - **The agent turn engine stays.** `qti-v2-turn`'s analyse step, Try it and the eval runner (`assistant`, `data-readiness`, through `createRunHost({ agentKey })`) use it. The internal `agent-turn` Mastra workflow stays for Try it, evals and stored sessions, with `agent:<key>` ids that never reach the catalogue.
  - **Stored data stays.** Runs of removed workflows list and open read-only as legacy runs (no Run again, no follow-up). Sessions bound to a removed workflow id read as plain past chats (`workflowRef.deleted: true`). Stored readiness reports stay viewable; the Data Readiness Agent stays in the library but the UI generates no new report.
- **Rejected:**
  - **Keeping the one-step workflows hidden:** dead code with a public API for nothing.
  - **Migrating or deleting stored runs:** silent data loss, and the runs are still readable.
  - **Removing the agents themselves:** the user asked to separate them from workflows, not to remove them.
- **Consequences:**
  - **Partly supersedes ADR-0040:** "an agent without a workflow gets a one-step workflow" no longer holds; its catalogue, ids and code-defined workflow remain only as `qti-v2-turn`; the agent turn engine stays as that workflow's analyse step and behind Try it and the eval runner (the internal `agent-turn` workflow). Marked in ADR-0040's status.
  - **Amends ADR-0041:** a run of an agent workflow is no longer a thing; a run is a run of `qti-v2-turn` (or a legacy run). Deep analysis, deferred by ADR-0041 to a code-defined run workflow, is dropped.
  - **Amends ADR-0008:** a user agent no longer runs as a one-step workflow; Try it is its only run.
  - **Stack-neutral:** a rebuild needs one stored, streamed run workflow, an agent library with a draft preview, and read-only legacy runs.

#### ADR-0043 — Human in the loop: a run that needs the user is suspended with Mastra's suspend/resume and continued in place; its runtime stays in memory, with a snapshot only while it waits
- **Status:** Accepted (2026-11-13); amended by ADR-0048 (a running run's runtime is held in memory too, detached from its connection).; amended by ADR-0059 (2026-11-26): a Try it draft run suspends and resumes too, held in server memory for 30 minutes, at most 20, and never stored (api.md 129, 169)
- **Date:** 2026-11-13
- **Context:**
  - Questions to Insights v2 asks the user in two places: Clarify (Plan decided the question is ambiguous) and Analyse (the agent called `ask_clarification` because the data was). Until now both **ended** the run with the question, and the user's pick started a **new** run with the old one as context: two runs, the steps run twice, and the run page lost the thread.
  - Mastra workflows can pause a step and continue the same run (`suspend()` in a step, `run.resume()` / `run.resumeStream()` with the suspended path, `suspendSchema` / `resumeSchema`; https://mastra.ai/docs/workflows/suspend-and-resume, https://mastra.ai/docs/workflows/human-in-the-loop). The user chose this (approach B) on 2026-11-13 over a persisted, restart-proof design (C, later).
  - Probed on the installed `@mastra/core` 1.66 (2026-11-12): a suspend inside a nested workflow inside `.dountil()` reports the run `suspended` with `result.suspended = [[<top step>, …, <step>]]`; `run.resumeStream({ step: that path, resumeData, requestContext })` re-runs the step with `resumeData` and `suspendData` and goes on where the run stopped, re-reporting each enclosing nested workflow as a started step. **Resume reads the run's persisted snapshot**: with `shouldPersistSnapshot: () => false` it throws `No snapshot found for this workflow run`. A predicate that persists only the `suspended` status works; the snapshot then stays `suspended` in storage after the resumed run ends (only `suspended` is written), until deleted. The snapshot includes the run's `RequestContext`, serialized (functions drop out).
- **Decision:**
  - **The step suspends, the same run continues.** Clarify suspends with the plan's question and options and, resumed with `{ answer }`, hands Plan its input back with the answer; the plan loop (`.dountil()` over a nested `plan-round`: Plan, then Clarify when needed, then a `.map()` that passes on Clarify's output or Plan's) runs Plan again, which never asks twice. Analyse suspends when the agent asks, and resumed runs the agent again in the same attempt with the question and the answer. The run's status gains `suspended` and the stored run `waitingFor` (data-model 3.16); `POST /workflow-runs/:id/resume/stream` (api.md 138) answers it and streams the same run.
  - **The runtime stays in server memory.** The turn's closures (the run host, its agent options and records, the step tracker, the Mastra run) are held in an in-memory registry keyed by run id for 30 minutes (`SuspendedRuns`); the runtime object on the RequestContext is handed in again on resume. Nothing of it needs to be serializable.
  - **A snapshot only while suspended.** Every `qti-v2-turn` workflow (and its nested ones) persists its snapshot only on the `suspended` status, because Mastra resumes from it; the backend deletes it when the resumed run ends, when the run expires or is deleted, and, at start-up, every suspended `qti-v2-turn` snapshot left over.
  - **Expiry and restarts stop the run.** A run not answered in 30 minutes, and any run still `suspended` when the app starts, is stored `stopped` with `waitingFor.expired`; a resume answers 410, and the client offers **Run again with my answer** (a new run whose context is the expired run's question and clarifying question).
  - **Past chats keep the card.** A session's (past chat's) turn is not suspendable: a suspended workflow run ends the turn on the clarification card, as before, and the run's snapshot is deleted at once.
- **Rejected:**
  - **Persisted, restart-proof suspension (approach C):** needs every runtime object rebuilt from storage (the run host, the agent options, the step tracker); deferred.
  - **Keeping a run that ends on the question plus a follow-up run (the old behaviour):** two runs per answer, every step re-run.
  - **A loop in our own code around Mastra:** duplicates the engine's control flow and its step events.
- **Consequences:**
  - The contract hash of `qti-v2-turn` changes (Plan's input gains the optional `clarification`, its output `stopped`, Clarify's output becomes Plan's input; edges gain `clarify → plan` `loop` `Answered` and lose `clarify → end`).
  - The run stream gains the `step` status `suspended` and the `input-required` event (api.md 3.6); a node chat on a waiting run answers 409; a waiting run can't be visualized.
  - **Amends ADR-0034 / ADR-0041:** Clarify no longer ends a v2 run, and the eval target scores a suspended run on its question and options.
  - **Stack-neutral:** a rebuild needs a workflow engine that pauses a step on a typed payload and continues the same run with a typed answer, and a store of the paused run (in memory, with an expiry, or persisted).

#### ADR-0044 — Halo Powered rebrand: n8n-style flat shell, halopowered.com palette and type, HALO wordmark
- **Status:** Accepted; supersedes the token values and the Noto Sans choice of ADR-0007 (the token mechanism and the System / Light / Dark preference stay); its *Name* superseded by ADR-0046
- **Date:** 2026-11-15
- **Context:**
  - Ownership of the app moved from Mercer to Halo. Mercer branding (the "US Health Agentic Hub" name, the teal textured frame and photo banner, the LenAI badge, the Figma-exported brand assets) must not ship.
  - The product needs the look of halopowered.com ("Editorial" direction) in a shell that stays out of the way of dense work screens, the way n8n's does.
- **Decision:**
  - **Name.** The UI product name is "Halo Powered": window and document title, the header's level-one heading, the rail brand, the Settings build identity ("Halo Powered v<version>") and the welcome heading ("Welcome to Halo Powered", with "Halo Powered" as a serif accent). The operating-system app name, installers and data directory stay "Halo BI Assistant".
  - **Flat shell.** No gradient frame, photo banner, gaps, rounded panels or page card. A full-height rail with a right border; beside it a 48 px header (`role="banner"`) holding "Halo Powered" and, when an area is open, "/" and the area name; below it the main area (the canvas colour with an 18 px dot texture) and, when open, the details panel flush on the right with a left border.
  - **Brand.** The HALO wordmark is an inline SVG filled with `currentColor` (`app-logo`; the notched "O" alone on the collapsed rail), followed by "Powered" in the expanded rail. The LenAI mark and "Powered by LenAI" are removed from the rail; LenAI stays an LLM provider. The app icon and favicon are the notched O in white on a rounded square filled with the Halo gradient (`brand/halo-mark.svg`, full-bleed `brand/halo-favicon.svg`), replacing the "HALO BI" ring. `public/brand/agentic-hub/` is deleted; icons are lucide (Runs header `folder-kanban`, answer mark `sparkles`, Data used `database`).
  - **Palette.** From halopowered.com: ink `#181818`, warm greys, ember `#ed3e13` (darkened to `#d4380f` in Light so white text meets AA; Dark uses `#ff7a3d` with `#141414` text) and plum `#63254e` (agent spans, informational chips). Light and Dark both exist; values in `tokens.css` and [ui.md](ui.md) 6.0. Radii: cards 10 px, frame 0; hairline shadows; buttons stay pill-shaped. The Electron window background follows the theme (`#f2f2f0` / `#1c1c1c`).
  - **Type.** Bundled Inter Tight 300 to 700 replaces Noto Sans; bundled Fraunces 800 is the display serif for the accent word of a display title (`.display-title`, `.display-accent`).
- **Consequences:**
  - ADR-0007's token values and Noto Sans are superseded; the semantic-token mechanism, `data-theme` and the preference are unchanged, so no component moves off tokens.
  - Mercer assets are deleted, the LenAI badge is gone, and the Testing Data fixtures no longer mention Mercer.
  - Specs, E2E selectors and screenshots that named the old heading, frame or banner change with this ADR (app-shell R1, R4, R7, R32, R33, R51).
  - The Mercer look survives as the `mercer` brand, chosen at build time ([ADR-0045](#adr-0045--brands-chosen-at-build-time-white-label-halo-powered-and-agentic-hub)); this ADR describes the `halo` brand.
  - **Stack-neutral:** a rebuild needs a themeable token set, a bundled sans and a display serif, and an inline-vector wordmark; nothing else in the shell is specific to the framework.
- **Alternatives considered:**
  - **Halo Noir, Halo Daylight and Halo Contrast single themes:** drop either the light or the dark preference that ADR-0007 and ADR-0009 give users.
  - **n8n's own light and dark palette with Inter:** familiar, but carries none of the Halo identity.
  - **Plum Studio:** plum as the primary colour; ember reads better as the action colour and keeps plum for agents.
  - **Gradient Band:** a Halo-gradient header band; heavier than the flat header and competes with the work area.

#### ADR-0045 — Brands chosen at build time (white-label): Halo Powered and Agentic Hub
- **Status:** Accepted; refines ADR-0044 (the Halo look is the `halo` brand; the pre-rebrand look is restored as `mercer`)
- **Date:** 2026-11-15
- **Context:**
  - The previous Mercer look (the "Agentic Hub" framed shell) must stay available alongside the Halo rebrand, for example for delivery to that client, without either brand leaking into the other's product: no names, images or assets of one in the other's bundle, installer or npm package.
- **Decision:**
  - **One build, one brand.** `BRAND=halo|mercer` (default `halo`) picks the brand for every build: web bundle, Electron app and installer. The brand is not a runtime setting.
  - **One folder per brand:** `frontend/brands/<id>/` holds `brand.json` (`id`, `osName`, `legacyOsName` (since ADR-0046 `legacyOsNames`, a list), `windowTitle`, `appId`, `artifactName`, `icon`, `canvas {light, dark}`, `publishNpm`), `tokens.css` (the brand's Light and Dark values, including `--qti-font-sans`, `--qti-font-display`, `--qti-radius-card`, `--qti-radius-frame`, and for mercer the frame, banner and logo gradient tokens), `public/` (`favicon.ico`, `brand/favicon.svg`, `brand/icon.png`, and for mercer `brand/agentic-hub/`) and `art/app-icon.svg` (the source of `icon.png`). `frontend/public/` no longer exists; `src/styles/tokens.css` keeps only the shared `@theme inline` mapping.
  - **Halo** ("Halo Powered"): the flat n8n-style shell of ADR-0044; OS name "Halo BI Assistant" (product renamed "Halo Workbench" by ADR-0046).
  - **Mercer** ("Agentic Hub"): the pre-rebrand look restored exactly: framed shell (textured teal gradient frame, photo banner titled "US Health Agentic Hub", rounded panels), gradient logo circle and "Agentic Hub" in the rail, the "Powered by LenAI" badge, Noto Sans and the ADR-0007 token values. OS name "Agentic Hub", appId `com.halopowered.agentic-hub`, installer `Agentic-Hub-<version>-<os>-<arch>.<ext>`, its own userData folder so both apps install side by side, no legacy data migration. In both brands the Runs header icon, answer mark and Data used icon are lucide.
  - **Renderer:** `src/app/core/brand/` holds the `Brand` model (`id`, `productName`, `headerTitle`, `welcomeLead`, `welcomeName`, `shell` `flat|framed`, `poweredByLenai`, `art`), `brand.ts` (Halo, default) and `brand.mercer.ts`. The `mercer` Angular build configuration swaps `brand.ts` by `fileReplacements`, the styles (fonts and `brands/mercer/tokens.css`) and the assets (`brands/mercer/public`); `ng build -c production,mercer`. The shell template draws the flat or framed shell from `brand.shell`; `main.ts` sets the document title from the brand.
  - **Electron:** `scripts/brand.mjs` builds the web bundle (also writing `dist/frontend/browser/brand.json`) and copies the brand's `brand.json` to `frontend/electron/brand.json` (gitignored); `main.cjs` reads it for the app name, window title, legacy migration, per-theme window background and icon. `scripts/electron-dist.mjs` passes appId, product name, artifact name and icons to electron-builder.
  - **Delivery:** the desktop workflow takes a `brand` input (tag pushes build halo). The npm package ships only brands with `publishNpm: true`; `backend/scripts/assert-publishable-brand.js` checks `backend/public/brand.json` in `prepack` and as its own CI step. Mercer is distributed as the desktop installer only (plus local web builds).
- **Consequences:**
  - Each brand's names and images never reach the other's bundle (verified on both builds).
  - The E2E suite runs on the Halo build; `e2e/brand-mercer.spec.ts` runs only on a `BRAND=mercer` web build and skips otherwise.
  - A new brand is a new folder plus a `brand.<id>.ts` and a build configuration; no runtime switch exists to test.
  - **Stack-neutral:** a rebuild needs a build-time brand input that selects a token set, assets, names and packaging identity, and a guard keeping unpublishable brands out of the public package.
- **Alternatives considered:**
  - **Brand chosen at runtime in Appearance:** rejected; every build would ship both brands' assets and four brand and theme combinations would need testing.
  - **The old palette as an extra colour theme only:** rejected; it does not restore the old look (framed shell, banner, names, badge, installer identity).

#### ADR-0046 — The product is "Halo Workbench" in the app and the operating system
- **Status:** Accepted; supersedes the *Name* of ADR-0044 and the halo OS name of ADR-0045
- **Date:** 2026-11-15
- **Context:**
  - "Halo BI Assistant" described the first product: a chat that answers questions about data. The product has become a place to design and run agent workflows on one's own data (workflow designer, runs, agents as building blocks, data readiness, dashboard recreation), with every figure linked to its query. "BI" ties it to dashboards, which the product deliberately is not, and "Assistant" to the chat, which is retired.
  - The UI said "Halo Powered" (the company) while the operating system said "Halo BI Assistant", so the product had two names.
- **Decision:**
  - **One name.** The `halo` brand's product is "Halo Workbench" everywhere: window and document title, header heading, rail brand (HALO wordmark, divider, "Workbench"), Settings build identity, welcome heading, OS app name (`osName`, electron-builder `productName`), executable, installer (`Halo-Workbench-<version>-<os>-<arch>.<ext>`) and data directory. "Halo Powered" stays the company and brand name (`BRAND=halo`, the Labs site).
  - **Same identity.** The `appId` stays `com.halopowered.questions-to-insights`, so the one-click installer replaces an existing install instead of adding a second app.
  - **Data stays where it is.** `brand.json` `legacyOsName` becomes `legacyOsNames`, newest first (`Halo BI Assistant`, `Questions to Insights`). When the profile (`userData`) or the Windows local data directory of the current name does not exist, the app uses the first earlier-named one that exists, in place; nothing is moved or copied.
  - **Old backends still stop.** At startup the stale-backend check accepts the current executable name and each legacy name, so a backend orphaned by the previous release (`Halo BI Assistant.exe`) is stopped after the upgrade.
  - **Unchanged:** the npm package (`@jhon-buendia-halo/questions-to-insights`), the web data directory (`~/.questions-to-insights`), the internal name "Questions to Insights", the Labs page's copy and subdomain.
- **Consequences:**
  - Specs, unit tests, E2E selectors and the application-shell screenshot that named "Halo Powered" or "Halo BI Assistant" as the product change with this ADR (app-shell R1, R7, R32, R33, R51, R57).
  - An upgraded install keeps a data directory named after an earlier product name; it is invisible to the user and avoids a move that could fail half-way.
  - The Start menu shortcut and install folder follow the new name; the previous release's uninstaller, which the installer runs first, removes the old ones.
  - **Stack-neutral:** a rebuild needs a packaging identity that survives renames and a data-directory lookup that falls back to earlier names.
- **Alternatives considered:**
  - **Move the data to a folder of the new name:** rejected; a cross-device or locked-file failure half-way would split or lose data for no visible gain.
  - **Rename only the UI and keep "Halo BI Assistant" in the OS:** rejected by the user; the product would keep two names.
  - **New `appId`:** rejected; the new app would install beside the old one and start with an empty profile.

#### ADR-0047 — Long work the user starts runs as a background task owned by the shell, not by the screen that started it
- **Status:** Accepted; amended by ADR-0057 (a queued run is a running task)
- **Date:** 2026-11-15
- **Context:**
  - The renderer has no router: changing area, view, tab or opening Settings destroys the screen. Twenty slow operations kept their in-progress state in the component, so leaving made the work invisible (a dataset save, a Testing Data load, ontology suggestions), cancelled it (an inventory load, a synthetic profile) or left it untracked (an eval run, whose poll timer even outlived the page). The user saw a dataset appear only when its save ended and asked for the process to stay visible.
- **Decision:**
  - **One root service, `BackgroundTasksService`** (`frontend/src/app/core/background-tasks/`): a task is `{ kind, key, title, work }`, where `work` is a factory of an Observable that the service subscribes at the root. The component that starts it never subscribes; it reads its busy state and result back from the task (`active(kind, key)`, `latest(kind, key)`, `finished$`), so a screen shown again is right. The same kind and key never runs twice.
  - **One place to see it:** a Background tasks button in the rail above System logs, with the count of running tasks, and its panel (ui.md 3.7). The rail exists in both brands; the header crumb does not exist in `mercer`.
  - **One outcome message:** the service toasts the end once, with **Open** (back to the result) or **Retry** (the same work again); `ToastService` gains one optional action per toast.
  - **No backend change for these tasks:** a root subscription keeps the HTTP request open, so the backend sees no closed connection. Kept in memory only; nothing is stored.
  - **Workflow runs are a separate decision:** their stream is closed by the page and the backend stopped a run when its connection closed (api.md 3.6); keeping them alive needed the backend change of roadmap 1.26.5, ADR-0048.
- **Consequences:**
  - Each long operation is wired to the service once (roadmap 1.26.2–1.26.4); new long work starts there instead of in a component.
  - Components lose their own toasts for that work, and the E2E specs that waited for a component toast keep working because the copy is the server's message.
  - Tasks do not survive a window reload; work the backend finishes anyway (a dataset save) still lands, only its row in the panel is lost.
  - **Stack-neutral:** a rebuild needs an app-level job registry that outlives screens, a single indicator, and screens that read their state from it.
- **Alternatives considered:**
  - **Keep each component's state in its own feature service:** rejected; twenty ad-hoc stores and no single place to see what runs.
  - **Header indicator:** rejected by the user in favour of the rail; the `mercer` banner has no crumb.
  - **Backend job queue for every operation:** rejected for now; the requests already complete if the client keeps the connection, so a queue would add endpoints and storage for no visible gain.

#### ADR-0048 — A workflow run runs detached from its connection: a live-run registry with a numbered event log, re-attach and a Stop endpoint
- **Status:** Accepted; amended 2026-11-17 (a no-progress watchdog and a forced stop, last Consequences bullet); amended by ADR-0057 (the run cap queues instead of refusing, and a restart queues a running run again instead of failing it)
- **Date:** 2026-11-15
- **Context:**
  - A run's stream (api.md 119, 138) was its lifetime: the backend aborted the run when the connection closed, and the workflow page closed it when it was left (the renderer has no router, ADR-0047). Leaving the page, reloading or closing the window stopped the run; the user asked for runs to keep going and show in Background tasks (roadmap 1.26.5).
  - ADR-0043 keeps a suspended run's runtime in server memory (`SuspendedRuns`); the same pattern holds a running one. The installed Mastra 1.66 exposes `watch`/`cancel` only as internal run API, and our agent steps run through the session turn path, not Mastra's stream.
  - Chromium allows 6 connections per origin, so one SSE connection per background run would starve the app.
- **Decision:**
  - **The run is detached.** 119 and 138 start (or resume) the run on the signal of an in-memory registry, `LiveRuns` (`backend/src/modules/workflows/live-runs.ts`, no framework import), keyed by run id: its `AbortController`, a numbered log of its events (consecutive `text` and `reasoning` deltas merged, at most 5,000 entries), its followers and its end; an ended run's log is dropped 10 minutes after its end. The HTTP response is one follower: it replays the log from the start, then goes on live; closing it only unsubscribes. Each frame carries its `seq`.
  - **Two new routes.** `GET /workflow-runs/:id/events/stream?after=<seq>` (149) follows a held run again from any client; `POST /workflow-runs/:id/stop` (150) aborts it (stored `stopped` as before, the log ending with `done`), is idempotent, and drops a waiting run as expired.
  - **The page follows; it never owns the run.** Leaving the workflow page drops the stream only; opening the workflow again, or the run from Runs or its task, follows it with 149 from `seq` 0, rebuilding the live view (steps, Thinking, tool calls, the answer forming). Stop calls 150.
  - **Background tasks poll.** Each run is a `workflow-run` task (ADR-0047) whose work reads the run (121) every 3 s until it ends, so background runs hold no SSE connection; at start-up the runs the server reports `running` or `suspended` (120) get their task back.
  - **Unchanged:** Try it (129) and a step's chat (137) stay tied to their connection; 118 runs inline.
  - **Amends ADR-0043:** a run's runtime stays in server memory, now while it runs too, not only while it waits.
- **Consequences:**
  - A backend restart still ends a running run: it is stored `failed` at start-up (workflows R20; since ADR-0057 it is queued again instead), and a waiting one `stopped`, as before; nothing of the registry is persisted.
  - The stream's frames gain `seq` (api.md 3.6); a stopped run's stream ends with `done` rather than nothing; a client must call 150 to stop.
  - Memory: one log per live run and per run ended in the last 10 minutes, bounded by the cap.
  - **Stack-neutral:** a rebuild needs a server-side run that outlives its request, a replayable event log per run, a follow endpoint and a stop endpoint.
  - **Amendment 2026-11-17: no client abort bounds a detached run, so the server does.** Every turn the service drives (119, 118, 138, Try it) has a no-progress watchdog: no event for 15 minutes (`WORKFLOW_RUN_IDLE_MINUTES`, `0` off; never while the run waits for the user) aborts its work with the no-progress error as the abort's reason, and the run is stored `failed` with `The run made no progress for <n> minutes and was stopped`, not `stopped`. Stop (150), and a stalled run, end the run without its work when that work has not unwound 10 seconds after the abort: stored `stopped` (or `failed`) with its steps as last tracked, the log ended; the work's late unwind keeps that status, releases the host, sends nothing, and stores nothing for a run deleted meanwhile (its workspace and memory thread deleted then). Making each call honour the abort is separate work.
- **Alternatives considered:**
  - **B — Mastra's `watch`/`cancel` on the workflow run:** rejected; internal API, every agent step would be rewritten off the session turn path, and the evals would change.
  - **C — Keep the stream open from a root frontend service:** rejected; a reload or closed window still stops the run, and each background run holds one of 6 connections per origin.

#### ADR-0049 — Review a Website drives the computer's own browser from the backend, measures before it asks a model, and keeps site sign-ins encrypted
- **Status:** Superseded (2026-11-26): the user removed Review a Website, its agent Iris, the site-review module and the saved site sign-ins (workflows R49). The text below is kept as history; only the headless-browser launcher survives, as the one the conversation export draws with (ADR-0056).
- **Date:** 2026-11-16
- **Context:**
  - The `site-mapping-agent` prototype crawls a site with Playwright, screenshots every page per screen size and sends each full-page screenshot to a vision model for QA. The user asked to bring its goal into the app as a workflow (roadmap 1.27).
  - The backend runs as Electron-as-Node (desktop) or plain Node (npm package): neither has a browser Playwright can drive. Bundling Chromium adds about 150 MB to the Windows installer; the only installer is Windows, where Microsoft Edge is always present.
  - A vision model is costly per page and screen and imprecise on what can be measured (contrast ratios, overlap, sizes); its coordinates drift.
  - Many sites to review need a sign-in, often SSO with MFA.
- **Decision:**
  - **Browser:** `playwright-core` (no bundled browser) in the backend launches the machine's Microsoft Edge (`channel: 'msedge'`), else Google Chrome; `EXPORT_BROWSER_PATH` (until 2026-11-26 `SITE_REVIEW_BROWSER_PATH`) names another executable (tests, CI). The launcher now lives in `modules/conversation-export/export-render.ts` and serves the conversation export only (ADR-0056). `playwright-core` stays outside the backend bundle (it reads its own files); `axe-core` was removed from the backend with Review a Website. No `sharp`.
  - **Measure first (removed 2026-11-26):** the measuring of a page by axe and a DOM snapshot, and the vision review per template, went with Review a Website.
  - **Sign-in (removed 2026-11-26):** the saved site sign-ins (`site_signins`, data-model 3.19) went with the workflow.
- **Consequences:**
  - A machine with neither Edge nor Chrome cannot run the workflow; the step says so.
  - The backend now starts a browser process per step of a run; GET navigation only, same origin, an exclusion pattern for sign-out and delete links.
  - Screenshots of signed-in pages stay in the run's workspace on the user's computer.
  - **Stack-neutral:** a rebuild needs a headless browser driver, an accessibility engine, a store for an encrypted session per site, and a run that can wait for the user.
- **Alternatives considered:**
  - **Bundle Chromium:** rejected, about 150 MB more per installer for a browser Windows already has.
  - **A hidden Electron `BrowserWindow` in the main process:** rejected, desktop only (the npm package has no Electron) and a new IPC path.
  - **Vision on every page, as the prototype:** rejected for phase 1, the cost and the imprecision above.
  - **Username and password filled by the crawler:** rejected, breaks on SSO and MFA and stores passwords.

#### ADR-0050 — Paged, filtered reads of a stored query push LIMIT/OFFSET and structured filters into an outer query
- **Status:** Accepted
- **Date:** 2026-11-15
- **Context:**
  - Datasources R37 applies a query's row limit after the statement runs, in memory, so no query showed more than 500 rows and an answer kept 200; past that, the only way was the CSV (api.md 143, 148). Users with thousands of rows asked to page through and filter them (roadmap 1.28).
  - The read-only guard scans the whole statement, quoted identifiers included, so a wrapper that quotes a column such as `"Last Update"` would be refused if it were checked like the stored SQL.
- **Decision:**
  - **A connector method `runPagedSql`** wraps the stored statement as an aliased subquery (its own top-level LIMIT, when it has one, raised to 50,001 as the CSV does; otherwise unlimited, so filters see the whole result): `SELECT _qti.*, COUNT(*) OVER () … FROM (<sql>) AS _qti WHERE … ORDER BY … LIMIT n OFFSET m`. One execution per page.
  - **Filters are structured only** (`FilterSpec`: a known result column, an operator, values), compiled with bound parameters per driver (`$n`, `:pn`, `?`); identifiers are checked against the result's columns and quoted per dialect; LIMIT and OFFSET are code-checked integers. No model writes SQL for a view: `result-explorer` returns a structured view.
  - **Only the stored SQL goes through the read-only guard;** the wrapper is the connector's own text.
  - Order is stable: the requested keys, else the stored query's own outer `ORDER BY` when expressible on its columns, else the first column, then every orderable column as a tie-breaker.
  - **R37 stays true everywhere else** (agent queries, re-run, samples).
- **Consequences:**
  - Every page re-runs the statement under its datasource's timeout; a REST datasource re-fetches its endpoints.
  - A Databricks warehouse that refuses parameter markers cannot filter (400), never inlined values.
  - Text filters compare `LOWER(CAST(…))` and do not use indexes; accepted: the database does the work and a page returns at most 100 rows.
  - **Stack-neutral:** a rebuild needs a parameterised outer query over the stored statement and a column allow-list.
- **Alternatives considered:**
  - **Load the result once and page in memory (SQLite):** rejected; memory per open inspector and stale rows.
  - **Let a model write the filtered SQL:** rejected; an injection surface and no stable evidence link.
  - **Page only on the client:** rejected; limited to the 200 stored rows.

#### ADR-0051 — Inferred column lineage for the Consumption Gap Analysis
- **Status:** Superseded (2026-11-26): the user removed Consumption Gap Analysis with its agents Rosa, Leo and Nora (workflows R50, [agents.md](agents.md) 5.20), and with it the inferred lineage. The text below is kept as history (amended 2026-11-17: the value checks ran four at a time, committed in query order, and a stop cancelled the running ones).
- **Date:** 2026-11-16
- **Context:**
  - Consumption Gap Analysis ([agents.md](agents.md) 5.20; workflows R37) must say, for every gap of the Consumption layer, whether the data sits in Normalized or Landing, so the fix starts in the right layer (roadmap 1.30).
  - No declared lineage can be assumed: the medallion models users bring have no dbt manifest, no catalog lineage and no naming convention shared across teams; the only facts are the datasets' schema notes (which schema is which layer, datasets R40-R47), the entities and columns the dataset tools list, and the rows a read-only query can read.
  - A model asked for lineage invents plausible edges, and a run cannot afford one query per column pair: a model of 80 entities has thousands of pairs.
- **Decision:**
  - **Candidates in code:** pairs of columns in adjacent layers (Landing → Normalized, Normalized → Consumption; Landing → Consumption only when the run has no Normalized table) whose names match once normalised (lower case, layer prefixes such as `raw_`, `stg_`, `fct_`, `agg_` and storage suffixes such as `_str`, `_txt` removed) with a compatible type family, each with a method (`name` or `similar-name`) and a confidence.
  - **Bounded value checks:** one read-only statement per candidate worth checking whose two entities share a Postgres or Databricks datasource, at most 40 per run, measuring the share of the target's distinct values found in the source; a match upgrades the edge to `values` with its `overlap`, a failed check keeps the name edge. Each check runs on the guarded read-only path and is recorded as a `run_readonly_sql` source of the answer, so the query inspector shows it.
  - **The mapper's sources as edges:** when the Layer Mapper names the same requirement field in two layers, Trace gaps adds a `mapped` edge between those columns, with the expression that computes it.
  - **Every edge carries its method and confidence** (`name`, `similar-name`, `values`, `mapped`), so the report says how each was found. `name` (equal normalised names) starts at 0.75 and `similar-name` (token overlap of at least 0.5) at 0.4 + 0.4 × overlap, plus 0.15 when the normalised table names are equal, times a type factor; a checked pair whose target values are at least 80 % found in the source becomes `values` (confidence 0.9 or more), under 20 % is dropped; an unchecked name edge is kept only at 0.7 or more; a `mapped` edge has 0.8.
- **Consequences:**
  - A gap is traced through lineage the run can show and re-run, never through a model's guess; the report and the answer never name a column the catalogs lack.
  - A renamed or reshaped column (a split, a pivot, a code mapped to a label) can be missed; the mapper's `mapped` edges cover some of it, and the report shows the method so a reader can weigh it.
  - Pairs on different datasources and REST datasets are never value-checked: their edges stay name edges.
  - The checks add up to 40 queries to a run, four at a time ([agents.md](agents.md) 5.20, `SQL_BATCH_CONCURRENCY`), each with the datasource's timeout, committed in query order; a stop starts no new query and cancels the ones running.
  - **Stack-neutral:** a rebuild needs the schema notes, the column catalog and a guarded read-only query path; no lineage store.
- **Alternatives considered:**
  - **Declared lineage (dbt manifest, catalog lineage, user hints):** rejected for this version; no source is common to the models users bring. Hints are a follow-up.
  - **Ask a model for the lineage:** rejected; unverifiable edges.
  - **Check every column pair by query:** rejected; thousands of queries per run.
  - **Parse the views' and jobs' SQL:** rejected; Landing and Normalized are often loaded by tools outside the database.

#### ADR-0052 — Excel and CSV files are a datasource kind, imported once into a DuckDB database per datasource
- **Status:** Accepted
- **Date:** 2026-11-17
- **Context:**
  - Users keep much of their data in Excel workbooks and CSV exports and want to ask questions of them as they do of a database (roadmap 1.31). Datasets draw every entity from one datasource and address it as `catalog.schema.table` (datasources R30, datasets R2); the agents, the query inspector and the paged result reader (ADR-0050) all work through a connector's read-only SQL.
  - The REST connector loads its rows into a throwaway SQLite database on every query (datasources R36). For a workbook that means parsing the file again on every agent query and every inspector page; parsing an 8 MB, 200,000-row sheet takes about 1 s with exceljs (measured 2026-11-17).
  - DuckDB already ships in the backend (`@duckdb/node-api` 1.5.2 through `@mastra/duckdb`, kept unbundled as a native addon, delivery.md 1). Its built-in `read_csv` reads CSV with type detection; its `excel` extension reads `.xlsx` with a sheet, a range and a header flag (0.44 s for the same sheet, measured). The extension is not built in: by default DuckDB downloads it from `extensions.duckdb.org` on first use, which fails on an offline or proxied Windows machine.
  - Model-authored SQL that reaches DuckDB could call its file functions (`read_csv('<any path>')`, `read_text`) on the user's disk; the syntactic guard (datasources R33) does not refuse them.
- **Decision:**
  - **A fourth datasource kind, `file`** ("Excel / CSV"), whose configuration is a list of files and, per file, its sheets with the import options the user confirmed (include, header row, range, exclude the last row, read every column as text). `.xlsx` and `.csv` only, at most 200 MB per file.
  - **Import once, query many times.** Uploaded files are copied into the data dir (`files/<datasourceId>/`) and every included sheet becomes a table of that datasource's own DuckDB database (`files/<datasourceId>/data.duckdb`), one schema per file. Replacing a file re-imports it. The originals on the user's disk are never read again or changed.
  - **Entity keys come from the attach name:** each query opens an in-memory DuckDB, `ATTACH`es the datasource's database `AS file (READ_ONLY)`, so `file.<file>.<sheet>` resolves as written, with no rewriting of the statement.
  - **A sandboxed, read-only engine:** after the attach the connection sets `enable_external_access = false` (DuckDB refuses to turn it back on while running) and `lock_configuration = true`, and extension autoinstall and autoload are off. A statement can read only the attached tables; a write is refused by the read-only attach. The R33 guard still runs first.
  - **The `excel` extension ships with the app:** the build fetches the extension for the exact DuckDB version in the lockfile and platform (`windows_amd64` for the installer, the host's for development and the CLI), places it under the backend's resources, and the importer `LOAD`s it from that path. A build check fails when the two versions differ. No request to `extensions.duckdb.org` at runtime.
  - **A new SQL dialect, `duckdb`,** for the paged reader, the dialect named to the agents, the SQL fixer and verifier, and the `sql-analysis` skill.
  - **Out of the first version:** Data Readiness and synthetic data refuse the kind with a clear message, as they refuse REST today; `.xls`, password-protected workbooks, live links to the original file and writing back to a workbook.
- **Consequences:**
  - Queries read a columnar database instead of parsing a file: an aggregate over 200,000 rows answers in milliseconds, and the query inspector's pages (ADR-0050) cost one query each.
  - The data dir grows by the files and their DuckDB copy; deleting the datasource deletes both. A change to the original file reaches the app only through Replace file.
  - Upgrading `@mastra/duckdb` (and so DuckDB) requires fetching the matching extension; the build check makes a mismatch fail the build instead of breaking Excel import silently.
  - Type detection is DuckDB's: whole numbers in an `.xlsx` read as `DOUBLE`, and a column's type follows its first data row; the review dialog shows the detected types and offers "Read every column as text". Since 2026-11-17 a cell that does not fit that type no longer fails the import: the sheet is read again as text and each column typed from all its rows (datasources R57).
  - **Stack-neutral:** a rebuild needs a per-datasource store of the imported tables, queried read-only, with no access to other files; the engine is replaceable.
- **Alternatives considered:**
  - **Parse into in-memory SQLite on every query, as REST does:** rejected; a re-parse per query and per page, weak types (dates as text) and slow on large sheets.
  - **Import into a PostgreSQL database:** rejected; the desktop user has no PostgreSQL of their own.
  - **Read `.xlsx` with exceljs and append the rows into DuckDB:** kept as the fallback if the extension cannot ship; slower (about 2.5×) and needs our own type detection.
  - **Query the original file in place (`read_xlsx` on each query):** rejected; the file can move or change under a saved dataset, and the browser build has no file path.

#### ADR-0053 — A follow-up can ask one agent of Answer a Business Question alone, on a second engine
- **Status:** Accepted. **Removed 2026-11-23:** the user removed Answer a Business Question, the only workflow it served, together with the `ask-agent` engine, `ask-agent-context.ts` and the `context.askStep` follow-up (agents.md 5.21; workflows R40, R48); a request that names `context.askStep` is now refused with 400 for every workflow. Avery + Michael stays. The text below stays as history.
- **Date:** 2026-11-17
- **Context:**
  - Every follow-up of Answer a Business Question ran the whole workflow again (Load catalog, Plan, Analyse, Validate, Write answer), so "shorter", "as a table" or "next page" cost about as much as the first question.
  - The user picked, among three approaches (a smarter router inside the workflow, a picker in the follow-up composer, a supervisor agent over subagents), the picker: the user chooses which agent answers, and the whole workflow stays the default.
  - Four of the six agents (Olivia, Jessica, Nathan, Zoe) are step agents: one structured call with no tools and no chat of their own. Only the Analyst and Sarah can answer as an agent turn.
- **Decision:**
  - **A run of the same workflow, on a second engine.** The follow-up is stored as a run of `answer-business-question` with `context.askStep`; its turn runs on `ask-agent`, an internal Mastra workflow whose one `.branch()` takes the asked step. Each engine step has the asked catalogue step's id, so the run's tracker shows that step and skips the rest, and the Run panel, the Runs tab and the query inspector need nothing new.
  - **The same calls as the workflow's steps.** The engine's runtime is built in `TurnEngine` beside Answer a Business Question's, from the same closures: the agent stream for the Analyst and Sarah, `writeAnswer`, `plan`, `interpretFollowUp` with `pageResult`, `readImages`. No agent's instructions or tools change.
  - **Code-written answers for step agents that have no chat:** Olivia's plan and Zoe's notes become the answer through fixed text; Nathan's new-question case answers where to ask instead of planning.
  - **Jessica's evidence is carried, not recomputed:** the earlier answer's records and their evidence facts become this turn's records, so the new answer's sources open in the query inspector (CLAUDE.md, *query inspector*).
- **Consequences:**
  - A single-agent follow-up makes one model call (Jessica, Olivia, Nathan, Zoe) or one agent turn (the Analyst, Sarah) instead of four or more; it gets no Validate, retry or Write answer around it, so its answer carries only that agent's guarantees.
  - The picker lists only steps that ran in the shown run; a run that asked one agent has only that step, so its own follow-up offers that agent or the whole workflow.
  - `answer-business-question`'s graph and contract hash are unchanged, so no eval set and no stored suspended run is affected.
  - **Stack-neutral:** a rebuild needs a run store with a context field, a way to run one step's model call outside its workflow, and the shared answer path.
  - **Amended 2026-11-20:** the picker is gone from the UI together with the whole follow-up composer ("the follow-up question is useless since it was removed"); the backend keeps `context.askStep` and the `ask-agent` engine, which no screen sends.
  - **Amended 2026-11-19:** Answer a Business Question became one line ("the workflow will be linear, there will be no follow-up questions"): Interpret follow-up, Page result, Page answer and Clarify left it (Plan asks in its own step), so Nathan is no longer askable and the graph and contract hash above changed. The rest of this record is kept as written.
- **Alternatives considered:**
  - **A router inside the workflow (more `.branch()` arms after Interpret follow-up):** automatic, but a wrong route is invisible to the user; not picked.
  - **A supervisor agent with subagents (`agents:` in Mastra 1.66):** flexible, but the flow would come from a prompt (against ADR-0034), with a supervisor call on top of every subagent call; not picked.
  - **Mastra's time travel (`run.timeTravel`) from the asked step:** needs snapshots kept after a run ends (ADR-0043 keeps them only while suspended) and runs every step after the target; rejected.
  - **The node chat path (agents.md 5.16) for every agent:** step agents would answer in their JSON format, and the reply would live in the step's chat, not in the Run panel; rejected.
- **Amendment (2026-11-17): Build visual is askable.**
  - Build visual (`build-visual`, Ryan, `visualization`) joins the askable steps, as a fifth step agent with one model call. Why: users want a different visual (another chart type, other measures) without running the whole workflow again; the Tailor form's free-text field covers edits to an existing visual, not a new one from the answer's rows.
  - Ryan designs a new visual (v1) from the earlier answer's question, text and records, with the follow-up text as his instruction; no query runs. His answer is code-written (`Here's a new visual of the earlier answer: "<title>".`, or `I couldn't build a new visual: <reason>`), so it is not an agent turn.
  - It is the one askable step whose earlier `skipped` status (Build a visual unticked) or `visual.skipped` does not refuse it: rows are what it needs, and with none the request is refused with `The earlier answer has no query rows to chart`.
  - The Decision and Consequences above stand; the graph and contract hash of `answer-business-question` are still unchanged.

#### ADR-0054 — Eval traffic is marked in the trace, and Monitoring reads eval runs for Agent quality
- **Status:** Accepted. Amends ADR-0038.
- **Date:** 2026-11-22
- **Context:**
  - The operator approved an Agent quality tab on Monitoring: one row per agent persona with its eval pass rate, pass^3 and tool figures from its eval runs, and its p95 latency and cost per call from live calls.
  - Eval runs call the same agents as users do, and nothing tells their traces apart (no tag, metadata or resource id; they show `session: null`, as previews do).
  - CLI eval runs (`run-assistant-evals.ts`) were never saved, and no run recorded its set or model, so pass^3 could mix models.
- **Decision:**
  - **Marker.** Every eval case runs inside its run's scope: `runAssistantEvalCase` wraps the whole case (setup, target, synthesis, judge, clean-up) in `inEvalRun(jobId)`, an `AsyncLocalStorage` scope (`mastra/evals/eval-run-scope.ts`), and a run's `finish` runs in it too. The Observability config's span output processor `EvalRunMarker` writes `eval-run-id = <jobId>` (`EVAL_RUN_CONTEXT_KEY`, `mastra/evals/eval-trace-marker.ts`) into the `metadata` of every span started inside a scope: agent runs, model generations, steps, tool calls and workflow spans, whatever request context the span was created with. Mastra runs output processors synchronously when a span starts, in the caller's async context, so this holds for the wrapper targets (Result Explorer, Query Explainer, Site Reviewer, isolated calls, whole-workflow runs) whose app functions build their own call and start a new trace. The case's request context also carries the key, listed in `requestContextKeys`, as a second path.
  - **Classification.** A model call is an eval call when any span of its trace carries `metadata."eval-run-id"`. Every other call is live, including calls recorded before this change.
  - **Monitoring reads `eval_runs` read-only** through `EvalRunsRepository`. Endpoint #163 joins those runs (by agent registry key) with the trace store's live calls (by Mastra agent id).
  - **Every run records `setId`, `provider`, `model` and `source`.** The CLI saves its runs to `eval_runs` as the UI does; a record is inserted only once its first question has finished, so a preflight refusal leaves nothing. Old runs: the set is derived from `caseIds` when one set holds them all; the model is `Unknown`, and such runs are never pooled into pass^3.
- **Alternatives considered:**
  - **`tracingOptions.tags`/`metadata`:** rejected; they go on the root span only, and every wrapper target, the judge and the synthesis would need them threaded by hand.
  - **The request context alone (the first build):** rejected after a real run; the Result Explorer target's app function builds its own call without the case's request context, so its 39 model generations started unmarked traces and counted as live. Forwarding it through every app function would leave each new target to remember it.
  - **Matching the throwaway host id `run-eval-<uuid>`:** rejected; best-effort, and absent from calls made without a session.
  - **A new eval-calls collection:** rejected; it duplicates the trace store (ADR-0038).
- **Consequences:**
  - Every span of an eval trace carries one more metadata key; other traces are unchanged.
  - Any model call a case makes is marked, in a new trace or not, as long as it runs in the case's async call chain; work handed to a queue or worker started outside the scope would not be. A guard test (`eval-run-marker-guard.spec.ts`) runs a case of every target in `EVAL_SETS` and fails when the runner uses the target outside the scope.
  - Live calls running at the same time as an eval run are not marked: the scope follows each async call chain, not the process.
  - Live figures include old eval calls until they leave the period.
  - The CLI writes to the data dir it boots on, and beside a running app it shares SQLite and Mastra's DuckDB lock, as it already did.
  - **Stack-neutral:** a rebuild needs an async-context scope per eval case whose id a span hook writes onto every span started in it, a run store with set and model, and a read path over both.

#### ADR-0055 — Live dashboards: a row snapshot per artifact version, drawn by the fixed runtime
- **Status:** Accepted
- **Date:** 2026-11-22
- **Context:**
  - Avery's team had no way to give the user an interactive dashboard on real data. Dashboard Image to Artifact (agents.md 5.17) draws a dashboard from a screenshot with **invented** values, and Map a Dashboard to Data (5.18) maps one to columns without drawing the rows. The user wants to ask Avery for a dashboard, ask again to change it, and take it away as plain files.
  - The fixed runtime (`recreate-dashboard.runtime.ts`) already draws any dashboard blueprint with working filters, and the blueprint schema already names columns (a measure's column, a widget's dimension, a filter's column), so the same drawing can run on real rows.
  - The connectors clamp a query to 500 rows unless a limit is passed, and a turn's stored records keep 200 rows, so neither carries a dashboard's data.
  - Artifacts had no versions and were rendered at each read.
- **Decision:**
  - **A new teammate, Clara (`bi-analyst`), who designs data, not code.** Avery calls her through `build_dashboard`, offered only when the user asks for a dashboard or the conversation has one. Clara explores with the read-only dataset tools and submits one **draft** (title, theme, filters, widgets and measures over columns) together with **one data query** (`submit_dashboard`). Her draft schema is her own; the blueprint schema and the contract hashes of the two dashboard workflows do not change.
  - **The host runs the query and keeps a row snapshot.** The host runs the submitted query with a row limit of 5,000 (carried to every connector), checks that every column the draft names is in the result, converts numbers and dates, and keeps the rows as the file `artifacts/<id>/v<N>/rows.json`, beside a version of the artifact (not in the document store, whose documents stay small). The snapshot is what the dashboard shows from then on; it is not refreshed.
  - **A version per turn, the same artifact for the whole conversation.** An artifact holds `versions`: each turn of the conversation that changes the dashboard adds the next one, built from the conversation's current version, which a later turn is handed by the host. A version never changes. The top-level `blueprint` is the current version's, so existing readers keep working, and a legacy document reads as a version 1 without rows. The fields are optional: no migration.
  - **The fixed runtime draws the rows.** The runtime's `mount` takes the rows and draws on them with its own filter logic; no model writes markup, style or script, as for the other dashboards. A download is the same runtime and the same rows as plain files (`index.html`, `styles.css`, `app.js`, `data.js`, `query.sql`, `README.txt`) that open from the computer's files.
- **Consequences:**
  - The dashboard is a **snapshot of at most 5,000 rows and 2 MB**: a question that needs more rows is answered by aggregating in Clara's query. It is stale the moment the data changes; a new version re-runs the query.
  - Nothing a model wrote is executed in the dashboard or in the zip: the model's text reaches the page only as text, and the data is escaped JSON.
  - Row files are user data in the app's data directory: they are removed with the artifact and are not part of any export of the document store.
  - Clara's quality is bounded by the draft schema (the widget and filter kinds the runtime draws) and is measured by her own eval set (agents.md 8.1); Avery's own choices have no eval set (agents.md, open gaps), the gate keeping the tool out of runs without a dashboard.
  - **Stack-neutral:** a rebuild needs a store for versions with a side file per version, a runtime that draws a blueprint from rows, a way to run one read-only query with a larger row limit, and a zip writer.
- **Alternatives considered:**
  - **B. A visual spec per dashboard, drawn by the visual designer's runtime (agents.md 6.8):** reuses Ryan's pipeline and its charts, but a spec describes one visual, not a set of widgets sharing filters over one dataset, so the filters would need a second runtime; rejected.
  - **C. The model writes the dashboard's code (HTML, CSS and JS):** the most flexible, and the same route Ryan's legacy mode took, but every dashboard would need validation and repair, a follow-up would rewrite the code and drift, and the zip would ship code nobody reviewed; rejected against ADR-0034 (the flow and the code come from the host).
  - **A (chosen): the blueprint drawn by the fixed runtime on real rows,** which reuses the runtime, its filters and its tests, makes a version a small diffable draft, and keeps the model's output to data.

#### ADR-0056 — The conversation export is built by the backend and drawn by the computer's own browser
- **Status:** Accepted
- **Date:** 2026-11-23
- **Context:**
  - A conversation with Avery (workflows R45) holds answers, their queries and a dashboard that changes version by version. The user wants to take the whole conversation away as a file to share, a PDF and a PowerPoint, **dashboards included**, and asks Avery for it in the conversation itself.
  - The dashboards are drawn by the fixed runtime (ADR-0055) in a browser: no server-side library draws their charts as the user sees them.
  - Review a Website (ADR-0049) already drives the computer's own Edge or Chrome headless from the backend through `playwright-core`, which ships no browser.
  - Avery writes the file's words; a summary is where an invented figure would hide.
- **Decision:**
  - **Avery's own tool, behind a gate.** `export_conversation` (agents.md 3.18) is offered only when the message asks to export or share the conversation (`asksForExport`, a pure function of its words, English and Spanish). With the gate closed her tools, run facts, instructions and skills are unchanged. She writes only the title, a summary and one headline (and up to three points) per earlier question, in the conversation's language, following the `conversation-export` skill; the rest of the files is the conversation itself, read by the backend.
  - **The figures are checked before anything is drawn.** Every number she writes must be one of the conversation's answers (the same string, or the same value under `1,234.5` or `1.234,5` grouping); otherwise the tool names the figures and makes nothing.
  - **The backend builds the report and the browser draws it** (approach A, chosen by the operator on 2026-11-23). A global `conversation-export` module reads the conversation's runs and their dashboard versions, draws each version in the browser of ADR-0049 at 1280 px and cuts it into **one image per row of widgets** (table widgets read as text), so no page or slide cuts a widget. The PDF is the browser's print of an HTML report; the PowerPoint is written with `pptxgenjs` (MIT) as native text and tables, the dashboard rows as images. The latest version of a dashboard goes in full, each earlier one as its first row. The layout is the operator's accepted prototype.
  - **The files are kept.** They go to `<data dir>/exports/<id>/`, with a `conversation_exports` document (data-model 3.20), and the answer carries the export (`answer.export`) for its card; api.md 167 serves them.
- **Consequences:**
  - Exporting needs Edge or Chrome on the computer, as Review a Website does; without one, Avery says so and no file is made. One export runs at a time.
  - A table widget shows the rows the dashboard runtime shows (at most 25): its full data stays in the dashboard. An answer's table on a slide is cut at 6 columns and 11 rows, a table widget at 12 rows, each with a note; the full answer is in the slide's notes and the PDF.
  - The report prints with scripts off and the answers' raw HTML escaped: what a model wrote reaches the files as text only.
  - A new dependency, `pptxgenjs` 4.0.1, and a new collection and data folder with no way yet to list or delete an export.
  - The brand comes from `APP_BRAND` (Halo by default): the backend does not otherwise know the build's brand.
  - **Stack-neutral:** a rebuild needs a headless browser that prints HTML to PDF and screenshots a page region, a PowerPoint writer, and the conversation's runs and dashboard versions.
- **Alternatives considered:**
  - **Native PDF (`pdfkit`) and PowerPoint charts (`pptxgenjs` charts):** no browser, but every dashboard widget kind would need a second drawing in two libraries that would never match the runtime's; rejected by the operator.
  - **The tab exports it (the renderer prints or captures the open conversation):** the browser is already there, but the export would need the conversation and its dashboards open on screen, would not work for Avery from the conversation's words, and would leave nothing on the run; rejected by the operator.
  - **A (chosen): the backend builds the files and drives the local browser,** which reuses ADR-0049's browser and ADR-0055's runtime, draws the dashboards exactly as the user saw them, and keeps the files with the run.

#### ADR-0057 — Persistent run queue and restart recovery
- **Status:** Accepted. Amends ADR-0048 (and ADR-0047 for its task rows).
- **Date:** 2026-11-23
- **Context:**
  - A workflow run (api.md 119) holds one of `WORKFLOW_MAX_LIVE_RUNS` slots (8). The ninth start was refused with `429`, so the user had to retry by hand.
  - A backend restart marked every `running` run `failed` (`The app stopped before the run finished`), although the user's question was still good and nothing was lost but the run's own work.
  - The runs already live in `workflow_runs` (data-model 3.16), and `LiveRuns` (ADR-0048) already holds each run's abort signal and event log in memory.
- **Decision:**
  - **The queue is `workflow_runs` plus a FIFO wait in `LiveRuns`.** 119 inserts the run `queued` (with `queuedAt`), writes its input images to its workspace, holds it in `LiveRuns` and sends `run`, then `queued` when no slot is free. When a slot frees, the oldest queued run (by `queuedAt`) starts. A dispatched run is prepared again from its stored doc, so a follow-up gets a fresh transcript; a refusal there ends the run `failed` with that message.
  - **The cap bounds running runs, not accepted ones.** 118 stays inline with no slot; resumes (138) and suspended runs behave as before. A queued run counts as active for delete, archive, visuals, evidence and node chats, and Stop stores it `stopped` at once.
  - **At-least-once, from scratch, 3 attempts.** At start-up a `running` run with fewer than 3 starts (`attempts`, `RUN_MAX_ATTEMPTS`) becomes `queued`: steps, output, error and answer cleared, its memory threads deleted, workspace inputs kept. A run cut off after its third start becomes `failed` as before. Queued runs are dispatched once the whole app is up (`onApplicationBootstrap`). Suspended runs are unchanged.
  - **No step resume.** The restarted run repeats its steps; resuming mid-run is ADR-0043's approach C, still deferred.
- **Consequences:**
  - A crash repeats the run's LLM calls and cost, up to 3 times per run.
  - Input images are written when the run is accepted, not when it starts, so a queued run uses disk before it uses a slot.
  - A re-prepare can refuse (a dataset or workflow removed while the run waited); the run then ends `failed` with the refusal.
  - `queued` joins the status union and the wire shape gains `queuedAt` and `attempts`; both are optional, so no migration.
  - The idle watchdog times only running time: a queued run is never timed.
  - **Stack-neutral:** a rebuild needs a durable run record with a queued state, an in-memory wait ordered by acceptance time, a start-up pass that re-queues interrupted runs under an attempt limit, and a dispatch step after start-up.
- **Alternatives considered:**
  - **A library queue on PGlite (pg-boss):** rejected; a second store and worker model for a queue the run table already is.
  - **BullMQ:** rejected; it needs Redis, which a desktop app does not run.
  - **DBOS:** rejected; it needs Postgres, and its SQLite support is an open PR (#1288).
  - **Inngest or Temporal sidecars:** rejected; a separate server process for one local app.
  - **Mastra `restart()`:** rejected for now; it needs workflow snapshots the app disables, and the agent turns' state is not in them (ADR-0043 approach C, deferred).

#### ADR-0058 — A conversation with a built-in agent outside any workflow
- **Status:** Accepted. Amends ADR-0041 and ADR-0042 (for built-in conversational agents) and agents-evals R53/R90.; amended by ADR-0059 (2026-11-26): Elena's engine also hosts every user agent's Try it, on a preview-shaped run host; her page still has no Try it of its own
- **Date:** 2026-11-25
- **Context:**
  - The conversation of workflows R45/R46 is Avery's, in the workflow Answer a Business Question (Avery + Michael): a supervisor and a team. The product wants to compare it with **one** agent that covers the same scope alone (answers with the query inspector, the conversation's dashboard, the export, one clarifying question that waits, a conversation that never ends unless archived), and to let the user talk to her directly, **not tied to any workflow**.
  - ADR-0041 retired chats (every message is a run) and ADR-0042 made agents and workflows separate: an agent has no run of its own and agents-evals R53 forbids "Run". Yet a run already is the unit that holds a conversation: the run host (agents.md 5.14) stores the transcript, `conversationId`, the dashboard and the export, and the run routes (117-119) take any id.
- **Decision:**
  - **A conversation with a built-in agent is a run of `agent:<key>` on the run host (option A).** The first built-in conversational agent is Elena, the Insights Lead (`insights-lead`, agents.md 2.23): her messages are runs of `agent:insights-lead`. The id is accepted by 117-119, never listed by 116 and not in the Workflows catalogue; `agent:` keeps meaning "an agent's own binding".
  - **Conversational bindings.** One registry (`CONVERSATIONAL_BINDINGS`, agents.md 5.14) lists every conversational id: Avery's workflow (`kind: 'team'`) and `agent:insights-lead` (`kind: 'solo'`), each with its engine, its step, the agent the user talks to, the run host's agent and the export author. `conversationalBindingOf(workflowId)` replaces every Avery-only test (`isOrchestratedWorkflow`); there is one dispatch path, one engine factory (`conversationTurnWorkflow`) and one conversation (thread, `conversationId`, dashboard carry, export, suspend and resume, archive) for both.
  - **A solo turn** (`runSoloTurn`) runs one agent with the tools gated by the request (dashboard, export), checks her answer (`validateAttempt`) and makes at most one repair round.
  - **The page** is the workflow-run chat in a `conversation` variant, on Elena's Agent personas page (ask button `Ask Elena`), with a left conversations panel (collapsed by default) fed by `GET /conversations` (api.md 168).
- **Consequences:**
  - api.md 2.6.2: `agent:insights-lead` is accepted by 117-119 (it answered `404` before); every other `agent:<key>` still does.
  - agents-evals R53: "Run" stays forbidden on an agent, except **Ask <name>** on a built-in conversational agent; Elena has no Try it.
  - Avery's workflow and Elena share one path, so a change to the conversation applies to both; Avery's evals run base against branch when it changes.
  - No new collection and no migration: the runs live in `workflow_runs` (data-model 3.16); `ChatMessage.checks` is optional.
  - **Stack-neutral:** a rebuild needs a registry of conversational ids, one turn engine per binding kind, a run record that holds a conversation's turns, and a list of one agent's conversations.
- **Alternatives considered:**
  - **A (chosen): a run of `agent:<key>` on the run host,** which reuses the stored conversation, the run chat and the run routes.
  - **B: revive chat sessions:** rejected; ADR-0041 retired them and a second conversation store would duplicate the run's.
  - **C: a catalogue workflow for Elena:** rejected; she is not tied to a workflow, and listing her would put a one-agent "workflow" beside Avery's.

#### ADR-0059 — User agents run on Elena's conversation engine; Emily, Ryan and Rachel are removed
- **Status:** Accepted. Amends ADR-0008, ADR-0022, ADR-0025, ADR-0029, ADR-0040, ADR-0041, ADR-0042, ADR-0043 and ADR-0058.
- **Date:** 2026-11-26 (option B chosen by the user the same day). Plan: [docs/plans/elena-hosts-user-agents.md](../../docs/plans/elena-hosts-user-agents.md)
- **Context:**
  - ADR-0008 made every user agent a stored configuration of the `assistant` (Emily): her prompt, tools and turn, with the agent's instructions as context Block 5. Since then Elena (`insights-lead`, ADR-0058) covers the same scope with checks, one repair round, the query inspector, a conversation and a wait-and-resume path, so two agents answered from data.
  - Around Emily the app also kept a visual designer (Ryan, `visualization`), careful mode with an independent cross-check (Rachel, `sql-verifier`), the visual and panel tools and the workflow bar tool. The user decided to remove Emily, Ryan and Rachel, and with Kevin, Olivia and Jessica gone (#165) to keep one answering agent next to Avery's team.
  - Try it (agents-evals R60) is a draft that is never stored; a user agent that asks the user a question has to be able to wait for the answer inside the preview.
- **Options:**
  - **A: Elena on `agent-turn`.** Give her prompt to the single-step turn that Try it used. Smallest diff, but no engine for a wait: a question would end the preview, and her repair round and checks would have to be rebuilt in a second place.
  - **B: Elena's conversation engine, with draft runs that suspend (chosen).** A draft runs as a run of `agent:<user agent id>` on `insights-lead-conversation`, on a preview-shaped run host, and can suspend and resume (api.md 129, 169) without ever being stored.
  - **C: a user agent as a stored Elena conversation.** Store the draft run like a conversation. Rejected: Try it is a preview, not a record, and a stored draft would need its own clean-up when the agent is deleted or edited.
- **Decision:**
  - **User agents run on Elena** (agents.md 2.23, *User agents on Elena*). Her prompt and checks stay hers; the agent supplies context Block 5 (last in her `context`), its datasets, its optional tool selection (`sample_rows`, `ask_clarification`), its model and effort overrides (model policy `override-or-step-model`), and its in-app skills after hers. The dashboard and export gates stay closed in Try it.
  - **Drafts suspend and resume.** `WorkflowRunsService` keeps a waiting draft in server memory for 30 minutes, at most 20 (the oldest expires first), and `POST /agents/:id/draft-runs/:runId/resume/stream` (api.md 169) continues it. The engine's framework snapshot is dropped on resume, expiry or restart.
  - **Removed:** Emily (`assistant`) with her prompt, Ryan (`visualization`) with the designer pipeline and the `interactive-visuals` skill, Rachel (`sql-verifier`) with careful mode, the `create_visual`, `update_visual`, `show_in_panel` and `update_workflow` tools, the eval host, the `careful` flag and the endpoints 130, 131 and 134. `GET /agents/assistant`, `/agents/visualization` and `/agents/sql-verifier` answer `404`. **Kept:** the viewer of a stored visual, its revert, refresh and download, and the visual spec and chart runtime.
  - **Retired ids are read, never run.** `agent:assistant` stays a stored workflow id whose chip still reads `Assistant`; a stored `crossCheck`, `visual`, panel items and workflow states still open. A stored `visuals` in a tool selection and an override saved for a removed agent are ignored.
  - **Evals follow.** The `assistant` sets (`world-cup`, `world-cup-excel`, `world-cup-rest`, `formula-1`) are ported to Elena's target; the `evals` script replaces `evals:assistant` (agents-evals R75, R113).
- **Consequences:**
  - **Cost.** Try it moves from the saved model to Elena's routing (Opus 5.5 at effort `high` on a Claude provider), unless the user agent sets a model. Her repair round adds up to one more attempt.
  - **Gates.** The dashboard and export gates are closed in Try it, so a user agent never builds a dashboard or an export.
  - **Memory.** While a draft waits, the framework keeps a snapshot of its run; it is deleted on resume, expiry or restart (`discardSuspendedWorkflowRuns`). A waiting draft is lost on restart by design.
  - **No fallback agent.** The turn engine answers `404 Agent "<key>" not found` for an unregistered key; no stored session runs a turn (ADR-0041).
  - **Proof.** The agent inventory hashes per scenario: Elena's plain hash and every untagged scenario stay identical, only the user-agent scenarios differ, and every other agent is identical.
  - **Stack-neutral:** a rebuild needs one answering agent whose engine can suspend, a preview host that is never stored, a held-run table with a time limit and a cap, and a way to read, but not run, the ids of removed agents.
- **Alternatives considered:** A and C above.

#### ADR-0060 — A second solo conversational agent: Dana, with readiness computed in code
- **Status:** Accepted. Extends ADR-0058 (a conversation with a built-in agent outside any workflow) and ADR-0059 (the shared conversation engine); replaces the removed Data Readiness Agent.
- **Date:** 2026-11-26 (approach C chosen with the user the same day). Plan: [docs/plans/data-readiness-assessor.md](../../docs/plans/data-readiness-assessor.md); the user's specification: [docs/plans/data-readiness-assessor-source.md](../../docs/plans/data-readiness-assessor-source.md).
- **Context:**
  - The user removed the Data Readiness Agent (Sarah, `data-readiness`), its workflow and its report collection the same day (workflows R50), and then supplied a new specification: a Data Readiness Assessor with a rubric (six dimensions, levels 0-4 and N/E, six blocking gates, weights by use type, a verdict decided by gates and minimums), ten skills, a baseline between assessments and the guardrails "evidence or it does not count" and "never show a personal value".
  - The specification assumes tools the app does not have (a data catalog, test and pipeline history, access policies, ticketing, document stores). The app has the dataset tools (`list_entities`, `describe_entity`, `run_readonly_sql`, `sample_rows`), the query inspector and a conversation that can wait for the user (ADR-0058).
  - A verdict is a decision users will quote and compare over time. A model that adds up levels, weighs dimensions and applies gates can be wrong, and can be wrong differently on each run, which breaks the comparison against a baseline.
- **Options:**
  - **A: a prompt-and-skills agent.** Dana is an agent with the specification's prompt and skills, and the model measures with the dataset tools, assigns levels, applies the gates and writes the verdict. Smallest diff and closest to the source text. Rejected: the verdict and the levels depend on the model's arithmetic and judgement, differ between runs of the same data, and cannot be tested as unit tests; an assessment could not be a stable baseline.
  - **B: a fixed workflow.** A code-defined workflow (as the removed Assess Data Readiness) runs the whole assessment with no conversation: the user picks datasets and gets a report. Deterministic, but the use case, its risk and its critical fields come from a dialogue, a workflow needs them as inputs up front, and the user could not ask a follow-up or drill down. Rejected: it is the shape that was just removed, and it loses the scoping.
  - **C: a conversation with one tool that computes the assessment (chosen).** Dana is a solo conversational agent on the shared conversation engine (ADR-0058); one tool, `assess_readiness`, takes the scoping card and computes the measurements, levels, gates, verdict, weighted score and baseline comparison in code, from the dataset tool services; the model scopes with the requester and narrates what the tool returned.
- **Decision:**
  - **Approach C.** A third conversational binding (`agent:data-readiness-assessor`, engine `data-readiness-assessor-conversation`, `kind: 'solo'`; agents.md 5.14), a second instance of the shared `conversationTurnWorkflow`: the page, the conversations panel, suspend and resume, archive and export are Elena's code path, unchanged.
  - **Readiness is computed in code.** `modules/readiness-assessor/` holds the rubric (version 1.0, [data-readiness](../capabilities/data-readiness/spec.md)), the measurements, the levels, the gates, the verdict and the baseline comparison as pure functions over a port (`ReadinessPort`), so they are unit-tested without a model or a database. The model never computes, adjusts or rounds a verdict (data-readiness R3).
  - **Evidence or N/E.** Every level and gate cites evidence; what the app cannot measure is declared and capped at what was measured, never guessed (data-readiness R5 and R7). Measurements are portable aggregate SQL plus checks in code over a sample, so no dialect-specific query is needed and no personal value leaves the engine (data-readiness R8).
  - **New names, nothing revived.** A new agent key, a new collection (`readiness_assessments`, data-model 3.21), a new tool and new field names; `readiness_reports` stays dropped.
  - **Scope of the agent.** The classes `person` and `data`, the shared dataset tools, `explore_result`, `ask_clarification` and `assess_readiness`, ten skills, `step-model` with no Opus routing, no memory, 20 steps (agents.md 2.24).
- **Consequences:**
  - **Reproducible verdicts.** The same data and the same scoping card give the same assessment, so the baseline comparison is meaningful; the model only changes how it is told.
  - **A narrower reach than the source specification.** Owner metadata, test results, pipeline history, classification, access policies, retention and lineage are always `N/E` today (data-readiness R7), so level 4 is out of reach until the app can measure an automatic control. The tool lists them in every assessment rather than hide the gap. A richer connector later changes the port, not the rubric.
  - **The tool's cost is bounded.** The sample size follows the risk (200, 1,000, 5,000 rows, capped by the connector) and every statement is a read-only aggregate.
  - **Rubric changes are versioned.** A change to the rubric is a new `rubricVersion`; the comparison with an older baseline says so.
  - **Evals.** Her set runs her whole over the Testing Data fixtures with seeded defects; the checks read the stored assessment, so a regression in the engine fails a unit test before it fails an eval.
  - **Stack-neutral:** a rebuild needs a conversational agent that can wait for the user, a tool the host runs deterministically and whose output the model must quote, a document store for the baseline and a read-only aggregate query path.
- **Alternatives considered:** A and B above.

## Level 4 — Code

```mermaid
flowchart TB
  subgraph fe["Frontend (features/sessions)"]
    chat["SessionChat<br/>(session-chat.ts)"]
    api["SessionsApiService<br/>(fetch stream reader)"]
    shell["App shell<br/>(app.ts onVisualUpdated)"]
    panel["InteractiveVisualPanel<br/>(interactive-visual-panel.ts)"]
    iframe["sandboxed iframe<br/>(srcdoc, sandbox=allow-scripts)"]
  end

  subgraph be["Backend (modules/sessions)"]
    ctrl["WorkflowsController<br/>POST /workflows/:id/runs/stream<br/>(text/event-stream)"]
    svc["SessionsService.streamRunTurn<br/>(requestContext: session-id, active-visual-id, turn-data-records)"]
    bridge["tool-services bridge<br/>(createVisual / updateVisual)"]
    vis["VisualizationService<br/>(create, update, revert, load)"]
    validate["validation<br/>(spec check, or new Function parse + 1 retry)"]
    frame["visualization-document.ts<br/>(qti- frame from transcript: contextFor)"]
  end

  subgraph ma["mastra/"]
    assistant["assistant agent"]
    tool["create_visual / update_visual<br/>(tools/visual.tools.ts)"]
    designer["visualization agent<br/>(designer sub-call)"]
  end

  files[("session workspace<br/>visuals/id/vN/: index.html, body.html,<br/>styles.css, script.js, manifest.json, data.json")]

  chat -->|"user message + activeVisualizationId"| api
  api -->|"HTTP POST, SSE response"| ctrl
  ctrl --> svc
  svc -->|"agent.stream()"| assistant
  assistant -->|"tool call"| tool
  tool -->|"getDatasetToolServices()"| bridge
  bridge --> vis
  vis -->|"bundle + captured rows + instruction"| designer
  designer -->|"spec or HTML/CSS/JS"| validate
  validate --> vis
  vis --> frame
  vis -->|"writeVersion, currentVersion = N"| files
  tool -->|"visualId, version, title"| svc
  svc -->|"SSE event: visual-updated"| api
  api --> chat
  chat -->|"visualUpdated output"| shell
  shell -->|"open visual id + version"| panel
  panel -->|"GET /sessions/:id/visualizations/:vid?version=N"| api
  ctrl -->|"load(version)"| vis
  panel -->|"framed index.html as srcdoc"| iframe
  iframe -.->|"postMessage visual-error (panel shows banner)"| panel
```

*Historical since 2026-11-26 (ADR-0059): the designer, `create_visual`/`update_visual` and the `visual-updated` event are gone; a stored visual is still loaded, reverted and refreshed through `VisualizationService` and drawn in the sandboxed iframe, as the lower half of the diagram shows.*

*Visual tailoring loop (as it was): a chat turn's `create_visual`/`update_visual` tool call runs the designer agent through `VisualizationService`, writes a new `visuals/<id>/v<N>/` version in the session workspace, and the `visual-updated` SSE event makes the panel reload it into a sandboxed iframe that reports runtime errors back via `postMessage`.*


<!-- Code-level decisions (patterns, conventions with architectural weight) go here. -->
