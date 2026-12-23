// In-memory stand-ins for Cloudflare D1 and KV, for tests only. Same SQL engine (SQLite) as production.
import {DatabaseSync} from "node:sqlite";

export function memoryD1() {
  const db = new DatabaseSync(":memory:");
  const MAX_TEXT = 2_000_000; // D1 refuses larger values
  const make = (sql, values = []) => {
    const run = kind => {
      for (const v of values) if (typeof v === "string" && Buffer.byteLength(v) > MAX_TEXT) throw new Error("D1_ERROR: string or blob too big");
      if (values.length > 100) throw new Error("D1_ERROR: too many bound parameters");
      const statement = db.prepare(sql.replace(/\?(\d+)/g, ":p$1"));
      const named = Object.fromEntries(values.map((v, i) => ["p" + (i + 1), v === undefined ? null : v]));
      const used = Object.fromEntries(Object.entries(named).filter(([k]) => new RegExp(`\\?${k.slice(1)}(?!\\d)`).test(sql)));
      if (kind === "run") { const r = statement.run(used); return {success: true, results: [], meta: {changes: Number(r.changes)}}; }
      const rows = statement.all(used).map(r => ({...r}));
      return kind === "first" ? rows[0] ?? null : {success: true, results: rows, meta: {}};
    };
    return {bind: (...v) => make(sql, v), first: async () => run("first"), all: async () => run("all"), run: async () => run("run"), exec: () => run(/^\s*(select|with)/i.test(sql) ? "all" : "run")};
  };
  return {
    prepare: sql => make(sql),
    batch: async statements => {
      db.exec("BEGIN");
      try { const out = statements.map(s => s.exec()); db.exec("COMMIT"); return out; } catch (error) { db.exec("ROLLBACK"); throw error; }
    },
    raw: db,
  };
}

export function memoryKv() {
  const store = new Map();
  return {
    store,
    put: async (key, value, options = {}) => { store.set(key, {value: typeof value === "string" ? new TextEncoder().encode(value) : new Uint8Array(value), metadata: options.metadata ?? null, options}); },
    getWithMetadata: async key => {
      const entry = store.get(key);
      return entry ? {value: new Blob([entry.value]).stream(), metadata: entry.metadata} : {value: null, metadata: null};
    },
  };
}
