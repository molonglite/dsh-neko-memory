# 变更记录

## 1.3.1 — 2026-12-22

### 暂停原话块自动清理，给证据回填留出时间

- 原本 `turn/end` 每 6 小时调一次 `pruneChunks(45)`：2027-01-05 前后起 2026-11 的 chunks 会被永久删掉，而现有 fact/lesson 几乎都没写 evidence，删了就再也补不回「哪句话立了这条结论」。
- 改为 `pruneChunks(3650)`（实为不清理）。原话块约 90 万字符/5400 块，全留也才几 MB；等 evidence（摘句 + 出处）在写入/巩固时自动落库后，再恢复短保留期。
- 新增 `scripts/archive-evidence.mjs`：用 `VACUUM INTO` 给库拍一致快照，并把全部 chunks 导出成 JSONL；本次已归档到 `D:\鱼梓记忆库\证据归档\`。

## 1.3.0 — 2026-12-19

### 回忆重构候选（dream 的 topic 轮）

主人看了「小鱼记忆系统预告」的回忆重构截图后拍板：「形成现在的结论好像挺好的感觉，要不要弄一个，不然每次你都得靠旧结论」。

- `src/dream/messages.ts` 新增 `读重构候选(db, T)`：近 14 天写/改过的 active 新条（fact/lesson/topic）和库里更早、内容相近的旧结论配成对（`findSimilar` 相似度 ≥ 0.45，最多 12 对），附在 dream 的 topic 轮材料后面。
- 附「反刍保真闸门」：先 `memory_read` 看全文/改动史再用 `memory_recall` 翻原话核对；没原文证据不动；确实推翻了才温和改写（旧正文自动留进改动史）；另立新条就把旧条标 `superseded`、`superseded_by` 指过去；证据一半一半标 `contested`；`soul`/`user`/`rules` 只列建议不自动覆盖。

### 记忆清晰度（只给经历型 topic）

主人：「不是所有记忆都会因为时间的久远而只记得大概」「一旦被想起了就加强一次，清晰度下降越慢」。

- `src/search/score.ts` 新增 `记忆清晰度()` / `清晰度文字()`：只对 `topic` 计算（fact/lesson/rules/user/soul/project 返回 null，事实和准则不淡）。
- 基础半衰期 90 天（从 `updated_at` 与 `last_accessed_at` 较近者算起；主人：30 天太短，延到 90）；每被想起一次（`hit_count`，封顶计 8 次）半衰期 × 1.375（最长 360 天）；`bumpHit` 会刷新 `last_accessed_at` = 想起即再巩固。
- `memory_read` 渲染多一行 `清晰度：清晰 / 有点模糊 / 只剩大概（百分比）`；原文不丢，淡了还能靠 `memory_recall` / `memory_search(chunks)` 翻原话，对错由回忆重构闸门校准。

### 测试

`tests/local.test.mts` 新增回忆重构候选 2 项、记忆清晰度 3 项；共 70 项通过。

## 1.2.5 — 2026-12-13

### `backup.enabled` 默认值说岔了

schema 和 `resolveConfig` 都按「默认开」走（库在工作区里，误删恢复不了，默认保护），但 `CONFIG_DEFAULTS` 写的是 `false`，四份文档跟着写 `false`，提示词又说「可以在设置页开启」——设置页显示和实际行为对不上。

统一成默认开：`src/defaults.ts`、`docs/配置参考.md`、`docs/configuration-reference.md`、`docs/常见问题.md`、`docs/troubleshooting.md`、`first-create-notice.md`（zh/en/pt-br）一起改。

顺带补文档：`docs/工具参考.md` 从七个工具补到实际十三个，`docs/本地增强.md` 加「1.x 系列」一节。

## 1.2.4 — 2026-12-12

### 分类体检不再天天误报

`memory_audit` 之前会把「插件/环境技术事实挂在 `自我/技术` 下」当成分类错——一天报几十条，把真问题盖住。现在这两类不当错报：

- `自我/技术`、`自我/本机`、`自我/插件`：允许放 fact / project（这类是「我自己身上的东西」，跟 `技术/本机` 的机器通用事分开）。
- `自己应该改的`：允许只挂顶层。这枝天生就是一层扁的教训短句，再按事件细分反而难找。

体检结果从「57 条分类可疑 + 32 条枝太浅」降到 0。改的全是体检规则，记忆内容一条没动。

## 1.2.3 — 2026-12-12

### 示例称谓换成自己的
测试和文档里举的例子用的是插件作者自己的角色名，别人装上去读着别扭。这一版统一换成「肥鱼」；代码行为没有任何变化，和 1.2.2 完全一致。

## 1.2.2 — 2026-12-12

### 换了心情插件也有心情：`moodStateFile`
「同向优先」默认读 `%DSH_HOME%/mood-core/state.json`，等于只认一家。换了别的心情插件，排序那层会**静默消失**——检索照常跑，但没人知道它已经不带心情了。

现在多一个设置项 `moodStateFile`（空 = 原来的 mood-core 位置）：填绝对路径指过去即可，文件形状认两种——
- `{"mood":"down","strength":2}`：结构化，`strength` 可省，按 2
- `{"当前":"down","分数":{"down":35}}`：mood-core 自己的，分数 0–40 换算成 1/2/3

读不到仍然返回 null、检索照常（降级行为没变）。README 中英都写了，测试 65 项。

## 1.2.1 — 2026-12-12

### 当时的心情，读得到也注入得到
1.2.0 把心情存成了一列，但那列只在检索排序里偷偷用：`memory_read` 读回来看不到，自动召回的记忆也不带。数据在，看不见，等于没有。

现在两处都露出来，格式是「专注（比较）」：
- `memory_read` 多一行「当时心情：…」
- 自动注入的条目，行尾多一段「〔当时：…〕」

老条目的正文末尾那种自由句子（「松了口气」）原样显示，超过 12 字截断，别占满一行。心情仍然不进关键词、不进 BM25 分数——它只是给人看的那一行。测试 64 项。

## 1.2.0 — 2026-12-11

### 情绪记忆：一条记忆带着写它时的心情
以前「心情」只写在正文末尾的「〔心情：…〕」里，检索时只能当普通文字看。现在 `memory_remember` / `memory_update` 多一个可选参数 `emotion: {mood, strength}`，`strength` 1–3；落库是独立一列，存成 `down:2` 这种紧凑串，方向和深浅都在。

没给 `emotion` 就走老路：从正文末尾抽。抽出来的强度算未知，排在已知的后面。

`memory_search` 里同向的条目排前面，同向里按强度差排。BM25 分数、关键词、自动索引一概不动——心情只是排序的第二把尺子。`lib/prompts/zh/tools.md` 同步教了怎么填。

### 修：搜索打分跟着文档顺序走
`src/search/search.ts` 的单字兜底那一路在循环里 `Math.max(...raw)` 取基准：边加边取，基准随循环越变越大，排名就跟着 docs 顺序飘，同时还是 O(N²)。改成循环外算一次。加了「打乱顺序分数不变」的回归测试，测试 63 项。

### 版本为什么跳 minor
新增可选参数、老调用一个不改照样跑；排序变了但没有破坏性变更。所以是 `1.2.0`。

## 1.1.0 — 2026-12-08

### 记忆演化：有效期 / 接管者 / 证据
一条记忆以前只有「什么时候记的」和「动不动」。但「主人最近在省钱」这种话过了俩月就不该再当真，「主人喜欢咖啡」却可以一直有效——两者在库里长得一模一样，只能靠时间戳猜。

七层表各加四列（老库打开时自动 `ALTER TABLE` 补，不迁移数据）：
- `valid_from` / `valid_until`：这条记忆本身的有效期。跟 `due_at` 不是一回事——`due_at` 是这事什么时候到期，`valid_until` 是这条记忆什么时候不再是事实。过期后不注入、不参与检索，行和改动史都还在。
- `superseded_by`：被哪条接管。旧条留着并指向新条，「两条打架信新的」从此是显式声明，不再是猜时间戳。
- `evidence`：支持或推翻这条的原文/出处，一行一条。

状态从三态扩到七态：`active` / `stale` / `archived` 之外加了 `candidate`（没实锤）/ `contested`（有争议）/ `superseded`（被接管）/ `rejected`（本身错了）。候选池收 `active + candidate + contested`，后两个能被搜到但不被当真；`superseded`/`rejected` 不参与。

`memory_update` 加对应四个入参（`valid_until` 认 `2026-12-31` 和 `月底前`/`3天后`），`memory_read` 回显有效期、接管者、证据；改动史的动作细分到 `supersede`/`reject`/`contest`。

来源：Mnemosyne 的 Memory Bank 数据契约（`canyueY/mnemosyne-memory-bank` 的 3.3/4.2/4.3/4.4）。只搬了字段语义，没搬它的独立 Evidence 表、Observation 层和 Entity/Relation 图——那套是换整个架构，现有库不值当。测试 64 项（新增 5 项覆盖过期过滤、接管、候选池、老库补列）。

### 顺带修：`memory_read` 读带改动史的条目仍会崩
1.0.1 修的是渲染那层的 `const旧` 语法，但 `edits` 数组的 output schema 一直没声明 `before` 字段——返回体里有、schema 里没有，DSH 校验直接判 `"value.edits[0].before" is not a declared property (additionalProperties: false)`，整次调用失败。补上声明即可。

### 顺带修：`memory_recall` 一调就报 `会话缓存 is not defined`
`src/tools/recall.ts` 第 70 行起读写模块级缓存 `会话缓存`，但这个变量只声明在 `src/tools/audit.ts:104`，既没 `export` 也没导入——在那个文件里用等于凭空喊一个名字。esbuild 只做语法转换不做类型检查，编得过；ESM 严格模式下运行时读到未声明的名字直接 `ReferenceError`，整个翻原话的功能断掉（`memory_search` / `memory_read` 不受影响）。补上模块级声明即可，两个文件各存一份缓存，各管各的文件。

### 版本为什么跳 minor
表结构加列、状态枚举扩态、工具加参数——都是新增能力；老库打开自动补列，旧调用一个参数不改照样跑，没有破坏性变更。所以是 `1.1.0`，不是 `1.0.2`。

## 1.0.1 — 2026-12-08

两条都是真机踩出来的。

### memory_read 读带改动史的条目必崩
`src/tools/read.ts:91` 写成 `const旧 = ...`（少一个空格），JS 把它当成标识符而不是变量，执行到就 `ReferenceError: const旧 is not defined`，整个工具 render 失败。只有带改动史（`edits`）的条目会走到那行，所以平时读没事、一读被改过的就炸。加回空格。

### dreamed-sessions / skip-dreams 冷启动后一直 503
`src/index.ts` 注册路由时取一次 `connection` 服务；它可能晚于插件就绪，取到 `undefined` 就被闭包永久绑住，之后每条请求都走鉴权闸的「服务不可用 → 503」。改成请求时现取——冷启动晚到也能自愈，不用加重试（同一处的 webServer 原本就有 1s×20 次重试，这里是同一类启动竞态）。

## 1.0.0 — 2026-12-05

功能线收拢，定 1.0.0。

### 跨工作区检索叠加（工作区各自写各自的库）
`primary.json` 记一个主库（第一次有货的工作区）；`hitQuery` 与 `memory_search` 的候选中会再叠上主库的 active 条目。各工作区的库仍然各写各的，不做合并——小镇、网校那些碎事不会污染主库的候选池。主库登记有防呆：`fact`/`lesson` 都是 0 的空库不配当主库（上线当天就被测试的临时工作区抢过一次）。

### 到期归档挪进 dream
原来只在 `memory_audit` 里顺手跑；现在 `startWindowDream` 每次整理时也会归档过期条目（`fact`/`lesson`、`importance<=1`、最后活动早于 180 天、仍是 active → `stale`），归档条数写进 dream 日志。

## 0.2.0 — 2026-12-01

### 改名与旧数据迁移（2026-12）

发布名与插件内部标识统一为 **neko-memory**：导出名、设置命名空间、`/neko-memory/*` 路由、日志前缀、工作区库目录（`.neko-memory/`）、全局家（`storages/neko-memory/`）、家指针（`neko-memory-home.json`）全部换名，代码、测试和发布文件里不再出现旧品牌字样（仅 README / LICENSE 保留 MIT 要求的上游出处）。

旧数据**只复制、不删除**：
- 工作区 `.dsh-meow/memory.db`（含 `-wal`/`-shm` 和 `sessions/`）→ 首次打开该工作区时复制到 `.neko-memory/`；
- 旧全局指针 → 旧全局家复制到 `storages/neko-memory/`，并写新指针；
- 信任名单随全局家一起复制；迁移来的库自动登记为可信（`legacy-migrated`）。

源码结构同时重排：工具拆到 `src/tools/`，dream 拆到 `src/dream/`（messages / run / time / sweep），配置、会话、日志、HTTP、窗口索引拆到 `src/core/`；`src/tools.ts`、`src/dream.ts` 保留为 barrel，外部导入面不变。

星图（`dsh-memory-graph`）兼容读新旧库目录与新旧窗口索引；日记（`dsh-fish-diary`）改为原子写、坏文件拒绝覆盖。

### 实体路（检索）

`抽实体()`：从提问里抽出数字串（≥3 位）、版本号（`0.2.2-rc.5`）、日期、BV 号、英文专名。命中的条按命中比例给 raw 加分（默认权重 0.8，全中翻倍），并且**算作硬词**——原来「没有稀有词条就不算命中」的门槛会被这条绕过。

为什么加：809 题里漏掉的大头是「措辞完全不重合」的题。其中一类是数字与专名——问「那次花了多少」和记忆里的「663 鲸币」没有一个共同词条，但 663 一模一样。

注入链（`keywordHitScore`）和 `memory_search`（`search`）两条路都接上了。权重和最短数字长度放 `src/tuning.ts`（`实体权重` / `实体数字最短`）。

### 周回顾（dream）

topic 轮多给一段【这一周】：最近七天新增或改过的记忆（层 / 项目 / 标题，最多 40 条）。提示词要求顺手维护一条「这一周」的 topic，把七天里最要紧的几条线压成 300 字。

为什么加：topic 只够装一件正在发展的事，一周里十几件事没地方放；长期脉络得有一层专门承载。

### 其他

- 测试：实体路 2 项 + 周回顾 1 项，共 51 项全过。
- `tests/local.test.mts` 里的示例路径换成通用路径。

## 0.1.0 — 2026-12-01

首个以 `neko-memory` 名义发布的版本。内容是 [`Phant0Meow/dsh-meow-memory`](https://github.com/Phant0Meow/dsh-meow-memory) `0.32.0-fork` 的同一份代码，只做了发布层面的调整：

- **包名改为 `neko-memory`**：npm 上 `meow-memory` 属于上游原作者，同名会撞车。0.1.0 时只改包名，插件内部标识（导出名、设置命名空间、路由、日志前缀）仍沿用旧名，保证已装用户零迁移；**从 0.2.0 起内部标识统一改成 neko**，旧数据按上面的迁移规则自动复制。
- `cordis.patch.yml` 的 `name` 指向新包名；0.2.0 起 `id` 也改为 `neko-memory`（与模块导出一致），旧版装过的 profile 需要按 0.2.0 的迁移说明切换一次。
- 文档里的安装命令、手动安装路径、配置示例同步到新名；备份示例路径从作者本机路径换成通用示例。
- 测试里的示例工作区路径换成通用路径。

### 继承自 `0.32.0-fork`（相对上游 0.31）

工作区记忆库信任门、写入期凭据脱敏、改动历史（审计）、分类树与分类体检、记忆库自动备份（日滚动 + 周独立）、问句形态（ask）、原话块（chunks）、数据库连接自愈。逐条说明见 [docs/本地增强.md](docs/本地增强.md)。

### 许可

MIT。上游版权行见 [LICENSE](LICENSE)。
