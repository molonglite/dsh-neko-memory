/**
 * 记忆库自动备份（插件内置，不依赖外部脚本/计划任务）。
 *
 * 为什么要有：`.neko-memory/memory.db` 在工作区里，最容易被误删、被 checkout 覆盖、被重建。
 * 备份脚本放在个人目录里的话，别人装这个插件就没有保护——所以放进包里。
 *
 * 快照怎么拍：`VACUUM INTO`。它让 SQLite 自己写一份一致的副本，会把 `-wal` 里还没 checkpoint
 * 的数据一起并进去；直接 copy 文件会丢 wal（实测 wal 能有 4MB，比库本身还大）。
 *
 * 落点：默认 `<记忆家目录>/backups/<工作区短标签>/mem-YYYYMMDD.db`，每天一份、留 keep 份。
 *
 * 周备份是**另外一套、放到 DSH 之外**（`weeklyDir`）：它防的不是「库写坏了」，而是
 * 「整个 DSH 被卸了/被清了/盘被格了」——那种情况下日备份也会一起没，所以周备份必须落在
 * 跟 DSH 无关的目录里（比如 `D:\\backups\\memory-weekly`），也要有自己独立的份数（weeklyKeep）。
 *
 * 想存到 DSH 目录之外，在记忆家目录放一个 `backup-dir.json`：
 * `{"dir":"D:\\\\backups\\\\memory","keep":3,"weeklyDir":"D:\\\\backups\\\\memory-weekly","weeklyKeep":8}`。
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { 脚印行 } from './core/footprint.js'

export interface BackupConfig {
  /** 备份根目录；不填就是 `<homeDir>/backups` */
  dir?: string
  /** 每天留几份 */
  keep?: number
  /** 周备份自己的根目录（放 DSH 之外，防整包被删）；不填就是 `<dir>/weekly` */
  weeklyDir?: string
  /** 周备份留几份；0 = 不存周备份 */
  weeklyKeep?: number
}

export interface BackupReport {
  done: string[]
  skipped: string[]
  failed: { db: string; error: string }[]
  pruned: string[]
  /** 备份演练：每次拍完都真的打开副本验一遍（能不能开、quick_check 过不过、有没有行） */
  drills: { file: string; ok: boolean; rows: number; error?: string }[]
}

const 默认keep = 3
// 周备份是最后一道保险，默认开、留 8 周（和日备份的滚动 3 天互不影响）。
const 默认weeklyKeep = 8

/** 读 `backup-dir.json`（可选，坏了就当没有）。 */
export function readBackupConfig(homeDir: string): BackupConfig {
  const file = join(homeDir, 'backup-dir.json')
  if (!existsSync(file)) return {}
  try {
    const raw = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
    const o = JSON.parse(raw) as Record<string, unknown>
    const cfg: BackupConfig = {}
    if (typeof o.dir === 'string' && o.dir.trim()) cfg.dir = o.dir.trim()
    if (typeof o.keep === 'number' && Number.isFinite(o.keep)) cfg.keep = Math.max(1, Math.floor(o.keep))
    if (typeof o.weeklyDir === 'string' && o.weeklyDir.trim()) cfg.weeklyDir = o.weeklyDir.trim()
    if (typeof o.weeklyKeep === 'number' && Number.isFinite(o.weeklyKeep)) cfg.weeklyKeep = Math.max(0, Math.floor(o.weeklyKeep))
    return cfg
  } catch {
    return {}
  }
}

/** 工作区路径 → 目录短标签（可读 + 唯一），避免两个同名目录撞在一起。 */
export function workspaceSlug(workspace: string): string {
  const norm = workspace.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const tail = basename(norm).replace(/[^\p{L}\p{N}_.-]+/gu, '-').slice(0, 24) || 'ws'
  const hash = createHash('sha1').update(norm).digest('hex').slice(0, 8)
  return `${tail}-${hash}`
}

function 日期戳(now: number): string {
  const d = new Date(now)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
}

/** 拍一份快照；返回字节数。目标已存在时直接返回 0（同一天不重复拍）。 */
export function snapshot(dbPath: string, destFile: string): number {
  if (existsSync(destFile)) return 0
  mkdirSync(dirname(destFile), { recursive: true })
  const db = new DatabaseSync(dbPath)
  try {
    // VACUUM INTO 的路径写死在 SQL 里，单引号要转义成两个
    db.exec(`VACUUM INTO '${destFile.replace(/'/g, "''")}'`)
  } finally {
    db.close()
  }
  return existsSync(destFile) ? statSync(destFile).size : 0
}

