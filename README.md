<p align="right">English | <a href="README.zh-CN.md">简体中文</a> | <a href="README.zh-TW.md">繁體中文</a></p>

<p align="center"><img src="apps/web/public/favicon.svg" width="88" alt="Kioku"></p>

<h1 align="center">Kioku · 記憶</h1>

<p align="center"><b>Self-hosted long-term memory and managed credentials service for coding agents and personal assistants.</b></p>

<p align="center">
Share one flat memory store across terminals, projects, and AI clients;<br>
assemble context automatically for the active device and realm while keeping secrets out of context.
</p>

<p align="center">
<a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-2A2B26?style=flat-square" alt="Apache-2.0"></a>
<img src="https://img.shields.io/badge/self--hosted-2_containers-2A2B26?style=flat-square" alt="Self-hosted, 2 containers">
<img src="https://img.shields.io/badge/PostgreSQL-pgvector_·_zhparser-2A2B26?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL">
</p>

<p align="center">
<a href="#optional-models">Optional Models</a> ·
<a href="#quick-start">Quick Start</a> ·
<a href="#connect">Connect</a> ·
<a href="docs/README.md">Docs</a> ·
<a href="docs/deploy.md">Deploy &amp; Operations</a> ·
<a href="docs/model-selection.md">Model Selection</a> ·
<a href="docs/migrate-from-lore.md">Migrate from Lore</a> ·
<a href="docs/design.md">Design (zh-CN)</a> ·
<a href="https://github.com/lonelyman0108/kioku-plugins">Plugins</a>
</p>

## Core Capabilities

- **Flat Short IDs & Bidirectional Links.** The server assigns every memory a globally unique, immutable Base30 short ID (`m-xxxxxx`)—no upfront folder hierarchy required. Link memories in Markdown with `[[m-xxxxxx]]`; recall expands 1-hop context across linked entries.
- **4D Presence Engine.** Tag memories directly with `envs`, `realms`, `projects`, and `runtimes`. On session start, Kioku compiles conflict-free pinned memories with separate `full` and `index` boot budgets alongside recent session summaries for the same device and project. Per-turn recall blends 1024-dim pgvector semantic search, PostgreSQL `kioku_zh` BM25 full-text search (falling back cleanly to pure full-text without an embedding model), scene affinity scoring, and 1-hop link expansion.
- **Server-Side Static Hard Boundaries & Lightweight Security Audit.** Each access key (`api_keys`) scopes `allowed_realms`, read/write capabilities, and credential resolution permissions. Boundaries are enforced server-side before retrieval rather than relying on prompts; realm-scoped keys enforce strict fail-closed access control on credentials. High-frequency operational logs stream as structured JSON to stdout (`KIOKU_LOG_LEVEL`), while sensitive credential, auth, key, backup, and model config events are persisted for 90 days and viewable in the console.
- **Decoupled Managed Credentials.** Memories and secrets are strictly decoupled—memory entries record only natural-language context (hosts, ports, roles, slugs) with no placeholders, while credentials (up to 32 named fields per record, optional `tags`, and plaintext-derived `uris`/`username` indexes) are stored separately in `credentials` with AES-256-GCM envelope encryption. Agents discover credentials via `kioku_list_credentials`, save via `kioku_save_credential`, inject secrets into CLI subprocesses via `kioku run` (with automatic stdout/stderr redaction), and—only on keys explicitly granted `can_reveal_credentials`—request specific fields on demand via `kioku_reveal_credential` (audited, rate-limited, and scrubbed before entering `turn_buffer`).
- **Automatic Summaries & Review-First Organization.** A decoupled multi-provider model catalog with three routing slots (`embedding`, `organize`, `fast`), call logs, and real-time cost estimation powers background jobs. Kioku extracts session summaries from `turn.end` events and runs scheduled or queued sweeps (`Standard`, `Tidy`, `Cross-Memory`) producing seven suggestion types: distill summary, merge duplicates, mark stale, update content, tidy & refine, link memories, and adjust pin mode. Memories are never silently mutated—suggestions are reviewed on **Organize** and applied with optimistic version checks.
- **Minimal 3+1 Console, Global i18n & Zero-External-Asset Self-Hosting.** A zero-radius paper-and-ink console (**Memories / Organize / Credentials / Settings**) with full version history (diff & restore), JSON/Markdown backup (including optional passphrase-encrypted credentials and [Lore migration](docs/migrate-from-lore.md)), and trilingual support (`en`, `zh-CN`, `zh-TW`) across the entire stack. Runs in two containers (Server + PostgreSQL) with zero third-party font or icon requests.

