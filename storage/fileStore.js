// storage/fileStore.js
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");

function ensureDirSync(dirPath) {
  if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
}

/**
 * Tiny JSON file store with:
 * - atomic-ish writes (write temp -> rename)
 * - in-process write queue (prevents concurrent write corruption)
 *
 * Data format on disk:
 * { "key": <any JSON-serializable value>, ... }
 */
function createFileStore(options = {}) {
  const filePath = options.filePath || path.join(process.cwd(), "data", "db.json");
  const dir = path.dirname(filePath);

  ensureDirSync(dir);

  // in-process queue/lock (serializes operations)
  let chain = Promise.resolve();

  async function withLock(fn) {
    chain = chain.then(fn, fn); // keep chain alive even if fn rejects
    return chain;
  }

  async function readAll() {
    try {
      const raw = await fsp.readFile(filePath, "utf8");
      if (!raw.trim()) return {};
      return JSON.parse(raw);
    } catch (err) {
      if (err.code === "ENOENT") return {};
      // If file is partially written/corrupt, surface the error clearly
      throw new Error(`Failed to read/parse store file: ${err.message}`);
    }
  }

  async function writeAll(obj) {
    const tmpPath = filePath + ".tmp";
    const json = JSON.stringify(obj, null, 2);

    // write temp file first, then rename (rename is atomic on most OS/filesystems)
    await fsp.writeFile(tmpPath, json, "utf8");
    await fsp.rename(tmpPath, filePath);
  }

  return {
    filePath,

    // Get entire DB object
    async getAll() {
      return withLock(() => readAll());
    },

    // Replace entire DB object
    async setAll(obj) {
      return withLock(async () => {
        await writeAll(obj);
        return true;
      });
    },

    // Get a single key
    async get(key) {
      return withLock(async () => {
        const db = await readAll();
        return db[key];
      });
    },

    // Set a single key
    async set(key, value) {
      return withLock(async () => {
        const db = await readAll();
        db[key] = value;
        await writeAll(db);
        return true;
      });
    },

    // Read-modify-write safely
    async update(mutatorFn) {
      return withLock(async () => {
        const db = await readAll();
        const next = await mutatorFn(db) ?? db;
        await writeAll(next);
        return next;
      });
    },

    // Convenience: delete a key
    async del(key) {
      return withLock(async () => {
        const db = await readAll();
        delete db[key];
        await writeAll(db);
        return true;
      });
    }
  };
}

module.exports = { createFileStore };
