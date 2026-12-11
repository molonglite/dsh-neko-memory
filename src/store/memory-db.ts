/** neko-memory - db/memory-db (split 2026-12). */

import { randomUUID } from 'node:crypto'
import { newId } from './schema.js'
import { cpSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fillTemplate, getPromptLang, keyedValue } from '../prompt-loader.js'
import { registerCreatedWorkspace, trustWorkspace } from '../trust.js'
import { Level, Status, LEVELS, ProjectSubcategory, projectList, MemoryRow, MemoryPatch, SCHEMAS } from './schema.js'

export class MemoryDb {
  private db: DatabaseSync
  private readonly path: string

  constructor(path: string) {
    this.path = path
    mkdirSync(dirname(path), { recursive: true })
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA journal_mode = WAL')
    // 多实例共享同一 memory.db 是设计内场景（dream.ts 跨实例注释、claimCheckGate）。
    // node:sqlite 默认 busy_timeout=0：写锁冲突 0ms 直接抛 "database is locked"（2026-09-10
    // 实测探针）。WAL 下自旋等待 5s，绝大多数瞬时争用直接消失；超时仍抛由上层兜底。
    this.db.exec('PRAGMA busy_timeout = 5000')
    for (const level of LEVELS) this.db.exec(SCHEMAS[level])
    this.db.exec(`CREATE TABLE IF NOT EXISTS dream_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_at INTEGER NOT NULL,
      summary TEXT,
      changes TEXT,
      note TEXT
    )`)
    this.db.exec(`CREATE TABLE IF NOT EXISTS windows (
      session_id TEXT PRIMARY KEY,
      workspace TEXT,
      last_event_time INTEGER,
      last_dream_time INTEGER,
      dream_owner TEXT,
      dream_started_at INTEGER,
      dream_progress_at INTEGER,
      dream_group_idx INTEGER,
      dream_T INTEGER
    )`)
    this.db.exec(`CREATE TABLE IF NOT EXISTS dream_meta (
      key TEXT PRIMARY KEY,
      value INTEGER
    )`)
    this.db.exec(`CREATE TABLE IF NOT EXISTS dream_skip (
      session_id TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      skip_dream INTEGER NOT NULL DEFAULT 1,
      skip_inject INTEGER NOT NULL DEFAULT 0,
      skip_write INTEGER NOT NULL DEFAULT 0
    )`)
    // 改动历史（本地增强）：每条记忆的编辑史单独一张表——记 remember/merge/update/
    // archive/stale 与发生时的会话。上游 0.33.1 用 editHistory_infoFrom 列存「场景-动作-
    // 会话-turn」紧凑串；这里改成独立表：能按记忆 id 直接查、不动七层表结构（老库零迁移，
    // CREATE IF NOT EXISTS 即可），也不依赖会话事件流的坐标。
    this.db.exec(`CREATE TABLE IF NOT EXISTS memory_edits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      memory_id TEXT NOT NULL,
      level TEXT NOT NULL,
      action TEXT NOT NULL,
      session TEXT,
      at INTEGER NOT NULL,
      before TEXT
    )`)
    // 2026-12-07：旧正文留底。remember 合并 / update 会整段覆盖 content，主人才发现「旧记忆
    // 直接被新记忆盖住」——盖掉的细节以前只能翻会话原文。这一列存被替换前的那段，旧库补列，
    // 已经有这列会抛 duplicate，吞掉即可（不改七层表结构、不迁移数据）。
    try { this.db.exec('ALTER TABLE memory_edits ADD COLUMN before TEXT') } catch { /* 已有 */ }
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_memory_edits_mid ON memory_edits(memory_id)')
    // 原话块（2026-11-24）：把「压成记忆之前的那段原文」按轮存下来，检索命中后能回看原话。
    // 记忆是路标、原文才是路本身（BV1Nyx764E5W）；每轮一行，seq_from/seq_to 指向会话日志里的
    // 事件 seq，用来把命中块扩回完整轮次。只存这一库自己工作区的会话，跨库不混。
    this.db.exec(`CREATE TABLE IF NOT EXISTS chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session TEXT NOT NULL,
      seq_from INTEGER NOT NULL,
      seq_to INTEGER NOT NULL,
      text TEXT NOT NULL,
      at INTEGER NOT NULL
    )`)
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_chunks_session ON chunks(session)')
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_chunks_seq ON chunks(session, seq_from)')
    // 使用计数（2026-11-24，反馈回路的下限版）：一条记忆「被注入过几次」和「我的回话里
    // 真撞上它几次」。注入后，用我当轮回复的实词去撞它的标题/关键词——撞上就算用上了。
    // 只给下限估计（换了说法就漏记），但足够回答「哪些条常驻注入却从没被用」。
    this.db.exec(`CREATE TABLE IF NOT EXISTS memory_usage (
      memory_id TEXT PRIMARY KEY,
      level TEXT NOT NULL,
      injected INTEGER NOT NULL DEFAULT 0,
      used INTEGER NOT NULL DEFAULT 0,
      first_at INTEGER NOT NULL,
      last_at INTEGER NOT NULL
    )`)
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_memory_usage_used ON memory_usage(used, injected)')
    this.upgrade()
  }

  /** 写一段原话块（同一会话同一 seq 区间已存在就跳过，防重复回填）。 */
  addChunk(session: string, seqFrom: number, seqTo: number, text: string, at: number): boolean {
    const 有 = this.p('SELECT id FROM chunks WHERE session = ? AND seq_from = ? AND seq_to = ? LIMIT 1').get(session, seqFrom, seqTo)
    if (有) return false
    this.p('INSERT INTO chunks (session, seq_from, seq_to, text, at) VALUES (?, ?, ?, ?, ?)').run(session, seqFrom, seqTo, text, at)
    return true
  }

