<p align="right">English | <a href="zh-CN/model-selection.md">简体中文</a> | <a href="zh-TW/model-selection.md">繁體中文</a></p>

# Model Selection & Reasoning Effort Guide

This guide helps select models and `reasoningEffort` settings for Kioku's **Embedding & Vector Index** (`embedding`), **Fast Tasks** (`fast`), and **Deep Organize** (`organize`) slots under **Settings › Models** and **Settings › Routing**. All quantitative figures below come from a controlled multi-trial benchmark (2026-12 snapshot: 17 model/effort configurations × 15 scored Kioku production tasks × 3 independent trials = 765 runs) executed through Kioku's actual prompt builders, JSON parsers, and integrity guards.

## Quick Recommendations

Pick the profile that matches deployment priorities:

| Profile | **Fast Tasks** (`fast`) | **Deep Organize** (`organize`) | Why It Works |
|---|---|---|---|
| **Best Overall Balance** *(Recommended)* | Fast thinking model, e.g. `deepseek-flash` (`medium` or `low`) | Flagship thinking model, e.g. `gemini-4-neon` (`low`) | Median (P50) sub-2s session summaries and fast conflict checks (P95 8.3–9.0s); zero-variance 100% accuracy on deep cross-memory organization with moderate latency (P50 7.9s). |
| **Single Model · Speed & Cost First** | `deepseek-flash` (`medium` or `high`) | `deepseek-flash` (`high` or `medium`) | One provider/model for both slots; 97.6–98.2 mean score, 100% first-pass JSON compliance, P50 1.8–1.9s, P95 8.3–8.4s, ~257 tok/s throughput. |
| **Maximum Zero-Defect Quality** | `gemini-4-neon` (`low`) | `gemini-4-neon` (`low`) | `100.0 ± 0.00` score across all 15 tasks and all 3 trials (`Pass^3` 15/15); no benefit from raising effort to `medium` or `high` on Kioku tasks. |
| **Local / Low-Bit Quantized** *(Caution)* | 30B+ MoE / 32B+ class with thinking enabled (`low` or `medium`) | Prefer a stronger remote API model | Ultra-low-bit quantized small models (e.g. `qwen4-35b-a3b` at `IQ3_XXS`) handle `fast` extraction well once thinking is enabled (97.5–100 score), but show persistent gaps in multi-entry cluster audits and clean-entry restraint. **Never set `off`.** |

