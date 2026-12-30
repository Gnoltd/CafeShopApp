import { readdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { resolve } from "node:path"

type SqliteStatement = {
  all: (...params: unknown[]) => unknown[]
  run: (...params: unknown[]) => { changes?: number | bigint }
}

type SqliteDatabase = {
  exec: (sql: string) => void
  prepare: (sql: string) => SqliteStatement
  close: () => void
}

const requireNode = createRequire(import.meta.url)

/**
 * Real in-memory SQLite shim implementing the Cloudflare `D1Database` API
 * (`prepare`, `bind`, `first`, `all`, `run`, `batch`) loaded with the exact
 * `db/d1/migrations/` files (including foreign keys, CHECKs, and triggers).
 */
export function createRealSqliteD1(): { db: D1Database; close: () => void } {
  const { DatabaseSync } = requireNode("node:sqlite") as {
    DatabaseSync: new (path: string) => SqliteDatabase
  }
  const sqlite = new DatabaseSync(":memory:")
  sqlite.exec("PRAGMA foreign_keys = ON;")

  const migrationsDir = resolve(process.cwd(), "db/d1/migrations")
  const migrationFiles = readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
  for (const file of migrationFiles) {
    sqlite.exec(readFileSync(resolve(migrationsDir, file), "utf8"))
  }

  type BoundStmt = {
    sql: string
    params: unknown[]
    bind: (...next: unknown[]) => BoundStmt
    first: <T = unknown>() => Promise<T | null>
    all: <T = unknown>() => Promise<{ results: T[] }>
    run: () => Promise<{ success: boolean; meta: { changes: number } }>
  }

  function execStatement(sql: string, params: unknown[]) {
    const stmt = sqlite.prepare(sql)
    const trimmed = sql.trim().toUpperCase()
    if (trimmed.startsWith("SELECT") || trimmed.includes("RETURNING")) {
      const rows = stmt.all(...params)
      return { results: rows, changes: rows.length }
    }
    const info = stmt.run(...params)
    return { results: [], changes: Number(info.changes ?? 0) }
  }

  function makeStmt(sql: string, params: unknown[] = []): BoundStmt {
    return {
      sql,
      params,
      bind(...next: unknown[]) {
        return makeStmt(sql, next)
      },
      async first<T = unknown>() {
        const { results } = execStatement(sql, params)
        return (results[0] as T | undefined) ?? null
      },
      async all<T = unknown>() {
        const { results } = execStatement(sql, params)
        return { results: results as T[] }
      },
      async run() {
        const { changes } = execStatement(sql, params)
        return { success: true, meta: { changes } }
      },
    }
  }

  const db = {
    prepare(sql: string) {
      return makeStmt(sql)
    },
    async batch(statements: BoundStmt[]) {
      sqlite.exec("BEGIN")
      try {
        const out = statements.map((s) => {
          const { results, changes } = execStatement(s.sql, s.params)
          return { results, success: true, meta: { changes } }
        })
        sqlite.exec("COMMIT")
        return out
      } catch (err) {
        sqlite.exec("ROLLBACK")
        throw err
      }
    },
  }

  return {
    db: db as unknown as D1Database,
    close: () => sqlite.close(),
  }
}
