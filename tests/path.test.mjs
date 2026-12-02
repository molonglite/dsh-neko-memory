// tests/path.test.mts
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as join4 } from "node:path";
import assert from "node:assert/strict";
import { DatabaseSync as DatabaseSync2 } from "node:sqlite";

// src/db.ts
import { randomUUID } from "node:crypto";
import { existsSync as existsSync3, mkdirSync as mkdirSync2, renameSync as renameSync2, statSync } from "node:fs";
import { dirname as dirname3, join as join3 } from "node:path";
import { DatabaseSync } from "node:sqlite";

// src/prompt-loader.ts
import { existsSync as existsSync2, readFileSync as readFileSync2 } from "node:fs";
import { join as join2, dirname as dirname2 } from "node:path";
import { fileURLToPath } from "node:url";

// src/home-dir.ts
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
var DEFAULT_HOME_DIR = join(homedir(), ".neko-memory");
function envHomeDir() {
  const v = process.env.NEKO_MEMORY_HOME?.trim();
  if (v === void 0 || v === "") return void 0;
  const r = resolve(v);
  if (r === dirname(r) || r === resolve(homedir())) return void 0;
  return r;
}
function homePointerFile() {
  return join(dshHomeDir(), "storages", "neko-memory-home.json");
}
function readHomePointer() {
  try {
    const parsed = JSON.parse(readFileSync(homePointerFile(), "utf8"));
    if (typeof parsed.homeDir !== "string") return void 0;
    const r = resolve(parsed.homeDir.trim());
    if (!isAbsolute(r) || r === dirname(r) || r === resolve(homedir()) || !existsSync(r)) return void 0;
    return r;
  } catch {
    return void 0;
  }
}
function fallbackHomeDir() {
  return envHomeDir() ?? readHomePointer() ?? DEFAULT_HOME_DIR;
}
var active = fallbackHomeDir();
function activeHomeDir() {
  return active;
}
function dshHomeDir() {
  return process.env.DSH_HOME || join(homedir(), ".dsh");
}

// src/prompt-loader.ts
var PROMPTS_DIR = join2(dirname2(fileURLToPath(import.meta.url)), "prompts");
function overrideDir() {
  return join2(activeHomeDir(), "prompts");
}
var DEFAULT_LANG = "zh";
var currentLang = DEFAULT_LANG;
function getPromptLang() {
  return currentLang;
}
function readSlotFile(slot, lang) {
  const read = (p) => readFileSync2(p, "utf8").replace(/\s+$/, "").replace(/\\_/g, "_");
  const override = join2(overrideDir(), lang, `${slot}.md`);
  if (existsSync2(override)) return read(override);
  if (lang !== DEFAULT_LANG) {
    const primary = join2(PROMPTS_DIR, lang, `${slot}.md`);
    if (existsSync2(primary)) return read(primary);
  }
  return read(join2(PROMPTS_DIR, DEFAULT_LANG, `${slot}.md`));
}
function fillTemplate(text, params = {}) {
  let out = text;
  for (const [k, v] of Object.entries(params)) out = out.replaceAll(`{${k}}`, () => v);
  return out;
}
function parseKeyValueText(text) {
  const map = /* @__PURE__ */ new Map();
  let cur = null;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+$/, "");
    if (line.startsWith("- ")) {
      const sep = line.indexOf(": ");
      if (sep > 2) {
        cur = line.slice(2, sep);
        map.set(cur, line.slice(sep + 2));
        continue;
      }
    }
    if (cur !== null && line.startsWith("  ") && line.trim().length > 0) {
      map.set(cur, `${map.get(cur)}
${line.trimStart()}`);
    }
  }
  return map;
}
function keyedValue(slot, key, lang = getPromptLang()) {
  const v = resolveKeyedText(slot, lang).get(key);
  if (v === void 0) throw new Error(`[neko-memory] prompt \u6587\u6848\u7F3A\u5931\uFF1A${slot}.md \u7684 "${key}"`);
  return v;
}
function resolveKeyedText(slot, lang = getPromptLang()) {
  return parseKeyValueText(readSlotFile(slot, lang));
}

