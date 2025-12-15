const http = require("http");
const fs = require("fs");
const path = require("path");
globalThis.crypto ??= require("crypto").webcrypto;
const { createFileStore } = require("./storage/fileStore");
const store = createFileStore({ filePath: path.join(__dirname, "data", "db.json") });

console.log("DB PATH:", store.filePath);
console.log("__dirname:", __dirname);
console.log("cwd:", process.cwd());

const PORT = process.env.PORT || 3000;

// helper: serve static files
function serveStatic(res, filePath, contentType) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    res.writeHead(200, { "Content-Type": contentType });
    res.end(data);
  });
}

// helper: simple HTML templating
function renderTemplate(filePath, data) {
  let html = fs.readFileSync(filePath, "utf8");
  for (const [key, value] of Object.entries(data)) {
    html = html.replaceAll(`{{${key}}}`, value);
  }
  return html;
}

function cryptoRandInt(maxExclusive) {
  if (maxExclusive <= 0) throw new Error("maxExclusive must be > 0");
  const buf = new Uint32Array(1);
  const maxUint = 0xffffffff;
  const limit = maxUint - (maxUint % maxExclusive);
  while (true) {
    crypto.getRandomValues(buf);
    const x = buf[0];
    if (x < limit) return x % maxExclusive;
  }
}

async function pickFor(store, giverRaw) {
  const giver = (giverRaw || "").toLowerCase().trim();
  if (!giver) throw new Error("giver is required");

  // Use store.update to do an atomic-ish read-modify-write under a lock
  let result = null;

  await store.update((db) => {
    if (!db[giver]) throw new Error(`giver not found: ${giver}`);
    if (!db.names_pool || typeof db.names_pool !== "object") {
      throw new Error("names_pool missing or invalid");
    }

    // already assigned?
    if (db[giver].assignment && db[giver].assignment.trim() !== "") {
      throw new Error(`${giver} already has an assignment`);
    }

    // build eligible pool: not giver, not already picked
    const entries = Object.entries(db.names_pool);
    const eligible = entries.filter(([key, obj]) => {
      if (key === giver) return false;
      if (!obj || typeof obj !== "object") return false;
      if (obj.already_picked === true) return false;
      if (!obj.name) return false;
      return true;
    });

    if (eligible.length === 0) {
      throw new Error("No eligible names left to pick");
    }

    const idx = cryptoRandInt(eligible.length);
    const [pickedKey, pickedObj] = eligible[idx];

    db[giver].assignment = pickedObj.name;
    db.names_pool[pickedKey].already_picked = true;

    result = {
      giver,
      assignment: pickedKey,
      assignment_display_name: pickedObj.name
    };

    return db;
  });

  return result;
}


const server = http.createServer(async (req, res) => {
    const { url, method } = req;

    console.log({url})

    if (url.startsWith("/api/pickFor") && method === "POST") {
        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", async () => {
            try {
            const parsed = JSON.parse(body || "{}");
            const giver = parsed.giver;

            const result = await pickFor(store, giver);

            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: true, ...result }, null, 2));
            } catch (e) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: e.message }, null, 2));
            }
        });
        return;
    }


    if (url === "/api/db" && method === "GET") {
        const db = await store.getAll();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(db, null, 2));
        return;
    }

    if (url.startsWith("/api/user") && method === "GET") {
        const u = new URL(req.url, `http://${req.headers.host}`);
        const name = (u.searchParams.get("name") || "").toLowerCase();
        const user = await store.get(name);

        if (!user) {
            res.writeHead(404, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "User not found" }));
            return;
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, name, user }, null, 2));
        return;
    }


  // ---- API ROUTE ----
  if (url === "/api/health" && method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      ok: true,
      time: new Date().toISOString()
    }));
    return;
  }

  // ---- STATIC FILES ----
  if (url.startsWith("/public/")) {
    const ext = path.extname(url);
    const contentTypes = {
      ".js": "text/javascript",
      ".css": "text/css"
    };
    const filePath = path.join(__dirname, url);
    return serveStatic(res, filePath, contentTypes[ext] || "text/plain");
  }

  // ---- SSR HOME PAGE ----
  if (url === "/" && method === "GET") {
    const html = renderTemplate(
      path.join(__dirname, "views", "index.html"),
      {
        title: "Native Node SSR",
        message: "Server-rendered HTML with zero frameworks.",
        time: new Date().toISOString()
      }
    );
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(html);
    return;
  }

  // ---- FALLBACK ----
  res.writeHead(404);
  res.end("Not found");
});

server.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