## Optional Models

Kioku does not require an embedding or chat model. Core memory and managed credential workflows work out of the box—add models anytime under **Settings › Models**:

| Capability | No Models | Embedding Only | Chat Only | Embedding + Chat |
|---|:-:|:-:|:-:|:-:|
| Startup loading (pinned / index / project) | ● | ● | ● | ● |
| Memory CRUD, 1-hop links & version history | ● | ● | ● | ● |
| Full-text (`kioku_zh` BM25) & exact substring search | ● | ● | ● | ● |
| Deterministic hygiene sweep (broken links & cleanup) | ● | ● | ● | ● |
| Managed credentials & CLI injection | ● | ● | ● | ● |
| Hybrid semantic & cross-lingual recall | — | ● | — | ● |
| Quick capture archiving | ◐ Manual | ◐ Semantic match | ◐ Full-text + draft | ● Smart draft |
| Automatic session summaries | — | — | ● | ● |
| Tidy & refine (single and batch) | — | — | ● | ● |
| Standard incremental organization | — | — | ◐ Full-text neighbors | ● |
| Cross-memory organization (dedupe / reconcile / links) | — | — | ◐ Basic\* | ● |
| Write-time preference conflict detection | — | — | — | ● |

`●` Full · `◐` Fallback / Basic · `—` Off.  
\* Without an embedding model, Cross-Memory still reconciles and links via 1-hop links, shared project, and full-text; corpus-wide semantic deduplication and cross-session habit mining require an embedding model.  
Note: With a single chat model, fast tasks inherit the organize model by default. Adding an embedding model later automatically indexes existing memories; session turns sent without a chat model are not recorded retroactively. For model recommendations and `reasoningEffort` benchmarks, see [Model Selection & Reasoning Effort Guide](docs/model-selection.md).

## Quick Start

```bash
curl -fsSLO https://raw.githubusercontent.com/lonelyman0108/kioku/main/compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/lonelyman0108/kioku/main/.env.example   # Generate passwords and master key per comments
docker compose up -d
```

Open `http://127.0.0.1:18920`, enter the setup code printed in the server logs (`docker compose logs kioku`), create the sole administrator account, and optionally configure your chat and 1024-dim embedding models on the guided setup step (or skip and add them later under **Settings › Models**). For LAN HTTP access, HTTPS reverse proxy setup, building from source, default language (`KIOKU_LOCALE`), or master key rotation, see [Deploy & Operations](docs/deploy.md).

## Connect

```bash
npx @kioku-memory/cli
```

Running with no arguments launches an interactive wizard that detects installed coding agents, opens `/authorize` in your browser to approve with a confirmation code, and writes client configs automatically—plaintext access keys never pass through the browser.

| Platform | Boot Load | Per-Turn Recall | Session Summary† | Memory Tools |
|---|:-:|:-:|:-:|:-:|
| Claude Code | ● | ● | ● | MCP |
| Codex | ● | ● | ● | MCP |
| Gemini CLI | ● | ● | ● | MCP |
| Antigravity | ● | ● | ● | MCP |
| OpenCode | ● | ● | ● | MCP |
| pi | ● | ● | ● | MCP |
| DeepSeek Harness | ● | ● | ● | MCP |
| ZCode | ● | ● | ● | MCP |
| Hermes | ● | ● | ● | Native\* |
| OpenClaw | ● | ● | ● | Native\* |
| Hob | ● | ● | ● | Native\* |
| Oh My Pi | ● | ● | ● | Native\* |
| Any MCP Client | — | — | — | MCP |

\* `Hermes`, `OpenClaw`, `Hob`, and `Oh My Pi` forward up to 11 memory and credential tools natively through `/v1/mcp` for local entry points; the other 8 platforms connect via MCP directly.  
† Requires a chat model; Boot Load, Per-Turn Recall (full-text + 1-hop links), and MCP tools work with zero models.

