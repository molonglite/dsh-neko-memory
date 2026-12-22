// 把当前记忆库原样快照一份，并把原话块单独导出成 JSONL。
// 用法：node scripts/archive-evidence.mjs [memory.db路径] [输出目录]
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dbPath = process.argv[2] ?? 'D:/deepseekHARDNESS/对话/.neko-memory/memory.db'
const outDir = process.argv[3] ?? 'D:/鱼梓记忆库/证据归档'
mkdirSync(outDir, { recursive: true })
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')
const db = new DatabaseSync(dbPath)
const snapshot = join(outDir, `memory-snapshot-${stamp}.db`)
db.exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`)
const rows = db.prepare('SELECT * FROM chunks ORDER BY id').all()
writeFileSync(join(outDir, `chunks-${stamp}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
console.log(JSON.stringify({ snapshot, chunks: rows.length, out: join(outDir, `chunks-${stamp}.jsonl`) }))
db.close()
