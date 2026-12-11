# neko-memory 工具文案（键值行：`- key: value`，首个半角冒号+空格为分隔符，value 原样保留；行首两格缩进为续行。### 标题仅供阅读，解析时忽略。
# 键约定：<tool>.description / <tool>.param.<name> / <tool>.out.<path>。缺键会 throw，新增键须同步 src/tools.ts。）

### memory_remember

- memory_remember.description: 把一条值得跨会话记住的信息写入当前工作区记忆库（SQLite、按 level 分表）。content/project/keywords（8-13 个）/importance 必填，缺失报错。level：soul=AI 自身；user=用户基本信息与偏好；project=项目（子类 overview/structure/decisions/quotes/ops/todo）；rules=设计原则与行为准则（全局填"全局"且 importance≥2 会全量注入首轮）；fact=原子事实（≤60 字）；lesson=经验教训（被纠正的一定记这里）；topic=话题（建议填 goal）。铁律：项目设计思路/决策理由要保留用户原话措辞，不转述。与已有条目高度重复会自动合并，成功后返回确认，无需重复调用。写下的新决定如果推翻了旧条，顺手用 memory_update 把旧条标 stale（或被新条 supersede），不然旧的会一直算「长期有效」、被关联带出来当还作数。
- memory_remember.param.content: 要记住的内容，一条一件事，信息多就拆。fact/lesson ≤60 字，topic ≤300 字。三条硬要求：①原话优先——关键句尽量逐字保留（引号里那句必须能在最近对话逐字找到，否则写「大意是」）；②金额、汇率、天数、次数、型号、版本号、路径、约好的时间写具体数字；③结尾补 src: session-<id前8位>#m<编号>，翻不到不写不编；④心情不进 keywords/ask、也不改 BM25 分数，但会单独存进情绪记忆：判断得出心情时优先用 emotion 参数给方向和深浅（{mood,strength}，比从正文猜准）；没给 emotion 才从正文末尾「〔心情：…〕」抽，旧写法照认。带心情的条目必须手写 keywords，别让自动提取把情绪词带进索引。情绪是过程不是形容词：写「现在回头看，那会儿该是松了口气」，别写「我当时松了口气」。
- memory_remember.param.level: 记忆层级，默认 fact。
- memory_remember.param.project: 必填。项目名（level=project 时必须具体）；全局信息填"全局"；多项目用英文逗号，如"dsh,femo"。
- memory_remember.param.subcategory: project 子类：overview 目标概述/structure 项目结构/decisions 技术决策/quotes 用户原话/ops 部署与数据/todo 进行中。
- memory_remember.param.goal: 话题目标句（level=topic 建议填）。
- memory_remember.param.importance: 重要性，数字即可不设上限；软引导 1-4：4=致命红线/健康安全，3=用户强调/全局适用，2=抽象总结，1=琐碎。
- memory_remember.param.corrected: 是否为用户纠正的内容（level=lesson 时）。
- memory_remember.param.keywords: 手动指定关键词（反思/dream 轮要 8-13 个内容词；不传则自动 bigram 提取）。
- memory_remember.param.ask: 问句形态：这条记忆「人会怎么问」，1~3 句换行分隔。正文是陈述句、提问是疑问句，词对不上是漏召回主因；等于多一份检索索引，很短，别复述整条。
- memory_remember.out.keywords: 实际存储的关键词（自动提取；合并后为最新值）。
- memory_remember.out.project: 实际归属项目（若有）。

### memory_search

