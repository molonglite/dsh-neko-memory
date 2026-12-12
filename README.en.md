# neko-memory 🐱📝

| [中文](README.md) | [English](README.en.md) | [Português (BR)](README.pt-br.md) | [MIT License](LICENSE) |
| :---: | :---: | :---: | :---: |

> **This is a fork.** On top of upstream 0.31 it adds a *workspace memory trust gate*, *write-time secret scrubbing*, and an *edit history (audit)* table, plus a backported *SQLite connection self-heal*. See [docs/本地增强.md](docs/本地增强.md) (Chinese) for the details. Upstream: [Phant0Meow/dsh-meow-memory](https://github.com/Phant0Meow/dsh-meow-memory).

> This repository continues from that fork under the published name **`neko-memory`** (the `meow-memory` name on npm belongs to the upstream author — publishing under it would collide). Since 2026-12 the plugin code, settings namespace, routes, log prefixes and data directories all use the neko name. **Existing memory databases keep working**: the first time a workspace is opened, its old directory (`.dsh-meow/memory.db`, including `-wal`/`-shm`) is copied to `.neko-memory/`, and the old global home is copied to `storages/neko-memory/` — copy only, nothing is deleted; clean up the old directories yourself once verified.

Cross-session memory for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH).

> Chinese name: **猫猫记忆** (catgirl memory). The English name and npm package stay `neko-memory`. This plugin is for DeepSeek Harness and is unrelated to the same-named project [`tonyfvc2/neko-memory`](https://github.com/tonyfvc2/neko-memory), which targets Google Antigravity.

[![Latest release](https://img.shields.io/github/v/release/molonglite/dsh-neko-memory?label=latest&color=blue)](https://github.com/molonglite/dsh-neko-memory/releases/latest) ｜ Changelog: [CHANGELOG.md](CHANGELOG.md) ｜ Supports **dsh 0.1.5 ~ 0.2.2**

## ✨ Features

- **Seven memory layers**: `soul` (the AI itself) / `user` (user basics & preferences) / `project` (per-project info with `subcategory`) / `fact` (atomic facts) / `lesson` (mistakes & corrections) / `topic` (ongoing discussion arcs with a goal sentence) / `rules` (design principles & behavioral rules). One SQLite table per layer, UUIDs are time-prefixed so id order == creation order.
- **Memory evolution (1.1.0)**: every memory can carry `valid_from` / `valid_until` (expiry — once past, it is neither injected nor searchable, while the row and its edit history stay), `superseded_by` (which entry took over; the old one stays and points at the new one) and `evidence` (supporting or refuting quotes, one per line, max 5). Status grows from 3 to 7: alongside `active` / `stale` / `archived` come `candidate` (unconfirmed) / `contested` (conflicting evidence) / `superseded` (taken over) / `rejected` (simply wrong); the candidate pool is `active` + `candidate` + `contested`, so the middle two are findable but never taken at face value. `valid_until` is not `due_at`: `due_at` is when the *task* expires, `valid_until` is when the *memory* stops being true. Existing databases get the columns added via `ALTER TABLE` on open — no migration.
- **Emotion memory (1.2.0)**: an entry can carry the mood it was written in. `memory_remember` / `memory_update` accept an optional `emotion: {mood, strength}` (strength 1–3), stored in its own column — **never in keywords, never in BM25 scoring**. Retrieval puts same-mood entries first and orders them by how close the strength is. Without the field it falls back to the 「〔心情：…〕」 tag at the end of the content, with unknown strength, ranked after the known ones.
- **Configurable mood source (1.2.1)**: the same-mood ordering reads `%DSH_HOME%/mood-core/state.json` by default. Using a different mood plugin? Point `moodStateFile` (settings page or `settings.yaml`, absolute path) at its state file. Two shapes are accepted: ① `{"mood":"down","strength":2}` (`strength` optional, defaults to 2); ② mood-core's own `{"当前":"down","分数":{"down":35}}` (score 0–40, <14 light, <27 medium, else strong). **Not configuring it is not a failure**: an unreadable file only drops this ordering layer, retrieval keeps working — but the degradation is silent, so don't mistake it for broken memory.
- **First-turn injection (long-term memory block)**: before the first user message, soul / user / design principles / memory guide are injected. The memory is inserted as an independent plugin snapshot directly before the real user message; **the user's prompt is never rewritten**, and **no keyword hits run on the first turn** (hits start from the second message).
- **Per-message keyword hits**: from the second user message on, every real user message is matched against fact/lesson/rules/topic (scope = global + current-project anchor) and the top-2 hits are injected. Matching is based on **entry keywords**, not full text.
- **Current-project anchor**: any `memory_remember/search/update/project` call with a `project` parameter anchors the session's current project; unanchored sessions only hit global entries (casual chat stays unaffected).
- **Cache-friendly by design**: the static `neko-memory:guide` section is registered in the system prompt once — constant text, so it cannot break the provider's KV cache.
- **Post-compaction re-injection**: after a session is compacted, the next turn automatically re-injects the long-term snapshot plus the project overviews this session fetched via `memory_project`, plus the entries this session wrote or updated — so the AI never suddenly goes amnesiac after compaction.
- **Entity lane (0.2.0)**: numbers (≥3 digits), version strings, dates, BV ids and Latin proper nouns are extracted from the query and scored proportionally; an entity hit counts as a hard term, bypassing the "no rare term ⇒ no hit" gate. Asking "how much did that cost" can match "663 whale coins" even with no shared words.
- **Weekly review (0.2.0)**: the topic round of dream also receives a "this week" block (entries created/changed in the last 7 days, max 40) and maintains a weekly topic compressing the main threads into ~300 words.
- **Compact `memory_project` view (0.2.0)**: by default it returns groups + counts + the two most recent entries; pass `full:true` for the whole text.
- **Three things on top of the layers**: writes dedup and merge automatically; displayed timestamps are always `updated_at`; global information uses the global marker (distinct from leaving the field blank).
- **Per-window dream**: a window becomes dream-eligible once idle ≥ 3 hours, and its own main agent consolidates in rounds (atomic memories / topic / project summary); **peak-hour suppression** (09:00–12:00 and 14:00–18:00 in the configured `timeZone`, default Asia/Shanghai — the API's peak-tariff hours) prevents triggering. Typing `/dream` consolidates immediately on demand.
- **Reflection**: after ≥7 consecutive tool steps within one task the plugin asks the model whether anything since the last consolidation is worth remembering. A turn whose last tool is a `memory_*` tool counts as already consolidated (no re-reflection).
- **External memory trust gate**: a workspace-carried `.neko-memory` that was not created on this machine (e.g. a cloned external repo) is paused by default — one notice on the first round, then `/neko-trust` re-enables instantly; libraries created locally and workspaces opened before the upgrade are trusted automatically, so normal use never notices.
- **Client UI**: injected text collapses into a slim bar, reflection/dream turns collapse into one expandable card, and the session list shows dream state icons (🌙 consolidated / breathing moon in progress / muted-gray slashed moon skipped).
- **No separately installed runtime dependencies**: `node:sqlite` + an esbuild bundle (`lib/index.js`); the DSH Host resolves the `schemastery` and `dsh-llm` peers. No native modules.

## 📦 Install

### One-command install (recommended)

```sh
dsh plugin --profile web add github:molonglite/dsh-neko-memory
```

One command and it works: the package compiles itself on install (it ships a `prepare` script), mounts automatically, and new sessions load the plugin after you restart `dsh web`.

> pnpm ≥10 blocks install-time build scripts by default: the first `add` may fail and mention `allowBuilds`. Add the keys it prints to the profile's `pnpm-workspace.yaml` and run it again.

### Via npm (published package)

```sh
# 1. Install into the profile's node_modules (the loader resolves plugins there)
cd $DSH_HOME/profiles/web          # default home: ~/.dsh/profiles/web
npm install neko-memory

# 2. Add the package to the profile's assembly bundles in package.json (recommended since v0.9.0):
#    "dsh": { "profile": { "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "neko-memory"] } }
#    (the package ships a dsh.bundle.patch; bundle assembly inserts it. Profile-patch
#     `insert` entries address existing ids — a new plugin not in the tree reports
#     "entry not found", so new plugins go through the bundles array.)

# 3. Restart dsh web. New sessions pick up the plugin automatically.
```

### Remove

```sh
dsh plugin --profile web remove neko-memory
```

### PT-BR fork

For a build packaged for Brazilian Portuguese, see [coutogilson](https://github.com/coutogilson)'s fork:

```sh
dsh plugin --profile web add github:coutogilson/dsh-meow-memory
```

### By hand (any DSH install, no npm needed)

1. Copy (or symlink) this package into the profile's `node_modules`:

   ```sh
   mkdir -p ~/.dsh/profiles/web/node_modules
   ln -s /path/to/neko-memory ~/.dsh/profiles/web/node_modules/neko-memory
   ```

   (On Windows: `New-Item -ItemType Junction ...` — NTFS junction, no admin needed.)

2. Add `neko-memory` to the profile `package.json`'s `dsh.profile.bundles` (same as above).

3. Restart `dsh web`. New sessions pick up the plugin automatically.

## 🔌 Compatibility

Supports **dsh 0.1.5** (including the latest `0.1.5-rc.1`) and stays backward compatible with older releases — upgrading dsh needs no change to this plugin or its configuration.

The plugin never hardcodes a version: it probes host capabilities at runtime, so new and old releases each take their correct branch. Both generations are verified — on `0.1.5-rc.1` first-turn injection, memory tool calls, and client rendering all work; on `0.1.1-rc.2` behavior is unchanged from previous releases.

## ⚙️ Configuration

All fields are optional (profile patch or `cordis.patch.yml`). **You don't have to hand-edit files**: the DSH settings page has a dedicated "猫猫记忆" tab for this plugin (peer of General/Models/Plugins) where every option below is editable in place, saved per-field with one-click restore-to-default (restoring means the plugin's built-in factory default, not the patch baseline); reload/restart the neko-memory plugin after saving for changes to take effect.

```yaml
- id: neko-memory
  name: 'neko-memory'
  config:
    enabled: true          # master switch
    projectDir: '.neko-memory' # memory directory, relative to the workspace
    promptLang: 'zh'       # ⚠️ set this on first use (see note below)
    hitTopK: 2             # max keyword-hit entries injected per user message
    dream:
      enabled: true
      idleMinutes: 180      # window is dream-eligible after ≥180 min (3 h) idle
```

**Every field, its type and its default are in [docs/configuration-reference.md](docs/configuration-reference.md)**, including `titleMax` / `autoMigrate` / `homeDir` / `disabledWorkspaces` / `backup` / `delegate`.

> ⚠️ **Set `promptLang` explicitly on first use.** It decides the language of injected/reflection/dream prompts and of tool descriptions, and it also shapes the language the model writes memory entries in — keywords are extracted in the entry's language. `zh` / `en` / `pt-br` ship built in. The value *is* the subdirectory name under `src/prompts/` and is matched **verbatim**: a name that does not exist (e.g. `pt`) raises nothing and silently falls back to the Chinese pack. See [docs/configuration-reference.md](docs/configuration-reference.md).

### UI language

The plugin's UI copy follows DSH's Settings → General → Language (built in: 中文 / English / Português (Brasil)) and is a separate layer from `promptLang`; the two do not interfere. See [docs/configuration-reference.md](docs/configuration-reference.md).

## 🧠 How it works

```
First user message (turn 1)      Every message from turn 2            idle ≥3h, not peak
┌────────────────────┐          ┌────────────────────┐        ┌──────────────────────┐
│ ===== 长期记忆 ===== │          │ 可能相关的记忆，仅供  │        │ per-window dream:     │
│ 【关于你】(soul)     │          │ 参考：keyword hits    │        │ three rounds (atomic/ │
│ 【关于user】         │          │ top-2 (global +     │        │ topic, summary), 7+   │
│ 【设计原则】(rules)   │          │ current-project     │        │ extracted, updated_at │
│ 【记忆导引】          │          │ anchor)            │        │ stamped at T          │
└────────────────────┘          └────────────────────┘        └──────────────────────┘
independent snapshot message    seen ids recorded
↓ pristine user prompt          per session (sessions/<id>.json)
  injected once per             compaction signal → seen released
  session, no hits on turn 1
```

### Tools

| Tool | Purpose |
|---|---|
| `memory_remember` | Write one memory (content/project/keywords/importance required; dedups and merges) |
| `memory_search` | Keyword search (BM25 × recency; level/project/status/days filters) |
| `memory_project` | Fetch a project's whole-project injection paragraph (**`project` parameter required**) |
| `memory_find_similar` | Duplicate & conflict detection |
| `memory_read` | Read one entry's complete metadata by id |
| `memory_update` | Correct status / importance / goal / keywords |
| `memory_tree` | Browse the classification tree and filter by path |
| `memory_audit` | Classification health check (unclassified / layer-path conflicts / top-level only / too few keywords) |
| `memory_dedup` | Whole-library duplicate detection (report only by default; `apply:true` merges and archives) |
| `memory_recall` | Search this session's raw transcript (verbatim; not stored in the memory DB) |
| `memory_dream` | Manually trigger this window's consolidation |
| `memory_home` | Inspect / switch the global data directory |

There is also the `/dream` command: type `/dream` in the composer to consolidate this window right away, immune to peak-hour suppression.

**Parameters, returns and side effects are in [docs/tool-reference.md](docs/tool-reference.md)** (including `memory_project`'s anchoring side effect and `memory_home`'s three preset directory markers).

## 🛠 Development

```sh
npm install
npm run build          # esbuild bundle → lib/index.js (Host peers stay external)
npm run test           # 66 tests: 52 logic + 10 path + 4 tree-path
```

esbuild is a devDependency of this package (`npm run build` / `prepare` call it);
`@deepseek-ai/schemastery` is provided by the host profile and kept external.

`node tests/build-host-peers.mjs` checks a clean build without Host peers (#87).
`node tests/host-peers.mjs /path/to/node_modules/@deepseek-ai/dsh` uses an independently
installed official DSH to check real Host loading and message contracts in an isolated
profile, without model calls.

## 📚 Documentation

| To learn about | Read |
| --- | --- |
| The seven tools: parameters, returns and side effects | [docs/tool-reference.md](docs/tool-reference.md) |
| Every configuration field, type and default | [docs/configuration-reference.md](docs/configuration-reference.md) |
| Why it is designed this way (cache, hits, dream, pitfalls) | [docs/design-notes.md](docs/design-notes.md) |
| Install failures, poor search results, how to read errors | [docs/troubleshooting.md](docs/troubleshooting.md) |
| Version history | [CHANGELOG.md](CHANGELOG.md) |
| Adding a prompt language pack | [lib/prompts/README.md](lib/prompts/README.md) |

## 🙏 Acknowledgments

Thanks to every contributor who made neko-memory better:

- **[daveycodez](https://github.com/daveycodez)** — English language pack & tokenizer ([PR #6](https://github.com/Phant0Meow/dsh-meow-memory/pull/6), shipped in v0.22.0)
- **[chenmzh](https://github.com/chenmzh)** — isolated memory injections into independent plugin snapshot messages, fixing session title pollution ([PR #10](https://github.com/Phant0Meow/dsh-meow-memory/pull/10))
- **[cuddly-guacamole](https://github.com/cuddly-guacamole)** — dual-version Session events compatibility for dsh 0.1.2-alpha.4 ([PR #11](https://github.com/Phant0Meow/dsh-meow-memory/pull/11))
- **[coutogilson](https://github.com/coutogilson)** — Brazilian Portuguese prompt pack (`src/prompts/pt-br/`) and the UI copy layer that follows the DSH locale

## Notes

Please give it a quick test run after installing and check for problems first.

This plugin is the product of "wish-driven programming": it adds some features on top of `meow-memory` and is mainly aimed at "raising a fish" — growing your own AI companion and its memory — not at research-grade memory. The code was layered over time with no guarantees; issues are welcome.

(Yes, it does sometimes feel like a pile of duct tape.)

## License

MIT — see [LICENSE](LICENSE).