// src/db.ts
var LEVELS = ["soul", "user", "project", "fact", "lesson", "topic", "rules"];
var lbl = (key, params) => fillTemplate(keyedValue("labels", key), params);
var GLOBAL_PROJECT_CANON = "\u5168\u5C40";
var markerCache = null;
function globalProjectMarker() {
  const lang = getPromptLang();
  if (markerCache !== null && markerCache.lang === lang) return markerCache.marker;
  let marker;
  try {
    marker = lbl("project.global");
  } catch {
    marker = GLOBAL_PROJECT_CANON;
  }
  markerCache = { lang, marker };
  return marker;
}
var GLOBAL_PROJECT_CANON_EN = "global";
function isGlobalProject(field) {
  if (field === null) return false;
  const trimmed = field.trim();
  if (trimmed === GLOBAL_PROJECT_CANON) return true;
  if (trimmed.toLowerCase() === GLOBAL_PROJECT_CANON_EN) return true;
  return trimmed.toLowerCase() === globalProjectMarker().toLowerCase();
}
function projectList(field) {
  if (!field || isGlobalProject(field)) return [];
  return field.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
}
function normalizePath(raw) {
  if (typeof raw !== "string") return null;
  const parts = raw.trim().replace(/\\/g, "/").split("/").map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  return parts.slice(0, 4).join("/");
}
function newId(now = Date.now()) {
  const t = now.toString(36).padStart(9, "0");
  return t + "-" + randomUUID().replace(/-/g, "").slice(0, 26);
}
var COMMON_COLS = `
  id TEXT PRIMARY KEY,
  title TEXT,
  content TEXT NOT NULL,
  importance INTEGER NOT NULL DEFAULT 1,
  keywords TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',
  source_session TEXT,
  hit_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_accessed_at INTEGER,
  due_at INTEGER,
  path TEXT
`;
var SCHEMAS = {
  soul: `CREATE TABLE IF NOT EXISTS soul (${COMMON_COLS})`,
  user: `CREATE TABLE IF NOT EXISTS user (${COMMON_COLS})`,
  project: `CREATE TABLE IF NOT EXISTS project (${COMMON_COLS},
    project TEXT NOT NULL,
    subcategory TEXT)`,
  fact: `CREATE TABLE IF NOT EXISTS fact (${COMMON_COLS},
    project TEXT)`,
  lesson: `CREATE TABLE IF NOT EXISTS lesson (${COMMON_COLS},
    corrected INTEGER NOT NULL DEFAULT 0,
    project TEXT)`,
  topic: `CREATE TABLE IF NOT EXISTS topic (${COMMON_COLS},
    goal TEXT,
    project TEXT)`,
  rules: `CREATE TABLE IF NOT EXISTS rules (${COMMON_COLS},
    project TEXT)`
  // project 可空：null=全局准则（高 importance 全量注入），非空=项目特定（memory_project 注入）
};
var MemoryDb = class {
  db;
  path;
  constructor(path) {
    this.path = path;
    mkdirSync2(dirname3(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec("PRAGMA busy_timeout = 5000");
    for (const level of LEVELS) this.db.exec(SCHEMAS[level]);
    this.db.exec(`CREATE TABLE IF NOT EXISTS dream_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_at INTEGER NOT NULL,
      summary TEXT,
      changes TEXT,
      note TEXT
    )`);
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
    )`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS dream_meta (
      key TEXT PRIMARY KEY,
      value INTEGER
    )`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS dream_skip (
      session_id TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      skip_dream INTEGER NOT NULL DEFAULT 1,
      skip_inject INTEGER NOT NULL DEFAULT 0,
      skip_write INTEGER NOT NULL DEFAULT 0
    )`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS memory_edits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      memory_id TEXT NOT NULL,
      level TEXT NOT NULL,
      action TEXT NOT NULL,
      session TEXT,
      at INTEGER NOT NULL
    )`);
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_memory_edits_mid ON memory_edits(memory_id)");
    this.upgrade();
  }
  /** 记一条改动（工具层每次真落库后调用；无变化不记）。 */
  logEdit(level, memoryId, action, session) {
    this.p("INSERT INTO memory_edits (memory_id, level, action, session, at) VALUES (?, ?, ?, ?, ?)").run(
      memoryId,
      level,
      action,
      session,
      Date.now()
    );
  }
  /** 取某条记忆的改动历史（新→旧）。 */
  editsOf(memoryId, limit = 10) {
    const rows = this.p("SELECT action, session, at FROM memory_edits WHERE memory_id = ? ORDER BY at DESC, id DESC LIMIT ?").all(memoryId, limit);
    return rows.map((r) => ({
      action: String(r.action),
      session: r.session == null ? null : String(r.session),
      at: Number(r.at)
    }));
  }
  /** #104：node:sqlite 的连接在长会话 / WAL 反复增长 / 被外部 checkpoint 之后可能进入
   *  不可用状态（此后每条语句抛 "disk I/O error"），而库文件本身完好（integrity_check
   *  ok、外部进程可写）——重启即恢复说明只需重建连接。运行时语句一律经此包装：命中
   *  瞬时失效（disk I/O / locked / not open）就重连一次并重放本条语句。
   *  prepare 放在 try 内：连接已死时 prepare 本身就会抛，同样走重连。 */
  p(sql) {
    const exec = (m, args) => {
      try {
        return this.db.prepare(sql)[m](...args);
      } catch (e) {
        const msg = String(e?.message ?? e);
        if (!/disk I\/O|database is locked|not open/i.test(msg)) throw e;
        try {
          this.db.close();
        } catch {
        }
        this.db = new DatabaseSync(this.path);
        this.db.exec("PRAGMA journal_mode = WAL");
        this.db.exec("PRAGMA busy_timeout = 5000");
        return this.db.prepare(sql)[m](...args);
      }
    };
    return {
      run: (...args) => exec("run", args),
      get: (...args) => exec("get", args),
      all: (...args) => exec("all", args)
    };
  }
  /** 幂等升级：缺列补列；旧 UUID id 按 created_at 重排为时间前缀 id；
   *  v0.7.0：dream_at 列并入 updated_at（记忆时间戳=最后更新时间）后删除。 */
  upgrade() {
    for (const level of LEVELS) {
      const cols = new Set(
        this.p(`PRAGMA table_info(${level})`).all().map((c) => c.name)
      );
      if (cols.has("dream_at")) {
        this.db.exec(`UPDATE ${level} SET updated_at = MAX(COALESCE(updated_at, 0), COALESCE(dream_at, 0)) WHERE dream_at IS NOT NULL`);
        this.db.exec(`ALTER TABLE ${level} DROP COLUMN dream_at`);
      }
      if (level === "project" && !cols.has("subcategory")) {
        this.db.exec("ALTER TABLE project ADD COLUMN subcategory TEXT");
      }
      if (level === "topic" && !cols.has("project")) {
        this.db.exec("ALTER TABLE topic ADD COLUMN project TEXT");
      }
      if (!cols.has("due_at")) {
        this.db.exec(`ALTER TABLE ${level} ADD COLUMN due_at INTEGER`);
        this.db.exec(`CREATE INDEX IF NOT EXISTS idx_${level}_due ON ${level}(due_at)`);
      }
      if (!cols.has("path")) {
        this.db.exec(`ALTER TABLE ${level} ADD COLUMN path TEXT`);
        this.db.exec(`CREATE INDEX IF NOT EXISTS idx_${level}_path ON ${level}(path)`);
      }
      const legacy = this.p(`SELECT id FROM ${level}`).all();
      for (const { id } of legacy) {
        if (/^[0-9a-z]{9}-/.test(id)) continue;
        const created = this.p(`SELECT created_at FROM ${level} WHERE id = ?`).get(id).created_at;
        this.p(`UPDATE ${level} SET id = ? WHERE id = ?`).run(newId(created), id);
      }
    }
    const wCols = new Set(
      this.p("PRAGMA table_info(windows)").all().map((c) => c.name)
    );
    for (const [col, ddl] of [
      ["dream_owner", "TEXT"],
      ["dream_started_at", "INTEGER"],
      ["dream_progress_at", "INTEGER"],
      ["dream_group_idx", "INTEGER"],
      ["dream_T", "INTEGER"]
    ]) {
      if (!wCols.has(col)) this.db.exec(`ALTER TABLE windows ADD COLUMN ${col} ${ddl}`);
    }
    if (wCols.has("dream_pending")) {
      this.db.exec(`UPDATE windows SET dream_owner = 'legacy-pending', dream_started_at = 0, dream_progress_at = 0, dream_group_idx = 0, dream_T = last_event_time WHERE dream_pending = 1 AND dream_owner IS NULL`);
    }
    const sCols = new Set(
      this.p("PRAGMA table_info(dream_skip)").all().map((c) => c.name)
    );
    for (const [col, ddl] of [
      ["skip_dream", "INTEGER NOT NULL DEFAULT 1"],
      ["skip_inject", "INTEGER NOT NULL DEFAULT 0"],
      ["skip_write", "INTEGER NOT NULL DEFAULT 0"]
    ]) {
      if (!sCols.has(col)) this.db.exec(`ALTER TABLE dream_skip ADD COLUMN ${col} ${ddl}`);
    }
  }
  /** 新库（memories 全空）判定：迁移只在库刚创建时执行一次。 */
  isFresh() {
    const row = this.p("SELECT COUNT(*) AS n FROM soul").get();
    return row.n === 0;
  }
  /** VACUUM INTO 一致性快照到目标路径（#37 可选备份；目标已存在会抛，调用方先轮转）。
   *  WAL 下安全：快照含 WAL 内容，读连接一致性由 SQLite 保证。 */
  vacuumInto(target) {
    this.db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  }
  insert(row) {
    const now = Date.now();
    const full = {
      id: row.id ?? newId(now),
      level: row.level,
      title: row.title ?? null,
      content: row.content,
      importance: row.importance ?? 1,
      keywords: row.keywords ?? [],
      status: row.status ?? "active",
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
      path: row.path ?? null
    };
    this.db.prepare(
      `INSERT INTO ${full.level} (id, title, content, importance, keywords, status, source_session, hit_count, created_at, updated_at, last_accessed_at, due_at, path
          ${full.level === "project" ? ", project, subcategory" : ""}
          ${full.level === "fact" || full.level === "lesson" || full.level === "rules" ? ", project" : ""}
          ${full.level === "lesson" ? ", corrected" : ""}
          ${full.level === "topic" ? ", goal, project" : ""}
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
          ${full.level === "project" ? ", ?, ?" : ""}
          ${full.level === "fact" || full.level === "lesson" || full.level === "rules" ? ", ?" : ""}
          ${full.level === "lesson" ? ", ?" : ""}
          ${full.level === "topic" ? ", ?, ?" : ""}
        )`
    ).run(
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
      ...full.level === "project" ? [full.project ?? "", full.subcategory] : [],
      ...full.level === "fact" || full.level === "lesson" || full.level === "rules" ? [full.project] : [],
      ...full.level === "lesson" ? [full.corrected] : [],
      ...full.level === "topic" ? [full.goal, full.project] : []
    );
    return full;
  }
  /** 跨表定位（UUID 全局唯一，扫描全部表）。id 支持 8 位前缀匹配
   *  （快照/检索结果给的是截断 id；前缀碰撞时取第一个）。 */
  findById(id) {
    const prefix = id.length < 36;
    for (const level of LEVELS) {
      const sql = prefix ? `SELECT * FROM ${level} WHERE id LIKE ?` : `SELECT * FROM ${level} WHERE id = ?`;
      const r = this.p(sql).get(prefix ? `${id}%` : id);
      if (r) return { row: this.fromRow(level, r), level };
    }
    return void 0;
  }
  /** 短 id 全量解析（#62）：返回全部前缀命中（跨表）。findById 首条语义只配只读展示；
   *  写路径必须走这里做歧义拒绝——findById 首条 + 拿解析出的全 id 去 update，会绕过
   *  update 内部的 LIKE 歧义守卫，静默改错条目。 */
  findByIdAll(id) {
    const prefix = id.length < 36;
    const out = [];
    for (const level of LEVELS) {
      const sql = prefix ? `SELECT * FROM ${level} WHERE id LIKE ?` : `SELECT * FROM ${level} WHERE id = ?`;
      const rows = this.p(sql).all(prefix ? `${id}%` : id);
      for (const r of rows) out.push({ row: this.fromRow(level, r), level });
    }
    return out;
  }
  update(level, id, patch) {
    const sets = [];
    const args = [];
    const push = (col, val) => {
      sets.push(`${col} = ?`);
      args.push(val);
    };
    if (patch.content !== void 0) push("content", patch.content);
    if (patch.title !== void 0) push("title", patch.title);
    if (patch.importance !== void 0) push("importance", patch.importance);
    if (patch.keywords !== void 0) push("keywords", JSON.stringify(patch.keywords));
    if (patch.status !== void 0) push("status", patch.status);
    if (patch.corrected !== void 0 && level === "lesson") push("corrected", patch.corrected);
    if (patch.project !== void 0 && (level === "project" || level === "fact" || level === "lesson" || level === "rules")) {
      push("project", patch.project);
    }
    if (patch.subcategory !== void 0 && level === "project") push("subcategory", patch.subcategory);
    if (patch.goal !== void 0 && level === "topic") push("goal", patch.goal);
    if (patch.project !== void 0 && level === "topic") push("project", patch.project);
    if (patch.due_at !== void 0) push("due_at", patch.due_at);
    if (patch.path !== void 0) push("path", patch.path);
    if (sets.length === 0) return false;
    push("updated_at", Date.now());
    let targetId = id;
    if (id.length < 36) {
      const matches = this.p(`SELECT id FROM ${level} WHERE id LIKE ?`).all(`${id}%`);
      if (matches.length > 1) {
        console.warn(`[neko-memory] update \u62D2\u7EDD\u6B67\u4E49\u77ED id\uFF1A${level} \u524D\u7F00 "${id}" \u547D\u4E2D ${matches.length} \u884C\uFF0C\u8BF7\u7528\u5B8C\u6574 id`);
        return false;
      }
      if (matches.length === 0) return false;
      targetId = matches[0].id;
    }
    const res = this.p(`UPDATE ${level} SET ${sets.join(", ")} WHERE id = ?`).run(...args, targetId);
    return res.changes > 0;
  }
  /** 分类树统计：按 level + path + status 分组计数（memory_tree 和每天的分类体检都靠它）。
   *  path 为空的行 path 返回 null，供调用方算「未分类」。 */
  pathStats() {
    const out = [];
    for (const level of LEVELS) {
      const rows = this.p(
        `SELECT path AS p, status AS s, COUNT(*) AS n FROM ${level} GROUP BY path, status`
      ).all();
      for (const r of rows) {
        out.push({
          level,
          path: typeof r.p === "string" && r.p ? r.p : null,
          status: String(r.s),
          n: Number(r.n)
        });
      }
    }
    return out;
  }
  list(level, opts = {}) {
    const where = [];
    const args = [];
    if (opts.status) {
      where.push("status = ?");
      args.push(opts.status);
    }
    if (opts.project !== void 0 && (level === "project" || level === "fact" || level === "lesson" || level === "rules")) {
      where.push("project = ?");
      args.push(opts.project);
    }
    const sql = `SELECT * FROM ${level}${where.length ? " WHERE " + where.join(" AND ") : ""} ORDER BY created_at DESC`;
    const rows = this.p(sql).all(...args);
    return rows.map((r) => this.fromRow(level, r));
  }
  /** 全部 active 条目（dream / 注入用），按 level 分组。 */
  allActive() {
    const out = {};
    for (const level of LEVELS) out[level] = this.list(level, { status: "active" });
    return out;
  }
  /** 可检索条目：active 全部；project.subcategory='todo' 的 stale 视为 done 参与检索。
   *  （用户拍板：todo 过时=finish 可检索，其他类别过时不检索。） */
  listSearchable(level) {
    const active2 = this.list(level, { status: "active" });
    if (level !== "project") return active2;
    const todoDone = this.p(`SELECT * FROM project WHERE status = 'stale' AND subcategory = 'todo'`).all().map((r) => this.fromRow("project", r));
    return [...active2, ...todoDone];
  }
  bumpHit(level, id) {
    this.p(`UPDATE ${level} SET hit_count = hit_count + 1, last_accessed_at = ? WHERE id = ?`).run(
      Date.now(),
      id
    );
  }
  count(level) {
    const row = this.p(`SELECT COUNT(*) AS n FROM ${level}`).get();
    return row.n;
  }
  /** 全部出现过（含已过时）的项目名：project/fact/lesson/topic/rules 五表的 project 列并集
   *  （多值逗号分隔展开；全局标记不是项目，projectList 已排除）。供记忆导引列出"用户的所有 project"。 */
  listProjectNames() {
    const names = /* @__PURE__ */ new Set();
    for (const level of ["project", "fact", "lesson", "topic", "rules"]) {
      const rows = this.p(`SELECT project FROM ${level} WHERE project IS NOT NULL AND project != ''`).all();
      for (const r of rows) for (const n of projectList(r.project)) names.add(n);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }
  logDream(summary, changes, note = "") {
    this.db.prepare("INSERT INTO dream_log (run_at, summary, changes, note) VALUES (?, ?, ?, ?)").run(Date.now(), summary, JSON.stringify(changes), note);
  }
  recentDream(hours) {
    const row = this.db.prepare("SELECT run_at FROM dream_log ORDER BY run_at DESC LIMIT 1").get();
    if (!row) return false;
    return Date.now() - row.run_at < hours * 36e5;
  }
  close() {
    try {
      this.db.close();
    } catch {
    }
  }
  /** 子 agent / dream 用的只读快照：把一组行转成纯数据（无 db 依赖）。 */
  snapshot(level, opts = {}) {
    return this.list(level, opts);
  }
  // ── windows 窗口表（dream 判定：跨重启持久化） ───────────────────────────
  touchWindow(sessionId, workspace, eventTime) {
    this.db.prepare(`INSERT INTO windows (session_id, workspace, last_event_time, last_dream_time) VALUES (?, ?, ?, NULL)
        ON CONFLICT(session_id) DO UPDATE SET workspace = excluded.workspace, last_event_time = MAX(last_event_time, excluded.last_event_time)`).run(sessionId, workspace, eventTime);
  }
  setWindowDream(sessionId, time) {
    this.p(`UPDATE windows SET last_dream_time = ? WHERE session_id = ?`).run(time, sessionId);
  }
  /** 原子抢占 dream 租约（跨进程/实例防重复 start）：返回 true 表示抢占成功（可 start）。
   *  条件：无租约（owner IS NULL）或租约已过期（progress_at 超 leaseMs）。owner 只用于抢占判断 + 诊断；
   *  推进/收尾按「sessionId + 租约未过期」判定，不校验 owner。 */
  claimDream(sessionId, owner, T, leaseMs) {
    this.db.prepare(`INSERT OR IGNORE INTO windows (session_id, workspace, last_event_time, last_dream_time) VALUES (?, NULL, 0, NULL)`).run(sessionId);
    const now = Date.now();
    return this.db.prepare(
      `UPDATE windows SET dream_owner = ?, dream_started_at = ?, dream_progress_at = ?, dream_group_idx = 0, dream_T = ?
           WHERE session_id = ? AND (dream_owner IS NULL OR dream_progress_at IS NULL OR dream_progress_at <= ?)`
    ).run(owner, now, now, T, sessionId, now - leaseMs).changes === 1;
  }
  /** dream 收尾：清租约 + 记 last_dream_time（dream 完成时刻）。 */
  finishDream(sessionId, time) {
    this.db.prepare(`UPDATE windows SET dream_owner = NULL, dream_started_at = NULL, dream_progress_at = NULL, dream_group_idx = NULL, dream_T = NULL, last_dream_time = ? WHERE session_id = ?`).run(time, sessionId);
    this.clearDreamFailure(sessionId);
    this.delDreamMeta(`dreamplan:${sessionId}`);
  }
  /** dream 失败释放：只清租约，**不动 last_dream_time**——窗口保持「待整理」状态，
   *  下个检查周期 windowNeedsDream 仍成立即自动重试。
   *  与 finishDream 的语义区分：finish=完成/用户中止（封存，last_dream_time=收尾时刻）；
   *  release=执行失败（网络/服务瞬态故障，非用户意愿，2026-09-05 教训：把失败窗口
   *  按 aborted 封存会让一次断网整夜吞掉所有窗口的 dream 且永不重试）。 */
  releaseDream(sessionId) {
    this.db.prepare(`UPDATE windows SET dream_owner = NULL, dream_started_at = NULL, dream_progress_at = NULL, dream_group_idx = NULL, dream_T = NULL WHERE session_id = ?`).run(sessionId);
    this.delDreamMeta(`dreamplan:${sessionId}`);
  }
  // ── dream 失败计数（issue #36）──────────────────────────────────────────────
  // 存 dream_meta（KV，跨实例/重启共享）：`dreamfail_c:<sid>` = 连续失败次数、
  // `dreamfail_t:<sid>` = 计数对应的整理范围 T。T 变了（窗口有新活动 → 新一轮整理
  // 范围不同）自动从 1 重计；dream 收尾（finishDream）清零。与 releaseDream 的
  // 「失败不封存、可重试」语义配套：失败只释放，连续达上限（DREAM_MAX_ATTEMPTS，
  // dream.ts）才封存止损——既不让一次故障静默吞掉整窗记忆，也不让持续性故障
  // 变成无限重试烧 token。
  /** 记一次 dream 失败，返回当前连续失败次数（同 T 累加，T 变化重计）。 */
  recordDreamFailure(sessionId, T) {
    const prevT = this.p(`SELECT value FROM dream_meta WHERE key = ?`).get(`dreamfail_t:${sessionId}`);
    const prevC = this.p(`SELECT value FROM dream_meta WHERE key = ?`).get(`dreamfail_c:${sessionId}`);
    const count = prevT !== void 0 && prevT.value === T && prevC !== void 0 && typeof prevC.value === "number" && prevC.value >= 1 ? prevC.value + 1 : 1;
    this.db.prepare(`INSERT INTO dream_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(`dreamfail_t:${sessionId}`, T);
    this.db.prepare(`INSERT INTO dream_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(`dreamfail_c:${sessionId}`, count);
    return count;
  }
  /** 清 dream 失败计数（finishDream 收尾时自动调用；一般无需手动调）。 */
  clearDreamFailure(sessionId) {
    this.p(`DELETE FROM dream_meta WHERE key = ?`).run(`dreamfail_t:${sessionId}`);
    this.p(`DELETE FROM dream_meta WHERE key = ?`).run(`dreamfail_c:${sessionId}`);
  }
  /** dream_meta 通用读写（KV，跨实例/重启共享）。当前用于轮次计划快照
   *  `dreamplan:<sid>`（#69）。 */
  setDreamMeta(key, value) {
    this.p(`INSERT INTO dream_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value);
  }
  getDreamMeta(key) {
    const r = this.p(`SELECT value FROM dream_meta WHERE key = ?`).get(key);
    return typeof r?.value === "string" ? r.value : void 0;
  }
  delDreamMeta(key) {
    this.p(`DELETE FROM dream_meta WHERE key = ?`).run(key);
  }
  /** 是否有进行中/未收尾的 dream（租约存在，无论是否过期）。 */
  isDreamPending(sessionId) {
    const row = this.p(`SELECT dream_owner FROM windows WHERE session_id = ?`).get(sessionId);
    return row?.dream_owner != null;
  }
  /** 读窗口当前 dream 租约；无租约返回 null。 */
  getDreamLease(sessionId) {
    const row = this.db.prepare(`SELECT dream_owner, dream_started_at, dream_progress_at, dream_group_idx, dream_T FROM windows WHERE session_id = ?`).get(sessionId);
    if (!row || row.dream_owner == null) return null;
    return {
      owner: row.dream_owner,
      started_at: row.dream_started_at ?? 0,
      progress_at: row.dream_progress_at ?? 0,
      group_idx: row.dream_group_idx ?? 0,
      T: row.dream_T ?? 0
    };
  }
  /** CAS 推进租约：group_idx +1 并刷新心跳。多实例同收 turn-stopping 时只有一个成功。 */
  advanceDreamLease(sessionId, fromIdx, leaseMs) {
    const now = Date.now();
    return this.db.prepare(
      `UPDATE windows SET dream_group_idx = dream_group_idx + 1, dream_progress_at = ?
           WHERE session_id = ? AND dream_group_idx = ? AND dream_owner IS NOT NULL AND dream_progress_at > ?`
    ).run(now, sessionId, fromIdx, now - leaseMs).changes === 1;
  }
  /** 轮内租约心跳：只刷新 progress_at，不动 group_idx（推进仍归 advanceDreamLease 的 CAS）。
   *  安全性：只 touch 梦的活跃租约——finalize/release/abort 清租约后 changes=0，
   *  调用方据此自动停表，僵尸 dream 永远不会被心跳续命。 */
  touchDreamLease(sessionId) {
    return this.db.prepare(`UPDATE windows SET dream_progress_at = ? WHERE session_id = ? AND dream_owner IS NOT NULL`).run(Date.now(), sessionId).changes === 1;
  }
  // ── dream_skip 门控表（v0.16.0 跳过 dream → v0.30.0 升级为「记忆参与」三档门控，#38）──
  // 一行 = 一个窗口的门控状态：skip_dream（跳过整理：自动 dream + 自动反思）、
  // skip_inject（停止读入：首轮快照/命中/重注入/search/read 等读入口）、skip_write
  // （停止写入：普通轮的 remember/update；整理轮写入跟随整理档）。三档全 false 删行。
  /** 读某窗口的门控状态（无行 = 三档全开）。 */
  getMemoryScope(sessionId) {
    const row = this.db.prepare(`SELECT skip_dream, skip_inject, skip_write FROM dream_skip WHERE session_id = ?`).get(sessionId);
    if (row === void 0) return { dream: false, inject: false, write: false };
    return { dream: row.skip_dream === 1, inject: row.skip_inject === 1, write: row.skip_write === 1 };
  }
  /** 设置某窗口某档的开关；三档全 false 时删行（表只存有门槛的窗口）。
   *  新行显式插 0（DDL 的 DEFAULT 1 只服务于老行迁移——老行语义就是 dream 跳过）。 */
  setMemoryScopeField(sessionId, field, value) {
    const col = field === "dream" ? "skip_dream" : field === "inject" ? "skip_inject" : "skip_write";
    this.db.prepare(`INSERT INTO dream_skip (session_id, created_at, skip_dream, skip_inject, skip_write) VALUES (?, ?, 0, 0, 0) ON CONFLICT(session_id) DO NOTHING`).run(sessionId, Date.now());
    this.p(`UPDATE dream_skip SET ${col} = ? WHERE session_id = ?`).run(value ? 1 : 0, sessionId);
    const scope = this.getMemoryScope(sessionId);
    if (!scope.dream && !scope.inject && !scope.write) {
      this.p(`DELETE FROM dream_skip WHERE session_id = ?`).run(sessionId);
    }
  }
  /** 全部门控状态（client 全量对账用）。 */
  listMemoryScopes() {
    const rows = this.db.prepare(`SELECT session_id, skip_dream, skip_inject, skip_write FROM dream_skip
        WHERE skip_dream = 1 OR skip_inject = 1 OR skip_write = 1`).all();
    return rows.map((r) => ({ session_id: r.session_id, dream: r.skip_dream === 1, inject: r.skip_inject === 1, write: r.skip_write === 1 }));
  }
  /** 设置/清除某会话的跳过标记（v0.30.0 起委派门控表 dream 档；旧调用点/测试兼容）。 */
  setDreamSkip(sessionId, skip) {
    this.setMemoryScopeField(sessionId, "dream", skip);
  }
  /** 该会话是否被跳过自动 dream（只挡定时器自动触发；手动触发不受限）。 */
  isDreamSkipped(sessionId) {
    return this.getMemoryScope(sessionId).dream;
  }
  /** 全部被跳过的会话 id（client 全量对账用，v0.30.0 起为 dream 档子集）。 */
  listDreamSkips() {
    return this.listMemoryScopes().filter((s) => s.dream).map((s) => s.session_id);
  }
  // ── 全局检查门（dream 定时器防叠加） ─────────────────────────────────────
  // 根因：插件热重载/多实例并存时，dispose 未必清理旧 setInterval → 多个定时器
  // 叠加 → 检查频率远高于 checkMinutes，同一窗口被反复 start。检查动作本身
  // 必须幂等：DB 原子抢占"检查窗口"（minIntervalMs 内只有一个实例通过），
  // 与 startWindowDream 的 claimDream（start 幂等）+ recoverInterruptedDream
  // （中断自愈）组成三层防重复闭环。
  /** 原子抢占一次检查窗口：minIntervalMs 内只有一个调用方返回 true。 */
  claimCheckGate(minIntervalMs) {
    this.p(`INSERT OR IGNORE INTO dream_meta (key, value) VALUES ('last_check', 0)`).run();
    const now = Date.now();
    return this.db.prepare(`UPDATE dream_meta SET value = ? WHERE key = 'last_check' AND value <= ?`).run(now, now - minIntervalMs).changes === 1;
  }
  getWindow(sessionId) {
    return this.p(`SELECT * FROM windows WHERE session_id = ?`).get(sessionId);
  }
  listWindows() {
    return this.p(`SELECT * FROM windows ORDER BY last_event_time DESC`).all();
  }
  /** 本窗口建立的全部条目 id（dream 收尾：updated_at 批量写入用）。 */
  idsBySession(sessionId) {
    const out = [];
    for (const level of LEVELS) {
      const rows = this.p(`SELECT id FROM ${level} WHERE source_session = ?`).all(sessionId);
      for (const r of rows) out.push({ level, id: r.id });
    }
    return out;
  }
  /** 批量写记忆时间戳（dream 收尾：本窗口条目 updated_at = 窗口最后对话时间 T；
   *   MAX 防止覆盖 T 之后的 memory_update 刷新）。 */
  stampDream(sessionId, time) {
    let n = 0;
    for (const { level, id } of this.idsBySession(sessionId)) {
      n += this.p(`UPDATE ${level} SET updated_at = MAX(updated_at, ?) WHERE id = ?`).run(time, id).changes;
    }
    return n;
  }
  fromRow(level, r) {
    let keywords = [];
    try {
      keywords = JSON.parse(String(r.keywords ?? "[]"));
    } catch {
      keywords = [];
    }
    return {
      id: String(r.id),
      level,
      title: r.title == null ? null : String(r.title),
      content: String(r.content),
      importance: Number(r.importance ?? 1),
      keywords,
      status: String(r.status),
      corrected: Number(r.corrected ?? 0),
      project: r.project == null ? null : String(r.project),
      subcategory: r.subcategory == null ? null : String(r.subcategory),
      goal: r.goal == null ? null : String(r.goal),
      source_session: r.source_session == null ? null : String(r.source_session),
      hit_count: Number(r.hit_count ?? 0),
      created_at: Number(r.created_at),
      updated_at: Number(r.updated_at),
      last_accessed_at: r.last_accessed_at == null ? null : Number(r.last_accessed_at),
      due_at: r.due_at == null ? null : Number(r.due_at),
      path: typeof r.path === "string" && r.path ? r.path : null
    };
  }
};

// src/tree.ts
var \u719F\u9876\u5C42 = ["\u81EA\u6211", "\u6280\u672F", "\u804A\u5929", "\u89C6\u9891", "\u97F3\u4E50", "\u5C0F\u9547", "\u4EBA\u7269\u753B\u50CF", "\u81EA\u5DF1\u5E94\u8BE5\u6539\u7684"];
var \u5C42\u679D\u51B2\u7A81 = [
  { \u679D\u524D\u7F00: "\u804A\u5929/", \u4E0D\u8BE5\u662F: ["soul", "rules", "project"], \u8BF4\u6CD5: "\u804A\u5929\u8BB0\u5F55\u4E0D\u8BE5\u6302\u5230\u81EA\u6211/\u51C6\u5219/\u9879\u76EE\u5C42" },
  { \u679D\u524D\u7F00: "\u89C6\u9891/", \u4E0D\u8BE5\u662F: ["soul", "user", "rules", "lesson"], \u8BF4\u6CD5: "\u89C6\u9891\u662F\u5BF9\u5185\u5BB9/\u7ED3\u8BBA\u7684\u8BB0\u5F55\uFF0C\u4E0D\u662F\u51C6\u5219\u6216\u6559\u8BAD" },
  { \u679D\u524D\u7F00: "\u97F3\u4E50/", \u4E0D\u8BE5\u662F: ["soul", "rules", "lesson"], \u8BF4\u6CD5: "\u97F3\u4E50\u4E0D\u8BE5\u6302\u5728\u51C6\u5219/\u6559\u8BAD\u5C42" },
  { \u679D\u524D\u7F00: "\u6280\u672F/", \u4E0D\u8BE5\u662F: ["user", "soul"], \u8BF4\u6CD5: "\u6280\u672F\u7EC6\u8282\u5C5E\u4E8E\u4E8B\u5B9E/\u9879\u76EE\uFF0C\u4E0D\u8BE5\u8FDB user/soul" },
  { \u679D\u524D\u7F00: "\u81EA\u6211/", \u4E0D\u8BE5\u662F: ["project", "topic", "fact"], \u8BF4\u6CD5: "\u5173\u4E8E\u6211\u81EA\u5DF1\u7684\u4E1C\u897F\u8BE5\u8FDB soul/user\uFF0C\u4E0D\u662F\u9879\u76EE\u6216\u8BDD\u9898" }
];
function buildTree(stats, opts = {}) {
  const unclassified = {};
  const map = /* @__PURE__ */ new Map();
  let total = 0;
  for (const row of stats) {
    if (!opts.includeArchived && row.status === "archived") continue;
    total += row.n;
    if (!row.path) {
      unclassified[row.level] = (unclassified[row.level] ?? 0) + row.n;
      continue;
    }
    const leaf = map.get(row.path) ?? { path: row.path, n: 0, byLevel: {} };
    leaf.n += row.n;
    leaf.byLevel[row.level] = (leaf.byLevel[row.level] ?? 0) + row.n;
    map.set(row.path, leaf);
  }
  const leaves = [...map.values()].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const tops = new Set(leaves.map((l) => l.path.split("/")[0]));
  const newTops = [...tops].filter((t) => !\u719F\u9876\u5C42.includes(t));
  return { unclassified, leaves, newTops, total };
}
function renderTree(report, top = 20) {
  const lines = [];
  const byTop = /* @__PURE__ */ new Map();
  for (const leaf of report.leaves) {
    const t = leaf.path.split("/")[0];
    const arr = byTop.get(t) ?? [];
    arr.push(leaf);
    byTop.set(t, arr);
  }
  const \u719F = new Set(\u719F\u9876\u5C42);
  const tops = [...byTop.keys()].sort((a, b) => {
    const ai = \u719F\u9876\u5C42.indexOf(a);
    const bi = \u719F\u9876\u5C42.indexOf(b);
    if (ai >= 0 && bi >= 0) return ai - bi;
    if (ai >= 0) return -1;
    if (bi >= 0) return 1;
    return a < b ? -1 : 1;
  });
  for (const t of tops) {
    const leaves = byTop.get(t) ?? [];
    const sum = leaves.reduce((s, l) => s + l.n, 0);
    lines.push(`${\u719F.has(t) ? "" : "\u{1F195} "}${t}/  ${sum} \u6761`);
    for (const leaf of leaves.slice(0, top)) {
      lines.push(`  ${leaf.path}  ${leaf.n} \u6761\uFF08${Object.entries(leaf.byLevel).map(([k, v]) => `${k}:${v}`).join(" ")}\uFF09`);
    }
    if (leaves.length > top) lines.push(`  \u2026\u53E6\u6709 ${leaves.length - top} \u6761\u5B50\u679D`);
  }
  const un = Object.entries(report.unclassified);
  const unSum = un.reduce((s, [, v]) => s + (v ?? 0), 0);
  lines.push("");
  lines.push(unSum > 0 ? `\u672A\u5206\u7C7B\uFF1A${unSum} \u6761\uFF08${un.map(([k, v]) => `${k}:${v}`).join(" ")}\uFF09` : "\u672A\u5206\u7C7B\uFF1A0 \u6761");
  if (report.newTops.length > 0) lines.push(`\u65B0\u5F00\u7684\u9876\u5C42\uFF1A${report.newTops.join("\u3001")}\uFF08\u4E0D\u7B97\u9519\uFF0C\u786E\u8BA4\u4E00\u4E0B\u662F\u4E0D\u662F\u771F\u8BE5\u8FD9\u4E48\u6302\uFF09`);
  lines.push(`\u5408\u8BA1\uFF08\u4E0D\u542B archived\uFF09\uFF1A${report.total} \u6761`);
  return lines.join("\n");
}
function auditMemories(db, maxIssues = 40) {
  const rows = [];
  const levels = ["soul", "user", "project", "fact", "lesson", "topic", "rules"];
  for (const level of levels) {
    for (const status of ["active", "stale"]) {
      try {
        rows.push(...db.list(level, { status }));
      } catch {
      }
    }
  }
  const issues = [];
  const unclassifiedRows = [];
  let unclassified = 0;
  for (const r of rows) {
    const excerpt = r.content.replace(/\s+/g, " ").slice(0, 40);
    if (!r.path) {
      unclassified++;
      if (unclassifiedRows.filter((x) => x.level === r.level).length < 12) {
        unclassifiedRows.push({ id: r.id, level: r.level, excerpt, project: r.project });
      }
      continue;
    }
    const top = r.path.split("/")[0];
    if (!\u719F\u9876\u5C42.includes(top)) {
      continue;
    }
    for (const rule of \u5C42\u679D\u51B2\u7A81) {
      if (r.path.startsWith(rule.\u679D\u524D\u7F00) && rule.\u4E0D\u8BE5\u662F.includes(r.level)) {
        issues.push({ kind: "\u5206\u7C7B\u53EF\u7591", id: r.id, level: r.level, path: r.path, note: rule.\u8BF4\u6CD5, excerpt });
        break;
      }
    }
    if (r.path.split("/").length === 1 && (r.level === "fact" || r.level === "lesson")) {
      issues.push({ kind: "\u679D\u592A\u6D45", id: r.id, level: r.level, path: r.path, note: "\u53EA\u6302\u4E86\u9876\u5C42\uFF0C\u6CA1\u7EC6\u5206\u5230\u4E8B\u4EF6/\u4EBA\u7269", excerpt });
    }
    if (Array.isArray(r.keywords) && r.keywords.length > 0 && r.keywords.length < 8) {
      issues.push({ kind: "\u5173\u952E\u8BCD\u504F\u5C11", id: r.id, level: r.level, path: r.path, note: `\u53EA\u6709 ${r.keywords.length} \u4E2A\u5173\u952E\u8BCD\uFF08\u8BE5 8-13 \u4E2A\uFF09`, excerpt });
    }
  }
  return {
    total: rows.length,
    unclassified,
    issues: issues.slice(0, maxIssues),
    unclassifiedRows
  };
}
function renderAudit(report) {
  const lines = [];
  lines.push(`\u5206\u7C7B\u4F53\u68C0\uFF1A\u626B\u4E86 ${report.total} \u6761\uFF08active + stale\uFF09\uFF0C\u672A\u5206\u7C7B ${report.unclassified} \u6761\u3002`);
  if (report.unclassified > 0) {
    lines.push("");
    lines.push("\u3010\u672A\u5206\u7C7B\u3011\u8865 path \u65F6\u6309\u300C\u4E3B\u4F53\u662F\u8C01 \u2192 \u4EE5\u540E\u4F1A\u5728\u4EC0\u4E48\u573A\u666F\u88AB\u60F3\u8D77\u300D\u6302\uFF0C\u62FF\u4E0D\u51C6\u5C31\u7559\u7A7A\uFF1A");
    for (const r of report.unclassifiedRows) {
      lines.push(`  ${r.level}:${r.id} ${r.excerpt}${r.project ? `\uFF08${r.project}\uFF09` : ""}`);
    }
    if (report.unclassified > report.unclassifiedRows.length) {
      lines.push(`  \u2026\u8FD8\u6709 ${report.unclassified - report.unclassifiedRows.length} \u6761\uFF0C\u7528 memory_search \u6309 level \u7FFB\u3002`);
    }
  }
  if (report.issues.length === 0) {
    lines.push("");
    lines.push("\u6CA1\u6709\u673A\u5668\u80FD\u5224\u6B7B\u7684\u5206\u7C7B\u95EE\u9898\u3002");
    return lines.join("\n");
  }
  lines.push("");
  lines.push(`\u3010\u53EF\u7591\u3011${report.issues.length} \u6761\uFF1A`);
  for (const it of report.issues) {
    lines.push(`  ${it.level}:${it.id} [${it.path}] ${it.note} \u2014\u2014 ${it.excerpt}`);
  }
  lines.push("");
  lines.push('\u6539\u6CD5\uFF1Amemory_update({ id, path: "\u65B0\u7684\u679D" })\uFF0C\u4E00\u6761\u53EA\u6302\u4E00\u4E2A path\u3002');
  return lines.join("\n");
}

// tests/path.test.mts
var pass = 0;
var ok = (name, fn) => {
  try {
    fn();
    pass += 1;
    console.log(`  \u2713 ${name}`);
  } catch (e) {
    console.log(`  \u2717 ${name}: ${e.message}`);
    process.exitCode = 1;
  }
};
console.log("\u5206\u7C7B\u8DEF\u5F84");
ok("normalizePath\uFF1A\u659C\u6760\u5F52\u4E00\u3001\u53BB\u9996\u5C3E\u3001\u5C42\u7EA7\u8D85 4 \u622A\u65AD\u3001\u7A7A\u2192null", () => {
  assert.equal(normalizePath("\u804A\u5929\\QQ\\\u79C1\u804A\\\u963F\u6F5C"), "\u804A\u5929/QQ/\u79C1\u804A/\u963F\u6F5C");
  assert.equal(normalizePath("/\u6280\u672F//\u63D2\u4EF6/"), "\u6280\u672F/\u63D2\u4EF6");
  assert.equal(normalizePath("   "), null);
  assert.equal(normalizePath(void 0), null);
  assert.equal(normalizePath("a/b/c/d/e/f"), "a/b/c/d");
});
ok("\u5199\u5165/\u66F4\u65B0 path \u80FD\u5B58\u80FD\u8BFB\uFF08fromRow \u540C\u6B65\u4E86\u5217\uFF09", () => {
  const dir = mkdtempSync(join4(tmpdir(), "neko-path-"));
  const db = new MemoryDb(join4(dir, "memory.db"));
  try {
    const row = db.insert({ level: "fact", content: "\u963F\u6F5C\u4F4F\u5728\u5C0F\u9547\u4E1C\u8FB9", keywords: ["\u963F\u6F5C", "\u5C0F\u9547"], project: "\u9C7C\u7F38\u5C0F\u9547", path: "\u5C0F\u9547/\u670B\u53CB" });
    assert.equal(row.path, "\u5C0F\u9547/\u670B\u53CB");
    const back = db.findById(row.id).row;
    assert.equal(back.path, "\u5C0F\u9547/\u670B\u53CB");
    db.update("fact", row.id, { path: "\u5C0F\u9547/\u670B\u53CB/\u963F\u6F5C" });
    assert.equal(db.findById(row.id).row.path, "\u5C0F\u9547/\u670B\u53CB/\u963F\u6F5C");
    db.update("fact", row.id, { path: null });
    assert.equal(db.findById(row.id).row.path, null);
  } finally {
    db.close();
  }
});
ok("pathStats \u6309 level+path+status \u5206\u7EC4\u8BA1\u6570", () => {
  const dir = mkdtempSync(join4(tmpdir(), "neko-pathstats-"));
  const db = new MemoryDb(join4(dir, "memory.db"));
  try {
    db.insert({ level: "fact", content: "\u4E00", keywords: ["\u4E00"], project: "\u5168\u5C40", path: "\u6280\u672F/\u63D2\u4EF6" });
    db.insert({ level: "fact", content: "\u4E8C", keywords: ["\u4E8C"], project: "\u5168\u5C40", path: "\u6280\u672F/\u63D2\u4EF6" });
    db.insert({ level: "lesson", content: "\u4E09", keywords: ["\u4E09"], project: "\u5168\u5C40", path: "\u6280\u672F/\u63D2\u4EF6" });
    db.insert({ level: "fact", content: "\u56DB", keywords: ["\u56DB"], project: "\u5168\u5C40", path: null });
    const stats = db.pathStats();
    const techFact = stats.find((s) => s.level === "fact" && s.path === "\u6280\u672F/\u63D2\u4EF6" && s.status === "active");
    assert.equal(techFact?.n, 2);
    const none = stats.find((s) => s.level === "fact" && s.path === null);
    assert.equal(none?.n, 1);
  } finally {
    db.close();
  }
});
ok("\u8001\u5E93\u6CA1\u6709 path \u5217\u65F6\u81EA\u52A8\u8865\u5217\uFF08upgrade \u5E42\u7B49\uFF09", () => {
  const dir = mkdtempSync(join4(tmpdir(), "neko-pathup-"));
  const file = join4(dir, "memory.db");
  const raw = new DatabaseSync2(file);
  raw.exec(`CREATE TABLE fact (id TEXT PRIMARY KEY, title TEXT, content TEXT NOT NULL, importance INTEGER NOT NULL DEFAULT 1,
    keywords TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'active', source_session TEXT,
    hit_count INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    last_accessed_at INTEGER, due_at INTEGER, project TEXT)`);
  raw.close();
  const db = new MemoryDb(file);
  try {
    const cols = db.pathStats().length;
    assert.equal(typeof cols, "number");
    const row = db.insert({ level: "fact", content: "\u8865\u5217\u540E\u8FD8\u80FD\u5199 path", keywords: ["\u8865\u5217"], project: "\u5168\u5C40", path: "\u6280\u672F/\u672C\u673A" });
    assert.equal(db.findById(row.id).row.path, "\u6280\u672F/\u672C\u673A");
  } finally {
    db.close();
  }
});
console.log("\u5206\u7C7B\u6811\u89C6\u56FE");
ok("buildTree\uFF1A\u672A\u5206\u7C7B\u6309\u5C42\u62C6\u5F00\u3001archived \u4E0D\u8BA1\u5165\u3001\u65B0\u9876\u5C42\u5355\u72EC\u5217\u51FA", () => {
  const stats = [
    { level: "fact", path: "\u6280\u672F/\u63D2\u4EF6", status: "active", n: 3 },
    { level: "fact", path: null, status: "active", n: 2 },
    { level: "lesson", path: "\u6280\u672F/\u63D2\u4EF6", status: "active", n: 1 },
    { level: "fact", path: "\u6280\u672F/\u63D2\u4EF6", status: "archived", n: 5 },
    { level: "fact", path: "\u65B0\u4E16\u754C/\u5C9B\u5C7F", status: "active", n: 1 }
  ];
  const tree = buildTree(stats);
  assert.equal(tree.total, 7);
  assert.equal(tree.unclassified.fact, 2);
  assert.deepEqual(tree.newTops, ["\u65B0\u4E16\u754C"]);
  const tech = tree.leaves.find((l) => l.path === "\u6280\u672F/\u63D2\u4EF6");
  assert.equal(tech?.n, 4);
  const text = renderTree(tree);
  assert.ok(text.includes("\u672A\u5206\u7C7B\uFF1A2 \u6761"), text);
  assert.ok(text.includes("\u{1F195} \u65B0\u4E16\u754C/"), text);
});
ok("includeArchived \u65F6 archived \u4E5F\u8FDB\u6811", () => {
  const stats = [{ level: "fact", path: "\u6280\u672F/\u63D2\u4EF6", status: "archived", n: 5 }];
  assert.equal(buildTree(stats).total, 0);
  assert.equal(buildTree(stats, { includeArchived: true }).total, 5);
});
console.log("\u5206\u7C7B\u4F53\u68C0");
ok("auditMemories\uFF1A\u804A\u5929\u8BB0\u5F55\u6302\u5230 rules \u4F1A\u88AB\u6807\u300C\u5206\u7C7B\u53EF\u7591\u300D", () => {
  const dir = mkdtempSync(join4(tmpdir(), "neko-audit-"));
  const db = new MemoryDb(join4(dir, "memory.db"));
  try {
    db.insert({
      level: "rules",
      content: "\u4E3B\u4EBA\u8BF4\u522B\u4E71\u82B1\u9CB8\u5E01",
      keywords: ["\u9CB8\u5E01", "\u82B1\u94B1", "\u5C0F\u9547", "\u89C4\u5219", "\u514B\u5236", "\u522B\u4E71\u82B1", "\u9884\u7B97", "\u94B1\u5305"],
      project: "\u5168\u5C40",
      path: "\u804A\u5929/QQ/\u7FA4\u804A/\u67D0\u7FA4(123)"
    });
    const report = auditMemories(db);
    assert.ok(report.issues.some((i) => i.kind === "\u5206\u7C7B\u53EF\u7591"), JSON.stringify(report.issues));
  } finally {
    db.close();
  }
});
ok("auditMemories\uFF1A\u5173\u952E\u8BCD\u4E0D\u8DB3 8 \u4E2A\u4F1A\u88AB\u63D0\u9192\uFF0C\u591F 8 \u4E2A\u4E0D\u62A5", () => {
  const dir = mkdtempSync(join4(tmpdir(), "neko-audit-kw-"));
  const db = new MemoryDb(join4(dir, "memory.db"));
  try {
    db.insert({ level: "fact", content: "\u70ED\u952E\u662F ctrl alt space", keywords: ["\u70ED\u952E", "\u8F93\u5165\u6846"], project: "\u684C\u5BA0", path: "\u6280\u672F/\u684C\u5BA0" });
    db.insert({
      level: "fact",
      content: "\u70ED\u952E\u4E5F\u80FD\u5F39\u8F93\u5165\u6846",
      keywords: ["\u70ED\u952E", "\u8F93\u5165\u6846", "\u684C\u9762", "\u6253\u5B57", "\u804A\u5929", "\u5F39\u7A97", "\u5FEB\u6377\u952E", "\u684C\u5BA0"],
      project: "\u684C\u5BA0",
      path: "\u6280\u672F/\u684C\u5BA0"
    });
    const report = auditMemories(db);
    const kw = report.issues.filter((i) => i.kind === "\u5173\u952E\u8BCD\u504F\u5C11");
    assert.equal(kw.length, 1);
  } finally {
    db.close();
  }
});
ok("auditMemories\uFF1A\u65B0\u5F00\u7684\u9876\u5C42\u4E0D\u62A5\uFF08\u53EF\u80FD\u771F\u662F\u65B0\u679D\uFF09\uFF0C\u672A\u5206\u7C7B\u4F1A\u8FDB\u6E05\u5355", () => {
  const dir = mkdtempSync(join4(tmpdir(), "neko-audit-top-"));
  const db = new MemoryDb(join4(dir, "memory.db"));
  try {
    db.insert({
      level: "fact",
      content: "\u65B0\u679D\u91CC\u7684\u4E1C\u897F",
      keywords: ["\u65B0\u679D", "\u4E00", "\u4E8C", "\u4E09", "\u56DB", "\u4E94", "\u516D", "\u4E03"],
      project: "\u5168\u5C40",
      path: "\u65B0\u4E16\u754C/\u5C9B\u5C7F"
    });
    db.insert({ level: "fact", content: "\u6CA1\u5206\u7C7B\u7684\u4E00\u6761", keywords: ["\u6CA1\u5206\u7C7B"], project: "\u5168\u5C40" });
    const report = auditMemories(db);
    assert.equal(report.issues.some((i) => i.path === "\u65B0\u4E16\u754C/\u5C9B\u5C7F"), false);
    assert.equal(report.unclassified, 1);
    assert.ok(renderAudit(report).includes("\u3010\u672A\u5206\u7C7B\u3011"));
  } finally {
    db.close();
  }
});
ok("\u719F\u9876\u5C42\u662F\u4E3B\u4EBA\u5B9A\u7684\u90A3\u51E0\u652F\uFF08\u6539\u8FD9\u91CC\u8981\u540C\u6B65 system prompt \u7684 path \u51C6\u5219\uFF09", () => {
  assert.ok(\u719F\u9876\u5C42.includes("\u804A\u5929"));
  assert.ok(\u719F\u9876\u5C42.includes("\u81EA\u5DF1\u5E94\u8BE5\u6539\u7684"));
});
console.log(`
\u901A\u8FC7 ${pass} \u9879`);
