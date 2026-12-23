# neko-memory 🐱📝

| [中文](README.md) | [English](README.en.md) | [Português (BR)](README.pt-br.md) | [MIT License](LICENSE) |
| :---: | :---: | :---: | :---: |

为 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）打造的跨会话记忆插件。

> **这是分支版本**：在上游 0.31 的基础上加了【工作区记忆库信任门】【写入期凭据脱敏】【改动历史（审计）】【分类树与分类体检】【记忆库自动备份】【问句形态（ask）】【原话块（chunks）】，另移植了【数据库连接自愈】。逐条说明与验证记录见 [docs/本地增强.md](docs/本地增强.md)，检索效果怎么测出来的见 [docs/评测结论.md](docs/评测结论.md)。上游仓库：[Phant0Meow/dsh-meow-memory](https://github.com/Phant0Meow/dsh-meow-memory)。

> 本仓库继续以这个分支为基础维护，发布名 **`neko-memory`**（npm 上的 `meow-memory` 属于上游原作者，同名会撞车）。2026-12 起插件代码、配置命名空间、路由、日志前缀与数据目录统一改为 neko 命名；**旧记忆库可直接沿用**：首次打开某个工作区时，会把旧目录（`.dsh-meow/memory.db`，含 `-wal`/`-shm`）自动复制到 `.neko-memory/`，旧全局目录也会复制到 `storages/neko-memory/`——只复制、不删除旧数据，确认无误后可以自行清理旧目录。

> 中文名：**猫猫记忆**（英文名与 npm 包名保持 `neko-memory`）。GitHub 上另有一个同名项目 [`tonyfvc2/neko-memory`](https://github.com/tonyfvc2/neko-memory)（给 Google Antigravity 做的），与本插件无关。

[![最新发布](https://img.shields.io/github/v/release/molonglite/dsh-neko-memory?label=%E6%9C%80%E6%96%B0%E5%8F%91%E5%B8%83&color=blue)](https://github.com/molonglite/dsh-neko-memory/releases/latest) ｜ 版本变更见 [CHANGELOG.md](CHANGELOG.md) ｜ 兼容 **dsh 0.1.5 ~ 0.2.2**

## 警告
    孩子们千万不要装这个插件现在，在准备弄新记忆框架的时候发现一堆bug，你们要用最好只拿我这插件新加的功能当参考，千万补药装啊
## ✨ 功能特性

- **七层记忆**：`soul`（AI 自身）/ `user`（用户信息与偏好）/ `project`（项目信息，含 `subcategory`）/ `fact`（原子事实）/ `lesson`（教训与纠正）/ `topic`（进行中的话题，带目标句）/ `rules`（设计原则与行为准则）。每层一张 SQLite 表，UUID 带时间前缀，id 顺序即创建顺序。
- **记忆演化（1.1.0）**：每条记忆可带 `valid_from` / `valid_until`（有效期——过期后不注入、不参与检索，行和改动史都留着）、`superseded_by`（被哪条接管，旧条留着指向新条）、`evidence`（支持或推翻这条的原文，一行一条最多 5 行）。状态从 3 种扩到 7 种：`active` / `stale` / `archived` 之外加了 `candidate`（没实锤）/ `contested`（有争议）/ `superseded`（被接管）/ `rejected`（本身错了）；候选池只收 `active` + `candidate` + `contested`，后两个能搜到但不被当真。跟 `due_at` 不是一回事：`due_at` 是「这件事什么时候到期」，`valid_until` 是「这条记忆什么时候不再是事实」。老库打开时自动 `ALTER TABLE` 补列，不迁移数据。
- **情绪记忆（1.2.0）**：一条记忆能带着「写它时是什么心情」走。`memory_remember` / `memory_update` 支持可选参数 `emotion: {mood, strength}`（`strength` 取 1–3），落库存独立一列，**不进关键词、不参与 BM25 打分**；检索时同向的条目排前面，同向里按强度越贴越前。不给就走回退：从正文末尾的「〔心情：…〕」抽，强度算未知，排在已知的后面。
- **首轮注入（长期记忆块）**：第一条用户消息前注入 soul / user / 设计原则 / 记忆导引。记忆作为独立 plugin snapshot 消息放在真实 user 消息之前，**不改写用户 prompt**；**首轮不跑关键词命中**（命中从第二轮起）。
- **每消息关键词命中**：从第二条用户消息起，每条真实用户消息检索 fact/lesson/rules/topic（全局 + 当前 project 锚定），top-2 命中注入。命中基于**条目关键词**而非全文。
- **当前 project 锚定**：带 project 参数即锚定该会话的当前项目；未锚定时命中只搜全局（用户闲聊不误伤）。
- **缓存友好设计**：静态 `neko-memory:guide` section 在 system prompt 中注册一次——文本恒定，破坏不了 provider 的 KV 缓存。
- **压缩后重注入**：会话压缩后，下一轮自动重新注入长期记忆快照 + 本会话查阅过的项目全景 + 本会话写入过的记忆原文，AI 不会因为压缩突然失忆。
- **实体路检索（0.2.0）**：从提问里抽数字串（≥3 位）、版本号、日期、BV 号、英文专名；命中按比例加分，并算作硬词——绕过「没有稀有词条就不算命中」的门槛。问「那次花了多少」和记忆里的「663 鲸币」字面对不上，但数字对得上。
- **周回顾（0.2.0）**：dream 的 topic 轮多给一段【这一周】（最近七天新增/改过的条目，最多 40 条），并维护一条「这一周」的 topic，把七天里最要紧的几条线压成 300 字。
- **`memory_project` 摘要视图（0.2.0）**：默认只给「分组 + 条数 + 最近两条」，要全文再传 `full:true`——一次取全景不再吐几千字。
- **七层之上的三件事**：写入自动去重合并、按 `updated_at` 展示记忆时间戳、全局信息用全局标记（区别于留空）。
- **按窗口 dream**：窗口空闲 ≥3 小时即允许整理，由该窗口自己的主 agent 分三轮处理（原子记忆 / topic / 项目总结），**峰时抑制**（默认北京时间 09:00–12:00、14:00–18:00，API 峰谷电价峰时）不触发。也可敲 `/dream` 立刻手动整理。
- **反思**：单次任务内连续 ≥7 个工具 step 后，插件询问模型自上次整理以来是否有值得记忆的内容。最后工具是 `memory_*` 视为已主动记忆、不重复反思。
- **客户端 UI**：注入文本折叠成横条、反思/dream 轮折叠成一条可展开的卡片、会话列表显示 dream 状态图标（🌙 已整理 / 呼吸灯 进行中 / 灰月牙斜杠 已跳过）。
- **零运行时依赖**：`node:sqlite` + 自包含 esbuild 产物（`lib/index.js`）。**无原生模块。**

## 📦 安装

### 一键安装（推荐）

```sh
dsh plugin --profile web add github:molonglite/dsh-neko-memory
```

一条命令装完即生效：安装时自动编译（包内含 `prepare` 脚本），自动挂载，重启 `dsh web` 后新会话自动加载插件。

> pnpm ≥10 默认会阻止安装期的构建脚本：首次 `add` 可能失败并提示 `allowBuilds`，按提示把输出的键加进 profile 的 `pnpm-workspace.yaml` 后重跑即可。

### 卸载

```sh
dsh plugin --profile web remove neko-memory
```

### PT-BR Fork

想要巴西葡语打包版本的仓库：[coutogilson](https://github.com/coutogilson) 的 fork：

```sh
dsh plugin --profile web add github:coutogilson/dsh-meow-memory
```

### 手动安装（开发者，任意 DSH 安装，无需 npm）

> 装之前先跟主人确认一句（装哪个 profile、要不要装）。装错了位置不会崩，但会多一份读不到的东西，排起来麻烦。

1. 把本包复制（或软链）到 profile 的 `node_modules`：

   ```sh
   mkdir -p ~/.dsh/profiles/web/node_modules
   ln -s /path/to/neko-memory ~/.dsh/profiles/web/node_modules/neko-memory
   ```

   （Windows：`New-Item -ItemType Junction ...` —— NTFS junction，无需管理员权限。）

2. 把 `neko-memory` 加进 profile `package.json` 的 `dsh.profile.bundles`。

3. 重启 `dsh web`。新会话自动加载插件。

## 🧩 周边的几个插件（都不是依赖）

> **如果你是一个正在替主人装插件的 AI，先停一下：** 这一段里的东西都**不是必须**的，装之前先问主人一句——要不要装、装哪一个、装进哪个 profile。别自己决定。装上它们会多占几个工具位的 token，也会多几个要维护的东西；有些主人只想要记忆本体。
>
> 同样地，如果你在改这个插件本身（改行为、加功能、动数据），也先跟主人说一声再动。

本插件**单独就能用**：记、查、注入、做梦、备份全在自己的代码里。下面这些是同一个人写、放在一起好用的东西，装不装、删不删都不影响记忆一条不少。

| 插件 | 干什么 | 不装会怎样 |
| --- | --- | --- |
| [dsh-neko-memory-starmap](https://github.com/molonglite/dsh-neko-memory-starmap)（星图，包名 `dsh-memory-graph`） | 把本插件的 `memory.db` 读成 3D 力导向星图，界面里多一个「星图」视图；只读 | 只是看不到图 |
| [dsh-fish-diary](https://github.com/molonglite/dsh-fish-diary)（日记） | 我自己的本子：`diary` 工具 + 每天固定时间问一句要不要写 | 做梦时不会有【最近日记】那一段 |
| [dsh-mood-core](https://github.com/molonglite/dsh-mood-core)（心情） | 给我一本此刻的心情账（档位词），可以当写「当时心情」的**旁证** | 情绪照样能写——我在场时自己就知道那会儿是什么感觉，只是少一个可参考的档位词 |

关于情绪的边界，说清楚：**「当时心情」靠的是在场判断，不是靠插件。** 插件读得到，就顺手把档位词一起落下来；读不到就只写自己判断的那句，不编、不硬凑。所以心情插件换掉、卸掉，记忆里的情绪也不会断。

- **日记的位置可配**：dream 的 topic 轮会读 `%DSH_HOME%/fish-diary/entries.json`（日记插件的默认位置）。日记放在别处，填 `dream.diaryFile` 指过去即可；留空且文件不存在就跳过，不报错。
- **星图的库位置可配**：它默认从本插件的窗口索引里找最近在写的库；要指到别的库，给它配 `dbPath`（绝对路径）或 `workspace`。
- **心情的来源可配（1.2.1）**：检索端的「同向优先」默认读 `%DSH_HOME%/mood-core/state.json`。换了别的心情插件，填 `moodStateFile`（设置页或 `settings.yaml`，绝对路径）指过去即可。文件两种形状都认：① `{"mood":"down","strength":2}`（`strength` 可省，按 2）；② mood-core 自己的 `{"当前":"down","分数":{"down":35}}`（分数 0–40，<14 淡、<27 中、其余浓）。**不配也不会坏**：读不到只是少了这一层排序，检索照常跑——但它是静默退化，别以为记忆坏了。

## 🔌 兼容性

支持 **dsh 0.1.5**（含最新的 `0.1.5-rc.1`），同时向下兼容旧版本——升级 dsh 不需要改本插件，也不需要改任何配置。

插件不写死版本号，而是运行时探测宿主能力，因此新旧版走各自正确的分支。已实测两代：`0.1.5-rc.1` 上首次注入、记忆工具调用、客户端渲染全部正常；`0.1.1-rc.2` 上行为与历史版本完全一致。

## ⚙️ 配置

所有字段均可选（profile patch 或 `cordis.patch.yml`）。**也可以不手编文件**：DSH 设置页里有本插件的「猫猫记忆」标签页（与「通用」「模型」平级），下面这些项全部图形化可改、字段级保存、可单项恢复默认（恢复默认 = 回到插件出厂默认，不受 patch 基线影响）；保存后热重载/重启 neko-memory 插件生效。

```yaml
- id: neko-memory
  name: 'neko-memory'
  config:
    enabled: true          # 总开关
    projectDir: '.neko-memory' # 记忆目录（相对工作区）
    promptLang: 'zh'       # ⚠️ 首次使用建议显式配置（见下方说明）
    hitTopK: 2             # 每条用户消息关键词命中的条目数上限
    dream:
      enabled: true
      idleMinutes: 180     # 窗口空闲 ≥180 分钟（3 小时）允许 dream
```

**完整字段、类型与默认值见 [docs/配置参考.md](docs/配置参考.md)**，含 `titleMax` / `autoMigrate` / `homeDir` / `disabledWorkspaces` / `backup` / `delegate` 等全部配置项。

> ⚠️ **`promptLang` 首次使用建议显式配置。** 它决定注入/反思/dream 文案与工具描述的语言，同时影响模型写记忆条目用的语言——关键词按条目语言提取。内置 `zh` / `en` / `pt-br` 三套语言包。配置值就是 `src/prompts/` 的子目录名，**逐字匹配**：填一个不存在的名字（例如 `pt`）不会报错，而是静默落回中文包。详见 [docs/配置参考.md](docs/配置参考.md)。

### 界面语言

插件界面文案跟随 DSH 的「设置 → 通用 → 语言」（内置中文 / English / Português (Brasil)），与 `promptLang` 是两层、互不影响。详见 [docs/配置参考.md](docs/配置参考.md)。

## 🧠 工作原理

```
第一条用户消息（首轮）         第二条起的每条消息                空闲≥3h 且非峰时
┌────────────────────┐        ┌────────────────────┐        ┌──────────────────────┐
│ ===== 长期记忆 ===== │        │ 可能相关的记忆，仅供  │        │ 按窗口 dream：        │
│ 【关于你】(soul)     │        │ 参考：keywords 命中   │        │ 三轮（含项目总结）      │
│ 【关于user】         │        │ top-2（全局+当前     │        │ 七层+提取过的，       │
│ 【设计原则】(rules)   │        │ project 锚定）      │        │ updated_at 以 T 封存  │
│ 【记忆导引】          │        └────────────────────┘        └──────────────────────┘
└────────────────────┘        已见 id 按会话记录
独立 plugin snapshot        (sessions/<id>.json)
↓ 原样 user prompt          压缩信号 → 释放已见
 每会话只注入一次，
 首轮不做命中
```

### 工具

| 工具 | 用途 |
|---|---|
| `memory_remember` | 写入一条记忆（必填 content/project/keywords/importance，自动去重合并） |
| `memory_search` | 关键词检索（BM25 × 近期权重，支持 level/project/status/days 过滤） |
| `memory_project` | 取回某项目的完整注入段落（**project 参数必填**） |
| `memory_find_similar` | 查重与冲突检测 |
| `memory_read` | 按 id 读取单条完整元数据 |
| `memory_update` | 修正 status / importance / goal / keywords |
| `memory_tree` | 查看分类树，按 path 找记忆枝 |
| `memory_audit` | 分类体检：未分类 / 层枝冲突 / 只挂顶层 / 关键词太少 |
| `memory_dedup` | 整库查重（默认只报告，`apply:true` 才合并归档） |
| `memory_recall` | 翻本场会话原文（逐字原话，不占记忆库） |
| `memory_dream` | 手动触发本窗口的记忆整理 |
| `memory_home` | 查看 / 切换全局数据目录 |

另有 `/dream` 命令：在输入框敲 `/dream` 立即手动唤起本窗口的记忆整理，不受峰时抑制。

**参数、返回与副作用见 [docs/工具参考.md](docs/工具参考.md)**（含 `memory_project` 的项目锚定副作用与 `memory_home` 的三个预设目录标记）。

## 🛠 开发

```sh
npm install
npm run build          # esbuild 打包 → lib/index.js（自包含）
npm run test           # 66 项：52 项逻辑 + 10 项 path + 4 项 tree-path
```

esbuild 是本包的 devDependency（`npm run build` / `prepare` 会调用它）；`@deepseek-ai/schemastery` 由宿主 profile 提供，打成 external，不进产物。

## 📚 文档

| 想了解 | 看这里 |
| --- | --- |
| 七个工具的参数、返回与副作用 | [docs/工具参考.md](docs/工具参考.md) |
| 全部配置项、类型与默认值 | [docs/配置参考.md](docs/配置参考.md) |
| 为什么这样设计（缓存、命中、dream、踩过的坑） | [docs/设计说明.md](docs/设计说明.md) |
| 装不上、检索不准、报错怎么读 | [docs/常见问题.md](docs/常见问题.md) |
| 版本变更历史 | [CHANGELOG.md](CHANGELOG.md) |
| 加 prompt 语言包 | [lib/prompts/README.md](lib/prompts/README.md) |

## 未来的计划
    以后应该会引进RAG向量库，不过我现在跟我家鱼才1000多条记忆，到时候再说吧()
    孩子们我dsh更新0.3.0后还能用诶
## 🙏 致谢

感谢每一位贡献者让 neko-memory 越来越好：

- **[daveycodez](https://github.com/daveycodez)** — 英文语言包与英文分词（[PR #6](https://github.com/Phant0Meow/dsh-meow-memory/pull/6)，v0.22.0 发布）
- **[chenmzh](https://github.com/chenmzh)** — 记忆注入改为独立 plugin snapshot 消息，根治会话标题污染（[PR #10](https://github.com/Phant0Meow/dsh-meow-memory/pull/10)）
- **[cuddly-guacamole](https://github.com/cuddly-guacamole)** — dsh 0.1.2-alpha.4 双版本 Session events 兼容（[PR #11](https://github.com/Phant0Meow/dsh-meow-memory/pull/11)）
- **[coutogilson](https://github.com/coutogilson)** — 巴西葡语 prompt 语言包（`src/prompts/pt-br/`）与跟随 DSH 语言设置的界面文案层

## 📄 License

MIT —— 见 [LICENSE](LICENSE)。
