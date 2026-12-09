-- Kuhn agent backend database schema (SQLite).
-- Applied on every server start via db/init.js; CREATE ... IF NOT EXISTS makes
-- it idempotent. Timestamps are ISO-8601 UTC text (sorts chronologically).
-- The default-tenant rows and agent/tool seed live in db/seed-data.js.

-- ============================================================
-- Agents
-- ============================================================
CREATE TABLE IF NOT EXISTS agents (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  slug          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  description   TEXT,
  system_prompt TEXT NOT NULL,
  -- Per-agent model id (story 021); NULL falls back to AGENT_MODEL / SDK default
  model         TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ============================================================
-- Tools
-- ============================================================
CREATE TABLE IF NOT EXISTS tools (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  slug              TEXT NOT NULL UNIQUE,
  name              TEXT NOT NULL,
  description       TEXT,
  parameter_schema  TEXT,  -- JSON
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ============================================================
-- Agent ↔ Tool assignments (many-to-many)
-- ============================================================
CREATE TABLE IF NOT EXISTS agent_tools (
  agent_id  INTEGER NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  tool_id   INTEGER NOT NULL REFERENCES tools(id)  ON DELETE CASCADE,
  PRIMARY KEY (agent_id, tool_id)
);

-- ============================================================
-- Organizations / Users / Memberships (story 005)
--
-- A real tenant model: projects are owned by an organization; a user reaches
-- an org through a membership. Identity here is deliberately minimal — enough
-- to resolve a current user → org memberships — not a full auth provider. The
-- session middleware (src/session.js) maps a request to a users row; swapping
-- in SSO later means changing that resolver, not this schema.
-- ============================================================
CREATE TABLE IF NOT EXISTS organizations (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  slug        TEXT NOT NULL UNIQUE,
  -- Epic 011: platform lifecycle. Suspension is enforced in the single access
  -- chokepoint (db/orgs.js checkOrgAccess), so every org-scoped route refuses
  -- at once; only the super-admin /api/admin routes ignore it.
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  -- Story 011-003: org-level knobs, JSON merged over defaults at read time
  -- (db/org-settings.js is the schema + validator).
  settings    TEXT NOT NULL DEFAULT '{}',
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE,
  display_name  TEXT,
  -- Story 011-001: platform flag, synced from KUHN_SUPERADMIN_EMAILS at boot
  -- (flips both ways). NEVER consulted by tenancy guards — a super-admin
  -- without a membership is a stranger to every org's content.
  is_superadmin INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Roles (story 010-003): viewer < editor < owner. Existing DBs are rebuilt by
-- db/init.js applyMembershipsRoleMigration ('member' rows become 'editor');
-- keep this DDL byte-compatible with MEMBERSHIPS_NEW_DDL there.
CREATE TABLE IF NOT EXISTS memberships (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id     INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  role       TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('owner', 'editor', 'viewer')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, org_id)
);

CREATE INDEX IF NOT EXISTS idx_memberships_user ON memberships(user_id);
CREATE INDEX IF NOT EXISTS idx_memberships_org  ON memberships(org_id);

-- ============================================================
-- Auth (story 007-002): magic-link login tokens and DB-backed sessions.
-- Both store only a sha256 hash of the secret the user holds — a leaked DB
-- cannot mint logins. The session cookie carries the raw session token plus
-- an HMAC signature (KUHN_SESSION_SECRET); see src/db/auth.js.
-- ============================================================
CREATE TABLE IF NOT EXISTS auth_tokens (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash  TEXT NOT NULL UNIQUE,
  email       TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  used_at     TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash  TEXT NOT NULL UNIQUE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- Personal API tokens (issue #152): a long-lived bearer credential a user
-- mints for scripts and external tools (the sciwriter interchange). Acts as
-- that user through the same session() → guards path as a cookie. Only the
-- sha256 of the raw token is stored; the raw value is returned once at mint.
CREATE TABLE IF NOT EXISTS api_tokens (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  token_hash    TEXT NOT NULL UNIQUE,
  last_used_at  TEXT,
  expires_at    TEXT NOT NULL,
  revoked_at    TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens(user_id);

-- ============================================================
-- Projects
-- ============================================================
CREATE TABLE IF NOT EXISTS projects (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  -- Legacy tenant column (story 018): a stable string handle. org_id is the
  -- live tenant scope every query filters on.
  owner_id      TEXT NOT NULL DEFAULT 'default',
  org_id        INTEGER REFERENCES organizations(id) ON DELETE RESTRICT,
  name          TEXT NOT NULL,
  -- A document-type slug (issue #106). Validated against the effective
  -- doc-type catalog for the project's org (db/doc-types.js) at the API
  -- boundary, not by a CHECK: types are extensible per organization.
  project_type  TEXT NOT NULL,
  config        TEXT NOT NULL DEFAULT '{}',  -- JSON
  root_path     TEXT,
  -- Issue #190: soft delete. NULL = live. A deleted project is invisible to
  -- every member/guest path (db/projects.js getProject filters it); an org
  -- owner restores it or purges it (row + workspace directory) from Org admin.
  deleted_at    TEXT,
  deleted_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_projects_owner ON projects(owner_id);
CREATE INDEX IF NOT EXISTS idx_projects_org   ON projects(org_id);

-- ============================================================
-- Conversations
-- ============================================================
CREATE TABLE IF NOT EXISTS conversations (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id  INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  -- Who started it (story 007-001). Nullable: pre-attribution history stays
  -- NULL — no fake backfill. Existing DBs get the column via db/init.js.
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  agent_slug  TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_conversations_project
  ON conversations(project_id);
CREATE INDEX IF NOT EXISTS idx_conversations_agent
  ON conversations(agent_slug);

-- ============================================================
-- Jobs (durable agent task records — story 011)
-- ============================================================
CREATE TABLE IF NOT EXISTS jobs (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id       INTEGER REFERENCES projects(id) ON DELETE CASCADE,
  conversation_id  INTEGER REFERENCES conversations(id) ON DELETE SET NULL,
  parent_job_id    INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
  -- Whose request ran this job (story 007-001); sub-jobs inherit the parent's.
  user_id          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  role             TEXT NOT NULL,
  -- Job lifecycle (issue #118 stage 1). Open states: queued (created, not
  -- yet running), running, waiting_for_user (parked on ask_user — stage 2
  -- makes it durable), retry_wait (persisted provider backoff — stage 5).
  -- Terminal: done, error, cancelled, interrupted (process died and the job
  -- is not resumable). 'pending' was the pre-#118 name for queued; the
  -- init.js rebuild maps it. Mirrored in init.js JOBS_NEW_DDL.
  status           TEXT NOT NULL DEFAULT 'queued' CHECK (status IN (
                     'queued', 'running', 'waiting_for_user', 'retry_wait',
                     'done', 'error', 'interrupted', 'cancelled'
                   )),
  input            TEXT NOT NULL,
  context          TEXT,  -- JSON
  session_id       TEXT,
  -- Effective runtime identity (STH-47): which provider/model actually ran
  -- this job, so a continuation or retry can never silently switch
  -- mechanics. NULL for pre-migration rows.
  provider         TEXT,
  model            TEXT,
  -- Canonical Kuhn continuation after the run's final attempt (STH-47):
  -- the provider-neutral record a follow-up task can resume from. NULL for
  -- failed runs without a record and pre-migration rows.
  continuation     TEXT,  -- JSON
  error            TEXT,
  input_tokens     INTEGER NOT NULL DEFAULT 0,
  output_tokens    INTEGER NOT NULL DEFAULT 0,
  -- Last turn's prompt size (input + cache read/write) — the context the
  -- session carries forward (STH-52 meter). input_tokens above is cumulative
  -- task throughput; mirrored in init.js COLUMN_MIGRATIONS.
  context_tokens   INTEGER NOT NULL DEFAULT 0,
  -- Hand-off note written when the token budget paused this run (issue
  -- #110): what was in progress, what remains, decisions taken. NULL for
  -- runs that ended any other way (or whose note could not be captured).
  -- Mirrored in init.js COLUMN_MIGRATIONS.
  handoff          TEXT,
  -- Which budget paused the run and when it resets (issue #129 item 3):
  -- JSON { scope: 'task'|'user'|'project', period?, resetsAt? }, written
  -- beside the hand-off note so a reload rebuilds the same pause card.
  -- NULL for runs that ended any other way. Mirrored in init.js.
  pause            TEXT,  -- JSON
  -- Spend ledger (issue #110): this job's tokens weighted by model cost
  -- relative to the top tier (runtime.js ledgerWeight), so org budgets sum a
  -- spend-like figure across models. Updated per turn. Mirrored in init.js.
  weighted_tokens  INTEGER NOT NULL DEFAULT 0,
  -- Model routing diagnostics (issue #107/#112): the profile the route
  -- selected for this job and the endpoint the provider call egressed to,
  -- beside provider/model above. Mirrored in init.js COLUMN_MIGRATIONS.
  profile          TEXT,
  endpoint         TEXT,
  -- Why that profile: the 0..1 difficulty the dispatcher supplied (1 when
  -- omitted) and whether an org route ('org') or the seeded deployment
  -- default ('deployment') chose it — so routing decisions can be judged
  -- across runs, not just live. NULL for pre-migration rows. Mirrored in
  -- init.js COLUMN_MIGRATIONS.
  difficulty       REAL,
  route_source     TEXT,
  -- The chat this top-level run belongs to (issue #113 item 1). NULL for
  -- sub-agent jobs, compose-mode (/write) runs, seeding stages, and
  -- pre-migration rows. Mirrored in init.js COLUMN_MIGRATIONS.
  chat_id          INTEGER REFERENCES chats(id) ON DELETE SET NULL,
  -- Durable job lifecycle (issue #118 stage 1; all mirrored in init.js
  -- COLUMN_MIGRATIONS). root_job_id ties a dispatch tree to its top-level
  -- job (self for depth 0): one query for the tree, one budget row.
  root_job_id      INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
  -- `${hostname}:${pid}:${startedAt}` of the process that ran/owns the job;
  -- lease_until / heartbeat_at are claimed by the stage-4 worker loop and
  -- stay NULL until then.
  worker_id        TEXT,
  lease_until      TEXT,
  heartbeat_at     TEXT,
  attempt          INTEGER NOT NULL DEFAULT 0,
  -- The persisted cancel flag: set on every open row of the tree by
  -- POST /jobs/:id/cancel, org suspension, membership removal or the
  -- deadline, and honoured at the run's next control point (before a
  -- provider turn, before a mutating tool, when a question is answered).
  -- cancel_reason: user | suspended | removed | deleted | deadline |
  -- parent | disconnect | shutdown.
  cancel_requested_at TEXT,
  cancel_reason    TEXT,
  waiting_since    TEXT,
  wake_at          TEXT,
  -- Wall-clock bound for the whole tree (AGENT_RUN_MAX_MS); set on the root
  -- row and inherited by sub-jobs.
  deadline_at      TEXT,
  -- Weighted budget consumed by the tree so far, kept on the root row.
  budget_used      INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_jobs_project
  ON jobs(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_status
  ON jobs(status);
-- idx_jobs_user_created (user_id, created_at — org budget ledger reads,
-- issue #110), idx_jobs_chat (chat_id, created_at DESC — issue #113) and
-- idx_jobs_root (root_job_id — issue #118) are
-- NOT declared here: all three columns are COLUMN_MIGRATIONS, and on an existing
-- database this script runs BEFORE init.js adds them — a CREATE INDEX over a
-- missing column aborts the whole boot. init.js applyJobsIndexMigration()
-- creates them once the columns exist (the same ordering rule as
-- idx_knowledge_items_catalog, issue #65; db/init.test.js enforces it).

-- ============================================================
-- Chats (issue #113 item 1): one durable thread between a user and one
-- agent in one project. The provider session id, the canonical
-- continuation, the user's model pin and the fresh-start hand-off note live
-- HERE, not in the browser tab — so a conversation continues from any tab
-- or device instead of forking, and the client merely names the chat.
-- There is deliberately no `status` column: status is a read-time
-- projection of current_job_id's job row (db/chats.js chatStatus) until
-- #118 stage 1 lands explicit job states.
-- ============================================================
CREATE TABLE IF NOT EXISTS chats (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id      INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  agent_slug      TEXT NOT NULL,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title           TEXT,
  session_id      TEXT,
  continuation    TEXT,  -- JSON (STH-47 canonical continuation of the last run)
  pinned_profile  TEXT,  -- the user's model pick for this agent (issue #134)
  pending_handoff TEXT,  -- STH-55 note captured at the last fresh start; delivered with the next message
  current_job_id  INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
  last_message_at TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (project_id, agent_slug, user_id)
);

CREATE INDEX IF NOT EXISTS idx_chats_project_user
  ON chats(project_id, user_id);

-- ============================================================
-- Org token budgets (issue #110, parts 3–4): per-user / per-project overrides
-- of the org-default limits (organizations.settings user_token_budget /
-- project_token_budget, 0 = unlimited) and the manual reset marker. Usage is
-- SUM(jobs.weighted_tokens) since the later of the period start and reset_at;
-- db/org-budgets.js owns the semantics. One row per (org, scope, member).
-- ============================================================
CREATE TABLE IF NOT EXISTS org_budgets (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id       INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  scope        TEXT NOT NULL CHECK (scope IN ('user', 'project')),
  scope_id     INTEGER NOT NULL,          -- users.id or projects.id
  limit_tokens INTEGER,                   -- NULL = inherit the org default; 0 = unlimited
  reset_at     TEXT,                      -- usage counts from here when later than the period start
  reset_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (org_id, scope, scope_id)
);

-- ============================================================
-- Messages (append-only — no updated_at)
-- ============================================================
CREATE TABLE IF NOT EXISTS messages (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id   INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  -- Attribution (story 007-001): assistant/tool rows carry the user whose
  -- request ran the job, not an agent identity.
  user_id           INTEGER REFERENCES users(id) ON DELETE SET NULL,
  role              TEXT NOT NULL CHECK (role IN ('system', 'user', 'assistant', 'tool')),
  content           TEXT,
  tool_calls        TEXT,  -- JSON
  tool_call_id      TEXT,
  -- Tool-result outcome (issue #42): 1 = the tool returned isError, 0 = ok,
  -- NULL = not a tool result / pre-migration row. Lets log audits find
  -- failing tool calls without parsing result text.
  is_error          INTEGER,
  token_count       INTEGER,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation
  ON messages(conversation_id, created_at);

-- ============================================================
-- References (story: references in SQLite). Per-project bibliography store —
-- canonical source for citations; draft/references.bib is derived from this.
-- ============================================================
CREATE TABLE IF NOT EXISTS bib_references (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id       INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  cite_key         TEXT NOT NULL,
  entry_type       TEXT NOT NULL DEFAULT 'article',
  title            TEXT NOT NULL,
  authors_json     TEXT NOT NULL DEFAULT '[]',  -- JSON array of {family, given}
  year             INTEGER,
  journal          TEXT,
  volume           TEXT,
  issue            TEXT,
  pages            TEXT,
  publisher        TEXT,
  doi              TEXT,
  pmid             TEXT,
  pmcid            TEXT,
  url              TEXT,
  abstract         TEXT,
  source_type      TEXT,  -- 'pubmed' | 'arxiv' | 'web' | 'manual'
  identity_status  TEXT NOT NULL DEFAULT 'weak' CHECK (identity_status IN ('strong', 'weak')),
  weak_id_hash     TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_refs_project_key  ON bib_references(project_id, cite_key);
CREATE UNIQUE INDEX IF NOT EXISTS idx_refs_project_doi  ON bib_references(project_id, doi)  WHERE doi IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_refs_project_pmid ON bib_references(project_id, pmid) WHERE pmid IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_refs_project_weak ON bib_references(project_id, weak_id_hash);

-- ============================================================
-- File activity (story 005-002) — append-only per-project file event log
-- plus per-user seen markers. A file is "unseen" for a user when its latest
-- event is newer than their seen_at (or they have no seen row).
-- ============================================================
CREATE TABLE IF NOT EXISTS file_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path        TEXT NOT NULL,
  -- 'moved' is story 012-002's identity-preserving move (path = the NEW path,
  -- meta = {"from":"<old path>"}); one row per move, folder descendants implied
  -- by prefix. 'rename' is dormant — kept so no historical row is invalidated.
  kind        TEXT NOT NULL CHECK (kind IN ('create', 'update', 'delete', 'rename', 'moved')),
  meta        TEXT,   -- JSON sidecar, kind-specific; NULL for kinds that carry none
  agent_slug  TEXT,   -- NULL = user action (upload / delete / rename via the UI)
  -- Who acted (story 007-001): the uploading/deleting user, or for agent
  -- events the user whose request ran the job. Epic 005 shipped without this.
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  job_id      INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
  -- Epic 013: external-reviewer attribution (kind 'update' debounced rows).
  -- Nullable — member/agent rows stay NULL.
  review_link_id INTEGER REFERENCES review_links(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_file_events_project_path
  ON file_events(project_id, path, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_file_events_project_time
  ON file_events(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS file_seen (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path        TEXT NOT NULL,
  seen_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, project_id, path)
);

-- ============================================================
-- Org knowledge library (story 006-001) — per-organization documents whose
-- bytes live at <orgsRoot>/<orgId>/library/<docId>/<filename>. Ingestion
-- (extraction + FTS chunks) is story 006-002; until it runs, documents rest
-- at status 'pending'.
-- ============================================================
CREATE TABLE IF NOT EXISTS org_documents (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id             INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  filename           TEXT NOT NULL,
  title              TEXT,
  mime               TEXT,
  size_bytes         INTEGER NOT NULL,
  sha256             TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
                       'pending', 'ingesting', 'ready', 'failed'
                     )),
  status_detail      TEXT,
  source             TEXT NOT NULL DEFAULT 'upload' CHECK (source IN (
                       'upload', 'project-promotion', 'guidance-import'
                     )),
  source_project_id  INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  created_by         INTEGER REFERENCES users(id) ON DELETE SET NULL,
  -- Issue #65: link back to the Kuhn knowledge catalog for imported items
  -- (NULL for uploads/promotions). Mirrored in init.js COLUMN_MIGRATIONS; the
  -- partial unique index over these columns lives in init.js, NOT here — on an
  -- existing database this script runs before the columns are ALTERed in.
  catalog_item_id      TEXT,
  catalog_item_version INTEGER,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_org_docs_org_sha ON org_documents(org_id, sha256);
CREATE INDEX IF NOT EXISTS idx_org_docs_org ON org_documents(org_id, created_at DESC);

-- ============================================================
-- Kuhn knowledge catalog (issue #65) — org-independent packages/items seeded
-- from guidance-docs/catalog.json (db/knowledge-catalog.js + seed.js). Rows
-- are never deleted once shipped: items that leave the manifest or whose
-- content file is absent in this deploy are marked available = 0 instead,
-- because orgs may still hold imported copies. Per-org enablement is
-- org_knowledge_selections; import status lives on the linked org_documents
-- row (catalog_item_id above), reusing the existing ingest machinery.
-- ============================================================
CREATE TABLE IF NOT EXISTS knowledge_packages (
  id          TEXT PRIMARY KEY,          -- slug from the manifest, never reused
  parent_id   TEXT REFERENCES knowledge_packages(id) ON DELETE RESTRICT,
  title       TEXT NOT NULL,
  description TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  available   INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS knowledge_items (
  id          TEXT PRIMARY KEY,          -- "package/slug" from the manifest
  package_id  TEXT NOT NULL REFERENCES knowledge_packages(id) ON DELETE RESTRICT,
  title       TEXT NOT NULL,
  path        TEXT NOT NULL,             -- relative to guidance-docs/
  version     INTEGER NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('document', 'knowledge-card')),
  source_url  TEXT,
  license     TEXT,
  tags        TEXT NOT NULL DEFAULT '[]',
  available   INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_knowledge_items_package ON knowledge_items(package_id);

CREATE TABLE IF NOT EXISTS org_knowledge_selections (
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  item_id     TEXT NOT NULL REFERENCES knowledge_items(id) ON DELETE CASCADE,
  enabled_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  enabled_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (org_id, item_id)
);

-- ============================================================
-- Org-library ingestion (story 006-002): extracted text chunks + FTS5 index.
-- The FTS table uses the external-content pattern; the triggers keep it in
-- sync for inserts and deletes (chunks are replace-only, never updated —
-- re-ingestion deletes and reinserts, and org_documents cascades fire the
-- delete trigger too).
-- ============================================================
CREATE TABLE IF NOT EXISTS org_document_chunks (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_id        INTEGER NOT NULL REFERENCES org_documents(id) ON DELETE CASCADE,
  seq           INTEGER NOT NULL,
  heading_path  TEXT,
  text          TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_org_chunks_doc ON org_document_chunks(doc_id, seq);

CREATE VIRTUAL TABLE IF NOT EXISTS org_chunks_fts USING fts5(
  text,
  content='org_document_chunks',
  content_rowid='id'
);

CREATE TRIGGER IF NOT EXISTS org_chunks_ai AFTER INSERT ON org_document_chunks BEGIN
  INSERT INTO org_chunks_fts(rowid, text) VALUES (new.id, new.text);
END;

CREATE TRIGGER IF NOT EXISTS org_chunks_ad AFTER DELETE ON org_document_chunks BEGIN
  INSERT INTO org_chunks_fts(org_chunks_fts, rowid, text) VALUES ('delete', old.id, old.text);
END;

-- ============================================================
-- Pending agent edits (story 008-001) — suggestion mode. One row per
-- (project, path): agent writes to draft/** land here as proposals and the
-- file's stored bytes change only on acceptance. base_content is the disk
-- content when first proposed ('' with base_missing=1 for a new file);
-- proposals to the same path coalesce by replacing proposed_content. Diff
-- hunks are derived at read time (src/pending-edits.js), never stored.
-- stale=1 marks a row whose base drifted and could not be re-anchored.
-- ============================================================
CREATE TABLE IF NOT EXISTS pending_edits (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id        INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path              TEXT NOT NULL,
  base_content      TEXT NOT NULL,
  base_hash         TEXT NOT NULL,  -- sha256 hex of base_content
  base_missing      INTEGER NOT NULL DEFAULT 0,
  proposed_content  TEXT NOT NULL,
  agent_slug        TEXT,   -- NULL = human/API-proposed edit
  job_id            INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
  stale             INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (project_id, path)
);

-- ============================================================
-- Margin comments (story 008-004) — anchored threads on document text.
-- Root rows carry the anchor: the exact quoted text plus character-offset
-- hints into the stored markdown. The server never computes editor positions
-- (the Yjs doc is opaque here and rooms are evicted on real writes): clients
-- re-anchor by quote in the open editor, keep positions live via decoration
-- mapping, and report drift back through the anchor endpoint; a quote that no
-- longer exists degrades to orphaned=1 — visible, never dropped. Replies
-- reference the root via parent_id and carry no anchor; resolving is a
-- root-level act. Author is user_id (human) and/or agent_slug (agent-filed;
-- user_id then attributes the requesting user, as in file_events).
-- ============================================================
CREATE TABLE IF NOT EXISTS comments (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path          TEXT NOT NULL,
  parent_id     INTEGER REFERENCES comments(id) ON DELETE CASCADE,
  user_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  agent_slug    TEXT,   -- NULL = human-authored
  job_id        INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
  body          TEXT NOT NULL,
  anchor_quote  TEXT,     -- exact quoted target text (root rows only)
  anchor_start  INTEGER,  -- character-offset hint into the stored markdown
  anchor_end    INTEGER,
  orphaned      INTEGER NOT NULL DEFAULT 0,
  resolved_at   TEXT,
  resolved_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  -- Epic 013: external-reviewer attribution. Nullable — member rows stay NULL;
  -- display names join from review_links.reviewer_name at read time.
  review_link_id      INTEGER REFERENCES review_links(id) ON DELETE SET NULL,
  resolved_by_link_id INTEGER REFERENCES review_links(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_comments_project_path ON comments (project_id, path, created_at);

-- ============================================================
-- External review (epic 013): magic links scoped to one document.
-- Both tables store only sha256 hashes of the secrets the reviewer holds
-- (same discipline as auth_tokens/sessions above). Mint/claim/revoke are
-- durably recorded by these columns; live fan-out is feed-only.
-- ============================================================
CREATE TABLE IF NOT EXISTS review_links (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id     INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path           TEXT NOT NULL,                 -- workspace-relative doc path; rekeyed on move (applyMove)
  mode           TEXT NOT NULL CHECK (mode IN ('view', 'comment', 'edit')),
  token_hash     TEXT NOT NULL UNIQUE,          -- sha256(raw url token)
  -- Deleting the minting user revokes their outstanding links — the safe
  -- default; SET NULL would leave live credentials with no accountable owner.
  created_by     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reviewer_name  TEXT,                          -- claimed display name (claim time)
  claimed_at     TEXT,                          -- NULL = unclaimed; single-claim discipline
  revoked_at     TEXT,
  revoked_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  expires_at     TEXT NOT NULL,
  last_active_at TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_review_links_project_path ON review_links(project_id, path);

CREATE TABLE IF NOT EXISTS review_sessions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash  TEXT NOT NULL UNIQUE,             -- sha256(raw session token)
  link_id     INTEGER NOT NULL REFERENCES review_links(id) ON DELETE CASCADE,
  expires_at  TEXT NOT NULL,                    -- = the link's expires_at at claim time
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_review_sessions_link ON review_sessions(link_id);

-- ============================================================
-- Invitations (story 011-002): the door into an org. Stores only sha256 of
-- the token the invitee holds (auth_tokens discipline); redemption is a
-- single atomic UPDATE in db/invitations.js. State is issued → accepted /
-- revoked / expired (expiry is derived from expires_at, never written).
-- ============================================================
CREATE TABLE IF NOT EXISTS invitations (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email       TEXT NOT NULL,                 -- normalized lower-case
  role        TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  invited_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  token_hash  TEXT NOT NULL UNIQUE,          -- sha256(raw); raw shown once
  expires_at  TEXT NOT NULL,
  accepted_at TEXT,
  revoked_at  TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_invitations_org   ON invitations(org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_invitations_email ON invitations(email);

-- ============================================================
-- Promotion requests (story 011-004): an editor's suggestion that a project
-- file join the org library. Holds only (project_id, path) — never bytes and
-- never an org_documents row — so nothing touches storage/FTS before an owner
-- approves (copy-on-approve). Re-suggest after rejection = a new row.
-- ============================================================
CREATE TABLE IF NOT EXISTS promotion_requests (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id          INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  project_id      INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path            TEXT NOT NULL,
  title           TEXT,
  note            TEXT,
  suggested_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_at      TEXT,
  decision_note   TEXT,
  org_document_id INTEGER REFERENCES org_documents(id) ON DELETE SET NULL,  -- set on approve
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_promotion_requests_org ON promotion_requests(org_id, status, created_at DESC);

-- ============================================================
-- Auth/audit events (stories 011-001/002 AC5): append-only stub, forward-
-- compatible with 010-005's real audit story. Types are the §4.4 enum
-- (org.created, invite.issued, member.role_changed, …).
-- ============================================================
CREATE TABLE IF NOT EXISTS auth_events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  type          TEXT NOT NULL,
  actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  org_id        INTEGER REFERENCES organizations(id) ON DELETE SET NULL,
  email         TEXT,
  meta          TEXT,                        -- JSON sidecar
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_auth_events_org ON auth_events(org_id, created_at DESC);

-- ============================================================
-- Access requests (STH-35): the queue that replaced self-registration.
-- Sign-in is invite-only, so an email with no membership and no pending
-- invitation lands here instead of get-or-creating a user. Holds no secret
-- and grants nothing — approval mints an ordinary invitation, and the
-- invitation remains the only door into an org.
--
-- The partial unique index keeps at most one PENDING row per email: asking
-- again bumps request_count/last_requested_at rather than filling the queue
-- with duplicates. Deciding a row frees the email to request again later.
-- ============================================================
CREATE TABLE IF NOT EXISTS access_requests (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  email             TEXT NOT NULL,           -- normalized lower-case
  note              TEXT,                    -- optional self-introduction
  status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied')),
  request_count     INTEGER NOT NULL DEFAULT 1,
  last_requested_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  decided_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_at        TEXT,
  decision_note     TEXT,
  invitation_id     INTEGER REFERENCES invitations(id) ON DELETE SET NULL,  -- set on approve
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_access_requests_pending
  ON access_requests(email) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_access_requests_status
  ON access_requests(status, last_requested_at DESC);

-- ============================================================
-- Org agent-prompt additions (issue #67): per-agent, org-wide text an owner
-- appends to an agent's system prompt (e.g. data-access guardrails for the
-- analyst). Lives OUTSIDE agents.system_prompt on purpose — seed.js
-- overwrites that column from db/prompts/*.md on every boot, and this table
-- must survive re-seeds. agent_slug is validated against agents.slug at
-- write time rather than by FK: seeding rebuilds agent rows, and a stale
-- addition for a retired slug should linger harmlessly, not block a reseed.
-- ============================================================
CREATE TABLE IF NOT EXISTS org_agent_prompts (
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  agent_slug  TEXT NOT NULL,
  addition    TEXT NOT NULL,    -- non-empty; clearing an addition deletes the row
  updated_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (org_id, agent_slug)
);

-- ============================================================
-- Shared scripts (issue #68): the deterministic path. catalog_scripts mirrors
-- knowledge_items — Kuhn-shipped rows seeded from shared-scripts/catalog.json,
-- never deleted (dropped/missing entries go available = 0). org_scripts is an
-- org's library of runnable scripts (imported from the catalog or promoted
-- from a project), each with an append-only version history holding the
-- actual code text (small, diffable — deliberately NOT storage.js files).
-- script_promotion_requests parallels promotion_requests: metadata only,
-- copy-on-approve, so rejected code never enters the org library.
-- ============================================================
CREATE TABLE IF NOT EXISTS catalog_scripts (
  id          TEXT PRIMARY KEY,             -- "<group>/<slug>", e.g. "r/summarize-csv"
  title       TEXT NOT NULL,
  language    TEXT NOT NULL CHECK (language IN ('r', 'python')),
  path        TEXT NOT NULL,                -- manifest-relative content file
  entrypoint  TEXT NOT NULL,                -- bare filename passed to the interpreter
  version     INTEGER NOT NULL,
  description TEXT,
  args_json   TEXT NOT NULL DEFAULT '[]',   -- [{name, required?, description?}]
  tags        TEXT NOT NULL DEFAULT '[]',
  available   INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS org_scripts (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id                 INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  slug                   TEXT NOT NULL,     -- the run_script handle
  title                  TEXT NOT NULL,
  language               TEXT NOT NULL CHECK (language IN ('r', 'python')),
  description            TEXT,
  args_json              TEXT NOT NULL DEFAULT '[]',
  source                 TEXT NOT NULL CHECK (source IN ('catalog-import', 'project-promotion')),
  catalog_script_id      TEXT,              -- set for catalog imports
  catalog_script_version INTEGER,           -- update available when < catalog version
  -- Disable ≠ delete: past runs keep their provenance; a disabled script is
  -- simply not offered to agents.
  status                 TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_by             INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (org_id, slug)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_org_scripts_catalog
  ON org_scripts(org_id, catalog_script_id) WHERE catalog_script_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS org_script_versions (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  script_id         INTEGER NOT NULL REFERENCES org_scripts(id) ON DELETE CASCADE,
  version           INTEGER NOT NULL,       -- current = MAX(version)
  content           TEXT NOT NULL,
  sha256            TEXT NOT NULL,
  entrypoint        TEXT NOT NULL,
  change_note       TEXT,
  source_project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  source_path       TEXT,
  created_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (script_id, version)
);

CREATE TABLE IF NOT EXISTS script_promotion_requests (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id           INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  project_id       INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path             TEXT NOT NULL,
  title            TEXT,
  note             TEXT,
  language         TEXT NOT NULL CHECK (language IN ('r', 'python')),
  -- NULL proposes a NEW org script; set proposes a new VERSION of that one.
  target_script_id INTEGER REFERENCES org_scripts(id) ON DELETE SET NULL,
  suggested_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_at       TEXT,
  decision_note    TEXT,
  org_script_id    INTEGER REFERENCES org_scripts(id) ON DELETE SET NULL,  -- set on approve
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ============================================================
-- Slide themes (STH-58): Marp theme CSS. catalog_slide_themes mirrors
-- catalog_scripts — Kuhn-shipped rows seeded from slide-themes/catalog.json,
-- dropped entries go available = 0. org_slide_themes holds org-uploaded
-- theme CSS as DB text (small, diffable); an ACTIVE org theme shadows a
-- catalog theme of the same name at render time. Disable ≠ delete.
-- ============================================================
CREATE TABLE IF NOT EXISTS catalog_slide_themes (
  name        TEXT PRIMARY KEY,             -- the front-matter `theme:` handle
  title       TEXT NOT NULL,
  path        TEXT NOT NULL,                -- manifest-relative CSS file
  description TEXT,
  available   INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS org_slide_themes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id     INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  name       TEXT NOT NULL,                 -- from the CSS /* @theme */ header
  title      TEXT NOT NULL,
  css        TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (org_id, name)
);

-- ============================================================
-- Typst templates: page layout (paper, margins, font, spacing) a document
-- renders with — `template: <name>` in its front matter. Same shape as the
-- slide-theme tables: catalog_typst_templates is seeded from
-- typst-templates/catalog.json (dropped entries go available = 0);
-- org_typst_templates holds org-uploaded Typst source as DB text, and an
-- ACTIVE org template shadows a catalog one of the same name at render time.
-- ============================================================
CREATE TABLE IF NOT EXISTS catalog_typst_templates (
  name        TEXT PRIMARY KEY,             -- the front-matter `template:` handle
  title       TEXT NOT NULL,
  path        TEXT NOT NULL,                -- manifest-relative .typ file
  description TEXT,
  available   INTEGER NOT NULL DEFAULT 1,
  docx_path   TEXT                           -- manifest-relative Word reference .docx (pandoc --reference-doc), optional
);

CREATE TABLE IF NOT EXISTS org_typst_templates (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id     INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  name       TEXT NOT NULL,                 -- from the `// @template <name>` header
  title      TEXT NOT NULL,
  source     TEXT NOT NULL,                 -- Typst source exporting `conf`
  docx       BLOB,                           -- optional Word reference document for docx export
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (org_id, name)
);

-- ============================================================
-- Document types (issue #106): what a project IS — manuscript, grant,
-- protocol, SOP, … Same shape as the slide-theme tables: catalog_doc_types
-- is seeded from doc-types/catalog.json (dropped entries go available = 0);
-- org_doc_types holds organization-defined types, and an ACTIVE org type
-- shadows a catalog one of the same slug. Disable ≠ delete. `guidance` is
-- markdown injected into the agents' system prompts for projects of the type.
-- ============================================================
CREATE TABLE IF NOT EXISTS catalog_doc_types (
  slug             TEXT PRIMARY KEY,        -- projects.project_type value
  title            TEXT NOT NULL,
  description      TEXT,
  default_template TEXT,                    -- Typst template name the wizard preselects
  wizard_hints     TEXT NOT NULL DEFAULT '[]', -- JSON array of strings
  guidance         TEXT NOT NULL DEFAULT '',
  sort_order       INTEGER NOT NULL DEFAULT 0,
  available        INTEGER NOT NULL DEFAULT 1
);

-- ============================================================
-- Curated data-source registry: reputable databases, APIs, guidance portals
-- and statutes/regulations, tagged by document type. Seeded from
-- data-sources/catalog.json (db/data-sources.js); dropped entries go
-- available = 0. Rendered into the system prompt of agents that look things
-- up, for projects of a matching type. Prompt guidance, not an allowlist.
-- ============================================================
CREATE TABLE IF NOT EXISTS catalog_data_sources (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  publisher   TEXT NOT NULL,
  url         TEXT NOT NULL,
  kind        TEXT NOT NULL,              -- database | api | guidance-portal | statute-regulation
  access      TEXT NOT NULL,              -- public | key-required | registration-required
  license     TEXT NOT NULL,
  doc_types   TEXT NOT NULL DEFAULT '[]', -- JSON array of doc-type slugs, or ["*"]
  tool        TEXT,                       -- Kuhn tool that queries it, if any
  tags        TEXT NOT NULL DEFAULT '[]', -- JSON array of strings
  notes       TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  available   INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS org_doc_types (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id           INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  slug             TEXT NOT NULL,
  title            TEXT NOT NULL,
  description      TEXT,
  default_template TEXT,
  wizard_hints     TEXT NOT NULL DEFAULT '[]',
  guidance         TEXT NOT NULL DEFAULT '',
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (org_id, slug)
);

-- ============================================================
-- Script runs (issue #68b): provenance for every run_script execution — which
-- script (org-library reference or project-local path), which version, what
-- arguments, how it ended, and where its outputs landed. Append-only; the
-- analyst's provenance.md points here, and disabled org scripts keep their
-- history because these rows reference them.
-- ============================================================
CREATE TABLE IF NOT EXISTS script_runs (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id     INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  job_id         INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
  org_script_id  INTEGER REFERENCES org_scripts(id) ON DELETE SET NULL,
  script_version INTEGER,             -- set with org_script_id
  script_path    TEXT,                -- set for project-local runs
  args_json      TEXT NOT NULL DEFAULT '[]',
  status         TEXT NOT NULL CHECK (status IN ('ok', 'error', 'timeout', 'failed')),
  exit_code      INTEGER,
  duration_ms    INTEGER,
  output_dir     TEXT,                -- project-relative, e.g. analyst/output/run-12-1
  stdout_tail    TEXT,
  stderr_tail    TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_script_runs_project ON script_runs(project_id, id DESC);

-- ============================================================
-- Org secrets (secrets store): named credentials an org keeps for agent-side
-- use — a database DSN the analyst's sandboxed scripts connect with, an API
-- key a backend tool call attaches (e.g. NCBI E-utilities). Values are
-- AES-256-GCM ciphertext (db/org-secrets.js owns the key derivation) and are
-- WRITE-ONLY at the API: no route or tool ever returns a stored value;
-- resolution happens server-side at the point of use.
-- ============================================================
CREATE TABLE IF NOT EXISTS org_secrets (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  name        TEXT NOT NULL,     -- handle agents reference; env-safe: [a-z][a-z0-9-]*
  description TEXT,
  ciphertext  TEXT NOT NULL,     -- base64 iv.tag.data (AES-256-GCM)
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (org_id, name)
);

-- ============================================================
-- Model profiles and per-role routing (issue #107, #111, #112)
-- ============================================================
-- An org-owned model profile: one provider/model/endpoint the org may route
-- agents to, holding a credential REFERENCE (an org_secrets name), never the
-- credential. Deployment-managed profiles (the operator's Anthropic key and
-- the KUHN_PI_* preview) are derived from config at read time and are not
-- rows here — see db/model-profiles.js. Provider egress is a property of the
-- profile, never of anything the model can choose (threat model §4.2).
CREATE TABLE IF NOT EXISTS model_profiles (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id            INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  slug              TEXT NOT NULL,     -- [a-z][a-z0-9-]*, unique per org
  name              TEXT NOT NULL,
  -- Adding a provider widens this CHECK: mirror it in init.js
  -- MODEL_PROFILES_NEW_DDL + applyModelProfilesProviderMigration (issue #133).
  provider          TEXT NOT NULL CHECK (provider IN ('anthropic', 'openai', 'openrouter', 'google', 'openai-compatible')),
  model_id          TEXT NOT NULL,
  base_url          TEXT,              -- openai-compatible only; validated (https, no creds/query)
  credential_secret TEXT,              -- org_secrets.name; NULL only for keyless local endpoints
  capabilities      TEXT NOT NULL DEFAULT '{}',  -- JSON: reasoning, input[], contextWindow, maxTokens, tools
  -- Budget weight relative to the deployment's model tiers (config
  -- AGENT_MODEL_WEIGHTS units: Haiku 1, Sonnet 3, Opus 5). Feeds the per-task
  -- budget and the org spend ledger (issue #110).
  cost_weight       REAL NOT NULL DEFAULT 5,
  -- Owner-facing note on the provider's data handling (logs/trains/retains).
  -- Surfaced, not enforced (threat model §4.3).
  data_policy       TEXT,
  enabled           INTEGER NOT NULL DEFAULT 1,
  created_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (org_id, slug)
);

-- Per-role ranked routing: for an agent, the profiles it may run on, each
-- with the highest task difficulty (0..1) it is trusted with. Dispatch picks
-- the cheapest profile whose difficulty covers the task's (agents/
-- model-routing.js). No rows for a role → the deployment default for that
-- role (the seeded agents.model on the operator's key).
CREATE TABLE IF NOT EXISTS agent_model_routes (
  org_id       INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  agent_slug   TEXT NOT NULL,
  profile_slug TEXT NOT NULL,   -- an org profile slug or a deployment profile slug
  difficulty   REAL NOT NULL CHECK (difficulty >= 0 AND difficulty <= 1),
  updated_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (org_id, agent_slug, profile_slug)
);

-- ============================================================
-- Kuhn feature guide (issue #170): docs/features/*.md indexed at startup
-- for the in-app help agent. Platform-scoped (no org_id) — the guide
-- describes Kuhn itself. guide_pages is one row per file (hash lets the
-- seeder skip unchanged pages); guide_sections is the heading-aware chunk
-- list with the page title/keywords denormalized so the FTS index can weight
-- them. Same external-content FTS5 + trigger pattern as org_document_chunks.
-- ============================================================
CREATE TABLE IF NOT EXISTS guide_pages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  file        TEXT NOT NULL UNIQUE,      -- e.g. editor.md
  title       TEXT NOT NULL,
  area        TEXT,
  keywords    TEXT,
  hash        TEXT NOT NULL,             -- sha256 of the source file
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS guide_sections (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  page_id       INTEGER NOT NULL REFERENCES guide_pages(id) ON DELETE CASCADE,
  seq           INTEGER NOT NULL,
  heading_path  TEXT,
  title         TEXT NOT NULL,           -- page title (denormalized for FTS)
  keywords      TEXT,                    -- page keywords (denormalized for FTS)
  text          TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_guide_sections_page ON guide_sections(page_id, seq);

CREATE VIRTUAL TABLE IF NOT EXISTS guide_fts USING fts5(
  text, heading_path, title, keywords,
  content='guide_sections',
  content_rowid='id',
  tokenize='porter unicode61'
);

CREATE TRIGGER IF NOT EXISTS guide_sections_ai AFTER INSERT ON guide_sections BEGIN
  INSERT INTO guide_fts(rowid, text, heading_path, title, keywords)
  VALUES (new.id, new.text, new.heading_path, new.title, new.keywords);
END;

CREATE TRIGGER IF NOT EXISTS guide_sections_ad AFTER DELETE ON guide_sections BEGIN
  INSERT INTO guide_fts(guide_fts, rowid, text, heading_path, title, keywords)
  VALUES ('delete', old.id, old.text, old.heading_path, old.title, old.keywords);
END;

-- ============================================================
-- Shared project memory (issue #150, docs/specs/150-project-memory.md).
-- The distilled, addressable layer every agent on a project reads and
-- writes directly, so coordination no longer routes through the PM's
-- context window. Rows are immutable: a keyed write inserts a new row and
-- retires the previous live row for that key (supersedes_id points back);
-- retiring is the only mutation. Bounded (2 KB bodies, a per-project cap
-- enforced in db/memory.js). FTS5 shadow over body/tags/key — the same
-- external-content + trigger pattern as guide_fts; retired rows are
-- filtered at query time.
-- ============================================================
CREATE TABLE IF NOT EXISTS project_memory (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('fact', 'decision', 'task_state', 'issue', 'note')),
  key           TEXT,                        -- optional stable slug; one LIVE row per (project, key)
  body          TEXT NOT NULL,               -- markdown, <= 2 KB
  tags          TEXT NOT NULL DEFAULT '[]',  -- JSON array of short strings
  source_agent  TEXT,                        -- agent slug; NULL for a human write (protected from agent overwrite)
  user_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,   -- attribution: the acting user
  job_id        INTEGER REFERENCES jobs(id) ON DELETE SET NULL,    -- provenance; root_job_id reachable through it
  auto          INTEGER NOT NULL DEFAULT 0,  -- 1 = written by the runtime (dispatch/run outcome, hand-off); retired first at the cap
  supersedes_id INTEGER REFERENCES project_memory(id) ON DELETE SET NULL,
  retired_at    TEXT,
  retired_by    TEXT,                        -- agent slug, 'user:<id>', 'supersede' or 'cap'
  retire_reason TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_project_memory_project ON project_memory(project_id, retired_at, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_project_memory_live_key
  ON project_memory(project_id, key) WHERE key IS NOT NULL AND retired_at IS NULL;

CREATE VIRTUAL TABLE IF NOT EXISTS project_memory_fts USING fts5(
  body, tags, key,
  content='project_memory',
  content_rowid='id',
  tokenize='porter unicode61'
);

CREATE TRIGGER IF NOT EXISTS project_memory_ai AFTER INSERT ON project_memory BEGIN
  INSERT INTO project_memory_fts(rowid, body, tags, key)
  VALUES (new.id, new.body, new.tags, new.key);
END;

CREATE TRIGGER IF NOT EXISTS project_memory_ad AFTER DELETE ON project_memory BEGIN
  INSERT INTO project_memory_fts(project_memory_fts, rowid, body, tags, key)
  VALUES ('delete', old.id, old.body, old.tags, old.key);
END;
