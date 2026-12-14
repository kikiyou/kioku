<p align="right">English | <a href="zh-CN/README.md">简体中文</a> | <a href="zh-TW/README.md">繁體中文</a></p>

# Documentation Index

## User-Facing Documentation (Trilingual 1:1)

| Document | Description |
|---|---|
| [../README.md](../README.md) | Project overview, core capabilities, quick start, client integration, FAQ, and development ([简体中文](../README.zh-CN.md) · [繁體中文](../README.zh-TW.md)) |
| [deploy.md](deploy.md) | Deployment & operations: Docker images, source builds, reverse proxy, database & PgBouncer, language (`KIOKU_LOCALE`), structured logging (`KIOKU_LOG_LEVEL`), models, backup/migration, upgrades & rollbacks, master key rotation, configuration reference ([简体中文](zh-CN/deploy.md) · [繁體中文](zh-TW/deploy.md)) |
| [model-selection.md](model-selection.md) | Model selection & reasoning effort guide: `embedding`/`fast`/`organize` slot requirements, multi-trial quantitative benchmark across model tiers and `reasoningEffort` levels, recommended profiles, and verification checklist ([简体中文](zh-CN/model-selection.md) · [繁體中文](zh-TW/model-selection.md)) |
| [migrate-from-lore.md](migrate-from-lore.md) | End-to-end Lore migration guide: file upload or URL fetch import, field & boot-mode mapping, secret extraction, hygiene cleanup, realm/env tagging, and client cutover ([简体中文](zh-CN/migrate-from-lore.md) · [繁體中文](zh-TW/migrate-from-lore.md)) |
| [setup.md](setup.md) | Repository & GitHub platform configuration, secrets, runners, container registries, local test database, and rebuild steps *(English only)* |

## Internal Architecture, Governance & Plans (in Chinese)

> Note: Internal design specifications, documentation governance, Architecture Decision Records (ADRs), working plans, archives, and contributor/agent guidelines are authored in Simplified Chinese with ASCII English filenames.

| Document | Description |
|---|---|
| [design.md](design.md) | System architecture & design specification: 15 flat tables, Presence Engine, managed credentials, structured logging & security audit, decoupled model catalog & usage tracking, integration protocols, and UI copy rules *(in Chinese)* |
| [doc-maintenance.md](doc-maintenance.md) | Documentation ownership matrix, naming conventions, git-aware anti-drift fact-checking, plan archival workflow, and CI/lint gate rules *(in Chinese)* |
| [plans/template.md](plans/template.md) | Plan template: copy to `docs/plans/YYYY-MM-DD-<slug>.md` to track a new workstream across its lifecycle *(in Chinese)* |
| [adr/0000-template.md](adr/0000-template.md) | ADR template for long-term architectural decisions, kept within one screen *(in Chinese)* |
| [archive/README.md](archive/README.md) | Chronological index of completed and superseded historical plans (point-in-time snapshots, not current truth) *(in Chinese)* |

## Architecture Decision Records

| ADR | Decision | Status |
|---|---|---|
| [0001](adr/0001-circles-and-lens-isolation.md) | Replace siloed spaces with Circles and lens-scoped API keys *(in Chinese)* | Partially superseded by [0004](adr/0004-flat-single-owner-v2.md) (retains static `allowed_realms` hard boundaries) |
| [0002](adr/0002-short-id-variants-and-links.md) | Replace hierarchical URI trees with short IDs, variants, and wiki links *(in Chinese)* | Partially superseded by [0004](adr/0004-flat-single-owner-v2.md) (retains Base30 short IDs & `[[m-xxxxxx]]` links) |
| [0003](adr/0003-faceted-presence-engine.md) | Multi-dimensional scene tags and Presence Engine boot/recall algorithms *(in Chinese)* | Partially superseded by [0004](adr/0004-flat-single-owner-v2.md) (retains 4D scene tags & core Presence Engine) |
| [0004](adr/0004-flat-single-owner-v2.md) | Consolidate to a flat single-owner memory and managed credentials architecture *(in Chinese)* | **Active** (2026-11-24; incremental evolutions tracked in [design.md](design.md)) |

