import 'dotenv/config';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Single data root: SQLite DB + uploaded project files both live under here,
// kept out of the source tree. Defaults to the repo-root ./data (gitignored).
// fileURLToPath (not .pathname) so this decodes correctly when the repo path
// itself contains URL-special characters — e.g. macOS iCloud Drive checkouts
// under "Mobile Documents" (a literal space) and "com~apple~CloudDocs" (~).
const dataDir = process.env.KUHN_DATA_DIR
  || fileURLToPath(new URL('../../data', import.meta.url));

function parseModelWeights(env) {
  const weights = { haiku: 1, sonnet: 3, opus: 5, default: 5 };
  for (const pair of (env ?? '').split(',')) {
    const [key, value] = pair.split(':').map((s) => s.trim());
    if (key && Number.isFinite(parseFloat(value))) weights[key.toLowerCase()] = parseFloat(value);
  }
  return weights;
}

export const config = {
  port: parseInt(process.env.PORT || '3002'),
  // Loopback by default: the tunnel/proxy on this host is the only way in.
  // Set KUHN_HOST=0.0.0.0 inside a container.
  host: process.env.KUHN_HOST || '127.0.0.1',
  // Structured logging (STH-51): leveled console output + append-only NDJSON
  // audit files, one per UTC day, under <dataDir>/logs. LOG_LEVEL:
  // debug|info|warn|error (default info). KUHN_LOG_DIR relocates the audit
  // files; set it to '' to disable the file sink (console only).
  log: {
    level: (process.env.LOG_LEVEL || 'info').toLowerCase(),
    dir: process.env.KUHN_LOG_DIR ?? join(dataDir, 'logs'),
    // Per-request access log (request-log.js). KUHN_LOG_REQUESTS:
    // all (default — every /api request) | errors (4xx/5xx + aborted only) | off.
    requests: (process.env.KUHN_LOG_REQUESTS || 'all').toLowerCase(),
  },
  // SQLite database file. In-process, no service to run; lives under the data dir.
  db: {
    path: process.env.KUHN_SQLITE_PATH || join(dataDir, 'db', 'kuhn.sqlite'),
  },
  // Agent runtime selector (STH-47 preview). 'claude' (default) keeps the
  // Claude Agent SDK path exactly as before; 'pi' routes every agent task
  // through the Pi AgentRuntime adapter with an explicit provider/model
  // configuration below. There is no silent fallback: a misconfigured 'pi'
  // selection fails the task with the Pi failure — it never quietly runs
  // Claude. Switching back is an explicit operator change of this variable.
  agentRuntime: {
    kind: (process.env.KUHN_AGENT_RUNTIME || 'claude').trim().toLowerCase(),
    // Explicit Pi preview configuration. Kuhn's per-agent Claude model ids
    // (agents.model) are deliberately NOT reinterpreted as Pi model ids;
    // this model is the one the Pi preview actually runs.
    pi: {
      // Provider path: 'openrouter' | 'openai' | 'google' | 'openai-compatible'.
      provider: (process.env.KUHN_PI_PROVIDER || 'openrouter').trim().toLowerCase(),
      // The Pi model id to run (e.g. 'openai/gpt-oss-20b' on OpenRouter).
      model: process.env.KUHN_PI_MODEL || '',
      // Required for the 'openai-compatible' path (vLLM/Ollama/LiteLLM/...).
      baseUrl: process.env.KUHN_PI_BASE_URL || '',
      // Explicitly named credential environment variable. Defaults per
      // provider when unset (OPENROUTER_API_KEY / OPENAI_API_KEY /
      // OPENAI_COMPATIBLE_API_KEY); credentials are never reinterpreted.
      apiKeyEnv: process.env.KUHN_PI_API_KEY_ENV || '',
    },
    // Org model profiles (issue #107/#111/#112): whether an org-owned
    // OpenAI-compatible profile may point at a loopback / private-network
    // host (a local vLLM/Ollama server). Off outside dev mode by default:
    // a private base URL from the admin UI is otherwise an SSRF vector
    // (threat model §4.2). Enable deliberately, with network policy that
    // matches.
    allowPrivateEndpoints: (process.env.KUHN_ALLOW_PRIVATE_MODEL_ENDPOINTS
      ?? ((process.env.KUHN_AUTH_MODE || 'dev') === 'dev' ? 'true' : 'false')) === 'true',
    // Upper bound on the synthetic connectivity test an owner runs from the
    // admin UI (POST .../model-profiles/:slug/test).
    testTimeoutMs: parseInt(process.env.KUHN_MODEL_TEST_TIMEOUT_MS || '30000'),
    // Platform-level pre-configured models (issue #138): inline JSON or the
    // path of a JSON file listing provider/model/endpoint entries every org
    // sees as read-only deployment profiles (and, with `routes`, as the
    // default route for the named agents). Parsed and validated at boot by
    // db/platform-models.js; a malformed list fails startup.
    platformModels: process.env.KUHN_PLATFORM_MODELS || '',
  },
  cors: {
    // Comma-separated allowlist; the webapp dev server is pinned to 5174
    origin: (process.env.CORS_ORIGIN || 'http://localhost:5173,http://localhost:5174')
      .split(',').map((s) => s.trim()),
  },
  webapp: {
    // Built webapp to serve at / alongside the API (single-port deployment).
    // Served only when the directory contains an index.html; set
    // KUHN_WEBAPP_DIST to another build, or to '' to disable serving.
    dist: process.env.KUHN_WEBAPP_DIST
      ?? fileURLToPath(new URL('../../webapp/dist', import.meta.url)),
  },
  auth: {
    // 'dev' (default): x-kuhn-user header / seeded dev user, no login needed —
    // local development and the token-free check scripts. Anything else
    // (canonically 'magic-link') requires a session cookie on every request
    // and a KUHN_SESSION_SECRET at startup (story 007-002).
    mode: process.env.KUHN_AUTH_MODE || 'dev',
    // HMAC key for session-cookie signatures. Required outside dev mode.
    sessionSecret: process.env.KUHN_SESSION_SECRET || '',
    // Magic-link token lifetime (single-use) and session lifetime.
    tokenTtlMs: parseInt(process.env.KUHN_AUTH_TOKEN_TTL_MS || String(15 * 60 * 1000)),
    sessionTtlMs: parseInt(process.env.KUHN_SESSION_TTL_MS || String(30 * 24 * 60 * 60 * 1000)),
    // Invitation-link lifetime (story 011-002).
    inviteTtlMs: parseInt(process.env.KUHN_INVITE_TTL_MS || String(7 * 24 * 60 * 60 * 1000)),
    // Platform super-admins (story 011-001): comma-separated emails synced to
    // users.is_superadmin at every boot (flips both ways). Dev mode defaults
    // to the dev user so the create-org flow keeps working locally; outside
    // dev there is no default — nobody is a super-admin unless listed.
    superadminEmails: (
      process.env.KUHN_SUPERADMIN_EMAILS
        ?? ((process.env.KUHN_AUTH_MODE || 'dev') === 'dev'
          ? (process.env.DEV_USER_EMAIL || 'dev@kuhn.local')
          : '')
    ).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
    // Where /api/auth/verify redirects after setting the cookie (the webapp).
    appUrl: process.env.KUHN_APP_URL || 'http://localhost:5174',
    // smtp[s]://user:pass@host:port — empty logs magic links to the server
    // console instead of sending mail (the dev transport).
    smtpUrl: process.env.KUHN_SMTP_URL || '',
    mailFrom: process.env.KUHN_MAIL_FROM || 'Kuhn <login@kuhn.local>',
    // Rate limits on POST /api/auth/request-link — the one unauthenticated
    // endpoint that sends mail and writes rows (STH-35). Two keys, because
    // they stop different things:
    //   perEmail — how often ONE address can be mailed. This is the limit
    //     that matters: it is keyed on the victim, so it cannot be sidestepped
    //     and it is what stops the endpoint being used to flood someone's
    //     inbox. Three in a token lifetime is already generous.
    //   perIp — how many attempts one client may make, whatever addresses it
    //     names. Best-effort only (see docs/deployment.md): req.ip comes from
    //     X-Forwarded-For under `trust proxy`, so a determined attacker can
    //     rotate it. Set generously — a whole institution can share one NAT
    //     address — and treat it as a guard against noise, not adversaries.
    requestLink: {
      perEmailMax: parseInt(process.env.KUHN_LOGIN_MAX_PER_EMAIL || '3'),
      perEmailWindowMs: parseInt(process.env.KUHN_LOGIN_EMAIL_WINDOW_MS || String(15 * 60 * 1000)),
      perIpMax: parseInt(process.env.KUHN_LOGIN_MAX_PER_IP || '20'),
      perIpWindowMs: parseInt(process.env.KUHN_LOGIN_IP_WINDOW_MS || String(60 * 60 * 1000)),
    },
  },
  agent: {
    // Root directory under which per-project workspaces live; agent file
    // access is confined to <projectsRoot>/<projectId> (or projects.root_path)
    projectsRoot: process.env.PROJECTS_ROOT || join(dataDir, 'files'),
    // Per-task token budget (input + output across all turns, shared by the
    // whole dispatch tree). Denominated in root-agent-tier tokens: sub-agent
    // usage is weighted by relative model cost (story 020) — see modelWeights.
    // 2.5M default so a full seeding tree plus follow-on work comfortably fits.
    tokenBudget: parseInt(process.env.AGENT_TOKEN_BUDGET || '2500000'),
    // Grace margin applied to the hard cut-off: an in-flight task may run up to
    // budgetGrace× the budget before it is interrupted, so the user can finish
    // the current piece of work instead of being cut off abruptly at the limit.
    budgetGrace: parseFloat(process.env.AGENT_TOKEN_BUDGET_GRACE || '1.1'),
    // Approximate model price ratios for budget weighting, matched by
    // substring of the model id. Override with AGENT_MODEL_WEIGHTS, e.g.
    // "haiku:1,sonnet:3,opus:5,default:5". Rough is fine (story 020).
    modelWeights: parseModelWeights(process.env.AGENT_MODEL_WEIGHTS),
    // Max nested dispatch depth (writer -> research is depth 1)
    maxDispatchDepth: parseInt(process.env.AGENT_MAX_DISPATCH_DEPTH || '2'),
    // Approximate model context-window size (tokens), reported with each
    // turn's context state so the UI meter has a denominator (STH-52).
    contextWindow: parseInt(process.env.AGENT_CONTEXT_WINDOW || '200000'),
    // How long ask_user waits for a reply before proceeding. Default null =
    // wait indefinitely (if the PI steps away, the question just waits). Set
    // AGENT_QUESTION_TIMEOUT_MS to a number to re-enable an auto-default.
    questionTimeoutMs: process.env.AGENT_QUESTION_TIMEOUT_MS
      ? parseInt(process.env.AGENT_QUESTION_TIMEOUT_MS)
      : null,
    // Wall-clock bound for a whole run (the top-level job and everything it
    // dispatches; issue #118 stage 1, threat T-29). Past it the run is
    // cancelled with a hand-off note so the user can continue. 2 h default.
    runMaxMs: parseInt(process.env.AGENT_RUN_MAX_MS || String(2 * 60 * 60 * 1000)),
    // Concurrent-run ceilings (issue #113 item 5, threat T-21): how many
    // top-level runs — chat turns, compose calls, seeding stages, resumes —
    // one user, and one organization, may have open at once. A run past the
    // cap is refused before a job exists, with a message that says so. 0
    // disables a cap. Sub-agents are part of their root run and never count.
    maxConcurrentRunsPerUser: parseInt(process.env.AGENT_MAX_CONCURRENT_RUNS_PER_USER || '4'),
    maxConcurrentRunsPerOrg: parseInt(process.env.AGENT_MAX_CONCURRENT_RUNS_PER_ORG || '16'),
    // Global fallback model, used only when an agent's model is NULL. Per-agent
    // models (agents.model, story 021) win and are set in db/seed.sql.
    model: process.env.AGENT_MODEL || undefined,
    // Transient model-provider error handling (story 029). A 529 Overloaded /
    // 429 / 5xx from the API is upstream and stateless, so the runtime retries
    // the SDK query (resuming the session) with exponential backoff + jitter
    // before surfacing a terminal error. The underlying SDK retries shallowly
    // (~2); this is the outer net for a sustained capacity event.
    retry: {
      maxAttempts: parseInt(process.env.AGENT_RETRY_MAX_ATTEMPTS || '5'),
      baseDelayMs: parseInt(process.env.AGENT_RETRY_BASE_MS || '1500'),
      maxDelayMs: parseInt(process.env.AGENT_RETRY_MAX_MS || '30000'),
    },
    // Fresh-session fallback (issue #109): when the provider no longer holds
    // a session a follow-up asks to resume, the runtime starts a fresh one
    // carrying Kuhn's own transcript of the dead session as a hand-off. The
    // caps bound that hand-off: it is by definition the tail of a run that
    // was large enough to exhaust its budget.
    sessionHandoff: {
      maxMessages: parseInt(process.env.AGENT_SESSION_HANDOFF_MAX_MESSAGES || '400'),
      maxChars: parseInt(process.env.AGENT_SESSION_HANDOFF_MAX_CHARS || '60000'),
      maxCharsPerMessage: parseInt(process.env.AGENT_SESSION_HANDOFF_MAX_CHARS_PER_MESSAGE || '2000'),
    },
  },
  storage: {
    // Per-file size cap for reads, writes, and uploads
    maxFileBytes: parseInt(process.env.STORAGE_MAX_FILE_BYTES || String(20 * 1024 * 1024)),
    // Root for org-scoped content (story 006-001): the org knowledge library
    // lives at <orgsRoot>/<orgId>/library, behind the same containment
    // enforcement as project workspaces.
    orgsRoot: process.env.ORGS_ROOT || join(dataDir, 'orgs'),
  },
  interchange: {
    // Interchange bundle import (issue #153, docs/specs/interchange-bundle.md):
    // cap on the UNCOMPRESSED size of one bundle, its entry count, and the
    // per-doc opaque `meta` blob. Per-file size uses storage.maxFileBytes.
    maxBundleBytes: parseInt(process.env.KUHN_IMPORT_MAX_BYTES || String(200 * 1024 * 1024)),
    maxEntries: parseInt(process.env.KUHN_IMPORT_MAX_ENTRIES || '500'),
    maxMetaBytes: 64 * 1024,
  },
  secrets: {
    // Encryption key for org secrets at rest (org_secrets): 32 bytes hex.
    // Unset → derived from the session secret (dev fallback: fixed dev key
    // with a startup warning). See db/org-secrets.js and threat model TB-7.
    key: process.env.KUHN_SECRETS_KEY || '',
  },
  history: {
    // Story 008-002: per-project git version history. Disabled only for
    // environments without a git binary (KUHN_HISTORY_ENABLED=false).
    enabled: (process.env.KUHN_HISTORY_ENABLED ?? 'true') !== 'false',
    // Trailing-throttle window for coalescing autosave/agent-burst commits:
    // the first change in a window schedules a commit, later changes ride
    // along — at most one autosave commit per window, bounded latency.
    autoCommitMs: parseInt(process.env.KUHN_HISTORY_AUTOCOMMIT_MS || '120000'),
  },
  projectEvents: {
    // Cap on concurrent SSE subscribers per project (story 005-001) — a
    // runaway-tab backstop, not a scaling knob.
    maxSubscribers: parseInt(process.env.PROJECT_EVENTS_MAX_SUBSCRIBERS || '20'),
  },
  knowledge: {
    // Kuhn-curated knowledge catalog (issue #65): guidance-docs/catalog.json
    // plus the package content it points at, shipped in the repo tree and
    // read-only at runtime. Deploys must ship guidance-docs/ alongside the
    // backend (or point this elsewhere).
    catalogRoot: process.env.KUHN_GUIDANCE_DOCS
      || fileURLToPath(new URL('../../guidance-docs', import.meta.url)),
  },
  scripts: {
    // Kuhn-curated shared-script catalog (issue #68): shared-scripts/
    // catalog.json plus the script files it points at, shipped in the repo
    // tree and read-only at runtime — same deployment contract as the
    // knowledge catalog above.
    catalogRoot: process.env.KUHN_SHARED_SCRIPTS
      || fileURLToPath(new URL('../../shared-scripts', import.meta.url)),
    // Scripts are code text: small, diffable, stored in the DB.
    maxScriptBytes: parseInt(process.env.SCRIPTS_MAX_BYTES || String(256 * 1024)),
  },
  slideThemes: {
    // STH-58: Kuhn-curated Marp theme catalog — slide-themes/catalog.json plus
    // the CSS files it points at, shipped in the repo tree and read-only at
    // runtime; same deployment contract as the script catalog above.
    catalogRoot: process.env.KUHN_SLIDE_THEMES
      || fileURLToPath(new URL('../../slide-themes', import.meta.url)),
    // Theme CSS is text: small, diffable, stored in the DB for org uploads.
    maxThemeBytes: parseInt(process.env.SLIDE_THEME_MAX_BYTES || String(256 * 1024)),
  },
  typstTemplates: {
    // Typst page-layout templates — typst-templates/catalog.json plus the
    // .typ files it points at; same deployment contract as the slide themes.
    catalogRoot: process.env.KUHN_TYPST_TEMPLATES
      || fileURLToPath(new URL('../../typst-templates', import.meta.url)),
    maxTemplateBytes: parseInt(process.env.TYPST_TEMPLATE_MAX_BYTES || String(256 * 1024)),
    // Word reference documents (docx export) are zips with styles + maybe a logo.
    maxDocxBytes: parseInt(process.env.TYPST_TEMPLATE_DOCX_MAX_BYTES || String(4 * 1024 * 1024)),
  },
  guide: {
    // Kuhn feature guide (issue #170): docs/features/*.md, indexed at startup
    // for the in-app help agent. Shipped in the repo tree, read-only at
    // runtime — same deployment contract as the catalogs above.
    root: process.env.KUHN_FEATURE_GUIDE
      || fileURLToPath(new URL('../../docs/features', import.meta.url)),
  },
  docTypes: {
    // Issue #106: the document-type catalog — doc-types/catalog.json (slug,
    // title, wizard hints, agent guidance per type); same deployment contract
    // as the slide themes. Org rows live in the DB (org_doc_types).
    catalogRoot: process.env.KUHN_DOC_TYPES
      || fileURLToPath(new URL('../../doc-types', import.meta.url)),
    // Per-type guidance is prompt text: a few hundred words, capped well
    // below anything that would crowd out the agent's own prompt.
    maxGuidanceBytes: parseInt(process.env.DOC_TYPE_GUIDANCE_MAX_BYTES || String(16 * 1024)),
  },
  dataSources: {
    // The curated data-source registry — data-sources/catalog.json, tagged
    // by document type and rendered into lookup agents' system prompts.
    catalogRoot: process.env.KUHN_DATA_SOURCES
      || fileURLToPath(new URL('../../data-sources', import.meta.url)),
    maxPromptSources: parseInt(process.env.DATA_SOURCES_PROMPT_MAX || '30'),
  },
  ingest: {
    // Org-library ingestion bounds (story 006-002). Chunk sizes are in
    // characters (~4 chars/token: target ≈800 tokens, hard cap ≈1100).
    maxPdfPages: parseInt(process.env.INGEST_MAX_PDF_PAGES || '200'),
    minTextChars: parseInt(process.env.INGEST_MIN_TEXT_CHARS || '20'),
    chunkTargetChars: parseInt(process.env.INGEST_CHUNK_TARGET_CHARS || '3200'),
    chunkMaxChars: parseInt(process.env.INGEST_CHUNK_MAX_CHARS || '4400'),
  },
  handoff: {
    // STH-55: "start fresh" hand-off capture — one small Messages API call
    // that scans the tail of the recorded conversation for open action items.
    model: process.env.HANDOFF_MODEL || 'claude-opus-5',
    maxMessages: parseInt(process.env.HANDOFF_MAX_MESSAGES || '12'),
    maxCharsPerMessage: parseInt(process.env.HANDOFF_MAX_CHARS_PER_MESSAGE || '4000'),
    // Issue #110: the budget-pause note is written while the user waits for
    // the pause card; a capture slower than this is dropped (no note).
    timeoutMs: parseInt(process.env.HANDOFF_TIMEOUT_MS || '45000'),
  },
  fileActivity: {
    // Per-project cap on retained file_events rows (story 005-002); oldest
    // pruned on insert. Badges only need the recent tail.
    maxEventsPerProject: parseInt(process.env.FILE_ACTIVITY_MAX_EVENTS || '1000'),
  },
  sandbox: {
    // Container images for document-derived code execution (Typst/Pandoc now,
    // analyst Python later). All sandbox runs: no network, project mounted
    // read-only, CPU/memory/time limits.
    // Typst is a Kuhn-BUILT image (docker/typst: the official image plus the
    // metric-compatible fonts grant/journal templates name — Liberation for
    // Arial/Times, Carlito for Calibri, URW for Helvetica/Palatino):
    // docker build -t kuhn/typst:latest docker/typst. The stock
    // ghcr.io/typst/typst image also works, but templates then fall back to
    // Libertinus and page counts drift from what Word/NIH would show.
    typstImage: process.env.SANDBOX_TYPST_IMAGE || 'kuhn/typst:latest',
    pandocImage: process.env.SANDBOX_PANDOC_IMAGE || 'pandoc/core:latest',
    // PDF text extraction for org-library ingestion (story 006-002)
    popplerImage: process.env.SANDBOX_POPPLER_IMAGE || 'minidocks/poppler:latest',
    // Slide-deck rendering (STH-57): marp-cli + Chromium. Default is the
    // Kuhn-BUILT image (docker/marp — the official image plus LibreOffice,
    // which editable pptx export needs, STH-61): docker build -t
    // kuhn/marp:latest docker/marp. The stock marpteam/marp-cli image also
    // works — editable pptx then falls back to slides-as-images.
    marpImage: process.env.SANDBOX_MARP_IMAGE || 'kuhn/marp:latest',
    timeoutMs: parseInt(process.env.SANDBOX_TIMEOUT_MS || '60000'),
    cpus: process.env.SANDBOX_CPUS || '1',
    memory: process.env.SANDBOX_MEMORY || '512m',
    // Cap on captured stdout/stderr and on produced output files
    maxOutputBytes: parseInt(process.env.SANDBOX_MAX_OUTPUT_BYTES || String(32 * 1024 * 1024)),
    // Marp runs Chromium — more headroom than the typst/pandoc defaults above.
    marp: {
      timeoutMs: parseInt(process.env.MARP_TIMEOUT_MS || '120000'),
      memory: process.env.MARP_MEMORY || '1g',
    },
    // Issue #68b: the analyst run_script runtime. A Kuhn-BUILT image
    // (docker/r-analysis/Dockerfile — rocker/r-ver + a curated package set),
    // not pulled from a registry: with --network none there are no runtime
    // package installs, so "install a package" means extending that
    // Dockerfile and rebuilding.
    rscriptImage: process.env.SANDBOX_R_IMAGE || 'kuhn/r-analysis:latest',
    // Secrets-enabled script runs (org-secrets feature): when a run_script
    // call requests secrets, the container joins this docker network instead
    // of --network none, so scripts can reach org data services (e.g. a
    // Postgres container) by name. Create it INTERNAL — no route to the
    // outside — to preserve the no-internet invariant:
    //   docker network create --internal kuhn-data
    secretsNetwork: process.env.SANDBOX_SECRETS_NETWORK || 'kuhn-data',
    // Script runs get their own limits — a GAMM fit outgrows the render
    // defaults above (60 s / 512 MB). All env-overridable.
    script: {
      timeoutMs: parseInt(process.env.SCRIPT_TIMEOUT_MS || '300000'),
      cpus: process.env.SCRIPT_CPUS || '2',
      memory: process.env.SCRIPT_MEMORY || '2g',
      maxOutputBytes: parseInt(process.env.SCRIPT_MAX_OUTPUT_BYTES || String(64 * 1024 * 1024)),
      // Concurrency cap on sandbox fan-out (threat model T-22): script runs
      // queue behind this in-process semaphore.
      maxConcurrent: parseInt(process.env.SCRIPT_MAX_CONCURRENT || '2'),
      maxOutputFiles: parseInt(process.env.SCRIPT_MAX_OUTPUT_FILES || '50'),
    },
  },
};