- memory_search.description: 在当前工作区记忆库检索（BM25 × 近期权重）。query 必填不能空——想浏览项目全貌用 memory_project。默认 top 10：前 5 条按相关度（不排除已注入/已检索的）+ 后 5 条绕开已注入/已检索的补齐；默认范围 fact+lesson+topic+rules。返回按相关度取 top-k 后按记忆时间戳重排（旧→新，便于判断发展与冲突）。
- memory_search.param.query: 检索关键词/句子（必填，不能为空）。
- memory_search.param.level: 限定层级，逗号多选：fact/lesson/topic/rules/project/soul/user（默认 fact,lesson,topic,rules）。
- memory_search.param.project: 按项目名过滤（逗号多选，OR；"全局"/未标记天然包含）。
- memory_search.param.path: 只在这条分类枝里搜（前缀闭包，含子枝）。
- memory_search.param.status: 按状态过滤（active/candidate/contested/stale/archived/superseded/rejected/all；默认 active，todo 类 stale 视为已完成参与；all=不过滤）。
- memory_search.param.days: 只看最近 N 天创建的条目（按创建时间）。
- memory_search.param.k: 返回条数上限。
- memory_search.param.content_max: 每条内容截断长度，0=全文。
- memory_search.param.explain: 可解释检索（默认关）。true 时每条命中附分项得分（bm25 关键词分、importance、recencyWeight、status），用于排查没召回/乱召回，不改排序。
- memory_search.out.note: 冲突提示。
- memory_search.out.hits.id: 完整记忆 id（可传给 memory_read/memory_update/memory_find_similar）。
- memory_search.out.hits.keywords: 记忆关键词列表。
- memory_search.out.hits.project: 项目归属；""=未标记。
- memory_search.out.hits.updated_at: 记忆时间戳（最后更新时间，毫秒）。
- memory_search.out.hits.explain: bm25 关键词原始分。

### memory_find_similar

- memory_find_similar.description: 按记忆 id 找内容相似的条目（bigram 余弦）——查重、找冲突、判断是否已有近似记录。只检索其他会话建立的，本会话已见的自动排除。
- memory_find_similar.param.id: 基准记忆 id（完整 id 或前 12 位）。
- memory_find_similar.param.k: 返回条数。
- memory_find_similar.param.content_max: 每条内容截断长度，0=全文。
- memory_find_similar.out.hits.similarity: 余弦相似度 0-1，越高越接近。

### memory_read

- memory_read.description: 读取某条记忆的完整内容（含 title/keywords/importance/状态等元数据）。
- memory_read.param.id: 记忆 id。

### memory_update

- memory_update.description: 更新某条记忆（内容/重要性/状态/项目归属/目标句/关键词/有效期/证据等）。status 七态：active / stale（完结：todo 完成、话题达成 → 视为 done）/ archived（删除：过时作废/重复）/ candidate（还没实锤，可参考别当真）/ contested（有争议，支持和推翻的证据都有）/ superseded（被另一条接管，配合 superseded_by）/ rejected（这条本身是错的）。
- memory_update.param.id: 记忆 id。
- memory_update.param.content: 新内容（topic 重写：起因经过发展结果 ≤300 字）。
- memory_update.param.status: 新状态。
- memory_update.param.importance: 新重要性（1-4，同 remember）。
- memory_update.param.goal: 新目标句（topic）。
- memory_update.param.project: 新项目名；全局填"全局"；多项目英文逗号；传空字符串=清空归属。
- memory_update.param.keywords: 新关键词（不传或空数组=不更新）。
- memory_update.param.ask: 补/改问句形态；传空字符串清空。
- memory_update.param.valid_until: 这条记忆到什么时候不再作数（"2026-12-31"/"月底前"/"3天后"）；传空字符串=恢复长期有效。过期后不注入、不检索，数据留着。跟 due_at 不是一回事——due_at 是这事什么时候到期，valid_until 是这条记忆本身什么时候不再是事实（例如"主人最近在省钱"过了俩月就不该当真）。
- memory_update.param.valid_from: 这条从什么时候算数；只在补录旧事时用。
- memory_update.param.superseded_by: 被哪条接管（那条的 id）；配 status=superseded 用。旧条留着，指向新条。
- memory_update.param.evidence: 支持或推翻这条的原文/出处，一行一条（最多 5 行）。推翻的证据才是状态该变的理由。

### memory_project

- memory_project.description: 取回某个项目的记忆段落。默认给**摘要视图**（每组条数 + 最近 2 条的一行摘要，省 token）；要全部正文传 full:true。project 必填，不传报错。问项目设计历史/技术决策/用户原话/进度时用。全文组内按时间旧→新；todo 输出「已完成：」（最近 5 条）+「To do list：」；每条带完整 id、最后更新时间与原文。
- memory_project.param.project: 项目名（会话开头记忆导引里列出的）。
- memory_project.param.full: 传 true 取全部正文；不传只给摘要。
- memory_project.out.text: 按子标签分组的项目记忆段落（纯文本）。

