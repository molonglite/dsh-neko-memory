/** neko-memory - db/path (split 2026-12). */

import { randomUUID } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fillTemplate, getPromptLang, keyedValue } from '../prompt-loader.js'
import { registerCreatedWorkspace, trustWorkspace } from '../trust.js'
import { memoryDbPath, isSharedMemory } from './schema.js'
import { MemoryDb } from './memory-db.js'

export const dbCache = new Map<string, MemoryDb>()

/** 改名升级：旧工作区库目录（.dsh-<旧名>）→ 新目录，只复制不删除。返回是否真迁了。 */
export function migrateLegacyWorkspace(workspace: string, dir: string): boolean {
  if (dir !== '.neko-memory') return false
  const key = `${workspace}\u0000${dir}`
  if (migratedWorkspaces.has(key)) return false
  migratedWorkspaces.add(key)
  try {
    const legacyDir = join(workspace, '.dsh-' + ['me', 'ow'].join(''))
    if (!existsSync(legacyDir)) return false
    const target = join(workspace, dir)
    if (existsSync(join(target, 'memory.db'))) return false
    mkdirSync(target, { recursive: true })
    cpSync(legacyDir, target, { recursive: true, force: false, errorOnExist: false })
    return true
  } catch {
    return false // 迁不动就按新库走，绝不挡启动
  }
}

export const migratedWorkspaces = new Set<string>()

/** 取工作区 DB（缓存复用）。workspace = 项目根（cwd）。 */
export function getDb(workspace: string, dir = '.neko-memory'): MemoryDb {
  const key = `${workspace}\u0000${dir}`
  let db = dbCache.get(key)
  if (!db) {
    const migrated = migrateLegacyWorkspace(workspace, dir)
    const path = memoryDbPath(workspace, dir)
    const creating = !existsSync(path)
    // 共享库第一次建：把当前工作区原来的库整体复制过去（只复制、旧的不删），
    // 这样切到共享模式时这边 1000 多条记忆不用重新录。
    if (creating && isSharedMemory()) {
      const legacy = join(workspace, dir, 'memory.db')
      if (existsSync(legacy)) {
        mkdirSync(dirname(path), { recursive: true })
        cpSync(legacy, path)
      }
    }
    // 信任门（#64）：memory.db 不存在 = 即将由本插件创建的空库。当时 .neko-memory
    // 目录为空/不存在 → 登记为「本机创建」（受信任）；目录里已有预置文件（PROJECT.md /
    // sessions/ / memory.db.bak 等）→ 不登记，保持未信任等 /neko-trust。
    db = new MemoryDb(path)
    // 共享库（跨工作区）在全局家 shared/ 下，工作区里预置的 .neko-memory 影响不到它，
    // 所以直接登记信任；不共享时照旧走「空目录才登记」的判定。
    if (isSharedMemory()) trustWorkspace(workspace, 'created-empty')
    else if (creating) registerCreatedWorkspace(workspace, dir)
    else if (migrated) trustWorkspace(workspace, 'legacy-migrated')
    dbCache.set(key, db)
  }
  return db
}

export function closeAllDbs(): void {
  for (const db of dbCache.values()) db.close()
  dbCache.clear()
}

/** 记忆库备份（issue #37 增量②）：memory.db → memory.db.bak 单文件轮转。
 *  mtime 判增量（bak 不旧于数据即跳过）——WAL 模式下写入落在 -wal 文件、主库
 *  mtime 可能不动，所以取 db 与 -wal 的较新者。VACUUM INTO 不能覆盖已存在文件 →
 *  先写 .tmp 再 rename 原子替换。失败返回 false（备份是兜底措施，绝不影响主流程）。 */
export function backupMemoryDb(workspace: string, dir = '.neko-memory'): boolean {
  try {
    const dbPath = memoryDbPath(workspace, dir)
    if (!existsSync(dbPath)) return false
    const bakPath = `${dbPath}.bak`
    let dataMtime = statSync(dbPath).mtimeMs
    const walPath = `${dbPath}-wal`
    if (existsSync(walPath)) dataMtime = Math.max(dataMtime, statSync(walPath).mtimeMs)
    if (existsSync(bakPath) && statSync(bakPath).mtimeMs >= dataMtime) return false
    const tmp = `${bakPath}.tmp`
    getDb(workspace, dir).vacuumInto(tmp)
    renameSync(tmp, bakPath)
    return true
  } catch {
    return false
  }
}

/** dream 子 agent 的 DB 定位通道：子 agent 会话可能无 cwd，dream 运行时临时挂载。 */
export let dreamWorkspace: string | null = null
export function setDreamWorkspace(ws: string | null): void {
  dreamWorkspace = ws
}
export function getDreamWorkspace(): string | null {
  return dreamWorkspace
}