## Directory & Naming Conventions

See [doc-maintenance.md](doc-maintenance.md) *(in Chinese)* for the full ownership matrix, anti-drift verification commands, and CI gate interactions.

| Category | Location | Language & Naming Rule |
|---|---|---|
| User-facing docs | `README*.md`, `docs/{README,deploy,model-selection,migrate-from-lore}.md`, `docs/zh-CN/`, `docs/zh-TW/` | Trilingual 1:1 (`en` default + `zh-CN` + `zh-TW`); root READMEs use BCP-47 suffixes, `docs/` translations live in language subdirectories |
| Maintainer platform setup | `docs/setup.md` | English only; lowercase ASCII `kebab-case` |
| Release history | `CHANGELOG.md` | Bilingual (English first, followed by Simplified Chinese); uppercase root convention |
| Internal engineering docs | `docs/design.md`, `docs/doc-maintenance.md`, `CONTRIBUTING.md`, `AGENTS.md` | Simplified Chinese prose; lowercase ASCII `kebab-case` under `docs/` (uppercase reserved for GitHub root conventions & `README.md`) |
| Active working plans | `docs/plans/YYYY-MM-DD-<slug>.md` | Simplified Chinese prose, ASCII English `kebab-case` filename copied from [`plans/template.md`](plans/template.md) |
| Archived plans | `docs/archive/plans/YYYY-MM-DD-<slug>.md` | Moved via `git mv` with a line-1 archive callout and indexed in [`archive/README.md`](archive/README.md) |
| Architecture decisions | `docs/adr/NNNN-<slug>.md` | Simplified Chinese prose, 4-digit sequential ASCII English `kebab-case` filename |

## Source of Truth by Question

| Question | Source of Truth |
|---|---|
| What is Kioku and how do I run it? | [`README.md`](../README.md) ([简体中文](../README.zh-CN.md) · [繁體中文](../README.zh-TW.md)) |
| How do I deploy, configure, back up, upgrade, or rotate keys? | [`docs/deploy.md`](deploy.md) ([简体中文](zh-CN/deploy.md) · [繁體中文](zh-TW/deploy.md)) |
| Which chat/embedding models and `reasoningEffort` settings should I configure? | [`docs/model-selection.md`](model-selection.md) ([简体中文](zh-CN/model-selection.md) · [繁體中文](zh-TW/model-selection.md)) |
| How do I migrate from Lore to Kioku? | [`docs/migrate-from-lore.md`](migrate-from-lore.md) ([简体中文](zh-CN/migrate-from-lore.md) · [繁體中文](zh-TW/migrate-from-lore.md)) |
| How are GitHub settings, secrets, runners, and registries configured? | [`docs/setup.md`](setup.md) |
| How are docs organized, fact-checked, and archived? | [`docs/doc-maintenance.md`](doc-maintenance.md) *(in Chinese)* |
| How do humans commit, open PRs, and cut releases? | [`CONTRIBUTING.md`](../CONTRIBUTING.md) *(in Chinese)* |
| How do agents work in this repo, and what are the guardrails and pitfalls? | [`AGENTS.md`](../AGENTS.md) (`CLAUDE.md` only references it) *(in Chinese)* |
| What is the overall system design? | [`docs/design.md`](design.md) *(in Chinese)* |
| Why was a long-term architectural decision made? | [`docs/adr/`](adr/0004-flat-single-owner-v2.md) (`NNNN-*.md`) *(in Chinese)* |
| Where are active plans and completed historical plans? | [`docs/plans/template.md`](plans/template.md) & [`docs/archive/README.md`](archive/README.md) *(in Chinese)* |
| What changed in each release? | [`CHANGELOG.md`](../CHANGELOG.md) *(bilingual, English first)* & GitHub Releases |
