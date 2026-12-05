/** neko-memory — 工具面聚合入口（registerMemoryTools + barrel 导出）。 */

import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { rememberTool } from './remember.js'
import { searchTool } from './search.js'
import { findSimilarTool } from './find-similar.js'
import { dedupTool } from './dedup.js'
import { readTool } from './read.js'
import { updateTool } from './update.js'
import { projectTool } from './project.js'
import { homeTool } from './home.js'
import { treeTool } from './tree.js'
import { auditTool } from './audit.js'
import { primaryTool } from './primary.js'
import { recallTool } from './recall.js'

export * from './shared.js'
export * from './remember.js'
export * from './search.js'
export * from './find-similar.js'
export * from './dedup.js'
export * from './read.js'
export * from './update.js'
export * from './project.js'
export * from './home.js'
export * from './tree.js'
export * from './audit.js'
export * from './primary.js'
export * from './recall.js'

export function registerMemoryTools(register: (t: ToolDefinition) => void, dir = '.neko-memory'): void {  // 门控判定器经 setMemoryToolGate 注入（apply 期设置；工具工厂签名保持不变）。
  register(rememberTool(dir))
  register(searchTool(dir))
  register(findSimilarTool(dir))
  register(readTool(dir))
  register(updateTool(dir))
  register(projectTool(dir))
  register(treeTool(dir))
  register(auditTool(dir))
  register(primaryTool(dir))
  register(dedupTool(dir))
  register(recallTool())
  register(homeTool())
}