  /** 取某个会话已有的最大 seq_to（增量回填用：从它往后接着读）。 */
  lastChunkSeq(session: string): number {
    const r = this.p('SELECT MAX(seq_to) AS m FROM chunks WHERE session = ?').get(session) as Record<string, unknown> | undefined
    const m = Number(r?.m ?? 0)
    return Number.isFinite(m) ? m : 0
  }

  /** 取全部块（检索用；可选只取某个会话或排除某个会话）。 */
  listChunks(opts: { session?: string; excludeSession?: string; limit?: number } = {}): Array<{ id: number; session: string; seqFrom: number; seqTo: number; text: string; at: number }> {
    const where: string[] = []
    const args: unknown[] = []
    if (opts.session) {
      where.push('session = ?')
      args.push(opts.session)
    }
    if (opts.excludeSession) {
      where.push('session <> ?')
      args.push(opts.excludeSession)
    }
    const sql = `SELECT id, session, seq_from, seq_to, text, at FROM chunks${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY at DESC LIMIT ?`
    const rows = this.p(sql).all(...args, opts.limit ?? 5000) as Array<Record<string, unknown>>
    return rows.map((r) => ({
      id: Number(r.id),
      session: String(r.session),
      seqFrom: Number(r.seq_from),
      seqTo: Number(r.seq_to),
      text: String(r.text),
      at: Number(r.at),
    }))
  }

  /** 删掉过老的块（>days 天），防库无限长。 */
  pruneChunks(days = 30): number {
    const 线 = Date.now() - days * 86400_000
    const r = this.p('DELETE FROM chunks WHERE at < ?').run(线) as { changes?: number }
    return Number(r?.changes ?? 0)
  }

  /** 注入计数 +1（每次真把这条写进上下文时调用）。 */
  logInjected(level: Level, memoryId: string, at = Date.now()): void {
    this.p(`INSERT INTO memory_usage (memory_id, level, injected, used, first_at, last_at)
      VALUES (?, ?, 1, 0, ?, ?)
      ON CONFLICT(memory_id) DO UPDATE SET injected = injected + 1, last_at = excluded.last_at`).run(memoryId, level, at, at)
  }

  /** 使用计数 +1（我当轮回复里撞上了它的标题/关键词）。 */
  logUsed(level: Level, memoryId: string, at = Date.now()): void {
    this.p(`INSERT INTO memory_usage (memory_id, level, injected, used, first_at, last_at)
      VALUES (?, ?, 1, 1, ?, ?)
      ON CONFLICT(memory_id) DO UPDATE SET used = used + 1, last_at = excluded.last_at`).run(memoryId, level, at, at)
  }

  /** 某条记忆的注入/使用次数。 */
  usageOf(memoryId: string): { injected: number; used: number; first_at: number; last_at: number } | null {
    const r = this.p('SELECT injected, used, first_at, last_at FROM memory_usage WHERE memory_id = ?').get(memoryId) as Record<string, unknown> | undefined
    if (!r) return null
    return { injected: Number(r.injected ?? 0), used: Number(r.used ?? 0), first_at: Number(r.first_at ?? 0), last_at: Number(r.last_at ?? 0) }
  }

  /** 常驻注入却从没被用过（injected >= minInjected 且 used = 0）：体检用。 */
  neverUsed(minInjected = 5, limit = 40): Array<{ id: string; level: Level; injected: number; last_at: number }> {
    const rows = this.p('SELECT memory_id, level, injected, last_at FROM memory_usage WHERE used = 0 AND injected >= ? ORDER BY injected DESC LIMIT ?')
      .all(minInjected, limit) as Array<Record<string, unknown>>
    return rows.map((r) => ({ id: String(r.memory_id), level: String(r.level) as Level, injected: Number(r.injected ?? 0), last_at: Number(r.last_at ?? 0) }))
  }

  /** 使用统计总览：有多少条被用过、被用得最多的前几条。 */
  usageSummary(): { tracked: number; used: number; top: Array<{ id: string; level: Level; injected: number; used: number }> } {
    const t = this.p('SELECT COUNT(*) AS n, SUM(CASE WHEN used > 0 THEN 1 ELSE 0 END) AS u FROM memory_usage').get() as Record<string, unknown> | undefined
    const rows = this.p('SELECT memory_id, level, injected, used FROM memory_usage WHERE used > 0 ORDER BY used DESC LIMIT 10').all() as Array<Record<string, unknown>>
    return {
      tracked: Number(t?.n ?? 0),
      used: Number(t?.u ?? 0),
      top: rows.map((r) => ({ id: String(r.memory_id), level: String(r.level) as Level, injected: Number(r.injected ?? 0), used: Number(r.used ?? 0) })),
    }
  }

  /** 记一条改动（工具层每次真落库后调用；无变化不记）。 */
  logEdit(level: Level, memoryId: string, action: string, session: string | null, before?: string | null): void {
    this.p('INSERT INTO memory_edits (memory_id, level, action, session, at, before) VALUES (?, ?, ?, ?, ?, ?)').run(
      memoryId,
      level,
      action,
      session,
      Date.now(),
      before ?? null,
    )
  }

  /** 取某条记忆的改动历史（新→旧，带覆盖前的旧正文）。 */
  editsOf(memoryId: string, limit = 10): Array<{ action: string; session: string | null; at: number; before?: string | null }> {
    const rows = this.p('SELECT action, session, at, before FROM memory_edits WHERE memory_id = ? ORDER BY at DESC, id DESC LIMIT ?').all(memoryId, limit) as Array<Record<string, unknown>>
    return rows.map((r) => ({
      action: String(r.action),
      session: r.session == null ? null : String(r.session),
      at: Number(r.at),
      ...(r.before == null ? {} : { before: String(r.before) }),
    }))
  }