### memory_tree

- memory_tree.description: 查看记忆分类树：每条枝下多少条（只算 active，不含已删）。找东西前先看树再用 memory_search 带 path；别凭印象造新枝，先看有没有相近的。
- memory_tree.param.includeArchived: 是否把 archived 也算进计数，默认不算。
- memory_tree.param.path: 只看某一支（前缀闭包，含子枝）。不传=整棵树。
- memory_tree.out.text: 树形文本（缩进表示层级，括号里是条数）；末尾单列「未分类：N 条」。

### memory_audit

- memory_audit.description: 记忆分类体检 + 使用计数（只读）：列出没分类的、层枝明显对不上的、只挂顶层没细分的、关键词太少的，以及「注入过 5 次以上却一次没被引用」的（字面撞上才算，是下限）。每天第一次整理会自动提醒；平时用它核对后按 id 用 memory_update 改 path 或关键词。只报机器能判死的问题，不评价内容。
- memory_audit.out.text: 体检清单（每条带完整 36 位 id、当前枝、原因、内容开头），末尾附使用计数与「常注入却没用过」清单。

### memory_dedup

- memory_dedup.description: 整库查重：内容高度相似的条目分组列出，确认后合并（留新的、旧的标 archived、关键词取并集）。默认只报告，apply=true 才合并。整库查重先用它，个别可疑的再用 memory_find_similar。
- memory_dedup.param.level: 只查某一层（fact/lesson/topic/rules/project），不填查全部。
- memory_dedup.param.threshold: 相似度阈值（0.5~1），默认 0.92；调低多报、调高更保守。
- memory_dedup.param.apply: 默认 false 只报告；true 才真的合并归档。
- memory_dedup.param.limit: 最多报几组，默认 30。
- memory_dedup.out.text: 分组清单（id、相似度、内容开头）或合并结果。


### memory_recall

- memory_recall.description: 翻这一场会话的原文（不是记忆库）：给关键词，在最近被写过的会话日志里找命中句，返回带轮次的短片段（命中句前后各一句、最多 3 段、总长 ≤800 字）。上下文压缩掉、想不起原话时用；记忆库存结论，这里给逐字原句。
- memory_recall.param.query: 要找的词或短句，用实词（人名、地名、型号、数字），别用「嗯」「这样」这类空词。
- memory_recall.param.k: 要几段，默认 3，最大 5。
- memory_recall.out.text: 命中片段；没命中就直说「会话原文里没找到」。



### memory_dream

- memory_dream.description: 立即为本窗口安排一次记忆整理（dream）：把本窗口建立/提取的记忆逐轮交给主 agent 整理封存（第 1 轮原子记忆 project/fact/lesson/rules/soul/user，第 2 轮 topic，第 3 轮项目总结——仅当涉及具体项目时）。窗口空闲 3 小时以上会自动触发（北京时间峰时 9-12 点/14-18 点及各自前 15 分钟不触发），此工具用于手动触发。

### memory_home

- memory_home.description: 查看/切换 neko-memory 的全局数据目录（日志、窗口账本等实例级数据；记忆库本体在每个工作区、不受影响）。不带参数=返回当前目录与三个预设；切换会把旧目录整体搬过去（同盘移动、跨盘复制且旧目录保留不删，需提醒用户确认后手删）；多个 dsh 实例共享同一目录时要一起改。用户想把记忆数据/日志挪出 C 盘或换目录时用。结果写在 $DSH_HOME/storages/neko-memory-home.json，跨重启生效。
- memory_home.param.target: 目标位置：default=用户主目录（默认）、dsh-storage=DSH 根目录 storages 下、plugin-root=插件根目录下；或绝对路径。不传=只看不改。
- memory_home.out.note: 当前或新目录、搬移文件数、旧目录处置提示。
