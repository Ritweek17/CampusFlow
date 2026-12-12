import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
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
  private db: DatabaseSync;
  private query: string;
  private params: unknown[] = [];

  constructor(db: DatabaseSync, query: string) {
    this.db = db;
    this.query = query;
  }

  bind(...values: unknown[]): D1LikePreparedStatement {
    this.params = values;
    return this;
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const stmt = this.db.prepare(this.query);
    const row = stmt.get(...toSqlParams(this.params)) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (colName) {
      return (row[colName] as T) ?? null;
    }
    return row as T;
  }

  async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
    const stmt = this.db.prepare(this.query);
    const rows = stmt.all(...toSqlParams(this.params)) as T[];
    return { results: rows };
  }

  async run(): Promise<{ success: boolean; meta?: Record<string, unknown> }> {
    const stmt = this.db.prepare(this.query);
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

export class LocalSqliteD1Adapter implements D1LikeDatabase {
  private db: DatabaseSync;

  constructor(dbFilePath: string) {
    const dir = path.dirname(dbFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(dbFilePath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
  }

  prepare(query: string): D1LikePreparedStatement {
    return new LocalSqlitePreparedStatement(this.db, query);
  }

  async exec(query: string): Promise<void> {
    this.db.exec(query);
  }

  applyMigrationFile(sqlPath: string): void {
    const sql = fs.readFileSync(sqlPath, 'utf-8');
    this.db.exec(sql);
  }
}