  /** #104：node:sqlite 的连接在长会话 / WAL 反复增长 / 被外部 checkpoint 之后可能进入
   *  不可用状态（此后每条语句抛 "disk I/O error"），而库文件本身完好（integrity_check
   *  ok、外部进程可写）——重启即恢复说明只需重建连接。运行时语句一律经此包装：命中
   *  瞬时失效（disk I/O / locked / not open）就重连一次并重放本条语句。
   *  prepare 放在 try 内：连接已死时 prepare 本身就会抛，同样走重连。 */
  private p(sql: string): { run: (...args: unknown[]) => unknown; get: (...args: unknown[]) => unknown; all: (...args: unknown[]) => unknown } {
    const exec = (m: 'run' | 'get' | 'all', args: unknown[]): unknown => {
      try {
        return this.db.prepare(sql)[m](...args)
      } catch (e) {
        const msg = String((e as Error)?.message ?? e)
        if (!/disk I\/O|database is locked|not open/i.test(msg)) throw e
        try {
          this.db.close()
        } catch {
          /* 死连接关闭失败不阻塞重连 */
        }
        this.db = new DatabaseSync(this.path)
        this.db.exec('PRAGMA journal_mode = WAL')
        this.db.exec('PRAGMA busy_timeout = 5000')
        return this.db.prepare(sql)[m](...args)
      }
    }
    return {
      run: (...args) => exec('run', args),
      get: (...args) => exec('get', args),
      all: (...args) => exec('all', args),
    }
  }

  /** 幂等升级：缺列补列；旧 UUID id 按 created_at 重排为时间前缀 id；
   *  v0.7.0：dream_at 列并入 updated_at（记忆时间戳=最后更新时间）后删除。 */
  private upgrade(): void {
    for (const level of LEVELS) {
      const cols = new Set(
        (this.p(`PRAGMA table_info(${level})`).all() as Array<{ name: string }>).map((c) => c.name),
      )
      if (cols.has('dream_at')) {
        // 旧库：记忆时间戳数据合并进 updated_at（取两者较新值），再删 dream_at 列。
        this.db.exec(`UPDATE ${level} SET updated_at = MAX(COALESCE(updated_at, 0), COALESCE(dream_at, 0)) WHERE dream_at IS NOT NULL`)
        this.db.exec(`ALTER TABLE ${level} DROP COLUMN dream_at`)
      }
      if (level === 'project' && !cols.has('subcategory')) {
        this.db.exec('ALTER TABLE project ADD COLUMN subcategory TEXT')
      }
      if (level === 'topic' && !cols.has('project')) {
        this.db.exec('ALTER TABLE topic ADD COLUMN project TEXT')
      }
      if (!cols.has('due_at')) {
        this.db.exec(`ALTER TABLE ${level} ADD COLUMN due_at INTEGER`)
        this.db.exec(`CREATE INDEX IF NOT EXISTS idx_${level}_due ON ${level}(due_at)`)
      }
      if (!cols.has('path')) {
        this.db.exec(`ALTER TABLE ${level} ADD COLUMN path TEXT`)
        this.db.exec(`CREATE INDEX IF NOT EXISTS idx_${level}_path ON ${level}(path)`)
      }
      if (!cols.has('ask')) {
        this.db.exec(`ALTER TABLE ${level} ADD COLUMN ask TEXT`)
      }
      // 2026-12-08：记忆演化四列（有效期/接管者/证据）。与 due_at 的区别——due_at 是
      // 「这件事什么时候到期」，valid_until 是「这条记忆本身到什么时候还作数」。
      for (const [col, ddl] of [['valid_from', 'INTEGER'], ['valid_until', 'INTEGER'], ['superseded_by', 'TEXT'], ['evidence', 'TEXT'], ['emotion', 'TEXT']] as const) {
        if (!cols.has(col)) this.db.exec(`ALTER TABLE ${level} ADD COLUMN ${col} ${ddl}`)
      }
      // 旧 UUID（不以 9 位时间前缀开头）→ 按 created_at 重写 id
      const legacy = this.p(`SELECT id FROM ${level}`).all() as Array<{ id: string }>
      for (const { id } of legacy) {
        if (/^[0-9a-z]{9}-/.test(id)) continue
        const created = (this.p(`SELECT created_at FROM ${level} WHERE id = ?`).get(id) as { created_at: number }).created_at
        this.p(`UPDATE ${level} SET id = ? WHERE id = ?`).run(newId(created), id)
      }
    }
    // windows 表：v0.10.0 起用租约（dream_owner/progress_at/...）替代 dream_pending 布尔。
    // 老库补列；老「dream_pending=1」迁移为「过期租约」——下个检查周期按租约过期补收尾。
    const wCols = new Set(
      (this.p('PRAGMA table_info(windows)').all() as Array<{ name: string }>).map((c) => c.name),
    )
    for (const [col, ddl] of [
      ['dream_owner', 'TEXT'],
      ['dream_started_at', 'INTEGER'],
      ['dream_progress_at', 'INTEGER'],
      ['dream_group_idx', 'INTEGER'],
      ['dream_T', 'INTEGER'],
    ] as const) {
      if (!wCols.has(col)) this.db.exec(`ALTER TABLE windows ADD COLUMN ${col} ${ddl}`)
    }
    if (wCols.has('dream_pending')) {
      this.db.exec(`UPDATE windows SET dream_owner = 'legacy-pending', dream_started_at = 0, dream_progress_at = 0, dream_group_idx = 0, dream_T = last_event_time WHERE dream_pending = 1 AND dream_owner IS NULL`)
    }
    // dream_skip 表：v0.30.0 起升级为「记忆参与门控」（issue #38）——原有「跳过 dream」
    // 语义显式化为 skip_dream 列，新增 skip_inject / skip_write。老库补列：存量行的
    // 语义就是「跳过 dream」（旧行仅在该语义下产生），skip_dream 补默认 1 正确。
    const sCols = new Set(
      (this.p('PRAGMA table_info(dream_skip)').all() as Array<{ name: string }>).map((c) => c.name),
    )
    for (const [col, ddl] of [
      ['skip_dream', 'INTEGER NOT NULL DEFAULT 1'],
      ['skip_inject', 'INTEGER NOT NULL DEFAULT 0'],
      ['skip_write', 'INTEGER NOT NULL DEFAULT 0'],
    ] as const) {
      if (!sCols.has(col)) this.db.exec(`ALTER TABLE dream_skip ADD COLUMN ${col} ${ddl}`)
    }
  }