To inject managed credentials into a subprocess without exposing plaintext to an agent, run `kioku run -e VAR=<slug>[#<field>] -- <command>`. Platform plugins and the `kioku` / `kioku run` CLI are maintained in [kioku-plugins](https://github.com/lonelyman0108/kioku-plugins). The MCP endpoint is `/v1/mcp` (Streamable HTTP), exposing up to 11 tools gated by access key permissions: `kioku_boot`, `kioku_search`, `kioku_get`, `kioku_history`, `kioku_browse`, `kioku_create`, `kioku_update`, `kioku_delete`, `kioku_list_credentials`, `kioku_save_credential`, and (opt-in) `kioku_reveal_credential`. See `/v1/openapi.json` for the complete HTTP contract.

## Internationalization

Kioku supports **English (`en`)**, **Simplified Chinese (`zh-CN`)**, and **Traditional Chinese (`zh-TW`)** end to end:

- **Web Console:** Detects browser language automatically and lets you switch anytime from the auth pages, user menu, or **Settings › Account & Sessions**.
- **Server, MCP, Presence & Background Jobs:** Per-request responses honor `Accept-Language`; background summary extraction, organization prompts, and clients without a language header use the instance default language (configurable via `KIOKU_LOCALE` or **Settings › Account & Sessions**).
- **CLI & Plugins:** Supports `--lang`, `kioku lang`, `KIOKU_LANG` / `KIOKU_LOCALE`, and interactive TUI language switching, forwarding `Accept-Language` on every request to keep server responses aligned.

## FAQ

**Do I need an embedding or chat model API key to start using Kioku?**
No. Startup loading, full-text (`kioku_zh` BM25) and exact search, 1-hop links, manual/MCP editing, version history, hygiene checks, and managed credentials work with zero models. See [Optional Models](#optional-models) for the full feature matrix across configurations; you can skip onboarding and add models later under **Settings › Models**.

**Do credential secrets ever enter an AI agent's context?**
Not by default. Memories never store secrets or credential placeholders, and `kioku_list_credentials` returns metadata only (`slug`, `uris`, `username`, field names). For CLI workflows, `kioku run` injects secret values directly into subprocess environment variables and redacts stdout/stderr. For browser login or shell-less assistants, keys with `can_reveal_credentials` explicitly enabled may call `kioku_reveal_credential` (always audited and rate-limited), and known secrets are scrubbed before session turns enter `turn_buffer`.

**Can Kioku run completely offline without third-party assets?**
Yes. Kioku runs in two self-hosted containers with system font stacks and bundled icons—zero external font or icon CDN requests. If you want semantic search or automated organization offline, point any provider in **Settings › Models** at a local OpenAI-compatible model endpoint.

**What is the difference between `kioku` and `kioku-plugins`?**
`kioku` is the self-hosted server, PostgreSQL schema, HTTP/MCP API, and Web Console. [`kioku-plugins`](https://github.com/lonelyman0108/kioku-plugins) hosts the `@kioku-memory/cli` (`kioku` / `kioku run`) CLI and the 12 coding-agent platform adapters.

## Development

```bash
scripts/bootstrap.sh && pnpm install
pnpm dev                      # Server on 18920, Web Console on 5173
scripts/check.sh              # Local gate matching CI
```

| Directory | Contents |
|---|---|
| `apps/server` | Backend: Node 22 + Hono + zod-openapi + Drizzle + pg-boss (15 flat tables) |
| `apps/web` | Web Console: Vue 3 + Nuxt UI 4 (3+1 workspace, served by the backend) |
| `packages/contracts` | Shared zod schemas and pure utilities for server and web |

> **For contributors:** See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md) for contributor and agent conventions *(in Chinese)*, [docs/README.md](docs/README.md) for the documentation index, and [CHANGELOG.md](CHANGELOG.md) for release history *(bilingual, English first)*.

## Community

Join the discussion and share feedback in the [LINUX DO](https://linux.do) open-source community.

## License

[Apache-2.0](LICENSE). Selected algorithms and design ideas are inspired by [Lore](https://github.com/FFatTiger/lore) (MIT); see [NOTICE](NOTICE).