/**
 * 备份演练：把刚拍的那份**真当备份用一遍**——打开它、跑 quick_check、数一下有没有数据。
 * 只写不读的备份等于没备份：文件在、但可能是 0 字节或半截（VACUUM INTO 中途失败），
 * 等真出事那天才发现就晚了。借的是「如故」那条每日/每周自动备份 + 定期演练恢复的思路。
 */
export function 验快照(file: string): { ok: boolean; rows: number; error?: string } {
  if (!existsSync(file)) return { ok: false, rows: 0, error: '备份文件不存在' }
  let db: DatabaseSync | null = null
  try {
    db = new DatabaseSync(file, { readOnly: true })
    const check = db.prepare('PRAGMA quick_check').get() as Record<string, unknown> | undefined
    const 结论 = String(Object.values(check ?? {})[0] ?? '')
    if (结论 && 结论 !== 'ok') return { ok: false, rows: 0, error: `quick_check: ${结论}` }
    // 数一下记忆总行数：八张层表加起来的条数，0 行说明这份副本是空的
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all() as { name: string }[]
    let rows = 0
    for (const t of tables) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(t.name)) continue
      const r = db.prepare(`SELECT COUNT(*) AS n FROM "${t.name}"`).get() as { n: number } | undefined
      rows += Number(r?.n ?? 0)
    }
    return { ok: true, rows }
  } catch (error) {
    return { ok: false, rows: 0, error: String((error as Error)?.message ?? error) }
  } finally {
    try {
      db?.close()
    } catch {
      /* 关不上也没关系 */
    }
  }
}

function 清理(destDir: string, keep: number): string[] {  if (!existsSync(destDir)) return []
  const files = readdirSync(destDir)
    .filter((f) => /^mem-\d{8}\.db$/.test(f))
    .sort()
    .reverse()
  const out: string[] = []
  for (const f of files.slice(keep)) {
    try {
      rmSync(join(destDir, f), { force: true })
      out.push(join(destDir, f))
    } catch {
      /* 删不掉就算了，下次再试 */
    }
  }
  return out
}

/**
 * 给多个工作区的记忆库各拍一份日备份（同一天只拍一次），周一额外拍周备份，并清理超额份数。
 * 全程吞异常：备份失败不该影响插件本体运行。
 */
export function runBackups(opts: {
  workspaces: string[]
  projectDir: string
  homeDir: string
  config?: BackupConfig
  now?: number
}): BackupReport {
  脚印行('start backup.run')
  const now = opts.now ?? Date.now()
  const cfg = opts.config ?? readBackupConfig(opts.homeDir)
  const root = cfg.dir || join(opts.homeDir, 'backups')
  const keep = cfg.keep ?? 默认keep
  const weeklyRoot = cfg.weeklyDir || join(root, 'weekly')
  const weeklyKeep = cfg.weeklyKeep ?? 默认weeklyKeep
  const stamp = 日期戳(now)
  const 是周一 = new Date(now).getDay() === 1
  const report: BackupReport = { done: [], skipped: [], failed: [], pruned: [], drills: [] }

  const seen = new Set<string>()
  for (const ws of opts.workspaces) {
    if (!ws || seen.has(ws)) continue
    seen.add(ws)
    const dbPath = join(ws, opts.projectDir, 'memory.db')
    if (!existsSync(dbPath)) continue

    const slug = workspaceSlug(ws)
    const dailyDir = join(root, slug)
    const daily = join(dailyDir, `mem-${stamp}.db`)
    try {
      const size = snapshot(dbPath, daily)
      if (size > 0) report.done.push(daily)
      else report.skipped.push(daily)
      // 演练只验「这次新拍的」：跳过时那份早验过了，不必每天再开一遍
      if (size > 0) report.drills.push({ file: daily, ...验快照(daily) })
      report.pruned.push(...清理(dailyDir, keep))

      if (是周一 && weeklyKeep > 0) {
        // 周备份走独立根目录（默认放在 dir 兄弟位置的 weekly/ 下，配置里给了 weeklyDir 就用它）
        const weeklyDir = join(weeklyRoot, slug)
        const weekly = join(weeklyDir, `mem-${stamp}.db`)
        const wsize = snapshot(dbPath, weekly)
        if (wsize > 0) {
          report.done.push(weekly)
          report.drills.push({ file: weekly, ...验快照(weekly) })
        }
        report.pruned.push(...清理(weeklyDir, weeklyKeep))
      }
    } catch (error) {
      report.failed.push({ db: dbPath, error: String((error as Error)?.message ?? error) })
    }
  }
  脚印行('end   backup.run')
  return report
}
