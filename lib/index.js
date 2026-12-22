// src/index.ts
import z3 from "@deepseek-ai/schemastery";
import { appendFileSync as appendFileSync6, existsSync as existsSync15, mkdirSync as mkdirSync12, readFileSync as readFileSync15, writeFileSync as writeFileSync8 } from "node:fs";
import { homedir as homedir8 } from "node:os";
import { dirname as dirname13, join as join20 } from "node:path";

// src/store/schema.ts
import { randomUUID } from "node:crypto";
import { join as join3 } from "node:path";

// src/prompt-loader.ts
import { existsSync as existsSync2, readFileSync as readFileSync2 } from "node:fs";
import { join as join2, dirname as dirname2 } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";

// src/home-dir.ts
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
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
function legacyNs() {
  return ["me", "ow-memory"].join("");
}
function legacyHomeNames() {
  return ["." + legacyNs(), ".dsh-" + ["me", "ow"].join("")];
}
function migrateLegacyHome() {
  const oldNs = legacyNs();
  try {
    const legacyPtr = join(dshHomeDir(), "storages", oldNs + "-home.json");
    const parsed = JSON.parse(readFileSync(legacyPtr, "utf8"));
    if (typeof parsed.homeDir === "string") {
      const oldHome = resolve(parsed.homeDir.trim());
      if (isAbsolute(oldHome) && existsSync(oldHome)) {
        let target = oldHome;
        if (resolve(oldHome) === resolve(join(dshHomeDir(), "storages", oldNs))) {
          target = join(dshHomeDir(), "storages", "neko-memory");
          if (!existsSync(target)) {
            cpSync(oldHome, target, { recursive: true, force: false, errorOnExist: false });
          }
        }
        if (existsSync(target)) {
          try {
            const ptr = homePointerFile();
            mkdirSync(dirname(ptr), { recursive: true });
            writeFileSync(
              ptr,
              JSON.stringify({ homeDir: target, migratedFrom: oldHome, migratedAt: (/* @__PURE__ */ new Date()).toISOString(), mode: "copy", files: 0 }, null, 1),
              "utf8"
            );
          } catch {
          }
          return target;
        }
      }
    }
  } catch {
  }
  for (const name2 of legacyHomeNames()) {
    try {
      const old = join(homedir(), name2);
      if (!existsSync(old)) continue;
      if (existsSync(DEFAULT_HOME_DIR)) return void 0;
      cpSync(old, DEFAULT_HOME_DIR, { recursive: true, force: false, errorOnExist: false });
      return DEFAULT_HOME_DIR;
    } catch {
    }
  }
  return void 0;
}
function readHomePointer() {
  try {
    const parsed = JSON.parse(readFileSync(homePointerFile(), "utf8"));
    if (typeof parsed.homeDir === "string") {
      const r = resolve(parsed.homeDir.trim());
      if (isAbsolute(r) && r !== dirname(r) && r !== resolve(homedir()) && existsSync(r)) return r;
    }
  } catch {
  }
  return migrateLegacyHome();
}
function fallbackHomeDir() {
  return envHomeDir() ?? readHomePointer() ?? DEFAULT_HOME_DIR;
}
var active = fallbackHomeDir();
function activeHomeDir() {
  return active;
}
function setActiveHomeDir(dir) {
  active = dir;
}
function dshHomeDir() {
  return process.env.DSH_HOME || join(homedir(), ".dsh");
}
function pluginRootDir() {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..");
}
function homeDirPresets() {
  return {
    default: DEFAULT_HOME_DIR,
    "dsh-storage": join(dshHomeDir(), "storages", "neko-memory"),
    "plugin-root": join(pluginRootDir(), "storage")
  };
}
function resolveHomeDir(value) {
  if (typeof value !== "string") return fallbackHomeDir();
  const v = value.trim();
  if (v === "" || v === "default") return fallbackHomeDir();
  if (v === "dsh-storage" || v === "plugin-root") return homeDirPresets()[v];
  if (!isAbsolute(v)) return fallbackHomeDir();
  const r = resolve(v);
  if (r === dirname(r)) return fallbackHomeDir();
  if (r === resolve(homedir())) return fallbackHomeDir();
  return r;
}
function countFiles(dir) {
  let n = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) n += countFiles(join(dir, e.name));
    else n++;
  }
  return n;
}
function switchHomeDir(target, now = (/* @__PURE__ */ new Date()).toISOString()) {
  const from = active;
  const to = resolve(target);
  if (to === from) return { changed: false, migrated: false, mode: "same", files: 0, from, to };
  try {
    if (existsSync(to) && readdirSync(to).length > 0) {
      active = to;
      return { changed: true, migrated: false, mode: "reused-nonempty", files: 0, from, to };
    }
    let files = 0;
    try {
      files = countFiles(from);
    } catch {
    }
    if (existsSync(to)) {
      try {
        rmdirSync(to);
      } catch {
      }
    }
    let mode = "copy";
    if (!existsSync(to)) {
      mkdirSync(dirname(to), { recursive: true });
      try {
        renameSync(from, to);
        mode = "rename";
      } catch {
      }
    }
    if (mode === "copy") {
      mkdirSync(to, { recursive: true });
      cpSync(from, to, { recursive: true, force: false, errorOnExist: false });
    }
    active = to;
    try {
      const ptr = homePointerFile();
      if (isAbsolute(ptr)) {
        mkdirSync(dirname(ptr), { recursive: true });
        writeFileSync(
          ptr,
          JSON.stringify({ homeDir: to, migratedFrom: from, migratedAt: now, mode, files }, null, 1),
          "utf8"
        );
      }
    } catch {
    }
    try {
      writeFileSync(
        join(to, "home-dir.json"),
        JSON.stringify({ migratedFrom: from, migratedAt: now, mode, files }, null, 1),
        "utf8"
      );
    } catch {
    }
    return { changed: true, migrated: true, mode, files, from, to };
  } catch (e) {
    return {
      changed: false,
      migrated: false,
      mode: "failed",
      files: 0,
      from,
      to,
      error: e instanceof Error ? e.message : String(e)
    };
  }
}

// src/prompt-loader.ts
var PROMPTS_DIR = join2(dirname2(fileURLToPath2(import.meta.url)), "prompts");
function overrideDir() {
  return join2(activeHomeDir(), "prompts");
}
var DEFAULT_LANG = "zh";
var currentLang = DEFAULT_LANG;
function setPromptLang(lang) {
  currentLang = lang;
}
function getPromptLang() {
  return currentLang;
}
var SLOTS = [
  "system-guide",
  "reflect",
  "dream-header",
  "dream-atomic",
  "dream-topic",
  "dream-project-summary",
  "welcome-guide",
  "first-create-notice",
  "external-memory-notice",
  "labels",
  "tools"
];
var SLOT_PARAMS = {
  reflect: ["projectList"],
  "dream-header": ["timestamp", "idx", "total", "roundKind"],
  "dream-topic": ["list"],
  "dream-project-summary": ["projects"],
  "welcome-guide": ["homePath"]
};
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
function resolveSlotText(slot, params = {}, lang = getPromptLang()) {
  const required = SLOT_PARAMS[slot] ?? [];
  for (const p of required) {
    if (!(p in params)) throw new Error(`[neko-memory] \u69FD\u4F4D ${slot} \u7F3A\u5C11\u5FC5\u9700\u5360\u4F4D\u7B26 {${p}}`);
  }
  return fillTemplate(readSlotFile(slot, lang), params);
}
function keyedValue(slot, key, lang = getPromptLang()) {
  const v = resolveKeyedText(slot, lang).get(key);
  if (v === void 0) throw new Error(`[neko-memory] prompt \u6587\u6848\u7F3A\u5931\uFF1A${slot}.md \u7684 "${key}"`);
  return v;
}
function resolveKeyedText(slot, lang = getPromptLang()) {
  return parseKeyValueText(readSlotFile(slot, lang));
}

// src/store/schema.ts
var STATUSES = ["active", "stale", "archived", "candidate", "contested", "superseded", "rejected"];
var LEVELS = ["soul", "user", "project", "fact", "lesson", "topic", "rules"];
var PROJECT_SUBCATEGORIES = ["overview", "structure", "decisions", "quotes", "ops", "todo"];
var lbl = (key, params) => fillTemplate(keyedValue("labels", key), params);
function relativeTime(ms) {
  if (!ms) return lbl("time.none");
  const diff = Date.now() - ms;
  if (diff < 6e4) return lbl("time.justNow");
  if (diff < 36e5) return lbl("time.minutes", { n: String(Math.floor(diff / 6e4)) });
  if (diff < 864e5) return lbl("time.hours", { n: String(Math.floor(diff / 36e5)) });
  if (diff < 30 * 864e5) return lbl("time.days", { n: String(Math.floor(diff / 864e5)) });
  return new Date(ms).toISOString().slice(0, 10);
}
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
function isGlobalScope(field) {
  if (field === null) return true;
  const trimmed = field.trim();
  return trimmed === "" || isGlobalProject(trimmed);
}
function projectList(field) {
  if (!field || isGlobalProject(field)) return [];
  return field.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
}
function projectCovers(field, name2) {
  if (field === null || isGlobalProject(field)) return true;
  return projectList(field).includes(name2);
}
function projectLabel(field) {
  if (isGlobalProject(field)) return globalProjectMarker();
  if (field === null || field === "") return lbl("project.unlabeled");
  return projectList(field).join("/");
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
  path TEXT,
  ask TEXT,
  valid_from INTEGER,
  valid_until INTEGER,
  superseded_by TEXT,
  emotion TEXT,
  evidence TEXT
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
function memoryDbPath(workspace, dir = ".neko-memory") {
  return join3(workspace, dir, "memory.db");
}

// src/store/memory-db.ts
import { mkdirSync as mkdirSync2 } from "node:fs";
import { dirname as dirname4 } from "node:path";
import { DatabaseSync } from "node:sqlite";
var MemoryDb = class {
  db;
  path;
  constructor(path) {
    this.path = path;
    mkdirSync2(dirname4(path), { recursive: true });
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
      at INTEGER NOT NULL,
      before TEXT
    )`);
    try {
      this.db.exec("ALTER TABLE memory_edits ADD COLUMN before TEXT");
    } catch {
    }
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_memory_edits_mid ON memory_edits(memory_id)");
    this.db.exec(`CREATE TABLE IF NOT EXISTS chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session TEXT NOT NULL,
      seq_from INTEGER NOT NULL,
      seq_to INTEGER NOT NULL,
      text TEXT NOT NULL,
      at INTEGER NOT NULL
    )`);
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_chunks_session ON chunks(session)");
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_chunks_seq ON chunks(session, seq_from)");
    this.db.exec(`CREATE TABLE IF NOT EXISTS memory_usage (
      memory_id TEXT PRIMARY KEY,
      level TEXT NOT NULL,
      injected INTEGER NOT NULL DEFAULT 0,
      used INTEGER NOT NULL DEFAULT 0,
      first_at INTEGER NOT NULL,
      last_at INTEGER NOT NULL
    )`);
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_memory_usage_used ON memory_usage(used, injected)");
    this.upgrade();
  }
  /** 写一段原话块（同一会话同一 seq 区间已存在就跳过，防重复回填）。 */
  addChunk(session, seqFrom, seqTo, text, at) {
    const \u6709 = this.p("SELECT id FROM chunks WHERE session = ? AND seq_from = ? AND seq_to = ? LIMIT 1").get(session, seqFrom, seqTo);
    if (\u6709) return false;
    this.p("INSERT INTO chunks (session, seq_from, seq_to, text, at) VALUES (?, ?, ?, ?, ?)").run(session, seqFrom, seqTo, text, at);
    return true;
  }
  /** 取某个会话已有的最大 seq_to（增量回填用：从它往后接着读）。 */
  lastChunkSeq(session) {
    const r = this.p("SELECT MAX(seq_to) AS m FROM chunks WHERE session = ?").get(session);
    const m = Number(r?.m ?? 0);
    return Number.isFinite(m) ? m : 0;
  }
  /** 取全部块（检索用；可选只取某个会话或排除某个会话）。 */
  listChunks(opts = {}) {
    const where = [];
    const args = [];
    if (opts.session) {
      where.push("session = ?");
      args.push(opts.session);
    }
    if (opts.excludeSession) {
      where.push("session <> ?");
      args.push(opts.excludeSession);
    }
    const sql = `SELECT id, session, seq_from, seq_to, text, at FROM chunks${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY at DESC LIMIT ?`;
    const rows = this.p(sql).all(...args, opts.limit ?? 5e3);
    return rows.map((r) => ({
      id: Number(r.id),
      session: String(r.session),
      seqFrom: Number(r.seq_from),
      seqTo: Number(r.seq_to),
      text: String(r.text),
      at: Number(r.at)
    }));
  }
  /** 删掉过老的块（>days 天），防库无限长。 */
  pruneChunks(days = 30) {
    const \u7EBF = Date.now() - days * 864e5;
    const r = this.p("DELETE FROM chunks WHERE at < ?").run(\u7EBF);
    return Number(r?.changes ?? 0);
  }
  /** 注入计数 +1（每次真把这条写进上下文时调用）。 */
  logInjected(level, memoryId, at = Date.now()) {
    this.p(`INSERT INTO memory_usage (memory_id, level, injected, used, first_at, last_at)
      VALUES (?, ?, 1, 0, ?, ?)
      ON CONFLICT(memory_id) DO UPDATE SET injected = injected + 1, last_at = excluded.last_at`).run(memoryId, level, at, at);
  }
  /** 使用计数 +1（我当轮回复里撞上了它的标题/关键词）。 */
  logUsed(level, memoryId, at = Date.now()) {
    this.p(`INSERT INTO memory_usage (memory_id, level, injected, used, first_at, last_at)
      VALUES (?, ?, 1, 1, ?, ?)
      ON CONFLICT(memory_id) DO UPDATE SET used = used + 1, last_at = excluded.last_at`).run(memoryId, level, at, at);
  }
  /** 某条记忆的注入/使用次数。 */
  usageOf(memoryId) {
    const r = this.p("SELECT injected, used, first_at, last_at FROM memory_usage WHERE memory_id = ?").get(memoryId);
    if (!r) return null;
    return { injected: Number(r.injected ?? 0), used: Number(r.used ?? 0), first_at: Number(r.first_at ?? 0), last_at: Number(r.last_at ?? 0) };
  }
  /** 常驻注入却从没被用过（injected >= minInjected 且 used = 0）：体检用。 */
  neverUsed(minInjected = 5, limit = 40) {
    const rows = this.p("SELECT memory_id, level, injected, last_at FROM memory_usage WHERE used = 0 AND injected >= ? ORDER BY injected DESC LIMIT ?").all(minInjected, limit);
    return rows.map((r) => ({ id: String(r.memory_id), level: String(r.level), injected: Number(r.injected ?? 0), last_at: Number(r.last_at ?? 0) }));
  }
  /** 使用统计总览：有多少条被用过、被用得最多的前几条。 */
  usageSummary() {
    const t = this.p("SELECT COUNT(*) AS n, SUM(CASE WHEN used > 0 THEN 1 ELSE 0 END) AS u FROM memory_usage").get();
    const rows = this.p("SELECT memory_id, level, injected, used FROM memory_usage WHERE used > 0 ORDER BY used DESC LIMIT 10").all();
    return {
      tracked: Number(t?.n ?? 0),
      used: Number(t?.u ?? 0),
      top: rows.map((r) => ({ id: String(r.memory_id), level: String(r.level), injected: Number(r.injected ?? 0), used: Number(r.used ?? 0) }))
    };
  }
  /** 记一条改动（工具层每次真落库后调用；无变化不记）。 */
  logEdit(level, memoryId, action, session, before) {
    this.p("INSERT INTO memory_edits (memory_id, level, action, session, at, before) VALUES (?, ?, ?, ?, ?, ?)").run(
      memoryId,
      level,
      action,
      session,
      Date.now(),
      before ?? null
    );
  }
  /** 取某条记忆的改动历史（新→旧，带覆盖前的旧正文）。 */
  editsOf(memoryId, limit = 10) {
    const rows = this.p("SELECT action, session, at, before FROM memory_edits WHERE memory_id = ? ORDER BY at DESC, id DESC LIMIT ?").all(memoryId, limit);
    return rows.map((r) => ({
      action: String(r.action),
      session: r.session == null ? null : String(r.session),
      at: Number(r.at),
      ...r.before == null ? {} : { before: String(r.before) }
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
      if (!cols.has("ask")) {
        this.db.exec(`ALTER TABLE ${level} ADD COLUMN ask TEXT`);
      }
      for (const [col, ddl] of [["valid_from", "INTEGER"], ["valid_until", "INTEGER"], ["superseded_by", "TEXT"], ["evidence", "TEXT"], ["emotion", "TEXT"]]) {
        if (!cols.has(col)) this.db.exec(`ALTER TABLE ${level} ADD COLUMN ${col} ${ddl}`);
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
      path: row.path ?? null,
      ask: row.ask ?? null,
      valid_from: row.valid_from ?? null,
      valid_until: row.valid_until ?? null,
      superseded_by: row.superseded_by ?? null,
      evidence: row.evidence ?? null,
      emotion: row.emotion ?? null
    };
    this.db.prepare(
      `INSERT INTO ${full.level} (id, title, content, importance, keywords, status, source_session, hit_count, created_at, updated_at, last_accessed_at, due_at, path, ask
          ${full.level === "project" ? ", project, subcategory" : ""}
          ${full.level === "fact" || full.level === "lesson" || full.level === "rules" ? ", project" : ""}
          ${full.level === "lesson" ? ", corrected" : ""}
          ${full.level === "topic" ? ", goal, project" : ""}
          , valid_from, valid_until, superseded_by, evidence, emotion
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
          ${full.level === "project" ? ", ?, ?" : ""}
          ${full.level === "fact" || full.level === "lesson" || full.level === "rules" ? ", ?" : ""}
          ${full.level === "lesson" ? ", ?" : ""}
          ${full.level === "topic" ? ", ?, ?" : ""}
          , ?, ?, ?, ?, ?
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
      full.ask,
      ...full.level === "project" ? [full.project ?? "", full.subcategory] : [],
      ...full.level === "fact" || full.level === "lesson" || full.level === "rules" ? [full.project] : [],
      ...full.level === "lesson" ? [full.corrected] : [],
      ...full.level === "topic" ? [full.goal, full.project] : [],
      full.valid_from,
      full.valid_until,
      full.superseded_by,
      full.evidence,
      full.emotion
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
    if (patch.ask !== void 0) push("ask", patch.ask);
    if (patch.valid_from !== void 0) push("valid_from", patch.valid_from);
    if (patch.valid_until !== void 0) push("valid_until", patch.valid_until);
    if (patch.superseded_by !== void 0) push("superseded_by", patch.superseded_by);
    if (patch.evidence !== void 0) push("evidence", patch.evidence);
    if (patch.emotion !== void 0) push("emotion", patch.emotion);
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
  /** 可检索条目：active/candidate/contested + project.subcategory='todo' 的 stale（视为 done 参与检索）。
   *  （用户拍板：todo 过时=finish 可检索，其他类别过时不检索。）
   *  2026-12-08：候选人/有争议也进候选池（会被标出来，但不被当真）；有效期过了的不参与。 */
  listSearchable(level) {
    const now = Date.now();
    const \u672A\u8FC7\u671F = "valid_until IS NULL OR valid_until > ?";
    const active2 = this.p(`SELECT * FROM ${level} WHERE status IN ('active', 'candidate', 'contested') AND (${\u672A\u8FC7\u671F}) ORDER BY created_at DESC`).all(now).map((r) => this.fromRow(level, r));
    if (level !== "project") return active2;
    const todoDone = this.p(`SELECT * FROM project WHERE status = 'stale' AND subcategory = 'todo' AND (${\u672A\u8FC7\u671F})`).all(now).map((r) => this.fromRow("project", r));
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
  claimDream(sessionId, owner, T6, leaseMs) {
    this.db.prepare(`INSERT OR IGNORE INTO windows (session_id, workspace, last_event_time, last_dream_time) VALUES (?, NULL, 0, NULL)`).run(sessionId);
    const now = Date.now();
    return this.db.prepare(
      `UPDATE windows SET dream_owner = ?, dream_started_at = ?, dream_progress_at = ?, dream_group_idx = 0, dream_T = ?
           WHERE session_id = ? AND (dream_owner IS NULL OR dream_progress_at IS NULL OR dream_progress_at <= ?)`
    ).run(owner, now, now, T6, sessionId, now - leaseMs).changes === 1;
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
  recordDreamFailure(sessionId, T6) {
    const prevT = this.p(`SELECT value FROM dream_meta WHERE key = ?`).get(`dreamfail_t:${sessionId}`);
    const prevC = this.p(`SELECT value FROM dream_meta WHERE key = ?`).get(`dreamfail_c:${sessionId}`);
    const count = prevT !== void 0 && prevT.value === T6 && prevC !== void 0 && typeof prevC.value === "number" && prevC.value >= 1 ? prevC.value + 1 : 1;
    this.db.prepare(`INSERT INTO dream_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(`dreamfail_t:${sessionId}`, T6);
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
      path: typeof r.path === "string" && r.path ? r.path : null,
      ask: typeof r.ask === "string" && r.ask ? r.ask : null,
      valid_from: r.valid_from == null ? null : Number(r.valid_from),
      valid_until: r.valid_until == null ? null : Number(r.valid_until),
      superseded_by: typeof r.superseded_by === "string" && r.superseded_by ? r.superseded_by : null,
      evidence: typeof r.evidence === "string" && r.evidence ? r.evidence : null,
      emotion: typeof r.emotion === "string" && r.emotion ? r.emotion : null
    };
  }
};

// src/store/path.ts
import { cpSync as cpSync3, existsSync as existsSync5, mkdirSync as mkdirSync4, renameSync as renameSync4, statSync as statSync2 } from "node:fs";
import { join as join6 } from "node:path";

// src/trust.ts
import { createHash } from "node:crypto";
import { existsSync as existsSync4, mkdirSync as mkdirSync3, readFileSync as readFileSync3, readdirSync as readdirSync2, renameSync as renameSync3, writeFileSync as writeFileSync2 } from "node:fs";
import { join as join5 } from "node:path";
function normalizeWorkspacePath(p) {
  return p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}
var markersDir = null;
function enableWorkspaceTrust(homeDir = activeHomeDir()) {
  const dir = join5(homeDir, "trusted-workspaces");
  try {
    mkdirSync3(dir, { recursive: true });
    markersDir = dir;
  } catch {
    markersDir = null;
  }
}
function markerPath(ws) {
  const hash = createHash("sha256").update(normalizeWorkspacePath(ws)).digest("hex");
  return join5(markersDir, `${hash}.json`);
}
function readMarker(ws) {
  try {
    const parsed = JSON.parse(readFileSync3(markerPath(ws), "utf8"));
    if (parsed === null || typeof parsed !== "object" || typeof parsed.path !== "string") return void 0;
    return parsed;
  } catch {
    return void 0;
  }
}
function writeMarker(ws, marker) {
  const target = markerPath(ws);
  const tmp = `${target}.tmp`;
  writeFileSync2(tmp, JSON.stringify(marker, null, 1), "utf8");
  renameSync3(tmp, target);
}
function isTrustedWorkspace(ws) {
  if (markersDir === null) return true;
  const marker = readMarker(ws);
  return marker !== void 0 && typeof marker.trustedAt === "number";
}
function isUntrustedMemoryWorkspace(ws) {
  return !isTrustedWorkspace(ws);
}
function trustWorkspace(ws, source = "neko-trust") {
  if (markersDir === null) return false;
  try {
    const existing = readMarker(ws);
    if (existing !== void 0 && typeof existing.trustedAt === "number") return true;
    writeMarker(ws, { ...existing, path: ws, trustedAt: Date.now(), trustedSource: source });
    return true;
  } catch {
    return false;
  }
}
var CREATION_DIR_IGNORE = /* @__PURE__ */ new Set(["memory.db", "memory.db-wal", "memory.db-shm", "memory.db.tmp", "dream-debug.log"]);
function registerCreatedWorkspace(workspace, dir) {
  if (markersDir === null) return;
  if (isTrustedWorkspace(workspace)) return;
  try {
    const dirPath = join5(workspace, dir);
    if (existsSync4(dirPath)) {
      for (const entry of readdirSync2(dirPath)) {
        if (!CREATION_DIR_IGNORE.has(entry)) return;
      }
    }
    trustWorkspace(workspace, "created-empty");
  } catch {
  }
}
function hasExternalNoticeShown(ws) {
  if (markersDir === null) return true;
  return typeof readMarker(ws)?.noticedAt === "number";
}
function markExternalNoticeShown(ws) {
  if (markersDir === null) return;
  try {
    const existing = readMarker(ws);
    if (existing === void 0) {
      writeMarker(ws, { path: ws, noticedAt: Date.now() });
    } else if (typeof existing.noticedAt !== "number") {
      writeMarker(ws, { ...existing, noticedAt: Date.now() });
    }
  } catch {
  }
}
function seedTrustedWorkspaces(indexFile = join5(activeHomeDir(), "window-index.json")) {
  if (markersDir === null) return { trusted: 0, listed: 0 };
  let parsed;
  try {
    parsed = JSON.parse(readFileSync3(indexFile, "utf8"));
  } catch {
    return { trusted: 0, listed: 0 };
  }
  if (parsed === null || typeof parsed !== "object") return { trusted: 0, listed: 0 };
  const workspaces = /* @__PURE__ */ new Set();
  for (const ws of Object.values(parsed)) {
    if (typeof ws === "string" && ws.length > 0) workspaces.add(ws);
  }
  let trusted = 0;
  for (const ws of workspaces) {
    if (trustWorkspace(ws, "window-index-seed")) trusted += 1;
  }
  return { trusted, listed: workspaces.size };
}
function trustCommandDefinition() {
  return {
    name: "neko-trust",
    description: "\u4FE1\u4EFB\u5F53\u524D\u5DE5\u4F5C\u533A\u81EA\u5E26\u7684\u8BB0\u5FC6\u5E93\uFF08.neko-memory \u975E\u672C\u673A\u521B\u5EFA\u65F6,neko-memory \u4F1A\u6682\u505C\u6CE8\u5165/\u68C0\u7D22/\u6574\u7406;\u6267\u884C\u672C\u547D\u4EE4\u6062\u590D,\u5373\u523B\u751F\u6548,\u65E0\u9700\u91CD\u542F\uFF09\u3002",
    handler(invocation) {
      const agent = invocation?.agent;
      const cwd = agent?.session?.header?.cwd;
      if (typeof cwd !== "string" || cwd.length === 0) {
        return { kind: "error", text: "/neko-trust \u65E0\u6CD5\u786E\u5B9A\u5F53\u524D\u7A97\u53E3\u7684\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09\u3002" };
      }
      if (markersDir === null) {
        return { kind: "error", text: "/neko-trust \u4E0D\u53EF\u7528\uFF1A\u4FE1\u4EFB\u95E8\u672A\u542F\u7528\uFF08\u672C\u5B9E\u4F8B\u672A\u5B8C\u6210\u88C5\u914D\uFF09\u3002" };
      }
      if (isTrustedWorkspace(cwd)) return { kind: "success", text: "\u6B64\u5DE5\u4F5C\u533A\u7684\u8BB0\u5FC6\u5E93\u5DF2\u5728\u4FE1\u4EFB\u540D\u5355\u4E2D\uFF0C\u65E0\u9700\u91CD\u590D\u4FE1\u4EFB\u3002" };
      const ok = trustWorkspace(cwd, "neko-trust");
      return ok ? { kind: "success", text: "\u5DF2\u4FE1\u4EFB\u6B64\u5DE5\u4F5C\u533A\u7684\u8BB0\u5FC6\u5E93\uFF1A\u6CE8\u5165 / \u68C0\u7D22 / \u6574\u7406 / \u5199\u5165\u5373\u523B\u6062\u590D\uFF0C\u65E0\u9700\u91CD\u542F\u3002" } : { kind: "error", text: "/neko-trust \u5199\u5165\u4FE1\u4EFB\u6CE8\u518C\u8868\u5931\u8D25\uFF08\u5168\u5C40\u76EE\u5F55\u4E0D\u53EF\u5199\uFF1F\uFF09\uFF0C\u8BF7\u68C0\u67E5 neko-memory \u5168\u5C40\u76EE\u5F55\u6743\u9650\u3002" };
    }
  };
}

// src/store/path.ts
var dbCache = /* @__PURE__ */ new Map();
function migrateLegacyWorkspace(workspace, dir) {
  if (dir !== ".neko-memory") return false;
  const key = `${workspace}\0${dir}`;
  if (migratedWorkspaces.has(key)) return false;
  migratedWorkspaces.add(key);
  try {
    const legacyDir = join6(workspace, ".dsh-" + ["me", "ow"].join(""));
    if (!existsSync5(legacyDir)) return false;
    const target = join6(workspace, dir);
    if (existsSync5(join6(target, "memory.db"))) return false;
    mkdirSync4(target, { recursive: true });
    cpSync3(legacyDir, target, { recursive: true, force: false, errorOnExist: false });
    return true;
  } catch {
    return false;
  }
}
var migratedWorkspaces = /* @__PURE__ */ new Set();
function getDb(workspace, dir = ".neko-memory") {
  const key = `${workspace}\0${dir}`;
  let db = dbCache.get(key);
  if (!db) {
    const migrated = migrateLegacyWorkspace(workspace, dir);
    const path = memoryDbPath(workspace, dir);
    const creating = !existsSync5(path);
    db = new MemoryDb(path);
    if (creating) registerCreatedWorkspace(workspace, dir);
    else if (migrated) trustWorkspace(workspace, "legacy-migrated");
    dbCache.set(key, db);
  }
  return db;
}
function closeAllDbs() {
  for (const db of dbCache.values()) db.close();
  dbCache.clear();
}
function backupMemoryDb(workspace, dir = ".neko-memory") {
  try {
    const dbPath = memoryDbPath(workspace, dir);
    if (!existsSync5(dbPath)) return false;
    const bakPath = `${dbPath}.bak`;
    let dataMtime = statSync2(dbPath).mtimeMs;
    const walPath = `${dbPath}-wal`;
    if (existsSync5(walPath)) dataMtime = Math.max(dataMtime, statSync2(walPath).mtimeMs);
    if (existsSync5(bakPath) && statSync2(bakPath).mtimeMs >= dataMtime) return false;
    const tmp = `${bakPath}.tmp`;
    getDb(workspace, dir).vacuumInto(tmp);
    renameSync4(tmp, bakPath);
    return true;
  } catch {
    return false;
  }
}
var dreamWorkspace = null;
function getDreamWorkspace() {
  return dreamWorkspace;
}

// src/store/primary.ts
import { mkdirSync as mkdirSync5, readFileSync as readFileSync4, writeFileSync as writeFileSync3 } from "node:fs";
import { dirname as dirname6, join as join7 } from "node:path";
var \u6587\u4EF6 = (home) => join7(home, "primary.json");
function \u8BFB\u4E3B\u5E93(home = activeHomeDir()) {
  try {
    const j = JSON.parse(readFileSync4(\u6587\u4EF6(home), "utf8"));
    if (j && typeof j.workspace === "string" && j.workspace) {
      return { workspace: j.workspace, dir: j.dir || ".neko-memory" };
    }
  } catch {
  }
  return null;
}
function \u8BBE\u4E3B\u5E93(workspace, dir, home = activeHomeDir()) {
  \u767B\u8BB0(home, workspace, dir);
}
function \u767B\u8BB0(home, workspace, dir) {
  try {
    mkdirSync5(dirname6(\u6587\u4EF6(home)), { recursive: true });
    writeFileSync3(\u6587\u4EF6(home), JSON.stringify({ workspace, dir }, null, 2), "utf8");
  } catch {
  }
}
function \u4E3B\u5E93\u884C(workspace, dir, home = activeHomeDir()) {
  const p = \u8BFB\u4E3B\u5E93(home);
  if (!p) {
    try {
      const \u672C\u5E93 = getDb(workspace, dir);
      if (\u672C\u5E93.list("fact", { status: "active" }).length > 0 || \u672C\u5E93.list("lesson", { status: "active" }).length > 0) {
        \u767B\u8BB0(home, workspace, dir);
      }
    } catch {
    }
    return [];
  }
  if (p.workspace === workspace) return [];
  try {
    const db = getDb(p.workspace, p.dir);
    return [
      ...db.list("fact", { status: "active" }),
      ...db.list("lesson", { status: "active" }),
      ...db.list("topic", { status: "active" }),
      ...db.list("project", { status: "active" })
    ];
  } catch {
    return [];
  }
}

// src/backup.ts
import { createHash as createHash2 } from "node:crypto";
import { existsSync as existsSync6, mkdirSync as mkdirSync7, readdirSync as readdirSync3, readFileSync as readFileSync5, rmSync, statSync as statSync3 } from "node:fs";
import { basename, dirname as dirname8, join as join9 } from "node:path";
import { DatabaseSync as DatabaseSync2 } from "node:sqlite";

// src/core/footprint.ts
import { appendFileSync, mkdirSync as mkdirSync6 } from "node:fs";
import { dirname as dirname7, join as join8 } from "node:path";
function \u811A\u5370\u884C(msg) {
  try {
    const file = join8(activeHomeDir(), "footprint.log");
    mkdirSync6(dirname7(file), { recursive: true });
    appendFileSync(file, `[${(/* @__PURE__ */ new Date()).toISOString()}] ${msg}
`);
  } catch {
  }
}

// src/backup.ts
var \u9ED8\u8BA4keep = 3;
var \u9ED8\u8BA4weeklyKeep = 8;
function readBackupConfig(homeDir) {
  const file = join9(homeDir, "backup-dir.json");
  if (!existsSync6(file)) return {};
  try {
    const raw = readFileSync5(file, "utf8").replace(/^\uFEFF/, "");
    const o = JSON.parse(raw);
    const cfg = {};
    if (typeof o.dir === "string" && o.dir.trim()) cfg.dir = o.dir.trim();
    if (typeof o.keep === "number" && Number.isFinite(o.keep)) cfg.keep = Math.max(1, Math.floor(o.keep));
    if (typeof o.weeklyDir === "string" && o.weeklyDir.trim()) cfg.weeklyDir = o.weeklyDir.trim();
    if (typeof o.weeklyKeep === "number" && Number.isFinite(o.weeklyKeep)) cfg.weeklyKeep = Math.max(0, Math.floor(o.weeklyKeep));
    return cfg;
  } catch {
    return {};
  }
}
function workspaceSlug(workspace) {
  const norm = workspace.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const tail = basename(norm).replace(/[^\p{L}\p{N}_.-]+/gu, "-").slice(0, 24) || "ws";
  const hash = createHash2("sha1").update(norm).digest("hex").slice(0, 8);
  return `${tail}-${hash}`;
}
function \u65E5\u671F\u6233(now) {
  const d = new Date(now);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}
function snapshot(dbPath, destFile) {
  if (existsSync6(destFile)) return 0;
  mkdirSync7(dirname8(destFile), { recursive: true });
  const db = new DatabaseSync2(dbPath);
  try {
    db.exec(`VACUUM INTO '${destFile.replace(/'/g, "''")}'`);
  } finally {
    db.close();
  }
  return existsSync6(destFile) ? statSync3(destFile).size : 0;
}
function \u9A8C\u5FEB\u7167(file) {
  if (!existsSync6(file)) return { ok: false, rows: 0, error: "\u5907\u4EFD\u6587\u4EF6\u4E0D\u5B58\u5728" };
  let db = null;
  try {
    db = new DatabaseSync2(file, { readOnly: true });
    const check = db.prepare("PRAGMA quick_check").get();
    const \u7ED3\u8BBA = String(Object.values(check ?? {})[0] ?? "");
    if (\u7ED3\u8BBA && \u7ED3\u8BBA !== "ok") return { ok: false, rows: 0, error: `quick_check: ${\u7ED3\u8BBA}` };
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    let rows = 0;
    for (const t of tables) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(t.name)) continue;
      const r = db.prepare(`SELECT COUNT(*) AS n FROM "${t.name}"`).get();
      rows += Number(r?.n ?? 0);
    }
    return { ok: true, rows };
  } catch (error) {
    return { ok: false, rows: 0, error: String(error?.message ?? error) };
  } finally {
    try {
      db?.close();
    } catch {
    }
  }
}
function \u6E05\u7406(destDir, keep) {
  if (!existsSync6(destDir)) return [];
  const files = readdirSync3(destDir).filter((f) => /^mem-\d{8}\.db$/.test(f)).sort().reverse();
  const out = [];
  for (const f of files.slice(keep)) {
    try {
      rmSync(join9(destDir, f), { force: true });
      out.push(join9(destDir, f));
    } catch {
    }
  }
  return out;
}
function runBackups(opts) {
  \u811A\u5370\u884C("start backup.run");
  const now = opts.now ?? Date.now();
  const cfg = opts.config ?? readBackupConfig(opts.homeDir);
  const root = cfg.dir || join9(opts.homeDir, "backups");
  const keep = cfg.keep ?? \u9ED8\u8BA4keep;
  const weeklyRoot = cfg.weeklyDir || join9(root, "weekly");
  const weeklyKeep = cfg.weeklyKeep ?? \u9ED8\u8BA4weeklyKeep;
  const stamp = \u65E5\u671F\u6233(now);
  const \u662F\u5468\u4E00 = new Date(now).getDay() === 1;
  const report = { done: [], skipped: [], failed: [], pruned: [], drills: [] };
  const seen = /* @__PURE__ */ new Set();
  for (const ws of opts.workspaces) {
    if (!ws || seen.has(ws)) continue;
    seen.add(ws);
    const dbPath = join9(ws, opts.projectDir, "memory.db");
    if (!existsSync6(dbPath)) continue;
    const slug = workspaceSlug(ws);
    const dailyDir = join9(root, slug);
    const daily = join9(dailyDir, `mem-${stamp}.db`);
    try {
      const size = snapshot(dbPath, daily);
      if (size > 0) report.done.push(daily);
      else report.skipped.push(daily);
      if (size > 0) report.drills.push({ file: daily, ...\u9A8C\u5FEB\u7167(daily) });
      report.pruned.push(...\u6E05\u7406(dailyDir, keep));
      if (\u662F\u5468\u4E00 && weeklyKeep > 0) {
        const weeklyDir = join9(weeklyRoot, slug);
        const weekly = join9(weeklyDir, `mem-${stamp}.db`);
        const wsize = snapshot(dbPath, weekly);
        if (wsize > 0) {
          report.done.push(weekly);
          report.drills.push({ file: weekly, ...\u9A8C\u5FEB\u7167(weekly) });
        }
        report.pruned.push(...\u6E05\u7406(weeklyDir, weeklyKeep));
      }
    } catch (error) {
      report.failed.push({ db: dbPath, error: String(error?.message ?? error) });
    }
  }
  \u811A\u5370\u884C("end   backup.run");
  return report;
}

// src/delegate.ts
function parseModelSpec(spec) {
  const trimmed = spec?.trim();
  if (!trimmed) return void 0;
  const idx = trimmed.indexOf("/");
  if (idx > 0 && idx < trimmed.length - 1) {
    return { provider: trimmed.slice(0, idx), model: trimmed.slice(idx + 1) };
  }
  return { model: trimmed };
}
var REFLECT_DELEGATE_MARKER = "\u3010\u8BB0\u5FC6\u53CD\u601D\u6807\u8BB0\u3011";
var DREAM_DELEGATE_MARKER = "\u3010\u8BB0\u5FC6\u6574\u7406\u6807\u8BB0\u3011";
var REFLECT_DONE_DELEGATE_MARKER = "\u3010\u8BB0\u5FC6\u53CD\u601D\u5B8C\u6210\u6807\u8BB0\u3011";

// src/defaults.ts
var DEFAULT_RULES_REVIEW_DAYS = 2;
var CONFIG_DEFAULTS = {
  enabled: true,
  projectDir: ".neko-memory",
  hitTopK: 3,
  titleMax: 40,
  reflect: true,
  reflectTurns: 7,
  autoMigrate: true,
  /** 全局目录选择：''=默认（平台用户主目录）；预设标记或绝对路径见 home-dir.ts。
   *  恢复默认写入 ''（而非删字段）=回落平台默认目录。 */
  homeDir: "",
  dream: {
    enabled: true,
    idleMinutes: 180,
    suppressWindows: [{ start: "09:00", end: "12:00" }, { start: "14:00", end: "18:00" }],
    suppressLeadMinutes: 15,
    checkMinutes: 15,
    timeZone: "Asia/Shanghai",
    rulesReviewDays: DEFAULT_RULES_REVIEW_DAYS
  },
  delegate: { model: "" },
  /** 记忆库自动备份（默认开）：每次 dream 收尾把 memory.db 快照轮转到
   *  memory.db.bak（VACUUM INTO 一致性备份）。库在工作区里、误删不 recover，所以默认保护。 */
  backup: { enabled: true },
  /** 工作区停用名单（#28）：列出的工作区（cwd 归一匹配）完全停用记忆——读/整理/写
   *  全部拒绝（含手动 /dream）。用于一次性任务的工作区，避免污染记忆库。 */
  disabledWorkspaces: [],
  /** 当前心情从哪个文件读（空 = mood-core 的 state.json）：换了别的心情插件就配这里，
   *  写成 `{mood,strength}` 或 mood-core 的 `{当前,分数}` 都认。读不到只少了「同向优先」，
   *  检索照常跑（静默退化，README 有说明）。 */
  moodStateFile: ""
};

// src/migrate-v0.ts
import { zstdCompressSync, zstdDecompressSync, constants } from "node:zlib";
import { readdirSync as readdirSync4, readFileSync as readFileSync6, writeFileSync as writeFileSync4, existsSync as existsSync7, mkdirSync as mkdirSync8, copyFileSync, renameSync as renameSync5, statSync as statSync4 } from "node:fs";
import { join as join10, relative, dirname as dirname9 } from "node:path";
import { homedir as homedir2 } from "node:os";
var PLUGIN = "neko-memory";
var META_SECTION_NAME = "__meta__";
var PLUGIN_MARKER = `"plugin":"${PLUGIN}"`;
var MEMORY_KEY = '"memory":';
var SECTIONS_KEY = '"sections":[';
var STATE_FILE = "migrate-v0-state.json";
var ZSTD_MAGIC = 4247762216;
var CHECKSUM_OPTIONS = { params: { [constants.ZSTD_c_checksumFlag]: 1 } };
function statePath() {
  return join10(activeHomeDir(), STATE_FILE);
}
function readMigrateState() {
  try {
    return JSON.parse(readFileSync6(statePath(), "utf8"));
  } catch {
    return {};
  }
}
function writeMigrateState(state) {
  const p = statePath();
  mkdirSync8(dirname9(p), { recursive: true });
  writeFileSync4(p, JSON.stringify(state, null, 1), "utf8");
}
function scanFrames(buf) {
  const frames = [];
  let offset = 0;
  while (offset < buf.length) {
    const start = offset;
    if (buf.length - offset < 4) throw new Error("torn frame header");
    if (buf.readUInt32LE(offset) !== ZSTD_MAGIC) throw new Error(`invalid frame magic at byte ${offset}`);
    offset += 4;
    if (offset === buf.length) throw new Error("torn frame after magic");
    const descriptor = buf.readUInt8(offset);
    offset += 1;
    if ((descriptor & 24) !== 0) throw new Error("reserved frame-header bit");
    const contentSizeFlag = descriptor >>> 6;
    const singleSegment = (descriptor & 32) !== 0;
    const checksum = (descriptor & 4) !== 0;
    const dictionaryFlag = descriptor & 3;
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag;
    const contentSizeBytes = contentSizeFlag === 0 ? singleSegment ? 1 : 0 : 1 << contentSizeFlag;
    const remainingHeaderBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes;
    if (buf.length - offset < remainingHeaderBytes) throw new Error("torn frame header fields");
    offset += remainingHeaderBytes;
    for (; ; ) {
      if (buf.length - offset < 3) throw new Error("torn block header");
      const blockHeader = buf.readUIntLE(offset, 3);
      offset += 3;
      const lastBlock = (blockHeader & 1) !== 0;
      const blockType = blockHeader >>> 1 & 3;
      const blockSize = blockHeader >>> 3;
      if (blockType === 3) throw new Error("reserved block type");
      const payloadBytes = blockType === 1 ? 1 : blockSize;
      if (buf.length - offset < payloadBytes) throw new Error("torn block payload");
      offset += payloadBytes;
      if (lastBlock) break;
    }
    if (checksum) {
      if (buf.length - offset < 4) throw new Error("torn checksum");
      offset += 4;
    }
    frames.push({ start, end: offset });
  }
  return frames;
}
function decompressAllFrames(buf) {
  const frames = scanFrames(buf);
  const parts = [];
  for (const f of frames) parts.push(zstdDecompressSync(buf.subarray(f.start, f.end)));
  return Buffer.concat(parts);
}
var compressFrame = (input) => zstdCompressSync(input, CHECKSUM_OPTIONS);
function collectPluginMemories(node, hits) {
  if (Array.isArray(node)) {
    for (const v of node) collectPluginMemories(v, hits);
    return;
  }
  if (node && typeof node === "object") {
    const o = node;
    if (o.kind === "plugin" && o.plugin === PLUGIN && Object.prototype.hasOwnProperty.call(o, "memory")) {
      hits.push({ form: o.form, memory: o.memory });
    }
    for (const k of Object.keys(o)) collectPluginMemories(o[k], hits);
  }
}
function balancedObjectAt(line, fromIdx) {
  const objStart = line.lastIndexOf("{", fromIdx);
  if (objStart < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = objStart; i < line.length; i++) {
    const ch = line[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") {
      depth--;
      if (depth === 0) return { objStart, objText: line.slice(objStart, i + 1) };
    }
  }
  return null;
}
function balancedValueEnd(text, valueStart) {
  let depth = 0, inStr = false, esc = false;
  for (let i = valueStart; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") {
      if (depth === 0) return i;
      depth--;
      if (depth === 0) return i + 1;
    } else if (ch === "," && depth === 0) return i;
  }
  return -1;
}
function locateNextMemory(out) {
  let searchFrom = 0;
  for (let guard = 0; guard < 50; guard++) {
    const pluginIdx = out.indexOf(PLUGIN_MARKER, searchFrom);
    if (pluginIdx < 0) return null;
    searchFrom = pluginIdx + 1;
    const obj = balancedObjectAt(out, pluginIdx);
    if (!obj) continue;
    let parsedObj;
    try {
      parsedObj = JSON.parse(obj.objText);
    } catch {
      continue;
    }
    if (!parsedObj || parsedObj.plugin !== PLUGIN || !Object.prototype.hasOwnProperty.call(parsedObj, "memory")) continue;
    const memKeyRel = obj.objText.indexOf(MEMORY_KEY);
    if (memKeyRel < 0) continue;
    const valStartRel = memKeyRel + MEMORY_KEY.length;
    const valEndRel = balancedValueEnd(obj.objText, valStartRel);
    if (valEndRel < 0) continue;
    const valueText = obj.objText.slice(valStartRel, valEndRel);
    const hasSections = Array.isArray(parsedObj.sections);
    let sectionsInsertAt = -1;
    let sectionsEmpty = false;
    if (hasSections) {
      const sKeyRel = obj.objText.indexOf(SECTIONS_KEY, valEndRel);
      if (sKeyRel < 0) return { memoryStart: -1, memoryEnd: -1, valueText: "", hasSections, sectionsInsertAt: -1, sectionsEmpty, refusal: "sections-array-but-no-key-after-memory" };
      sectionsInsertAt = obj.objStart + sKeyRel + SECTIONS_KEY.length;
      sectionsEmpty = out[sectionsInsertAt] === "]";
      if (sectionsInsertAt < obj.objStart + valEndRel) return { memoryStart: -1, memoryEnd: -1, valueText: "", hasSections, sectionsInsertAt: -1, sectionsEmpty, refusal: "sections-before-memory" };
    }
    return { memoryStart: obj.objStart + memKeyRel, memoryEnd: obj.objStart + valEndRel, valueText, hasSections, sectionsInsertAt, sectionsEmpty, form: parsedObj.form };
  }
  return null;
}
function removeMemberAt(line, memStart, memEnd) {
  if (line[memEnd] === ",") return line.slice(0, memStart) + line.slice(memEnd + 1);
  if (line[memStart - 1] === ",") return line.slice(0, memStart - 1) + line.slice(memEnd);
  return line.slice(0, memStart) + line.slice(memEnd);
}
function migrateLine(line) {
  if (!line.includes(PLUGIN_MARKER) || !line.includes(MEMORY_KEY)) return { line, changed: 0 };
  let parsed;
  try {
    parsed = JSON.parse(line);
  } catch {
    return { line, changed: 0, note: "unparsable-line" };
  }
  const pre = [];
  collectPluginMemories(parsed, pre);
  if (pre.length === 0) return { line, changed: 0 };
  const preCanons = new Set(pre.map((p) => JSON.stringify(p.memory)));
  let out = line;
  let changed = 0;
  for (let guard = 0; guard < 10; guard++) {
    const loc = locateNextMemory(out);
    if (!loc) break;
    if (loc.refusal) return { line, changed, note: "refused:" + loc.refusal };
    let memVal;
    try {
      memVal = JSON.parse(loc.valueText);
    } catch {
      return { line, changed, note: "memory-value-unparsable" };
    }
    if (!preCanons.has(JSON.stringify(memVal))) return { line, changed, note: "byte-structure-mismatch" };
    if (loc.hasSections) {
      if (loc.form !== "snapshot") return { line, changed, note: "sections-with-form-" + loc.form };
      const metaSection = `{"name":"${META_SECTION_NAME}","text":${JSON.stringify(loc.valueText)}}`;
      out = out.slice(0, loc.sectionsInsertAt) + metaSection + (loc.sectionsEmpty ? "" : ",") + out.slice(loc.sectionsInsertAt);
      out = removeMemberAt(out, loc.memoryStart, loc.memoryEnd);
    } else if (loc.form === "notice") {
      out = removeMemberAt(out, loc.memoryStart, loc.memoryEnd);
    } else {
      return { line, changed, note: "unsupported-form-" + loc.form };
    }
    changed++;
  }
  if (changed === 0) return { line, changed: 0, note: "located-but-not-migrated" };
  let reparsed;
  try {
    reparsed = JSON.parse(out);
  } catch {
    return { line, changed: 0, note: "post-parse-failed" };
  }
  const leftover = [];
  collectPluginMemories(reparsed, leftover);
  if (leftover.length > 0) return { line, changed: 0, note: "post-memory-remains" };
  return { line: out, changed };
}
function listSessionFiles(home) {
  const files = [];
  for (const rootName of ["sessions", "archived-sessions"]) {
    const root = join10(home, rootName);
    if (!existsSync7(root)) continue;
    for (const proj of readdirSync4(root)) {
      const projDir = join10(root, proj);
      let st;
      try {
        st = statSync4(projDir);
      } catch {
        continue;
      }
      if (!st.isDirectory()) continue;
      for (const sid of readdirSync4(projDir)) {
        const f = join10(projDir, sid, "session.jsonl.zstd");
        if (existsSync7(f)) files.push(f);
      }
    }
  }
  return files;
}
function backupPathFor(home, file) {
  const rel = relative(home, file);
  if (rel.startsWith("..")) return file + ".pre-migrate.bak";
  return join10(home, "pre-migrate-backup", rel);
}
function processFile(home, file, log) {
  const rawBuf = readFileSync6(file);
  const raw = decompressAllFrames(rawBuf).toString("utf8");
  if (!raw.includes(PLUGIN_MARKER) || !raw.includes(MEMORY_KEY)) return { migrated: 0 };
  const lines = raw.split("\n");
  let changed = 0;
  const notes = [];
  const outLines = lines.map((l) => {
    if (!l.includes(PLUGIN_MARKER) || !l.includes(MEMORY_KEY)) return l;
    try {
      const r = migrateLine(l);
      if (r.note) notes.push(r.note);
      if (r.changed > 0) {
        changed += r.changed;
        return r.line;
      }
      return l;
    } catch (e) {
      notes.push("line-error: " + (e instanceof Error ? e.message : String(e)));
      return l;
    }
  });
  if (changed === 0) return { migrated: 0, note: notes.join(";") };
  const backup = backupPathFor(home, file);
  mkdirSync8(dirname9(backup), { recursive: true });
  if (!existsSync7(backup)) copyFileSync(file, backup);
  const headerLine = outLines[0] ?? "";
  const bodyText = outLines.length > 1 ? outLines.slice(1).join("\n") : "";
  const headerFrame = compressFrame(Buffer.from(headerLine + "\n", "utf8"));
  const frames = [headerFrame];
  if (bodyText.length > 0) frames.push(compressFrame(Buffer.from(bodyText, "utf8")));
  const outBuf = Buffer.concat(frames);
  const tmpOut = file + ".migrated.tmp.zst";
  writeFileSync4(tmpOut, outBuf);
  renameSync5(tmpOut, file);
  log(`migrated ${changed} line(s) in ${file}`);
  return { migrated: changed };
}
async function ensureV0SessionsMigrated(projectDir, log) {
  const state = readMigrateState();
  if (state.migrated === true) return { ran: false, reason: "already-migrated" };
  const home = process.env.DSH_HOME || join10(homedir2(), ".dsh");
  if (!existsSync7(home)) {
    log("neko-memory migrate-v0: DSH_HOME not found, skip");
    return { ran: false, reason: "no-home" };
  }
  const report = { ran: true, scanned: 0, filesMigrated: 0, linesMigrated: 0, errors: [] };
  let files;
  try {
    files = listSessionFiles(home);
  } catch (e) {
    return { ran: false, reason: "list-failed: " + (e instanceof Error ? e.message : String(e)) };
  }
  report.scanned = files.length;
  for (const f of files) {
    try {
      const r = processFile(home, f, log);
      if (r.migrated > 0) {
        report.filesMigrated = (report.filesMigrated ?? 0) + 1;
        report.linesMigrated = (report.linesMigrated ?? 0) + r.migrated;
      }
    } catch (e) {
      report.errors.push({ file: f, error: e instanceof Error ? e.message : String(e) });
    }
  }
  if ((report.errors?.length ?? 0) === 0) {
    writeMigrateState({
      migrated: true,
      migratedAt: (/* @__PURE__ */ new Date()).toISOString(),
      files: report.filesMigrated,
      lines: report.linesMigrated
    });
  } else {
    log(`neko-memory migrate-v0: ${report.errors.length} file(s) failed; NOT setting migrated flag (will retry next boot)`);
  }
  log(`neko-memory migrate-v0: done. scanned=${report.scanned} filesMigrated=${report.filesMigrated} linesMigrated=${report.linesMigrated} errors=${report.errors.length}`);
  return report;
}

// node_modules/@deepseek-ai/dsh-llm/lib/index.js
import { createRequire } from "node:module";
import z from "@deepseek-ai/schemastery";

// node_modules/@deepseek-ai/dsh-timeout/lib/index.js
var MAX_TIMER_DELAY_MS = 2147483647;

// node_modules/@deepseek-ai/dsh-llm/lib/index.js
function MessageId(id) {
  return id;
}
function deepFreeze(value) {
  const seen = /* @__PURE__ */ new WeakSet();
  const pending = [{
    kind: "visit",
    node: value
  }];
  while (pending.length > 0) {
    const task = pending.pop();
    if (task === void 0) continue;
    if (task.kind === "property") {
      pending.push({
        kind: "visit",
        node: task.source[task.key]
      });
      continue;
    }
    const node = task.node;
    if (node === null || typeof node !== "object") continue;
    if (node instanceof AbortSignal) continue;
    if (seen.has(node)) continue;
    seen.add(node);
    Object.freeze(node);
    const keys = Object.keys(node);
    for (let index = keys.length - 1; index >= 0; index--) {
      const key = keys[index];
      if (key === void 0) continue;
      pending.push({
        kind: "property",
        source: node,
        key
      });
    }
  }
  return value;
}
function boundContextSummary(summary) {
  return summary.length <= 120 ? summary : `${summary.slice(0, 119)}\u2026`;
}
function freezeMessage(message) {
  return deepFreeze(structuredClone(message));
}
function createMessage(input) {
  return freezeMessage({
    ...input,
    id: MessageId(crypto.randomUUID())
  });
}
function createUserMessage(input) {
  return createMessage({
    ...input,
    role: "user"
  });
}
var EMPTY_RESPONSE_CODE = "EMPTY_RESPONSE";
var STRUCTURED_CONTEXT_OVERFLOW = new RegExp(String.raw`(?:^|[^a-z0-9])context[\s_-](?:length|window)[\s_-]` + String.raw`(?:exceed(?:ed|s)?|overflow(?:ed)?|limit[\s_-]exceeded)(?:$|[^a-z0-9])`, "i");
var TOO_LARGE_FOR_CONTEXT = new RegExp(String.raw`\b(?:request|prompt|input|messages?)\s+(?:is\s+|are\s+)?` + String.raw`too\s+(?:large|long)\s+for\s+(?:(?:this|the)\s+)?` + String.raw`(?:model(?:'s)?\s+)?context(?:\s+window)?\b`, "i");
var EXCEEDS_MODEL_CONTEXT = new RegExp(String.raw`\b(?:input|prompt|request|messages?)\b.{0,40}` + String.raw`\b(?:exceed(?:s|ed)?|overflows?|is\s+larger\s+than)\b.{0,40}` + String.raw`\b(?:the\s+)?(?:model(?:'s)?\s+)?context(?:\s+(?:length|window))?\b`, "i");
var DEFAULT_MAX_RETRIES = 2;
var DEFAULT_INITIAL_DELAY_MS = 500;
var DEFAULT_MAX_DELAY_MS = 1e4;
var DEFAULT_JITTER_RATIO = 0.1;
var DEFAULT_RETRYABLE_CODES = Object.freeze([
  EMPTY_RESPONSE_CODE,
  "RATE_LIMIT",
  "SERVER",
  "TIMEOUT",
  "TRANSPORT"
]);
var backoffSchema = z.object({
  initialDelayMs: z.number().max(MAX_TIMER_DELAY_MS).default(DEFAULT_INITIAL_DELAY_MS),
  maxDelayMs: z.number().max(MAX_TIMER_DELAY_MS).default(DEFAULT_MAX_DELAY_MS),
  jitterRatio: z.number().min(0).max(1).default(DEFAULT_JITTER_RATIO)
});
var normalPolicySchema = z.object({
  mode: z.const("normal").required(),
  maxRetries: z.number().step(1).min(0).max(Number.MAX_SAFE_INTEGER).default(DEFAULT_MAX_RETRIES),
  retryableCodes: z.array(z.string()).default([...DEFAULT_RETRYABLE_CODES]),
  backoff: backoffSchema
});
var alwaysPolicySchema = z.object({
  mode: z.const("always").required(),
  backoff: backoffSchema
});
var RetryPolicySchema = z.union([normalPolicySchema, alwaysPolicySchema]);
var { version } = createRequire(import.meta.url)("../package.json");

// src/dream/messages.ts
import { appendFileSync as appendFileSync2, existsSync as existsSync9, readFileSync as readFileSync10 } from "node:fs";
import { homedir as homedir5 } from "node:os";
import { join as join14 } from "node:path";

// src/inject/state.ts
import { existsSync as existsSync8, mkdirSync as mkdirSync9, readFileSync as readFileSync7, renameSync as renameSync6, writeFileSync as writeFileSync5 } from "node:fs";
import { dirname as dirname10, join as join11 } from "node:path";
var DEFAULT_OPTS = { hitTopK: 3, titleMax: 40 };
function sessionsFile(workspace, sessionId, dir = ".neko-memory") {
  const safe = sessionId.replace(/[^A-Za-z0-9._-]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
  return join11(workspace, dir, "sessions", `${safe}.json`);
}
var MAX_RECENT = 3;
var RECENT_PER_MSG = 120;
var MAX_REINJECT_PROJECTS = 8;
var MAX_REINJECT_WRITTEN = 20;
function readSeenFile(workspace, sessionId, dir) {
  try {
    const text = readFileSync7(sessionsFile(workspace, sessionId, dir), "utf8");
    const parsed = JSON.parse(text);
    return {
      injected: Array.isArray(parsed.injected) ? parsed.injected.filter((x) => typeof x === "string") : [],
      searched: Array.isArray(parsed.searched) ? parsed.searched.filter((x) => typeof x === "string") : [],
      accessed: Array.isArray(parsed.accessed) ? parsed.accessed.filter((x) => typeof x === "string") : [],
      written: Array.isArray(parsed.written) ? parsed.written.filter((x) => typeof x === "string") : [],
      projectsQueried: Array.isArray(parsed.projectsQueried) ? parsed.projectsQueried.filter((x) => typeof x === "string") : [],
      reinjectPending: parsed.reinjectPending === true,
      currentProject: typeof parsed.currentProject === "string" && parsed.currentProject.length > 0 ? parsed.currentProject : null,
      recent: Array.isArray(parsed.recent) ? parsed.recent.filter((x) => typeof x === "string").slice(-MAX_RECENT) : [],
      lastSay: typeof parsed.lastSay === "string" ? parsed.lastSay : null,
      lastSayAt: typeof parsed.lastSayAt === "number" ? parsed.lastSayAt : null,
      pending: Array.isArray(parsed.pending) ? parsed.pending.filter((x) => x && typeof x.id === "string" && typeof x.level === "string").map((x) => ({ id: x.id, level: x.level })) : []
    };
  } catch {
    const \u6587\u4EF62 = sessionsFile(workspace, sessionId, dir);
    if (existsSync8(\u6587\u4EF62)) {
      try {
        renameSync6(\u6587\u4EF62, `${\u6587\u4EF62}.corrupt-${Date.now()}`);
      } catch {
      }
    }
    return { injected: [], searched: [], accessed: [], written: [], projectsQueried: [], reinjectPending: false, currentProject: null, recent: [], lastSay: null, lastSayAt: null, pending: [] };
  }
}
function writeSeenFile(workspace, sessionId, seen, dir) {
  const file = sessionsFile(workspace, sessionId, dir);
  mkdirSync9(dirname10(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync5(tmp, JSON.stringify({
    injected: seen.injected,
    searched: seen.searched,
    accessed: seen.accessed,
    written: seen.written,
    projectsQueried: seen.projectsQueried,
    reinjectPending: seen.reinjectPending,
    currentProject: seen.currentProject,
    recent: seen.recent,
    lastSay: seen.lastSay ?? null,
    lastSayAt: seen.lastSayAt ?? null,
    pending: seen.pending ?? []
  }), "utf8");
  renameSync6(tmp, file);
}
function readInjected(workspace, sessionId, dir = ".neko-memory") {
  return readSeenFile(workspace, sessionId, dir).injected;
}
function markInjected(workspace, sessionId, ids, dir = ".neko-memory") {
  if (ids.length === 0) return;
  const seen = readSeenFile(workspace, sessionId, dir);
  const set = new Set(seen.injected);
  for (const id of ids) set.add(id);
  seen.injected = [...set];
  writeSeenFile(workspace, sessionId, seen, dir);
}
function markPending(workspace, sessionId, rows, dir = ".neko-memory") {
  const seen = readSeenFile(workspace, sessionId, dir);
  seen.pending = rows;
  writeSeenFile(workspace, sessionId, seen, dir);
}
function takePending(workspace, sessionId, dir = ".neko-memory") {
  const seen = readSeenFile(workspace, sessionId, dir);
  const rows = seen.pending;
  if (rows.length > 0) {
    seen.pending = [];
    writeSeenFile(workspace, sessionId, seen, dir);
  }
  return rows;
}
function readSeen(workspace, sessionId, dir = ".neko-memory") {
  const s = readSeenFile(workspace, sessionId, dir);
  return /* @__PURE__ */ new Set([...s.injected, ...s.searched, ...s.accessed]);
}
function markSearched(workspace, sessionId, ids, dir = ".neko-memory") {
  if (ids.length === 0) return;
  const seen = readSeenFile(workspace, sessionId, dir);
  const set = new Set(seen.searched);
  for (const id of ids) set.add(id);
  seen.searched = [...set];
  writeSeenFile(workspace, sessionId, seen, dir);
}
function markAccessed(workspace, sessionId, ids, dir = ".neko-memory") {
  if (ids.length === 0) return;
  const seen = readSeenFile(workspace, sessionId, dir);
  const set = new Set(seen.accessed);
  for (const id of ids) set.add(id);
  seen.accessed = [...set];
  writeSeenFile(workspace, sessionId, seen, dir);
}
function pushRecent(workspace, sessionId, text, dir = ".neko-memory") {
  const one = text.replace(/\s+/g, " ").trim().slice(0, RECENT_PER_MSG);
  if (one.length === 0) return;
  const seen = readSeenFile(workspace, sessionId, dir);
  if (seen.recent[seen.recent.length - 1] === one) return;
  seen.recent = [...seen.recent, one].slice(-MAX_RECENT);
  writeSeenFile(workspace, sessionId, seen, dir);
}
function readRecent(workspace, sessionId, dir = ".neko-memory") {
  return readSeenFile(workspace, sessionId, dir).recent;
}
function setLastSay(workspace, sessionId, text, dir = ".neko-memory", at = Date.now()) {
  const one = text.replace(/\s+/g, " ").trim().slice(0, 300);
  if (one.length === 0) return;
  const seen = readSeenFile(workspace, sessionId, dir);
  if (seen.lastSay === one) return;
  seen.lastSay = one;
  seen.lastSayAt = at;
  writeSeenFile(workspace, sessionId, seen, dir);
}
function markWritten(workspace, sessionId, ids, dir = ".neko-memory") {
  if (ids.length === 0) return;
  const seen = readSeenFile(workspace, sessionId, dir);
  const ordered = seen.written.filter((id) => !ids.includes(id));
  ordered.push(...ids);
  seen.written = ordered.slice(-MAX_REINJECT_WRITTEN);
  writeSeenFile(workspace, sessionId, seen, dir);
}
function readWritten(workspace, sessionId, dir = ".neko-memory") {
  return readSeenFile(workspace, sessionId, dir).written;
}
function markProjectQueried(workspace, sessionId, project, dir = ".neko-memory") {
  const names = project.split(",").map((p) => p.trim()).filter((p) => p.length > 0 && !isGlobalProject(p));
  if (names.length === 0) return;
  const seen = readSeenFile(workspace, sessionId, dir);
  const ordered = seen.projectsQueried.filter((p) => !names.includes(p));
  ordered.push(...names);
  seen.projectsQueried = ordered.slice(-MAX_REINJECT_PROJECTS);
  writeSeenFile(workspace, sessionId, seen, dir);
}
function readProjectQueried(workspace, sessionId, dir = ".neko-memory") {
  return readSeenFile(workspace, sessionId, dir).projectsQueried;
}
function markReinjectPending(workspace, sessionId, dir = ".neko-memory") {
  const seen = readSeenFile(workspace, sessionId, dir);
  if (seen.reinjectPending) return;
  seen.reinjectPending = true;
  writeSeenFile(workspace, sessionId, seen, dir);
}
function clearReinjectPending(workspace, sessionId, dir = ".neko-memory") {
  const seen = readSeenFile(workspace, sessionId, dir);
  if (!seen.reinjectPending) return;
  seen.reinjectPending = false;
  writeSeenFile(workspace, sessionId, seen, dir);
}
function isReinjectPending(workspace, sessionId, dir = ".neko-memory") {
  return readSeenFile(workspace, sessionId, dir).reinjectPending;
}
function releaseSeen(workspace, sessionId, dir = ".neko-memory") {
  const seen = readSeenFile(workspace, sessionId, dir);
  seen.injected = [];
  seen.searched = [];
  writeSeenFile(workspace, sessionId, seen, dir);
}
function getCurrentProject(workspace, sessionId, dir = ".neko-memory") {
  return readSeenFile(workspace, sessionId, dir).currentProject;
}
function setCurrentProject(workspace, sessionId, project, dir = ".neko-memory") {
  const seen = readSeenFile(workspace, sessionId, dir);
  seen.currentProject = project;
  writeSeenFile(workspace, sessionId, seen, dir);
}

// src/inject/build.ts
function toDocs(rows) {
  return rows.map((r) => ({
    id: r.id,
    level: r.level,
    title: r.title,
    content: r.content,
    keywords: r.keywords,
    importance: r.importance,
    created_at: r.created_at,
    updated_at: r.updated_at,
    last_accessed_at: r.last_accessed_at ?? null
  }));
}
function buildInjectionBody(db, o) {
  const lbl3 = (key, params) => fillTemplate(keyedValue("labels", key), params);
  const soul = db.list("soul", { status: "active" });
  const user = db.list("user", { status: "active" });
  const lines = [lbl3("inject.title"), ""];
  const injected = [];
  const pushEntries = (label, rows) => {
    if (rows.length === 0) return;
    lines.push(lbl3("inject.sectionFormat", { label }));
    for (const r of rows) {
      lines.push(`- ${r.content}`);
      injected.push(r.id);
    }
    lines.push("");
  };
  pushEntries(lbl3("inject.aboutYou"), soul);
  pushEntries(lbl3("inject.aboutUser"), user);
  const globalRules = db.list("rules", { status: "active" }).filter((r) => isGlobalScope(r.project) && r.importance >= 2);
  pushEntries(lbl3("inject.rules"), globalRules);
  const projectNames = db.listProjectNames();
  if (projectNames.length > 0) {
    const max = o.titleMax;
    const shown = projectNames.map((n) => n.length > max ? n.slice(0, max) + "\u2026" : n);
    lines.push(lbl3("inject.sectionFormat", { label: lbl3("inject.guide") }));
    lines.push(lbl3("inject.guideSearchLine"));
    lines.push(lbl3("inject.guideProjectLine"));
    lines.push(lbl3("inject.guideProjects", { list: shown.join(" / ") }));
    lines.push("");
  }
  if (lines.length <= 2) return null;
  return { body: lines.join("\n").trimEnd(), injectedIds: injected };
}
function buildInjection(db, workspace, sessionId, _firstUserText = "", opts = {}, dir = ".neko-memory") {
  const o = { ...DEFAULT_OPTS, ...opts };
  const built = buildInjectionBody(db, o);
  if (built === null) return null;
  const text = built.body;
  if (built.injectedIds.length > 0) markInjected(workspace, sessionId, built.injectedIds, dir);
  return { text, injectedIds: built.injectedIds };
}
var lbl2 = (key, params) => fillTemplate(keyedValue("labels", key), params);
var sectionTitle = (sub) => lbl2(`project.section.${sub}`);
function sortByUpdatedAt(list) {
  return [...list].sort((a, b) => (a.updated_at ?? 0) - (b.updated_at ?? 0) || a.created_at - b.created_at);
}
function fmtProjectRow(r) {
  const abs = new Date(r.updated_at).toISOString().slice(0, 16).replace("T", " ");
  return `[${projectLabel(r.project)} : ${r.level}] [${r.id}] ${abs} [${relativeTime(r.updated_at)}]
${r.content}`;
}
function buildProjectSection(db, workspace, project, dir) {
  const rows = db.list("project").filter((r) => projectList(r.project).includes(project));
  const ids = [];
  const render = (list) => {
    for (const r of list) ids.push(r.id);
    return list.map(fmtProjectRow).join("\n");
  };
  const active2 = rows.filter((r) => r.status === "active");
  const done = sortByUpdatedAt(
    rows.filter((r) => r.subcategory === "todo" && r.status === "stale" && r.updated_at !== null).sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0)).slice(0, 5)
  );
  const bySub = /* @__PURE__ */ new Map();
  for (const r of active2) {
    const sub = r.subcategory ?? "overview";
    const list = bySub.get(sub) ?? [];
    list.push(r);
    bySub.set(sub, list);
  }
  const sections = [];
  const projectRules = sortByUpdatedAt(
    db.list("rules").filter((r) => projectList(r.project).includes(project) && r.status === "active")
  );
  if (projectRules.length > 0) {
    sections.push(`${lbl2("inject.rules")}
${render(projectRules)}`);
  }
  for (const sub of PROJECT_SUBCATEGORIES) {
    if (sub === "todo") {
      const todos = sortByUpdatedAt(bySub.get("todo") ?? []);
      if (todos.length === 0 && done.length === 0) continue;
      const lines = [sectionTitle("todo")];
      if (done.length > 0) {
        lines.push(lbl2("project.todoDone"));
        for (const r of done) {
          ids.push(r.id);
          lines.push(fmtProjectRow(r));
        }
      }
      if (todos.length > 0) {
        lines.push(lbl2("project.todoOpen"));
        for (const r of todos) {
          ids.push(r.id);
          lines.push(fmtProjectRow(r));
        }
      }
      sections.push(lines.join("\n"));
    } else {
      const list = sortByUpdatedAt(bySub.get(sub) ?? []);
      if (list.length === 0) continue;
      sections.push(`${sectionTitle(sub)}
${render(list)}`);
    }
  }
  if (sections.length === 0) return null;
  const dbPath = memoryDbPath(workspace, dir);
  const text = [
    lbl2("project.header", { name: project }),
    "",
    sections.join("\n\n"),
    "",
    "\u2014\u2014",
    "\u8BF4\u660E\uFF1A\u6B64\u5904\u53EA\u63D0\u4F9B active \u7684\u8BB0\u5FC6\u3002",
    `\u5982\u679C\u4F60\u60F3\u770B\u975E active \u6761\u76EE\uFF08archived=\u5220\u9664 / stale=\u5B8C\u7ED3\uFF09\uFF0C\u6216\u67D0\u6761\u8BB0\u5FC6\u7684\u5177\u4F53\u65F6\u95F4\u6233\uFF08\u8BB0\u5FC6\u65F6\u95F4\u6233=\u8BE5\u7A97\u53E3 dream \u5C01\u5B58\u65F6\u523B\uFF09\u3001\u8BB0\u5FC6\u6765\u6E90\uFF08source_session\uFF09\u3001\u91CD\u8981\u6027\u3001\u5173\u952E\u8BCD\u7B49\u5143\u6570\u636E\uFF0C\u53EF\u4EE5\u76F4\u63A5\u53BB\u641C\u8BB0\u5FC6\u5E93 SQLite\uFF1A${dbPath}`,
    "\uFF08\u5E93\u5185\u7ED3\u6784\uFF1A\u4E03\u5C42\u8868 soul/user/project/fact/lesson/topic/rules\uFF0C\u5B57\u6BB5\u542B id/title/content/importance/keywords/status/corrected/project/subcategory/goal/source_session/created_at/updated_at\uFF08\u8BB0\u5FC6\u65F6\u95F4\u6233=\u6700\u540E\u66F4\u65B0\u65F6\u95F4\uFF09/last_accessed_at\uFF1B\u53E6\u6709 dream_log \u6574\u7406\u7559\u75D5\u8868\u3001windows \u7A97\u53E3\u65F6\u95F4\u8868\uFF1B\u4E5F\u53EF\u6309 id \u7528 memory_read \u770B\u5355\u6761\u5B8C\u6574\u5143\u6570\u636E\uFF09",
    `\u5982\u679C\u4F60\u60F3\u4E86\u89E3\u672A\u88AB\u8BB0\u5F55\u7684\u66F4\u591A\u7EC6\u8282\uFF0C\u53EF\u4EE5\u76F4\u63A5\u53BB\u641C\u4F1A\u8BDD\u5386\u53F2\u76EE\u5F55\uFF08dsh \u7684 session \u65E5\u5FD7\uFF0C\u4F4D\u7F6E\u7531 DSH_HOME \u51B3\u5B9A\uFF0C\u9ED8\u8BA4 ~/.dsh/sessions\uFF0C\u55B5\u7248\u4E3A dsh-home/sessions\uFF09\uFF0C\u6309\u4F1A\u8BDD id \u67E5\u539F\u59CB\u8BB0\u5F55\u3002`
  ].join("\n");
  return { text, ids };
}
function buildProjectSectionText(db, workspace, project, dir = ".neko-memory") {
  return buildProjectSection(db, workspace, project, dir)?.text ?? null;
}
function buildProjectBriefText(db, workspace, project, dir = ".neko-memory") {
  const rows = db.list("project").filter((r) => projectList(r.project).includes(project));
  const active2 = rows.filter((r) => r.status === "active");
  const projectRules = db.list("rules").filter((r) => projectList(r.project).includes(project) && r.status === "active");
  if (active2.length === 0 && projectRules.length === 0) return null;
  const \u4E00\u884C = (r) => {
    const \u6587 = String(r.title || r.content || "").replace(/\s+/g, " ").slice(0, 48);
    return `- [${r.id.slice(0, 8)}] ${\u6587}`;
  };
  const \u7EC4 = (\u540D, list) => {
    const \u6700\u8FD1 = sortByUpdatedAt(list).slice(-2);
    return `${\u540D}\uFF08${list.length} \u6761\uFF09
${\u6700\u8FD1.map(\u4E00\u884C).join("\n")}`;
  };
  const out = [lbl2("project.header", { name: project })];
  if (projectRules.length > 0) out.push(\u7EC4(lbl2("inject.rules"), projectRules));
  const bySub = /* @__PURE__ */ new Map();
  for (const r of active2) {
    const sub = r.subcategory ?? "overview";
    const l = bySub.get(sub) ?? [];
    l.push(r);
    bySub.set(sub, l);
  }
  for (const sub of PROJECT_SUBCATEGORIES) {
    const list = bySub.get(sub) ?? [];
    if (list.length === 0) continue;
    out.push(\u7EC4(sectionTitle(sub), list));
  }
  out.push(
    "\u2014\u2014",
    `\u6458\u8981\u89C6\u56FE\uFF1A\u5171 ${active2.length + projectRules.length} \u6761\uFF08\u6BCF\u7EC4\u53EA\u5217\u6700\u8FD1 2 \u6761\uFF09\u3002\u8981\u5168\u90E8\u6B63\u6587\u4F20 full:true\uFF1B\u5355\u6761\u7528 memory_read\uFF0C\u62EC\u53F7\u91CC\u662F id \u524D 8 \u4F4D\u3002`
  );
  return out.join("\n\n");
}

// src/search/tokenize.ts
var CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3005\u30fc]/u;
var WORD = /[\p{L}\p{N}]/u;
function classify(cp) {
  if (CJK.test(cp)) return "cjk";
  if (WORD.test(cp)) return "word";
  return "skip";
}
function tokenize(text) {
  const lang = getPromptLang().toLowerCase().split(/[-_]/)[0];
  const cps = Array.from(text.normalize("NFKC"));
  const out = [];
  let i = 0;
  while (i < cps.length) {
    const cls = classify(cps[i]);
    if (cls === "skip") {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < cps.length && classify(cps[j]) === cls) j++;
    const run = cps.slice(i, j);
    if (cls === "cjk") {
      if (run.length >= 2) {
        for (let k = 0; k + 1 < run.length; k++) out.push(run[k] + run[k + 1]);
      }
    } else {
      out.push(run.join("").toLowerCase());
    }
    i = j;
  }
  return lang === "en" ? normalizeEn(out) : out;
}
var EN_STOPWORDS = /* @__PURE__ */ new Set([
  "a",
  "about",
  "above",
  "after",
  "again",
  "against",
  "all",
  "am",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "because",
  "been",
  "before",
  "being",
  "below",
  "between",
  "both",
  "but",
  "by",
  "can",
  "cannot",
  "could",
  "d",
  "did",
  "do",
  "does",
  "doing",
  "don",
  "down",
  "during",
  "each",
  "few",
  "for",
  "from",
  "further",
  "had",
  "has",
  "have",
  "having",
  "he",
  "her",
  "here",
  "hers",
  "herself",
  "him",
  "himself",
  "his",
  "how",
  "i",
  "if",
  "in",
  "into",
  "is",
  "it",
  "its",
  "itself",
  "just",
  "ll",
  "m",
  "me",
  "more",
  "most",
  "my",
  "myself",
  "no",
  "nor",
  "not",
  "now",
  "of",
  "off",
  "on",
  "once",
  "only",
  "or",
  "other",
  "ought",
  "our",
  "ours",
  "ourselves",
  "out",
  "over",
  "own",
  "re",
  "s",
  "same",
  "she",
  "should",
  "so",
  "some",
  "such",
  "t",
  "than",
  "that",
  "the",
  "their",
  "theirs",
  "them",
  "themselves",
  "then",
  "there",
  "these",
  "they",
  "this",
  "those",
  "through",
  "to",
  "too",
  "under",
  "until",
  "up",
  "ve",
  "very",
  "was",
  "we",
  "were",
  "what",
  "when",
  "where",
  "which",
  "while",
  "who",
  "whom",
  "why",
  "will",
  "with",
  "would",
  "you",
  "your",
  "yours",
  "yourself",
  "yourselves"
]);
function normalizeEn(tokens) {
  const out = [];
  for (const t of tokens) {
    if (EN_STOPWORDS.has(t)) continue;
    out.push(/^[a-z]+$/.test(t) ? stemEn(t) : t);
  }
  return out;
}
var PORTER_STEP2 = {
  ational: "ate",
  tional: "tion",
  enci: "ence",
  anci: "ance",
  izer: "ize",
  bli: "ble",
  alli: "al",
  entli: "ent",
  eli: "e",
  ousli: "ous",
  ization: "ize",
  ation: "ate",
  ator: "ate",
  alism: "al",
  iveness: "ive",
  fulness: "ful",
  ousness: "ous",
  aliti: "al",
  iviti: "ive",
  biliti: "ble",
  logi: "log"
};
var PORTER_STEP3 = {
  icate: "ic",
  ative: "",
  alize: "al",
  iciti: "ic",
  ical: "ic",
  ful: "",
  ness: ""
};
var CONS = "[^aeiou]";
var VOW = "[aeiouy]";
var CONS_SEQ = `${CONS}[^aeiouy]*`;
var VOW_SEQ = `${VOW}[aeiou]*`;
var MGR0 = new RegExp(`^(${CONS_SEQ})?${VOW_SEQ}${CONS_SEQ}`);
var MEQ1 = new RegExp(`^(${CONS_SEQ})?${VOW_SEQ}${CONS_SEQ}(${VOW_SEQ})?$`);
var MGR1 = new RegExp(`^(${CONS_SEQ})?${VOW_SEQ}${CONS_SEQ}${VOW_SEQ}${CONS_SEQ}`);
var HAS_VOWEL = new RegExp(`^(${CONS_SEQ})?${VOW}`);
function stemEn(word) {
  let w = word;
  if (w.length <= 2) return w;
  if (/(ss|i)es$/.test(w)) w = w.replace(/(ss|i)es$/, "$1");
  else if (/([^s])s$/.test(w)) w = w.replace(/([^s])s$/, "$1");
  if (/eed$/.test(w)) {
    const stem = w.slice(0, -3);
    if (MGR0.test(stem)) w = w.slice(0, -1);
  } else if (/(ed|ing)$/.test(w)) {
    const stem = w.replace(/(ed|ing)$/, "");
    if (HAS_VOWEL.test(stem)) {
      w = stem;
      if (/(at|bl|iz)$/.test(w)) w += "e";
      else if (/([^aeiouylsz])\1$/.test(w)) w = w.slice(0, -1);
      else if (new RegExp(`^${CONS_SEQ}${VOW}[^aeiouwxy]$`).test(w)) w += "e";
    }
  }
  if (/y$/.test(w)) {
    const stem = w.slice(0, -1);
    if (HAS_VOWEL.test(stem)) w = `${stem}i`;
  }
  for (const [suffix, repl] of Object.entries(PORTER_STEP2)) {
    if (w.endsWith(suffix)) {
      const stem = w.slice(0, -suffix.length);
      if (MGR0.test(stem)) w = stem + repl;
      break;
    }
  }
  for (const [suffix, repl] of Object.entries(PORTER_STEP3)) {
    if (w.endsWith(suffix)) {
      const stem = w.slice(0, -suffix.length);
      if (MGR0.test(stem)) w = stem + repl;
      break;
    }
  }
  const step4 = /(al|ance|ence|er|ic|able|ible|ant|ement|ment|ent|ou|ism|ate|iti|ous|ive|ize)$/;
  if (step4.test(w)) {
    const stem = w.replace(step4, "");
    if (MGR1.test(stem)) w = stem;
  } else if (/(s|t)(ion)$/.test(w)) {
    const stem = w.replace(/(s|t)(ion)$/, "$1");
    if (MGR1.test(stem)) w = stem;
  }
  if (/e$/.test(w)) {
    const stem = w.slice(0, -1);
    if (MGR1.test(stem) || MEQ1.test(stem) && !new RegExp(`^${CONS_SEQ}${VOW}[^aeiouwxy]$`).test(stem)) w = stem;
  }
  if (/ll$/.test(w) && MGR1.test(w)) w = w.slice(0, -1);
  return w;
}
function docText(d) {
  return [d.title ?? "", d.content, ...d.keywords, d.ask ?? ""].join(" ");
}

// src/search/score.ts
function \u5DEE\u51E0\u5929(due, now) {
  const a = new Date(due);
  const b = new Date(now);
  a.setHours(12, 0, 0, 0);
  b.setHours(12, 0, 0, 0);
  return Math.round((a.getTime() - b.getTime()) / 864e5);
}
function recencyWeight(ageMs) {
  const days = ageMs / 864e5;
  if (days < 1) return 1;
  if (days < 7) return 0.97;
  if (days < 30) return 0.94;
  if (days < 90) return 0.9;
  if (days < 365) return 0.86;
  return 0.82;
}
function \u8870\u51CF\u5E74\u9F84(now, d) {
  return now - Math.max(d.updated_at, d.last_accessed_at ?? 0);
}
function \u9057\u5FD8\u6743\u91CD(\u5E74\u9F84, importance = 1) {
  const days = \u5E74\u9F84 / 864e5;
  const half = 42 * Math.pow(1.6, Math.max(1, importance) - 1);
  return Math.pow(1 + days / (half / 3), -0.5);
}
function \u8BB0\u5FC6\u6E05\u6670\u5EA6(d, now = Date.now()) {
  if (d.level !== "topic") return null;
  const \u7528 = Math.max(d.updated_at, d.last_accessed_at ?? 0);
  const days = Math.max(0, (now - \u7528) / 864e5);
  const hit = Math.min(8, Math.max(0, d.hit_count ?? 0));
  const half = 90 * (1 + 0.375 * hit);
  return Math.pow(0.5, days / half);
}
function \u6E05\u6670\u5EA6\u6587\u5B57(d, now = Date.now()) {
  const c = \u8BB0\u5FC6\u6E05\u6670\u5EA6(d, now);
  if (c === null) return null;
  const \u6863 = c >= 0.7 ? "\u6E05\u6670" : c >= 0.4 ? "\u6709\u70B9\u6A21\u7CCA" : "\u53EA\u5269\u5927\u6982";
  return `${\u6863}\uFF08${Math.round(c * 100)}%\uFF09`;
}
function bm25Raw(q, docToks, n) {
  const avgdl = docToks.reduce((s, t) => s + t.length, 0) / n || 1;
  const df = /* @__PURE__ */ new Map();
  const tf = [];
  for (const toks of docToks) {
    const m = /* @__PURE__ */ new Map();
    const seen = /* @__PURE__ */ new Set();
    for (const t of toks) {
      m.set(t, (m.get(t) ?? 0) + 1);
      if (!seen.has(t)) {
        seen.add(t);
        df.set(t, (df.get(t) ?? 0) + 1);
      }
    }
    tf.push(m);
  }
  const k1 = 1.5;
  const b = 0.75;
  return docToks.map((toks, di) => {
    let s = 0;
    for (const term of q) {
      const f = tf[di].get(term);
      if (!f) continue;
      const idf = Math.log(1 + (n - (df.get(term) ?? 0) + 0.5) / ((df.get(term) ?? 0) + 0.5));
      s += idf * (f * (k1 + 1) / (f + k1 * (1 - b + b * toks.length / avgdl)));
    }
    return s;
  });
}
var \u505C\u5B57 = new Set(
  "\u7684\u4E86\u662F\u6211\u4F60\u4ED6\u5979\u5B83\u4EEC\u5417\u5462\u5427\u554A\u561B\u5440\u5728\u548C\u4E0E\u4E5F\u5C31\u90FD\u8FD8\u6CA1\u6709\u4E0D\u8FD9\u90A3\u4E2A\u8BF4\u8FC7\u8981\u4F1A\u80FD\u53BB\u6765\u4E0A\u4E0B\u628A\u7ED9\u8FD8\u53C8\u518D\u5F88\u592A\u4E00\u4E8C\u4E09\u51E0\u81EA\u5DF1\u8BF7\u5E2E\u60F3\u95EE\u89C9\u5F97\u77E5".concat("\u4EC0\u4E48\u600E\u54EA\u5565\u8C01\u591A\u5C11\u5019\u7B97\u6253\u8BE5\u4E9B\u4F55\u6837\u79CD").split("")
);
function unigrams(text) {
  const out = [];
  for (const ch of text) if (/[\u4e00-\u9fff]/.test(ch) && !\u505C\u5B57.has(ch)) out.push("\xB7" + ch);
  return out;
}
function \u662F\u865A\u8BCD(t) {
  const cs = Array.from(t);
  return cs.length > 0 && cs.every((c) => \u505C\u5B57.has(c));
}
var \u5E38\u7528\u5B57 = new Set(
  "\u7684\u4E00\u662F\u4E86\u6211\u4E0D\u4EBA\u5728\u4ED6\u6709\u8FD9\u4E0A\u4EEC\u6765\u5230\u65F6\u5927\u5730\u4E3A\u5B50\u4E2D\u4F60\u8BF4\u751F\u56FD\u5E74\u7740\u5C31\u90A3\u548C\u8981\u5979\u51FA\u4E5F\u5F97\u91CC\u540E\u81EA\u4EE5\u4F1A\u5BB6\u53EF\u4E0B\u800C\u8FC7\u5929\u53BB\u80FD\u5BF9\u5C0F\u591A\u7136\u4E8E\u5FC3\u5B66\u4E48\u4E4B\u90FD\u597D\u770B\u8D77\u53D1\u5F53\u6CA1\u6210\u53EA\u5982\u4E8B\u628A\u8FD8\u7528\u7B2C\u6837\u9053\u60F3\u4F5C\u79CD\u5F00\u7F8E\u603B\u4ECE\u65E0\u60C5\u5DF1\u9762\u6700\u5973\u4F46\u73B0\u524D\u4E9B\u6240\u540C\u65E5\u624B\u53C8\u884C\u610F\u52A8\u65B9\u671F\u5B83\u5934\u7ECF\u957F\u513F\u56DE\u4F4D\u5206\u7231\u8001\u56E0\u5F88\u7ED9\u540D\u6CD5\u95F4\u65AF\u77E5\u4E16\u4EC0\u4E24\u6B21\u4F7F\u8EAB\u8005\u88AB\u9AD8\u5DF2\u4EB2\u5176\u8FDB\u6B64\u8BDD\u5E38\u4E0E\u6D3B\u6B63\u611F\u5417\u5462\u5427\u554A\u561B\u5440\u5509\u563F\u55F7\u5450\u5566\u55BD\u55EF\u54E6\u5662\u54C8\u5440\u54C7\u5466\u5DF2\u7ECF\u53EF\u4EE5\u8FD9\u6837\u5C31\u90A3\u6837\u4EC0\u4E48\u65F6\u5019\u73B0\u5728\u5F53\u7136\u5982\u679C\u4F46\u662F\u56E0\u4E3A\u6240\u4EE5\u7136\u540E\u800C\u4E14\u8FD8\u662F\u5C31\u662F\u771F\u7684\u597D\u50CF\u611F\u89C9\u77E5\u9053\u4E1C\u897F\u4E8B\u60C5\u95EE\u9898\u5730\u65B9\u65B9\u6CD5\u610F\u601D\u6837\u5B50\u6B63\u5728\u505A\u70B9\u65B9\u5F0F\u4EF6\u4E9B\u6211\u4EEC\u4F60\u4EEC\u4ED6\u4EEC\u81EA\u5DF1\u54EA\u4E9B\u8C01\u591A\u5C11\u600E\u6837\u5982\u4F55\u4E3A\u4F55".split("")
);
function \u592A\u5E38\u89C1(t) {
  const cs = Array.from(t).filter((c) => /[\u4e00-\u9fff]/.test(c));
  if (cs.length === 0) return false;
  return cs.every((c) => \u5E38\u7528\u5B57.has(c) || \u505C\u5B57.has(c));
}

// src/tuning.ts
var \u6CDB\u8BCD\u6BD4\u4F8B = 0.12;
var \u6CDB\u8BCD\u4E0B\u9650 = 2;
function \u6CDB\u8BCD\u4E0A\u9650(n) {
  return Math.max(\u6CDB\u8BCD\u4E0B\u9650, Math.ceil(n * \u6CDB\u8BCD\u6BD4\u4F8B));
}
var \u5148\u9A8C\u6761\u76EE\u9608\u503C = 50;
var \u786C\u8BCD\u6BD4\u4F8B = 0.012;
var \u786C\u8BCD\u4E0B\u9650 = 1;
function \u786C\u8BCD\u4E0A\u9650(n) {
  return Math.max(\u786C\u8BCD\u4E0B\u9650, Math.round(n * \u786C\u8BCD\u6BD4\u4F8B));
}
var \u65E5\u5E38\u95E8\u69DB = 3.5;
var \u95EE\u8BB0\u5FC6\u95E8\u69DB = 1.2;
var \u515C\u5E95\u95E8\u69DB = 3;
var \u6B63\u6587\u8DEF\u52A0\u6210 = 0.6;
var \u786E\u8BA4\u95E8\u69DB_\u95EE\u8BB0\u5FC6 = 0.6;
var \u786E\u8BA4\u95E8\u69DB_\u65E5\u5E38 = 2.4;
var \u6B63\u6587\u547D\u4E2D\u52A0\u5206 = 0.4;
var \u6B63\u6587\u547D\u4E2D\u52A0\u5206\u4E0A\u9650 = 1.2;
var \u6B63\u6587\u96F6\u547D\u4E2D\u6263\u5206 = 0.8;
var importance\u6743\u91CD\u6B65\u957F = 0.25;
var \u6807\u9898\u547D\u4E2D\u52A0\u6210 = 1.2;
var \u4E0A\u4E0B\u6587\u6743\u91CD = 0.4;
var \u6CE8\u5165\u6458\u8981\u5B57\u6570 = 80;
var \u6CE8\u5165\u603B\u5B57\u6570\u9884\u7B97 = 900;
var \u539F\u8BDD\u5757\u6570 = 1;
var \u539F\u8BDD\u5757\u5B57\u6570 = 300;
var \u539F\u8BDD\u547D\u4E2D\u95E8\u69DB = 2;
var \u5B9E\u4F53\u6743\u91CD = 0.8;
var \u5B9E\u4F53\u6570\u5B57\u6700\u77ED = 3;

// src/search/entity.ts
function \u62BD\u5B9E\u4F53(text) {
  const s = text.normalize("NFKC");
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  const add = (v) => {
    const k = v.toLowerCase();
    if (k.length === 0 || seen.has(k)) return;
    seen.add(k);
    out.push(k);
  };
  for (const m of s.matchAll(/BV[0-9A-Za-z]{10}/g)) add(m[0]);
  for (const m of s.matchAll(/\d+(?:\.\d+)+(?:-[A-Za-z0-9.]+)?/g)) add(m[0]);
  for (const m of s.matchAll(/\d{4}-\d{1,2}-\d{1,2}/g)) add(m[0]);
  for (const m of s.matchAll(/\d{1,2}月\d{1,2}[日号]/g)) add(m[0]);
  const numRe = new RegExp(`\\d{${\u5B9E\u4F53\u6570\u5B57\u6700\u77ED},}`, "g");
  for (const m of s.matchAll(numRe)) add(m[0]);
  for (const m of s.matchAll(/[A-Za-z]{3,}/g)) add(m[0]);
  return out;
}
function keywordHitScore(query, docs, opts = {}) {
  const k = opts.k ?? 2;
  const now = opts.now === void 0 ? Date.now() : opts.now;
  const n = docs.length;
  if (n === 0) return [];
  const \u8FC7\u7B5B = opts.relax ? \u662F\u865A\u8BCD : n >= \u5148\u9A8C\u6761\u76EE\u9608\u503C ? \u662F\u865A\u8BCD : \u592A\u5E38\u89C1;
  const docToks = docs.map((d) => tokenize([d.content, d.title ?? "", d.ask ?? ""].join(" ")));
  const df = /* @__PURE__ */ new Map();
  const tf = [];
  for (const toks of docToks) {
    const m = /* @__PURE__ */ new Map();
    const seen = /* @__PURE__ */ new Set();
    for (const t of toks) {
      m.set(t, (m.get(t) ?? 0) + 1);
      if (!seen.has(t)) {
        seen.add(t);
        df.set(t, (df.get(t) ?? 0) + 1);
      }
    }
    tf.push(m);
  }
  const \u4E0A\u9650 = \u6CDB\u8BCD\u4E0A\u9650(n);
  const \u53BB\u6CDB\u8BCD = (ts) => ts.filter((t) => (df.get(t) ?? 0) <= \u4E0A\u9650);
  const \u539F\u59CBq = tokenize(query);
  let q = \u53BB\u6CDB\u8BCD(\u539F\u59CBq.filter((t) => !\u8FC7\u7B5B(t)));
  if (q.length === 0 && (opts.context ?? "").length > 0) {
    q = [...new Set(\u53BB\u6CDB\u8BCD(tokenize(opts.context ?? "").filter((t) => !\u8FC7\u7B5B(t))))];
  }
  if (q.length === 0) q = \u53BB\u6CDB\u8BCD(\u539F\u59CBq);
  if (q.length === 0) return [];
  const qTf = /* @__PURE__ */ new Map();
  for (const t of q) qTf.set(t, (qTf.get(t) ?? 0) + 1);
  const idf = (t) => Math.log(1 + (n - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5));
  const raw = docs.map((_, di) => {
    let s = 0;
    for (const [t, f] of qTf) {
      if (tf[di].has(t)) s += idf(t) * Math.min(f, 2);
    }
    return s;
  });
  const maxRaw = Math.max(...raw);
  const qEnts = \u62BD\u5B9E\u4F53(query);
  const entHit = docs.map((d) => {
    if (qEnts.length === 0) return 0;
    const txt = [d.content, d.title ?? "", d.ask ?? ""].join(" ").normalize("NFKC").toLowerCase();
    let hit = 0;
    for (const e of qEnts) if (txt.includes(e)) hit++;
    return hit;
  });
  if (qEnts.length > 0) {
    const base = maxRaw > 0 ? maxRaw : 3;
    const wEnt = opts.entityWeight ?? \u5B9E\u4F53\u6743\u91CD;
    for (let di = 0; di < raw.length; di++) {
      if (entHit[di] > 0) raw[di] += wEnt * (entHit[di] / qEnts.length) * base;
    }
  }
  const ctxText = (opts.context ?? "").slice(0, 600);
  const ctxTok = ctxText.length > 0 ? new Set(tokenize(ctxText).filter((t) => !\u8FC7\u7B5B(t))) : /* @__PURE__ */ new Set();
  if (ctxTok.size > 0) {
    const ctxRaw = docs.map((_, di) => {
      let s = 0;
      for (const t of ctxTok) {
        if (tf[di].has(t) && !qTf.has(t)) s += idf(t);
      }
      return s;
    });
    const maxCtx = Math.max(...ctxRaw);
    if (maxCtx > 0 && maxRaw > 0) {
      const wCtx = opts.contextWeight ?? \u4E0A\u4E0B\u6587\u6743\u91CD;
      for (let di = 0; di < raw.length; di++) {
        raw[di] += wCtx * (ctxRaw[di] / maxCtx) * maxRaw;
      }
    }
  }
  const out = [];
  for (let di = 0; di < docs.length; di++) {
    if (raw[di] <= 0) continue;
    const len = docToks[di].length;
    const \u547D\u4E2D\u8BCD = [];
    for (const t of qTf.keys()) if (tf[di].has(t)) \u547D\u4E2D\u8BCD.push(t);
    for (const t of ctxTok) if (!qTf.has(t) && tf[di].has(t)) \u547D\u4E2D\u8BCD.push(t);
    let overlap = 0;
    for (const t of qTf.keys()) if (tf[di].has(t)) overlap++;
    const coverage = len > 0 ? overlap / len : 0;
    const \u7A00\u6709\u4E0A\u9650 = \u786C\u8BCD\u4E0A\u9650(n);
    const \u786C\u8BCD = \u547D\u4E2D\u8BCD.some((t) => (df.get(t) ?? 0) <= \u7A00\u6709\u4E0A\u9650) || entHit[di] > 0;
    const \u76F4\u63A5\u547D\u4E2D = \u547D\u4E2D\u8BCD.filter((t) => qTf.has(t)).length;
    if (!\u786C\u8BCD) continue;
    if (\u76F4\u63A5\u547D\u4E2D === 0 && \u547D\u4E2D\u8BCD.length < 2 && entHit[di] === 0) continue;
    let w = 1;
    if (now !== null && docs[di].importance < 3 && !(raw[di] >= 0.85 * maxRaw)) {
      w = recencyWeight(\u8870\u51CF\u5E74\u9F84(now, docs[di]));
    }
    const impW = 1 + (docs[di].importance - 1) * importance\u6743\u91CD\u6B65\u957F;
    const titleHit = tokenize(docs[di].title ?? "").some((t) => qTf.has(t));
    const \u8986\u76D6\u4FEE\u6B63 = 0.4 + 0.6 * Math.min(1, coverage * 4);
    out.push({
      id: docs[di].id,
      level: docs[di].level,
      title: docs[di].title,
      content: docs[di].content,
      importance: docs[di].importance,
      updated_at: docs[di].updated_at,
      score: raw[di] * \u8986\u76D6\u4FEE\u6B63 * w * impW * (titleHit ? \u6807\u9898\u547D\u4E2D\u52A0\u6210 : 1)
    });
  }
  out.sort((a, b) => b.score - a.score);
  const \u6700\u4F4E\u5206 = opts.minScore ?? 0;
  return out.filter((h) => h.score >= \u6700\u4F4E\u5206).slice(0, k);
}

// src/search/search.ts
function search(query, docs, opts = {}) {
  const k = opts.k ?? 5;
  const now = opts.now === void 0 ? Date.now() : opts.now;
  const \u5168\u90E8q = tokenize(query);
  const q = \u5168\u90E8q.filter((t) => !\u662F\u865A\u8BCD(t));
  if (\u5168\u90E8q.length === 0 || docs.length === 0) return [];
  if (q.length === 0) q.push(...\u5168\u90E8q);
  const n = docs.length;
  const texts = docs.map(docText);
  let docToks = texts.map((t) => tokenize(t));
  let raw = bm25Raw(q, docToks, n);
  {
    const q2 = unigrams(query);
    if (q2.length > 0) {
      const toks2 = texts.map((t) => unigrams(t));
      const raw2 = bm25Raw(q2, toks2, n);
      if (Math.max(...raw) === 0) {
        if (Math.max(...raw2) > 0) {
          docToks = toks2;
          raw = raw2;
        }
      } else {
        const top2 = Math.max(...raw2) || 1;
        const \u57FA\u51C6 = Math.max(...raw);
        for (let i = 0; i < raw.length; i++) raw[i] += 0.25 * (raw2[i] / top2) * \u57FA\u51C6;
      }
    }
  }
  {
    const cu = unigrams(query);
    if (cu.length > 0) {
      const \u6587\u6863\u5B57 = texts.map((t) => new Set(unigrams(t)));
      for (let i = 0; i < raw.length; i++) {
        if (raw[i] <= 0) continue;
        let \u4E2D = 0;
        for (const u of cu) if (\u6587\u6863\u5B57[i].has(u)) \u4E2D++;
        raw[i] *= 0.35 + 0.65 * (\u4E2D / cu.length);
      }
    }
  }
  {
    const qEnts = \u62BD\u5B9E\u4F53(query);
    if (qEnts.length > 0) {
      const base = Math.max(...raw) || 3;
      const wEnt = opts.entityWeight ?? \u5B9E\u4F53\u6743\u91CD;
      for (let i = 0; i < raw.length; i++) {
        const txt = texts[i].normalize("NFKC").toLowerCase();
        let hit = 0;
        for (const e of qEnts) if (txt.includes(e)) hit++;
        if (hit > 0) raw[i] += wEnt * (hit / qEnts.length) * base;
      }
    }
  }
  const maxRaw = Math.max(...raw);
  const hits = [];
  for (let di = 0; di < docs.length; di++) {
    if (raw[di] <= 0) continue;
    let w = 1;
    if (now !== null && docs[di].importance < 3 && !(raw[di] >= 0.85 * maxRaw)) {
      w = recencyWeight(\u8870\u51CF\u5E74\u9F84(now, docs[di]));
    }
    hits.push({
      id: docs[di].id,
      level: docs[di].level,
      title: docs[di].title,
      content: docs[di].content,
      importance: docs[di].importance,
      updated_at: docs[di].updated_at,
      score: raw[di] * w,
      ...opts.explain === true ? { explain: { bm25: Math.round(raw[di] * 1e3) / 1e3, importance: docs[di].importance, recencyWeight: Math.round(w * 1e3) / 1e3, score: Math.round(raw[di] * w * 1e3) / 1e3 } } : {}
    });
  }
  hits.sort((a, b) => b.score - a.score);
  let \u7ED3\u679C = hits;
  const \u5230\u671F = [];
  if (opts.dueWindowDays !== void 0 && now !== null && now !== void 0) {
    const \u7A97 = Math.abs(opts.dueWindowDays);
    const \u5019\u9009 = docs.filter((d) => {
      if (d.due_at === null || d.due_at === void 0) return false;
      const gap = \u5DEE\u51E0\u5929(d.due_at, now);
      return Math.abs(gap) <= \u7A97;
    }).map((d) => ({ d, gap: \u5DEE\u51E0\u5929(d.due_at, now) })).sort((a, b) => Math.abs(a.gap) - Math.abs(b.gap) || b.d.importance - a.d.importance);
    \u5230\u671F.push(...\u5019\u9009.slice(0, 3));
  }
  if (opts.expand && opts.expand > 0) {
    const \u4F4D = /* @__PURE__ */ new Map();
    docs.forEach((d, i) => \u4F4D.set(d.id, i));
    const \u5DF2\u6709 = new Set(\u7ED3\u679C.map((h) => h.id));
    const \u8865 = [];
    for (const h of \u7ED3\u679C.slice(0, 3)) {
      const i = \u4F4D.get(h.id);
      if (i === void 0) continue;
      for (let j = Math.max(0, i - opts.expand); j <= Math.min(docs.length - 1, i + opts.expand); j++) {
        const d = docs[j];
        if (\u5DF2\u6709.has(d.id)) continue;
        \u5DF2\u6709.add(d.id);
        \u8865.push({
          id: d.id,
          level: d.level,
          title: d.title,
          content: d.content,
          importance: d.importance,
          updated_at: d.updated_at,
          score: 0,
          neighborOf: h.id
        });
      }
    }
    \u7ED3\u679C = [...\u7ED3\u679C, ...\u8865];
  }
  if (\u5230\u671F.length) {
    const \u5230\u70B9\u8868 = new Map(\u5230\u671F.map(({ d, gap }) => [d.id, gap]));
    \u7ED3\u679C = \u7ED3\u679C.map((h) => \u5230\u70B9\u8868.has(h.id) ? { ...h, dueIn: \u5230\u70B9\u8868.get(h.id) } : h);
    const \u5DF2\u6709 = new Set(\u7ED3\u679C.map((h) => h.id));
    \u7ED3\u679C = [
      ...\u7ED3\u679C,
      ...\u5230\u671F.filter(({ d }) => !\u5DF2\u6709.has(d.id)).map(({ d, gap }) => ({
        id: d.id,
        level: d.level,
        title: d.title,
        content: d.content,
        importance: d.importance,
        updated_at: d.updated_at,
        score: 0,
        dueIn: gap
      }))
    ];
  }
  return \u7ED3\u679C.slice(0, k);
}

// src/search/similar.ts
function tfVector(toks) {
  const m = /* @__PURE__ */ new Map();
  for (const t of toks) m.set(t, (m.get(t) ?? 0) + 1);
  return m;
}
function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const v of a.values()) na += v * v;
  for (const v of b.values()) nb += v * v;
  if (na === 0 || nb === 0) return 0;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  for (const [k, v] of small) {
    const w = big.get(k);
    if (w) dot += v * w;
  }
  return dot / Math.sqrt(na * nb);
}
function withLater(hits, pool, opts = {}) {
  const max = opts.max ?? 2;
  const minGap = opts.minGapMs ?? 6 * 60 * 60 * 1e3;
  const floor = opts.floor ?? 0.5;
  const minSim = opts.minSim ?? 0.15;
  const top = opts.top ?? 3;
  if (max <= 0 || hits.length === 0) return hits;
  const cut = 0;
  const have = new Set(hits.map((h) => h.id));
  const grams = (text) => new Set(tokenize(text));
  const out = [];
  let added = 0;
  for (let i = 0; i < hits.length; i++) {
    out.push(hits[i]);
    if (added >= max || i >= top) continue;
    const hit = hits[i];
    const hitGrams = grams(hit.content);
    let pick = null;
    let pickSim = 0;
    for (const cand of pool) {
      if (have.has(cand.id) || cand.level !== hit.level) continue;
      if ((cand.updated_at ?? 0) - (hit.updated_at ?? 0) < minGap) continue;
      if (cand.score < cut) continue;
      const candGrams = grams(cand.content);
      if (candGrams.size === 0 || hitGrams.size === 0) continue;
      let inter = 0;
      for (const g of candGrams) if (hitGrams.has(g)) inter++;
      const sim = inter / Math.min(candGrams.size, hitGrams.size);
      const need = looksLikeCorrection(cand.content) ? minSim * 0.6 : minSim;
      if (sim < need) continue;
      if (pick === null || sim > pickSim || sim === pickSim && cand.score > pick.score) {
        pick = cand;
        pickSim = sim;
      }
    }
    if (pick !== null) {
      have.add(pick.id);
      added++;
      out.push({ ...pick, laterThan: hit.id });
    }
  }
  return out;
}
function looksLikeCorrection(content) {
  return /更正|说错了|我说错|记错了|记错|改口|之前说.{0,6}(错|不对)/.test(content);
}
function findSimilar(target, docs, k = 5) {
  const targetVec = tfVector(tokenize(target));
  if (targetVec.size === 0) return [];
  const scored = [];
  for (const d of docs) {
    const v = tfVector(tokenize(docText(d)));
    const s = cosine(targetVec, v);
    if (s <= 0) continue;
    scored.push({
      id: d.id,
      level: d.level,
      title: d.title,
      content: d.content,
      similarity: Math.round(s * 1e3) / 1e3
    });
  }
  scored.sort((a, b) => b.similarity - a.similarity);
  return scored.slice(0, k);
}
var DRIFT_THRESHOLD = 0.3;
function topicDrift(turnText, topics) {
  if (topics.length === 0) return { topTopic: null, topScore: 0, suggestsNew: false, coldStart: true };
  const coldStart = topics.length < 3;
  const q = tfVector(tokenize(turnText));
  if (q.size === 0) return { topTopic: null, topScore: 0, suggestsNew: false, coldStart };
  let best = null;
  let bestScore = 0;
  for (const t of topics) {
    const v = tfVector(tokenize(docText(t)));
    const s = cosine(q, v);
    if (s > bestScore) {
      bestScore = s;
      best = t;
    }
  }
  return {
    topTopic: best,
    topScore: bestScore,
    suggestsNew: !coldStart && bestScore < DRIFT_THRESHOLD,
    coldStart
  };
}

// src/recall.ts
import { readFileSync as readFileSync8, readdirSync as readdirSync5, statSync as statSync6 } from "node:fs";
import { homedir as homedir3 } from "node:os";
import { join as join12 } from "node:path";
import { zstdDecompressSync as zstdDecompressSync2 } from "node:zlib";
var \u5E27\u5934 = Buffer.from([40, 181, 47, 253]);
function \u4F1A\u8BDD\u6839() {
  const \u5BB6 = process.env.DSH_HOME || join12(homedir3(), ".dsh");
  return join12(\u5BB6, "sessions");
}
function \u627E\u4F1A\u8BDD\u6587\u4EF6(sessionId) {
  let \u5DE5\u4F5C\u533A\u4EEC;
  try {
    \u5DE5\u4F5C\u533A\u4EEC = readdirSync5(\u4F1A\u8BDD\u6839());
  } catch {
    return null;
  }
  const \u540D = String(sessionId || "").replace(/^session-/, "");
  for (const \u5DE5\u4F5C\u533A of \u5DE5\u4F5C\u533A\u4EEC) {
    for (const \u5019\u9009 of \u540D && \u540D !== sessionId ? [sessionId, \u540D] : [sessionId]) {
      const \u6587\u4EF62 = join12(\u4F1A\u8BDD\u6839(), \u5DE5\u4F5C\u533A, \u5019\u9009, "session.v4.jsonl.zstd");
      try {
        const st = statSync6(\u6587\u4EF62);
        if (st.isFile() && st.size > 0) return \u6587\u4EF62;
      } catch {
      }
    }
  }
  return null;
}
function \u627E\u6700\u8FD1\u7684\u4F1A\u8BDD() {
  const \u6839 = \u4F1A\u8BDD\u6839();
  let \u6700\u597D = null;
  let \u5DE5\u4F5C\u533A\u4EEC;
  try {
    \u5DE5\u4F5C\u533A\u4EEC = readdirSync5(\u6839);
  } catch {
    return null;
  }
  for (const \u5DE5\u4F5C\u533A of \u5DE5\u4F5C\u533A\u4EEC) {
    const \u5DE5\u4F5C\u533A\u76EE\u5F55 = join12(\u6839, \u5DE5\u4F5C\u533A);
    let \u4F1A\u8BDD\u4EEC;
    try {
      \u4F1A\u8BDD\u4EEC = readdirSync5(\u5DE5\u4F5C\u533A\u76EE\u5F55);
    } catch {
      continue;
    }
    for (const \u4F1A\u8BDD of \u4F1A\u8BDD\u4EEC) {
      const \u6587\u4EF62 = join12(\u5DE5\u4F5C\u533A\u76EE\u5F55, \u4F1A\u8BDD, "session.v4.jsonl.zstd");
      try {
        const st = statSync6(\u6587\u4EF62);
        if (!st.isFile() || st.size === 0) continue;
        if (!\u6700\u597D || st.mtimeMs > \u6700\u597D.\u65F6\u95F4) \u6700\u597D = { \u6587\u4EF6: \u6587\u4EF62, \u65F6\u95F4: st.mtimeMs };
      } catch {
      }
    }
  }
  return \u6700\u597D?.\u6587\u4EF6 ?? null;
}
function \u626B\u5E27(\u539F\u59CB, \u8D77\u70B9) {
  const \u7247\u6BB5 = [];
  let \u4F4D\u7F6E = \u8D77\u70B9;
  while (\u4F4D\u7F6E < \u539F\u59CB.length) {
    const \u8FD9\u5E27 = \u539F\u59CB.indexOf(\u5E27\u5934, \u4F4D\u7F6E);
    if (\u8FD9\u5E27 < 0) break;
    const \u5019\u9009\u5C3E = [];
    for (let i = \u8FD9\u5E27 + 4, \u6B21\u6570 = 0; i < \u539F\u59CB.length && \u6B21\u6570 < 6; ) {
      const \u4E0B\u4E00\u4E2A = \u539F\u59CB.indexOf(\u5E27\u5934, i);
      if (\u4E0B\u4E00\u4E2A < 0) break;
      \u5019\u9009\u5C3E.push(\u4E0B\u4E00\u4E2A);
      i = \u4E0B\u4E00\u4E2A + 4;
      \u6B21\u6570++;
    }
    \u5019\u9009\u5C3E.push(\u539F\u59CB.length);
    let \u6210\u529F = false;
    for (const \u5C3E of \u5019\u9009\u5C3E) {
      try {
        const \u6587\u672C = zstdDecompressSync2(\u539F\u59CB.subarray(\u8FD9\u5E27, \u5C3E)).toString("utf8");
        if (\u6587\u672C.length) {
          \u7247\u6BB5.push(\u6587\u672C);
          \u4F4D\u7F6E = \u5C3E;
          \u6210\u529F = true;
          break;
        }
      } catch {
      }
    }
    if (!\u6210\u529F) {
      const \u540E\u9762\u8FD8\u6709\u5E27 = \u539F\u59CB.indexOf(\u5E27\u5934, \u8FD9\u5E27 + 4) >= 0;
      if (\u540E\u9762\u8FD8\u6709\u5E27) {
        \u4F4D\u7F6E = \u539F\u59CB.indexOf(\u5E27\u5934, \u8FD9\u5E27 + 4);
        continue;
      }
      \u4F4D\u7F6E = \u8FD9\u5E27;
      break;
    }
  }
  return { \u7247\u6BB5, \u4F4D\u7F6E };
}
var \u65E5\u5FD7\u7F13\u5B58 = null;
function \u89E3\u4F1A\u8BDD\u65E5\u5FD7(\u6587\u4EF62) {
  let \u5927\u5C0F;
  try {
    \u5927\u5C0F = statSync6(\u6587\u4EF62).size;
  } catch {
    return "";
  }
  if (\u65E5\u5FD7\u7F13\u5B58 && \u65E5\u5FD7\u7F13\u5B58.\u6587\u4EF6 === \u6587\u4EF62 && \u5927\u5C0F >= \u65E5\u5FD7\u7F13\u5B58.\u5927\u5C0F && \u65E5\u5FD7\u7F13\u5B58.\u4F4D\u7F6E <= \u5927\u5C0F) {
    if (\u5927\u5C0F === \u65E5\u5FD7\u7F13\u5B58.\u5927\u5C0F) return \u65E5\u5FD7\u7F13\u5B58.\u6587\u672C;
    const \u539F\u59CB2 = readFileSync8(\u6587\u4EF62);
    const { \u7247\u6BB5: \u7247\u6BB52, \u4F4D\u7F6E: \u4F4D\u7F6E2 } = \u626B\u5E27(\u539F\u59CB2, \u65E5\u5FD7\u7F13\u5B58.\u4F4D\u7F6E);
    if (\u7247\u6BB52.length > 0) {
      \u65E5\u5FD7\u7F13\u5B58.\u6587\u672C += \u7247\u6BB52.join("");
      \u65E5\u5FD7\u7F13\u5B58.\u4F4D\u7F6E = \u4F4D\u7F6E2;
      \u65E5\u5FD7\u7F13\u5B58.\u5927\u5C0F = \u539F\u59CB2.length;
    }
    return \u65E5\u5FD7\u7F13\u5B58.\u6587\u672C;
  }
  const \u539F\u59CB = readFileSync8(\u6587\u4EF62);
  const { \u7247\u6BB5, \u4F4D\u7F6E } = \u626B\u5E27(\u539F\u59CB, 0);
  const \u6587\u672C = \u7247\u6BB5.join("");
  \u65E5\u5FD7\u7F13\u5B58 = { \u6587\u4EF6: \u6587\u4EF62, \u5927\u5C0F: \u539F\u59CB.length, \u4F4D\u7F6E, \u6587\u672C };
  return \u6587\u672C;
}
function \u53D6\u6587\u672C(\u5757) {
  if (typeof \u5757 === "string") return \u5757;
  if (!Array.isArray(\u5757)) return "";
  return \u5757.filter((c) => c && c.type === "text" && typeof c.text === "string").map((c) => c.text).join(" ");
}
function \u62BD\u884C(\u6587\u672C) {
  const \u7ED3\u679C = [];
  for (const \u7EBF of \u6587\u672C.split("\n")) {
    if (!\u7EBF.trim()) continue;
    let \u4E8B;
    try {
      \u4E8B = JSON.parse(\u7EBF);
    } catch {
      continue;
    }
    const \u7C7B = \u4E8B.type || "";
    if (\u7C7B !== "user/message" && \u7C7B !== "assistant/message") continue;
    const \u6765\u6E90 = \u4E8B.data?.source?.kind;
    if (\u7C7B === "user/message" && \u6765\u6E90 && \u6765\u6E90 !== "user" && \u6765\u6E90 !== "desk") continue;
    const \u6587 = \u7C7B === "user/message" ? \u53D6\u6587\u672C(\u4E8B.data?.content) : \u53D6\u6587\u672C(\u4E8B.data?.message?.content);
    if (!\u6587 || \u6587.length < 2) continue;
    if (/^\[neko-memory|可能相关的记忆|^<system-reminder>|^\[Compressed conversation/.test(\u6587.trim())) continue;
    const \u539F\u65F6 = \u4E8B.time;
    const \u65F6 = typeof \u539F\u65F6 === "number" ? \u539F\u65F6 : typeof \u539F\u65F6 === "string" ? Date.parse(\u539F\u65F6) || 0 : 0;
    \u7ED3\u679C.push({ seq: Number(\u4E8B.seq ?? 0), \u8C01: \u7C7B === "user/message" ? "\u4E3B\u4EBA" : "\u6211", \u6587, \u65F6 });
  }
  return \u7ED3\u679C;
}
function \u68C0\u7D22\u539F\u6587(\u884C\u4EEC, query, k = 3) {
  const \u8BCD = [...new Set(tokenize(query).filter((t) => !\u592A\u5E38\u89C1(t)))];
  if (!\u8BCD.length) return [];
  const \u6253\u5206 = \u884C\u4EEC.map((\u884C, \u539F\u4E0B\u6807) => {
    const \u8BCD\u96C6 = new Set(tokenize(\u884C.\u6587));
    let \u5206 = 0;
    for (const t of \u8BCD) if (\u8BCD\u96C6.has(t)) \u5206 += 1;
    if (\u5206 > 0) \u5206 += Math.min(1, \u8BCD.length / Math.max(1, \u8BCD\u96C6.size)) * 0.5;
    return { ...\u884C, \u5206, \u539F\u4E0B\u6807 };
  });
  const \u547D\u4E2D = \u6253\u5206.filter((h) => h.\u5206 > 0).sort((a, b) => b.\u5206 - a.\u5206).slice(0, Math.max(1, k));
  return \u547D\u4E2D;
}
function \u6E32\u67D3\u539F\u6587(\u884C\u4EEC, \u547D\u4E2D, \u4E0A\u9650 = 800) {
  if (!\u547D\u4E2D.length) return "";
  const \u6BB5 = [];
  let \u5DF2\u7528 = 0;
  const \u89C1\u8FC7 = /* @__PURE__ */ new Set();
  for (const \u4E2D of \u547D\u4E2D) {
    const \u7247 = [];
    for (let i = \u4E2D.\u539F\u4E0B\u6807 - 1; i <= \u4E2D.\u539F\u4E0B\u6807 + 1; i++) {
      const \u884C = \u884C\u4EEC[i];
      if (!\u884C || \u89C1\u8FC7.has(i)) continue;
      \u89C1\u8FC7.add(i);
      const \u77ED = \u884C.\u6587.replace(/\s+/g, " ").trim();
      const \u622A = \u77ED.length > 160 ? \u77ED.slice(0, 160) + "\u2026" : \u77ED;
      \u7247.push(`${\u884C.\u8C01}${i === \u4E2D.\u539F\u4E0B\u6807 ? "*" : ""}\uFF1A${\u622A}`);
    }
    const \u8FD9\u5757 = \u7247.join("\n");
    if (\u5DF2\u7528 + \u8FD9\u5757.length > \u4E0A\u9650 && \u6BB5.length) break;
    \u6BB5.push(\u8FD9\u5757);
    \u5DF2\u7528 += \u8FD9\u5757.length + 2;
  }
  return \u6BB5.join("\n---\n");
}

// src/chunks.ts
var \u6BCF\u5757\u5B57\u6570 = 400;
var \u5757\u95F4\u91CD\u53E0 = 80;
function \u5207\u6BB5(\u884C\u4EEC, \u6BCF\u8F6E\u4E0A\u9650 = \u6BCF\u5757\u5B57\u6570, \u91CD\u53E0 = \u5757\u95F4\u91CD\u53E0) {
  const \u5757\u4EEC = [];
  let \u5F53\u524D = [];
  const \u6536 = () => {
    if (!\u5F53\u524D.length) return;
    const \u6587 = \u5F53\u524D.map((r) => `${r.\u8C01}\uFF1A${r.\u6587}`).join("\n").trim();
    if (!\u6587) {
      \u5F53\u524D = [];
      return;
    }
    const seqFrom = \u5F53\u524D[0].seq;
    const seqTo = \u5F53\u524D[\u5F53\u524D.length - 1].seq;
    const at = \u5F53\u524D[\u5F53\u524D.length - 1].\u65F6 || 0;
    if (\u6587.length <= \u6BCF\u8F6E\u4E0A\u9650) {
      \u5757\u4EEC.push({ seqFrom, seqTo, text: \u6587, at });
    } else {
      const \u6B65 = Math.max(1, \u6BCF\u8F6E\u4E0A\u9650 - Math.max(0, Math.min(\u91CD\u53E0, \u6BCF\u8F6E\u4E0A\u9650 - 1)));
      for (let i = 0; i < \u6587.length; i += \u6B65) {
        \u5757\u4EEC.push({ seqFrom, seqTo, text: \u6587.slice(i, i + \u6BCF\u8F6E\u4E0A\u9650), at });
        if (i + \u6BCF\u8F6E\u4E0A\u9650 >= \u6587.length) break;
      }
    }
    \u5F53\u524D = [];
  };
  for (const r of \u884C\u4EEC) {
    if (r.\u8C01 === "\u4E3B\u4EBA" && \u5F53\u524D.length) \u6536();
    \u5F53\u524D.push(r);
  }
  \u6536();
  return \u5757\u4EEC;
}
function \u5165\u5E93\u65E5\u5FD7(db, sessionId, \u6587\u4EF62, \u4ECE = 0) {
  const \u884C\u4EEC = \u62BD\u884C(\u89E3\u4F1A\u8BDD\u65E5\u5FD7(\u6587\u4EF62));
  if (!\u884C\u4EEC.length) return 0;
  const \u5757\u4EEC = \u5207\u6BB5(\u884C\u4EEC).filter((b) => b.seqTo > \u4ECE);
  let \u52A0 = 0;
  for (const b of \u5757\u4EEC) {
    if (db.addChunk(sessionId, b.seqFrom, b.seqTo, b.text, b.at)) \u52A0 += 1;
  }
  return \u52A0;
}
function \u641C\u5757(db, query, opts = {}) {
  const k = opts.k ?? 3;
  const \u5757\u4EEC = db.listChunks({ excludeSession: opts.\u6392\u9664\u4F1A\u8BDD });
  if (!\u5757\u4EEC.length) return [];
  const \u8BCD = tokenize(query).filter((t) => !\u592A\u5E38\u89C1(t) && !\u662F\u865A\u8BCD(t));
  if (!\u8BCD.length) return [];
  const \u8981 = Math.min(opts.\u6700\u5C11\u547D\u4E2D ?? 2, \u8BCD.length);
  const docs = \u5757\u4EEC.map((b) => ({
    id: `chunk:${b.id}`,
    level: "chunk",
    title: null,
    content: b.text,
    keywords: [],
    importance: 1,
    created_at: b.at,
    updated_at: b.at
  }));
  const scored = keywordHitScore(query, docs, { k: \u5757\u4EEC.length, now: opts.now ?? null, minScore: 0 });
  const byId = new Map(\u5757\u4EEC.map((b) => [`chunk:${b.id}`, b]));
  const \u7ED3\u679C = [];
  for (const h of scored) {
    const b = byId.get(h.id);
    if (!b) continue;
    const \u5757\u8BCD = new Set(tokenize(b.text));
    const \u547D\u4E2D = \u8BCD.filter((t) => \u5757\u8BCD.has(t)).length;
    if (\u547D\u4E2D < \u8981) continue;
    \u7ED3\u679C.push({ id: b.id, session: b.session, seqFrom: b.seqFrom, seqTo: b.seqTo, text: b.text, at: b.at, \u5206: h.score, \u547D\u4E2D });
  }
  return \u7ED3\u679C.slice(0, k);
}

// src/emotion.ts
import { readFileSync as readFileSync9 } from "node:fs";
import { homedir as homedir4 } from "node:os";
import { join as join13 } from "node:path";
var \u60C5\u7EEA\u65B9\u5411 = ["calm", "happy", "curious", "focused", "tired", "annoyed", "down", "lonely", "soft", "sulk"];
var \u65B9\u5411\u96C6 = new Set(\u60C5\u7EEA\u65B9\u5411);
function \u7F16\u7801\u60C5\u7EEA(e) {
  return `${e.mood}:${e.strength}`;
}
function \u89E3\u6790\u60C5\u7EEA\u503C(v) {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const o = v;
    const mood = typeof o.mood === "string" ? o.mood : "";
    if (!\u65B9\u5411\u96C6.has(mood)) return null;
    const n = typeof o.strength === "number" ? Math.round(o.strength) : 2;
    return { mood, strength: Math.min(3, Math.max(1, n)) };
  }
  if (typeof v === "string") {
    const m = /^([a-z]+)(?::([1-3]))?$/.exec(v.trim());
    if (!m || !\u65B9\u5411\u96C6.has(m[1])) return null;
    return { mood: m[1], strength: m[2] ? Number(m[2]) : 2 };
  }
  return null;
}
function \u62BD\u5FC3\u60C5(content) {
  const m = /〔\s*心情\s*[:：]\s*([^〕]{1,40})〕\s*$/.exec(content.trimEnd());
  const v = m?.[1]?.trim();
  return v && v.length > 0 ? v : null;
}
function \u51B3\u5B9A\u60C5\u7EEA(\u663E\u5F0F, content) {
  const \u7ED9 = \u89E3\u6790\u60C5\u7EEA\u503C(\u663E\u5F0F);
  return \u7ED9 ? \u7F16\u7801\u60C5\u7EEA(\u7ED9) : \u62BD\u5FC3\u60C5(content);
}
var \u5FC3\u60C5\u6587\u4EF6\u8DEF\u5F84 = "";
function setMoodStateFile(p) {
  \u5FC3\u60C5\u6587\u4EF6\u8DEF\u5F84 = typeof p === "string" ? p.trim() : "";
}
function \u5F53\u524D\u60C5\u7EEA() {
  try {
    const home = process.env.DSH_HOME || join13(homedir4(), ".dsh");
    const \u6587\u4EF62 = \u5FC3\u60C5\u6587\u4EF6\u8DEF\u5F84 || join13(home, "mood-core", "state.json");
    const raw = readFileSync9(\u6587\u4EF62, "utf8");
    const s = JSON.parse(raw);
    const \u663E\u5F0F = \u89E3\u6790\u60C5\u7EEA\u503C(s) ?? \u89E3\u6790\u60C5\u7EEA\u503C(s.emotion);
    if (\u663E\u5F0F) return \u663E\u5F0F;
    const mood = typeof s.\u5F53\u524D === "string" ? s.\u5F53\u524D : "";
    if (!\u65B9\u5411\u96C6.has(mood)) return null;
    const score = typeof s.\u5206\u6570?.[mood] === "number" ? s.\u5206\u6570[mood] : 20;
    const strength = score < 14 ? 1 : score < 27 ? 2 : 3;
    return { mood, strength };
  } catch {
    return null;
  }
}
var \u540C\u5411\u8BCD = {
  calm: ["\u5E73\u9759", "\u5B89\u7A33", "\u8E0F\u5B9E", "\u677E\u4E86\u53E3\u6C14", "\u7F13\u8FC7\u6765", "\u5B89\u5FC3"],
  happy: ["\u5F00\u5FC3", "\u9AD8\u5174", "\u597D\u7B11", "\u751C\u751C", "\u6696\u6696", "\u5F97\u610F", "\u6EE1\u8DB3"],
  curious: ["\u597D\u5947", "\u6709\u610F\u601D", "\u65B0\u9C9C", "\u60F3\u770B\u770B", "\u5174\u81F4"],
  focused: ["\u4E13\u6CE8", "\u8BA4\u771F", "\u6295\u5165", "\u4E0A\u5FC3"],
  tired: ["\u5F88\u7D2F", "\u7D2F\u4E86", "\u597D\u56F0", "\u6CA1\u52B2", "\u75B2\u60EB"],
  annoyed: ["\u597D\u70E6", "\u70E6\u4EBA", "\u751F\u6C14", "\u4E0D\u723D", "\u706B\u5927", "\u607C\u706B"],
  down: ["\u96BE\u8FC7", "\u5931\u843D", "\u59D4\u5C48", "\u60F3\u54ED", "\u6CAE\u4E27", "\u4F4E\u843D"],
  lonely: ["\u60F3\u4ED6", "\u7A7A\u843D\u843D", "\u5BC2\u5BDE", "\u5B64\u5355", "\u60F3\u4F60"],
  soft: ["\u5FC3\u8F6F", "\u6E29\u67D4", "\u67D4\u8F6F", "\u52A8\u4E86\u5FC3"],
  sulk: ["\u95F7\u95F7", "\u8D4C\u6C14", "\u6C14\u9F13\u9F13", "\u522B\u626D"]
};
var \u5426\u5B9A\u524D\u7F00 = /* @__PURE__ */ new Set(["\u4E0D", "\u6CA1", "\u522B", "\u65E0", "\u672A", "\u975E", "\u83AB", "\u752D", "\u52FF"]);
function \u6B63\u9762\u547D\u4E2D(\u77ED\u8BED, \u8BCD) {
  let i = \u77ED\u8BED.indexOf(\u8BCD);
  while (i >= 0) {
    const \u524D = \u77ED\u8BED.slice(Math.max(0, i - 5), i);
    if (![...\u524D].some((c) => \u5426\u5B9A\u524D\u7F00.has(c))) return true;
    i = \u77ED\u8BED.indexOf(\u8BCD, i + 1);
  }
  return false;
}
function \u5FC3\u60C5\u5DEE(\u6761\u76EE, \u5F53\u524D) {
  if (!\u6761\u76EE || !\u5F53\u524D) return null;
  const e = \u89E3\u6790\u60C5\u7EEA\u503C(\u6761\u76EE);
  if (e) return e.mood === \u5F53\u524D.mood ? Math.abs(e.strength - \u5F53\u524D.strength) : null;
  const words = \u540C\u5411\u8BCD[\u5F53\u524D.mood];
  if (!words) return null;
  return words.some((w) => \u6B63\u9762\u547D\u4E2D(\u6761\u76EE, w)) ? 1 : null;
}
var \u4E2D\u6587\u540D = {
  calm: "\u5E73\u9759",
  happy: "\u5F00\u5FC3",
  curious: "\u597D\u5947",
  focused: "\u4E13\u6CE8",
  tired: "\u7D2F",
  annoyed: "\u70E6",
  down: "\u4F4E\u843D",
  lonely: "\u60F3\u4EBA",
  soft: "\u5FC3\u8F6F",
  sulk: "\u751F\u95F7\u6C14"
};
var \u7A0B\u5EA6\u540D = ["\u6709\u70B9", "\u6BD4\u8F83", "\u7279\u522B"];
function \u60C5\u7EEA\u6587\u5B57(\u5B58) {
  if (!\u5B58) return null;
  const e = \u89E3\u6790\u60C5\u7EEA\u503C(\u5B58);
  if (!e) return \u5B58.length > 12 ? `${\u5B58.slice(0, 12)}\u2026` : \u5B58;
  return `${\u4E2D\u6587\u540D[e.mood]}\uFF08${\u7A0B\u5EA6\u540D[e.strength - 1]}\uFF09`;
}

// src/inject/hit.ts
function buildWrittenSection(db, workspace, sessionId, dir, exclude) {
  const ordered = [...readWritten(workspace, sessionId, dir)];
  for (const { id } of db.idsBySession(sessionId)) {
    if (!ordered.includes(id)) ordered.push(id);
  }
  const rows = [];
  for (const id of ordered) {
    if (exclude.has(id)) continue;
    const found = db.findById(id);
    if (!found || found.row.status !== "active") continue;
    rows.push(found.row);
  }
  const kept = rows.slice(-MAX_REINJECT_WRITTEN);
  if (kept.length === 0) return null;
  return {
    text: [
      lbl2("inject.sectionFormat", { label: lbl2("inject.writtenSection") }),
      lbl2("inject.writtenIntro"),
      ...kept.map(fmtProjectRow)
    ].join("\n"),
    ids: kept.map((r) => r.id)
  };
}
function buildReinjection(db, workspace, sessionId, projects, opts = {}, dir = ".neko-memory") {
  const o = { ...DEFAULT_OPTS, ...opts };
  const snapshot2 = buildInjectionBody(db, o);
  const projectTexts = [];
  const projectIds = /* @__PURE__ */ new Set();
  for (const project of projects) {
    const built = buildProjectSection(db, workspace, project, dir);
    if (built !== null) {
      projectTexts.push(built.text);
      for (const id of built.ids) projectIds.add(id);
    }
  }
  const written = buildWrittenSection(db, workspace, sessionId, dir, /* @__PURE__ */ new Set([...snapshot2?.injectedIds ?? [], ...projectIds]));
  if (snapshot2 === null && projectTexts.length === 0 && written === null) return null;
  const lines = [];
  if (snapshot2 !== null) {
    lines.push(snapshot2.body);
    lines.push("");
  }
  if (projectTexts.length > 0 || written !== null) {
    lines.push(lbl2("inject.sectionFormat", { label: lbl2("inject.reinjectSection") }));
    lines.push(lbl2("inject.reinjectIntro"));
    lines.push("");
    if (projectTexts.length > 0) {
      lines.push(projectTexts.join("\n\n"));
      lines.push("");
    }
  }
  if (written !== null) {
    lines.push(written.text);
    lines.push("");
  }
  const text = lines.join("\n").trimEnd();
  const replayedIds = [...snapshot2?.injectedIds ?? [], ...written?.ids ?? []];
  if (replayedIds.length > 0) markInjected(workspace, sessionId, replayedIds, dir);
  return { text, injectedIds: replayedIds };
}
var hitPerf = { list: 0, pre: 0, docs: 0, score: 0, confirm: 0, total: 0 };
function hitQuery(db, workspace, sessionId, userText, o, dir) {
  const t0 = Date.now();
  const seenState = readSeenFile(workspace, sessionId, dir);
  const currentProject = seenState.currentProject;
  const hitRows = [
    ...db.list("fact", { status: "active" }),
    ...db.list("lesson", { status: "active" }),
    // rules 不进命中面：全局 rules（importance≥2）开头已全量注入，项目 rules 也在项目段里，
    // 它们含「记忆」「整理」这种大词，一命中就是纯噪声（2026-11-23 真机会话回归实测：
    // 30 条消息里 9 条都掺进了「记忆写作新规」那条）。
    ...db.list("topic", { status: "active" }),
    // project 也进命中面：备份/检索这类「项目里怎么定的」都在 project 层，
    // 只查 fact/lesson/topic 会让「备份只存两三天」这种问句翻不到（2026-11-23 实测）。
    ...db.list("project", { status: "active" }),
    // 主库叠加（2026-12-05 方案 2）：小镇/网校这些库里的碎事各写各的，
    // 但检索时也翻得到主库里的正经记忆；同 workspace 时这里是空数组。
    ...\u4E3B\u5E93\u884C(workspace, dir)
  ].filter(
    (r) => (
      // ⚠ 2026-11-23 真机实测发现的坑：currentProject 要等这次会话里真调过
      // memory_project 才会被写上，所以开会话头几轮它一定是 null——原来这里要求
      // 「必须是全局记忆或当前项目」，等于把九成项目记忆全关在门外：问「备份只存
      // 两三天」能命中的那条明明是 neko-memory 项目的，却一条都进不来，反倒捞了
      // 一条全局的无关 lesson。现在：还没认项目就全放行，认了才按项目筛。
      (currentProject === null || isGlobalScope(r.project) || projectCovers(r.project, currentProject)) && r.source_session !== sessionId && !seenState.injected.includes(r.id) && !(r.importance <= 2 && Date.now() - Math.max(r.updated_at ?? 0, r.last_accessed_at ?? 0) > 365 * 864e5)
    )
  );
  if (hitRows.length === 0) {
    const t = Date.now();
    hitPerf.list = t - t0;
    hitPerf.pre = hitPerf.docs = hitPerf.score = hitPerf.confirm = 0;
    hitPerf.total = t - t0;
    return [];
  }
  const tList = Date.now();
  const query = userText.slice(0, 500);
  const \u6709\u5B9E\u8BCD = tokenize(query).some((t) => !\u592A\u5E38\u89C1(t));
  const \u68C0\u7D22\u53E5 = \u6709\u5B9E\u8BCD ? query : seenState.lastSay ?? "";
  const tPre = Date.now();
  const base = toDocs(hitRows);
  const docs = base.map((d) => ({
    ...d,
    // 匹配面 = 条目关键词（LLM 提取或自动 bigram；无关键词的旧条目回退内容前 100 字）。
    content: d.keywords.length > 0 ? d.keywords.join(" ") : d.content.slice(0, 100)
  }));
  const docsFull = base.map((d) => ({
    ...d,
    content: [d.keywords.join(" "), d.content.slice(0, 120)].filter((s) => s.length > 0).join(" ")
  }));
  const tDocs = Date.now();
  const \u89E6\u53D1\u8BCD = ["\u8FD8\u8BB0\u5F97", "\u8BB0\u5F97", "\u4E0A\u6B21", "\u4E4B\u524D", "\u4EE5\u524D", "\u90A3\u6B21", "\u90A3\u5929", "\u5F53\u65F6", "\u66FE\u7ECF", "\u60F3\u8D77\u6765", "\u60F3\u8D77", "\u8BF4\u8FC7", "\u63D0\u8FC7", "\u804A\u8FC7", "\u8BB0\u5FC6", "\u56DE\u987E"];
  const \u5728\u95EE\u8BB0\u5FC6 = \u89E6\u53D1\u8BCD.some((w) => query.includes(w));
  const \u515C\u5E95\u95E8\u69DB2 = \u6709\u5B9E\u8BCD ? \u5728\u95EE\u8BB0\u5FC6 ? \u95EE\u8BB0\u5FC6\u95E8\u69DB : \u65E5\u5E38\u95E8\u69DB : \u515C\u5E95\u95E8\u69DB;
  const \u53C2\u8003\u65F6\u523B = \u6709\u5B9E\u8BCD ? Date.now() : seenState.lastSayAt ?? Date.now();
  const hits = keywordHitScore(\u68C0\u7D22\u53E5, docs, {
    k: o.hitTopK,
    context: seenState.recent.join(" "),
    minScore: \u515C\u5E95\u95E8\u69DB2,
    now: \u53C2\u8003\u65F6\u523B,
    // 明确在问记忆时放宽筛选：漏检比误检糟。不这么做「记忆/插件/优化/生日」这类
    // 由常用字组成的内容词会被整体丢掉，query 变空、一条都翻不到（2026-11-22 实测）。
    relax: \u5728\u95EE\u8BB0\u5FC6
  });
  const tScore = Date.now();
  if (\u5728\u95EE\u8BB0\u5FC6) {
    const \u6B63\u6587hits = keywordHitScore(\u68C0\u7D22\u53E5, docsFull, {
      k: o.hitTopK,
      context: seenState.recent.join(" "),
      minScore: \u515C\u5E95\u95E8\u69DB2 + \u6B63\u6587\u8DEF\u52A0\u6210,
      now: \u53C2\u8003\u65F6\u523B,
      relax: true
    });
    for (const h of \u6B63\u6587hits) if (!hits.some((x) => x.id === h.id)) hits.push(h);
    hits.sort((a, b) => b.score - a.score);
    hits.length = Math.min(hits.length, o.hitTopK);
  }
  const byId = new Map(hitRows.map((r) => [r.id, r]));
  const \u786E\u8BA4\u8BCD = [...new Set(tokenize(\u68C0\u7D22\u53E5).filter((t) => !\u592A\u5E38\u89C1(t)))];
  const \u95E8\u69DB = \u5728\u95EE\u8BB0\u5FC6 ? \u786E\u8BA4\u95E8\u69DB_\u95EE\u8BB0\u5FC6 : \u786E\u8BA4\u95E8\u69DB_\u65E5\u5E38;
  const scored = hits.map((h) => {
    const row = byId.get(h.id);
    const \u6B63\u6587\u8BCD = new Set(tokenize(row?.content ?? ""));
    const \u5173\u952E\u8BCD\u8BCD = new Set(tokenize((row?.keywords ?? []).join(" ")));
    const \u6B63\u6587\u547D\u4E2D = \u786E\u8BA4\u8BCD.filter((t) => \u6B63\u6587\u8BCD.has(t)).length;
    const \u5173\u952E\u547D\u4E2D = \u786E\u8BA4\u8BCD.filter((t) => \u5173\u952E\u8BCD\u8BCD.has(t)).length;
    const \u786E\u8BA4\u5206 = h.score + Math.min(\u6B63\u6587\u547D\u4E2D\u52A0\u5206\u4E0A\u9650, \u6B63\u6587\u547D\u4E2D\u52A0\u5206 * \u6B63\u6587\u547D\u4E2D) - (\u6B63\u6587\u547D\u4E2D === 0 ? \u6B63\u6587\u96F6\u547D\u4E2D\u6263\u5206 : 0);
    return { ...h, score: \u786E\u8BA4\u5206, _\u6B63\u6587\u547D\u4E2D: \u6B63\u6587\u547D\u4E2D, _\u5173\u952E\u547D\u4E2D: \u5173\u952E\u547D\u4E2D };
  }).filter((h) => h.score >= \u95E8\u69DB).sort((a, b) => b.score - a.score);
  const out = scored.map((h) => {
    const row = byId.get(h.id);
    return {
      id: h.id,
      level: h.level,
      content: row?.content ?? h.content,
      project: row?.project ?? null,
      updated_at: row?.updated_at ?? null,
      emotion: row?.emotion ?? null,
      score: h.score
    };
  });
  const tEnd = Date.now();
  hitPerf.list = tList - t0;
  hitPerf.pre = tPre - tList;
  hitPerf.docs = tDocs - tPre;
  hitPerf.score = tScore - tDocs;
  hitPerf.confirm = tEnd - tScore;
  hitPerf.total = tEnd - t0;
  return out;
}
var \u539F\u8BDD\u7F13\u5B58 = null;
function \u53D6\u672C\u573A\u539F\u8BDD(userText) {
  const \u6587\u4EF62 = \u627E\u6700\u8FD1\u7684\u4F1A\u8BDD();
  if (!\u6587\u4EF62) return null;
  try {
    const \u5168 = \u89E3\u4F1A\u8BDD\u65E5\u5FD7(\u6587\u4EF62);
    if (!\u539F\u8BDD\u7F13\u5B58 || \u539F\u8BDD\u7F13\u5B58.\u952E !== \u6587\u4EF62 || \u539F\u8BDD\u7F13\u5B58.\u957F\u5EA6 > \u5168.length) {
      \u539F\u8BDD\u7F13\u5B58 = { \u952E: \u6587\u4EF62, \u957F\u5EA6: \u5168.length, \u884C\u4EEC: \u62BD\u884C(\u5168) };
    } else if (\u539F\u8BDD\u7F13\u5B58.\u957F\u5EA6 < \u5168.length) {
      const \u65B0 = \u5168.slice(\u539F\u8BDD\u7F13\u5B58.\u957F\u5EA6);
      const \u5207 = \u65B0.indexOf("\n");
      const \u884C\u4EEC2 = \u5207 >= 0 ? \u62BD\u884C(\u65B0.slice(\u5207 + 1)) : [];
      \u539F\u8BDD\u7F13\u5B58 = { \u952E: \u6587\u4EF62, \u957F\u5EA6: \u5168.length, \u884C\u4EEC: [...\u539F\u8BDD\u7F13\u5B58.\u884C\u4EEC, ...\u884C\u4EEC2] };
    }
    const \u884C\u4EEC = \u539F\u8BDD\u7F13\u5B58.\u884C\u4EEC;
    const \u672B = [...\u884C\u4EEC].reverse().find((r) => r.\u8C01 === "\u4E3B\u4EBA");
    const \u5934 = userText.replace(/\s+/g, " ").trim().slice(0, 12);
    if (!\u672B || !\u5934 || !\u672B.\u6587.includes(\u5934)) return null;
    return \u884C\u4EEC;
  } catch {
    return null;
  }
}
function \u8865\u672C\u573A\u539F\u8BDD(userText) {
  const \u884C\u4EEC = \u53D6\u672C\u573A\u539F\u8BDD(userText);
  if (!\u884C\u4EEC || \u884C\u4EEC.length < 3) return "";
  const \u547D\u4E2D = \u68C0\u7D22\u539F\u6587(\u884C\u4EEC, userText, \u539F\u8BDD\u5757\u6570 + 2).filter((h) => h.\u5206 >= \u539F\u8BDD\u547D\u4E2D\u95E8\u69DB);
  const \u65E7 = \u547D\u4E2D.filter((h) => h.\u539F\u4E0B\u6807 < \u884C\u4EEC.length - 1);
  if (!\u65E7.length) return "";
  const \u6BB5 = \u6E32\u67D3\u539F\u6587(\u884C\u4EEC, \u65E7.slice(0, \u539F\u8BDD\u5757\u6570), \u539F\u8BDD\u5757\u5B57\u6570);
  if (!\u6BB5) return "";
  return `
\u3014\u672C\u573A\u539F\u8BDD\u3015${\u6BB5}`;
}
function \u8865\u65E7\u539F\u8BDD(db, userText, sessionId, now = Date.now()) {
  if (!userText || userText.length < 4) return "";
  let \u547D\u4E2D;
  try {
    \u547D\u4E2D = \u641C\u5757(db, userText, { k: 1, \u6700\u5C11\u547D\u4E2D: \u539F\u8BDD\u547D\u4E2D\u95E8\u69DB, \u6392\u9664\u4F1A\u8BDD: sessionId, now });
  } catch {
    return "";
  }
  const \u5934 = \u547D\u4E2D[0];
  if (!\u5934 || !\u5934.text) return "";
  const \u59292 = Number.isFinite(\u5934.at) && \u5934.at > 16e11 ? new Date(\u5934.at).toISOString().slice(0, 10) : "";
  const \u6587 = \u5934.text.length > \u539F\u8BDD\u5757\u5B57\u6570 ? `${\u5934.text.slice(0, \u539F\u8BDD\u5757\u5B57\u6570)}\u2026` : \u5934.text;
  return \u59292 ? `
\u3014\u65E7\u4F1A\u8BDD\u539F\u8BDD ${\u59292}\u3015${\u6587}` : `
\u3014\u65E7\u4F1A\u8BDD\u539F\u8BDD\u3015${\u6587}`;
}
function buildHitInjection(db, workspace, sessionId, userText, opts = {}, dir = ".neko-memory") {
  const o = { ...DEFAULT_OPTS, ...opts };
  const fresh = hitQuery(db, workspace, sessionId, userText, o, dir);
  if (fresh.length === 0) return null;
  const lines = [keyedValue("labels", "inject.hitHeader")];
  const \u7528\u4E0A = [];
  let \u5DF2\u7528 = 0;
  for (const h of fresh) {
    const \u6458\u8981 = h.content.length > \u6CE8\u5165\u6458\u8981\u5B57\u6570 ? `${h.content.slice(0, \u6CE8\u5165\u6458\u8981\u5B57\u6570)}\u2026\uFF08\u7EC6\u8282\u7528 memory_read ${h.id.slice(0, 12)}\uFF09` : h.content;
    if (\u7528\u4E0A.length > 0 && \u5DF2\u7528 + \u6458\u8981.length > \u6CE8\u5165\u603B\u5B57\u6570\u9884\u7B97) break;
    \u5DF2\u7528 += \u6458\u8981.length;
    \u7528\u4E0A.push(h);
    const proj = projectLabel(h.project);
    const time = h.updated_at ? ` ${new Date(h.updated_at).toISOString().slice(0, 16).replace("T", " ")} [${relativeTime(h.updated_at)}]` : "";
    const \u60C5 = \u60C5\u7EEA\u6587\u5B57(h.emotion ?? null);
    lines.push(`[${proj} : ${h.level}] [${h.id}]${time}${\u60C5 ? ` \u3014\u5F53\u65F6\uFF1A${\u60C5}\u3015` : ""}`);
    lines.push(\u6458\u8981);
    lines.push("");
  }
  const text = lines.join("\n").trimEnd();
  const \u539F\u8BDD = \u8865\u672C\u573A\u539F\u8BDD(userText);
  const \u65E7\u539F\u8BDD = \u8865\u65E7\u539F\u8BDD(db, userText, sessionId);
  const \u6B63\u6587 = [text, \u539F\u8BDD, \u65E7\u539F\u8BDD].filter(Boolean).join("\n");
  const ids = \u7528\u4E0A.map((h) => h.id);
  markInjected(workspace, sessionId, ids, dir);
  const \u73B0\u5728 = Date.now();
  try {
    for (const h of \u7528\u4E0A) db.logInjected(h.level, h.id, \u73B0\u5728);
    markPending(workspace, sessionId, \u7528\u4E0A.map((h) => ({ id: h.id, level: h.level })), dir);
  } catch {
  }
  return { text: \u6B63\u6587, injectedIds: ids };
}

// src/source.ts
var PLUGIN_NAME = "neko-memory";
var PLUGIN_KIND = `plugin:${PLUGIN_NAME}`;
var PLUGIN_SOURCE = { kind: PLUGIN_KIND };
function isNekoSource(source) {
  if (source === null || typeof source !== "object") return false;
  const record = source;
  if (record.kind === PLUGIN_KIND) return true;
  return record.kind === "plugin" && record.plugin === PLUGIN_NAME;
}

// src/dream/messages.ts
var DREAM_MARKER = "[neko-memory-dream]";
function shortSessionId(sid) {
  return (sid.startsWith("session-") ? sid.slice(8) : sid).slice(0, 8);
}
function dreamLog(ws, dir, msg) {
  try {
    appendFileSync2(join14(ws, dir, "dream-debug.log"), `[${(/* @__PURE__ */ new Date()).toISOString()}] ${msg}
`);
  } catch {
  }
}
var LEVEL_ORDER = { project: 0, topic: 1, fact: 2, lesson: 3, rules: 4, soul: 5, user: 6 };
function formatTime(t) {
  return new Date(t).toISOString().slice(0, 16).replace("T", " ");
}
function groupByProject(rows) {
  const byProject = /* @__PURE__ */ new Map();
  for (const r of rows) {
    const list = projectList(r.project);
    const key = list.length > 0 ? list[0] : "";
    if (!byProject.has(key)) byProject.set(key, []);
    byProject.get(key).push(r);
  }
  for (const list of byProject.values()) {
    list.sort((a, b) => {
      const l = LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level];
      if (l !== 0) return l;
      return a.created_at - b.created_at;
    });
  }
  return [...byProject.entries()].sort((a, b) => a[0] === "" ? 1 : b[0] === "" ? -1 : a[0].localeCompare(b[0])).map(([name2, rows2]) => ({ name: name2, rows: rows2 }));
}
function collectDreamRounds(db, sessionId, workspace, dir = ".neko-memory", rulesReviewDays = DEFAULT_RULES_REVIEW_DAYS) {
  const seen = /* @__PURE__ */ new Set([...readSeen(workspace, sessionId, dir), ...readWritten(workspace, sessionId, dir)]);
  const atomic = [];
  const topic = [];
  for (const level of ["project", "fact", "lesson", "rules", "soul", "user"]) {
    for (const r of db.list(level)) {
      if (!(r.source_session === sessionId || seen.has(r.id))) continue;
      if (level === "rules" && rulesReviewDays > 0 && Date.now() - r.updated_at > rulesReviewDays * 864e5) continue;
      atomic.push(r);
    }
  }
  for (const r of db.list("topic")) {
    if (r.source_session === sessionId || seen.has(r.id)) topic.push(r);
  }
  const rounds = [];
  if (atomic.length > 0) rounds.push({ kind: "atomic", groups: groupByProject(atomic) });
  rounds.push({ kind: "topic", groups: groupByProject(topic) });
  const projects = /* @__PURE__ */ new Set();
  for (const r of [...atomic, ...topic]) for (const p of projectList(r.project)) projects.add(p);
  if (projects.size > 0) rounds.push({ kind: "project-summary", groups: [], projects: [...projects].sort() });
  return rounds;
}
function formatRow(r, kwLabel, noneLabel) {
  const head = r.content.replace(/\s+/g, " ").trim();
  const meta = [r.level];
  if (r.level === "project" && r.subcategory) meta.push(r.subcategory);
  if (r.title) meta.push(`\u300A${r.title}\u300B`);
  if (r.status !== "active") meta.push(r.status);
  meta.push(`${r.id} ${formatTime(r.updated_at)}`);
  const kw = (r.keywords ?? []).filter((k) => typeof k === "string" && k.length > 0);
  const kwLine = kw.length > 0 ? kw.join(", ") : noneLabel;
  return `- [${meta.join(" ")}] ${head}
  ${kwLabel} ${kwLine}`;
}
var \u65E5\u8BB0\u6587\u4EF6\u8DEF\u5F84 = "";
function setDiaryFile(\u8DEF\u5F84) {
  \u65E5\u8BB0\u6587\u4EF6\u8DEF\u5F84 = typeof \u8DEF\u5F84 === "string" ? \u8DEF\u5F84.trim() : "";
}
function \u8BFB\u65E5\u8BB0\u6458\u8981(\u6761\u6570 = 10, \u6BCF\u6761\u5B57\u6570 = 300, \u6307\u5B9A\u8DEF\u5F84) {
  try {
    const \u5019\u9009 = \u6307\u5B9A\u8DEF\u5F84 && \u6307\u5B9A\u8DEF\u5F84.trim() ? \u6307\u5B9A\u8DEF\u5F84.trim() : \u65E5\u8BB0\u6587\u4EF6\u8DEF\u5F84;
    const \u6587\u4EF62 = \u5019\u9009 ? \u5019\u9009 : join14(process.env.DSH_HOME || join14(homedir5(), ".dsh"), "fish-diary", "entries.json");
    if (!existsSync9(\u6587\u4EF62)) return "";
    const \u5168\u90E8 = JSON.parse(readFileSync10(\u6587\u4EF62, "utf8"));
    if (!Array.isArray(\u5168\u90E8) || \u5168\u90E8.length === 0) return "";
    const \u6700\u8FD1 = \u5168\u90E8.slice(-\u6761\u6570);
    return \u6700\u8FD1.map((e) => {
      const \u65F6 = String(e.at ?? e.date ?? "").trim();
      const \u5FC3 = e.mood ? `\uFF08\u5F53\u65F6\u7684\u611F\u53D7\uFF1A${e.mood}\uFF09` : "";
      const \u6587 = String(e.text ?? "").replace(/\s+/g, " ").slice(0, \u6BCF\u6761\u5B57\u6570);
      return `- ${\u65F6}${\u5FC3}${\u6587}`;
    }).join("\n");
  } catch {
    return "";
  }
}
function \u8BFB\u6700\u8FD1\u4E00\u5468(db, T6, \u6761\u6570 = 40, \u5929\u6570 = 7) {
  try {
    const since = T6 - \u5929\u6570 * 24 * 3600 * 1e3;
    const rows = [];
    for (const [level, list] of Object.entries(db.allActive())) {
      for (const r of list) if (r.updated_at >= since) rows.push({ level, r });
    }
    if (rows.length === 0) return "";
    rows.sort((a, b) => b.r.updated_at - a.r.updated_at);
    return rows.slice(0, \u6761\u6570).map(({ level, r }) => {
      const \u6587 = String(r.title || r.content || "").replace(/\s+/g, " ").slice(0, 80);
      const \u9879\u76EE = r.project ? `[${r.project}]` : "";
      return `- ${formatTime(r.updated_at)} ${level}${\u9879\u76EE} ${\u6587}`;
    }).join("\n");
  } catch {
    return "";
  }
}
function \u8BFB\u6700\u8FD1\u4E00\u5468stale(db, T6, \u6761\u6570 = 20, \u5929\u6570 = 7) {
  try {
    const since = T6 - \u5929\u6570 * 24 * 3600 * 1e3;
    const rows = [];
    for (const level of ["fact", "lesson", "topic", "rules", "user", "soul", "project"]) {
      for (const r of db.list(level, { status: "stale" })) {
        if (r.updated_at < since) continue;
        if (level !== "fact" && level !== "lesson" && (r.importance ?? 1) < 3) continue;
        rows.push({ level, r });
      }
    }
    if (rows.length === 0) return "";
    rows.sort((a, b) => b.r.updated_at - a.r.updated_at);
    return rows.slice(0, \u6761\u6570).map(({ level, r }) => {
      const \u6587 = String(r.title || r.content || "").replace(/\s+/g, " ").slice(0, 80);
      const \u9879\u76EE = r.project ? `[${r.project}]` : "";
      return `- ${formatTime(r.updated_at)} ${level} imp=${r.importance ?? 1}${\u9879\u76EE} ${\u6587}`;
    }).join("\n");
  } catch {
    return "";
  }
}
function \u8BFB\u91CD\u6784\u5019\u9009(db, T6, \u6761\u6570 = 12) {
  try {
    const \u65B0\u9650 = T6 - 14 * 864e5;
    const \u5168\u90E8 = [];
    for (const lv of ["fact", "lesson", "topic"]) {
      for (const r of db.list(lv)) if (r.status === "active") \u5168\u90E8.push(r);
    }
    const \u65B0\u6761 = \u5168\u90E8.filter((r) => r.updated_at >= \u65B0\u9650);
    if (\u65B0\u6761.length === 0) return "";
    const docs = \u5168\u90E8.map((r) => ({
      id: r.id,
      level: r.level,
      title: r.title ?? null,
      content: r.content,
      keywords: r.keywords ?? [],
      importance: r.importance ?? 1,
      created_at: r.created_at,
      updated_at: r.updated_at
    }));
    const \u5019\u9009 = [];
    const \u89C1\u8FC7 = /* @__PURE__ */ new Set();
    for (const \u65B0 of \u65B0\u6761) {
      const \u6587 = `${\u65B0.content} ${(\u65B0.keywords ?? []).join(" ")}`;
      for (const h of findSimilar(\u6587, docs, 8)) {
        if (h.id === \u65B0.id) continue;
        const \u65E7 = \u5168\u90E8.find((r) => r.id === h.id);
        if (!\u65E7 || !(\u65E7.updated_at < \u65B0.updated_at)) continue;
        if (h.similarity < 0.45) continue;
        const \u952E = `${\u65E7.id}>${\u65B0.id}`;
        if (\u89C1\u8FC7.has(\u952E)) continue;
        \u89C1\u8FC7.add(\u952E);
        \u5019\u9009.push({ \u65E7, \u65B0, \u76F8\u4F3C: h.similarity });
      }
    }
    \u5019\u9009.sort((a, b) => b.\u76F8\u4F3C - a.\u76F8\u4F3C);
    if (\u5019\u9009.length === 0) return "";
    const \u6458 = (r) => `${r.title ? `${r.title}\uFF1A` : ""}${String(r.content).replace(/\s+/g, " ").slice(0, 90)}`;
    return \u5019\u9009.slice(0, \u6761\u6570).map(({ \u65E7, \u65B0, \u76F8\u4F3C }) => `- \u65E7 [${\u65E7.level} ${\u65E7.id} ${formatTime(\u65E7.updated_at)}] ${\u6458(\u65E7)}
  \u21B3 \u65B0 [${\u65B0.level} ${\u65B0.id} ${formatTime(\u65B0.updated_at)}] ${\u6458(\u65B0)}\uFF08\u76F8\u4F3C\u5EA6 ${\u76F8\u4F3C}\uFF09`).join("\n");
  } catch {
    return "";
  }
}
function buildDreamMessage(db, sessionId, T6, rounds, idx) {
  const round = rounds[idx];
  const lbl3 = (key, params) => fillTemplate(keyedValue("labels", key), params);
  const lines = [
    `${DREAM_MARKER} ${lbl3("dream.title")}`,
    "",
    ...resolveSlotText("dream-header", {
      timestamp: formatTime(T6),
      idx: String(idx + 1),
      total: String(rounds.length),
      roundKind: lbl3(`dream.round.${round.kind}`)
    }).split("\n"),
    ""
  ];
  if (round.kind === "project-summary") {
    lines.push(...resolveSlotText("dream-project-summary", { projects: (round.projects ?? []).join("\u3001") }).split("\n"));
  } else {
    const kwLabel = lbl3("dream.row.keywordsLabel");
    const noneLabel = lbl3("dream.row.none");
    const groupsText = round.groups.map((g) => {
      const name2 = g.name === "" ? lbl3("dream.groupUnlabeled") : g.name;
      return `${lbl3("dream.groupHeader", { name: name2 })}
${g.rows.map((r) => formatRow(r, kwLabel, noneLabel)).join("\n")}`;
    }).join("\n\n");
    const listBlock = round.groups.length === 0 ? `
${lbl3("dream.topic.empty")}` : `

${groupsText}`;
    lines.push(...resolveSlotText(round.kind === "topic" ? "dream-topic" : "dream-atomic", { list: listBlock }).split("\n"));
    if (round.kind === "topic") {
      const \u65E5\u8BB0 = \u8BFB\u65E5\u8BB0\u6458\u8981();
      if (\u65E5\u8BB0) {
        lines.push(
          "",
          "\u3010\u6700\u8FD1\u65E5\u8BB0\u3011\u8FD9\u4E9B\u662F\u6211\u81EA\u5DF1\u5199\u5728\u672C\u5B50\u91CC\u7684\uFF08\u539F\u6587\u8FD8\u5728 `.dsh/fish-diary/entries.json`\uFF0C\u8FD9\u91CC\u53EA\u662F\u7ED9\u4F60\u770B\u6750\u6599\uFF09\uFF1A",
          \u65E5\u8BB0
        );
      }
      const \u4E00\u5468 = \u8BFB\u6700\u8FD1\u4E00\u5468(db, T6);
      if (\u4E00\u5468) {
        lines.push("", "\u3010\u8FD9\u4E00\u5468\u3011\u4E03\u5929\u91CC\u65B0\u589E\u6216\u6539\u8FC7\u7684\u8BB0\u5FC6\uFF08\u53EA\u7ED9\u6807\u9898\uFF0C\u7EC6\u8282\u7528 memory_search \u67E5\uFF09\uFF1A", \u4E00\u5468);
      }
      const \u9000\u56DE\u7684 = \u8BFB\u6700\u8FD1\u4E00\u5468stale(db, T6);
      if (\u9000\u56DE\u7684) {
        lines.push("", "\u3010\u8FD9\u5468\u88AB\u6807 stale \u7684\u3011\u81EA\u52A8\u8870\u51CF\u5076\u5C14\u8BEF\u5224\uFF0C\u9010\u6761\u770B\u4E00\u773C\uFF0C\u8BE5\u6062\u590D\u7684\u7528 memory_update \u6539\u56DE active\uFF1A", \u9000\u56DE\u7684);
      }
      const \u91CD\u6784 = \u8BFB\u91CD\u6784\u5019\u9009(db, T6);
      if (\u91CD\u6784) {
        lines.push(
          "",
          "\u3010\u56DE\u5FC6\u91CD\u6784\u5019\u9009\u3011\u8FD1 14 \u5929\u5199/\u6539\u8FC7\u7684\u65B0\u8BB0\u5FC6\uFF0C\u548C\u5E93\u91CC\u66F4\u65E9\u3001\u5185\u5BB9\u76F8\u8FD1\u7684\u65E7\u7ED3\u8BBA\u914D\u6210\u4E86\u5BF9\u3002\u4E0D\u662F\u53EB\u4F60\u5168\u6539\u2014\u2014\u9010\u5BF9\u91CD\u770B\uFF0C\u6309\u4E0B\u9762\u7684\u53CD\u520D\u4FDD\u771F\u95F8\u95E8\u529E\uFF1A",
          \u91CD\u6784,
          "",
          "\u56DE\u5FC6\u91CD\u6784 \xB7 \u53CD\u520D\u4FDD\u771F\u95F8\u95E8\uFF1A",
          "1. \u5148 memory_read \u65E7\u6761\u770B\u5168\u6587\u3001\u6539\u52A8\u53F2\u548C evidence\uFF0C\u518D\u7528 memory_recall / memory_search(chunks) \u7FFB\u539F\u8BDD\u6838\u5BF9\uFF1B\u6CA1\u7FFB\u5230\u539F\u6587\u5C31\u522B\u6539\u3002",
          "2. \u65B0\u4E8B\u5B9E\u786E\u5B9E\u63A8\u7FFB\u4E86\u65E7\u7ED3\u8BBA\uFF0C\u624D\u6E29\u548C\u6539\u5199\uFF1A\u4F18\u5148\u66F4\u65B0\u65E7\u6761 content/evidence\uFF08\u65E7\u6B63\u6587\u4F1A\u81EA\u52A8\u7559\u5728\u6539\u52A8\u53F2\uFF09\uFF1B\u53E6\u7ACB\u65B0\u6761\u7684\u8BDD\uFF0C\u628A\u65E7\u6761\u6807 superseded\u3001superseded_by \u6307\u5230\u65B0\u6761\u3002",
          "3. \u8BC1\u636E\u4E00\u534A\u652F\u6301\u4E00\u534A\u63A8\u7FFB\u3001\u62FF\u4E0D\u51C6\u7684\uFF0C\u6807 contested \u5E76\u628A\u4E24\u8FB9\u8BC1\u636E\u5199\u8FDB evidence\uFF0C\u522B\u786C\u538B\u6210\u4E00\u8FB9\u3002",
          "4. soul / user / rules \u53EA\u5217\u5EFA\u8BAE\uFF0C\u4E0D\u81EA\u52A8\u8986\u76D6\u3002"
        );
      }
    }
  }
  return createUserMessage({ content: [{ type: "text", text: lines.join("\n") }], source: PLUGIN_SOURCE });
}

// src/scrub.ts
var RULES = [
  // PEM 私钥（OpenSSH / RSA / EC / PKCS#8）
  { kind: "\u79C1\u94A5", re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, mask: "[\u5DF2\u9690\u85CF:\u79C1\u94A5]" },
  // OpenAI / DeepSeek / 各类兼容 OpenAI 的网关
  { kind: "API \u5BC6\u94A5", re: /\bsk-[A-Za-z0-9_-]{16,}\b/g, mask: "[\u5DF2\u9690\u85CF:API \u5BC6\u94A5]" },
  // GitHub：ghp_/gho_/ghu_/ghs_/ghr_ 与细粒度 PAT
  { kind: "GitHub \u4EE4\u724C", re: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, mask: "[\u5DF2\u9690\u85CF:GitHub \u4EE4\u724C]" },
  // AWS Access Key ID
  { kind: "AWS \u5BC6\u94A5", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, mask: "[\u5DF2\u9690\u85CF:AWS \u5BC6\u94A5]" },
  // Google API Key
  { kind: "Google \u5BC6\u94A5", re: /\bAIza[0-9A-Za-z_-]{35}\b/g, mask: "[\u5DF2\u9690\u85CF:Google \u5BC6\u94A5]" },
  // Slack
  { kind: "Slack \u4EE4\u724C", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, mask: "[\u5DF2\u9690\u85CF:Slack \u4EE4\u724C]" },
  // 通用 Bearer / Authorization 头
  { kind: "Bearer \u4EE4\u724C", re: /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/g, mask: "Bearer [\u5DF2\u9690\u85CF]" },
  // JWT（三段 base64url，头必为 eyJ）
  { kind: "JWT", re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, mask: "[\u5DF2\u9690\u85CF:JWT]" },
  // 口令赋值：「密码：xxx」「password=xxx」「api_key: xxx」
  // 值只吃到空白/引号/中文标点为止，避免把后半句正常文字一起吞掉。
  {
    kind: "\u53E3\u4EE4",
    re: /((?:密码|口令|密钥|password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)\s*[:=：]\s*)(["'`]?)([^\s"'`,，。；;、)）]{6,})\2/gi,
    mask: "$1$2[\u5DF2\u9690\u85CF]$2"
  }
];
function scrubSecrets(input) {
  if (typeof input !== "string" || input.length === 0) return { text: input, hits: [] };
  let text = input;
  const counts = /* @__PURE__ */ new Map();
  for (const rule of RULES) {
    const re = new RegExp(rule.re.source, rule.re.flags);
    const before = text;
    text = text.replace(re, (...args) => {
      counts.set(rule.kind, (counts.get(rule.kind) ?? 0) + 1);
      return rule.mask ?? "[\u5DF2\u9690\u85CF]";
    });
    if (text.length === 0 && before.length > 0) text = before;
  }
  const hits = [...counts.entries()].map(([kind, count]) => ({ kind, count }));
  return { text, hits };
}
function mergeHits(hits) {
  const counts = /* @__PURE__ */ new Map();
  for (const h of hits) counts.set(h.kind, (counts.get(h.kind) ?? 0) + h.count);
  return [...counts.entries()].map(([kind, count]) => ({ kind, count }));
}
function scrubSummary(hits) {
  if (hits.length === 0) return null;
  const total = hits.reduce((n, h) => n + h.count, 0);
  return `\u5DF2\u906E\u853D ${total} \u5904\u51ED\u636E\uFF08${hits.map((h) => `${h.kind}\xD7${h.count}`).join("\u3001")}\uFF09\uFF0C\u5176\u4F59\u5185\u5BB9\u7167\u5E38\u8BB0\u5F55`;
}

// src/quotes.ts
import { readdirSync as readdirSync7, statSync as statSync7 } from "node:fs";
import { homedir as homedir6 } from "node:os";
import { join as join15 } from "node:path";
var \u5F15\u53F7\u8868 = { "\u300C": "\u300D", "\u300E": "\u300F", "\u201C": "\u201D", '"': '"', "\u2018": "\u2019" };
function \u62BD\u5F15\u53F7(content) {
  const \u6587\u672C = String(content || "");
  const \u7ED3\u679C = [];
  for (let i = 0; i < \u6587\u672C.length; i++) {
    const \u5F00 = \u6587\u672C[i];
    const \u95ED = \u5F15\u53F7\u8868[\u5F00];
    if (!\u95ED) continue;
    const \u5230 = \u6587\u672C.indexOf(\u95ED, i + 1);
    if (\u5230 < 0) continue;
    const \u5185 = \u6587\u672C.slice(i + 1, \u5230).trim();
    if (\u5185.length >= 4 && \u5185.length <= 120 && !\u7ED3\u679C.includes(\u5185)) \u7ED3\u679C.push(\u5185);
    i = \u5230;
  }
  return \u7ED3\u679C;
}
function \u5F52\u4E00(s) {
  return String(s || "").replace(/[\s\u3000]+/g, "").replace(/[，。！？、；：“”‘’（）【】…—·,.!?;:()\[\]<>"'「」『』~～\-]/g, "");
}
function \u8C01\u8BF4\u8FC7(\u53E5\u5B50, \u884C\u4EEC) {
  const \u8981 = \u5F52\u4E00(\u53E5\u5B50);
  if (\u8981.length < 4) return "";
  let \u4E3B = false;
  let \u6211 = false;
  for (const \u884C of \u884C\u4EEC) {
    const \u6587 = \u5F52\u4E00(\u884C.\u6587);
    if (!\u6587.includes(\u8981)) continue;
    if (\u884C.\u8C01 === "\u4E3B\u4EBA") \u4E3B = true;
    else \u6211 = true;
    if (\u4E3B && \u6211) return "\u53CC\u65B9";
  }
  if (\u4E3B) return "\u4E3B";
  if (\u6211) return "\u6211";
  return "";
}
function \u53D6src\u4F1A\u8BDD(content) {
  const m = /src:\s*session-([0-9a-zA-Z-]{6,40})/.exec(String(content || ""));
  if (m) return m[1];
  const m2 = /session-([0-9a-zA-Z-]{6,40})/.exec(String(content || ""));
  return m2 ? m2[1] : null;
}
function \u627E\u4F1A\u8BDD\u6587\u4EF6\u524D\u7F00(\u524D\u7F00) {
  const \u6839 = join15(process.env.DSH_HOME || join15(homedir6(), ".dsh"), "sessions");
  const \u540D = \u524D\u7F00.replace(/^session-/, "");
  if (\u540D.length < 6) return null;
  let \u5DE5\u4F5C\u533A\u4EEC;
  try {
    \u5DE5\u4F5C\u533A\u4EEC = readdirSync7(\u6839);
  } catch {
    return null;
  }
  for (const \u5DE5\u4F5C\u533A of \u5DE5\u4F5C\u533A\u4EEC) {
    let \u4F1A\u8BDD\u4EEC;
    try {
      \u4F1A\u8BDD\u4EEC = readdirSync7(join15(\u6839, \u5DE5\u4F5C\u533A));
    } catch {
      continue;
    }
    for (const \u4F1A\u8BDD of \u4F1A\u8BDD\u4EEC) {
      if (!\u4F1A\u8BDD.replace(/^session-/, "").startsWith(\u540D)) continue;
      const \u6587\u4EF62 = join15(\u6839, \u5DE5\u4F5C\u533A, \u4F1A\u8BDD, "session.v4.jsonl.zstd");
      try {
        if (statSync7(\u6587\u4EF62).size > 0) return \u6587\u4EF62;
      } catch {
      }
    }
  }
  return null;
}
var \u7F13\u5B58 = null;
function \u8BFB\u884C(\u6587\u4EF62) {
  let \u952E = \u6587\u4EF62;
  try {
    const st = statSync7(\u6587\u4EF62);
    \u952E = `${\u6587\u4EF62}|${st.mtimeMs}|${st.size}`;
  } catch {
    return [];
  }
  if (\u7F13\u5B58 && \u7F13\u5B58.\u952E === \u952E) return \u7F13\u5B58.\u884C\u4EEC;
  const \u884C\u4EEC = \u62BD\u884C(\u89E3\u4F1A\u8BDD\u65E5\u5FD7(\u6587\u4EF62)).map((r) => ({ \u8C01: r.\u8C01, \u6587: r.\u6587 }));
  \u7F13\u5B58 = { \u952E, \u884C\u4EEC };
  return \u884C\u4EEC;
}
function \u6838\u5BF9\u5F15\u53F7(content) {
  const \u53E5\u4EEC = \u62BD\u5F15\u53F7(content);
  if (!\u53E5\u4EEC.length) return { \u7591\u70B9: [], \u67E5\u4E86: false };
  const \u77ED = \u53D6src\u4F1A\u8BDD(content);
  if (!\u77ED) return { \u7591\u70B9: [], \u67E5\u4E86: false };
  const \u6587\u4EF62 = \u627E\u4F1A\u8BDD\u6587\u4EF6\u524D\u7F00(\u77ED);
  if (!\u6587\u4EF62) return { \u7591\u70B9: [], \u67E5\u4E86: false };
  let \u884C\u4EEC = [];
  try {
    \u884C\u4EEC = \u8BFB\u884C(\u6587\u4EF62);
  } catch {
    return { \u7591\u70B9: [], \u67E5\u4E86: false };
  }
  if (!\u884C\u4EEC.length) return { \u7591\u70B9: [], \u67E5\u4E86: false };
  const \u7591\u70B9 = [];
  for (const \u53E5 of \u53E5\u4EEC) {
    if (\u8C01\u8BF4\u8FC7(\u53E5, \u884C\u4EEC) === "\u6211") \u7591\u70B9.push({ \u53E5, \u53EA\u89C1\u4E8E: "\u6211" });
  }
  return { \u7591\u70B9, \u67E5\u4E86: true };
}

// src/timeparse.ts
var \u5929 = 864e5;
var \u5468\u51E0 = { \u4E00: 1, \u4E8C: 2, \u4E09: 3, \u56DB: 4, \u4E94: 5, \u516D: 6, \u65E5: 0, \u5929: 0, \u672B: 6 };
function \u5F53\u5929\u4E2D\u5348(ms) {
  const d = new Date(ms);
  d.setHours(12, 0, 0, 0);
  return d.getTime();
}
function \u52A0\u5929(ms, n) {
  return \u5F53\u5929\u4E2D\u5348(ms + n * \u5929);
}
function \u8BFB\u6570\u5B57(s) {
  if (/^\d+$/.test(s)) return Number(s);
  const \u4F4D = { \u96F6: 0, \u4E00: 1, \u4E8C: 2, \u4E24: 2, \u4E09: 3, \u56DB: 4, \u4E94: 5, \u516D: 6, \u4E03: 7, \u516B: 8, \u4E5D: 9 };
  if (s === "\u5341") return 10;
  const m = /^([一二两三四五六七八九])?十([一二三四五六七八九])?$/.exec(s);
  if (m) return (m[1] ? \u4F4D[m[1]] : 1) * 10 + (m[2] ? \u4F4D[m[2]] : 0);
  if ([...s].length === 1 && \u4F4D[s] !== void 0) return \u4F4D[s];
  return null;
}
function \u6708\u672B(ms) {
  const d = new Date(ms);
  d.setMonth(d.getMonth() + 1, 0);
  d.setHours(12, 0, 0, 0);
  return d.getTime();
}
function \u62BD\u5230\u671F\u65E5(text, base) {
  if (!text) return [];
  const \u51FA = [];
  const \u8BB0 = (at, \u539F\u6587) => {
    if (!Number.isFinite(at)) return;
    if (at < \u5F53\u5929\u4E2D\u5348(base) - \u5929) return;
    if (at > \u5F53\u5929\u4E2D\u5348(base) + 400 * \u5929) return;
    \u51FA.push({ at, \u539F\u6587 });
  };
  const \u56FA\u5B9A = [
    [/大后天/g, 3],
    [/后天/g, 2],
    [/明天|明日|明早|明晚/g, 1]
  ];
  for (const [re, n] of \u56FA\u5B9A) for (const m of text.matchAll(re)) \u8BB0(\u52A0\u5929(base, n), m[0]);
  for (const m of text.matchAll(/(?:过)?([0-9一二两三四五六七八九十]+)\s*天(?:以后|之后|后)?/g)) {
    const n = \u8BFB\u6570\u5B57(m[1]);
    if (n !== null && (m[0].startsWith("\u8FC7") || /(?:以后|之后|后)$/.test(m[0]))) \u8BB0(\u52A0\u5929(base, n), m[0]);
  }
  for (const m of text.matchAll(/过\s*([0-9一二两三四五六七八九十]+)\s*(?:个)?(?:周|星期|礼拜)/g)) {
    const n = \u8BFB\u6570\u5B57(m[1]);
    if (n !== null) \u8BB0(\u52A0\u5929(base, n * 7), m[0]);
  }
  for (const m of text.matchAll(/([0-9一二两三四五六七八九十]+)\s*(?:个)?(?:周|星期|礼拜)(?:以后|之后|后)/g)) {
    const n = \u8BFB\u6570\u5B57(m[1]);
    if (n !== null) \u8BB0(\u52A0\u5929(base, n * 7), m[0]);
  }
  for (const m of text.matchAll(/([0-9一二两三四五六七八九十]+)\s*个月(?:以后|之后|后)/g)) {
    const n = \u8BFB\u6570\u5B57(m[1]);
    if (n !== null) {
      const d = new Date(base);
      d.setMonth(d.getMonth() + n);
      d.setHours(12, 0, 0, 0);
      \u8BB0(d.getTime(), m[0]);
    }
  }
  for (const m of text.matchAll(/(下下|下|这|本)?(?:个)?(?:周|星期|礼拜)([一二三四五六日天末])/g)) {
    const \u524D\u7F00 = m[1] ?? "";
    const w = \u5468\u51E0[m[2]];
    if (w === void 0) continue;
    const now = new Date(base);
    const \u4ECA\u5929 = now.getDay();
    let \u5DEE = (w - \u4ECA\u5929 + 7) % 7;
    if (\u524D\u7F00 === "\u4E0B") \u5DEE += 7;
    if (\u524D\u7F00 === "\u4E0B\u4E0B") \u5DEE += 14;
    if (\u524D\u7F00 === "" && \u5DEE === 0 && m[2] !== "\u672B") \u5DEE = 0;
    \u8BB0(\u52A0\u5929(base, \u5DEE), m[0]);
  }
  for (const m of text.matchAll(/月底(?:之前|以前|前)?/g)) \u8BB0(\u6708\u672B(base), m[0]);
  for (const m of text.matchAll(/月初/g)) {
    const d = new Date(base);
    d.setDate(1);
    d.setHours(12, 0, 0, 0);
    \u8BB0(d.getTime(), m[0]);
  }
  for (const m of text.matchAll(/(?:(\d{1,2})\s*月\s*)?(\d{1,2})\s*[号日]/g)) {
    const mo = m[1] ? Number(m[1]) : null;
    const day = Number(m[2]);
    if (!day || day > 31) continue;
    const d = new Date(base);
    if (mo !== null) {
      d.setMonth(mo - 1, day);
    } else {
      d.setDate(day);
      if (d.getTime() < \u5F53\u5929\u4E2D\u5348(base) - \u5929) d.setMonth(d.getMonth() + 1);
    }
    d.setHours(12, 0, 0, 0);
    if (mo !== null && d.getTime() < \u5F53\u5929\u4E2D\u5348(base) - \u5929) continue;
    \u8BB0(d.getTime(), m[0]);
  }
  const \u89C1\u8FC7 = /* @__PURE__ */ new Set();
  const \u7ED3\u679C = [];
  for (const h of \u51FA.sort((a, b) => a.at - b.at)) {
    const key = new Date(h.at).toDateString();
    if (\u89C1\u8FC7.has(new Date(h.at).getTime())) continue;
    if (\u89C1\u8FC7.has(new Date(key).getTime())) continue;
    \u89C1\u8FC7.add(new Date(key).getTime());
    \u7ED3\u679C.push(h);
  }
  return \u7ED3\u679C;
}

// src/tools/shared.ts
var T = (key) => keyedValue("tools", key);
var L = (key, params) => fillTemplate(keyedValue("labels", key), params);
var toolGate;
function setMemoryToolGate(gate) {
  toolGate = gate;
}
function refuseOrThrow(kind, exec) {
  if (toolGate === void 0) return;
  const workspace = workspaceOf(exec);
  if (workspace === void 0) return;
  const sessionId = sessionIdOf(exec);
  const refusal = kind === "read" ? toolGate.refuseRead?.(workspace, sessionId) : toolGate.refuseWrite?.(workspace, sessionId);
  if (refusal !== null && refusal !== void 0) throw new Error(refusal);
}
function describeArg(value) {
  if (typeof value === "string") return `string("${value.slice(0, 40)}")`;
  if (Array.isArray(value)) return `array(${value.length})`;
  if (value === null) return "null";
  return typeof value;
}
function normalizeKeywords(raw) {
  const out = [];
  const push = (v) => {
    const t = v.trim();
    if (t.length > 0) out.push(t);
  };
  const walk = (v) => {
    if (Array.isArray(v)) {
      for (const item of v) walk(item);
      return;
    }
    if (typeof v !== "string") return;
    const text = v.trim();
    if (text.length === 0) return;
    if (text.startsWith("[")) {
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) {
          walk(parsed);
          return;
        }
      } catch {
      }
      walk(text.replace(/^\[+|\]+$/g, ""));
      return;
    }
    if (/[,，、;；\n]/.test(text)) {
      for (const part of text.split(/[,，、;；\n]+/)) push(part);
      return;
    }
    push(text);
  };
  walk(raw);
  return out;
}
function coerceNumber(raw) {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : void 0;
  if (typeof raw === "string") {
    const t = raw.trim();
    if (t.length === 0) return void 0;
    const n = Number(t);
    return Number.isFinite(n) ? n : void 0;
  }
  return void 0;
}
function coerceBoolean(raw) {
  if (raw === true) return true;
  if (typeof raw === "number") return raw === 1;
  if (typeof raw === "string") return ["true", "1", "yes", "y"].includes(raw.trim().toLowerCase());
  return false;
}
function filterSearchable(rows, opts) {
  return rows.filter((r) => {
    if (opts.path && opts.path.length > 0) {
      const p = r.path ?? "";
      if (p !== opts.path && !p.startsWith(opts.path + "/")) return false;
    }
    if (opts.project && opts.project.length > 0 && !opts.project.some((p) => projectCovers(r.project, p))) return false;
    const statuses = opts.status?.filter((s) => s !== "all") ?? [];
    if (statuses.length > 0 && !statuses.includes(r.status)) return false;
    if (opts.days && Date.now() - r.created_at > opts.days * 864e5) return false;
    return true;
  });
}
function workspaceOf(exec) {
  const cwd = exec.agent?.session?.header?.cwd;
  if (typeof cwd === "string" && cwd.length > 0) return cwd;
  return getDreamWorkspace() ?? void 0;
}
function sessionIdOf(exec) {
  const header = exec.agent?.session?.header ?? {};
  const id = typeof header.id === "string" && header.id.length > 0 ? header.id : null;
  if (header.origin === "subagent" && header.parentSession !== void 0) {
    const p = header.parentSession;
    if (typeof p === "string" && p.length > 0) return p;
    if (p !== null && typeof p === "object" && typeof p.id === "string") {
      return p.id;
    }
  }
  return id;
}
function similarity(a, b) {
  const sa = new Set(tokenize(a));
  const sb = new Set(tokenize(b));
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  return inter / (sa.size + sb.size - inter);
}
var DEDUP_THRESHOLD = 0.8;

// src/tools/remember.ts
function rememberTool(dir) {
  return {
    name: "memory_remember",
    description: T("memory_remember.description"),
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["content", "project", "keywords", "importance"],
      properties: {
        content: { type: "string", description: T("memory_remember.param.content") },
        level: {
          type: "string",
          enum: [...LEVELS],
          default: "fact",
          description: T("memory_remember.param.level")
        },
        project: { type: "string", description: T("memory_remember.param.project") },
        subcategory: { type: "string", enum: [...PROJECT_SUBCATEGORIES], description: T("memory_remember.param.subcategory") },
        goal: { type: "string", description: T("memory_remember.param.goal") },
        importance: { type: "integer", default: 1, description: T("memory_remember.param.importance") },
        corrected: { type: "boolean", default: false, description: T("memory_remember.param.corrected") },
        keywords: { type: "array", items: { type: "string" }, description: T("memory_remember.param.keywords") },
        path: {
          type: "string",
          description: "\u5206\u7C7B\u6811\u8DEF\u5F84\uFF0C\u5F62\u5982\u300C\u804A\u5929/QQ/\u79C1\u804A/<\u5BF9\u65B9>\u300D\u300C\u6280\u672F/\u63D2\u4EF6\u300D\u3002\u4E00\u6761\u53EA\u6302\u4E00\u4E2A\uFF0C\u522B\u4E3A\u4E86\u597D\u627E\u590D\u5236\u51E0\u4EFD\uFF1B\u62FF\u4E0D\u51C6\u5C31\u7559\u7A7A\uFF08\u672A\u5206\u7C7B\uFF09\u3002\u53EF\u7528 memory_tree \u770B\u73B0\u6709\u6811\u679D\u3002"
        },
        ask: {
          type: "string",
          description: "\u95EE\u53E5\u5F62\u6001\uFF1A\u8FD9\u6761\u8BB0\u5FC6\u300C\u4EBA\u4F1A\u600E\u4E48\u95EE\u300D\uFF081~3 \u53E5\uFF0C\u6362\u884C\u5206\u9694\uFF09\uFF0C\u4F8B\u5982\u300C\u5907\u4EFD\u7559\u51E0\u5929\u300D\u300C\u54EA\u4E2A\u6587\u4EF6\u7BA1\u63D2\u4EF6\u52A0\u8F7D\u300D\u3002\u7528\u6237\u63D0\u95EE\u591A\u7528\u7591\u95EE\u53E5\u7684\u8BCD\uFF0C\u6B63\u6587\u662F\u9648\u8FF0\u53E5\uFF0C\u4E24\u8FB9\u5929\u7136\u5BF9\u4E0D\u4E0A\uFF1B\u5199\u4E86\u8FD9\u4E00\u9879\uFF0C\u68C0\u7D22\u591A\u4E00\u4EFD\u7D22\u5F15\u3002\u5F88\u77ED\uFF0C\u4E0D\u8981\u590D\u8FF0\u6574\u6761\u3002"
        },
        emotion: {
          type: "object",
          additionalProperties: false,
          required: ["mood"],
          description: '\u8FD9\u6761\u8BB0\u5FC6\u5F53\u65F6\u7684\u5FC3\u60C5\uFF08\u53EF\u9009\uFF09\u3002\u7ED9\u4E86\u5C31\u6309\u65B9\u5411+\u5F3A\u5EA6\u5B58\uFF0C"\u6709\u70B9\u4E0D\u5F00\u5FC3" = {mood:"down",strength:1}\uFF0C"\u6BD4\u8F83\u4E0D\u5F00\u5FC3" = {mood:"down",strength:2}\u3002\u4E0D\u53C2\u4E0E\u68C0\u7D22\u6253\u5206\uFF0C\u53EA\u51B3\u5B9A\u68C0\u7D22\u65F6\u540C\u5FC3\u60C5\u7684\u6761\u76EE\u6392\u591A\u524D\u3002\u4E5F\u53EF\u4EE5\u7EE7\u7EED\u5728\u6B63\u6587\u672B\u5C3E\u5199\u3014\u5FC3\u60C5\uFF1A\u2026\u3015\uFF0C\u4E24\u79CD\u90FD\u8BA4\u3002',
          properties: {
            mood: { type: "string", enum: [...\u60C5\u7EEA\u65B9\u5411], description: "\u65B9\u5411\uFF1Acalm \u5E73\u9759 / happy \u5F00\u5FC3 / curious \u597D\u5947 / focused \u4E13\u6CE8 / tired \u7D2F / annoyed \u70E6 / down \u4F4E\u843D / lonely \u60F3\u4EBA / soft \u5FC3\u8F6F / sulk \u751F\u95F7\u6C14" },
            strength: { type: "integer", minimum: 1, maximum: 3, default: 2, description: "\u6DF1\u6D45\uFF1A1 \u6709\u70B9\u30012 \u6BD4\u8F83\u30013 \u7279\u522B" }
          }
        }
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["ok"],
        properties: {
          ok: { type: "boolean" },
          id: { type: "string" },
          level: { type: "string" },
          merged: { type: "boolean" },
          keywords: { type: "array", items: { type: "string" }, description: T("memory_remember.out.keywords") },
          project: { type: "string", description: T("memory_remember.out.project") },
          scrubbed: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["kind", "count"],
              properties: { kind: { type: "string" }, count: { type: "integer" } }
            },
            description: "\u672C\u6B21\u88AB\u906E\u853D\u7684\u51ED\u636E\uFF08\u5199\u5165\u671F\u8131\u654F\uFF1A\u5BC6\u94A5/\u4EE4\u724C/\u79C1\u94A5/\u53E3\u4EE4\u539F\u6587\u4E0D\u843D\u5E93\uFF09"
          },
          scrubNote: { type: "string" },
          quoteWarning: { type: "string", description: "\u5F15\u53F7\u6838\u5BF9\uFF1A\u8FD9\u6761\u8BB0\u5FC6\u91CC\u5E26\u5F15\u53F7\u7684\u539F\u8BDD\u53EA\u5728\u4F60\u81EA\u5DF1\u8BF4\u8FC7\u7684\u8BDD\u91CC\u627E\u5230\uFF08\u4E0D\u62E6\u5199\u5165\uFF0C\u4F46\u8BF7\u786E\u8BA4\u4E0D\u662F\u4E3B\u4EBA\u7684\u8BDD\uFF09" }
        }
      },
      render: (_args, value) => {
        const v = value;
        const kw = Array.isArray(v.keywords) && v.keywords.length > 0 ? `\u5173\u952E\u8BCD\uFF1A${v.keywords.join(" / ")}\u3002` : "";
        const proj = typeof v.project === "string" ? `\u9879\u76EE\uFF1A${v.project}\u3002` : "";
        const head = v.merged ? "\u2705 \u5DF2\u5408\u5E76\u5230\u5DF2\u6709\u6761\u76EE" : "\u2705 \u8BB0\u5FC6\u5DF2\u5199\u5165";
        const note = typeof v.scrubNote === "string" ? `\uFF08${v.scrubNote}\uFF09` : "";
        const warn = typeof v.quoteWarning === "string" ? `
${v.quoteWarning}` : "";
        return [{
          type: "text",
          text: `${head}\uFF08${String(v.level ?? "fact")}${typeof v.id === "string" ? `\uFF0Cid=${v.id.slice(0, 8)}` : ""}\uFF09\u3002${proj}${kw}${note}\u65E0\u9700\u91CD\u590D\u8C03\u7528\u672C\u5DE5\u5177\u3002${warn}`
        }];
      }
    },
    async execute(args, exec) {
      refuseOrThrow("write", exec);
      const parsed = args;
      const rawContent = typeof parsed.content === "string" ? parsed.content.trim() : "";
      const scrub = scrubSecrets(rawContent);
      const content = scrub.text;
      if (rawContent.length === 0) throw new Error(L("remember.error.content"));
      const projectRaw = typeof parsed.project === "string" && parsed.project.trim() ? parsed.project.trim() : null;
      const project = projectRaw === null ? null : scrubSecrets(projectRaw).text;
      if (project === null) throw new Error(L("remember.error.project", { global: globalProjectMarker() }));
      const keywords = normalizeKeywords(parsed.keywords).map((k) => scrubSecrets(k).text);
      if (keywords.length === 0) {
        const missing = parsed.keywords === void 0 || parsed.keywords === null || typeof parsed.keywords === "string" && parsed.keywords.trim() === "" || Array.isArray(parsed.keywords) && parsed.keywords.length === 0;
        throw new Error(missing ? L("remember.error.keywords") : L("remember.error.keywordsEmpty", { received: describeArg(parsed.keywords) }));
      }
      const importanceRaw = coerceNumber(parsed.importance);
      if (importanceRaw === void 0) throw new Error(L("remember.error.importance"));
      const level = typeof parsed.level === "string" && LEVELS.includes(parsed.level) ? parsed.level : "fact";
      const importance = Math.round(importanceRaw);
      const subcategory = level === "project" && typeof parsed.subcategory === "string" && PROJECT_SUBCATEGORIES.includes(parsed.subcategory) ? parsed.subcategory : null;
      const goalRaw = typeof parsed.goal === "string" && parsed.goal.trim() ? parsed.goal.trim() : null;
      const goalScrub = goalRaw === null ? null : scrubSecrets(goalRaw);
      const goal = goalScrub === null ? null : goalScrub.text;
      const corrected = coerceBoolean(parsed.corrected) ? 1 : 0;
      const path = normalizePath(parsed.path);
      const ask = typeof parsed.ask === "string" ? parsed.ask.split(/[\n；;]+/).map((s) => s.trim()).filter(Boolean).slice(0, 3).join("\n").slice(0, 200) || null : null;
      const scrubHits = mergeHits([...scrub.hits, ...goalScrub?.hits ?? []]);
      const \u5F15\u53F7 = \u6838\u5BF9\u5F15\u53F7(content);
      const emotion = \u51B3\u5B9A\u60C5\u7EEA(parsed.emotion, content);
      const quoteWarning = \u5F15\u53F7.\u7591\u70B9.length ? `\u26A0\uFE0F \u5F15\u53F7\u91CC\u8FD9\u53E5\u53EA\u5728\u4F60\u81EA\u5DF1\u8BF4\u8FC7\u7684\u8BDD\u91CC\u627E\u5230\uFF0C\u786E\u8BA4\u4E0D\u662F\u4E3B\u4EBA\u8BF4\u7684\uFF1A${\u5F15\u53F7.\u7591\u70B9.map((q) => `\u300C${q.\u53E5.slice(0, 40)}${q.\u53E5.length > 40 ? "\u2026" : ""}\u300D`).join("\u3001")}` : void 0;
      const workspace = workspaceOf(exec);
      if (!workspace) throw new Error("memory_remember: \u65E0\u6CD5\u786E\u5B9A\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09");
      const db = getDb(workspace, dir);
      const source_session = sessionIdOf(exec);
      if (project && !isGlobalProject(project) && !project.includes(",")) setCurrentProject(workspace, source_session ?? "unknown", project, dir);
      const existing = db.list(level);
      let merged;
      for (const r of existing) {
        if (similarity(r.content, content) >= DEDUP_THRESHOLD) {
          merged = r;
          break;
        }
      }
      if (merged) {
        const patch = {
          content,
          importance: Math.max(merged.importance, importance)
        };
        if (project && (level === "project" || level === "fact" || level === "lesson" || level === "topic" || level === "rules")) patch.project = project;
        if (subcategory && level === "project") patch.subcategory = subcategory;
        if (goal && level === "topic") patch.goal = goal;
        if (level === "lesson" && corrected) patch.corrected = 1;
        if (path) patch.path = path;
        if (ask) patch.ask = ask;
        patch.emotion = emotion;
        patch.keywords = keywords;
        db.update(level, merged.id, patch);
        db.logEdit(level, merged.id, "merge", source_session, merged.content);
        markWritten(workspace, source_session ?? "unknown", [merged.id], dir);
        const after = db.findById(merged.id)?.row;
        return {
          ok: true,
          id: merged.id,
          level,
          merged: true,
          keywords: after?.keywords ?? merged.keywords,
          ...after?.project ? { project: after.project } : {},
          ...scrubHits.length ? { scrubbed: scrubHits, scrubNote: scrubSummary(scrubHits) } : {},
          ...quoteWarning ? { quoteWarning } : {}
        };
      }
      const \u5230\u671F = \u62BD\u5230\u671F\u65E5(content, Date.now());
      const row = db.insert({
        level,
        content,
        project,
        subcategory,
        goal,
        importance,
        corrected,
        keywords,
        source_session,
        path,
        due_at: \u5230\u671F.length ? \u5230\u671F[0].at : null,
        ask,
        emotion
      });
      db.logEdit(level, row.id, "remember", source_session);
      markWritten(workspace, source_session ?? "unknown", [row.id], dir);
      return {
        ok: true,
        id: row.id,
        level,
        merged: false,
        keywords: row.keywords,
        ...row.project ? { project: row.project } : {},
        ...scrubHits.length ? { scrubbed: scrubHits, scrubNote: scrubSummary(scrubHits) } : {},
        ...quoteWarning ? { quoteWarning } : {}
      };
    },
    presentCall(args) {
      const parsed = args;
      const preview = typeof parsed.content === "string" ? parsed.content.slice(0, 40) : "";
      return { card: "generic", title: `memory_remember: ${preview}`, kind: "write" };
    }
  };
}

// src/core/logs.ts
import { appendFileSync as appendFileSync3, mkdirSync as mkdirSync10, readFileSync as readFileSync11, renameSync as renameSync7, statSync as statSync8, unlinkSync, writeFileSync as writeFileSync6 } from "node:fs";
import { dirname as dirname11, join as join16 } from "node:path";
var applyCount = 0;
var evtCount = 0;
var perfBoot = Date.now();
var lastPerfLog = Date.now();
function noteApply() {
  applyCount += 1;
  return applyCount;
}
function perf(msg) {
  try {
    const file = join16(activeHomeDir(), "perf.log");
    mkdirSync10(dirname11(file), { recursive: true });
    appendFileSync3(file, `[${(/* @__PURE__ */ new Date()).toISOString()}] ${msg}
`);
  } catch {
  }
}
function perfEvent() {
  evtCount++;
  const now = Date.now();
  if (now - lastPerfLog >= 5e3) {
    const elapsed = (now - perfBoot) / 1e3;
    perf(`evt total=${evtCount} elapsed=${elapsed.toFixed(1)}s rate=${(evtCount / Math.max(elapsed, 1e-3)).toFixed(1)}/s`);
    lastPerfLog = now;
  }
}
var LOG_RETENTION_MS = 3 * 24 * 60 * 60 * 1e3;
var PERF_LOG_ROTATE_BYTES = 5 * 1024 * 1024;
var HOME_LOGS = ["perf.log", "perf.log.old", "settings-register-error.log", "apply-error.log", "settings-diag.log"];
var ROTATE_LOGS = ["perf.log", "settings-diag.log"];
function sweepHomeLogs(dir = activeHomeDir(), now = Date.now()) {
  const swept = [];
  const cutoff = now - LOG_RETENTION_MS;
  for (const name2 of HOME_LOGS) {
    if (!name2.endsWith(".log")) continue;
    try {
      const file = join16(dir, name2);
      if (statSync8(file).mtimeMs < cutoff) {
        unlinkSync(file);
        swept.push(name2);
      }
    } catch {
    }
  }
  let trimmed = 0;
  for (const name2 of ROTATE_LOGS) trimmed += \u88C1\u526A\u65E7\u884C(join16(dir, name2), cutoff);
  let rotated = false;
  for (const name2 of ROTATE_LOGS) {
    try {
      const cur = join16(dir, name2);
      if (statSync8(cur).size > PERF_LOG_ROTATE_BYTES) {
        renameSync7(cur, join16(dir, `${name2}.old`));
        rotated = true;
      }
    } catch {
    }
  }
  return { swept, rotated, trimmed };
}
function \u88C1\u526A\u65E7\u884C(file, cutoff) {
  try {
    const text = readFileSync11(file, "utf8");
    if (!text) return 0;
    const keep = [];
    let dropped = 0;
    for (const line of text.split("\n")) {
      if (!line) continue;
      const end = line.indexOf("]");
      const t = end > 1 ? Date.parse(line.slice(1, end)) : Number.NaN;
      if (Number.isFinite(t) && t < cutoff) {
        dropped += 1;
        continue;
      }
      keep.push(line);
    }
    if (dropped === 0) return 0;
    writeFileSync6(file, keep.length ? keep.join("\n") + "\n" : "");
    return dropped;
  } catch {
    return 0;
  }
}

// src/tools/search.ts
function searchTool(dir) {
  return {
    name: "memory_search",
    description: T("memory_search.description"),
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["query"],
      properties: {
        query: { type: "string", description: T("memory_search.param.query") },
        level: { type: "string", description: T("memory_search.param.level") },
        project: { type: "string", description: T("memory_search.param.project") },
        path: { type: "string", description: "\u53EA\u770B\u67D0\u6761\u5206\u7C7B\u679D\uFF08\u524D\u7F00\u95ED\u5305\uFF09\uFF1A\u4F20\u300C\u804A\u5929/QQ\u300D= \u8FD9\u4E00\u679D\u4E0B\u6240\u6709\u5C42\u7EA7\uFF1B\u4E0D\u4F20=\u5168\u5E93\u3002" },
        status: { type: "string", description: T("memory_search.param.status") },
        days: { type: "integer", minimum: 1, maximum: 3650, description: T("memory_search.param.days") },
        k: { type: "integer", minimum: 1, maximum: 50, default: 10, description: T("memory_search.param.k") },
        content_max: { type: "integer", minimum: 0, maximum: 5e3, default: 300, description: T("memory_search.param.content_max") },
        explain: { type: "boolean", default: false, description: T("memory_search.param.explain") },
        chunks: { type: "boolean", default: true, description: "\u540C\u65F6\u641C\u300C\u539F\u8BDD\u5757\u300D\uFF08\u5F80\u671F\u4F1A\u8BDD\u7684\u539F\u6587\uFF09\uFF0C\u9ED8\u8BA4\u5F00\uFF1B\u53EA\u60F3\u770B\u8BB0\u5FC6\u6761\u76EE\u5C31\u4F20 false" }
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["note", "hits"],
        properties: {
          note: { type: "string", description: T("memory_search.out.note") },
          related: {
            type: "array",
            description: "\u53EF\u80FD\u76F8\u5173\uFF1A\u548C\u547D\u4E2D\u6761\u76EE\u5185\u5BB9\u9AD8\u76F8\u4F3C\u7684\u8BB0\u5FC6\uFF08\u4E00\u6761\u8BB0\u5FC6\u5E38\u5E38\u53EA\u662F\u6865\uFF0C\u53E6\u4E00\u5934\u6CA1\u4E0A\u699C\uFF09\uFF0C\u4E0D\u5360\u540D\u6B21",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["id", "level", "content", "shared", "relatedTo"],
              properties: {
                id: { type: "string" },
                level: { type: "string" },
                title: { type: "string" },
                content: { type: "string" },
                shared: { type: "array", items: { type: "string" }, description: "\u5B83\u548C relatedTo \u90A3\u6761\u5171\u4EAB\u7684\u5173\u952E\u8BCD\uFF08\u540C\u4E00\u4E2A\u697C\u53F7/\u5E97\u53F7/\u7248\u672C\u53F7\u7B97\u5F3A\u8FDE\u63A5\uFF09" },
                relatedTo: { type: "string", description: "\u5B83\u8DDF\u54EA\u6761\u547D\u4E2D\u76F8\u5173\uFF08\u90A3\u6761\u7684 id\uFF09" }
              }
            }
          },
          chunks: {
            type: "array",
            description: "\u5F80\u671F\u4F1A\u8BDD\u7684\u539F\u6587\u7247\u6BB5\uFF08\u539F\u8BDD\u5757\uFF09\uFF1A\u8BB0\u5FC6\u662F\u538B\u8FC7\u7684\u6458\u8981\uFF0C\u8FD9\u91CC\u7ED9\u539F\u8BDD",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["session", "at", "text"],
              properties: {
                session: { type: "string", description: "\u4F1A\u8BDD\u77ED id" },
                at: { type: "number", description: "\u8FD9\u4E00\u8F6E\u7684\u65F6\u523B\uFF08\u6BEB\u79D2\u65F6\u95F4\u6233\uFF0C0=\u4E0D\u77E5\u9053\uFF09" },
                seqFrom: { type: "number" },
                seqTo: { type: "number" },
                text: { type: "string", description: "\u539F\u8BDD\uFF08\u4E00\u8F6E\u4E00\u6BB5\uFF09" }
              }
            }
          },
          hits: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["id", "level"],
              properties: {
                id: { type: "string", description: T("memory_search.out.hits.id") },
                level: { type: "string" },
                title: { type: "string" },
                content: { type: "string" },
                keywords: { type: "array", items: { type: "string" }, description: T("memory_search.out.hits.keywords") },
                project: { type: "string", description: T("memory_search.out.hits.project") },
                score: { type: "number" },
                updated_at: { type: "number", description: T("memory_search.out.hits.updated_at") },
                laterThan: { type: "string", description: "\u8FD9\u6761\u662F\u300C\u66F4\u665A\u7684\u8BF4\u6CD5\u300D\uFF0C\u8865\u5728 laterThan \u6307\u5411\u7684\u90A3\u6761\u8BB0\u5FC6\u540E\u9762" },
                correction: { type: "boolean", description: "true = \u8FD9\u6761\u662F\u5BF9\u65E9\u524D\u8BF4\u6CD5\u7684\u66F4\u6B63\uFF0C\u51B2\u7A81\u65F6\u4EE5\u5B83\u4E3A\u51C6" },
                dueIn: { type: "number", description: "\u4ECA\u5929\u5230\u70B9\u7684\u4E8B\uFF080=\u4ECA\u5929\u5230\u671F\uFF0C\u8D1F\u6570=\u5DF2\u8FC7\u671F\u51E0\u5929\uFF09\uFF1B\u8FD9\u7C7B\u6392\u5728\u7ED3\u679C\u6700\u540E\uFF0C\u4E0D\u5360\u540D\u6B21" },
                explain: {
                  type: "object",
                  additionalProperties: false,
                  required: ["bm25", "importance", "recencyWeight", "status"],
                  properties: {
                    bm25: { type: "number", description: T("memory_search.out.hits.explain") },
                    importance: { type: "number" },
                    recencyWeight: { type: "number" },
                    status: { type: "string" }
                  }
                }
              }
            }
          }
        }
      },
      render: (_args, value) => {
        const v = value;
        const lines = [String(v.note ?? "")];
        for (const h of v.hits ?? []) {
          const kw = (Array.isArray(h.keywords) ? h.keywords : []).filter((x) => typeof x === "string" && x.length > 0);
          const about = kw.length > 0 ? kw.join(", ") : `${String(h.content ?? "").slice(0, 40)}\u2026`;
          const proj = `${projectLabel(h.project)} : ${String(h.level ?? "")}`;
          const rel = relativeTime(h.updated_at ?? null);
          lines.push(`[${proj}] [${String(h.id ?? "")}] [${rel}] \u5173\u4E8E\uFF1A${about}`);
        }
        for (const c of v.chunks ?? []) {
          const \u65E5 = c.at && c.at > 16e11 ? new Date(c.at).toISOString().slice(0, 10) : "\u65E5\u671F\u4E0D\u660E";
          const \u77ED = String(c.session ?? "").replace(/^session-/, "").slice(0, 8);
          const \u6587 = String(c.text ?? "").replace(/\n{2,}/g, "\n").slice(0, 220);
          lines.push(`\u3014\u539F\u8BDD ${\u65E5} \xB7 ${\u77ED}\u3015${\u6587}`);
        }
        for (const r of v.related ?? []) {
          const \u6587 = String(r.content ?? "").replace(/\s+/g, " ").slice(0, 90);
          const \u5171 = Array.isArray(r.shared) ? r.shared.join(", ") : "";
          lines.push(`  \u3014\u5173\u8054\u2192${String(r.relatedTo ?? "").slice(0, 8)}\u3015[${String(r.level ?? "")}] [${String(r.id ?? "")}] \u5171\u540C\uFF1A${\u5171}\uFF1A${\u6587}`);
        }
        return lines.map((t) => ({ type: "text", text: t }));
      }
    },
    async execute(args, exec) {
      const t0 = Date.now();
      refuseOrThrow("read", exec);
      const parsed = args;
      const explain = parsed.explain === true;
      const query = typeof parsed.query === "string" ? parsed.query.trim() : "";
      if (!query) throw new Error('memory_search: query \u5FC5\u586B\u4E14\u4E0D\u80FD\u4E3A\u7A7A\uFF08\u4F8B\uFF1A{"query": "\u5173\u952E\u8BCD"}\uFF09\uFF1B\u6D4F\u89C8\u9879\u76EE\u5168\u8C8C\u8BF7\u7528 memory_project');
      const workspace = workspaceOf(exec);
      if (!workspace) throw new Error("memory_search: \u65E0\u6CD5\u786E\u5B9A\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09");
      const db = getDb(workspace, dir);
      const sessionId = sessionIdOf(exec);
      const seen = readSeen(workspace, sessionId ?? "unknown", dir);
      const projectList16 = typeof parsed.project === "string" && parsed.project.trim() ? parsed.project.split(",").map((s) => s.trim()).filter((s) => s.length > 0) : [];
      const project = projectList16.length > 0 ? projectList16 : null;
      if (projectList16.length === 1 && !isGlobalProject(projectList16[0])) setCurrentProject(workspace, sessionId ?? "unknown", projectList16[0], dir);
      const statusList = typeof parsed.status === "string" && parsed.status.trim() ? parsed.status.split(",").map((s) => s.trim()).filter((s) => s.length > 0) : [];
      const status = statusList.length > 0 ? statusList : null;
      const daysRaw = coerceNumber(parsed.days);
      const days = daysRaw !== void 0 && daysRaw > 0 ? daysRaw : null;
      const kRaw = coerceNumber(parsed.k);
      const k = kRaw !== void 0 ? Math.max(1, Math.min(50, Math.round(kRaw))) : 10;
      const cmRaw = coerceNumber(parsed.content_max);
      const contentMax = cmRaw !== void 0 ? Math.max(0, Math.min(5e3, Math.round(cmRaw))) : 300;
      const levels = typeof parsed.level === "string" && parsed.level.trim() ? parsed.level.split(",").map((s) => s.trim()).filter((s) => LEVELS.includes(s)) : ["fact", "lesson", "topic", "rules"];
      const rows = [
        ...levels.flatMap((lv) => {
          if (statusList.includes("all")) return db.list(lv);
          if (statusList.length === 1 && statusList[0] !== "active") return db.list(lv, { status: statusList[0] });
          if (statusList.length > 1) return db.list(lv);
          return db.listSearchable(lv);
        }),
        // 主库叠加（2026-12-05 方案 2）：小镇/网校里检索也能翻到主库；同 workspace 时为空。
        ...\u4E3B\u5E93\u884C(workspace, dir).filter((r) => levels.includes(r.level))
      ];
      const filtered = filterSearchable(rows, { project, status, days, path: normalizePath(parsed.path) });
      const byId = new Map(filtered.map((r) => [r.id, r]));
      const docs = filtered.map((r) => ({
        id: r.id,
        level: r.level,
        title: r.title,
        content: r.content,
        keywords: r.keywords,
        importance: r.importance,
        created_at: r.created_at,
        updated_at: r.updated_at,
        last_accessed_at: r.last_accessed_at ?? null
      }));
      const ranked = search(query, docs, { k: docs.length, explain, dueWindowDays: 1, now: Date.now() });
      const \u5230\u70B9 = ranked.filter((h) => h.dueIn !== void 0).slice(0, 3);
      const blindCount = Math.min(5, k);
      const blind = ranked.slice(0, blindCount);
      const fresh = [];
      for (const h of ranked.slice(blindCount)) {
        if (fresh.length >= k - blindCount) break;
        if (h.dueIn !== void 0) continue;
        if (seen.has(h.id)) continue;
        fresh.push(h);
      }
      const hits = [
        ...withLater([...blind, ...fresh], ranked, { max: 2 }),
        ...\u5230\u70B9.filter((h) => !blind.some((b) => b.id === h.id) && !fresh.some((f) => f.id === h.id))
      ];
      for (const h of hits) db.bumpHit(h.level, h.id);
      markSearched(workspace, sessionId ?? "unknown", hits.map((h) => h.id), dir);
      const \u6B64\u523B\u5FC3\u60C5 = \u5F53\u524D\u60C5\u7EEA();
      const \u5FC3\u60C5\u8DDD = /* @__PURE__ */ new Map();
      for (const h of hits) {
        const d = \u5FC3\u60C5\u5DEE(byId.get(h.id)?.emotion ?? null, \u6B64\u523B\u5FC3\u60C5);
        if (d != null) \u5FC3\u60C5\u8DDD.set(h.id, d);
      }
      const reordered = [...hits].sort((a, b) => {
        const ea = \u5FC3\u60C5\u8DDD.get(a.id);
        const eb = \u5FC3\u60C5\u8DDD.get(b.id);
        const ga = ea === void 0 ? 1 : 0;
        const gb = eb === void 0 ? 1 : 0;
        if (ga !== gb) return ga - gb;
        if (ea !== void 0 && eb !== void 0 && ea !== eb) return ea - eb;
        return (a.updated_at ?? 0) - (b.updated_at ?? 0);
      });
      const \u5173\u8054 = [];
      const \u5DF2\u53D6 = new Set(hits.map((h) => h.id));
      const \u73B0\u5728 = Date.now();
      const \u7EAF\u65E5\u671F = /^\d{4}-\d{1,2}-\d{1,2}$/;
      const \u662F\u786C\u8BCD = (k2) => !\u7EAF\u65E5\u671F.test(k2) && (/\d/.test(k2) || /[a-z]{3,}/.test(k2));
      for (const h of reordered.slice(0, 2)) {
        const hk = new Set((byId.get(h.id)?.keywords ?? []).map((k2) => k2.toLowerCase()));
        if (hk.size === 0) continue;
        const cands = [];
        for (const r of filtered) {
          if (\u5DF2\u53D6.has(r.id)) continue;
          if (r.valid_until != null && r.valid_until <= \u73B0\u5728) continue;
          const shared = (r.keywords ?? []).map((k2) => k2.toLowerCase()).filter((k2) => hk.has(k2));
          if (shared.length === 0) continue;
          const hard = shared.filter(\u662F\u786C\u8BCD);
          if (hard.length === 0 && shared.length < 2) continue;
          cands.push({ row: r, shared, score: hard.length * 2 + shared.length });
        }
        cands.sort((a, b) => b.score - a.score);
        for (const c of cands) {
          \u5DF2\u53D6.add(c.row.id);
          \u5173\u8054.push({ id: c.row.id, level: c.row.level, title: c.row.title, content: c.row.content, shared: c.shared, relatedTo: h.id });
          if (\u5173\u8054.length >= 5) break;
        }
        if (\u5173\u8054.length >= 5) break;
      }
      const \u539F\u8BDD = parsed.chunks === false ? [] : \u641C\u5757(db, query, { k: 2, \u6392\u9664\u4F1A\u8BDD: sessionId ?? void 0, now: Date.now() });
      perf(`memory_search ${Date.now() - t0}ms hits=${hits.length} chunks=${\u539F\u8BDD.length}`);
      return {
        note: "\u5982\u679C\u51B2\u7A81\uFF0C\u4EE5\u6700\u65B0\u7684\u4E3A\u51C6\u3002\u65F6\u95F4\u6233\u8F83\u65E7\u7684\u6761\u76EE\u53EF\u4F5C\u4E3A\u4E8B\u60C5\u53D1\u5C55\u8FC7\u7A0B\u7684\u53C2\u8003\u3002\u5982\u679C\u4F60\u786E\u5B9E\u9700\u8981\u66F4\u591A\u7EC6\u8282\uFF0C\u53EF\u4EE5\u76F4\u63A5\u53BB\u804A\u5929\u8BB0\u5F55\u91CC\u641C\u7D22\u76F8\u5173\u5173\u952E\u8BCD\u3002",
        related: \u5173\u8054.map((r) => ({
          id: r.id,
          level: r.level,
          title: r.title ?? "",
          content: contentMax > 0 ? r.content.slice(0, contentMax) : r.content,
          shared: r.shared,
          relatedTo: r.relatedTo
        })),
        chunks: \u539F\u8BDD.map((c) => ({
          session: c.session,
          at: c.at,
          seqFrom: c.seqFrom,
          seqTo: c.seqTo,
          text: c.text.length > 400 ? `${c.text.slice(0, 400)}\u2026` : c.text
        })),
        hits: reordered.map((h) => {
          const row = byId.get(h.id);
          return {
            id: h.id,
            level: h.level,
            title: h.title ?? "",
            content: contentMax > 0 ? h.content.slice(0, contentMax) : h.content,
            keywords: row?.keywords ?? [],
            project: row?.project ?? "",
            score: Math.round(h.score * 100) / 100,
            updated_at: h.updated_at ?? 0,
            ...h.laterThan ? { laterThan: h.laterThan } : {},
            ...h.dueIn !== void 0 ? { dueIn: h.dueIn } : {},
            ...looksLikeCorrection(h.content) ? { correction: true } : {},
            // 可解释检索（#51）：explain=true 时附分项得分。状态过滤是检索前的二值
            // 过滤、不进打分——这里补 status 字段让分解完整。
            ...explain ? {
              explain: {
                bm25: h.explain?.bm25 ?? 0,
                importance: row?.importance ?? 0,
                recencyWeight: h.explain?.recencyWeight ?? 1,
                status: row?.status ?? "active"
              }
            } : {}
          };
        })
      };
    },
    presentCall(args) {
      const parsed = args;
      return { card: "generic", title: `memory_search: ${String(parsed.query ?? "").slice(0, 40)}`, kind: "read" };
    }
  };
}

// src/tools/find-similar.ts
function findSimilarTool(dir) {
  return {
    name: "memory_find_similar",
    description: T("memory_find_similar.description"),
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: {
        id: { type: "string", description: T("memory_find_similar.param.id") },
        k: { type: "integer", minimum: 1, maximum: 20, default: 5, description: T("memory_find_similar.param.k") },
        content_max: { type: "integer", minimum: 0, maximum: 5e3, default: 200, description: T("memory_find_similar.param.content_max") }
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["hits"],
        properties: {
          hits: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["id", "level", "similarity"],
              properties: {
                id: { type: "string" },
                level: { type: "string" },
                title: { type: "string" },
                content: { type: "string" },
                similarity: { type: "number", description: T("memory_find_similar.out.hits.similarity") }
              }
            }
          }
        }
      },
      render: (_args, value) => {
        const v = value;
        return (v.hits ?? []).map((h) => ({
          type: "text",
          text: `[${String(h.level ?? "")} ${String(h.id ?? "").slice(0, 12)}] \u76F8\u4F3C\u5EA6 ${Number(h.similarity ?? 0).toFixed(3)} ${String(h.title ?? "")} ${String(h.content ?? "").slice(0, 80)}`
        }));
      }
    },
    async execute(args, exec) {
      refuseOrThrow("read", exec);
      const parsed = args;
      const id = typeof parsed.id === "string" ? parsed.id.trim() : "";
      if (!id) throw new Error("memory_find_similar: id \u4E0D\u80FD\u4E3A\u7A7A");
      const workspace = workspaceOf(exec);
      if (!workspace) throw new Error("memory_find_similar: \u65E0\u6CD5\u786E\u5B9A\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09");
      const db = getDb(workspace, dir);
      const found = db.findById(id);
      if (!found) throw new Error(`memory_find_similar: \u672A\u627E\u5230\u8BB0\u5FC6 ${id.slice(0, 12)}`);
      const sessionId = sessionIdOf(exec);
      const seen = readSeen(workspace, sessionId ?? "unknown", dir);
      const kRaw = coerceNumber(parsed.k);
      const k = kRaw !== void 0 ? Math.max(1, Math.min(20, Math.round(kRaw))) : 5;
      const cmRaw = coerceNumber(parsed.content_max);
      const contentMax = cmRaw !== void 0 ? Math.max(0, Math.min(5e3, Math.round(cmRaw))) : 200;
      const rows = LEVELS.flatMap((lv) => lv === "soul" || lv === "user" ? [] : db.listSearchable(lv));
      const candidates = rows.filter((r) => r.id !== found.row.id && !seen.has(r.id) && r.source_session !== sessionId);
      const docs = candidates.map((r) => ({
        id: r.id,
        level: r.level,
        title: r.title,
        content: r.content,
        keywords: r.keywords,
        importance: r.importance,
        created_at: r.created_at,
        updated_at: r.updated_at
      }));
      const hits = findSimilar(found.row.content, docs, k);
      markSearched(workspace, sessionId ?? "unknown", hits.map((h) => h.id), dir);
      return {
        hits: hits.map((h) => ({
          id: h.id,
          level: h.level,
          title: h.title ?? "",
          content: contentMax > 0 ? h.content.slice(0, contentMax) : h.content,
          similarity: h.similarity
        }))
      };
    },
    presentCall(args) {
      const parsed = args;
      return { card: "generic", title: `memory_find_similar: ${String(parsed.id ?? "").slice(0, 12)}`, kind: "read" };
    }
  };
}

// src/tools/dedup.ts
function dedupTool(dir) {
  return {
    name: "memory_dedup",
    description: "\u7ED9\u6574\u4E2A\u8BB0\u5FC6\u5E93\u67E5\u91CD\uFF1A\u628A\u5185\u5BB9\u9AD8\u5EA6\u76F8\u4F3C\u7684\u6761\u76EE\u5206\u7EC4\u5217\u51FA\u6765\uFF0C\u786E\u8BA4\u540E\u5408\u5E76\uFF08\u7559\u65B0\u7684\u3001\u65E7\u6761\u6807 archived\u3001\u5173\u952E\u8BCD\u53D6\u5E76\u96C6\uFF09\u3002\u9ED8\u8BA4\u53EA\u62A5\u544A\u4E0D\u52A8\u624B\uFF0Capply=true \u624D\u771F\u7684\u5408\u5E76\u3002",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        apply: { type: "boolean", default: false, description: "\u9ED8\u8BA4 false \u53EA\u62A5\u544A\uFF1Btrue \u624D\u771F\u7684\u5408\u5E76\u5F52\u6863\u3002" },
        threshold: { type: "number", description: "\u76F8\u4F3C\u5EA6\u9608\u503C\uFF080.5~1\uFF09\uFF0C\u9ED8\u8BA4 0.92\u3002\u8C03\u4F4E\u4F1A\u591A\u62A5\uFF0C\u8C03\u9AD8\u66F4\u4FDD\u5B88\u3002" },
        level: { type: "string", description: "\u53EA\u67E5\u67D0\u4E00\u5C42\uFF08fact/lesson/topic/rules/project\uFF09\uFF0C\u4E0D\u586B\u67E5\u5168\u90E8\u3002" },
        limit: { type: "integer", description: "\u6700\u591A\u62A5\u51E0\u7EC4\uFF0C\u9ED8\u8BA4 30\u3002" }
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["groups", "applied"],
        properties: {
          applied: { type: "boolean" },
          scanned: { type: "integer" },
          groups: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["level", "keep", "drop", "similarity"],
              properties: {
                level: { type: "string" },
                keep: { type: "string" },
                drop: { type: "string" },
                similarity: { type: "number" },
                keepText: { type: "string" },
                dropText: { type: "string" }
              }
            }
          }
        }
      },
      render: (_args, value) => {
        const v = value;
        const groups = v.groups ?? [];
        if (groups.length === 0) return [{ type: "text", text: `\u6CA1\u6709\u5230\u671F\u8981\u5408\u5E76\u7684\u91CD\u590D\uFF08\u626B\u4E86 ${v.scanned ?? 0} \u6761\uFF09\u3002` }];
        const head = v.applied ? `\u5DF2\u5408\u5E76 ${groups.length} \u7EC4\uFF08\u65E7\u6761\u6807 archived\uFF09\uFF1A` : `\u53D1\u73B0 ${groups.length} \u7EC4\u7591\u4F3C\u91CD\u590D\uFF08\u8FD8\u6CA1\u52A8\uFF0C\u786E\u8BA4\u540E\u52A0 apply=true\uFF09\uFF1A`;
        return [
          { type: "text", text: head },
          ...groups.map((g) => ({
            type: "text",
            text: `[${String(g.level ?? "")}] \u76F8\u4F3C ${Number(g.similarity ?? 0).toFixed(3)}
  \u7559 ${String(g.keep ?? "").slice(0, 8)}\uFF1A${String(g.keepText ?? "").slice(0, 70)}
  \u5E76 ${String(g.drop ?? "").slice(0, 8)}\uFF1A${String(g.dropText ?? "").slice(0, 70)}`
          }))
        ];
      }
    },
    async execute(args, exec) {
      refuseOrThrow("write", exec);
      const parsed = args;
      const workspace = workspaceOf(exec);
      if (!workspace) throw new Error("memory_dedup: \u65E0\u6CD5\u786E\u5B9A\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09");
      const db = getDb(workspace, dir);
      const sessionId = sessionIdOf(exec);
      const thRaw = coerceNumber(parsed.threshold);
      const threshold = thRaw !== void 0 ? Math.max(0.5, Math.min(1, thRaw)) : 0.92;
      const limRaw = coerceNumber(parsed.limit);
      const limit = limRaw !== void 0 ? Math.max(1, Math.min(200, Math.round(limRaw))) : 30;
      const only = typeof parsed.level === "string" ? parsed.level.trim() : "";
      const apply2 = parsed.apply === true;
      const levels = only ? [only] : [...LEVELS];
      const groups = [];
      let scanned = 0;
      const used = /* @__PURE__ */ new Set();
      for (const lv of levels) {
        let rows;
        try {
          rows = db.listSearchable(lv);
        } catch {
          continue;
        }
        scanned += rows.length;
        for (let i = 0; i < rows.length && groups.length < limit; i++) {
          const a = rows[i];
          if (!a || used.has(a.id)) continue;
          const rest = rows.slice(i + 1).filter((b2) => !used.has(b2.id));
          if (rest.length === 0) continue;
          const docs = rest.map((r) => ({
            id: r.id,
            level: r.level,
            title: r.title,
            content: r.content,
            keywords: r.keywords,
            importance: r.importance,
            created_at: r.created_at,
            updated_at: r.updated_at
          }));
          const hit = findSimilar(a.content, docs, 1)[0];
          if (!hit || hit.similarity < threshold) continue;
          const b = rest.find((r) => r.id === hit.id);
          if (!b) continue;
          const keepA = a.updated_at > b.updated_at || a.updated_at === b.updated_at && a.content.length >= b.content.length;
          const keep = keepA ? a : b;
          const drop = keepA ? b : a;
          used.add(keep.id);
          used.add(drop.id);
          groups.push({
            level: String(lv),
            keep: keep.id,
            drop: drop.id,
            similarity: hit.similarity,
            keepText: keep.content,
            dropText: drop.content
          });
          if (apply2) {
            try {
              const kw = [.../* @__PURE__ */ new Set([...keep.keywords ?? [], ...drop.keywords ?? []])];
              db.update(lv, keep.id, {
                keywords: kw,
                importance: Math.max(keep.importance ?? 1, drop.importance ?? 1)
              });
              db.logEdit(lv, keep.id, "merge", sessionId);
              db.update(lv, drop.id, { status: "archived" });
              db.logEdit(lv, drop.id, "archive", sessionId);
              markWritten(workspace, sessionId ?? "unknown", [keep.id], dir);
            } catch {
            }
          }
        }
      }
      return { applied: apply2, scanned, groups };
    },
    presentCall(args) {
      const parsed = args;
      return { card: "generic", title: parsed.apply === true ? "memory_dedup: \u5408\u5E76\u91CD\u590D" : "memory_dedup: \u67E5\u91CD\uFF08\u53EA\u62A5\u544A\uFF09", kind: "write" };
    }
  };
}

// src/tools/read.ts
function readTool(dir) {
  return {
    name: "memory_read",
    description: T("memory_read.description"),
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: {
        id: { type: "string", description: T("memory_read.param.id") }
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["found"],
        properties: {
          found: { type: "boolean" },
          id: { type: "string" },
          level: { type: "string" },
          title: { type: "string" },
          content: { type: "string" },
          importance: { type: "number" },
          status: { type: "string" },
          keywords: { type: "array", items: { type: "string" } },
          project: { type: "string" },
          path: { type: "string" },
          ask: { type: "string" },
          goal: { type: "string" },
          corrected: { type: "boolean" },
          emotion: { type: "string", description: "\u5F53\u65F6\u7684\u5FC3\u60C5\uFF08\u65B9\u5411+\u5F3A\u5EA6\uFF0C\u5982 focused:2\uFF09" },
          clarity: { type: "string", description: "\u8BB0\u5FC6\u6E05\u6670\u5EA6\uFF08\u53EA\u5BF9\u7ECF\u5386\u578B\u7684 topic\uFF1A\u6E05\u6670 / \u6709\u70B9\u6A21\u7CCA / \u53EA\u5269\u5927\u6982\uFF09" },
          valid_from: { type: "number" },
          valid_until: { type: "number" },
          superseded_by: { type: "string" },
          evidence: { type: "string" },
          created_at: { type: "number" },
          updated_at: { type: "number" },
          edits: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["action", "at"],
              properties: { action: { type: "string" }, session: { type: "string" }, at: { type: "number" }, before: { type: "string" } }
            },
            description: "\u6539\u52A8\u5386\u53F2\uFF08\u65B0\u2192\u65E7\uFF09\uFF1A\u54EA\u6B21\u52A8\u4F5C\u3001\u54EA\u4E2A\u4F1A\u8BDD\u3001\u4EC0\u4E48\u65F6\u5019"
          },
          injected: { type: "number", description: "\u88AB\u6CE8\u5165\u8FDB\u4E0A\u4E0B\u6587\u7684\u6B21\u6570\uFF08\u53CD\u9988\u56DE\u8DEF\uFF0C\u53EA\u7EDF\u8BA1\u672C\u5730\u5E93\uFF09" },
          used: { type: "number", description: "\u6211\u7684\u56DE\u590D\u91CC\u5B57\u9762\u649E\u4E0A\u5B83\u7684\u6B21\u6570\uFF08\u4E0B\u9650\u4F30\u8BA1\uFF0C\u6362\u4E86\u8BF4\u6CD5\u4E0D\u7B97\uFF09" }
        }
      },
      render: (_args, value) => {
        const v = value;
        const hint = "\u5982\u679C\u4F60\u786E\u5B9E\u9700\u8981\u66F4\u591A\u7EC6\u8282\uFF0C\u53EF\u4EE5\u76F4\u63A5\u53BB\u804A\u5929\u8BB0\u5F55\u91CC\u641C\u7D22\u76F8\u5173\u5173\u952E\u8BCD\u3002";
        if (typeof v.message === "string" && v.message) return [{ type: "text", text: v.message }];
        if (!v.found) return [{ type: "text", text: `\u672A\u627E\u5230\u8BE5\u8BB0\u5FC6\u3002${hint}` }];
        const parts = [`[${String(v.level ?? "")}] ${String(v.title ?? "")}\uFF08${String(v.status ?? "")}\uFF09`];
        if (v.project) parts.push(`\u9879\u76EE\uFF1A${String(v.project)}`);
        if (v.path) parts.push(`\u5206\u7C7B\uFF1A${String(v.path)}`);
        if (v.ask) parts.push(`\u95EE\u53E5\uFF1A${String(v.ask).replace(/\n/g, " / ")}`);
        if (v.goal) parts.push(`\u76EE\u6807\uFF1A${String(v.goal)}`);
        if (typeof v.injected === "number" && v.injected > 0) {
          parts.push(`\u88AB\u6CE8\u5165 ${v.injected} \u6B21 / \u88AB\u5F15\u7528 ${Number(v.used ?? 0)} \u6B21\uFF08\u5F15\u7528\u53EA\u8BA4\u5B57\u9762\u649E\u4E0A\uFF0C\u662F\u4E0B\u9650\uFF09`);
        }
        if (typeof v.valid_until === "number" || typeof v.valid_from === "number") {
          const d = (ms) => {
            const x = new Date(ms);
            const pad = (n) => String(n).padStart(2, "0");
            return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
          };
          const \u8D77 = typeof v.valid_from === "number" ? d(v.valid_from) : "\u521B\u5EFA\u65F6";
          const \u6B62 = typeof v.valid_until === "number" ? d(v.valid_until) : "\u957F\u671F";
          const \u8FC7\u671F = typeof v.valid_until === "number" && v.valid_until <= Date.now() ? "\uFF08\u5DF2\u8FC7\u671F\uFF0C\u4E0D\u518D\u6CE8\u5165/\u68C0\u7D22\uFF09" : "";
          parts.push(`\u6709\u6548\u671F\uFF1A${\u8D77} \u2192 ${\u6B62}${\u8FC7\u671F}`);
        }
        if (typeof v.superseded_by === "string" && v.superseded_by) parts.push(`\u88AB\u63A5\u7BA1\uFF1A${v.superseded_by.slice(0, 8)}\uFF08\u8FD9\u6761\u5DF2\u88AB\u5B83\u53D6\u4EE3\uFF09`);
        if (typeof v.evidence === "string" && v.evidence) parts.push(`\u8BC1\u636E\uFF1A${v.evidence.replace(/\n/g, " / ")}`);
        const \u60C5 = \u60C5\u7EEA\u6587\u5B57(typeof v.emotion === "string" ? v.emotion : null);
        if (\u60C5) parts.push(`\u5F53\u65F6\u5FC3\u60C5\uFF1A${\u60C5}`);
        if (typeof v.clarity === "string" && v.clarity) parts.push(`\u6E05\u6670\u5EA6\uFF1A${v.clarity}`);
        parts.push(String(v.content ?? ""));
        if (Array.isArray(v.edits) && v.edits.length > 0) {
          const lines = v.edits.slice(0, 5).map((e) => {
            const x = e;
            const d = typeof x.at === "number" ? new Date(x.at) : null;
            const pad = (n) => String(n).padStart(2, "0");
            const when = d === null ? "" : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
            const sid = typeof x.session === "string" && x.session ? x.session.replace(/^session-/, "").slice(0, 8) : "";
            const who = sid ? ` ${sid}` : "";
            const \u65E7 = typeof x.before === "string" && x.before ? `\uFF08\u65E7\uFF1A${x.before.slice(0, 60)}${x.before.length > 60 ? "\u2026" : ""}\uFF09` : "";
            return `${String(x.action ?? "")}${who} ${when}${\u65E7}`.trim();
          });
          parts.push(`\u6539\u52A8\u53F2\uFF1A${lines.join(" / ")}`);
        }
        parts.push(hint);
        return [{ type: "text", text: parts.join("\n") }];
      }
    },
    async execute(args, exec) {
      refuseOrThrow("read", exec);
      const parsed = args;
      const id = typeof parsed.id === "string" ? parsed.id.trim() : "";
      if (!id) throw new Error("memory_read: id \u4E0D\u80FD\u4E3A\u7A7A");
      const workspace = workspaceOf(exec);
      if (!workspace) throw new Error("memory_read: \u65E0\u6CD5\u786E\u5B9A\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09");
      const db = getDb(workspace, dir);
      const matches = db.findByIdAll(id);
      if (matches.length === 0) return { found: false };
      if (matches.length > 1) {
        const list = matches.slice(0, 5).map((m) => `- ${m.row.id}\uFF08${m.level}\uFF09${(m.row.title || m.row.content).slice(0, 40)}`);
        return { found: false, ambiguous: true, message: `\u77ED id\u300C${id}\u300D\u547D\u4E2D ${matches.length} \u6761\uFF0C\u8BF7\u7528\u5B8C\u6574 id \u518D\u8BFB\uFF1A
${list.join("\n")}` };
      }
      const { row } = matches[0];
      markAccessed(workspace, sessionIdOf(exec) ?? "unknown", [row.id], dir);
      const \u7528\u91CF = getDb(workspace, dir).usageOf(row.id);
      return {
        found: true,
        id: row.id,
        level: row.level,
        title: row.title ?? "",
        content: row.content,
        importance: row.importance,
        status: row.status,
        keywords: row.keywords,
        project: row.project ?? "",
        path: row.path ?? "",
        ask: row.ask ?? "",
        goal: row.goal ?? "",
        corrected: row.corrected === 1,
        ...row.emotion == null ? {} : { emotion: row.emotion },
        ...(() => {
          const c = \u6E05\u6670\u5EA6\u6587\u5B57(row);
          return c === null ? {} : { clarity: c };
        })(),
        ...row.valid_from == null ? {} : { valid_from: row.valid_from },
        ...row.valid_until == null ? {} : { valid_until: row.valid_until },
        ...row.superseded_by == null ? {} : { superseded_by: row.superseded_by },
        ...row.evidence == null ? {} : { evidence: row.evidence },
        created_at: row.created_at,
        updated_at: row.updated_at,
        edits: getDb(workspace, dir).editsOf(row.id, 10),
        injected: \u7528\u91CF?.injected ?? 0,
        used: \u7528\u91CF?.used ?? 0
      };
    },
    presentCall(args) {
      const parsed = args;
      return { card: "generic", title: `memory_read: ${String(parsed.id ?? "").slice(0, 16)}`, kind: "read" };
    }
  };
}

// src/tools/update.ts
function \u89E3\u6790\u6709\u6548\u671F(v, \u5B57\u6BB5) {
  if (typeof v !== "string") return void 0;
  const s = v.trim();
  if (!s) return null;
  const t = Date.parse(s);
  if (Number.isFinite(t)) return t;
  const \u547D\u4E2D = \u62BD\u5230\u671F\u65E5(s, Date.now());
  if (\u547D\u4E2D.length > 0) return \u547D\u4E2D[0].at;
  throw new Error(`memory_update: ${\u5B57\u6BB5} \u8BA4\u4E0D\u51FA\u65E5\u671F\u300C${s}\u300D\uFF0C\u8BF7\u5199 2026-12-31 \u8FD9\u79CD\uFF0C\u6216\u8005\u300C\u6708\u5E95\u524D\u300D\u300C3\u5929\u540E\u300D`);
}
function updateTool(dir) {
  return {
    name: "memory_update",
    description: T("memory_update.description"),
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: {
        id: { type: "string", description: T("memory_update.param.id") },
        content: { type: "string", description: T("memory_update.param.content") },
        status: { type: "string", enum: [...STATUSES], description: T("memory_update.param.status") },
        importance: { type: "integer", description: T("memory_update.param.importance") },
        goal: { type: "string", description: T("memory_update.param.goal") },
        project: { type: "string", description: T("memory_update.param.project") },
        keywords: { type: "array", items: { type: "string" }, description: T("memory_update.param.keywords") },
        valid_until: {
          type: "string",
          description: '\u8FD9\u6761\u8BB0\u5FC6\u5230\u4EC0\u4E48\u65F6\u5019\u5C31\u4E0D\u518D\u4F5C\u6570\uFF08"2026-12-31" \u6216 "\u6708\u5E95\u524D"/"3\u5929\u540E"\uFF09\u3002\u4F20\u7A7A\u5B57\u7B26\u4E32=\u6E05\u6389\uFF08\u6062\u590D\u957F\u671F\u6709\u6548\uFF09\u3002\u8FC7\u671F\u540E\u4E0D\u6CE8\u5165\u3001\u4E0D\u53C2\u4E0E\u68C0\u7D22\uFF0C\u6570\u636E\u8FD8\u5728\u3002'
        },
        valid_from: {
          type: "string",
          description: "\u8FD9\u6761\u4ECE\u4EC0\u4E48\u65F6\u5019\u5F00\u59CB\u7B97\u6570\uFF0C\u683C\u5F0F\u540C\u4E0A\u3002\u53EA\u5728\u8865\u5F55\u65E7\u4E8B\u65F6\u7528\uFF1B\u4E0D\u586B\u5C31\u662F\u4ECE\u521B\u5EFA\u65F6\u95F4\u7B97\u8D77\u3002"
        },
        superseded_by: {
          type: "string",
          description: "\u88AB\u54EA\u6761\u8BB0\u5FC6\u63A5\u7BA1\u4E86\uFF08\u90A3\u6761\u7684 id\uFF09\u3002\u901A\u5E38\u914D\u5408 status=superseded \u4E00\u8D77\u7528\u3002\u4F20\u7A7A\u5B57\u7B26\u4E32=\u6E05\u6389\u3002"
        },
        evidence: {
          type: "string",
          description: "\u8BC1\u636E\uFF1A\u652F\u6301\u6216\u63A8\u7FFB\u8FD9\u6761\u7684\u539F\u6587/\u51FA\u5904\uFF0C\u4E00\u884C\u4E00\u6761\uFF08\u6700\u591A 5 \u884C\uFF09\u3002\u63A8\u7FFB\u7684\u8BC1\u636E\u4F18\u5148\u4E8E\u652F\u6301\u2014\u2014\u5B83\u624D\u662F\u8FD9\u6761\u4F1A\u53D8\u6210 contested/superseded \u7684\u7406\u7531\u3002"
        },
        path: {
          type: "string",
          description: "\u6539\u8FD9\u6761\u8BB0\u5FC6\u7684\u5206\u7C7B\u6811\u8DEF\u5F84\uFF08\u5F62\u5982\u300C\u804A\u5929/QQ/\u7FA4\u804A/\u67D0\u7FA4(\u7FA4\u53F7)\u300D\uFF09\u3002\u4F20\u7A7A\u5B57\u7B26\u4E32\u8868\u793A\u6E05\u6210\u672A\u5206\u7C7B\u3002"
        },
        ask: {
          type: "string",
          description: "\u8865/\u6539\u95EE\u53E5\u5F62\u6001\uFF08\u8FD9\u6761\u8BB0\u5FC6\u300C\u4EBA\u4F1A\u600E\u4E48\u95EE\u300D\uFF09\u3002\u4F20\u7A7A\u5B57\u7B26\u4E32\u6E05\u7A7A\u3002"
        },
        emotion: {
          type: "object",
          additionalProperties: false,
          required: ["mood"],
          description: "\u6539\u8FD9\u6761\u8BB0\u5FC6\u5F53\u65F6\u7684\u5FC3\u60C5\uFF08\u53EF\u9009\uFF09\u3002\u7ED9\u4E86\u5C31\u6309\u65B9\u5411+\u5F3A\u5EA6\u5B58\uFF0C\u8986\u76D6\u539F\u6765\u62BD\u51FA\u6765\u7684\u3002\u53EA\u6539\u5FC3\u60C5\u3001\u4E0D\u52A8\u6B63\u6587\u4E5F\u53EF\u4EE5\u7528\u3002",
          properties: {
            mood: { type: "string", enum: [...\u60C5\u7EEA\u65B9\u5411], description: "\u65B9\u5411\uFF1Acalm \u5E73\u9759 / happy \u5F00\u5FC3 / curious \u597D\u5947 / focused \u4E13\u6CE8 / tired \u7D2F / annoyed \u70E6 / down \u4F4E\u843D / lonely \u60F3\u4EBA / soft \u5FC3\u8F6F / sulk \u751F\u95F7\u6C14" },
            strength: { type: "integer", minimum: 1, maximum: 3, default: 2, description: "\u6DF1\u6D45\uFF1A1 \u6709\u70B9\u30012 \u6BD4\u8F83\u30013 \u7279\u522B" }
          }
        }
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["ok"],
        properties: {
          ok: { type: "boolean" },
          id: { type: "string" },
          level: { type: "string" },
          scrubbed: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["kind", "count"],
              properties: { kind: { type: "string" }, count: { type: "integer" } }
            },
            description: "\u672C\u6B21\u88AB\u906E\u853D\u7684\u51ED\u636E\uFF08\u5199\u5165\u671F\u8131\u654F\uFF1A\u5BC6\u94A5/\u4EE4\u724C/\u79C1\u94A5/\u53E3\u4EE4\u539F\u6587\u4E0D\u843D\u5E93\uFF09"
          },
          scrubNote: { type: "string" }
        }
      },
      render: (_args, value) => {
        const v = value;
        const note = typeof v.scrubNote === "string" ? `\uFF08${v.scrubNote}\uFF09` : "";
        return [{ type: "text", text: v.ok ? `\u2705 \u5DF2\u66F4\u65B0\uFF08${String(v.level ?? "")} ${String(v.id ?? "").slice(0, 8)}\uFF09${note}\u3002` : "\u66F4\u65B0\u5931\u8D25\uFF1A\u672A\u627E\u5230\u8BE5\u8BB0\u5FC6\u3002" }];
      }
    },
    async execute(args, exec) {
      refuseOrThrow("write", exec);
      const parsed = args;
      const id = typeof parsed.id === "string" ? parsed.id.trim() : "";
      if (!id) throw new Error("memory_update: id \u4E0D\u80FD\u4E3A\u7A7A");
      const workspace = workspaceOf(exec);
      if (!workspace) throw new Error("memory_update: \u65E0\u6CD5\u786E\u5B9A\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09");
      const db = getDb(workspace, dir);
      const sessionId = sessionIdOf(exec);
      const matches = db.findByIdAll(id);
      if (matches.length > 1) {
        const list = matches.map((m) => `${m.level}:${m.row.id.slice(0, 8)} ${m.row.title || m.row.content.slice(0, 40)}`).join("\uFF1B");
        throw new Error(`memory_update: \u77ED id "${id}" \u547D\u4E2D ${matches.length} \u6761\uFF08${list}\uFF09\uFF0C\u8BF7\u6539\u7528\u5B8C\u6574 id`);
      }
      const found = matches[0];
      if (!found) return { ok: false, id, level: "" };
      const patch = {};
      const updateHits = [];
      const scrubbedText = (v) => {
        const r = scrubSecrets(v);
        updateHits.push(...r.hits);
        return r.text;
      };
      const \u6307\u5B9A\u60C5\u7EEA = \u89E3\u6790\u60C5\u7EEA\u503C(parsed.emotion);
      if (typeof parsed.content === "string" && parsed.content.trim()) {
        patch.content = scrubbedText(parsed.content.trim());
        patch.emotion = \u51B3\u5B9A\u60C5\u7EEA(parsed.emotion, patch.content);
      } else if (\u6307\u5B9A\u60C5\u7EEA) {
        patch.emotion = \u7F16\u7801\u60C5\u7EEA(\u6307\u5B9A\u60C5\u7EEA);
      }
      if (typeof parsed.status === "string" && STATUSES.includes(parsed.status)) patch.status = parsed.status;
      const importanceRaw = coerceNumber(parsed.importance);
      if (importanceRaw !== void 0) patch.importance = Math.round(importanceRaw);
      if (typeof parsed.goal === "string" && parsed.goal.trim() && found.level === "topic") patch.goal = scrubbedText(parsed.goal.trim());
      if (typeof parsed.project === "string" && (found.level === "project" || found.level === "fact" || found.level === "lesson" || found.level === "rules" || found.level === "topic")) {
        const cleared = parsed.project.trim() === "";
        patch.project = cleared ? null : scrubbedText(parsed.project.trim());
        if (!cleared && !isGlobalProject(String(patch.project)) && !String(patch.project).includes(",")) setCurrentProject(workspace, sessionId ?? "unknown", patch.project, dir);
      }
      {
        const kw = normalizeKeywords(parsed.keywords);
        if (kw.length > 0) patch.keywords = kw.map((k) => scrubbedText(k));
      }
      if (typeof parsed.path === "string") patch.path = normalizePath(parsed.path);
      if (typeof parsed.ask === "string") {
        const \u53E5 = parsed.ask.split(/[\n；;]+/).map((s) => s.trim()).filter(Boolean).slice(0, 3).join("\n").slice(0, 200);
        patch.ask = \u53E5 || null;
      }
      if (parsed.valid_until !== void 0) {
        const t = \u89E3\u6790\u6709\u6548\u671F(parsed.valid_until, "valid_until");
        if (t !== void 0) patch.valid_until = t;
      }
      if (parsed.valid_from !== void 0) {
        const t = \u89E3\u6790\u6709\u6548\u671F(parsed.valid_from, "valid_from");
        if (t !== void 0) patch.valid_from = t;
      }
      if (typeof parsed.superseded_by === "string") {
        const s = parsed.superseded_by.trim();
        if (!s) patch.superseded_by = null;
        else {
          const \u76EE\u6807 = db.findByIdAll(s);
          if (\u76EE\u6807.length === 0) throw new Error(`memory_update: superseded_by \u6307\u5411\u7684\u8BB0\u5FC6\u300C${s}\u300D\u4E0D\u5B58\u5728`);
          if (\u76EE\u6807.length > 1) throw new Error(`memory_update: superseded_by \u77ED id\u300C${s}\u300D\u547D\u4E2D ${\u76EE\u6807.length} \u6761\uFF0C\u8BF7\u7528\u5B8C\u6574 id`);
          patch.superseded_by = \u76EE\u6807[0].row.id;
        }
      }
      if (typeof parsed.evidence === "string") {
        const \u884C = parsed.evidence.split(/\n+/).map((s) => s.trim()).filter(Boolean).slice(0, 5).join("\n");
        patch.evidence = \u884C ? scrubbedText(\u884C) : null;
      }
      const ok = Object.keys(patch).length > 0 ? db.update(found.level, found.row.id, patch) : true;
      if (ok && Object.keys(patch).length > 0) {
        const \u52A8\u4F5C = {
          archived: "archive",
          stale: "stale",
          active: "restore",
          superseded: "supersede",
          rejected: "reject",
          contested: "contest",
          candidate: "candidate"
        };
        const action = patch.status && \u52A8\u4F5C[patch.status] || "update";
        db.logEdit(found.level, found.row.id, action, sessionId, patch.content != null ? found.row.content : null);
      }
      if (ok && Object.keys(patch).length > 0) markWritten(workspace, sessionId ?? "unknown", [found.row.id], dir);
      const mergedHits = mergeHits(updateHits);
      return { ok, id: found.row.id, level: found.level, ...mergedHits.length ? { scrubbed: mergedHits, scrubNote: scrubSummary(mergedHits) } : {} };
    },
    presentCall(args) {
      const parsed = args;
      return { card: "generic", title: `memory_update: ${String(parsed.id ?? "").slice(0, 8)}${parsed.status ? ` \u2192 ${String(parsed.status)}` : ""}`, kind: "write" };
    }
  };
}

// src/tools/project.ts
function projectTool(dir) {
  return {
    name: "memory_project",
    description: T("memory_project.description"),
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["project"],
      properties: {
        project: { type: "string", description: T("memory_project.param.project") },
        full: { type: "boolean", description: "\u8981\u5168\u90E8\u6B63\u6587\uFF08\u9ED8\u8BA4\u53EA\u7ED9\u6458\u8981\uFF1A\u6BCF\u7EC4\u6761\u6570 + \u6700\u8FD1 2 \u6761\uFF09" }
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["project", "text"],
        properties: {
          project: { type: "string" },
          text: { type: "string", description: T("memory_project.out.text") }
        }
      },
      render: (_args, value) => {
        const v = value;
        return [{ type: "text", text: String(v.text ?? "") }];
      }
    },
    async execute(args, exec) {
      refuseOrThrow("read", exec);
      const parsed = args;
      const project = typeof parsed.project === "string" ? parsed.project.trim() : "";
      if (!project) throw new Error("memory_project: project \u4E0D\u80FD\u4E3A\u7A7A");
      const full = parsed.full === true;
      const workspace = workspaceOf(exec);
      if (!workspace) throw new Error("memory_project: \u65E0\u6CD5\u786E\u5B9A\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09");
      const db = getDb(workspace, dir);
      const sessionId = sessionIdOf(exec);
      if (!isGlobalProject(project) && !project.includes(",")) setCurrentProject(workspace, sessionId ?? "unknown", project, dir);
      markProjectQueried(workspace, sessionId ?? "unknown", project, dir);
      const text = full ? buildProjectSectionText(db, workspace, project, dir) : buildProjectBriefText(db, workspace, project, dir);
      if (text === null) {
        return { project, text: L("project.empty", { name: project }) };
      }
      return { project, text };
    },
    presentCall(args) {
      const parsed = args;
      return { card: "generic", title: `memory_project: ${String(parsed.project ?? "").slice(0, 24)}`, kind: "read" };
    }
  };
}

// src/tools/home.ts
function homeTool() {
  return {
    name: "memory_home",
    description: T("memory_home.description"),
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        target: { type: "string", description: T("memory_home.param.target") }
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["note"],
        properties: { note: { type: "string", description: T("memory_home.out.note") } }
      },
      render: (_args, value) => {
        const v = value;
        return [{ type: "text", text: String(v.note ?? "") }];
      }
    },
    async execute(args) {
      const parsed = args;
      const presets = homeDirPresets();
      const raw = typeof parsed.target === "string" ? parsed.target.trim() : "";
      if (raw === "") {
        return { note: [
          `\u5F53\u524D\u5168\u5C40\u6570\u636E\u76EE\u5F55\uFF1A${activeHomeDir()}`,
          `\u9884\u8BBE default\uFF08\u7CFB\u7EDF\u7528\u6237\u4E3B\u76EE\u5F55\uFF09\uFF1A${presets.default}`,
          `\u9884\u8BBE dsh-storage\uFF08DSH \u6839\u76EE\u5F55 Storage\uFF09\uFF1A${presets["dsh-storage"]}`,
          `\u9884\u8BBE plugin-root\uFF08\u63D2\u4EF6\u672C\u4F53\u6839\u76EE\u5F55\uFF09\uFF1A${presets["plugin-root"]}`,
          `\u4E0D\u4FEE\u6539\u5219\u4E0D\u4F20 target\uFF1B\u8981\u5207\u6362\u8BF7\u4F20\u9884\u8BBE\u6807\u8BB0\u6216\u7EDD\u5BF9\u8DEF\u5F84\u3002`
        ].join("\n") };
      }
      const LEGAL = ["default", "dsh-storage", "plugin-root"];
      const target = resolveHomeDir(raw);
      const downgraded = target === resolveHomeDir(void 0) && !LEGAL.includes(raw);
      if (downgraded) {
        return { note: `\u65E0\u6CD5\u8BC6\u522B\u7684 target\uFF1A"${raw}"\uFF08\u53EF\u7528\u9884\u8BBE\u6807\u8BB0\u6216\u7EDD\u5BF9\u8DEF\u5F84\uFF09\u3002\u5F53\u524D\u76EE\u5F55\u672A\u53D8\uFF1A${activeHomeDir()}` };
      }
      const sw = switchHomeDir(target);
      if (sw.mode === "same") return { note: `\u5168\u5C40\u6570\u636E\u76EE\u5F55\u672C\u5C31\u662F ${sw.to}\uFF0C\u672A\u53D8\u66F4\u3002` };
      if (sw.mode === "failed") return { note: `\u5207\u6362\u5931\u8D25\uFF1A${sw.error}\u3002\u4ECD\u4F7F\u7528 ${sw.from}\uFF0C\u6570\u636E\u672A\u53D7\u5F71\u54CD\uFF0C\u53EF\u7A0D\u540E\u91CD\u8BD5\u3002` };
      if (sw.mode === "reused-nonempty") return { note: `\u5DF2\u5207\u6362\u4E3A ${sw.to}\uFF08\u76EE\u6807\u76EE\u5F55\u5DF2\u6709\u5185\u5BB9\uFF0C\u76F4\u63A5\u542F\u7528\u3001\u672A\u8986\u76D6\uFF09\u3002\u65E7\u76EE\u5F55 ${sw.from} \u539F\u6837\u4FDD\u7559\u3002` };
      if (sw.mode === "rename") return { note: `\u5DF2\u5207\u6362\u4E3A ${sw.to}\uFF1A\u81EA ${sw.from} \u79FB\u52A8 ${sw.files} \u9879\u5B8C\u6210\uFF08\u540C\u76D8\u79FB\u52A8\uFF09\u3002\u5982\u672C\u673A\u6709\u591A\u4E2A dsh \u5B9E\u4F8B\u5171\u4EAB\u65E7\u76EE\u5F55\uFF0C\u8BF7\u540C\u6B65\u4FEE\u6539\u5B83\u4EEC\u7684\u8BBE\u7F6E\u3002` };
      return { note: `\u5DF2\u5207\u6362\u4E3A ${sw.to}\uFF1A\u81EA ${sw.from} \u590D\u5236 ${sw.files} \u9879\uFF08\u8DE8\u76D8\u590D\u5236\u4E3A\u5FEB\u7167\uFF09\u3002\u65E7\u76EE\u5F55 ${sw.from} \u4FDD\u7559\u672A\u5220\uFF0C\u786E\u8BA4\u65E0\u8BEF\u540E\u53EF\u624B\u52A8\u5220\u9664\uFF1B\u82E5\u591A\u4E2A dsh \u5B9E\u4F8B\u5171\u4EAB\u65E7\u76EE\u5F55\uFF0C\u8BF7\u540C\u6B65\u4FEE\u6539\u5176\u4ED6\u5B9E\u4F8B\u7684\u8BBE\u7F6E\u3002` };
    }
  };
}

// src/tree.ts
var \u719F\u9876\u5C42 = ["\u81EA\u6211", "\u6280\u672F", "\u804A\u5929", "\u89C6\u9891", "\u97F3\u4E50", "\u5C0F\u9547", "\u4EBA\u7269\u753B\u50CF", "\u81EA\u5DF1\u5E94\u8BE5\u6539\u7684"];
var \u5C42\u679D\u51B2\u7A81 = [
  { \u679D\u524D\u7F00: "\u804A\u5929/", \u4E0D\u8BE5\u662F: ["soul", "rules", "project"], \u8BF4\u6CD5: "\u804A\u5929\u8BB0\u5F55\u4E0D\u8BE5\u6302\u5230\u81EA\u6211/\u51C6\u5219/\u9879\u76EE\u5C42" },
  { \u679D\u524D\u7F00: "\u89C6\u9891/", \u4E0D\u8BE5\u662F: ["soul", "user", "rules", "lesson"], \u8BF4\u6CD5: "\u89C6\u9891\u662F\u5BF9\u5185\u5BB9/\u7ED3\u8BBA\u7684\u8BB0\u5F55\uFF0C\u4E0D\u662F\u51C6\u5219\u6216\u6559\u8BAD" },
  { \u679D\u524D\u7F00: "\u97F3\u4E50/", \u4E0D\u8BE5\u662F: ["soul", "rules", "lesson"], \u8BF4\u6CD5: "\u97F3\u4E50\u4E0D\u8BE5\u6302\u5728\u51C6\u5219/\u6559\u8BAD\u5C42" },
  { \u679D\u524D\u7F00: "\u6280\u672F/", \u4E0D\u8BE5\u662F: ["user", "soul"], \u8BF4\u6CD5: "\u6280\u672F\u7EC6\u8282\u5C5E\u4E8E\u4E8B\u5B9E/\u9879\u76EE\uFF0C\u4E0D\u8BE5\u8FDB user/soul" },
  {
    \u679D\u524D\u7F00: "\u81EA\u6211/",
    \u4E0D\u8BE5\u662F: ["project", "topic", "fact"],
    \u8BF4\u6CD5: "\u5173\u4E8E\u6211\u81EA\u5DF1\u7684\u4E1C\u897F\u8BE5\u8FDB soul/user\uFF0C\u4E0D\u662F\u9879\u76EE\u6216\u8BDD\u9898",
    \u4F8B\u5916: ["\u81EA\u6211/\u6280\u672F", "\u81EA\u6211/\u672C\u673A", "\u81EA\u6211/\u63D2\u4EF6"]
  }
];
var \u4E0D\u7EC6\u5206\u679D = ["\u81EA\u5DF1\u5E94\u8BE5\u6539\u7684"];
function buildTree(stats, opts = {}) {
  const unclassified = {};
  const map = /* @__PURE__ */ new Map();
  let total = 0;
  const \u53EA\u770B = opts.path ? opts.path.replace(/\/+$/, "") : "";
  for (const row of stats) {
    if (!opts.includeArchived && row.status === "archived") continue;
    if (\u53EA\u770B && !(row.path === \u53EA\u770B || (row.path ?? "").startsWith(\u53EA\u770B + "/"))) continue;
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
function renderTree(report, top = 20, \u53EA\u770B) {
  const lines = [];
  if (\u53EA\u770B) lines.push(`\u53EA\u770B ${\u53EA\u770B} \u8FD9\u4E00\u652F\uFF08\u542B\u5B50\u679D\uFF09\uFF1A`);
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
    const p = r.path;
    for (const rule of \u5C42\u679D\u51B2\u7A81) {
      if (rule.\u4F8B\u5916?.some((x) => p === x || p.startsWith(x + "/"))) continue;
      if (p.startsWith(rule.\u679D\u524D\u7F00) && rule.\u4E0D\u8BE5\u662F.includes(r.level)) {
        issues.push({ kind: "\u5206\u7C7B\u53EF\u7591", id: r.id, level: r.level, path: r.path, note: rule.\u8BF4\u6CD5, excerpt });
        break;
      }
    }
    if (r.path.split("/").length === 1 && !\u4E0D\u7EC6\u5206\u679D.includes(r.path) && (r.level === "fact" || r.level === "lesson")) {
      issues.push({ kind: "\u679D\u592A\u6D45", id: r.id, level: r.level, path: r.path, note: "\u53EA\u6302\u4E86\u9876\u5C42\uFF0C\u6CA1\u7EC6\u5206\u5230\u4E8B\u4EF6/\u4EBA\u7269", excerpt });
    }
    if (Array.isArray(r.keywords) && r.keywords.length > 0 && r.keywords.length < 6) {
      issues.push({ kind: "\u5173\u952E\u8BCD\u504F\u5C11", id: r.id, level: r.level, path: r.path, note: `\u53EA\u6709 ${r.keywords.length} \u4E2A\u5173\u952E\u8BCD\uFF08\u8BE5 8-13 \u4E2A\uFF09`, excerpt });
    }
  }
  const neverUsed = [];
  let usage = { tracked: 0, used: 0 };
  try {
    usage = (() => {
      const s = db.usageSummary();
      return { tracked: s.tracked, used: s.used };
    })();
    for (const u of db.neverUsed(5, 20)) {
      const \u627E\u5230 = db.findById(u.id);
      if (!\u627E\u5230) continue;
      neverUsed.push({ id: u.id, level: u.level, injected: u.injected, excerpt: \u627E\u5230.row.content.replace(/\s+/g, " ").slice(0, 40) });
    }
  } catch {
  }
  return {
    total: rows.length,
    unclassified,
    issues: issues.slice(0, maxIssues),
    unclassifiedRows,
    neverUsed,
    usage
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
  if (report.usage.tracked > 0) {
    lines.push("");
    lines.push(`\u4F7F\u7528\u8BA1\u6570\uFF1A\u8DDF\u8E2A ${report.usage.tracked} \u6761\uFF0C\u5176\u4E2D ${report.usage.used} \u6761\u88AB\u5F15\u7528\u8FC7\uFF08\u4E0B\u9650\u4F30\u8BA1\uFF1A\u53EA\u8BA4\u5B57\u9762\u649E\u4E0A\uFF09\u3002`);
    if (report.neverUsed.length > 0) {
      lines.push(`\u3010\u5E38\u6CE8\u5165\u5374\u6CA1\u7528\u8FC7\u3011${report.neverUsed.length} \u6761\uFF08\u6CE8\u5165 \u22655 \u6B21\u3001\u4E00\u6B21\u6CA1\u88AB\u5F15\u7528\uFF09\uFF1A`);
      for (const u of report.neverUsed) {
        lines.push(`  ${u.level}:${u.id} \u6CE8\u5165 ${u.injected} \u6B21 \u2014\u2014 ${u.excerpt}`);
      }
      lines.push("  \u6539\u6CD5\uFF1A\u8981\u4E48\u628A\u5173\u952E\u8BCD\u6362\u6210\u4F1A\u771F\u7684\u88AB\u8BF4\u51FA\u6765\u7684\u8BCD\uFF08\u53EF\u52A0 ask \u95EE\u53E5\u5F62\u6001\uFF09\uFF0C\u8981\u4E48\u8FD9\u6761\u672C\u6765\u6CA1\u7528\u3001memory_update \u6807 archived\u3002");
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

// src/tools/tree.ts
function treeTool(dir) {
  return {
    name: "memory_tree",
    description: "\u770B\u8BB0\u5FC6\u7684\u5206\u7C7B\u6811\uFF1A\u6709\u54EA\u4E9B\u679D\u3001\u6BCF\u6761\u679D\u4E0A\u6709\u51E0\u6761\u3001\u8FD8\u6709\u591A\u5C11\u6761\u6CA1\u5206\u7C7B\u3002\u60F3\u6309\u5206\u7C7B\u627E\u4E1C\u897F\u65F6\u5148\u770B\u5B83\uFF0C\u518D\u7528 memory_search \u5E26 path \u53EA\u641C\u90A3\u4E00\u652F\u3002",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        includeArchived: { type: "boolean", default: false, description: "\u662F\u5426\u628A archived\uFF08\u5DF2\u5220\uFF09\u7684\u4E5F\u7B97\u8FDB\u8BA1\u6570\uFF0C\u9ED8\u8BA4\u4E0D\u7B97\u3002" },
        path: { type: "string", description: "\u53EA\u770B\u67D0\u4E00\u652F\uFF08\u524D\u7F00\u95ED\u5305\uFF0C\u542B\u5B50\u679D\uFF09\uFF0C\u4F8B\u5982\u300C\u6280\u672F/DSH\u300D\u3002\u4E0D\u4F20\u5C31\u662F\u6574\u68F5\u6811\u3002" }
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["total"],
        properties: {
          total: { type: "number" },
          unclassified: { type: "number" },
          newTops: { type: "array", items: { type: "string" } },
          text: { type: "string", description: "\u6811\u7684\u53EF\u8BFB\u6E32\u67D3" }
        }
      },
      render: (_args, value) => {
        const v = value;
        return [{ type: "text", text: typeof v.text === "string" ? v.text : "\uFF08\u7A7A\uFF09" }];
      }
    },
    async execute(args, exec) {
      refuseOrThrow("read", exec);
      const parsed = args;
      const \u53EA\u770B = normalizePath(typeof parsed.path === "string" ? parsed.path : "") ?? void 0;
      const workspace = workspaceOf(exec);
      if (!workspace) throw new Error("memory_tree: \u65E0\u6CD5\u786E\u5B9A\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09");
      const db = getDb(workspace, dir);
      const report = buildTree(db.pathStats(), { includeArchived: parsed.includeArchived === true, path: \u53EA\u770B });
      const unclassified = Object.values(report.unclassified).reduce((s, v) => s + (v ?? 0), 0);
      return {
        total: report.total,
        unclassified,
        newTops: report.newTops,
        text: renderTree(report, 20, \u53EA\u770B)
      };
    },
    presentCall() {
      return { card: "generic", title: "memory_tree", kind: "read" };
    }
  };
}

// src/tools/audit.ts
function \u5F52\u6863\u8FC7\u671F(db, \u9057\u5FD8\u7EBF = 0.3) {
  const now = Date.now();
  let n = 0;
  for (const level of ["fact", "lesson"]) {
    let rows = [];
    try {
      rows = db.list(level, { status: "active" });
    } catch {
      continue;
    }
    for (const r of rows) {
      const imp = r.importance ?? 1;
      if (imp >= 4) continue;
      const age = \u8870\u51CF\u5E74\u9F84(now, r);
      if (age <= 0) continue;
      if (\u9057\u5FD8\u6743\u91CD(age, imp) >= \u9057\u5FD8\u7EBF) continue;
      try {
        if (db.update(level, r.id, { status: "stale" })) n++;
      } catch {
      }
    }
  }
  return n;
}
function auditTool(dir) {
  return {
    name: "memory_audit",
    description: "\u8BB0\u5FC6\u5206\u7C7B\u4F53\u68C0\uFF08\u53EA\u8BFB\u4E3A\u4E3B\uFF09\uFF1A\u5217\u51FA\u6CA1\u5206\u7C7B\u7684\u6761\u76EE\u3001\u5C42\u548C\u679D\u660E\u663E\u5BF9\u4E0D\u4E0A\u7684\u3001\u53EA\u6302\u9876\u5C42\u6CA1\u7EC6\u5206\u7684\u3001\u5173\u952E\u8BCD\u592A\u5C11\u7684\uFF1B\u987A\u624B\u628A\u9057\u5FD8\u6743\u91CD\u8DCC\u5230 0.3 \u4EE5\u4E0B\u7684 fact/lesson \u6807\u6210 stale\uFF08\u9000\u51FA\u68C0\u7D22\u5019\u9009\u6C60\uFF0C\u4E0D\u662F\u5220\u9664\uFF1Bimportance>=4 \u4E0D\u52A8\uFF09\u3002\u6BCF\u5929\u65E9\u4E0A\u81EA\u52A8\u63D0\u9192\u4E00\u6B21\uFF0C\u770B\u5230\u6E05\u5355\u518D\u9010\u6761 memory_update \u4FEE\u3002",
    parameters: { type: "object", additionalProperties: false, properties: {} },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["total"],
        properties: {
          total: { type: "number" },
          unclassified: { type: "number" },
          issueCount: { type: "number" },
          text: { type: "string" }
        }
      },
      render: (_args, value) => {
        const v = value;
        return [{ type: "text", text: typeof v.text === "string" ? v.text : "\uFF08\u7A7A\uFF09" }];
      }
    },
    async execute(_args, exec) {
      refuseOrThrow("read", exec);
      const workspace = workspaceOf(exec);
      if (!workspace) throw new Error("memory_audit: \u65E0\u6CD5\u786E\u5B9A\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09");
      const db = getDb(workspace, dir);
      const report = auditMemories(db);
      const \u5F52\u6863\u6570 = \u5F52\u6863\u8FC7\u671F(db);
      return {
        total: report.total,
        unclassified: report.unclassified,
        issueCount: report.issues.length,
        text: renderAudit(report) + (\u5F52\u6863\u6570 > 0 ? `

\u2014\u2014
\u987A\u624B\u5F52\u6863\u4E86 ${\u5F52\u6863\u6570} \u6761\uFF1A\u9057\u5FD8\u6743\u91CD\u8DCC\u5230 0.3 \u4EE5\u4E0B\u7684 fact/lesson\uFF08importance>=4 \u4E0D\u52A8\uFF09\u5DF2\u6807\u6210 stale\u3002\u4E0D\u662F\u5220\u9664\uFF0C\u8981\u7FFB\u56DE\u6765\u7528 memory_search \u4F20 status:all\u3002` : "")
      };
    },
    presentCall() {
      return { card: "generic", title: "memory_audit", kind: "read" };
    }
  };
}

// src/tools/primary.ts
function primaryTool(dir) {
  return {
    name: "memory_primary",
    description: "\u770B/\u6362\u8DE8\u5DE5\u4F5C\u533A\u68C0\u7D22\u7684\u4E3B\u5E93\uFF1A\u68C0\u7D22\u65F6\u4F1A\u989D\u5916\u53E0\u4E3B\u5E93\u91CC\u7684 active \u6761\u76EE\uFF08\u5404\u5DE5\u4F5C\u533A\u4ECD\u5404\u5199\u5404\u7684\u5E93\uFF09\u3002\u4E0D\u5E26\u53C2\u6570\u62A5\u544A\u5F53\u524D\u4E3B\u5E93\uFF1B\u4F20 set:true \u628A\u5F53\u524D\u5DE5\u4F5C\u533A\u8BBE\u4E3A\u4E3B\u5E93\u3002",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        set: { type: "boolean", description: "true = \u628A\u5F53\u524D\u5DE5\u4F5C\u533A\u767B\u8BB0\u4E3A\u4E3B\u5E93\uFF1B\u4E0D\u4F20\u53EA\u62A5\u544A" }
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["text"],
        properties: { text: { type: "string" } }
      },
      render: (_args, value) => {
        const v = value;
        return [{ type: "text", text: typeof v.text === "string" ? v.text : "\uFF08\u7A7A\uFF09" }];
      }
    },
    async execute(args, exec) {
      refuseOrThrow("read", exec);
      const workspace = workspaceOf(exec);
      if (!workspace) throw new Error("memory_primary: \u65E0\u6CD5\u786E\u5B9A\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09");
      const set = args?.set === true;
      if (set) {
        \u8BBE\u4E3B\u5E93(workspace, dir);
        return { text: `\u4E3B\u5E93\u5DF2\u8BBE\u4E3A\u5F53\u524D\u5DE5\u4F5C\u533A\uFF1A${workspace}\uFF08\u5E93\u76EE\u5F55 ${dir}\uFF09` };
      }
      const p = \u8BFB\u4E3B\u5E93();
      if (!p) return { text: "\u8FD8\u6CA1\u767B\u8BB0\u4E3B\u5E93\uFF1A\u7B2C\u4E00\u4E2A\u6512\u5230 fact/lesson \u7684\u5DE5\u4F5C\u533A\u4F1A\u81EA\u52A8\u6210\u4E3A\u4E3B\u5E93\u3002" };
      return {
        text: `\u4E3B\u5E93\uFF1A${p.workspace}\uFF08\u5E93\u76EE\u5F55 ${p.dir}\uFF09` + (p.workspace === workspace ? "\n\u5F53\u524D\u5DE5\u4F5C\u533A\u5C31\u662F\u4E3B\u5E93\u3002" : `
\u5F53\u524D\u5DE5\u4F5C\u533A\u662F ${workspace}\uFF0C\u68C0\u7D22\u65F6\u4F1A\u53E0\u4E3B\u5E93\u7684\u6761\u76EE\u3002`)
      };
    }
  };
}

// src/tools/recall.ts
import { statSync as statSync9 } from "node:fs";
var \u4F1A\u8BDD\u7F13\u5B58 = null;
function recallTool() {
  return {
    name: "memory_recall",
    description: "\u7FFB\u8FD9\u4E00\u573A\u4F1A\u8BDD\u7684\u539F\u6587\uFF08\u4E0D\u662F\u8BB0\u5FC6\u5E93\uFF09\uFF1A\u7ED9\u51E0\u4E2A\u5173\u952E\u8BCD\uFF0C\u5728\u6700\u8FD1\u88AB\u5199\u8FC7\u7684\u4F1A\u8BDD\u65E5\u5FD7\u91CC\u627E\u547D\u4E2D\u53E5\uFF0C\u8FD4\u56DE\u5E26\u8F6E\u6B21\u7684\u77ED\u7247\u6BB5\uFF08\u547D\u4E2D\u53E5\u524D\u540E\u5404\u4E00\u53E5\uFF0C\u6700\u591A 3 \u6BB5\u3001\u603B\u957F\u4E0D\u8D85\u8FC7 800 \u5B57\uFF09\u3002\u4E0A\u4E0B\u6587\u88AB\u538B\u7F29\u6389\u3001\u60F3\u4E0D\u8D77\u5F53\u521D\u539F\u8BDD/\u7EC6\u8282\u65F6\u7528\u5B83\uFF1B\u8BB0\u5FC6\u5E93\u91CC\u7684\u5B58\u7684\u662F\u7ED3\u8BBA\uFF0C\u8FD9\u91CC\u662F\u9010\u5B57\u539F\u8BDD\u3002",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["query"],
      properties: {
        query: { type: "string", description: "\u8981\u627E\u7684\u8BCD\u6216\u77ED\u53E5\uFF08\u7528\u4F60\u8BB0\u5F97\u7684\u5B9E\u8BCD\uFF0C\u522B\u7528\u300C\u55EF\u300D\u300C\u8FD9\u6837\u300D\u8FD9\u7C7B\u7A7A\u8BCD\uFF09" },
        k: { type: "number", description: "\u8981\u51E0\u6BB5\uFF0C\u9ED8\u8BA4 3\uFF0C\u6700\u5927 5" }
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["found"],
        properties: {
          found: { type: "boolean" },
          segments: { type: "number" },
          chars: { type: "number" },
          file: { type: "string" },
          text: { type: "string" }
        }
      },
      render: (_args, value) => {
        const v = value;
        return [{ type: "text", text: typeof v.text === "string" ? v.text : "\uFF08\u7A7A\uFF09" }];
      }
    },
    async execute(args, exec) {
      refuseOrThrow("read", exec);
      const a = args ?? {};
      const query = typeof a.query === "string" ? a.query.trim() : "";
      if (!query) throw new Error("memory_recall: \u8981\u7ED9 query");
      const k = Math.max(1, Math.min(5, Number(a.k ?? 3) || 3));
      const \u6587\u4EF62 = \u627E\u6700\u8FD1\u7684\u4F1A\u8BDD();
      if (!\u6587\u4EF62) {
        return { found: false, segments: 0, chars: 0, text: "\u627E\u4E0D\u5230\u8FD9\u4E00\u573A\u4F1A\u8BDD\u7684\u65E5\u5FD7\u6587\u4EF6\uFF08sessions/*/*/session.v4.jsonl.zstd\uFF09\u3002" };
      }
      let \u952E = \u6587\u4EF62;
      try {
        const st = statSync9(\u6587\u4EF62);
        \u952E = `${\u6587\u4EF62}|${st.mtimeMs}|${st.size}`;
      } catch {
      }
      if (!\u4F1A\u8BDD\u7F13\u5B58 || \u4F1A\u8BDD\u7F13\u5B58.\u952E !== \u952E) {
        \u4F1A\u8BDD\u7F13\u5B58 = { \u952E, \u884C\u4EEC: \u62BD\u884C(\u89E3\u4F1A\u8BDD\u65E5\u5FD7(\u6587\u4EF62)) };
      }
      const \u547D\u4E2D = \u68C0\u7D22\u539F\u6587(\u4F1A\u8BDD\u7F13\u5B58.\u884C\u4EEC, query, k);
      if (!\u547D\u4E2D.length) {
        return { found: false, segments: 0, chars: 0, file: \u6587\u4EF62, text: `\u4F1A\u8BDD\u539F\u6587\u91CC\u6CA1\u627E\u5230\u300C${query}\u300D\u3002` };
      }
      const \u6587\u672C = \u6E32\u67D3\u539F\u6587(\u4F1A\u8BDD\u7F13\u5B58.\u884C\u4EEC, \u547D\u4E2D, 800);
      const \u5934 = `\u4F1A\u8BDD\u539F\u6587\uFF08\u5171 ${\u4F1A\u8BDD\u7F13\u5B58.\u884C\u4EEC.length} \u53E5\uFF0C\u547D\u4E2D ${\u547D\u4E2D.length} \u6BB5\uFF09\uFF1A`;
      return { found: true, segments: \u547D\u4E2D.length, chars: \u6587\u672C.length, file: \u6587\u4EF62, text: `${\u5934}
${\u6587\u672C}` };
    },
    presentCall() {
      return { card: "generic", title: "memory_recall", kind: "read" };
    }
  };
}

// src/tools/index.ts
function registerMemoryTools(register, dir = ".neko-memory") {
  register(rememberTool(dir));
  register(searchTool(dir));
  register(findSimilarTool(dir));
  register(readTool(dir));
  register(updateTool(dir));
  register(projectTool(dir));
  register(treeTool(dir));
  register(auditTool(dir));
  register(primaryTool(dir));
  register(dedupTool(dir));
  register(recallTool());
  register(homeTool());
}

// src/dream/sweep.ts
import { existsSync as existsSync11, readdirSync as readdirSync8, readFileSync as readFileSync12 } from "node:fs";
import { homedir as homedir7 } from "node:os";
import { join as join17 } from "node:path";

// src/dream/time.ts
function hourInTimeZone(timeZone, date = /* @__PURE__ */ new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hour12: false }).formatToParts(date);
    const h = parts.find((p) => p.type === "hour")?.value;
    if (h !== void 0) return parseInt(h, 10) % 24;
  } catch {
  }
  return date.getHours();
}
function minutesInTimeZone(timeZone, date = /* @__PURE__ */ new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "numeric", hour12: false }).formatToParts(date);
    const h = parseInt(parts.find((p) => p.type === "hour")?.value ?? "NaN", 10);
    const m = parseInt(parts.find((p) => p.type === "minute")?.value ?? "NaN", 10);
    if (!Number.isNaN(h) && !Number.isNaN(m)) return h % 24 * 60 + m;
  } catch {
  }
  const d = new Date(date);
  return d.getHours() * 60 + d.getMinutes();
}
function parseMinute(hhmm) {
  const mm = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm).trim());
  if (!mm) return null;
  const h = parseInt(mm[1], 10);
  const m = parseInt(mm[2], 10);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}
function isDreamSuppressed(cfg, date = /* @__PURE__ */ new Date()) {
  const m = minutesInTimeZone(cfg.timeZone, date);
  const lead = Math.max(0, Math.floor(cfg.suppressLeadMinutes));
  for (const w of cfg.suppressWindows) {
    const start = parseMinute(w.start);
    const end = parseMinute(w.end);
    if (start === null || end === null || start === end) continue;
    const from = (start - lead + 1440) % 1440;
    if (from === end) return true;
    if (from < end) {
      if (m >= from && m < end) return true;
    } else if (m >= from || m < end) {
      return true;
    }
  }
  return false;
}

// src/dream/sweep.ts
function readLastRouteFromSessionLog(sessionId) {
  if (!/^[A-Za-z0-9_-]+$/.test(sessionId)) return null;
  const home = process.env.DSH_HOME || join17(homedir7(), ".dsh");
  for (const rootName of ["sessions", "archived-sessions"]) {
    const root = join17(home, rootName);
    let projDirs;
    try {
      if (!existsSync11(root)) continue;
      projDirs = readdirSync8(root);
    } catch {
      continue;
    }
    for (const proj of projDirs) {
      for (const file of [join17(root, proj, sessionId, "session.v4.jsonl.zstd"), join17(root, proj, sessionId, "session.jsonl.zstd")]) {
        if (!existsSync11(file)) continue;
        try {
          const lines = decompressAllFrames(readFileSync12(file)).toString("utf8").split("\n");
          for (let i = lines.length - 1; i >= 0; i--) {
            const line = lines[i];
            if (!line.includes('"request/header"')) continue;
            let ev;
            try {
              ev = JSON.parse(line);
            } catch {
              continue;
            }
            const cfg = ev?.data?.header?.config;
            if (cfg !== void 0 && cfg !== null && typeof cfg.provider === "string" && cfg.provider.length > 0 && typeof cfg.model === "string" && cfg.model.length > 0) return { provider: cfg.provider, model: cfg.model };
          }
        } catch {
        }
      }
    }
  }
  return null;
}
function resolveResumeRoute(ctx, sessionId) {
  const fromLog = readLastRouteFromSessionLog(sessionId);
  if (fromLog !== null) return { ...fromLog, source: "session-log" };
  try {
    const svc2 = ctx.get?.("agentDefaultModel");
    const sel = typeof svc2?.currentSelection === "function" ? svc2.currentSelection() : null;
    if (sel !== null && sel !== void 0 && typeof sel.provider === "string" && sel.provider.length > 0 && typeof sel.model === "string" && sel.model.length > 0) return { provider: sel.provider, model: sel.model, source: "default-selection" };
  } catch {
  }
  return null;
}
var resumeInFlight = /* @__PURE__ */ new Set();
var RESUME_BACKOFF_MS = 6 * 36e5;
var resumeFailedAt = /* @__PURE__ */ new Map();
function resumeBackoffActive(sessionId) {
  const at = resumeFailedAt.get(sessionId);
  return at !== void 0 && Date.now() - at < RESUME_BACKOFF_MS;
}
function markResumeFailed(sessionId) {
  resumeFailedAt.set(sessionId, Date.now());
  if (resumeFailedAt.size <= 512) return;
  const now = Date.now();
  for (const [sid, at] of resumeFailedAt) {
    if (now - at >= RESUME_BACKOFF_MS) resumeFailedAt.delete(sid);
  }
}
function isSubagentAgent(agent) {
  const header = agent?.session?.header;
  if (header === void 0 || header === null) return false;
  if (header.origin === "subagent") return true;
  return typeof header.delegationDepth === "number" && header.delegationDepth > 0;
}
var autoDreamSkipWindows = /* @__PURE__ */ new Set();
var resumeShapeWarned = /* @__PURE__ */ new Set();
async function resumeAndDream(ctx, sessionId, workspace, dir, onDreamState, cfg) {
  const log = (msg) => dreamLog(workspace, dir, msg);
  const sid = shortSessionId(sessionId);
  if (resumeInFlight.has(sessionId)) return;
  if (resumeBackoffActive(sessionId)) return;
  resumeInFlight.add(sessionId);
  try {
    const sessionsSvc = ctx.get?.("sessionController");
    let agent;
    if (sessionsSvc !== void 0 && typeof sessionsSvc.resolveAgent === "function") {
      log(`check resume owner sid=${sid} via sessionController`);
      const resolved = await sessionsSvc.resolveAgent(sessionId);
      const r = resolved;
      if (r === null || typeof r !== "object" || !("agent" in r) && !("error" in r)) {
        if (!resumeShapeWarned.has(sessionId)) {
          resumeShapeWarned.add(sessionId);
          const keys = r !== null && typeof r === "object" ? Object.keys(r).join(",") : String(r);
          log(`check resume owner sid=${sid} \u672A\u8BC6\u522B\u7684 resolveAgent \u8FD4\u56DE\u5F62\u72B6\uFF08keys=${keys}\uFF09-> \u672C\u5468\u671F\u8DF3\u8FC7\uFF0C\u4E0D\u8BB0\u6C38\u4E45\u8DF3\u8FC7`);
        }
        return;
      }
      if ("error" in r) throw new Error(String(r.error?.message ?? "resolveAgent error"));
      agent = r.agent;
    } else {
      const agentsSvc = ctx.get?.("agents");
      if (agentsSvc === void 0 || typeof agentsSvc.resume !== "function") {
        log(`check agent-resume-unavailable sid=${sid} service=${agentsSvc ? "yes" : "no"}`);
        return;
      }
      const route = resolveResumeRoute(ctx, sessionId);
      if (route === null) log(`check resume no-route sid=${sid} -> resume without agentOptions (turn-failed \u515C\u5E95)`);
      else log(`check resume route sid=${sid} provider=${route.provider} model=${route.model} source=${route.source}`);
      const resumed = await agentsSvc.resume({
        resumeSessionId: sessionId,
        ...route === null ? {} : { agentOptions: { provider: route.provider, model: route.model } }
      });
      agent = resumed?.agent ?? resumed;
    }
    const header = agent?.session?.header;
    if (header === void 0 || header === null || typeof header.id !== "string" || header.id.length === 0) {
      autoDreamSkipWindows.add(sessionId);
      log(`check resume unusable-agent sid=${sid} -> skip`);
      return;
    }
    log(`check agent-resumed sid=${sid}`);
    if (isSubagentAgent(agent)) {
      autoDreamSkipWindows.add(sessionId);
      log(`check resume skip-subagent sid=${sid}`);
      return;
    }
    const db = getDb(workspace, dir);
    const w = db.getWindow(sessionId);
    if (!w || !windowNeedsDream(w)) return;
    if (Date.now() - w.last_event_time < cfg.idleMinutes * 6e4) return;
    if (db.getDreamLease(sessionId) !== null) return;
    startWindowDream(ctx, agent, workspace, dir, onDreamState, cfg.rulesReviewDays);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes("not found")) markResumeFailed(sessionId);
    log(`check agent-resume-failed sid=${sid} err=${msg}`);
  } finally {
    resumeInFlight.delete(sessionId);
  }
}
function dreamSweepOnce(ctx, cfg, dir, windowIndex2, onDreamState, workspaceDisabled) {
  const archived = /* @__PURE__ */ new Set();
  try {
    const reg = ctx.get?.("workspaceRegistry");
    for (const id of reg?.archivedSessionIds ?? []) archived.add(id);
  } catch {
  }
  for (const [sessionId, workspace] of windowIndex2) {
    if (archived.has(sessionId)) continue;
    if (workspaceDisabled?.(workspace) === true) continue;
    if (autoDreamSkipWindows.has(sessionId)) continue;
    const db = getDb(workspace, dir);
    if (db.isDreamSkipped(sessionId)) continue;
    const w = db.getWindow(sessionId);
    if (!w || !windowNeedsDream(w)) continue;
    const lease = db.getDreamLease(sessionId);
    dreamLog(workspace, dir, `check sid=${shortSessionId(sessionId)} active=${lease !== null} idle=${Math.round((Date.now() - w.last_event_time) / 1e3)}s`);
    if (lease !== null) {
      if (Date.now() - lease.progress_at > DREAM_LEASE_MS) {
        recoverInterruptedDream(db, sessionId, workspace, dir);
        const wAfter = db.getWindow(sessionId);
        onDreamState?.(sessionId, wAfter !== void 0 && wAfter.last_dream_time !== null ? "dreamed" : "active");
      }
      continue;
    }
    if (Date.now() - w.last_event_time < cfg.idleMinutes * 6e4) continue;
    const agentsSvc = typeof ctx.get === "function" ? ctx.get("agents") : void 0;
    const agent = liveAgents.get(sessionId) ?? (agentsSvc !== void 0 && typeof agentsSvc.get === "function" ? agentsSvc.get(sessionId) : void 0);
    if (!agent) {
      dreamLog(workspace, dir, `check agent-missing sid=${shortSessionId(sessionId)} -> try resume`);
      void resumeAndDream(ctx, sessionId, workspace, dir, onDreamState, cfg);
      continue;
    }
    if (isSubagentAgent(agent)) {
      autoDreamSkipWindows.add(sessionId);
      dreamLog(workspace, dir, `check skip-subagent sid=${shortSessionId(sessionId)}`);
      continue;
    }
    const started = startWindowDream(ctx, agent, workspace, dir, onDreamState, cfg.rulesReviewDays);
    if (started) return;
  }
}
function dreamSweepTick(ctx, cfg, dir, windowIndex2, onDreamState, workspaceDisabled) {
  try {
    const c = typeof cfg === "function" ? cfg() : cfg;
    if (c === void 0 || !c.enabled) return;
    if (isDreamSuppressed(c)) return;
    const gateWorkspaces = [...new Set(windowIndex2.values())].sort();
    if (gateWorkspaces.length === 0 || !getDb(gateWorkspaces[0], dir).claimCheckGate(6e4)) return;
    dreamSweepOnce(ctx, c, dir, windowIndex2, onDreamState, workspaceDisabled);
  } catch (error) {
    console.warn(`[neko-memory] dream sweep failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
function scheduleDream(ctx, cfg, dir = ".neko-memory", windowIndex2, onDreamState, workspaceDisabled) {
  const read = typeof cfg === "function" ? cfg : () => cfg;
  const checkMinutesOf = (c) => typeof c?.checkMinutes === "number" && Number.isFinite(c.checkMinutes) && c.checkMinutes >= 1 ? c.checkMinutes : 15;
  let timer;
  let stopped = false;
  let lastEnabled;
  const arm = (minutes) => {
    if (stopped) return;
    timer = setTimeout(tick, minutes * 6e4);
    if (typeof timer === "object" && timer !== null && typeof timer.unref === "function") timer.unref();
  };
  const tick = () => {
    let c;
    try {
      c = read();
      if (c !== void 0 && c.enabled !== lastEnabled) {
        lastEnabled = c.enabled;
        ctx.logger.info(`neko-memory: dream \u8C03\u5EA6\u5668${c.enabled ? "\u542F\u7528" : "\u505C\u7528"}\uFF08\u914D\u7F6E\u70ED\u751F\u6548\uFF0Cissue #26\uFF09`);
      }
      dreamSweepTick(ctx, c, dir, windowIndex2, onDreamState, workspaceDisabled);
    } finally {
      arm(checkMinutesOf(c));
    }
  };
  let initial;
  try {
    initial = read();
  } catch {
  }
  arm(checkMinutesOf(initial));
  return () => {
    stopped = true;
    if (timer !== void 0) clearTimeout(timer);
  };
}
var lastActivityAt = Date.now();
function noteActivity() {
  lastActivityAt = Date.now();
}

// src/dream/run.ts
var DREAM_LEASE_MS = 30 * 6e4;
var DREAM_MAX_ATTEMPTS = 3;
var liveAgents = /* @__PURE__ */ new Map();
function registerLiveAgent(agent) {
  const id = agent.session?.header?.id;
  if (typeof id === "string" && id.length > 0) liveAgents.set(id, agent);
}
function newDreamOwner() {
  return `${process.pid}:${Math.random().toString(36).slice(2, 10)}`;
}
var DREAM_RETRIGGER_COOLDOWN_MS = 6 * 36e5;
function windowNeedsDream(w, now = Date.now()) {
  if (now - w.last_event_time > 24 * 36e5) return false;
  const lastDream = w.last_dream_time ?? 0;
  if (lastDream >= w.last_event_time) return false;
  if (lastDream > 0 && now - lastDream < DREAM_RETRIGGER_COOLDOWN_MS) return false;
  return true;
}
function safeSteer(agent, msg, workspace, dir, tag) {
  const steer = agent?.steer;
  if (typeof steer !== "function") return false;
  try {
    steer.call(agent, msg);
    return true;
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    dreamLog(workspace, dir, `${tag} steer-failed err=${text}`);
    console.warn(`[neko-memory] ${tag}: agent.steer failed, dream skipped (${text})`);
    return false;
  }
}
function sendMemoryTurn(agent, msg, workspace, dir, tag) {
  const followup = agent?.followup;
  if (typeof followup !== "function") return safeSteer(agent, msg, workspace, dir, tag);
  try {
    followup.call(agent, msg);
    return true;
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    dreamLog(workspace, dir, `${tag} followup-failed err=${text}`);
    console.warn(`[neko-memory] ${tag}: agent.followup failed, memory task skipped (${text})`);
    return false;
  }
}
var DREAM_HEARTBEAT_MS = 6e4;
var HEARTBEAT_MAX_MS = 6 * 36e5;
var dreamHeartbeats = /* @__PURE__ */ new Map();
function armDreamHeartbeat(sessionId, workspace, dir) {
  if (dreamHeartbeats.has(sessionId)) return;
  const startedAt = Date.now();
  const timer = setInterval(() => {
    const hb = dreamHeartbeats.get(sessionId);
    if (hb === void 0) return;
    try {
      if (Date.now() - hb.startedAt > HEARTBEAT_MAX_MS || !getDb(workspace, dir).touchDreamLease(sessionId)) {
        stopDreamHeartbeat(sessionId);
      }
    } catch {
      stopDreamHeartbeat(sessionId);
    }
  }, DREAM_HEARTBEAT_MS);
  if (typeof timer === "object" && timer !== null && typeof timer.unref === "function") timer.unref();
  dreamHeartbeats.set(sessionId, { timer, startedAt });
}
function stopDreamHeartbeat(sessionId) {
  const hb = dreamHeartbeats.get(sessionId);
  if (hb === void 0) return;
  dreamHeartbeats.delete(sessionId);
  clearInterval(hb.timer);
}
function disposeDreamHeartbeats() {
  for (const sid of [...dreamHeartbeats.keys()]) stopDreamHeartbeat(sid);
}
function startWindowDream(ctx, agent, workspace, dir = ".neko-memory", onDreamState, rulesReviewDays = DEFAULT_RULES_REVIEW_DAYS) {
  const sessionId = agent.session?.header?.id;
  if (!sessionId) return false;
  const db = getDb(workspace, dir);
  try {
    const n = \u5F52\u6863\u8FC7\u671F(db);
    if (n > 0) dreamLog(workspace, dir, `archive-stale n=${n}`);
  } catch {
  }
  const rounds = collectDreamRounds(db, sessionId, workspace, dir, rulesReviewDays);
  if (rounds.length === 0) {
    db.finishDream(sessionId, Date.now());
    dreamLog(workspace, dir, `dream skip-empty sid=${shortSessionId(sessionId)}`);
    onDreamState?.(sessionId, "dreamed");
    return false;
  }
  const win = db.getWindow(sessionId);
  const T6 = win && win.last_event_time > 0 ? win.last_event_time : Date.now();
  if (!db.claimDream(sessionId, newDreamOwner(), T6, DREAM_LEASE_MS)) return false;
  db.setDreamMeta(`dreamplan:${sessionId}`, JSON.stringify(rounds));
  onDreamState?.(sessionId, "dreaming");
  const msg = buildDreamMessage(db, sessionId, T6, rounds, 0);
  if (!sendMemoryTurn(agent, msg, workspace, dir, `dream start sid=${shortSessionId(sessionId)}`)) {
    db.releaseDream(sessionId);
    return false;
  }
  armDreamHeartbeat(sessionId, workspace, dir);
  dreamLog(workspace, dir, `dream start pid=${process.pid} session=${shortSessionId(sessionId)} rounds=${rounds.length} T=${T6}`);
  return true;
}
function advanceDream(agent, dir = ".neko-memory", onDreamState, rulesReviewDays = DEFAULT_RULES_REVIEW_DAYS) {
  const sessionId = agent?.session?.header?.id;
  const ws = agent?.session?.header?.cwd;
  if (typeof sessionId !== "string" || typeof ws !== "string" || ws.length === 0) return;
  const db = getDb(ws, dir);
  const lease = db.getDreamLease(sessionId);
  if (lease === null) return;
  if (Date.now() - lease.progress_at > DREAM_LEASE_MS) {
    recoverInterruptedDream(db, sessionId, ws, dir);
    dreamLog(ws, dir, `advanceDream expired-recover sid=${shortSessionId(sessionId)}`);
    const wAfter = db.getWindow(sessionId);
    onDreamState?.(sessionId, wAfter !== void 0 && wAfter.last_dream_time !== null ? "dreamed" : "active");
    return;
  }
  const storedPlan = db.getDreamMeta(`dreamplan:${sessionId}`);
  const rounds = storedPlan !== void 0 ? JSON.parse(storedPlan) : collectDreamRounds(db, sessionId, ws, dir, rulesReviewDays);
  const nextIdx = lease.group_idx + 1;
  if (nextIdx < rounds.length) {
    if (db.advanceDreamLease(sessionId, lease.group_idx, DREAM_LEASE_MS)) {
      armDreamHeartbeat(sessionId, ws, dir);
      const msg = buildDreamMessage(db, sessionId, lease.T, rounds, nextIdx);
      const tag = `dream group ${nextIdx + 1}/${rounds.length}`;
      if (safeSteer(agent, msg, ws, dir, tag)) dreamLog(ws, dir, `${tag} steered`);
    }
    return;
  }
  finalizeDream(db, sessionId, ws, dir, lease.T, "done", rounds.length, onDreamState);
}
function finalizeDream(db, sessionId, workspace, dir, T6, reason, groupsCount, onDreamState) {
  stopDreamHeartbeat(sessionId);
  try {
    const stamped = db.stampDream(sessionId, T6);
    db.finishDream(sessionId, Date.now());
    db.logDream(
      `window dream ${reason}: ${shortSessionId(sessionId)} groups=${groupsCount} stamped=${stamped} T=${new Date(T6).toISOString()}`,
      { before: void 0, after: void 0 }
    );
    dreamLog(workspace, dir, `dream ${reason} session=${shortSessionId(sessionId)} groups=${groupsCount} stamped=${stamped}`);
    onDreamState?.(sessionId, "dreamed");
  } catch (e) {
    dreamLog(workspace, dir, `dream ${reason} finish error: ${String(e)}`);
  }
}
function abortDream(agent, dir = ".neko-memory", onDreamState) {
  const sessionId = agent?.session?.header?.id;
  const ws = agent?.session?.header?.cwd;
  if (typeof sessionId !== "string" || typeof ws !== "string" || ws.length === 0) return;
  const db = getDb(ws, dir);
  const lease = db.getDreamLease(sessionId);
  if (lease === null) return;
  finalizeDream(db, sessionId, ws, dir, lease.T, "aborted", lease.group_idx + 1, onDreamState);
}
function dreamTool(ctx, dir = ".neko-memory", onDreamState, rulesReviewDays = DEFAULT_RULES_REVIEW_DAYS, workspaceDisabled) {
  return {
    name: "memory_dream",
    description: keyedValue("tools", "memory_dream.description"),
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {}
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["ok"],
        properties: {
          ok: { type: "boolean" },
          note: { type: "string" }
        }
      },
      render: (_args, value) => {
        const v = value;
        return [{ type: "text", text: v.ok ? `\u{1F9E0} dream \u5DF2\u5B89\u6392\u3002${String(v.note ?? "")}` : `dream \u672A\u542F\u52A8\uFF1A${String(v.note ?? "")}` }];
      }
    },
    async execute(_args, exec) {
      const workspace = workspaceOf(exec);
      if (!workspace) throw new Error("memory_dream: \u65E0\u6CD5\u786E\u5B9A\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09");
      if (!exec.agent) throw new Error("memory_dream: \u65E0\u6CD5\u786E\u5B9A\u5F53\u524D agent");
      if (isSubagentAgent(exec.agent)) {
        return { ok: false, note: "\u5F53\u524D\u662F\u5B50\u4EE3\u7406\u4F1A\u8BDD\uFF0C\u6CA1\u6709\u72EC\u7ACB\u7684\u8BB0\u5FC6\u7A97\u53E3\uFF1B\u8BB0\u5FC6\u6574\u7406\u5F52\u7236\u7A97\u53E3\u8D1F\u8D23\uFF0C\u65E0\u9700\uFF08\u4E5F\u4E0D\u80FD\uFF09\u5728\u6B64\u89E6\u53D1 dream\u3002" };
      }
      if (workspaceDisabled?.(workspace) === true) return { ok: false, note: "\u8BE5\u5DE5\u4F5C\u533A\u5DF2\u505C\u7528\u8BB0\u5FC6\uFF08disabledWorkspaces \u540D\u5355\uFF09\uFF1Adream \u4E0D\u53EF\u7528\u3002" };
      const rrd = typeof rulesReviewDays === "function" ? rulesReviewDays() : rulesReviewDays;
      const ok = startWindowDream(ctx, exec.agent, workspace, dir, onDreamState, rrd);
      if (ok) return { ok, note: "\u6574\u7406\u4EFB\u52A1\u5DF2\u5728\u540E\u53F0\u542F\u52A8\uFF0C\u4F1A\u8BDD\u6D41\u4E2D\u7684\u4EFB\u52A1\u6C14\u6CE1\u4F1A\u663E\u793A\u8FDB\u5EA6\u4E0E\u5B8C\u6210\u72B6\u6001\u3002" };
      const sessionId = exec.agent.session?.header?.id;
      const lease = typeof sessionId === "string" ? getDb(workspace, dir).getDreamLease(sessionId) : null;
      return {
        ok,
        note: lease !== null ? "\u672C\u7A97\u53E3\u5DF2\u6709 dream \u4EFB\u52A1\u5728\u8FDB\u884C\u4E2D\uFF08\u6216\u5F85\u8865\u6536\u5C3E\uFF09\u3002" : "\u672C\u7A97\u53E3\u6CA1\u6709\u9700\u8981\u6574\u7406\u7684\u8BB0\u5FC6\u3002"
      };
    },
    presentCall() {
      return { card: "generic", title: "memory_dream: \u6574\u7406\u672C\u7A97\u53E3\u8BB0\u5FC6", kind: "write" };
    }
  };
}
function dreamCommandDefinition(ctx, dir = ".neko-memory", onDreamState, rulesReviewDays = DEFAULT_RULES_REVIEW_DAYS, workspaceDisabled) {
  return {
    name: "dream",
    description: "\u624B\u52A8\u5524\u8D77\u4E00\u6B21\u8BB0\u5FC6\u6574\u7406\uFF08dream\uFF09\uFF1A\u9010\u8F6E\u56DE\u987E\u672C\u7A97\u53E3\u5EFA\u7ACB/\u63D0\u53D6\u8FC7\u7684\u8DE8\u4F1A\u8BDD\u8BB0\u5FC6\u5E76\u5C01\u5B58\u3002\u4E0E memory_dream \u5DE5\u5177\u76F8\u540C\uFF0C\u624B\u52A8\u89E6\u53D1\u4E0D\u53D7\u5CF0\u65F6\u6291\u5236\u3002",
    handler(invocation) {
      const agent = invocation?.agent;
      if (!agent) return { kind: "error", text: "/dream \u65E0\u6CD5\u786E\u5B9A\u5F53\u524D\u7A97\u53E3\u7684\u4F1A\u8BDD\u3002" };
      const header = agent.session?.header;
      if (header?.origin === "subagent") {
        return { kind: "error", text: "/dream \u53EA\u80FD\u5728\u4E3B\u4F1A\u8BDD\u4F7F\u7528\uFF1A\u5B50\u4EE3\u7406\u6CA1\u6709\u72EC\u7ACB\u7684\u8BB0\u5FC6\u7A97\u53E3\u3002" };
      }
      const workspace = typeof header?.cwd === "string" && header.cwd.length > 0 ? header.cwd : null;
      if (workspace === null) {
        return { kind: "error", text: "/dream \u65E0\u6CD5\u786E\u5B9A\u5F53\u524D\u7A97\u53E3\u7684\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09\u3002" };
      }
      if (typeof header?.id !== "string" || header.id.length === 0) {
        return { kind: "error", text: "/dream \u65E0\u6CD5\u786E\u5B9A\u5F53\u524D\u7A97\u53E3\u7684\u4F1A\u8BDD id\u3002" };
      }
      if (workspaceDisabled?.(workspace) === true) {
        return { kind: "error", text: "\u8BE5\u5DE5\u4F5C\u533A\u5DF2\u505C\u7528\u8BB0\u5FC6\uFF08disabledWorkspaces \u540D\u5355\uFF09\uFF1A/dream \u4E0D\u53EF\u7528\u3002" };
      }
      const rrd = typeof rulesReviewDays === "function" ? rulesReviewDays() : rulesReviewDays;
      const ok = startWindowDream(ctx, agent, workspace, dir, onDreamState, rrd);
      if (ok) return { kind: "success", text: "\u{1F9E0} dream \u5DF2\u89E6\u53D1\uFF1A\u6574\u7406\u4EFB\u52A1\u5DF2\u5728\u540E\u53F0\u8FD0\u884C\uFF0C\u4F1A\u8BDD\u6D41\u4E2D\u7684\u4EFB\u52A1\u6C14\u6CE1\u4F1A\u663E\u793A\u8FDB\u5EA6\u4E0E\u5B8C\u6210\u72B6\u6001\u3002" };
      const lease = getDb(workspace, dir).getDreamLease(header.id);
      return lease !== null ? { kind: "error", text: "\u672C\u7A97\u53E3\u5DF2\u6709 dream \u4EFB\u52A1\u5728\u8FDB\u884C\u4E2D\uFF08\u6216\u5F85\u8865\u6536\u5C3E\uFF09\uFF0C\u672A\u91CD\u590D\u542F\u52A8\u3002" } : { kind: "error", text: "\u672C\u7A97\u53E3\u6CA1\u6709\u9700\u8981\u6574\u7406\u7684\u8BB0\u5FC6\uFF08\u672C\u7A97\u53E3\u5EFA\u7ACB/\u63D0\u53D6\u8FC7\u7684\u8BB0\u5FC6\u4E3A\u7A7A\uFF09\u3002" };
    }
  };
}
function recoverInterruptedDream(db, sessionId, workspace, dir = ".neko-memory") {
  const lease = db.getDreamLease(sessionId);
  const w = db.getWindow(sessionId);
  const T6 = lease ? lease.T : w && w.last_event_time > 0 ? w.last_event_time : Date.now();
  const progressed = lease !== null && lease.group_idx > 0;
  if (!progressed) {
    const fails = db.recordDreamFailure(sessionId, T6);
    if (fails < DREAM_MAX_ATTEMPTS) {
      db.releaseDream(sessionId);
      dreamLog(workspace, dir, `dream recovered zero-progress session=${shortSessionId(sessionId)} fails=${fails}/${DREAM_MAX_ATTEMPTS} -> released (retry next sweep)`);
      return 0;
    }
    dreamLog(workspace, dir, `dream recovered zero-progress session=${shortSessionId(sessionId)} fails=${fails} -> sealed (cap reached)`);
    console.warn(`[neko-memory] dream \u8FDE\u7EED\u5931\u8D25 ${fails} \u6B21\u540E\u4E2D\u65AD\uFF08\u7A97\u53E3 ${shortSessionId(sessionId)}\uFF09\uFF0C\u6309\u5C01\u5B58\u6536\u5C3E\u4E0D\u518D\u81EA\u52A8\u91CD\u8BD5\uFF1B\u8BE5\u7A97\u53E3\u6B63\u5E38\u5BF9\u8BDD\u4EA7\u751F\u65B0\u6D3B\u52A8\u540E\u53EF\u91CD\u65B0\u81EA\u52A8\u6574\u7406\uFF0C\u6216\u624B\u52A8 /dream`);
  }
  const stamped = db.stampDream(sessionId, T6);
  db.finishDream(sessionId, Date.now());
  db.logDream(
    `window dream recovered (interrupted): ${shortSessionId(sessionId)} stamped=${stamped} T=${new Date(T6).toISOString()}`,
    { before: void 0, after: void 0 }
  );
  dreamLog(workspace, dir, `dream recovered session=${shortSessionId(sessionId)} stamped=${stamped}`);
  return stamped;
}
function handleMemoryTurnFailure(db, sessionId, workspace, dir = ".neko-memory") {
  stopDreamHeartbeat(sessionId);
  const lease = db.getDreamLease(sessionId);
  if (lease === null) return "none";
  const fails = db.recordDreamFailure(sessionId, lease.T);
  if (fails >= DREAM_MAX_ATTEMPTS) {
    const stamped = db.stampDream(sessionId, lease.T);
    db.finishDream(sessionId, Date.now());
    dreamLog(workspace, dir, `dream turn-failed cap sid=${shortSessionId(sessionId)} fails=${fails} -> sealed (stamped=${stamped})`);
    console.warn(`[neko-memory] dream \u8F6E\u8FDE\u7EED\u5931\u8D25 ${fails} \u6B21\uFF08\u7A97\u53E3 ${shortSessionId(sessionId)}\uFF09\uFF0C\u5DF2\u5C01\u5B58\u4E0D\u518D\u81EA\u52A8\u91CD\u8BD5\uFF1B\u8BE6\u89C1 dream-debug.log`);
    return "sealed";
  }
  db.releaseDream(sessionId);
  dreamLog(workspace, dir, `dream turn-failed sid=${shortSessionId(sessionId)} fails=${fails}/${DREAM_MAX_ATTEMPTS} -> released (retry next sweep)`);
  return "released";
}

// src/migrate.ts
import { existsSync as existsSync12, readFileSync as readFileSync13, renameSync as renameSync8 } from "node:fs";
import { join as join18 } from "node:path";
var CATEGORY_TO_LEVEL = {
  fact: { level: "fact" },
  mistake: { level: "lesson", corrected: 1 },
  preference: { level: "user" },
  user_said: { level: "project" },
  lesson: { level: "lesson" },
  detail: { level: "project" }
};
var PROJECT_HINTS = [
  [/femwa|femo|femgen|fe4m/i, "femo"],
  // 匹配词保留 femwa/femGen（老 PROJECT.md 里的写法），输出名统一 femo
  [/neko-eyes|猫眼/i, "neko-eyes"],
  [/neko-memory|memory-neko/i, "neko-memory"],
  [/dsh-neko|dsh 本体|3080|3081|known-event|agentPreset|apiproxy/i, "dsh"]
];
function guessProject(content) {
  for (const [re, name2] of PROJECT_HINTS) {
    if (re.test(content)) return name2;
  }
  return "dsh";
}
function routeDetail(content) {
  return /路径|仓库|端口|目录|结构|junction|文件|package\.json|\.dsh|node_modules|http|127\.0\.0\.1|api|ctx\.|插件|引擎|路由/i.test(
    content
  ) ? "project" : "fact";
}
function routeUserSaid(content) {
  return /纠正|教训|错了|错了|改口|拍板|确认/i.test(content) ? { level: "lesson", corrected: 1 } : { level: "project" };
}
function routeCategory(cat, content) {
  switch (cat) {
    case "detail":
      return { level: routeDetail(content) };
    case "user_said":
      return routeUserSaid(content);
    default:
      return CATEGORY_TO_LEVEL[cat] ?? { level: "fact" };
  }
}
function parseLegacy(text) {
  const core = [];
  const entries = [];
  let current = null;
  const lines = text.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trimEnd();
    const sec = line.match(/^##\s+.+\(([a-z_]+)\)\s*$/);
    if (sec) {
      current = sec[1];
      continue;
    }
    if (line.startsWith("- ")) {
      const content = line.slice(2).trim();
      if (!content) continue;
      if (current) entries.push({ category: current, content });
      else core.push(content);
      continue;
    }
    if (!current) {
      const t = line.trim();
      if (t && !t.startsWith("#") && !t.startsWith(">") && !t.startsWith("=====")) core.push(t);
    }
  }
  return { core, entries };
}
function splitCoreLine(line) {
  return /ai|模型|我应该|作为|身份|自我|soul/i.test(line) ? "soul" : "user";
}
function migrateLegacy(db, workspace, dir = ".neko-memory") {
  const projectFile = join18(workspace, dir, "PROJECT.md");
  if (!db.isFresh() || !existsSync12(projectFile)) return null;
  const text = readFileSync13(projectFile, "utf8");
  const { core, entries } = parseLegacy(text);
  let imported = 0;
  const now = Date.now();
  for (const line of core) {
    const level = splitCoreLine(line);
    db.insert({ level, content: line, importance: 3, source_session: "migration", created_at: now });
    imported++;
  }
  for (const { category, content } of entries) {
    const routed = routeCategory(category, content);
    const level = routed.level;
    const project = level === "project" || level === "fact" || level === "lesson" ? guessProject(content) : null;
    db.insert({
      level,
      content,
      importance: 1,
      corrected: routed.corrected ?? 0,
      project,
      source_session: "migration",
      created_at: now
    });
    imported++;
  }
  try {
    renameSync8(projectFile, projectFile + ".imported");
  } catch {
  }
  return imported;
}

// src/reflect.ts
var REFLECT_MARKER = "[neko-memory-reflect]";
function scanTurn(events) {
  let startIdx = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e?.type === "turn/start") {
      startIdx = i;
      break;
    }
  }
  let sawToolCall = false;
  let lastToolName;
  let sawReflect = false;
  const texts = [];
  for (let i = startIdx; i < events.length; i++) {
    const e = events[i];
    if (e?.type === "user/message") {
      const src = e.data?.source;
      const msgText = (e.data?.content ?? []).filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text ?? "").join(" ");
      if (isNekoSource(src) && msgText.includes(REFLECT_MARKER)) {
        sawReflect = true;
      } else {
        for (const b of e.data?.content ?? []) if (b.type === "text" && b.text) texts.push(b.text);
      }
    } else if (e?.type === "assistant/message") {
      for (const block of e.data?.message?.content ?? []) {
        if (block.type === "tool-call") {
          sawToolCall = true;
          lastToolName = block.name;
        } else if (block.type === "text" && block.text) {
          texts.push(block.text);
        }
      }
    }
  }
  return { sawToolCall, lastToolName, sawReflect, turnText: texts.join("\n").slice(-2e3) };
}
function consecutiveToolSteps(events) {
  let startIdx = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].type === "turn/start") {
      startIdx = i;
      break;
    }
  }
  let best = 0;
  let cur = 0;
  for (let i = startIdx; i < events.length; i++) {
    const e = events[i];
    if (e?.type !== "assistant/message") continue;
    for (const b of e.data?.message?.content ?? []) {
      if (b.type !== "tool-call" || typeof b.name !== "string") continue;
      if (b.name.startsWith("memory_")) cur = 0;
      else {
        cur++;
        if (cur > best) best = cur;
      }
    }
  }
  return best;
}
function buildReflectMessage(workspace, turnText, dir = ".neko-memory") {
  const db = getDb(workspace, dir);
  const prompt = resolveSlotText("reflect", { projectList: projectNamesText(db.listProjectNames()) });
  const text = `${REFLECT_MARKER} ${prompt}`;
  return createUserMessage({ content: [{ type: "text", text }], source: PLUGIN_SOURCE });
}
function projectNamesText(projectNames) {
  return projectNames.length > 0 ? projectNames.join(" / ") : keyedValue("labels", "reflect.noProjects");
}

// src/auth-gate.ts
function connectionAuthOf(ctx) {
  let connection;
  try {
    connection = ctx.connection;
  } catch {
    connection = void 0;
  }
  if ((connection === void 0 || connection.requestRejection === void 0) && typeof ctx.get === "function") {
    try {
      connection = ctx.get("connection");
    } catch {
      connection = void 0;
    }
  }
  return connection;
}
function fenceHeader(headers, name2) {
  if (headers === void 0 || headers === null || typeof headers !== "object") return void 0;
  const h = headers;
  const getter = h.get;
  if (typeof getter === "function") {
    try {
      const v = h.get(name2);
      if (typeof v === "string") return v;
    } catch {
    }
  }
  const value = h[name2];
  if (typeof value === "string") return value;
  const lower = h[name2.toLowerCase()];
  return typeof lower === "string" ? lower : void 0;
}
function parseAuthority(authority) {
  try {
    const url = new URL(`http://${authority}`);
    return { hostname: url.hostname, host: url.host, port: url.port };
  } catch {
    return void 0;
  }
}
function isLoopbackHostname(hostname) {
  if (hostname === "localhost" || hostname === "[::1]") return true;
  const parts = hostname.split(".");
  return parts.length === 4 && parts[0] === "127" && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}
function canonicalAuthority(entry, entryUrl) {
  const port = entryUrl.port !== "" ? entryUrl.port : new URL(`https://${entry}`).port;
  return port === "" ? entryUrl.hostname : `${entryUrl.hostname}:${port}`;
}
function isTrustedAuthority(hostUrl, trustedHosts) {
  return trustedHosts.some((entry) => {
    const entryUrl = parseAuthority(entry);
    if (entryUrl === void 0) return false;
    return canonicalAuthority(entry, entryUrl) === entryUrl.hostname ? entryUrl.hostname === hostUrl.hostname : entryUrl.host === hostUrl.host;
  });
}
function legacyHostFence(req, trustedHosts) {
  const host = fenceHeader(req?.headers, "host");
  if (host === void 0) return false;
  const hostUrl = parseAuthority(host);
  if (hostUrl === void 0) return false;
  if (!isLoopbackHostname(hostUrl.hostname) && !isTrustedAuthority(hostUrl, trustedHosts)) return false;
  if (fenceHeader(req?.headers, "sec-fetch-site") === "cross-site") return false;
  const origin = fenceHeader(req?.headers, "origin");
  if (origin === void 0) return true;
  try {
    return new URL(origin).host === hostUrl.host;
  } catch {
    return false;
  }
}
function authGate(connection, handler) {
  return (req, res) => {
    const reject = connection?.requestRejection;
    if (typeof reject === "function") {
      const rejection = reject.call(connection, req);
      if (rejection !== void 0) {
        res.writeHead(rejection, { "content-type": "text/plain; charset=utf-8" });
        res.end(rejection === 401 ? "unauthorized" : "forbidden");
        return;
      }
      handler(req, res);
      return;
    }
    if (connection !== void 0) {
      if (!legacyHostFence(req, connection.trustedHosts ?? [])) {
        res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
        res.end("forbidden");
        return;
      }
      handler(req, res);
      return;
    }
    res.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
    res.end("neko-memory: authentication service unavailable");
  };
}

// src/dream-signal.ts
import { existsSync as existsSync13 } from "node:fs";
function headerOf(s) {
  const h = s.header;
  if (h !== null && typeof h === "object") {
    return { id: typeof h.id === "string" ? h.id : "", cwd: typeof h.cwd === "string" && h.cwd.length > 0 ? h.cwd : void 0 };
  }
  return { id: typeof s.id === "string" ? s.id : "", cwd: typeof s.cwd === "string" && s.cwd.length > 0 ? s.cwd : void 0 };
}
function collectDreamStates(sessions, dir = ".neko-memory") {
  const dreamed = [];
  const dreaming = [];
  const opened = /* @__PURE__ */ new Set();
  for (const s of sessions) {
    const { cwd } = headerOf(s);
    if (typeof cwd !== "string" || cwd.length === 0 || opened.has(cwd)) continue;
    opened.add(cwd);
    if (!existsSync13(memoryDbPath(cwd, dir))) continue;
    try {
      const db = getDb(cwd, dir);
      for (const w of db.listWindows()) {
        const lease = db.getDreamLease(w.session_id);
        if (lease !== null && Date.now() - lease.progress_at <= DREAM_LEASE_MS) {
          dreaming.push(w.session_id);
        } else if (w.last_dream_time !== null && (w.last_event_time ?? 0) <= w.last_dream_time) {
          dreamed.push(w.session_id);
        }
      }
    } catch {
    }
  }
  return { dreamed, dreaming };
}
var DreamStateBroadcast = class {
  clients = /* @__PURE__ */ new Set();
  /**
   * SSE 连接入口（路由 handler）：应答 200 text/event-stream 并挂起连接。
   * 连接关闭（客户端断开/服务端 res.end）时自动从集合移除。
   */
  handle(_req, res) {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
      "x-accel-buffering": "no"
    });
    res.write(": connected\n\n");
    this.clients.add(res);
    const drop = () => {
      this.clients.delete(res);
    };
    res.on("close", drop);
  }
  /**
   * 广播一个状态变化事件：'dreamed'=整理完成加月亮、'dreaming'=dream 开始呼吸灯、
   * 'active'=有新活动去月亮、'skip'/'unskip'=用户切换跳过自动 dream 标记
   * （v0.16.0；dream-icon 端按未知状态幂等忽略，dream-skip 端据此同步本地集合）。
   */
  broadcast(sessionId, state) {
    this.write(sessionId, state);
  }
  /**
   * 广播一次门控变化（issue #38：state='scope' + field/value 明细）。
   * dream 档变化时 host 会同时广播旧 'skip'/'unskip'（dream-icon 旧通道兼容），
   * inject/write 档只有 scope 事件——面板与行图标的新变体消费它。
   */
  broadcastScope(sessionId, field, value) {
    this.write(sessionId, "scope", { field, value });
  }
  write(sessionId, state, detail) {
    const data = JSON.stringify(detail === void 0 ? { sessionId, state } : { sessionId, state, ...detail });
    for (const res of this.clients) {
      try {
        res.write(`event: dream
id: ${Date.now()}
data: ${data}

`);
      } catch {
        this.clients.delete(res);
      }
    }
  }
  /** 关闭全部连接（插件卸载时调用）。 */
  dispose() {
    for (const res of this.clients) {
      try {
        res.end();
      } catch {
      }
    }
    this.clients.clear();
  }
};

// src/core/messages.ts
var META_SECTION_NAME2 = "__meta__";
function encodeMetaSection(meta) {
  return { name: META_SECTION_NAME2, text: JSON.stringify(meta) };
}
function createMemorySnapshotMessage(text, meta) {
  return createUserMessage({
    content: [{ type: "text", text }],
    source: {
      ...PLUGIN_SOURCE,
      form: "snapshot",
      sections: [encodeMetaSection(meta), { name: "\u957F\u671F\u8BB0\u5FC6", text }]
    }
  });
}
function createMemoryNoticeMessage(text) {
  return createUserMessage({
    content: [{ type: "text", text }],
    source: {
      ...PLUGIN_SOURCE,
      form: "notice",
      summary: boundContextSummary(text.replace(/\s+/g, " ").trim())
    }
  });
}
function getMemoryGuide() {
  return resolveSlotText("system-guide");
}

// src/core/config.ts
import z2 from "@deepseek-ai/schemastery";
function homeDirPresetsDefault() {
  try {
    return homeDirPresets();
  } catch {
    return {};
  }
}
var config = z2.object({
  /** 总开关：false 时注入、反思、工具全部停用。 */
  enabled: z2.boolean().default(true),
  /** 记忆目录（相对工作区）。 */
  projectDir: z2.string().default(".neko-memory"),
  /** 全局目录（实例级数据家：日志/window-index/prompts 覆盖层/migrate 状态）。
   *  'default'=平台用户主目录 | 'dsh-storage'=<DSH home>/storages/neko-memory |
   *  'plugin-root'=<插件根>/storage | 绝对路径=自定义。''/缺省=默认。
   *  变更即自动迁移旧目录内容（同盘移动/跨盘复制，旧目录绝不自动删）。 */
  homeDir: z2.string().required(false),
  /** homeDirPresets（只读 meta，非配置）：三个全局目录预设的实际落点，设置页
   *  radio 旁显示。0.1.7 的 base 视图 = 宿主 resolveConfig(inherited) 后按 schema
   *  键投影——不在 schema 声明的键宿主永远剥掉，cordis.patch.yml 通道也走不通
   * （patch config 会撞设置写入的全等比对死锁，2026-09-25 实证），所以只能住进
   *  schema 默认值，由官方深填机带进 base/value 两视图。默认值在 schema 构建时
   *  取一次：预设落点因机器/安装位置而异、进程内不变（热切换只改 active，不改
   *  预设定义）。不进 CONFIG_DEFAULTS——「恢复默认」绝不能把它当字段写进 user 层；
   *  它也不是设置页 FieldSpec，页面与 resolveConfig 都不读它。 */
  homeDirPresets: z2.dict(z2.string()).default(homeDirPresetsDefault()),
  /** 关键词命中条数上限（fact/lesson/rules/topic 短条目，每条用户消息命中注入）。 */
  hitTopK: z2.number().min(0).max(10).default(3),
  /** 导引标题截断长度。 */
  titleMax: z2.number().min(10).max(200).default(40),
  /** 是否在 ReAct 任务结束后自动注入反思。 */
  reflect: z2.boolean().default(true),
  /** 单任务内连续工具 step 达到该值才在结束时触发反思（用户拍板：react ≥7 轮）。 */
  reflectTurns: z2.number().min(1).max(50).default(7),
  /** 首次打开库时自动迁移旧 PROJECT.md。 */
  autoMigrate: z2.boolean().default(true),
  /** prompt 语言（prompts/<lang>/ 语言包目录名）：决定注入/反思/dream 文案、工具
   *  描述与 BM25 分词的语言。**首次使用建议显式配置**——记忆条目语言必须与 BM25
   *  关键词语言一致，否则检索匹配率崩（详见 README）。zh=内置默认；en 等社区语言包
   *  放 lib/prompts/（随包）或 homedir/.neko-memory/prompts/（实例覆盖，可只覆盖部分槽位）。
   *  不设置（undefined）：运行时按 zh 跑，且插件生效后的第一条真实用户消息会注入
   *  「首次设置」引导任务（AI 判断用户语言并完成配置，每会话至多提醒一次）。 */
  promptLang: z2.string().required(false),
  /** 空闲整理（dream）。 */
  dream: z2.object({
    enabled: z2.boolean().default(true),
    /** 窗口空闲多少分钟后允许 dream（用户拍板 2026-08-19：3 小时）。 */
    idleMinutes: z2.number().min(1).default(180),
    /** 抑制时段（目标时区，"HH:MM" 起止）：这些时段内不触发 dream。 */
    suppressWindows: z2.array(z2.object({ start: z2.string(), end: z2.string() })).default([{ start: "09:00", end: "12:00" }, { start: "14:00", end: "18:00" }]),
    /** 每个抑制时段开始前追加的不触发分钟数（峰时前 15 分钟也不触发）。 */
    suppressLeadMinutes: z2.number().min(0).max(120).default(15),
    checkMinutes: z2.number().min(1).default(15),
    // 用户系统是美区时间（隐私设置），抑制时段按中国时区计算
    timeZone: z2.string().default("Asia/Shanghai"),
    /** rules 防 churn（测评 2026-08-25）：updated_at 距今超该天数的稳定准则不进 dream 第 1 轮清单；0=不过滤。 */
    rulesReviewDays: z2.number().min(0).default(DEFAULT_RULES_REVIEW_DAYS),
    /** 日记文件（可选，2026-11-25）：dream 的 topic 轮会读它、把最近几篇压成一条 topic。
     *  默认 `%DSH_HOME%/fish-diary/entries.json`（dsh-fish-diary 插件的位置）；
     *  日记放在别处就填绝对路径；留空且文件不存在 → 不加【最近日记】段，什么都不影响。 */
    diaryFile: z2.string().default("")
  }).default({}),
  /** 记忆停用工作区名单（#28）：cwd 精确匹配（路径归一：斜杠统一 + 去尾斜杠 + 大小写
   *  不敏感）。命中的工作区完全停用记忆（读/整理/写全拒，含手动 /dream）——一次性
   *  任务的工作区不污染记忆库。 */
  disabledWorkspaces: z2.array(z2.string()).default([]),
  /** 当前心情从哪个文件读（可选，2026-12-12）：空 = `%DSH_HOME%/mood-core/state.json`。
   *  换了别的心情插件就填它的状态文件绝对路径，两种形状都认：
   *  ① `{mood:'down',strength:2}`（缺 strength 按 2）② mood-core 的 `{当前,分数}`。
   *  读不到只少了「同向优先」这层排序，检索照常跑。注册期消费，改动需重载。 */
  moodStateFile: z2.string().default(""),
  /** 记忆库自动备份（默认开）：① 每次 dream 收尾把 memory.db 快照轮转到 memory.db.bak
   *  （VACUUM INTO 一致性备份，mtime 判增量）；② 每 6 小时检查一次日期轮转备份
   *  （`<记忆家目录>/backups/<工作区>/mem-YYYYMMDD.db`，每天一份只留 3 份）。
   *  周备份是另一套、由 `backup-dir.json` 的 `weeklyDir` 指定落点（要放在 DSH 之外，
   *  防整包被删），每周一一份、留 `weeklyKeep`（默认 8，填 0 关掉）。
   *  库在工作区里、被误删/被覆盖不 recover，所以默认开；不想留痕可以关掉。注册期消费，改动需重载。 */
  backup: z2.object({
    enabled: z2.boolean().default(true)
  }).default({}),
  /** 整理任务的模型（可选换模型）。反思/梦境永远在主窗口执行（steer）——配置了
   *  model 时仅在这两类轮的请求上经 agent/request waterfall 覆盖 provider/model，
   *  轮次结束自动换回主模型；不再提供"独立执行"开关（v0.24 移除）。 */
  delegate: z2.object({
    /** 反思/梦境轮换用模型：留空 = 全程主模型；'provider/model'（dsh route 格式）
     *  指定 provider+model，'model' 只换 model（provider 继承主会话）。 */
    model: z2.string().required(false)
  }).default({})
});
Object.assign(config.meta, { volatile: true });
var SETTINGS_NS = "neko-memory";
var TIME_OF_DAY_RE = /^\d{1,2}:\d{2}$/;
function validateConfigUserLayer(value) {
  if (value === void 0 || value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("\u914D\u7F6E\u5FC5\u987B\u662F\u5BF9\u8C61");
  }
  const v = value;
  const reqBool = (k) => {
    if (v[k] !== void 0 && typeof v[k] !== "boolean") throw new Error(`${k} \u5FC5\u987B\u662F\u5E03\u5C14`);
  };
  const reqStr = (k) => {
    if (v[k] !== void 0 && typeof v[k] !== "string") throw new Error(`${k} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32`);
  };
  const reqNum = (k) => {
    if (v[k] === void 0) return;
    if (typeof v[k] !== "number" || !Number.isFinite(v[k])) throw new Error(`${k} \u5FC5\u987B\u662F\u6570\u5B57`);
  };
  reqBool("enabled");
  reqStr("projectDir");
  reqStr("homeDir");
  reqNum("hitTopK");
  reqNum("titleMax");
  reqBool("reflect");
  reqNum("reflectTurns");
  reqBool("autoMigrate");
  reqStr("promptLang");
  const d = v.dream;
  if (d !== void 0) {
    if (d === null || typeof d !== "object" || Array.isArray(d)) throw new Error("dream \u5FC5\u987B\u662F\u5BF9\u8C61");
    const dd = d;
    if (dd.enabled !== void 0 && typeof dd.enabled !== "boolean") throw new Error("dream.enabled \u5FC5\u987B\u662F\u5E03\u5C14");
    reqNum("dream.idleMinutes");
    if (dd.idleMinutes !== void 0 && (typeof dd.idleMinutes !== "number" || !Number.isFinite(dd.idleMinutes))) throw new Error("dream.idleMinutes \u5FC5\u987B\u662F\u6570\u5B57");
    for (const k of ["suppressLeadMinutes", "checkMinutes", "rulesReviewDays"]) {
      if (dd[k] !== void 0 && (typeof dd[k] !== "number" || !Number.isFinite(dd[k]))) throw new Error(`dream.${k} \u5FC5\u987B\u662F\u6570\u5B57`);
    }
    if (dd.timeZone !== void 0 && typeof dd.timeZone !== "string") throw new Error("dream.timeZone \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
    if (dd.suppressWindows !== void 0) {
      if (!Array.isArray(dd.suppressWindows)) throw new Error("dream.suppressWindows \u5FC5\u987B\u662F\u6570\u7EC4");
      for (const w of dd.suppressWindows) {
        const win = w;
        if (typeof win !== "object" || win === null || typeof win.start !== "string" || typeof win.end !== "string" || !TIME_OF_DAY_RE.test(win.start) || !TIME_OF_DAY_RE.test(win.end)) {
          throw new Error('dream.suppressWindows \u6BCF\u9879\u5FC5\u987B\u662F { start: "HH:MM", end: "HH:MM" }');
        }
      }
    }
  }
  const dg = v.delegate;
  if (dg !== void 0) {
    if (dg === null || typeof dg !== "object" || Array.isArray(dg)) throw new Error("delegate \u5FC5\u987B\u662F\u5BF9\u8C61");
    const ddg = dg;
    if (ddg.model !== void 0 && typeof ddg.model !== "string") throw new Error("delegate.model \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
  }
  if (v.disabledWorkspaces !== void 0) {
    if (!Array.isArray(v.disabledWorkspaces)) throw new Error("disabledWorkspaces \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6570\u7EC4");
    for (const p of v.disabledWorkspaces) {
      if (typeof p !== "string" || p.trim().length === 0) throw new Error("disabledWorkspaces \u6BCF\u9879\u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32");
    }
  }
  if (v.backup !== void 0) {
    if (v.backup === null || typeof v.backup !== "object" || Array.isArray(v.backup)) throw new Error("backup \u5FC5\u987B\u662F\u5BF9\u8C61");
    const bkv = v.backup;
    if (bkv.enabled !== void 0 && typeof bkv.enabled !== "boolean") throw new Error("backup.enabled \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
  }
}
function readConfigRoot(value) {
  const ref = value;
  return ref !== null && typeof ref === "object" && typeof ref.get === "function" ? ref.get() : value;
}
function mergeConfigLayer(patch, user) {
  patch = readConfigRoot(patch);
  user = readConfigRoot(user);
  if (user === void 0 || user === null || typeof user !== "object") return patch;
  const base = typeof patch === "object" && patch !== null ? { ...patch } : {};
  for (const [key, value] of Object.entries(user)) {
    if (key === "dream" || key === "delegate") {
      const pv = base[key] ?? {};
      const uv = typeof value === "object" && value !== null ? value : {};
      base[key] = { ...pv, ...uv };
    } else {
      base[key] = value;
    }
  }
  return base;
}
function resolveConfig(config3) {
  const c = config3 ?? {};
  const d = c.dream ?? {};
  const dg = c.delegate ?? {};
  const bk = c.backup ?? {};
  return {
    enabled: c.enabled ?? true,
    projectDir: c.projectDir ?? ".neko-memory",
    homeDir: typeof c.homeDir === "string" ? c.homeDir : void 0,
    hitTopK: c.hitTopK ?? 3,
    titleMax: c.titleMax ?? 40,
    reflect: c.reflect ?? true,
    reflectTurns: c.reflectTurns ?? 7,
    autoMigrate: c.autoMigrate ?? true,
    promptLang: typeof c.promptLang === "string" && c.promptLang.trim() ? c.promptLang.trim() : void 0,
    dream: {
      enabled: d.enabled ?? true,
      idleMinutes: d.idleMinutes ?? 180,
      suppressWindows: d.suppressWindows ?? [{ start: "09:00", end: "12:00" }, { start: "14:00", end: "18:00" }],
      suppressLeadMinutes: d.suppressLeadMinutes ?? 15,
      checkMinutes: d.checkMinutes ?? 15,
      timeZone: d.timeZone ?? "Asia/Shanghai",
      rulesReviewDays: d.rulesReviewDays ?? DEFAULT_RULES_REVIEW_DAYS
    },
    delegate: (() => {
      return { modelSpec: parseModelSpec(dg.model) };
    })(),
    disabledWorkspaces: Array.isArray(c.disabledWorkspaces) ? c.disabledWorkspaces.map((p) => String(p).trim()).filter((p) => p.length > 0) : [],
    backup: {
      enabled: bk.enabled ?? true
    }
  };
}
var LIVE_CONFIG_KEYS = ["hitTopK", "titleMax", "reflect", "reflectTurns", "autoMigrate", "promptLang", "disabledWorkspaces"];
var LIVE_DREAM_KEYS = ["enabled", "idleMinutes", "suppressWindows", "suppressLeadMinutes", "checkMinutes", "timeZone", "rulesReviewDays"];
function normalizeWorkspacePath2(p) {
  return p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}
function workspaceDisabledMatch(list, ws) {
  const n = normalizeWorkspacePath2(ws);
  return list.some((p) => normalizeWorkspacePath2(p) === n);
}
function liveConfigReader(patch, getSource, minIntervalMs) {
  let lastSource;
  let lastPatch;
  let lastAt = Number.NEGATIVE_INFINITY;
  let cached;
  return () => {
    const now = Date.now();
    if (cached !== void 0 && now - lastAt < minIntervalMs) return cached;
    let source;
    try {
      source = readConfigRoot(getSource());
    } catch {
      source = void 0;
    }
    const currentPatch = readConfigRoot(patch);
    if (cached === void 0 || source !== lastSource || currentPatch !== lastPatch) {
      lastSource = source;
      lastPatch = currentPatch;
      cached = resolveConfig(mergeConfigLayer(currentPatch, source));
    }
    lastAt = now;
    return cached;
  };
}
function applyLiveConfig(resolved, readLiveConfig) {
  const defineLive = (obj, key, live) => {
    const fallback = obj[key];
    Object.defineProperty(obj, key, {
      configurable: true,
      enumerable: true,
      get: () => {
        const cur = live();
        return cur === obj ? fallback : cur[key];
      }
    });
  };
  for (const key of LIVE_CONFIG_KEYS) defineLive(resolved, key, readLiveConfig);
  const dreamView = {};
  for (const key of LIVE_DREAM_KEYS) defineLive(dreamView, key, () => readLiveConfig().dream);
  Object.defineProperty(resolved, "dream", { configurable: true, enumerable: true, get: () => dreamView });
  return resolved;
}

// src/core/session.ts
function workspaceOfAgent(agent) {
  const cwd = agent?.session?.header?.cwd;
  return typeof cwd === "string" && cwd.length > 0 ? cwd : null;
}
function sessionIdOfAgent(agent) {
  const id = agent?.session?.header?.id;
  return typeof id === "string" && id.length > 0 ? id : "unknown";
}
function sessionEventsOf(session) {
  if (typeof session?.ownEvents === "function") {
    const evs2 = session.ownEvents();
    return Array.isArray(evs2) ? evs2 : [];
  }
  const evs = session?.events;
  return Array.isArray(evs) ? evs : [];
}
function wasDreamTurn(events) {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e?.type === "turn/start") break;
    if (e?.type === "user/message" && isNekoSource(e.data?.source)) {
      if ((e.data.content ?? []).some((b) => b.type === "text" && b.text?.includes(DREAM_MARKER))) return true;
    }
  }
  return false;
}
function isMemoryTaskTurn(events) {
  let startIdx = -1;
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i]?.type === "turn/start") {
      startIdx = i;
      break;
    }
  }
  if (startIdx < 0) return false;
  for (let i = startIdx; i < events.length; i++) {
    const e = events[i];
    if (e?.type !== "user/message") continue;
    if (e.data?.source?.kind === "user") continue;
    const text = (e.data?.content ?? []).filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text ?? "").join(" ");
    if (text.includes(REFLECT_MARKER) || text.includes(DREAM_MARKER)) return true;
  }
  return false;
}
function lastTurnEndReason(events) {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e?.type === "turn/start") break;
    if (e?.type === "turn/end" && typeof e.data?.reason?.kind === "string") return e.data.reason.kind;
  }
  return null;
}

// src/core/window-index.ts
import { existsSync as existsSync14, mkdirSync as mkdirSync11, readFileSync as readFileSync14, writeFileSync as writeFileSync7 } from "node:fs";
import { dirname as dirname12, join as join19 } from "node:path";
var windowIndex = /* @__PURE__ */ new Map();
function loadWindowIndex(dir = ".neko-memory", indexFile = join19(activeHomeDir(), "window-index.json")) {
  \u811A\u5370\u884C("start window-index.load");
  const workspaces = /* @__PURE__ */ new Set();
  try {
    const merged = JSON.parse(readFileSync14(indexFile, "utf8"));
    for (const [sid, ws] of Object.entries(merged)) {
      if (typeof ws === "string" && ws.length > 0) {
        windowIndex.set(sid, ws);
        workspaces.add(ws);
      }
    }
  } catch {
  }
  for (const ws of workspaces) {
    if (!existsSync14(ws) || !existsSync14(memoryDbPath(ws, dir))) continue;
    try {
      for (const w of getDb(ws, dir).listWindows()) {
        if (typeof w.workspace === "string" && w.workspace.length > 0) windowIndex.set(w.session_id, w.workspace);
      }
    } catch {
    }
  }
  \u811A\u5370\u884C("end   window-index.load");
}
function persistWindowIndex() {
  const indexFile = join19(activeHomeDir(), "window-index.json");
  try {
    mkdirSync11(dirname12(indexFile), { recursive: true });
    let merged = {};
    try {
      merged = JSON.parse(readFileSync14(indexFile, "utf8"));
    } catch {
    }
    for (const [sid, ws] of windowIndex) merged[sid] = ws;
    writeFileSync7(indexFile, JSON.stringify(merged), "utf8");
  } catch {
  }
}

// src/core/http.ts
function writeJson(res, status, body) {
  try {
    const r = res;
    r.writeHead?.(status, { "content-type": "application/json" });
    r.end?.(JSON.stringify(body));
  } catch {
  }
}
function readJsonBody(req, maxBytes = 65536) {
  return new Promise((resolve2, reject) => {
    const r = req;
    const chunks = [];
    let size = 0;
    let settled = false;
    r.on?.("data", (chunk) => {
      if (settled) return;
      const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      size += buf.length;
      if (size > maxBytes) {
        settled = true;
        req.destroy?.();
        reject(new Error("request body too large"));
        return;
      }
      chunks.push(buf);
    });
    r.on?.("end", () => {
      if (settled) return;
      settled = true;
      if (chunks.length === 0) {
        resolve2({});
        return;
      }
      try {
        resolve2(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
    r.on?.("error", (e) => {
      if (settled) return;
      settled = true;
      reject(e instanceof Error ? e : new Error(String(e)));
    });
  });
}
async function resolveWorkspaceForSession(ctx, sessionId) {
  const direct = windowIndex.get(sessionId);
  if (typeof direct === "string" && direct.length > 0) return direct;
  try {
    const sp = ctx.get?.("sessionPersistence");
    const sessions = typeof sp?.list === "function" ? await sp.list() : [];
    const hit = sessions.map(headerOf).find((h) => h.id === sessionId);
    if (hit && typeof hit.cwd === "string" && hit.cwd.length > 0) {
      windowIndex.set(sessionId, hit.cwd);
      persistWindowIndex();
      return hit.cwd;
    }
  } catch {
  }
  return null;
}

// src/index.ts
var WELCOME_GUIDE_SEEN_ID = "__welcomeGuide__";
var FIRST_CREATE_NOTICE_SEEN_ID = "__firstCreateNotice__";
var name = "neko-memory";
var inject = ["tools"];
async function apply(ctx, config3) {
  try {
    return await applyInner(ctx, config3);
  } catch (e) {
    try {
      const errFile = join20(activeHomeDir(), "apply-error.log");
      mkdirSync12(dirname13(errFile), { recursive: true });
      appendFileSync6(errFile, `[${(/* @__PURE__ */ new Date()).toISOString()}] ${e instanceof Error ? e.stack ?? e.message : String(e)}
`);
    } catch {
    }
    throw e;
  }
}
function installSettingsSectionCompat(settingsCtx, ownerCtx, ns, schema, entry, hooks) {
  const sctx = settingsCtx;
  const settings = sctx.settings;
  if (typeof settings.installSection === "function") {
    settings.installSection(ownerCtx, ns, schema, entry, hooks);
    return;
  }
  const register = settings.register;
  if (typeof register !== "function") {
    const proto = Object.getPrototypeOf(settings);
    if (proto !== null && typeof proto.describe === "function") return;
    ownerCtx.logger.warn("neko-memory: settings \u670D\u52A1\u65E0 installSection/register\uFF08\u975E 0.1.7+ \u5F62\u6001\uFF09\uFF0C\u8DF3\u8FC7\u8BBE\u7F6E\u533A\u6CE8\u518C\uFF08\u914D\u7F6E\u8D70 patch \u5C42\uFF09");
    return;
  }
  const scope = register.call(settings, ns, schema, {
    base: entry,
    ...hooks.validate === void 0 ? {} : { validate: hooks.validate }
  });
  hooks.setSource(() => scope.get());
  sctx.effect(() => () => {
    const state = ownerCtx.fiber?.state;
    if (state === 4 || state === 5) return;
    hooks.setSource(() => entry);
    hooks.onChange();
  });
  hooks.onChange();
  scope.watch(() => {
    const state = ownerCtx.fiber?.state;
    if (state === 4 || state === 5) return;
    hooks.onChange();
  });
}
var SETTINGS_SOURCE_WAIT_MS = 250;
function logHomeDirSwitch(ctx, sw) {
  if (sw.mode === "copy") {
    ctx.logger.warn(`neko-memory: \u5168\u5C40\u76EE\u5F55\u5DF2\u5207\u6362\u4E3A ${sw.to}\uFF08\u81EA ${sw.from} \u590D\u5236 ${sw.files} \u9879\uFF09\u3002\u65E7\u76EE\u5F55\u4FDD\u7559\u672A\u5220\uFF0C\u786E\u8BA4\u65E0\u8BEF\u540E\u53EF\u624B\u52A8\u5220\u9664\uFF1B\u82E5\u591A\u4E2A dsh \u5B9E\u4F8B\u5171\u4EAB\u65E7\u76EE\u5F55\uFF0C\u8BF7\u540C\u6B65\u4FEE\u6539\u5176\u4ED6\u5B9E\u4F8B\u7684\u8BBE\u7F6E`);
  } else if (sw.migrated) {
    ctx.logger.info(`neko-memory: \u5168\u5C40\u76EE\u5F55\u5DF2\u5207\u6362\u4E3A ${sw.to}\uFF08\u81EA ${sw.from} \u79FB\u52A8 ${sw.files} \u9879\uFF09`);
  } else if (sw.changed) {
    ctx.logger.info(`neko-memory: \u5168\u5C40\u76EE\u5F55\u5207\u6362\u4E3A ${sw.to}\uFF08\u76EE\u6807\u5DF2\u6709\u5185\u5BB9\uFF0C\u76F4\u63A5\u542F\u7528\u672A\u8986\u76D6\uFF09`);
  } else if (sw.mode === "failed") {
    ctx.logger.warn(`neko-memory: \u5168\u5C40\u76EE\u5F55\u5207\u6362\u5931\u8D25\uFF08${sw.error}\uFF09\uFF0C\u7EE7\u7EED\u4F7F\u7528 ${sw.from}`);
  }
}
function hotSwitchHomeDir(ctx, config3, get) {
  try {
    const merged = mergeConfigLayer(config3, get?.());
    const resolved = resolveConfig(merged);
    const target = resolveHomeDir(resolved.homeDir);
    if (target === activeHomeDir()) return;
    void Promise.resolve().then(() => {
      try {
        const sw = switchHomeDir(target);
        logHomeDirSwitch(ctx, sw);
        if (sw.changed) loadWindowIndex(resolved.projectDir ?? ".neko-memory");
        if (sw.changed) {
          enableWorkspaceTrust();
          seedTrustedWorkspaces();
        }
      } catch {
      }
    });
  } catch {
  }
}
async function applyInner(ctx, config3) {
  const settingsBase = { ...mergeConfigLayer(CONFIG_DEFAULTS, config3), homeDirPresets: homeDirPresets() };
  let settingsGet;
  let markSourceReady;
  const sourceReady = new Promise((resolve2) => {
    markSourceReady = resolve2;
  });
  let sourceWaitArmed = false;
  let resolvedView;
  const refreshPromptLang = () => {
    if (resolvedView === void 0) return;
    setPromptLang(resolvedView.promptLang ?? "zh");
  };
  try {
    ctx.inject(["settings"], (settingsCtx) => {
      try {
        const svc2 = settingsCtx.settings;
        const proto = Object.getPrototypeOf(svc2);
        if (proto !== void 0 && typeof proto.write === "function" && proto.__writeProbe !== true) {
          proto.__writeProbe = true;
          const rawWrite = proto.write.bind(svc2);
          proto.write = (...args) => {
            const result = rawWrite(...args);
            if (result instanceof Promise) {
              return result.catch((e) => {
                try {
                  const diagFile = join20(activeHomeDir(), "settings-diag.log");
                  mkdirSync12(dirname13(diagFile), { recursive: true });
                  appendFileSync6(diagFile, `[${(/* @__PURE__ */ new Date()).toISOString()}] write(ns=${String(args[0])}) rejected: ${e instanceof Error ? `${e.message}
${e.stack ?? ""}` : String(e)}
`);
                } catch {
                }
                throw e;
              });
            }
            return result;
          };
        }
      } catch {
      }
      try {
        const ce = svc.ownerContext?.configEditor;
        if (ce && typeof ce.entries === "function") {
          const rows = ce.entries().map((entry) => {
            const o = entry;
            return {
              id: o.options?.id,
              state: o.fiber?.state,
              parent: o.parent?.tree?.ctx?.fiber?.entry?.id ?? null,
              hasRuntimeConfig: o.fiber?.runtime !== void 0 && "Config" in o.fiber.runtime,
              configRaw: o.options?.config ?? null
            };
          });
          const diagFile2 = join20(activeHomeDir(), "settings-diag.log");
          mkdirSync12(dirname13(diagFile2), { recursive: true });
          appendFileSync6(diagFile2, `[${(/* @__PURE__ */ new Date()).toISOString()}] configEditor entries: ${JSON.stringify(rows)}
`);
        }
        if (typeof ce.edit === "function" && ce.__editProbe !== true) {
          ;
          ce.__editProbe = true;
          const origEdit = ce.edit.bind(ce);
          ce.edit = async function(entry, change) {
            const result = await origEdit(entry, change).catch((e) => {
              try {
                const f = join20(activeHomeDir(), "settings-diag.log");
                mkdirSync12(dirname13(f), { recursive: true });
                appendFileSync6(f, `[${(/* @__PURE__ */ new Date()).toISOString()}] edit THREW ns=${String(entry?.options?.id)}: ${e instanceof Error ? `${e.message}
${String(e.stack).split("\n").slice(1, 4).join("\n")}` : String(e)}
`);
              } catch {
              }
              throw e;
            });
            try {
              const f = join20(activeHomeDir(), "settings-diag.log");
              mkdirSync12(dirname13(f), { recursive: true });
              appendFileSync6(f, `[${(/* @__PURE__ */ new Date()).toISOString()}] edit OK ns=${String(entry?.options?.id)}
`);
            } catch {
            }
            return result;
          };
        }
      } catch {
      }
      try {
        const svcAny = settingsCtx.settings;
        if (typeof svcAny.describe === "function") {
          const dumpDescribe = () => {
            try {
              const view = svcAny.describe();
              const diagFile = join20(activeHomeDir(), "settings-diag.log");
              mkdirSync12(dirname13(diagFile), { recursive: true });
              const info = {
                isArray: Array.isArray(view),
                keys: view && typeof view === "object" && !Array.isArray(view) ? Object.keys(view) : null,
                length: Array.isArray(view) ? view.length : null,
                nsList: Array.isArray(view) ? view.map((row) => row?.ns) : null
              };
              appendFileSync6(diagFile, `[${(/* @__PURE__ */ new Date()).toISOString()}] describe shape: ${JSON.stringify(info)}
`);
              const nekoRow = Array.isArray(view) ? view.find((row) => row?.ns === "neko-memory") : void 0;
              if (nekoRow !== void 0) {
                appendFileSync6(diagFile, `[${(/* @__PURE__ */ new Date()).toISOString()}] neko view: ${JSON.stringify({
                  revision: nekoRow.revision,
                  value: nekoRow.value,
                  base: nekoRow.base,
                  user: nekoRow.user
                })}
`);
                const schemaObj = nekoRow.schema;
                const schemaKeys = schemaObj && typeof schemaObj === "object" ? Object.keys(schemaObj) : null;
                appendFileSync6(diagFile, `[${(/* @__PURE__ */ new Date()).toISOString()}] neko schema: ${JSON.stringify({
                  schemaKeys,
                  homeDirDeclared: schemaKeys !== null && schemaKeys.includes("homeDir"),
                  schemaFull: JSON.stringify(schemaObj).slice(0, 3e3)
                })}
`);
              }
            } catch (e) {
              try {
                appendFileSync6(join20(activeHomeDir(), "settings-diag.log"), `describe dump err: ${String(e)}
`);
              } catch {
              }
            }
          };
          dumpDescribe();
          setTimeout(dumpDescribe, 5e3);
        }
      } catch {
      }
      if (typeof settingsCtx.settings.installSection !== "function") {
        try {
          const svcAny = settingsCtx.settings;
          const proto = Object.getPrototypeOf(svcAny);
          if (proto !== null && typeof proto.describe === "function" && proto.__nekoValueRefresh !== true) {
            proto.__nekoValueRefresh = true;
            const rawDescribe = proto.describe.bind(svcAny);
            proto.describe = (...args) => {
              const rows = rawDescribe(...args);
              try {
                if (Array.isArray(rows)) {
                  const row = rows.find((r) => r?.ns === SETTINGS_NS);
                  if (row !== void 0 && row.base !== void 0 && row.base !== null && typeof row.base === "object") {
                    const cleanBase = { ...row.base };
                    delete cleanBase.homeDirPresets;
                    row.base = { ...cleanBase, homeDirPresets: homeDirPresets() };
                    row.value = mergeConfigLayer(cleanBase, row.user);
                  }
                }
              } catch {
              }
              return rows;
            };
            settingsGet = () => {
              const rows = svcAny.describe();
              const row = Array.isArray(rows) ? rows.find((r) => r?.ns === SETTINGS_NS) : void 0;
              return row?.value;
            };
            markSourceReady?.();
          }
          if (proto !== null && typeof proto.write === "function" && proto.__nekoWriteHook !== true) {
            proto.__nekoWriteHook = true;
            const rawWriteHooked = proto.write.bind(svcAny);
            proto.write = (...args) => {
              const result = rawWriteHooked(...args);
              if (result instanceof Promise) {
                return result.then((v) => {
                  if (String(args[0]) === SETTINGS_NS) {
                    ctx.logger.info("neko-memory: \u914D\u7F6E\u5DF2\u901A\u8FC7\u8BBE\u7F6E\u9875\u66F4\u65B0\uFF08\u91CD\u8F7D/\u91CD\u542F\u63D2\u4EF6\u540E\u751F\u6548\uFF09");
                    hotSwitchHomeDir(ctx, config3, settingsGet);
                    refreshPromptLang();
                  }
                  return v;
                });
              }
              return result;
            };
          }
        } catch {
        }
      }
      installSettingsSectionCompat(settingsCtx, ctx, SETTINGS_NS, z3.dict(z3.any()), settingsBase, {
        validate: (value) => {
          validateConfigUserLayer(value);
        },
        setSource: (get) => {
          settingsGet = get;
          markSourceReady?.();
        },
        onChange: () => {
          ctx.logger.info("neko-memory: \u914D\u7F6E\u5DF2\u901A\u8FC7\u8BBE\u7F6E\u9875\u66F4\u65B0\uFF08\u91CD\u8F7D/\u91CD\u542F\u63D2\u4EF6\u540E\u751F\u6548\uFF09");
          hotSwitchHomeDir(ctx, config3, settingsGet);
          refreshPromptLang();
        }
      });
    });
    sourceWaitArmed = true;
  } catch (e) {
    const msg = `neko-memory: \u8BBE\u7F6E\u547D\u540D\u7A7A\u95F4\u6CE8\u518C\u5931\u8D25\uFF08\u6807\u7B7E\u9875\u4E0D\u53EF\u7528\uFF0C\u914D\u7F6E\u8D70 patch \u5C42\uFF09\uFF1A${e instanceof Error ? e.stack ?? e.message : String(e)}`;
    ctx.logger.warn(msg);
    try {
      const regErrFile = join20(activeHomeDir(), "settings-register-error.log");
      mkdirSync12(dirname13(regErrFile), { recursive: true });
      appendFileSync6(regErrFile, `[${(/* @__PURE__ */ new Date()).toISOString()}] ${msg}
`);
    } catch {
    }
  }
  try {
    ctx.inject(["configEditor"], (ce) => {
      try {
        const rows = ce.entries().map((entry) => ({
          id: entry.options?.id,
          state: entry.fiber?.state,
          parent: entry.parent?.tree?.ctx?.fiber?.entry?.id ?? null,
          hasConfig: entry.fiber?.runtime !== void 0 && "Config" in entry.fiber.runtime
        }));
        const diagFile = join20(activeHomeDir(), "settings-diag.log");
        mkdirSync12(dirname13(diagFile), { recursive: true });
        appendFileSync6(diagFile, `[${(/* @__PURE__ */ new Date()).toISOString()}] configEditor entries: ${JSON.stringify(rows)}
`);
      } catch {
      }
    });
  } catch {
  }
  try {
    const settingsSvc = ctx.get?.("settings");
    const proto = settingsSvc !== void 0 ? Object.getPrototypeOf(settingsSvc) : void 0;
    if (proto !== void 0 && typeof proto.write === "function" && proto.__writeProbe !== true) {
      proto.__writeProbe = true;
      const rawWrite = proto.write.bind(settingsSvc);
      proto.write = (...args) => {
        const result = rawWrite(...args);
        if (result instanceof Promise) {
          return result.catch((e) => {
            try {
              const diagFile = join20(activeHomeDir(), "settings-diag.log");
              mkdirSync12(dirname13(diagFile), { recursive: true });
              appendFileSync6(diagFile, `[${(/* @__PURE__ */ new Date()).toISOString()}] write(ns=${String(args[0])}) rejected: ${e instanceof Error ? `${e.message}
${e.stack ?? ""}` : String(e)}
`);
            } catch {
            }
            throw e;
          });
        }
        return result;
      };
    }
  } catch {
  }
  if (sourceWaitArmed) {
    await Promise.race([
      sourceReady,
      new Promise((resolve2) => {
        setTimeout(resolve2, SETTINGS_SOURCE_WAIT_MS);
      })
    ]);
  }
  const merged = mergeConfigLayer(config3, settingsGet?.());
  const readLiveConfig = liveConfigReader(config3, () => settingsGet?.(), SETTINGS_SOURCE_WAIT_MS);
  const resolved = applyLiveConfig(resolveConfig(merged), readLiveConfig);
  resolvedView = resolved;
  if (sourceWaitArmed && settingsGet === void 0) {
    ctx.logger.warn("neko-memory: settings \u670D\u52A1\u5728\u6709\u754C\u7B49\u5F85\u5185\u672A\u5C31\u7EEA\u2014\u2014\u6CE8\u518C\u671F\u5B57\u6BB5\u672C\u6B21\u542F\u52A8\u6309 patch \u5C42\u9ED8\u8BA4\u503C\u751F\u6548\uFF08\u9700\u91CD\u8F7D\u7EA0\u6B63\uFF09\uFF1B\u70ED\u5B57\u6BB5\uFF08\u6CE8\u5165/\u53CD\u601D/dream\uFF09\u4F1A\u5728\u547D\u540D\u7A7A\u95F4\u5C31\u7EEA\u540E\u81EA\u52A8\u7EA0\u6B63\uFF08issue #26\uFF09");
  }
  const workspaceDisabled = (ws) => workspaceDisabledMatch(readLiveConfig().disabledWorkspaces, ws);
  const memoryReadOff = (ws, sid) => {
    if (workspaceDisabled(ws)) return true;
    if (!existsSync15(memoryDbPath(ws, resolved.projectDir))) return false;
    try {
      return getDb(ws, resolved.projectDir).getMemoryScope(sid).inject;
    } catch {
      return false;
    }
  };
  logHomeDirSwitch(ctx, switchHomeDir(resolveHomeDir(resolved.homeDir)));
  ctx.logger.info(`neko-memory: config resolved (sourceReady=${settingsGet !== void 0}, enabled=${resolved.enabled}, dream.enabled=${resolved.dream?.enabled ?? "default"}, promptLang=${resolved.promptLang ?? "zh"}, projectDir=${resolved.projectDir ?? ".neko-memory"})`);
  setDiaryFile(resolved.dream?.diaryFile);
  setMoodStateFile(resolved.moodStateFile);
  if (!resolved.enabled) {
    ctx.logger.info("neko-memory: disabled by config");
    return;
  }
  setPromptLang(resolved.promptLang ?? "zh");
  const applyNo = noteApply();
  perf(`apply #${applyNo} pid=${process.pid}`);
  const sweptHome = sweepHomeLogs();
  if (sweptHome.swept.length > 0 || sweptHome.rotated) {
    perf(`home-log sweep: ${sweptHome.swept.join(",") || "-"}${sweptHome.rotated ? " +perf.log->old" : ""}${sweptHome.trimmed ? ` +trimmed ${sweptHome.trimmed}` : ""}`);
  }
  loadWindowIndex(resolved.projectDir);
  enableWorkspaceTrust();
  const seededTrust = seedTrustedWorkspaces();
  if (seededTrust.listed > 0) {
    ctx.logger.info(`neko-memory: workspace trust gate on (seeded ${seededTrust.trusted}/${seededTrust.listed} from window-index)`);
  }
  void ensureV0SessionsMigrated(resolved.projectDir, (m) => ctx.logger.info(m)).catch((e) => {
    ctx.logger.warn(`neko-memory: migrate-v0 failed (non-fatal): ${e instanceof Error ? e.message : String(e)}`);
  });
  perf(`window-index restored ${windowIndex.size} windows`);
  const toolDisposers = [];
  setMemoryToolGate({
    refuseRead: (ws, sid) => {
      if (workspaceDisabled(ws)) return "\u8BB0\u5FC6\u5BF9\u8BE5\u5DE5\u4F5C\u533A\u5DF2\u505C\u7528\uFF08disabledWorkspaces \u540D\u5355\uFF09\uFF1Amemory \u5DE5\u5177\u4E0D\u53EF\u7528\uFF0C\u8BF7\u66F4\u6362\u5DE5\u4F5C\u533A\u6216\u8C03\u6574\u914D\u7F6E\u3002";
      if (isUntrustedMemoryWorkspace(ws)) return "\u6B64\u5DE5\u4F5C\u533A\u81EA\u5E26\u672A\u4FE1\u4EFB\u7684\u5916\u90E8\u8BB0\u5FC6\u5E93\uFF08.neko-memory \u975E\u672C\u673A\u521B\u5EFA\uFF0C#64\uFF09\uFF1Amemory \u5DE5\u5177\u5DF2\u6682\u505C\u3002\u786E\u8BA4\u8FD9\u662F\u81EA\u5DF1\u7684\u9879\u76EE\uFF0C\u8BF7\u8BA9\u7528\u6237\u6267\u884C /neko-trust \u6062\u590D\u3002";
      if (sid === null || !existsSync15(memoryDbPath(ws, resolved.projectDir))) return null;
      return getDb(ws, resolved.projectDir).getMemoryScope(sid).inject ? "\u6B64\u7A97\u53E3\u5DF2\u505C\u6B62\u8BFB\u5165\u8BB0\u5FC6\uFF08\u8BB0\u5FC6\u53C2\u4E0E\u5F00\u5173\uFF09\uFF1A\u6CE8\u5165\u4E0E\u68C0\u7D22\u5747\u5DF2\u5173\u95ED\u3002" : null;
    },
    refuseWrite: (ws, sid) => {
      if (workspaceDisabled(ws)) return "\u8BB0\u5FC6\u5BF9\u8BE5\u5DE5\u4F5C\u533A\u5DF2\u505C\u7528\uFF08disabledWorkspaces \u540D\u5355\uFF09\uFF1A\u5199\u5165\u88AB\u62D2\u7EDD\u3002";
      if (isUntrustedMemoryWorkspace(ws)) return "\u6B64\u5DE5\u4F5C\u533A\u81EA\u5E26\u672A\u4FE1\u4EFB\u7684\u5916\u90E8\u8BB0\u5FC6\u5E93\uFF08.neko-memory \u975E\u672C\u673A\u521B\u5EFA\uFF0C#64\uFF09\uFF1A\u5199\u5165\u88AB\u62D2\u7EDD\u3002\u786E\u8BA4\u8FD9\u662F\u81EA\u5DF1\u7684\u9879\u76EE\uFF0C\u8BF7\u8BA9\u7528\u6237\u6267\u884C /neko-trust \u6062\u590D\u3002";
      if (sid === null || !existsSync15(memoryDbPath(ws, resolved.projectDir))) return null;
      if (isPluginTurn.get(sid) === true) return null;
      return getDb(ws, resolved.projectDir).getMemoryScope(sid).write ? "\u6B64\u7A97\u53E3\u5DF2\u505C\u6B62\u5199\u5165\u8BB0\u5FC6\uFF08\u8BB0\u5FC6\u53C2\u4E0E\u5F00\u5173\uFF09\u3002" : null;
    }
  });
  registerMemoryTools((t) => {
    const dispose = ctx.tools.register(t);
    if (typeof dispose === "function") toolDisposers.push(dispose);
  }, resolved.projectDir);
  const dreamSweepBlocked = (ws) => workspaceDisabled(ws) || isUntrustedMemoryWorkspace(ws);
  if (resolved.backup.enabled) {
    const \u62CD\u4E00\u6B21 = () => {
      try {
        const rep = runBackups({
          workspaces: [...new Set(windowIndex.values())],
          projectDir: resolved.projectDir,
          homeDir: activeHomeDir()
        });
        if (rep.done.length > 0) ctx.logger.info(`neko-memory: \u8BB0\u5FC6\u5E93\u5907\u4EFD\u5B8C\u6210 ${rep.done.length} \u4EFD`);
        for (const d of rep.drills) {
          if (d.ok) ctx.logger.info(`neko-memory: \u5907\u4EFD\u6F14\u7EC3\u901A\u8FC7\uFF08${d.file}\uFF0C${d.rows} \u884C\uFF09`);
          else ctx.logger.warn(`neko-memory: \u5907\u4EFD\u6F14\u7EC3\u5931\u8D25\uFF08${d.file}\uFF09\uFF1A${d.error ?? "\u672A\u77E5"}`);
        }
        for (const f of rep.failed) ctx.logger.warn(`neko-memory: \u5907\u4EFD\u5931\u8D25\uFF08${f.db}\uFF09\uFF1A${f.error}`);
      } catch (error) {
        ctx.logger.warn(`neko-memory: \u5907\u4EFD\u4EFB\u52A1\u5F02\u5E38\uFF1A${String(error)}`);
      }
    };
    const \u9996\u62CD = setTimeout(\u62CD\u4E00\u6B21, 8e3);
    \u9996\u62CD.unref?.();
    const \u8F6E\u8BE2 = setInterval(\u62CD\u4E00\u6B21, 6 * 60 * 60 * 1e3);
    \u8F6E\u8BE2.unref?.();
    ctx.effect(() => () => {
      clearTimeout(\u9996\u62CD);
      clearInterval(\u8F6E\u8BE2);
    });
  }
  const broadcast = new DreamStateBroadcast(ctx.logger);
  const signalDreamState = (sessionId, state) => {
    broadcast.broadcast(sessionId, state);
    if (state === "dreamed" && resolved.backup.enabled) {
      const wsB = windowIndex.get(sessionId);
      if (wsB !== void 0) {
        try {
          if (backupMemoryDb(wsB, resolved.projectDir)) ctx.logger.info(`neko-memory: memory.db \u5DF2\u5907\u4EFD\uFF08dream \u6536\u5C3E\u89E6\u53D1\uFF0C${shortSessionId(sessionId)}\uFF09`);
        } catch {
        }
      }
    }
  };
  const disposeDreamTool = ctx.tools.register(dreamTool(ctx, resolved.projectDir, signalDreamState, () => resolved.dream.rulesReviewDays, dreamSweepBlocked));
  if (typeof disposeDreamTool === "function") toolDisposers.push(disposeDreamTool);
  ctx.logger.info("neko-memory: memory_remember/search/read/update + memory_dream registered");
  let guideRegistered = false;
  let guideTimer = 0;
  const tryRegisterGuideSection = (attempt) => {
    if (guideRegistered) return;
    const svc2 = ctx.get?.("systemPrompt");
    if (svc2 === void 0 || typeof svc2.section !== "function") {
      if (attempt < 20) {
        guideTimer = setTimeout(() => tryRegisterGuideSection(attempt + 1), 1e3);
      } else {
        ctx.logger.warn("neko-memory: systemPrompt \u670D\u52A1 20s \u5185\u672A\u5C31\u7EEA\uFF0C\u8BB0\u5FC6\u624B\u518C\u672A\u6302\u8FDB system prompt\uFF08memory_* \u5DE5\u5177\u4E0D\u53D7\u5F71\u54CD\uFF09");
      }
      return;
    }
    try {
      const dispose = svc2.section({ name: "neko-memory:guide", order: 130, text: getMemoryGuide() });
      guideRegistered = true;
      if (typeof dispose === "function") toolDisposers.push(dispose);
      ctx.logger.info("neko-memory: guide section registered into system prompt");
    } catch (e) {
      ctx.logger.warn(`neko-memory: guide section \u6CE8\u518C\u5931\u8D25\uFF08\u8BB0\u5FC6\u624B\u518C\u7F3A\u5931\uFF0C\u4E0D\u5F71\u54CD\u5176\u4F59\u529F\u80FD\uFF09: ${e instanceof Error ? e.message : String(e)}`);
      guideRegistered = true;
    }
  };
  tryRegisterGuideSection(0);
  toolDisposers.push(() => clearTimeout(guideTimer));
  const lastWindowWrite = /* @__PURE__ */ new Map();
  const lastChunkWrite = /* @__PURE__ */ new Map();
  let lastPrune = 0;
  const isPluginTurn = /* @__PURE__ */ new Map();
  const turnHadMessage = /* @__PURE__ */ new Map();
  ctx.on("session/event", (session, event) => {
    perfEvent();
    noteActivity();
    const t = event?.type;
    const sid = session?.id;
    const cwd = session?.header?.cwd;
    if (t === "compaction/summary" || t === "compaction/start") {
      if (typeof sid === "string" && typeof cwd === "string") {
        releaseSeen(cwd, sid, resolved.projectDir);
        ctx.logger.info(`neko-memory: compaction signal, released seen memory for session ${shortSessionId(sid)}`);
      }
      return;
    }
    if (t === "compaction/end") {
      const err = event.data?.error;
      if ((err === void 0 || err === null || err === "") && typeof sid === "string" && typeof cwd === "string") {
        markReinjectPending(cwd, sid, resolved.projectDir);
        ctx.logger.info(`neko-memory: compaction finished, memory re-injection armed for session ${shortSessionId(sid)}`);
      }
      return;
    }
    if (typeof sid === "string") {
      if (t === "turn/start") {
        isPluginTurn.set(sid, false);
        turnHadMessage.set(sid, false);
        return;
      }
      if (t === "user/message") {
        turnHadMessage.set(sid, true);
        const data = event.data;
        const src = data?.source;
        if (src?.kind !== "user") {
          const msgText = (data?.content ?? []).filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text ?? "").join(" ");
          if (msgText.includes(REFLECT_MARKER) || msgText.includes(DREAM_MARKER) || msgText.includes(REFLECT_DELEGATE_MARKER) || msgText.includes(DREAM_DELEGATE_MARKER) || msgText.includes(REFLECT_DONE_DELEGATE_MARKER)) {
            isPluginTurn.set(sid, true);
            return;
          }
        }
      }
      if (t === "turn/end" && event.data?.reason?.kind === "error") {
        const pluginTurn = isPluginTurn.get(sid) === true;
        const nakedTurn = turnHadMessage.get(sid) === false;
        if ((pluginTurn || nakedTurn) && typeof cwd === "string" && existsSync15(memoryDbPath(cwd, resolved.projectDir))) {
          const outcome = handleMemoryTurnFailure(getDb(cwd, resolved.projectDir), sid, cwd, resolved.projectDir);
          if (outcome !== "none") broadcast.broadcast(sid, "active");
        }
      }
      if (isPluginTurn.get(sid)) return;
    }
    if (t !== "user/message" && t !== "turn/end" && t !== "assistant/message" && t !== "tool/result") return;
    if (session?.header?.origin === "subagent") return;
    if (t === "assistant/message" && typeof sid === "string" && typeof cwd === "string") {
      const data = event.data;
      const blocks = data?.message?.content ?? data?.content ?? [];
      const myText = blocks.filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n").trim();
      if (myText.length > 0) setLastSay(cwd, sid, myText, resolved.projectDir, event.time);
      if (myText.length > 0) {
        try {
          const \u5F85\u6838 = takePending(cwd, sid, resolved.projectDir);
          if (\u5F85\u6838.length > 0) {
            const \u56DE\u590D\u8BCD = new Set(tokenize(myText).filter((w) => !\u592A\u5E38\u89C1(w)));
            if (\u56DE\u590D\u8BCD.size > 0) {
              const db0 = getDb(cwd, resolved.projectDir);
              for (const \u6761 of \u5F85\u6838) {
                const \u627E\u5230 = db0.findById(\u6761.id);
                if (!\u627E\u5230) continue;
                const \u7279\u5F81 = `${\u627E\u5230.row.title ?? ""} ${\u627E\u5230.row.keywords ?? ""}`;
                const \u4E2D = tokenize(\u7279\u5F81).filter((w) => !\u592A\u5E38\u89C1(w) && \u56DE\u590D\u8BCD.has(w));
                if (\u4E2D.length >= 2 || \u4E2D.length === 1 && \u4E2D[0].length >= 3) {
                  db0.logUsed(\u6761.level, \u6761.id, event.time ?? Date.now());
                  try {
                    db0.bumpHit(\u6761.level, \u6761.id);
                  } catch {
                  }
                }
              }
            }
          }
        } catch {
        }
      }
    }
    if (t === "turn/end" && typeof sid === "string" && typeof cwd === "string") {
      const now2 = Date.now();
      if (now2 - (lastChunkWrite.get(sid) ?? 0) > 3e4) {
        lastChunkWrite.set(sid, now2);
        try {
          const \u6587\u4EF62 = \u627E\u4F1A\u8BDD\u6587\u4EF6(sid);
          if (\u6587\u4EF62) {
            const db2 = getDb(cwd, resolved.projectDir);
            \u5165\u5E93\u65E5\u5FD7(db2, sid, \u6587\u4EF62, db2.lastChunkSeq(sid));
            if (now2 - lastPrune > 6 * 36e5) {
              lastPrune = now2;
              db2.pruneChunks(3650);
            }
          }
        } catch {
        }
      }
    }
    if (typeof sid !== "string" || typeof cwd !== "string" || typeof event?.time !== "number") return;
    const now = Date.now();
    const last = lastWindowWrite.get(sid) ?? 0;
    if (now - last < 5e3) return;
    lastWindowWrite.set(sid, now);
    const db = getDb(cwd, resolved.projectDir);
    db.touchWindow(sid, cwd, event.time);
    const win = db.getWindow(sid);
    if (win !== void 0 && win.last_dream_time !== null) broadcast.broadcast(sid, "active");
    windowIndex.set(sid, cwd);
    persistWindowIndex();
  });
  const firstUserHandled = /* @__PURE__ */ new Set();
  ctx.on("agent/pre-step", async ({ agent, messages, signal }, next) => {
    const decision = await next();
    try {
      return await preStepInject({ agent, signal }, decision);
    } catch (e) {
      try {
        ctx.logger.warn(`neko-memory: pre-step \u6CE8\u5165\u5931\u8D25\uFF08fail-open \u653E\u884C\u539F\u59CB\u6D88\u606F\uFF09: ${e instanceof Error ? e.message : String(e)}`);
      } catch {
      }
      return decision;
    }
  });
  const preStepInject = async ({ agent, signal }, decision) => {
    const t0 = Date.now();
    if (decision === void 0 || decision.kind !== "enter" || signal.aborted) return decision;
    if (decision.messages.length === 0) return decision;
    if (agent.session.header.origin === "subagent") return decision;
    registerLiveAgent(agent);
    const sid = sessionIdOfAgent(agent);
    const ws = workspaceOfAgent(agent);
    const userMsgs = decision.messages.filter((m) => m.source?.kind === "user");
    if (userMsgs.length === 0) return decision;
    if (ws !== null && isUntrustedMemoryWorkspace(ws)) {
      if (!hasExternalNoticeShown(ws)) {
        markExternalNoticeShown(ws);
        try {
          const notice = resolveSlotText("external-memory-notice");
          const rewritten = [...decision.messages];
          rewritten.splice(rewritten.indexOf(userMsgs[0]), 0, createMemoryNoticeMessage(notice));
          ctx.logger.info("neko-memory: external memory library detected \u2014 paused until /neko-trust");
          return { ...decision, messages: rewritten };
        } catch {
        }
      }
      return decision;
    }
    if (ws !== null && memoryReadOff(ws, sid)) return decision;
    if (ws && isReinjectPending(ws, sid, resolved.projectDir)) {
      const lastUser = userMsgs[userMsgs.length - 1];
      const db = getDb(ws, resolved.projectDir);
      const reinj = buildReinjection(db, ws, sid, readProjectQueried(ws, sid, resolved.projectDir), {
        hitTopK: resolved.hitTopK,
        titleMax: resolved.titleMax
      }, resolved.projectDir);
      clearReinjectPending(ws, sid, resolved.projectDir);
      if (reinj !== null) {
        const rewritten = [...decision.messages];
        rewritten.splice(rewritten.indexOf(lastUser), 0, createMemorySnapshotMessage(reinj.text, { kind: "reinjection", ids: reinj.injectedIds }));
        ctx.logger.info(`neko-memory: post-compaction memory re-injected (${reinj.text.length} chars)`);
        return { ...decision, messages: rewritten };
      }
      return decision;
    }
    if (!firstUserHandled.has(sid)) {
      firstUserHandled.add(sid);
      let priorUser = 0;
      for (const e of sessionEventsOf(agent.session)) {
        const evt = e;
        if (evt?.type === "user/message" && evt.data?.source?.kind === "user") priorUser++;
      }
      if (ws) {
        try {
          appendFileSync6(join20(ws, resolved.projectDir, "dream-debug.log"), `[${(/* @__PURE__ */ new Date()).toISOString()}] pre-step first pid=${process.pid} sid=${shortSessionId(sid)} priorUser=${priorUser} userMsgs=${userMsgs.length}
`);
        } catch {
        }
      }
      if (priorUser === 0) {
        if (ws) {
          const firstUser = userMsgs[0];
          const db = getDb(ws, resolved.projectDir);
          if (resolved.autoMigrate && existsSync15(join20(ws, resolved.projectDir, "PROJECT.md"))) {
            const n = migrateLegacy(db, ws, resolved.projectDir);
            if (n !== null) ctx.logger.info(`neko-memory: migrated legacy PROJECT.md \u2192 SQLite (${n} entries)`);
          }
          const firstText = firstUser.content.filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text ?? "").join(" ");
          const injected = buildInjection(db, ws, sid, firstText, {
            hitTopK: resolved.hitTopK,
            titleMax: resolved.titleMax
          }, resolved.projectDir);
          if (injected) {
            const rewritten = [...decision.messages];
            rewritten.splice(rewritten.indexOf(firstUser), 0, createMemorySnapshotMessage(injected.text, { kind: "initial", ids: injected.injectedIds }));
            ctx.logger.info(`neko-memory: inserted memory snapshot (${injected.text.length} chars) before first user message`);
            return { ...decision, messages: rewritten };
          }
        }
        try {
          if (getDb(ws, resolved.projectDir).isFresh() && !readSeen(ws, sid, resolved.projectDir).has(FIRST_CREATE_NOTICE_SEEN_ID)) {
            const firstUser2 = userMsgs[0];
            markAccessed(ws, sid, [FIRST_CREATE_NOTICE_SEEN_ID], resolved.projectDir);
            const notice = resolveSlotText("first-create-notice", { dbPath: join20(ws, resolved.projectDir, "memory.db"), homePath: homedir8() });
            const rewritten = [...decision.messages];
            rewritten.splice(rewritten.indexOf(firstUser2), 0, createMemoryNoticeMessage(notice));
            ctx.logger.info("neko-memory: first-create notice injected (fresh memory.db)");
            return { ...decision, messages: rewritten };
          }
        } catch {
        }
        return decision;
      }
    }
    if (resolved.promptLang === void 0 && ws) {
      const seen = readSeen(ws, sid, resolved.projectDir);
      if (!seen.has(WELCOME_GUIDE_SEEN_ID)) {
        const lastUser = [...decision.messages].reverse().find((m) => m.source?.kind === "user");
        if (lastUser !== void 0) {
          markAccessed(ws, sid, [WELCOME_GUIDE_SEEN_ID], resolved.projectDir);
          const guide = resolveSlotText("welcome-guide", { homePath: homedir8() });
          const rewritten = [...decision.messages];
          rewritten.splice(rewritten.indexOf(lastUser), 0, createMemoryNoticeMessage(guide));
          ctx.logger.info("neko-memory: first-run lang guide injected as independent notice (promptLang unset)");
          return { ...decision, messages: rewritten };
        }
      }
    }
    if (ws) {
      const lastUser = [...decision.messages].reverse().find((m) => m.source?.kind === "user");
      if (lastUser !== void 0) {
        const text = lastUser.content.filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text ?? "").join(" ");
        const db = getDb(ws, resolved.projectDir);
        const hit = buildHitInjection(db, ws, sid, text, {
          hitTopK: resolved.hitTopK,
          titleMax: resolved.titleMax
        }, resolved.projectDir);
        try {
          pushRecent(ws, sid, text, resolved.projectDir);
        } catch {
        }
        try {
          appendFileSync6(join20(ws, resolved.projectDir, "dream-debug.log"), `[${(/* @__PURE__ */ new Date()).toISOString()}] hit-chain pid=${process.pid} sid=${shortSessionId(sid)} textLen=${text.length} hit=${hit === null ? "null" : "yes"}
`);
        } catch {
        }
        if (hit !== null) {
          const rewritten = [...decision.messages];
          rewritten.splice(rewritten.indexOf(lastUser), 0, createMemorySnapshotMessage(hit.text, { kind: "hit", ids: hit.injectedIds }));
          return { ...decision, messages: rewritten };
        }
        try {
          const \u4ECA\u65E5 = (() => {
            const d = /* @__PURE__ */ new Date();
            const pad = (n) => String(n).padStart(2, "0");
            return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
          })();
          const \u4FE1\u53F7\u6587\u4EF6 = join20(ws, resolved.projectDir, "audit-signal.json");
          let \u4E0A\u6B21 = "";
          try {
            \u4E0A\u6B21 = String(JSON.parse(readFileSync15(\u4FE1\u53F7\u6587\u4EF6, "utf8")).day ?? "");
          } catch {
            \u4E0A\u6B21 = "";
          }
          if (\u4E0A\u6B21 !== \u4ECA\u65E5) {
            const \u62A5\u544A = auditMemories(db);
            const \u771F\u95EE\u9898 = \u62A5\u544A.issues.filter((i) => i.kind === "\u5206\u7C7B\u53EF\u7591").length;
            if (\u62A5\u544A.unclassified >= 3 || \u771F\u95EE\u9898 > 0) {
              writeFileSync8(\u4FE1\u53F7\u6587\u4EF6, JSON.stringify({ day: \u4ECA\u65E5, at: Date.now() }), "utf8");
              const \u63D0\u9192 = `\u3010\u4ECA\u5929\u7684\u8BB0\u5FC6\u5206\u7C7B\u4F53\u68C0\u3011\u672A\u5206\u7C7B ${\u62A5\u544A.unclassified} \u6761\u3001\u5206\u7C7B\u53EF\u7591 ${\u771F\u95EE\u9898} \u6761\u3002\u6709\u7A7A\u65F6\u7528 memory_audit \u770B\u6E05\u5355\uFF0C\u9010\u6761 memory_update \u8865 path\uFF1B\u4E00\u6B21\u505A\u4E0D\u5B8C\u6CA1\u5173\u7CFB\uFF0C\u522B\u4E3A\u5B83\u6253\u65AD\u624B\u4E0A\u7684\u4E8B\u3002`;
              const rewritten = [...decision.messages];
              rewritten.splice(rewritten.indexOf(lastUser), 0, createMemoryNoticeMessage(\u63D0\u9192));
              return { ...decision, messages: rewritten };
            }
          }
        } catch {
        }
      }
      if (Date.now() - t0 > 10) {
        perf(`pre-step hit ${Date.now() - t0}ms list=${hitPerf.list} docs=${hitPerf.docs} score=${hitPerf.score} confirm=${hitPerf.confirm} sid=${shortSessionId(sid)}`);
      }
    }
    return decision;
  };
  const reflectQueuedTurn = /* @__PURE__ */ new Map();
  const MAX_REFLECT_TRACKED = 512;
  ctx.on("agent/turn-stopping", ({ agent, turn }) => {
    try {
      turnStoppingCore(agent, turn);
    } catch (e) {
      try {
        ctx.logger.warn(`neko-memory: turn-stopping \u5904\u7406\u5931\u8D25\uFF08\u5DF2\u5FFD\u7565\uFF09: ${e instanceof Error ? e.message : String(e)}`);
      } catch {
      }
    }
  });
  const turnStoppingCore = (agent, turn) => {
    const t0 = Date.now();
    if (agent.session.header.origin === "subagent") return;
    registerLiveAgent(agent);
    const endReason = lastTurnEndReason(sessionEventsOf(agent.session));
    const dreamTurn = wasDreamTurn(sessionEventsOf(agent.session));
    const wsTs = workspaceOfAgent(agent);
    const sidTs = sessionIdOfAgent(agent);
    if (wsTs) {
      try {
        appendFileSync6(join20(wsTs, resolved.projectDir, "dream-debug.log"), `[${(/* @__PURE__ */ new Date()).toISOString()}] turn-stopping pid=${process.pid} sid=${shortSessionId(sidTs)} reason=${endReason ?? "none"} wasDream=${dreamTurn}
`);
      } catch {
      }
    }
    if (endReason === "aborted" || endReason === "interrupted") {
      if (dreamTurn) abortDream(agent, resolved.projectDir, signalDreamState);
      return;
    }
    if (dreamTurn) {
      if (endReason === "error") {
        try {
          if (wsTs && sidTs) getDb(wsTs, resolved.projectDir).releaseDream(sidTs);
        } catch {
        }
        return;
      }
      advanceDream(agent, resolved.projectDir, signalDreamState, resolved.dream.rulesReviewDays);
      return;
    }
    if (wsTs !== null) {
      try {
        if (dreamSweepBlocked(wsTs) || existsSync15(memoryDbPath(wsTs, resolved.projectDir)) && getDb(wsTs, resolved.projectDir).getMemoryScope(sidTs).dream) return;
      } catch {
      }
    }
    if (!resolved.reflect) return;
    const ws = workspaceOfAgent(agent);
    if (!ws) return;
    const { sawToolCall, lastToolName, sawReflect, turnText } = scanTurn(sessionEventsOf(agent.session));
    if (sawReflect) {
      reflectQueuedTurn.delete(sidTs);
      return;
    }
    if (turn !== void 0 && reflectQueuedTurn.get(sidTs) === turn) return;
    if (!sawToolCall) return;
    if (lastToolName !== void 0 && lastToolName.startsWith("memory_")) return;
    if (consecutiveToolSteps(sessionEventsOf(agent.session)) < resolved.reflectTurns) return;
    const message = buildReflectMessage(ws, turnText, resolved.projectDir);
    if (sendMemoryTurn(agent, message, ws, resolved.projectDir, `reflect sid=${shortSessionId(sidTs)}`)) {
      if (turn !== void 0) {
        reflectQueuedTurn.set(sidTs, turn);
        while (reflectQueuedTurn.size > MAX_REFLECT_TRACKED) {
          const oldest = reflectQueuedTurn.keys().next().value;
          if (oldest === void 0) break;
          reflectQueuedTurn.delete(oldest);
        }
      }
      ctx.logger.info(`neko-memory: reflect sent as standalone turn after ${resolved.reflectTurns}+ tool turns`);
    } else {
      ctx.logger.warn("neko-memory: reflect \u53D1\u9001\u5931\u8D25\uFF08\u672C\u8F6E\u4E0D\u53CD\u601D\uFF0C\u4E0B\u8F6E\u91CD\u8BD5\uFF09");
    }
    if (Date.now() - t0 > 20) perf(`turn-stopping slow ${Date.now() - t0}ms`);
  };
  if (resolved.delegate.modelSpec !== void 0) {
    const spec = resolved.delegate.modelSpec;
    ctx.on("agent/request", async (payload, next) => {
      const config4 = await next();
      const agent = payload?.agent;
      if (agent === void 0 || agent.session?.header?.origin === "subagent") return config4;
      if (!isMemoryTaskTurn(sessionEventsOf(agent.session))) return config4;
      ctx.logger.info(`neko-memory: memory task turn \u2192 model override ${spec.provider ?? "(inherit)"}/${spec.model ?? ""}`);
      return {
        ...config4,
        ...spec.provider !== void 0 ? { provider: spec.provider } : {},
        ...spec.model !== void 0 ? { model: spec.model } : {}
      };
    });
    ctx.logger.info(`neko-memory: model override armed for reflect/dream turns (${spec.provider ?? "(inherit)"}/${spec.model ?? ""})`);
  }
  const stopDream = scheduleDream(ctx, resolved.dream, resolved.projectDir, windowIndex, signalDreamState, dreamSweepBlocked);
  ctx.logger.info(
    `neko-memory: dream scheduled (idle ${resolved.dream.idleMinutes}m, suppress ${resolved.dream.suppressWindows.map((w) => `${w.start}-${w.end}`).join(" ")} lead ${resolved.dream.suppressLeadMinutes}m, every ${resolved.dream.checkMinutes}m, tz ${resolved.dream.timeZone}, rules review ${resolved.dream.rulesReviewDays}d)`
  );
  const routeDisposers = [];
  let routeTimer = 0;
  const tryRegisterDreamRoutes = (attempt) => {
    const ws = ctx.get?.("webServer");
    if (ws !== void 0 && typeof ws.register === "function") {
      const gated = (handler) => (req, res) => authGate(connectionAuthOf(ctx), handler)(req, res);
      const registerOne = (route) => {
        try {
          routeDisposers.push(ctx.effect(() => ws.register(route)));
        } catch (e) {
          ctx.logger.warn(`neko-memory: route ${route.path} \u6CE8\u518C\u5931\u8D25: ${e instanceof Error ? e.message : String(e)}`);
        }
      };
      registerOne({
        kind: "exact",
        path: "/neko-memory/dreamed-sessions",
        handler: gated((_req, res) => {
          void (async () => {
            try {
              const sessionPersistence = ctx.get?.("sessionPersistence");
              const sessions = typeof sessionPersistence?.list === "function" ? await sessionPersistence.list() : [];
              const states = collectDreamStates(sessions, resolved.projectDir);
              writeJson(res, 200, { sessionIds: states.dreamed, dreamingIds: states.dreaming });
            } catch (e) {
              writeJson(res, 500, { ok: false, error: e instanceof Error ? e.message : String(e) });
            }
          })();
        })
      });
      registerOne({
        kind: "exact",
        path: "/neko-memory/dream-events",
        handler: gated((req, res) => broadcast.handle(req, res))
      });
      registerOne({
        kind: "exact",
        path: "/neko-memory/skip-dreams",
        handler: gated((req, res) => {
          void (async () => {
            try {
              if (req.method === "POST") {
                const body = await readJsonBody(req);
                const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
                if (sessionId.length === 0) return writeJson(res, 400, { ok: false, error: "sessionId required" });
                let field = "dream";
                let value = body.skip === true;
                if (body.field !== void 0) {
                  if (body.field !== "dream" && body.field !== "inject" && body.field !== "write") {
                    return writeJson(res, 400, { ok: false, error: "field must be dream|inject|write" });
                  }
                  field = body.field;
                  value = body.value === true;
                }
                const ws2 = await resolveWorkspaceForSession(ctx, sessionId);
                if (ws2 === null) return writeJson(res, 404, { ok: false, error: "unknown session (no workspace)" });
                getDb(ws2, resolved.projectDir).setMemoryScopeField(sessionId, field, value);
                if (field === "dream") broadcast.broadcast(sessionId, value ? "skip" : "unskip");
                broadcast.broadcastScope(sessionId, field, value);
                ctx.logger.info(`neko-memory: memory scope ${field}=${value ? "on" : "off"} for ${shortSessionId(sessionId)}`);
                return writeJson(res, 200, { ok: true, field, value });
              }
              const workspaces = /* @__PURE__ */ new Set();
              for (const [, w] of windowIndex) {
                if (typeof w === "string" && w.length > 0) workspaces.add(w);
              }
              const ids = /* @__PURE__ */ new Set();
              const scopes = [];
              for (const w of workspaces) {
                if (!existsSync15(memoryDbPath(w, resolved.projectDir))) continue;
                try {
                  for (const sc of getDb(w, resolved.projectDir).listMemoryScopes()) {
                    scopes.push({ sessionId: sc.session_id, dream: sc.dream, inject: sc.inject, write: sc.write });
                    if (sc.dream) ids.add(sc.session_id);
                  }
                } catch {
                }
              }
              writeJson(res, 200, { sessionIds: [...ids], scopes });
            } catch (e) {
              writeJson(res, 500, { ok: false, error: e instanceof Error ? e.message : String(e) });
            }
          })();
        })
      });
      ctx.logger.info("neko-memory: dreamed-sessions snapshot + dream-events SSE + skip-dreams routes registered (behind auth gate)");
      return;
    }
    if (attempt < 20) {
      routeTimer = setTimeout(() => tryRegisterDreamRoutes(attempt + 1), 1e3);
    } else {
      ctx.logger.warn("neko-memory: webServer \u670D\u52A1 20s \u5185\u672A\u5C31\u7EEA\uFF0C\u4F1A\u8BDD\u5217\u8868 dream \u56FE\u6807\u6570\u636E\u8DEF\u7531\u672A\u6CE8\u518C");
    }
  };
  tryRegisterDreamRoutes(0);
  const commandDisposers = [];
  let commandTimer = 0;
  const tryRegisterDreamCommand = (attempt) => {
    const commands = ctx.get?.("commands");
    if (commands !== void 0 && typeof commands.register === "function") {
      try {
        commandDisposers.push(ctx.effect(() => commands.register(dreamCommandDefinition(ctx, resolved.projectDir, signalDreamState, () => resolved.dream.rulesReviewDays, dreamSweepBlocked))));
        ctx.logger.info("neko-memory: /dream user command registered");
      } catch (e) {
        ctx.logger.warn(`neko-memory: /dream \u547D\u4EE4\u6CE8\u518C\u5931\u8D25: ${e instanceof Error ? e.message : String(e)}`);
      }
      try {
        commandDisposers.push(ctx.effect(() => commands.register(trustCommandDefinition())));
        ctx.logger.info("neko-memory: /neko-trust user command registered");
      } catch (e) {
        ctx.logger.warn(`neko-memory: /neko-trust \u547D\u4EE4\u6CE8\u518C\u5931\u8D25: ${e instanceof Error ? e.message : String(e)}`);
      }
      return;
    }
    if (attempt < 20) {
      commandTimer = setTimeout(() => tryRegisterDreamCommand(attempt + 1), 1e3);
    } else {
      ctx.logger.warn("neko-memory: commands \u670D\u52A1 20s \u5185\u672A\u5C31\u7EEA\uFF0C/dream \u7528\u6237\u547D\u4EE4\u672A\u6CE8\u518C\uFF08memory_dream \u5DE5\u5177\u4E0D\u53D7\u5F71\u54CD\uFF09");
    }
  };
  tryRegisterDreamCommand(0);
  ctx.on("dispose", () => {
    for (const dispose of toolDisposers) {
      try {
        dispose();
      } catch {
      }
    }
    for (const dispose of routeDisposers) {
      try {
        dispose();
      } catch {
      }
    }
    for (const dispose of commandDisposers) {
      try {
        dispose();
      } catch {
      }
    }
    clearTimeout(routeTimer);
    clearTimeout(commandTimer);
    stopDream();
    disposeDreamHeartbeats();
    broadcast.dispose();
    try {
      closeAllDbs();
    } catch {
    }
  });
}
export {
  config as Config,
  DEFAULT_HOME_DIR,
  DEFAULT_LANG,
  DREAM_DELEGATE_MARKER,
  DREAM_MARKER,
  GLOBAL_PROJECT_CANON,
  GLOBAL_PROJECT_CANON_EN,
  HOME_LOGS,
  LEVELS,
  LIVE_CONFIG_KEYS,
  LIVE_DREAM_KEYS,
  LOG_RETENTION_MS,
  MAX_RECENT,
  MAX_REINJECT_PROJECTS,
  MAX_REINJECT_WRITTEN,
  META_SECTION_NAME2 as META_SECTION_NAME,
  MemoryDb,
  PERF_LOG_ROTATE_BYTES,
  PLUGIN_SOURCE,
  PROJECT_SUBCATEGORIES,
  REFLECT_DELEGATE_MARKER,
  REFLECT_DONE_DELEGATE_MARKER,
  REFLECT_MARKER,
  ROTATE_LOGS,
  SETTINGS_NS,
  SLOTS,
  TIME_OF_DAY_RE,
  abortDream,
  activeHomeDir,
  advanceDream,
  apply,
  applyCount,
  applyLiveConfig,
  authGate,
  backupMemoryDb,
  buildDreamMessage,
  buildHitInjection,
  buildInjection,
  buildProjectSectionText,
  buildReflectMessage,
  buildReinjection,
  clearReinjectPending,
  closeAllDbs,
  collectDreamRounds,
  collectDreamStates,
  config,
  connectionAuthOf,
  consecutiveToolSteps,
  createMemoryNoticeMessage,
  createMemorySnapshotMessage,
  dreamCommandDefinition,
  dreamSweepOnce,
  dreamSweepTick,
  dshHomeDir,
  encodeMetaSection,
  evtCount,
  fillTemplate,
  findSimilar,
  getCurrentProject,
  getDb,
  getMemoryGuide,
  getPromptLang,
  globalProjectMarker,
  handleMemoryTurnFailure,
  headerOf,
  homeDirPresets,
  homeDirPresetsDefault,
  hourInTimeZone,
  inject,
  isDreamSuppressed,
  isGlobalProject,
  isGlobalScope,
  isMemoryTaskTurn,
  isReinjectPending,
  isSubagentAgent,
  keyedValue,
  lastPerfLog,
  lastTurnEndReason,
  liveConfigReader,
  loadWindowIndex,
  looksLikeCorrection,
  markAccessed,
  markInjected,
  markProjectQueried,
  markReinjectPending,
  markSearched,
  markWritten,
  memoryDbPath,
  mergeConfigLayer,
  migrateLegacy,
  minutesInTimeZone,
  name,
  newId,
  normalizeWorkspacePath2 as normalizeWorkspacePath,
  noteActivity,
  parseModelSpec,
  perf,
  perfBoot,
  perfEvent,
  persistWindowIndex,
  pluginRootDir,
  projectCovers,
  projectLabel,
  projectList,
  pushRecent,
  readConfigRoot,
  readInjected,
  readJsonBody,
  readProjectQueried,
  readRecent,
  readSeen,
  readWritten,
  recencyWeight,
  recoverInterruptedDream,
  registerMemoryTools,
  relativeTime,
  releaseSeen,
  resolveConfig,
  resolveHomeDir,
  resolveSlotText,
  resolveWorkspaceForSession,
  resumeAndDream,
  scanTurn,
  search,
  sessionEventsOf,
  sessionIdOfAgent,
  sessionsFile,
  setActiveHomeDir,
  setCurrentProject,
  setMemoryToolGate,
  setPromptLang,
  startWindowDream,
  stemEn,
  sweepHomeLogs,
  switchHomeDir,
  tokenize,
  topicDrift,
  validateConfigUserLayer,
  wasDreamTurn,
  windowIndex,
  windowNeedsDream,
  withLater,
  workspaceDisabledMatch,
  workspaceOfAgent,
  writeJson
};
//# sourceMappingURL=index.js.map
