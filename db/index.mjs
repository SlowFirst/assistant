// 存储层：SQLite（官方 wasm 构建），整库导出到单个文件。
// 选 wasm 而不是 better-sqlite3：本机没有 MSVC 构建工具，原生模块装不上。
// 代价是每次写入要把整库导出落盘；单用户数据量（万级行）下无感。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.join(HERE, 'migrations');

let sqlite3Promise = null;

/** wasm 初始化只做一次，多个 Store 共用。 */
export function getSqlite() {
  if (!sqlite3Promise) sqlite3Promise = sqlite3InitModule();
  return sqlite3Promise;
}

export async function openStore(file) {
  const sqlite3 = await getSqlite();
  fs.mkdirSync(path.dirname(file), { recursive: true });

  const db = new sqlite3.oo1.DB(':memory:', 'c');
  if (fs.existsSync(file) && fs.statSync(file).size > 0) {
    const bytes = new Uint8Array(fs.readFileSync(file));
    const ptr = sqlite3.wasm.allocFromTypedArray(bytes);
    sqlite3.capi.sqlite3_deserialize(
      db.pointer,
      'main',
      ptr,
      bytes.byteLength,
      bytes.byteLength,
      sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE,
    );
  }

  const store = new Store(sqlite3, db, file);
  store.migrate();
  return store;
}

export class Store {
  constructor(sqlite3, db, file) {
    this.sqlite3 = sqlite3;
    this.db = db;
    this.file = file;
    this.dirty = false;
  }

  all(sql, params = []) {
    return this.db.exec({ sql, bind: params, rowMode: 'object', returnValue: 'resultRows' });
  }

  get(sql, params = []) {
    return this.all(sql, params)[0];
  }

  run(sql, params = []) {
    this.db.exec({ sql, bind: params });
    // oo1.DB 没有 lastInsertRowid()，要用 SQL 取；changes() 是方法。
    const changes = this.db.changes();
    const row = this.db.exec({
      sql: 'select last_insert_rowid() as id',
      rowMode: 'object',
      returnValue: 'resultRows',
    })[0];
    this.dirty = true;
    return { changes, lastInsertRowid: Number(row?.id ?? 0) };
  }

  /** 迁移：按文件名前缀版本号顺序执行，已执行过的跳过。 */
  migrate() {
    this.db.exec(
      'create table if not exists schema_migrations (version integer primary key, name text not null, applied_at text not null)',
    );
    const applied = new Set(this.all('select version from schema_migrations').map((r) => r.version));

    const files = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((f) => /^\d+_.*\.sql$/.test(f))
      .sort();

    let changed = false;
    for (const name of files) {
      const version = Number(name.split('_')[0]);
      if (applied.has(version)) continue;

      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8');
      const now = new Date().toISOString();
      this.db.transaction(() => {
        this.db.exec(sql);
        this.db.exec({
          sql: 'insert into schema_migrations(version, name, applied_at) values (?, ?, ?)',
          bind: [version, name, now],
        });
      });
      changed = true;
    }

    if (changed) this.save();
    return files.length;
  }

  /** 原子落盘：先写临时文件再 rename，避免写到一半断电留下坏库。 */
  save() {
    const bytes = this.sqlite3.capi.sqlite3_js_db_export(this.db);
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, Buffer.from(bytes));
    fs.renameSync(tmp, this.file);
    this.dirty = false;
  }

  close() {
    if (this.dirty) this.save();
    this.db.close();
  }
}
