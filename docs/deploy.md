<p align="right">English | <a href="zh-CN/deploy.md">简体中文</a> | <a href="zh-TW/deploy.md">繁體中文</a></p>

# Deployment & Operations

The Kioku server image bundles and serves the Web Console directly. Paired with PostgreSQL equipped with `pgvector` and Chinese full-text segmentation (`zhparser`), a full deployment runs in just two containers. See the [Configuration Reference](#configuration-reference) at the end for all environment variables.

## Startup

### Using Published Images

No repository clone is needed—place `compose.yaml` and `.env` in a dedicated directory:

```bash
mkdir kioku && cd kioku
curl -fsSLO https://raw.githubusercontent.com/lonelyman0108/kioku/main/compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/lonelyman0108/kioku/main/.env.example
# Generate passwords and the master key following the comments in .env
docker compose up -d
```

Images are published to GHCR (`ghcr.io/lonelyman0108/kioku`, `ghcr.io/lonelyman0108/kioku-postgres`) and mirrored under the same names on Docker Hub (`lonelyman0108/kioku`, `lonelyman0108/kioku-postgres`). If GHCR pulls are slow, remove the two `ghcr.io/` prefixes in `compose.yaml`. Both images share the tag controlled by `KIOKU_TAG` in `.env`:

| Tag | Meaning |
|---|---|
| `latest` | Highest stable release (default) |
| `X.Y.Z` | Pinned immutable release; recommended for production upgrades |
| `X.Y` | Latest stable patch within the `X.Y` minor series |
| `edge` | Latest CI-passing commit on `main`; stability not guaranteed |
| `sha-<short-sha>` | Immutable commit build from `main`; use for rolling back `edge` deployments |

`latest` always tracks the highest stable release: maintenance patches for an older minor series (e.g., `0.1.5` released after `0.2.0`) only update `0.1`. Pre-releases (such as `0.1.0-rc.1`) publish only their exact tag and never advance `latest`. Both images support `linux/amd64` and `linux/arm64`.

### Building from Source

When modifying code or building images locally, use `docker-compose.build.yml` from the repository root:

```bash
git clone https://github.com/lonelyman0108/kioku && cd kioku
cp .env.example .env      # Generate passwords and master key per comments
docker compose -f docker-compose.build.yml up -d --build
```

Both compose files share the same project name (`kioku`) and volume names (`pgdata`, `kioku-data`), so switching between prebuilt and source-built images preserves existing data. The commands below assume `compose.yaml`; for source builds, add `-f docker-compose.build.yml` after `docker compose` and replace `pull` with `build`.

### Access & Initial Setup

Before starting, confirm `KIOKU_COOKIE_SECURE` in `.env`: keep `true` when serving over HTTPS; set `false` only when accessing the console over plain `http://` on a LAN, otherwise browsers reject the login cookie and redirect back to the login page (`http://localhost` is exempt because browsers treat it as a secure context).

Open `http://<host>:18920` (for example, `http://127.0.0.1:18920`) to reach the initial setup flow. Enter the setup code printed in the server logs (`docker compose logs kioku`, or configure a fixed `KIOKU_SETUP_CODE` in `.env`), confirm the database, and create the sole administrator account. Once signed in, Kioku opens the optional **Model Setup** step (`/onboarding`) to configure an OpenAI-compatible chat model and a 1024-dim embedding model (sharing one endpoint or using a separate embedding endpoint), or you can click **Configure later** to skip and configure models under **Settings › Models** at any time. Afterward, issue access keys under **Settings › Clients & Keys**, or run `npx @kioku-memory/cli` to authorize via the browser:

- MCP: `http://<host>:18920/v1/mcp` (Streamable HTTP, `Authorization: Bearer <access-key>`)
- Lifecycle hook: `POST /v1/lifecycle/event`; full HTTP contract at `/v1/openapi.json`

## Database Initialization & Connection Pooling

Kioku accepts database configuration in two ways:

- **Preconfigured (`DATABASE_URL`)**: Set the `DATABASE_URL` environment variable (default in both compose files, where the `db` container creates the application role, database, and extensions on first boot). When the database passes startup checks and has no accounts yet, `/setup` skips Step 1 and opens directly on Step 2 (create administrator account), displaying the source and a collapsible masked connection summary above the form.
- **Configured via the Setup Page**: Without `DATABASE_URL`, the server still starts and serves only setup endpoints (all other endpoints return `503`). Step 1 prompts for host, port, database name, username, password, and SSL mode (`disable`, `require`, `verify-full`), with an optional local-only connection URL parser to populate the fields. Run **Check**, then **Save & Connect**: Kioku connects, runs migrations, and starts background queues immediately without requiring a restart. The connection is written to `<KIOKU_DATA_DIR>/kioku.json` (mode `600`) and can no longer be edited in the UI; to change it later, edit `kioku.json` or set `DATABASE_URL` and restart (`DATABASE_URL` takes precedence over `kioku.json`).

**What the database check validates:**

- Connection URL syntax and connectivity (errors expose only a safe failure category—unreachable, auth failed, timeout, missing database, etc.—never connection strings or raw driver details).
- Single-owner self-hosted Kioku does not use Row-Level Security (RLS), so both standard application roles and superusers are accepted, provided the role has `CREATE` privilege on the target database/schemas (including `public` on PostgreSQL 15+).
- Both `vector` (`pgvector`) and `zhparser` extensions must be installed in the target database.
- Databases containing legacy pre-baseline schemas (`pre_baseline`, prior to `0000_baseline`) are rejected; wipe or create an empty database instead.
- A database that has already run baseline migrations but has no account appears as an empty Kioku database and initializes normally; an existing Kioku database with accounts connects directly to sign-in; unrelated tables produce a warning notice.

**Provisioning with a superuser:** If you only have superuser credentials on an existing PostgreSQL server, choose the superuser provisioning option in setup and specify the target application role and database names. Kioku creates a `NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE` application role with a random password, creates the database, installs `vector` and `zhparser`, and saves only the application role's connection. Superuser credentials are never stored or logged. If your PostgreSQL server lacks these extensions, use the `kioku-postgres` image (`docker/postgres`) or install `pgvector` and `zhparser` on the host.

**PgBouncer & SSL compatibility:** `postgres.js` connection options deliberately omit extra startup parameters so Kioku works cleanly behind connection poolers such as PgBouncer (read-only probes apply `set local statement_timeout` inside a transaction rather than as a session startup parameter). For `pg-boss` background queues, `sslmode=require` is translated to `{ rejectUnauthorized: false }` so `node-postgres` matches standard `libpq` / `postgres.js` semantics instead of treating `require` as `verify-full`.

**Persistent data directory (`KIOKU_DATA_DIR`):** Defaults to `/data` inside the container (`kioku-data` volume in compose). When configuring the database through the setup page, mount this directory persistently; otherwise recreating the container loses `kioku.json` and returns to setup.

**Startup retry vs. read-only diagnostic mode:** If a configured database (`DATABASE_URL` or `kioku.json`) encounters transient startup failures (unreachable, timeout, authentication failure, missing database), Kioku stays alive (`state = 'unavailable'`) and retries with exponential backoff (starting at 5 seconds, capped at 60 seconds), promoting automatically to full service once connected. While retrying, `/v1/health` returns `503` and the console displays the Database Unavailable page with the failure category, troubleshooting hint, and masked target summary (never opening setup or generating a setup code). Non-transient startup blockers—malformed `DATABASE_URL`, missing extensions, insufficient write privileges, legacy pre-baseline schema, unknown newer migrations, or master key mismatch—place the server in read-only diagnostic mode (`state = 'failed'`, `/v1/health` returns `503`, API endpoints stay paused, setup stays locked) and render the structured check breakdown in the console instead of crash-looping. For database-side fixes (such as installing extensions or granting ownership), clicking **Check again** (`POST /v1/setup/database/retry`) promotes the server immediately without restarting. Static configuration errors (corrupted `kioku.json`, invalid `KIOKU_SETUP_CODE` or `KIOKU_MASTER_KEY` format) still fail fast on startup.

**Setup code & scripted setup:** A setup code is generated only when setup is pending (no database configured or no administrator account yet). Randomly generated codes carry 130 bits of entropy, rotate on every restart, and are invalidated immediately after account creation. Invalid attempts are rate-limited per client (up to 5 attempts per 15 minutes; IPv6 clients are grouped by `/64`) with no global instance cap. For automated deployments, set `KIOKU_SETUP_CODE` to a fixed string of 16–128 characters after stripping whitespace and hyphens (for example, `openssl rand -hex 16`).

For scripted initialization, configure `DATABASE_URL` and `KIOKU_SETUP_CODE`, start the service, and post directly to `/v1/setup` (putting the setup code in the JSON body, never the URL; HTTP `201` indicates completion without requiring model settings; `locale` is optional and accepts `en`, `zh-CN`, or `zh-TW`; browser authorization `/authorize` and `/settings/*` remain reachable even while post-setup model onboarding is pending):

```bash
curl -fsS -X POST http://127.0.0.1:18920/v1/setup \
  -H 'content-type: application/json' \
  -d "{\"setupCode\":\"$KIOKU_SETUP_CODE\",\"username\":\"admin\",\"displayName\":\"Admin\",\"password\":\"<at least 10 chars>\",\"locale\":\"en\"}"
```

## HTTPS & Reverse Proxy

When exposing Kioku outside localhost (for example at `https://kioku.example.com`), place an HTTPS reverse proxy in front:

- Keep `KIOKU_COOKIE_SECURE=true`.
- Set `KIOKU_TRUSTED_PROXIES` to the exact number of trusted proxy hops in front of Kioku (e.g., `1` for a single reverse proxy; Kioku reads client IPs from the right side of `X-Forwarded-For`) so login rate-limiting tracks real client addresses.
- Set `KIOKU_BIND=127.0.0.1` in `.env` so the container port is reachable only by the local proxy and external callers cannot bypass the proxy to spoof `X-Forwarded-For`.
- Configure HSTS on the reverse proxy if desired; Kioku does not emit HSTS headers itself.

## Language & Internationalization

Kioku supports three locales across the Web Console, HTTP/MCP/Presence endpoints, background organization prompts, `kioku-ctl`, and the CLI/plugins: `en` (English), `zh-CN` (Simplified Chinese), and `zh-TW` (Traditional Chinese).

- **Instance default language:** Persisted in the database (`settings` key `locale`), editable in **Settings › Account & Sessions** or set during `POST /v1/setup`. When no value is stored in the database yet, the server falls back to `KIOKU_LOCALE` (or `KIOKU_LANG`). This default governs background jobs (session summary extraction, scheduled/on-demand organization) and requests without an `Accept-Language` header.
- **Per-request override:** HTTP, MCP, and lifecycle requests honor the standard `Accept-Language` header automatically (sent by both the Web Console and `kioku` CLI/plugins).

## Model Configuration

Models are optional—Kioku runs its core memory and managed credential workflows with zero models configured, and you can enable or change providers anytime on `/onboarding` or under **Settings › Models** (which shows a single-step quick setup form when no providers exist yet), **Routing**, **Schedules**, and **Usage & Logs**. See the [Optional Models](../README.md#optional-models) capability matrix for per-feature availability across configurations:

| Profile | External Model Dependency | Behavior When Added Later | Typical Use Case |
|---|---|---|---|
| No Models | None (fully offline) | Enable anytime without data loss | Minimal setup, MCP-driven memory & credentials |
| Embedding Only | 1024-dim embedding endpoint | Automatically backfills existing memories | Low-cost semantic & cross-lingual recall |
| Chat Only | OpenAI-compatible chat endpoint | Auto-enables 24h Standard sweep on first enable (unless edited); prior turns are not backfilled | Automatic summaries & organization without vector infra |
| Embedding + Chat | 1 embedding + 1 chat (`fast` inherits) | Auto-indexes & turns on 24h Standard sweep (unless edited); prior turns are not backfilled | Full automated memory maintenance loop |

- **Embedding model:** Fixed at 1024 dimensions; the connectivity test verifies both endpoint reachability and vector dimension. Enabling, changing, or disabling the embedding model clears vectors from any previous model and runs background backfill automatically for existing memories (manual backfill is also available).
- **Chat & organization models:** Supports dedicated `fast` (session summary extraction and lightweight tasks, inheriting `organize` by default) and `organize` (background/on-demand sweeps: `standard`, `tidy`, `cross_memory`) bindings, with per-binding `reasoningEffort` (`default` omits the parameter). Scheduled organization intervals range from 1 to 720 hours (defaults: Standard 24h, Tidy 72h, Cross-Memory 168h; enabling a chat model for the first time automatically turns on Standard every 24h unless schedules were configured manually). For model tier recommendations and multi-trial `reasoningEffort` benchmarks, see [Model Selection & Reasoning Effort Guide](model-selection.md).
- Saving encrypted provider API keys requires `KIOKU_MASTER_KEY` (stored encrypted in `settings`); unauthenticated local OpenAI-compatible endpoints can still be configured without a master key.

## Operations Self-Check

Run `kioku-ctl status` inside the server container for a read-only check of database connectivity, role, `vector` and `zhparser` extensions, pending migrations, and whether `KIOKU_MASTER_KEY` can decrypt all sealed records (pass `--json` for structured output, or `--lang <en|zh-CN|zh-TW>` to override the CLI output language; passwords and secrets are never printed):

```bash
docker compose exec kioku kioku-ctl status
# Optional: JSON output or explicit language override
docker compose exec kioku kioku-ctl status --lang en --json
```

## Export, Backup & Cleanup

- **Backup & Migration (Web Console):** Under **Settings › Backup & Migration**, export all active memories to JSON or Markdown. JSON exports can optionally include managed credentials encrypted with a user-supplied passphrase (AES-256-GCM). Two-step preview-and-apply import supports both Kioku backups and external Lore exports (file upload or URL) without overwriting existing records; for the full Lore cutover walkthrough, see [Migrating from Lore](migrate-from-lore.md).
- **Full Database Backup & Restore:** Use native PostgreSQL `pg_dump` / `pg_restore` to snapshot the entire instance, and store `KIOKU_MASTER_KEY` separately from database dumps (losing the master key permanently prevents decrypting managed credentials and saved model API keys):

```bash
mkdir -p ~/kioku-backup
docker compose exec db pg_dump -U postgres -Fc kioku > ~/kioku-backup/kioku-$(date +%F-%H%M%S).dump
```

- **Automatic Cleanup:** An hourly background job purges expired login sessions, expired browser authorization grants, turn buffers idle for over 24 hours, trashed memories older than 30 days (along with their associated or orphaned pending suggestions), expired session summaries older than 30 days (along with their associated pending suggestions and signal vectors), resolved organization suggestions older than 30 days, stale `tidy_checked_versions` / `dream_failed_cooldown` settings keys, expired model call logs / daily usage aggregates per retention settings, and security audit logs older than 90 days.

## Upgrades & Rollbacks

### Upgrading

Take a full database backup before upgrading, then switch image tags. Forward migrations run automatically on startup. Migrations are forward-only: an older server image enters read-only diagnostic mode (`state = 'failed'`, `/v1/health` returns `503`) against a database containing unknown newer migrations. In addition, the flat V2 baseline (`0000_baseline`) is incompatible with legacy pre-baseline schemas and requires initializing against an empty database.

If you track mutable tags like `latest`, record the current version from `http://<host>:18920/v1/health` first. When tracking `edge`, record the running image commit:

```bash
docker inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$(docker compose images -q kioku)"
```

Then pull and restart:

```bash
docker compose pull
docker compose up -d
```

For source builds, pull the latest commits and run `docker compose -f docker-compose.build.yml up -d --build`.

### Rolling Back

Stop Kioku, rename the migrated database aside, create a fresh empty database owned by `kioku`, restore the pre-upgrade dump, set `KIOKU_TAG` in `.env` back to the prior version (or `sha-<7-char>` for `edge`), and start Kioku. Do **not** run `pg_restore --clean` into an already-upgraded database (newly added tables and functions remain behind and can break future migrations):

```bash
docker compose stop kioku
docker compose exec db psql -U postgres -c 'ALTER DATABASE kioku RENAME TO kioku_upgraded'
docker compose exec db createdb -U postgres -O kioku kioku
docker compose exec -T db pg_restore -U postgres --exit-on-error -d kioku < ~/kioku-backup/<pre-upgrade-snapshot>.dump
docker compose up -d
```

Once the previous version is verified healthy, drop the preserved database (`docker compose exec db dropdb -U postgres kioku_upgraded`).

## Structured Logs & Security Audit

Kioku separates high-frequency operational logs from persistent security audit records:

- **Structured JSON `stdout` logs (`KIOKU_LOG_LEVEL`)**: Emits NDJSON records (`kind: "access" | "audit" | "job" | "app"`) to container stdout (`docker compose logs kioku`). At the default `info` level, routine health checks, static assets, inbox polling, and pending device polls are omitted (`debug` includes them), while `4xx`/`5xx`, slow requests (`>= 1s`), and MCP HTTP-200 tool errors are promoted to `warn`/`error`. High-frequency read endpoints (`boot`, `recall`, `lifecycle`, MCP reads) and unauthenticated `401`/`429` responses stay on stdout only and are never written to PostgreSQL.
- **Persistent security audit (`audit_logs`, 90-day retention)**: Low-frequency high-risk actions—credential resolve/reveal/CRUD, sign-in/session revoke/password change, access key lifecycle, browser device approve/claim, export/import, permanent memory deletion, and model catalog changes—are persisted to PostgreSQL and pruned automatically after 90 days. View system-level events (excluding credentials) under **Settings › Security & Change Log**, and credential events under **Credentials › Access log** (including deleted credentials) or inside each credential's **Access log** drawer.
- **Backup scope**: Console JSON/Markdown exports intentionally exclude `audit_logs` and credential `lastUsedAt` metadata; use `pg_dump` for full database archives.

## Master Key Rotation

Because single-owner instances have a small ciphertext footprint, master key rotation runs **synchronously on startup** before serving traffic (covering all managed `credentials` and encrypted model API keys in `settings`):

1. Move the current key to `KIOKU_MASTER_KEY_PREVIOUS` in `.env`, generate a new key (`openssl rand -base64 32`), and set `KIOKU_MASTER_KEY`.
2. Restart the service (`docker compose up -d`). Before accepting traffic, Kioku re-wraps every data key sealed under the previous master key with the new master key and logs the rotation summary.
3. Confirm startup succeeded and `kioku-ctl status` reports healthy, then remove `KIOKU_MASTER_KEY_PREVIOUS` from `.env`, restart once more, and store the new master key securely offline.

Removing `KIOKU_MASTER_KEY_PREVIOUS` before re-wrapping completes places the server in read-only diagnostic mode (`state = 'failed'`, `/v1/health` returns `503`) and instructs keeping `KIOKU_MASTER_KEY_PREVIOUS`.

## Configuration Reference

### Server Runtime Variables

| Variable | Default | Description |
|---|---|---|
| `DATABASE_URL` | Optional | PostgreSQL connection string; takes precedence over `<KIOKU_DATA_DIR>/kioku.json`. When both are unset, Kioku serves only the setup page |
| `KIOKU_DATA_DIR` | `apps/server/.data` (`/data` in image) | Data directory storing `kioku.json` when configured via setup; also read by `kioku-ctl status` when `DATABASE_URL` is unset |
| `KIOKU_LOCALE` / `KIOKU_LANG` | `en` | Optional instance default locale (`en`, `zh-CN`, or `zh-TW`; `KIOKU_LOCALE` takes precedence over `KIOKU_LANG`) used before a locale is saved in the database (`settings` key `locale`) |
| `KIOKU_LOG_LEVEL` | `info` | Structured JSON `stdout` log level (`debug`, `info`, `warn`, `error`, or `silent`). The security `audit` channel always emits unless set to `silent`; invalid values fail startup |
| `KIOKU_CHECK_UPDATES` | `true` | Default for the **Settings › About** update check (`false` disables automatic checks until toggled on in the console; manual checks remain available). Stable builds check GitHub latest release semver, `edge` builds compare commits against `refs/tags/edge`, and `dev` / dirty builds skip automatic checks while supporting manual lookup of both latest release and `edge` |
| `KIOKU_RECALL_MIN_SCORE` | `0.22` | Optional calibrated minimum relevance score (`0`–`1` decimal) applied only when hybrid vector + full-text recall is active (`prompt.submit`, `POST /v1/recall`, and `kioku_search`); pure full-text fallback keeps the default `0.22` threshold and qualified 1-hop linked neighbors scale by link decay. Score distributions vary by embedding model, so recalibrate this threshold if you switch embedding models. Invalid values fail startup |
| `KIOKU_SETUP_CODE` | Random | Fixed setup code (16–128 characters after stripping whitespace and hyphens; shorter values fail startup). When unset, a fresh code is generated on each startup and logged while setup is pending |
| `KIOKU_MASTER_KEY` | Empty | Base64-encoded 32-byte key (`openssl rand -base64 32`) used to encrypt managed credential values and upstream model API keys. Without it, those features are disabled |
| `KIOKU_MASTER_KEY_PREVIOUS` | Empty | Previous master key, set only during master key rotation (or when restoring a pre-rotation backup); remove after synchronous re-wrapping succeeds |
| `KIOKU_COOKIE_SECURE` | `true` | Marks login cookies `Secure` (HTTPS only; browsers exempt `localhost`). Set to `false` only for plain-HTTP LAN access |
| `KIOKU_TRUSTED_PROXIES` | `0` | Number of trusted reverse proxy hops in front of Kioku (`0`–`10`). Client IP is extracted from the right side of `X-Forwarded-For`; keep `0` when exposed directly |
| `PORT` | `18920` | HTTP listen port |
| `KIOKU_WEB_DIR` | `apps/web/dist` | Built Web Console assets directory; when missing, Kioku serves the API only |
| `KIOKU_MIGRATIONS_DIR` | `apps/server/migrations` | Database migration files directory |

### Compose & Database Container Variables

Used by `compose.yaml`, `docker-compose.build.yml`, and the `kioku-postgres` init script (`docker/postgres/init/10-kioku.sh`):

| Variable | Default | Description |
|---|---|---|
| `POSTGRES_PASSWORD` | Required in Compose | PostgreSQL superuser password for the `db` container (generate with `openssl rand -hex 24`) |
| `KIOKU_DB_PASSWORD` | Required in Compose | Password for the `kioku` application role; interpolated into `DATABASE_URL` by Compose (use hex characters such as `openssl rand -hex 24` to avoid URL escaping issues). `kioku-postgres` also honors optional `KIOKU_DB_USER` (`kioku`) and `KIOKU_DB_NAME` (`kioku`) on first initialization |
| `KIOKU_BIND` | `0.0.0.0` | Host bind address for publishing port `18920`. Set to `127.0.0.1` behind a reverse proxy |
| `KIOKU_TAG` | `latest` | Image tag applied to both `kioku` and `kioku-postgres` in `compose.yaml` |
