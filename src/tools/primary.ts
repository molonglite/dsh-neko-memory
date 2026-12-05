/** neko-memory — 工具：primary（看/换跨工作区检索的主库）。 */

import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { 读主库, 设主库 } from '../store/primary.js'
import { refuseOrThrow, workspaceOf } from './shared.js'

/**
 * 主库是「先到先得」的：第一个攒到 fact/lesson 的工作区当主库。
 * 碎工作区先记了两条就把主库抢走的情况没法自动判断，所以留这个工具手换。
 */
export function primaryTool(dir: string): ToolDefinition {
  return {
    name: 'memory_primary',
    description:
      '看/换跨工作区检索的主库：检索时会额外叠主库里的 active 条目（各工作区仍各写各的库）。不带参数报告当前主库；传 set:true 把当前工作区设为主库。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        set: { type: 'boolean', description: 'true = 把当前工作区登记为主库；不传只报告' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['text'],
        properties: { text: { type: 'string' } },
      },
      render: (_args, value) => {
        const v = value as { text?: unknown }
        return [{ type: 'text' as const, text: typeof v.text === 'string' ? v.text : '（空）' }]
      },
    },
    async execute(args: unknown, exec: ToolRunContext) {
      refuseOrThrow('read', exec)
      const workspace = workspaceOf(exec)
      if (!workspace) throw new Error('memory_primary: 无法确定工作区（会话无 cwd）')
      const set = (args as { set?: unknown })?.set === true
      if (set) {
        设主库(workspace, dir)
        return { text: `主库已设为当前工作区：${workspace}（库目录 ${dir}）` }
      }
      const p = 读主库()
      if (!p) return { text: '还没登记主库：第一个攒到 fact/lesson 的工作区会自动成为主库。' }
      return {
        text:
          `主库：${p.workspace}（库目录 ${p.dir}）` +
          (p.workspace === workspace ? '\n当前工作区就是主库。' : `\n当前工作区是 ${workspace}，检索时会叠主库的条目。`),
      }
    },
  }
}