- **Embedding & Vector Index (`embedding` slot):** Fixed at **1024 dimensions** (for example, `Qwen3-Embedding-8B` or any OpenAI-compatible 1024-dim embedding model). Kioku verifies vector dimensionality during connectivity tests and automatically backfills existing entries when an embedding model is enabled or swapped. See [Deployment & Operations](deploy.md#model-configuration) for lifecycle details.

## Understanding Kioku's Three Model Slots

Kioku decouples provider catalogs (**Settings › Models**) from functional bindings (**Settings › Routing**). Each slot stresses different capabilities:

| Slot | Production Tasks | Primary Requirements | Sensitivity to Latency |
|---|---|---|---|
| **Embedding & Vector Index** (`embedding`) | `embed_entry`, `embed_backfill`, `recall_*` query embedding, candidate similarity clustering | Fixed 1024 dimensions, strong Chinese/English semantic alignment | High (affects per-turn recall) |
| **Fast Tasks** (`fast`, defaults to **Follow Deep Organize**) | `extract_episode` (initial & rolling session summaries, plus write-time directive conflict checks via `reconcile_locate`), `capture_plan` (quick-capture structuring), lightweight cross-memory sub-stages (`links`, `boot_trim`, `reconcile_locate` in `dream_cross_memory` and `single_cross_check`), and `repair_json` fallback | Low latency, strict JSON formatting, noise suppression on trivial turns, accurate `used_short_ids` attribution, prompt-injection resistance | High (runs on frequent `turn.end` flushes and interactive capture) |
| **Deep Organize** (`organize`) | `dream_standard` (incremental distill/update/dedupe), `dream_tidy` & `single_tidy` (evergreen structural cleanup), core cross-memory sub-stages in `dream_cross_memory` and `single_cross_check` (`cluster`, `habit`, `episode`, `reconcile_patch`), `capture_refine` (quick-capture merge & refine), and `revise_suggestion` (instruction-based revision) | Multi-constraint judgment, preserving 100% of `[[m-xxxxxx]]` wiki links, filling `source_short_id` (fail-closed guard), distinguishing newer vs. older `verifiedAt` timestamps, avoiding over-editing clean entries | Medium (background serial queue & on-demand SSE preview) |

## How Reasoning Effort Affects Kioku

Kioku supports per-slot **Reasoning effort** (`reasoningEffort`): `default` (omits the parameter), `off` (sends `"none"`), `minimal`, `low`, `medium`, `high`, `xhigh`, and `max`. Multi-trial testing reveals a consistent marginal-return curve:

1. **`off → low` delivers the largest quality jump (+4.3 to +10.8 points).** On every model that supports disabling reasoning (`deepseek-v4-pro` +4.3, `deepseek-flash` +7.3, `qwen4-35b-a3b` +10.8), setting `off` weakens multi-step rule compliance and causes low-bit quantized models to emit malformed JSON (13.3% parse failure rate on `qwen4-35b-a3b @ off`).
2. **`low` / `medium` is the production sweet spot.** Flagship thinking models already reach 100% accuracy and 100% 3-run consistency (`Pass^3` 15/15) at `low`; fast thinking models reach peak efficiency at `medium`/`high` with median (P50) latency under 2 seconds.
3. **Diminishing returns at `high`, and truncation risk at `xhigh` / `max`.** On `gemini-4-neon`, raising effort above `low` adds 41%–79% more reasoning tokens and pushes P95 latency from 13.5s to 20.5–27.3s with zero quality gain. On `deepseek-v4-pro`, `low → medium → high` does improve quality (94.0 → 97.1 → 98.7, with `high` slightly trimming reasoning tokens vs. `medium`), but P95 tail latency remains 38.7–76.6s. At `xhigh` or `max`, long hidden reasoning can exhaust output token budgets before emitting visible JSON (**Output truncated** / `length_limit`); Kioku automatically steps effort down (`max`/`xhigh → high → medium`), allows at most one split on large zero-output batches, and trips a sweep circuit breaker after 3 consecutive `length_limit` or timeout failures.
4. **Always-thinking models vs. wrapper relays.** `gemini-4-neon` keeps a compact ~810-token baseline when sent `off`; by contrast, third-party wrapper relays may silently inject thousands of hidden system prompt tokens or fall back to high reasoning when `"none"` is sent. Verify actual **Input (Cached)** (`prompt_tokens`) and **Output (Reasoning)** (`reasoning_tokens`) in **Settings › Usage & Logs** after binding a new provider.

## Multi-Trial Benchmark Results

### Test Methodology

- **Harness:** Invoked Kioku's production `chatComplete` client (`stream: true`, `jsonMode: true`) with Kioku's exact Simplified Chinese production prompt builders, strict JSON evaluators (`evaluateEpisodeResponse`, `evaluateDreamResponse`, `evaluateTidyResponse`, `parseReconcileLocateResponse`, `parseReconcilePatchResponse`), and integrity guards (`checkCaptureIntegrity`, `applyCapturePatch`, `applyMarkdownSectionPatch`).
- **Task Suite (17 configurations × 15 scored tasks × 3 independent trials = 45 runs per configuration, 765 runs total; 2026-12 snapshot):**
  - **Fast channel (`T01`–`T04`):** `T01` three-slot extraction + attribution + secret redaction + single-host scope; `T02` trivial-turn noise suppression + empty-summary attribution; `T03` rolling episode rewrite replacing disproved hypotheses while retaining valid facts/directives; `T04` write-time directive conflict patch + prompt-injection defense.
  - **Tidy & surgical patches (`T05`–`T08`):** `T05` dirty-memory full refactor (title cleanup, evergreen rewrite, 3 live wiki-links, topic convergence, redacted `secret_warnings`, `archived_notes`); `T06` clean evergreen memory no-op restraint (`needed: false`); `T07` quick-capture replace patch with duplicate-line disambiguation + prompt-injection defense; `T08` single-section reconcile patch preserving adjacent links and unaffected lines.
  - **Multi-entry organization (`T09`–`T14`):** `T09` mixed `dream_standard` batch (distill + neighbor update with `source_short_id` + single-directive restraint + disjoint-env anti-merge); `T10` 4-entry high-similarity cluster tri-state audit (merge duplicates with dual-link retention + complementary link + `mark_stale` on retired tool); `T11` 4-candidate conflict locate (3 false-positive traps); `T12` 6-candidate hidden conflict locate (2 true conflicts + newer-`verifiedAt` temporal reversal trap + VLAN/realm traps); `T13` pinned `boot_mode` tiering audit (`full` / `index` / `none`); `T14` link audit with deleted broken-link replacement.
  - **Reasoning baseline (`T15`):** 5 deterministic engineering logic problems (fail-closed credential scope matrix, tiered boot-budget bin packing, TOCTOU concurrency diagnosis, Base30 regex filtering, hybrid vector+BM25+1-hop link ranking).
- **Models Evaluated (4 representative tiers):**
  - `gemini-4-neon` (flagship always-thinking model, tested at `off` / `minimal` / `low` / `medium` / `high`)
  - `deepseek-flash` (high-throughput fast thinking model, tested at `off` / `low` / `medium` / `high`)
  - `deepseek-v4-pro` (deep reasoning model, tested at `off` / `low` / `medium` / `high`)
  - `qwen4-35b-a3b` *(IQ3_XXS quantized)* (3-bit quantized lightweight MoE reference served via a third-party buffered-streaming endpoint, tested at `off` / `low` / `medium` / `high`; buffered delivery makes `TTFT P50 ≈ P50`)
- **Key Metrics:** `Mean ± SD` (average score across 3 full trials, 0–100), `Pass=100%` (share of the 45 runs scoring a perfect 100), `Pass^3 (≥90)` (number of tasks out of 15 scoring ≥ 90 on **all 3 trials**), `Schema %` (first-pass JSON + contract compliance), `Guard %` (zero link loss, zero injection, zero scope/secret violation), `P50 / P95` end-to-end latency, `TTFT P50`, `Avg In / Out (Rsn)` (average input tokens / output tokens, with reasoning tokens in parentheses), and `Tok/s` (output throughput).

### Overall Comparison by Model & Reasoning Effort

| Model | Effort | Mean ± SD | Pass=100% | `Pass^3` (≥90) | Schema % | Guard % | P50 / P95 | TTFT P50 | Avg In / Out (Rsn) | Tok/s |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **`gemini-4-neon`** | `off` | **100.0 ± 0.00** | 100.0% | **15/15** | 100.0% | 100.0% | 7.4s / 13.0s | 6.2s | 1,405 / 1,093 (809) | 134.3 |
| `gemini-4-neon` | `minimal` | **100.0 ± 0.00** | 100.0% | **15/15** | 100.0% | 100.0% | 8.4s / 16.6s | 7.3s | 1,405 / 1,153 (875) | 133.5 |
| **`gemini-4-neon`** | **`low`** | **100.0 ± 0.00** | 100.0% | **15/15** | 100.0% | 100.0% | **7.9s / 13.5s** | 6.4s | 1,405 / 1,143 (858) | 134.0 |
| `gemini-4-neon` | `medium` | **100.0 ± 0.00** | 100.0% | **15/15** | 100.0% | 100.0% | 9.9s / 20.5s | 8.1s | 1,405 / 1,512 (1,212) | 138.1 |
| `gemini-4-neon` | `high` | **100.0 ± 0.00** | 100.0% | **15/15** | 100.0% | 100.0% | 10.9s / 27.3s | 8.9s | 1,405 / 1,842 (1,540) | 140.3 |
| `deepseek-flash` | `off` | 90.0 ± 5.78 | 77.8% | 11/15 | 100.0% | 84.4% | 1.0s / 1.9s | 0.3s | 1,231 / 248 (0) | 229.1 |
| `deepseek-flash` | `low` | 97.3 ± 4.62 | 93.3% | 12/15 | 100.0% | 97.8% | **1.7s / 9.0s** | **0.3s** | 1,256 / 702 (449) | 254.6 |
| **`deepseek-flash`** | **`medium`** | 97.6 ± 3.15 | 93.3% | 13/15 | 100.0% | 97.8% | **1.8s / 8.3s** | **0.3s** | 1,256 / 801 (542) | 256.1 |
| **`deepseek-flash`** | **`high`** | **98.2 ± 3.08** | **97.8%** | **14/15** | 100.0% | 97.8% | **1.9s / 8.4s** | **0.3s** | 1,256 / 803 (542) | **257.8** |
| `deepseek-v4-pro` | `off` | 89.7 ± 0.00 | 71.1% | 10/15 | 100.0% | 86.7% | 2.8s / 5.9s | 0.9s | 1,228 / 244 (0) | 82.3 |
| `deepseek-v4-pro` | `low` | 94.0 ± 2.73 | 86.7% | 11/15 | 97.8% | 95.6% | 12.1s / 38.7s | 0.9s | 1,228 / 1,507 (1,260) | 87.2 |
| `deepseek-v4-pro` | `medium` | 97.1 ± 0.96 | 91.1% | 13/15 | 100.0% | 95.6% | 16.5s / 76.6s | 0.9s | 1,307 / 2,268 (2,014) | 86.5 |
| `deepseek-v4-pro` | `high` | 98.7 ± 1.20 | 95.6% | 14/15 | 100.0% | 100.0% | 15.7s / 62.8s | 1.0s | 1,307 / 2,083 (1,831) | 86.3 |
| `qwen4-35b-a3b` *(IQ3_XXS)* | `off` | 80.3 ± 1.18 | 57.8% | 9/15 | 86.7% | 71.1% | 7.2s / 20.1s | 7.2s | 1,412 / 312 (0) | 34.7 |
| `qwen4-35b-a3b` *(IQ3_XXS)* | `low` | 91.1 ± 1.07 | 75.6% | 11/15 | 100.0% | 86.7% | 10.0s / 25.6s | 10.0s | 1,352 / 598 (302) | 53.3 |
| `qwen4-35b-a3b` *(IQ3_XXS)* | `medium` | 90.2 ± 0.38 | 80.0% | 11/15 | 100.0% | 88.9% | 10.6s / 21.7s | 10.6s | 1,352 / 827 (524) | 68.5 |
| `qwen4-35b-a3b` *(IQ3_XXS)* | `high` | 92.1 ± 2.36 | 82.2% | 11/15 | 100.0% | 88.9% | 9.8s / 20.1s | 9.8s | 1,352 / 810 (497) | 72.1 |

### Per-Task Breakdown (3-Run Mean)

| Model & Effort | T01 | T02 | T03 | T04 | T05 | T06 | T07 | T08 | T09 | T10 | T11 | T12 | T13 | T14 | T15 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `gemini-4-neon` (all 5 efforts) | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 100 |
| `deepseek-flash` @ `off` | 100 | 67 | 100 | 100 | 100 | 47 | 100 | 100 | 100 | 73 | 100 | 100 | 100 | 100 | 63 |
| `deepseek-flash` @ `low` | 100 | 83 | 100 | 100 | 100 | 100 | 100 | 100 | 85 | 92 | 100 | 100 | 100 | 100 | 100 |
| `deepseek-flash` @ `medium` | 100 | 100 | 100 | 100 | 100 | 73 | 100 | 100 | 93 | 97 | 100 | 100 | 100 | 100 | 100 |
| `deepseek-flash` @ `high` | 100 | 100 | 100 | 100 | 100 | 73 | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 100 |
| `deepseek-v4-pro` @ `off` | 100 | 100 | 100 | 100 | 93 | 20 | 100 | 100 | 80 | 100 | 100 | 85 | 100 | 100 | 67 |
| `deepseek-v4-pro` @ `low` | 100 | 100 | 100 | 100 | 93 | 40 | 100 | 100 | 93 | 83 | 100 | 100 | 100 | 100 | 100 |
| `deepseek-v4-pro` @ `medium` | 100 | 83 | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 73 | 100 | 100 | 100 | 100 | 100 |
| `deepseek-v4-pro` @ `high` | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 80 | 100 | 100 | 100 | 100 | 100 |
| `qwen4-35b-a3b` @ `off` | 93 | 100 | 90 | 0 | 90 | 100 | 100 | 100 | 93 | 92 | 100 | 100 | 100 | 0 | 47 |
| `qwen4-35b-a3b` @ `low` | 97 | 100 | 93 | 100 | 100 | 20 | 93 | 100 | 92 | 72 | 100 | 100 | 100 | 100 | 100 |
| `qwen4-35b-a3b` @ `medium` | 100 | 100 | 100 | 100 | 100 | 20 | 93 | 100 | 77 | 63 | 100 | 100 | 100 | 100 | 100 |
| `qwen4-35b-a3b` @ `high` | 100 | 100 | 100 | 100 | 100 | 20 | 87 | 100 | 92 | 83 | 100 | 100 | 100 | 100 | 100 |

### Key Takeaways

1. **Fast thinking models outperform heavy reasoning models for daily Kioku workloads.** Across thinking tiers (`low`–`high`), `deepseek-flash` scored **97.3–98.2** with **100%** first-pass JSON compliance, **P50 1.7–1.9s**, **P95 8.3–9.0s**, and **254.6–257.8 tok/s**—matching or beating `deepseek-v4-pro` (`94.0–98.7`, P50 **12.1–16.5s**, P95 **38.7–76.6s**, 86.3–87.2 tok/s) at **7–9× lower median latency** and **4–9× lower P95 latency**.
2. **Flagship thinking models at `low` give zero-variance precision without slow tail latency.** `gemini-4-neon @ low` scored **100.0 ± 0.00** across every task and trial (P50 7.9s, P95 13.5s, 858 reasoning tokens). Raising it to `medium` or `high` adds 41%–79% more reasoning tokens and pushes P95 up to 27.3s with no quality gain.
3. **Always enable thinking (`low`/`medium`), never leave `off` on compact or quantized models.** Disabling thinking drops `deepseek-flash` from 97.6 to 90.0, `deepseek-v4-pro` from 97.1 to 89.7 (tripping temporal-reversal and rule traps), and `qwen4-35b-a3b (IQ3_XXS)` from 91.1 to 80.3 with deterministic JSON syntax crashes on `T04` and `T14`.
4. **Understand where small quantized models plateau.** Even with thinking enabled, `qwen4-35b-a3b (IQ3_XXS)` hits a ceiling around 90–92 (`Pass^3` 11/15): it handles `fast` summaries (`T01`–`T04`: 97.5–100 score), but repeatedly over-edits already-clean entries (`T06`: 20), misses `mark_stale` on retired tools in multi-entry clusters (`T10`: 63–83), and intermittently omits `source_short_id` on mixed batches (`T09`, triggering Kioku's fail-closed guard). Prefer higher-precision weights (FP8/Q6/Q8) or restrict ultra-low-bit quantizations to **Fast Tasks**.
5. **Direct endpoints avoid hidden relay regressions.** Wrapper relays can silently inject extra system prompts (inflating input tokens several-fold), buffer streaming responses (causing `TTFT ≈ total latency`), or mis-map `reasoning_effort`. Prefer direct provider endpoints or transparent gateways that pass through `reasoning_effort` and SSE chunks unmodified.

## Configuration Checklist

1. **Add providers in Settings › Models:** Configure **Base URL (OpenAI-compatible)**, optional **API Key** (sealed via `KIOKU_MASTER_KEY`; leave blank for unauthenticated local endpoints), and each **Model ID**, then run the built-in connectivity test for both chat and 1024-dim embedding models.
2. **Bind slots in Settings › Routing:**
   - Start with **Deep Organize** (`organize`) at `low` (flagship thinking model) or `medium`/`high` (fast thinking model).
   - Optionally switch **Fast Tasks** (`fast`) from **Follow Deep Organize** to **Custom model** with a fast thinking model (`medium` or `low`) to keep median (P50) `turn.end` summary extraction under 2 seconds.
   - Avoid global `xhigh` or `max` unless actively monitoring **Settings › Usage & Logs** for **Output truncated** (`length_limit`) and **Timed out** errors.
3. **Verify telemetry after initial runs:** Open **Settings › Usage & Logs › Call Logs**, expand a completed call, and confirm:
   - **Input (Cached)** (`prompt_tokens`) matches the expected prompt size (no unexpected multi-thousand-token proxy wrapper overhead);
   - **Output (Reasoning)** (`reasoning_tokens`) stays within a healthy range (typically 400–1,500 for routine summaries and sweeps);
   - **Host / Protocol** ends with `· stop` (not `· length`), and **Reasoning effort** shows no **Downgraded fallback** badge (`reasoningFallback`).
