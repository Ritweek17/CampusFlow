import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import type { D1LikeDatabase, D1LikePreparedStatement } from '../worker/lib/types.ts';

function toSqlParams(values: unknown[]): SQLInputValue[] {
  return values.map((v) => {
    if (v === undefined || v === null) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'number' || typeof v === 'string' || typeof v === 'bigint') return v;
    if (v instanceof Uint8Array) return v;
    return String(v);
  });
}

class LocalSqlitePreparedStatement implements D1LikePreparedStatement {
  private getStatement: () => StatementSync;
  private params: unknown[] = [];

  constructor(getStatement: () => StatementSync) {
    this.getStatement = getStatement;
  }

  bind(...values: unknown[]): D1LikePreparedStatement {
    this.params = values;
    return this;
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const stmt = this.getStatement();
    const row = stmt.get(...toSqlParams(this.params)) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (colName) {
      return (row[colName] as T) ?? null;
    }
    return row as T;
  }

  async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
    const stmt = this.getStatement();
    const rows = stmt.all(...toSqlParams(this.params)) as T[];
    return { results: rows };
  }

  async run(): Promise<{ success: boolean; meta?: Record<string, unknown> }> {
    const stmt = this.getStatement();
    const result = stmt.run(...toSqlParams(this.params));
    return {
      success: true,
      meta: {
        changes: Number(result.changes),
        lastInsertRowid: Number(result.lastInsertRowid),
      },
    };
  }
}

const MAX_STATEMENT_CACHE = 200;

export class LocalSqliteD1Adapter implements D1LikeDatabase {
  private db: DatabaseSync;
  private statementCache = new Map<string, StatementSync>();

  constructor(dbFilePath: string) {
    const dir = path.dirname(dbFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(dbFilePath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA cache_size = -16000;');
    this.db.exec('PRAGMA temp_store = MEMORY;');
  }

  private getOrPrepare(query: string): StatementSync {
    const cached = this.statementCache.get(query);
    if (cached) return cached;
    const stmt = this.db.prepare(query);
    if (this.statementCache.size >= MAX_STATEMENT_CACHE) {
      const oldestKey = this.statementCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.statementCache.delete(oldestKey);
      }
    }
    this.statementCache.set(query, stmt);
    return stmt;
  }

  prepare(query: string): D1LikePreparedStatement {
    return new LocalSqlitePreparedStatement(() => this.getOrPrepare(query));
  }

  async exec(query: string): Promise<void> {
    this.statementCache.clear();
    this.db.exec(query);
  }

  applyMigrationFile(sqlPath: string): void {
    const sql = fs.readFileSync(sqlPath, 'utf-8');
    this.statementCache.clear();
    this.db.exec(sql);
  }
}