  /** 新库（memories 全空）判定：迁移只在库刚创建时执行一次。 */
  isFresh(): boolean {
    const row = this.p('SELECT COUNT(*) AS n FROM soul').get() as { n: number }
    return row.n === 0
  }

  /** VACUUM INTO 一致性快照到目标路径（#37 可选备份；目标已存在会抛，调用方先轮转）。
   *  WAL 下安全：快照含 WAL 内容，读连接一致性由 SQLite 保证。 */
  vacuumInto(target: string): void {
    this.db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`)
  }

  insert(row: { level: Level; content: string } & Partial<MemoryRow>): MemoryRow {
    const now = Date.now()
    const full: MemoryRow = {
      id: row.id ?? newId(now),
      level: row.level,
      title: row.title ?? null,
      content: row.content,
      importance: row.importance ?? 1,
      keywords: row.keywords ?? [],
      status: row.status ?? 'active',
      corrected: row.corrected ?? 0,
      project: row.project ?? null,
      subcategory: row.subcategory ?? null,
      goal: row.goal ?? null,
      source_session: row.source_session ?? null,
      hit_count: row.hit_count ?? 0,
      created_at: row.created_at ?? now,
      updated_at: row.updated_at ?? now,
      last_accessed_at: row.last_accessed_at ?? null,
      due_at: row.due_at ?? null,
      path: row.path ?? null,
      ask: row.ask ?? null,
      valid_from: row.valid_from ?? null,
      valid_until: row.valid_until ?? null,
      superseded_by: row.superseded_by ?? null,
      evidence: row.evidence ?? null,
      emotion: row.emotion ?? null,
    }
    this.db
      .prepare(
        `INSERT INTO ${full.level} (id, title, content, importance, keywords, status, source_session, hit_count, created_at, updated_at, last_accessed_at, due_at, path, ask
          ${full.level === 'project' ? ', project, subcategory' : ''}
          ${full.level === 'fact' || full.level === 'lesson' || full.level === 'rules' ? ', project' : ''}
          ${full.level === 'lesson' ? ', corrected' : ''}
          ${full.level === 'topic' ? ', goal, project' : ''}
          , valid_from, valid_until, superseded_by, evidence, emotion
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
          ${full.level === 'project' ? ', ?, ?' : ''}
          ${full.level === 'fact' || full.level === 'lesson' || full.level === 'rules' ? ', ?' : ''}
          ${full.level === 'lesson' ? ', ?' : ''}
          ${full.level === 'topic' ? ', ?, ?' : ''}
          , ?, ?, ?, ?, ?
        )`,
      )
      .run(
        full.id,
        full.title,
        full.content,
        full.importance,
        JSON.stringify(full.keywords),
        full.status,
        full.source_session,
        full.hit_count,
        full.created_at,
        full.updated_at,
        full.last_accessed_at,
        full.due_at,
        full.path,
        full.ask,
        ...(full.level === 'project' ? [full.project ?? '', full.subcategory] : []),
        ...(full.level === 'fact' || full.level === 'lesson' || full.level === 'rules' ? [full.project] : []),
        ...(full.level === 'lesson' ? [full.corrected] : []),
        ...(full.level === 'topic' ? [full.goal, full.project] : []),
        full.valid_from,
        full.valid_until,
        full.superseded_by,
        full.evidence,
        full.emotion,
      )
    return full
  }

  /** 跨表定位（UUID 全局唯一，扫描全部表）。id 支持 8 位前缀匹配
   *  （快照/检索结果给的是截断 id；前缀碰撞时取第一个）。 */
  findById(id: string): { row: MemoryRow; level: Level } | undefined {
    const prefix = id.length < 36
    for (const level of LEVELS) {
      const sql = prefix ? `SELECT * FROM ${level} WHERE id LIKE ?` : `SELECT * FROM ${level} WHERE id = ?`
      const r = this.p(sql).get(prefix ? `${id}%` : id) as Record<string, unknown> | undefined
      if (r) return { row: this.fromRow(level, r), level }
    }
    return undefined
  }

  /** 短 id 全量解析（#62）：返回全部前缀命中（跨表）。findById 首条语义只配只读展示；
   *  写路径必须走这里做歧义拒绝——findById 首条 + 拿解析出的全 id 去 update，会绕过
   *  update 内部的 LIKE 歧义守卫，静默改错条目。 */
  findByIdAll(id: string): Array<{ row: MemoryRow; level: Level }> {
    const prefix = id.length < 36
    const out: Array<{ row: MemoryRow; level: Level }> = []
    for (const level of LEVELS) {
      const sql = prefix ? `SELECT * FROM ${level} WHERE id LIKE ?` : `SELECT * FROM ${level} WHERE id = ?`
      const rows = this.p(sql).all(prefix ? `${id}%` : id) as Record<string, unknown>[]
      for (const r of rows) out.push({ row: this.fromRow(level, r), level })
    }
    return out
  }

  update(level: Level, id: string, patch: MemoryPatch): boolean {
    const sets: string[] = []
    const args: unknown[] = []
    const push = (col: string, val: unknown) => {
      sets.push(`${col} = ?`)
      args.push(val)
    }
    if (patch.content !== undefined) push('content', patch.content)
    if (patch.title !== undefined) push('title', patch.title)
    if (patch.importance !== undefined) push('importance', patch.importance)
    if (patch.keywords !== undefined) push('keywords', JSON.stringify(patch.keywords))
    if (patch.status !== undefined) push('status', patch.status)
    if (patch.corrected !== undefined && level === 'lesson') push('corrected', patch.corrected)
    if (patch.project !== undefined && (level === 'project' || level === 'fact' || level === 'lesson' || level === 'rules')) {
      push('project', patch.project)
    }
    if (patch.subcategory !== undefined && level === 'project') push('subcategory', patch.subcategory)
    if (patch.goal !== undefined && level === 'topic') push('goal', patch.goal)
    if (patch.project !== undefined && level === 'topic') push('project', patch.project)
    if (patch.due_at !== undefined) push('due_at', patch.due_at)
    if (patch.path !== undefined) push('path', patch.path)
    if (patch.ask !== undefined) push('ask', patch.ask)
    if (patch.valid_from !== undefined) push('valid_from', patch.valid_from)
    if (patch.valid_until !== undefined) push('valid_until', patch.valid_until)
    if (patch.superseded_by !== undefined) push('superseded_by', patch.superseded_by)
    if (patch.evidence !== undefined) push('evidence', patch.evidence)
    if (patch.emotion !== undefined) push('emotion', patch.emotion)
    if (sets.length === 0) return false
    push('updated_at', Date.now()) // 记忆时间戳 = 最后更新时间（任何 update 都刷新）
    // 短 id = 模型截断输出（findById/update 共享的前缀匹配语义）。前缀 LIKE 可能命中
    // 多行——歧义更新会静默改掉一批无关注记（#23 复盘顺带加固）：先解析，唯一命中
    // 升级为全 id 精确更新（语义不变，不再走 LIKE），多行命中拒绝（warn 留痕），
    // 零命中与旧行为一致返回 false。
    let targetId = id
    if (id.length < 36) {
      const matches = this.p(`SELECT id FROM ${level} WHERE id LIKE ?`).all(`${id}%`) as Array<{ id: string }>
      if (matches.length > 1) {
        console.warn(`[neko-memory] update 拒绝歧义短 id：${level} 前缀 "${id}" 命中 ${matches.length} 行，请用完整 id`)
        return false
      }
      if (matches.length === 0) return false
      targetId = matches[0].id
    }
    const res = this.p(`UPDATE ${level} SET ${sets.join(', ')} WHERE id = ?`).run(...args, targetId)
    return res.changes > 0
  }

  /** 分类树统计：按 level + path + status 分组计数（memory_tree 和每天的分类体检都靠它）。
   *  path 为空的行 path 返回 null，供调用方算「未分类」。 */
  pathStats(): Array<{ level: Level; path: string | null; status: Status; n: number }> {
    const out: Array<{ level: Level; path: string | null; status: Status; n: number }> = []
    for (const level of LEVELS) {
      const rows = this.p(
        `SELECT path AS p, status AS s, COUNT(*) AS n FROM ${level} GROUP BY path, status`,
      ).all() as Array<{ p: string | null; s: string; n: number }>
      for (const r of rows) {
        out.push({
          level,
          path: typeof r.p === 'string' && r.p ? r.p : null,
          status: String(r.s) as Status,
          n: Number(r.n),
        })
      }
    }
    return out
  }

  list(level: Level, opts: { status?: Status; project?: string } = {}): MemoryRow[] {
    const where: string[] = []
    const args: unknown[] = []
    if (opts.status) {
      where.push('status = ?')
      args.push(opts.status)
    }
    if (opts.project !== undefined && (level === 'project' || level === 'fact' || level === 'lesson' || level === 'rules')) {
      where.push('project = ?')
      args.push(opts.project)
    }
    const sql = `SELECT * FROM ${level}${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC`
    const rows = this.p(sql).all(...args) as Record<string, unknown>[]
    return rows.map((r) => this.fromRow(level, r))
  }

  /** 全部 active 条目（dream / 注入用），按 level 分组。 */
  allActive(): Record<Level, MemoryRow[]> {
    const out = {} as Record<Level, MemoryRow[]>
    for (const level of LEVELS) out[level] = this.list(level, { status: 'active' })
    return out
  }

  /** 可检索条目：active/candidate/contested + project.subcategory='todo' 的 stale（视为 done 参与检索）。
   *  （用户拍板：todo 过时=finish 可检索，其他类别过时不检索。）
   *  2026-12-08：候选人/有争议也进候选池（会被标出来，但不被当真）；有效期过了的不参与。 */
  listSearchable(level: Level): MemoryRow[] {
    const now = Date.now()
    const 未过期 = 'valid_until IS NULL OR valid_until > ?'
    const active = (
      this.p(`SELECT * FROM ${level} WHERE status IN ('active', 'candidate', 'contested') AND (${未过期}) ORDER BY created_at DESC`).all(now) as Record<string, unknown>[]
    ).map((r) => this.fromRow(level, r))
    if (level !== 'project') return active
    const todoDone = (
      this.p(`SELECT * FROM project WHERE status = 'stale' AND subcategory = 'todo' AND (${未过期})`).all(now) as Record<string, unknown>[]
    ).map((r) => this.fromRow('project', r))
    return [...active, ...todoDone]
  }

  bumpHit(level: Level, id: string): void {
    this.p(`UPDATE ${level} SET hit_count = hit_count + 1, last_accessed_at = ? WHERE id = ?`).run(
      Date.now(),
      id,
    )
  }

  count(level: Level): number {
    const row = this.p(`SELECT COUNT(*) AS n FROM ${level}`).get() as { n: number }
    return row.n
  }

  /** 全部出现过（含已过时）的项目名：project/fact/lesson/topic/rules 五表的 project 列并集
   *  （多值逗号分隔展开；全局标记不是项目，projectList 已排除）。供记忆导引列出"用户的所有 project"。 */
  listProjectNames(): string[] {
    const names = new Set<string>()
    for (const level of ['project', 'fact', 'lesson', 'topic', 'rules'] as const) {
      const rows = this.p(`SELECT project FROM ${level} WHERE project IS NOT NULL AND project != ''`).all() as Array<{ project: string }>
      for (const r of rows) for (const n of projectList(r.project)) names.add(n)
    }
    return [...names].sort((a, b) => a.localeCompare(b))
  }

  logDream(summary: string, changes: unknown, note = ''): void {
    this.db
      .prepare('INSERT INTO dream_log (run_at, summary, changes, note) VALUES (?, ?, ?, ?)')
      .run(Date.now(), summary, JSON.stringify(changes), note)
  }

  recentDream(hours: number): boolean {
    const row = this.db
      .prepare('SELECT run_at FROM dream_log ORDER BY run_at DESC LIMIT 1')
      .get() as { run_at: number } | undefined
    if (!row) return false
    return Date.now() - row.run_at < hours * 3600_000
  }

  close(): void {
    try {
      this.db.close()
    } catch {
      /* already closed */
    }
  }

  /** 子 agent / dream 用的只读快照：把一组行转成纯数据（无 db 依赖）。 */
  snapshot(level: Level, opts: { status?: Status } = {}): MemoryRow[] {
    return this.list(level, opts)
  }

  // ── windows 窗口表（dream 判定：跨重启持久化） ───────────────────────────

  touchWindow(sessionId: string, workspace: string, eventTime: number): void {
    this.db
      .prepare(`INSERT INTO windows (session_id, workspace, last_event_time, last_dream_time) VALUES (?, ?, ?, NULL)
        ON CONFLICT(session_id) DO UPDATE SET workspace = excluded.workspace, last_event_time = MAX(last_event_time, excluded.last_event_time)`)
      .run(sessionId, workspace, eventTime)
  }

  setWindowDream(sessionId: string, time: number): void {
    this.p(`UPDATE windows SET last_dream_time = ? WHERE session_id = ?`).run(time, sessionId)
  }

  /** 原子抢占 dream 租约（跨进程/实例防重复 start）：返回 true 表示抢占成功（可 start）。
   *  条件：无租约（owner IS NULL）或租约已过期（progress_at 超 leaseMs）。owner 只用于抢占判断 + 诊断；
   *  推进/收尾按「sessionId + 租约未过期」判定，不校验 owner。 */
  claimDream(sessionId: string, owner: string, T: number, leaseMs: number): boolean {
    this.db
      .prepare(`INSERT OR IGNORE INTO windows (session_id, workspace, last_event_time, last_dream_time) VALUES (?, NULL, 0, NULL)`)
      .run(sessionId)
    const now = Date.now()
    return (
      this.db
        .prepare(
          `UPDATE windows SET dream_owner = ?, dream_started_at = ?, dream_progress_at = ?, dream_group_idx = 0, dream_T = ?
           WHERE session_id = ? AND (dream_owner IS NULL OR dream_progress_at IS NULL OR dream_progress_at <= ?)`,
        )
        .run(owner, now, now, T, sessionId, now - leaseMs).changes === 1
    )
  }

  /** dream 收尾：清租约 + 记 last_dream_time（dream 完成时刻）。 */
  finishDream(sessionId: string, time: number): void {
    this.db
      .prepare(`UPDATE windows SET dream_owner = NULL, dream_started_at = NULL, dream_progress_at = NULL, dream_group_idx = NULL, dream_T = NULL, last_dream_time = ? WHERE session_id = ?`)
      .run(time, sessionId)
    // dream 收尾（完成/中止/封存）= 本轮尝试周期结束：失败计数清零（issue #36）。
    this.clearDreamFailure(sessionId)
    this.delDreamMeta(`dreamplan:${sessionId}`) // 轮次计划快照（#69）随收尾清理
  }

  /** dream 失败释放：只清租约，**不动 last_dream_time**——窗口保持「待整理」状态，
   *  下个检查周期 windowNeedsDream 仍成立即自动重试。
   *  与 finishDream 的语义区分：finish=完成/用户中止（封存，last_dream_time=收尾时刻）；
   *  release=执行失败（网络/服务瞬态故障，非用户意愿，2026-09-05 教训：把失败窗口
   *  按 aborted 封存会让一次断网整夜吞掉所有窗口的 dream 且永不重试）。 */
  releaseDream(sessionId: string): void {
    this.db
      .prepare(`UPDATE windows SET dream_owner = NULL, dream_started_at = NULL, dream_progress_at = NULL, dream_group_idx = NULL, dream_T = NULL WHERE session_id = ?`)
      .run(sessionId)
    this.delDreamMeta(`dreamplan:${sessionId}`) // 失败释放：本轮计划作废，下轮重排（#69）
  }

  // ── dream 失败计数（issue #36）──────────────────────────────────────────────
  // 存 dream_meta（KV，跨实例/重启共享）：`dreamfail_c:<sid>` = 连续失败次数、
  // `dreamfail_t:<sid>` = 计数对应的整理范围 T。T 变了（窗口有新活动 → 新一轮整理
  // 范围不同）自动从 1 重计；dream 收尾（finishDream）清零。与 releaseDream 的
  // 「失败不封存、可重试」语义配套：失败只释放，连续达上限（DREAM_MAX_ATTEMPTS，
  // dream.ts）才封存止损——既不让一次故障静默吞掉整窗记忆，也不让持续性故障
  // 变成无限重试烧 token。

  /** 记一次 dream 失败，返回当前连续失败次数（同 T 累加，T 变化重计）。 */
  recordDreamFailure(sessionId: string, T: number): number {
    const prevT = this.p(`SELECT value FROM dream_meta WHERE key = ?`).get(`dreamfail_t:${sessionId}`) as { value: number | null } | undefined
    const prevC = this.p(`SELECT value FROM dream_meta WHERE key = ?`).get(`dreamfail_c:${sessionId}`) as { value: number | null } | undefined
    const count = prevT !== undefined && prevT.value === T && prevC !== undefined && typeof prevC.value === 'number' && prevC.value >= 1
      ? prevC.value + 1
      : 1
    this.db
      .prepare(`INSERT INTO dream_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .run(`dreamfail_t:${sessionId}`, T)
    this.db
      .prepare(`INSERT INTO dream_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .run(`dreamfail_c:${sessionId}`, count)
    return count
  }

  /** 清 dream 失败计数（finishDream 收尾时自动调用；一般无需手动调）。 */
  clearDreamFailure(sessionId: string): void {
    this.p(`DELETE FROM dream_meta WHERE key = ?`).run(`dreamfail_t:${sessionId}`)
    this.p(`DELETE FROM dream_meta WHERE key = ?`).run(`dreamfail_c:${sessionId}`)
  }

  /** dream_meta 通用读写（KV，跨实例/重启共享）。当前用于轮次计划快照
   *  `dreamplan:<sid>`（#69）。 */
  setDreamMeta(key: string, value: string): void {
    this.p(`INSERT INTO dream_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value)
  }

  getDreamMeta(key: string): string | undefined {
    const r = this.p(`SELECT value FROM dream_meta WHERE key = ?`).get(key) as { value: unknown } | undefined
    return typeof r?.value === 'string' ? r.value : undefined
  }

  delDreamMeta(key: string): void {
    this.p(`DELETE FROM dream_meta WHERE key = ?`).run(key)
  }

  /** 是否有进行中/未收尾的 dream（租约存在，无论是否过期）。 */
  isDreamPending(sessionId: string): boolean {
    const row = this.p(`SELECT dream_owner FROM windows WHERE session_id = ?`).get(sessionId) as
      | { dream_owner: string | null }
      | undefined
    return row?.dream_owner != null
  }

  /** 读窗口当前 dream 租约；无租约返回 null。 */
  getDreamLease(sessionId: string): { owner: string; started_at: number; progress_at: number; group_idx: number; T: number } | null {
    const row = this.db
      .prepare(`SELECT dream_owner, dream_started_at, dream_progress_at, dream_group_idx, dream_T FROM windows WHERE session_id = ?`)
      .get(sessionId) as
      | { dream_owner: string | null; dream_started_at: number | null; dream_progress_at: number | null; dream_group_idx: number | null; dream_T: number | null }
      | undefined
    if (!row || row.dream_owner == null) return null
    return {
      owner: row.dream_owner,
      started_at: row.dream_started_at ?? 0,
      progress_at: row.dream_progress_at ?? 0,
      group_idx: row.dream_group_idx ?? 0,
      T: row.dream_T ?? 0,
    }
  }

  /** CAS 推进租约：group_idx +1 并刷新心跳。多实例同收 turn-stopping 时只有一个成功。 */
  advanceDreamLease(sessionId: string, fromIdx: number, leaseMs: number): boolean {
    const now = Date.now()
    return (
      this.db
        .prepare(
          `UPDATE windows SET dream_group_idx = dream_group_idx + 1, dream_progress_at = ?
           WHERE session_id = ? AND dream_group_idx = ? AND dream_owner IS NOT NULL AND dream_progress_at > ?`,
        )
        .run(now, sessionId, fromIdx, now - leaseMs).changes === 1
    )
  }

  /** 轮内租约心跳：只刷新 progress_at，不动 group_idx（推进仍归 advanceDreamLease 的 CAS）。
   *  安全性：只 touch 梦的活跃租约——finalize/release/abort 清租约后 changes=0，
   *  调用方据此自动停表，僵尸 dream 永远不会被心跳续命。 */
  touchDreamLease(sessionId: string): boolean {
    return this.db
      .prepare(`UPDATE windows SET dream_progress_at = ? WHERE session_id = ? AND dream_owner IS NOT NULL`)
      .run(Date.now(), sessionId).changes === 1
  }

  // ── dream_skip 门控表（v0.16.0 跳过 dream → v0.30.0 升级为「记忆参与」三档门控，#38）──
  // 一行 = 一个窗口的门控状态：skip_dream（跳过整理：自动 dream + 自动反思）、
  // skip_inject（停止读入：首轮快照/命中/重注入/search/read 等读入口）、skip_write
  // （停止写入：普通轮的 remember/update；整理轮写入跟随整理档）。三档全 false 删行。

  /** 读某窗口的门控状态（无行 = 三档全开）。 */
  getMemoryScope(sessionId: string): { dream: boolean; inject: boolean; write: boolean } {
    const row = this.db
      .prepare(`SELECT skip_dream, skip_inject, skip_write FROM dream_skip WHERE session_id = ?`)
      .get(sessionId) as { skip_dream: number; skip_inject: number; skip_write: number } | undefined
    if (row === undefined) return { dream: false, inject: false, write: false }
    return { dream: row.skip_dream === 1, inject: row.skip_inject === 1, write: row.skip_write === 1 }
  }

  /** 设置某窗口某档的开关；三档全 false 时删行（表只存有门槛的窗口）。
   *  新行显式插 0（DDL 的 DEFAULT 1 只服务于老行迁移——老行语义就是 dream 跳过）。 */
  setMemoryScopeField(sessionId: string, field: 'dream' | 'inject' | 'write', value: boolean): void {
    const col = field === 'dream' ? 'skip_dream' : field === 'inject' ? 'skip_inject' : 'skip_write'
    this.db
      .prepare(`INSERT INTO dream_skip (session_id, created_at, skip_dream, skip_inject, skip_write) VALUES (?, ?, 0, 0, 0) ON CONFLICT(session_id) DO NOTHING`)
      .run(sessionId, Date.now())
    this.p(`UPDATE dream_skip SET ${col} = ? WHERE session_id = ?`).run(value ? 1 : 0, sessionId)
    const scope = this.getMemoryScope(sessionId)
    if (!scope.dream && !scope.inject && !scope.write) {
      this.p(`DELETE FROM dream_skip WHERE session_id = ?`).run(sessionId)
    }
  }

  /** 全部门控状态（client 全量对账用）。 */
  listMemoryScopes(): Array<{ session_id: string; dream: boolean; inject: boolean; write: boolean }> {
    const rows = this.db
      .prepare(`SELECT session_id, skip_dream, skip_inject, skip_write FROM dream_skip
        WHERE skip_dream = 1 OR skip_inject = 1 OR skip_write = 1`)
      .all() as Array<{ session_id: string; skip_dream: number; skip_inject: number; skip_write: number }>
    return rows.map((r) => ({ session_id: r.session_id, dream: r.skip_dream === 1, inject: r.skip_inject === 1, write: r.skip_write === 1 }))
  }

  /** 设置/清除某会话的跳过标记（v0.30.0 起委派门控表 dream 档；旧调用点/测试兼容）。 */
  setDreamSkip(sessionId: string, skip: boolean): void {
    this.setMemoryScopeField(sessionId, 'dream', skip)
  }

  /** 该会话是否被跳过自动 dream（只挡定时器自动触发；手动触发不受限）。 */
  isDreamSkipped(sessionId: string): boolean {
    return this.getMemoryScope(sessionId).dream
  }

  /** 全部被跳过的会话 id（client 全量对账用，v0.30.0 起为 dream 档子集）。 */
  listDreamSkips(): string[] {
    return this.listMemoryScopes().filter((s) => s.dream).map((s) => s.session_id)
  }

  // ── 全局检查门（dream 定时器防叠加） ─────────────────────────────────────
  // 根因：插件热重载/多实例并存时，dispose 未必清理旧 setInterval → 多个定时器
  // 叠加 → 检查频率远高于 checkMinutes，同一窗口被反复 start。检查动作本身
  // 必须幂等：DB 原子抢占"检查窗口"（minIntervalMs 内只有一个实例通过），
  // 与 startWindowDream 的 claimDream（start 幂等）+ recoverInterruptedDream
  // （中断自愈）组成三层防重复闭环。

  /** 原子抢占一次检查窗口：minIntervalMs 内只有一个调用方返回 true。 */
  claimCheckGate(minIntervalMs: number): boolean {
    this.p(`INSERT OR IGNORE INTO dream_meta (key, value) VALUES ('last_check', 0)`).run()
    const now = Date.now()
    return (
      this.db
        .prepare(`UPDATE dream_meta SET value = ? WHERE key = 'last_check' AND value <= ?`)
        .run(now, now - minIntervalMs).changes === 1
    )
  }

  getWindow(sessionId: string): { session_id: string; workspace: string; last_event_time: number; last_dream_time: number | null } | undefined {
    return this.p(`SELECT * FROM windows WHERE session_id = ?`).get(sessionId) as
      | { session_id: string; workspace: string; last_event_time: number; last_dream_time: number | null }
      | undefined
  }

  listWindows(): Array<{ session_id: string; workspace: string; last_event_time: number; last_dream_time: number | null }> {
    return this.p(`SELECT * FROM windows ORDER BY last_event_time DESC`).all() as Array<{
      session_id: string
      workspace: string
      last_event_time: number
      last_dream_time: number | null
    }>
  }

  /** 本窗口建立的全部条目 id（dream 收尾：updated_at 批量写入用）。 */
  idsBySession(sessionId: string): Array<{ level: Level; id: string }> {
    const out: Array<{ level: Level; id: string }> = []
    for (const level of LEVELS) {
      const rows = this.p(`SELECT id FROM ${level} WHERE source_session = ?`).all(sessionId) as Array<{ id: string }>
      for (const r of rows) out.push({ level, id: r.id })
    }
    return out
  }

  /** 批量写记忆时间戳（dream 收尾：本窗口条目 updated_at = 窗口最后对话时间 T；
   *   MAX 防止覆盖 T 之后的 memory_update 刷新）。 */
  stampDream(sessionId: string, time: number): number {
    let n = 0
    for (const { level, id } of this.idsBySession(sessionId)) {
      n += this.p(`UPDATE ${level} SET updated_at = MAX(updated_at, ?) WHERE id = ?`).run(time, id).changes
    }
    return n
  }

  private fromRow(level: Level, r: Record<string, unknown>): MemoryRow {
    let keywords: string[] = []
    try {
      keywords = JSON.parse(String(r.keywords ?? '[]'))
    } catch {
      keywords = []
    }
    return {
      id: String(r.id),
      level,
      title: r.title == null ? null : String(r.title),
      content: String(r.content),
      importance: Number(r.importance ?? 1),
      keywords,
      status: String(r.status) as Status,
      corrected: Number(r.corrected ?? 0),
      project: r.project == null ? null : String(r.project),
      subcategory: r.subcategory == null ? null : (String(r.subcategory) as ProjectSubcategory),
      goal: r.goal == null ? null : String(r.goal),
      source_session: r.source_session == null ? null : String(r.source_session),
      hit_count: Number(r.hit_count ?? 0),
      created_at: Number(r.created_at),
      updated_at: Number(r.updated_at),
      last_accessed_at: r.last_accessed_at == null ? null : Number(r.last_accessed_at),
      due_at: r.due_at == null ? null : Number(r.due_at),
      path: typeof r.path === 'string' && r.path ? r.path : null,
      ask: typeof r.ask === 'string' && r.ask ? r.ask : null,
      valid_from: r.valid_from == null ? null : Number(r.valid_from),
      valid_until: r.valid_until == null ? null : Number(r.valid_until),
      superseded_by: typeof r.superseded_by === 'string' && r.superseded_by ? r.superseded_by : null,
      evidence: typeof r.evidence === 'string' && r.evidence ? r.evidence : null,
      emotion: typeof r.emotion === 'string' && r.emotion ? r.emotion : null,
    }
  }
}

// ── 按工作区缓存（插件无全局 cwd；DB 按会话 cwd 懒打开） ─────────────────────

