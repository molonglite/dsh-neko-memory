/**
 * 主库叠加（2026-12-05 主人拍板「2」：各工作区各写各的库，只有检索时候选里叠主库）。
 *
 * 主库 = 第一次登记的那个工作区库（正常就是聊天用的那个，条目最多）。
 * ponytail: 先到先得，登记错了改 <全局家>/primary.json 里的 workspace 就换回来。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { activeHomeDir } from '../home-dir.js'
import { getDb } from './path.js'
import type { MemoryRow } from './schema.js'

type 记录 = { workspace: string; dir: string }

const 文件 = (home: string): string => join(home, 'primary.json')

export function 读主库(home: string = activeHomeDir()): 记录 | null {
  try {
    const j = JSON.parse(readFileSync(文件(home), 'utf8')) as 记录
    if (j && typeof j.workspace === 'string' && j.workspace) {
      return { workspace: j.workspace, dir: j.dir || '.neko-memory' }
    }
  } catch {
    // 没登记过或文件坏了 —— 下面按「第一个来问的」登记
  }
  return null
}

/** 手动把某个工作区登记成主库（memory_primary 用）：先到先得登记错了就靠它换回来。 */
export function 设主库(workspace: string, dir: string, home: string = activeHomeDir()): void {
  登记(home, workspace, dir)
}

function 登记(home: string, workspace: string, dir: string): void {
  try {
    mkdirSync(dirname(文件(home)), { recursive: true })
    writeFileSync(文件(home), JSON.stringify({ workspace, dir }, null, 2), 'utf8')
  } catch {
    // 登记失败只是不叠加，别影响检索主流程
  }
}

/** 主库里的 active 条目（不含当前库自己）；第一次调用时把当前工作区登记为主库。 */
export function 主库行(workspace: string, dir: string, home: string = activeHomeDir()): MemoryRow[] {
  const p = 读主库(home)
  if (!p) {
    // 只有当前库里真有东西才配当主库：测试和临时工作区的空库不该抢这个位置
    // （2026-12-05 首次上线就被 tests 的 tmp 工作区抢走过一次）。
    try {
      const 本库 = getDb(workspace, dir)
      if (本库.list('fact', { status: 'active' }).length > 0 || 本库.list('lesson', { status: 'active' }).length > 0) {
        登记(home, workspace, dir)
      }
    } catch {
      // 读不动就当没资格，下次再说
    }
    return []
  }
  if (p.workspace === workspace) return []
  try {
    const db = getDb(p.workspace, p.dir)
    return [
      ...db.list('fact', { status: 'active' }),
      ...db.list('lesson', { status: 'active' }),
      ...db.list('topic', { status: 'active' }),
      ...db.list('project', { status: 'active' }),
    ]
  } catch {
    return []
  }
}
