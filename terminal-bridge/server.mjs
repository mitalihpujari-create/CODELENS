import crypto from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pty from "node-pty";
import { WebSocketServer } from "ws";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOST = "127.0.0.1";
const PORT = Number(process.env.TERMINAL_BRIDGE_PORT || 8002);
const SESSION_FILE = path.join(__dirname, ".bridge-session.json");
const VITE_ORIGIN_FILE = path.resolve(__dirname, "../frontend/.vite-origin.json");
const TOKEN = process.env.CODELENS_TERMINAL_TOKEN || crypto.randomBytes(32).toString("hex");
const MAX_SCROLLBACK_CHARS = 120_000;

const LOCAL_FRONTEND_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1):(\d{2,5})$/;

const ALLOWED_ORIGINS = new Set(
  (process.env.CODELENS_FRONTEND_ORIGINS
    ? process.env.CODELENS_FRONTEND_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean)
    : [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
      ]
  ).filter((o) => LOCAL_FRONTEND_ORIGIN_RE.test(o))
);

function loadPersistedViteOrigins() {
  try {
    if (!fs.existsSync(VITE_ORIGIN_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(VITE_ORIGIN_FILE, "utf8"));
    if (Array.isArray(raw?.origins)) {
      for (const o of raw.origins) {
        if (typeof o === "string" && LOCAL_FRONTEND_ORIGIN_RE.test(o)) {
          ALLOWED_ORIGINS.add(o);
        }
      }
    }
  } catch {
    // ignore malformed origin file
  }
}

loadPersistedViteOrigins();

function detectShells() {
  const shells = [];
  if (process.platform === "win32") {
    const sysRoot = process.env.SystemRoot || "C:\\Windows";
    const winPs = path.join(sysRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    if (fs.existsSync(winPs)) {
      shells.push({
        id: "powershell",
        name: "Windows PowerShell",
        path: winPs,
        args: ["-NoLogo"],
        default: true,
      });
    }

    // PowerShell 7+ (pwsh)
    const pwshCandidates = [
      "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
      "C:\\Program Files\\PowerShell\\7-preview\\pwsh.exe",
    ];
    let pwshPath = pwshCandidates.find((p) => fs.existsSync(p));
    if (!pwshPath) {
      const wherePwsh = spawnSync("where.exe", ["pwsh.exe"], { encoding: "utf8" });
      if (wherePwsh.status === 0 && wherePwsh.stdout.trim()) {
        pwshPath = wherePwsh.stdout.trim().splitlines?.[0] || wherePwsh.stdout.trim().split(/\r?\n/)[0];
      }
    }
    if (pwshPath && fs.existsSync(pwshPath)) {
      shells.push({
        id: "pwsh",
        name: "PowerShell 7",
        path: pwshPath,
        args: ["-NoLogo"],
        default: false,
      });
    }

    const cmdPath = path.join(sysRoot, "System32", "cmd.exe");
    if (fs.existsSync(cmdPath)) {
      shells.push({
        id: "cmd",
        name: "Command Prompt (cmd)",
        path: cmdPath,
        args: [],
        default: shells.length === 0,
      });
    }

    const gitBashCandidates = [
      "C:\\Program Files\\Git\\bin\\bash.exe",
      "C:\\Program Files (x86)\\Git\\bin\\bash.exe",
    ];
    const gitBash = gitBashCandidates.find((p) => fs.existsSync(p));
    if (gitBash) {
      shells.push({
        id: "gitbash",
        name: "Git Bash",
        path: gitBash,
        args: ["--login", "-i"],
        default: false,
      });
    }
  } else {
    const sh = process.env.SHELL || "/bin/bash";
    shells.push({ id: "bash", name: path.basename(sh), path: sh, args: ["-l"], default: true });
  }
  return shells;
}

/** @type {Map<string, any>} */
const sessions = new Map();

/** @type {Map<string, { watcher: fs.FSWatcher, timer: any, sessionIds: Set<string>, lastPath: string | null }>} */
const projectWatchers = new Map();

const IGNORED_WATCH_SEGMENTS = new Set([
  "node_modules",
  ".git",
  "__pycache__",
  ".venv",
  "venv",
  ".pytest_cache",
  ".mypy_cache",
]);

function shouldIgnoreWatchEvent(filename) {
  if (!filename || typeof filename !== "string") return false;
  const parts = filename.replace(/\\/g, "/").split("/");
  return parts.some((p) => IGNORED_WATCH_SEGMENTS.has(p));
}

function attachProjectWatcher(session) {
  const watchDir = session.projectRoot || session.cwd;
  if (!watchDir || !fs.existsSync(watchDir)) return;

  let entry = projectWatchers.get(watchDir);
  if (!entry) {
    try {
      const watcher = fs.watch(watchDir, { recursive: true }, (_eventType, filename) => {
        if (shouldIgnoreWatchEvent(filename)) return;
        const e = projectWatchers.get(watchDir);
        if (!e) return;
        e.lastPath = filename ? String(filename).replace(/\\/g, "/") : null;
        if (e.timer) clearTimeout(e.timer);
        e.timer = setTimeout(() => {
          e.timer = null;
          for (const sid of e.sessionIds) {
            const s = sessions.get(sid);
            if (!s) continue;
            const frame = JSON.stringify({
              type: "fs_change",
              projectId: s.projectId ?? null,
              changedPath: e.lastPath,
            });
            for (const ws of s.clients) {
              if (ws.readyState === 1) ws.send(frame);
            }
          }
        }, 200);
      });

      watcher.on("error", (err) => {
        const e = projectWatchers.get(watchDir);
        if (!e) return;
        for (const sid of e.sessionIds) {
          const s = sessions.get(sid);
          if (!s) continue;
          const frame = JSON.stringify({
            type: "fs_error",
            projectId: s.projectId ?? null,
            message: err?.message || "Filesystem watcher error",
          });
          for (const ws of s.clients) {
            if (ws.readyState === 1) ws.send(frame);
          }
        }
      });

      entry = { watcher, timer: null, sessionIds: new Set(), lastPath: null };
      projectWatchers.set(watchDir, entry);
    } catch {
      return;
    }
  }
  entry.sessionIds.add(session.id);
}

function detachProjectWatcher(session) {
  const watchDir = session.projectRoot || session.cwd;
  const entry = projectWatchers.get(watchDir);
  if (!entry) return;
  entry.sessionIds.delete(session.id);
  if (entry.sessionIds.size === 0) {
    if (entry.timer) clearTimeout(entry.timer);
    try {
      entry.watcher.close();
    } catch {}
    projectWatchers.delete(watchDir);
  }
}

function killProcessTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === "win32") {
      execFileSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      process.kill(-pid, "SIGKILL");
    }
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already exited
    }
  }
}

function isOriginAllowed(req, { requireOrigin = false } = {}) {
  const origin = req.headers.origin;
  if (!origin) return !requireOrigin;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  // Re-check persisted Vite origin file in case Vite restarted on a fallback port after bridge started
  loadPersistedViteOrigins();
  return ALLOWED_ORIGINS.has(origin);
}

function isAuthorized(req, urlObj) {
  const auth = req.headers.authorization || "";
  if (auth.startsWith("Bearer ") && auth.slice(7) === TOKEN) return true;
  const qToken = urlObj?.searchParams.get("token");
  return qToken === TOKEN;
}

function sendJson(res, statusCode, payload, origin) {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type";
    headers["Access-Control-Allow-Methods"] = "GET, POST, PATCH, DELETE, OPTIONS";
    headers["Vary"] = "Origin";
  }
  res.writeHead(statusCode, headers);
  res.end(JSON.stringify(payload));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 64 * 1024) reject(new Error("Body too large"));
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

function serializeSession(s) {
  return {
    id: s.id,
    title: s.title,
    shellId: s.shellId,
    shellName: s.shellName,
    cwd: s.cwd,
    projectId: s.projectId ?? null,
    pid: s.pid,
    status: s.status,
    exitCode: s.exitCode,
    cols: s.cols,
    rows: s.rows,
    createdAt: s.createdAt,
    clientCount: s.clients.size,
  };
}

function createPtySession({ shellId, cwd, projectRoot, projectId, title, cols = 100, rows = 26 }) {
  const available = detectShells();
  const shell =
    available.find((s) => s.id === shellId) ||
    available.find((s) => s.default) ||
    available[0];
  if (!shell) {
    throw new Error("No supported shell executable detected on this host.");
  }

  let resolvedCwd = cwd && typeof cwd === "string" ? path.resolve(cwd) : os.homedir();
  if (!fs.existsSync(resolvedCwd) || !fs.statSync(resolvedCwd).isDirectory()) {
    resolvedCwd = os.homedir();
  }
  const resolvedProjectRoot =
    projectRoot && typeof projectRoot === "string" && fs.existsSync(path.resolve(projectRoot))
      ? path.resolve(projectRoot)
      : resolvedCwd;

  const safeCols = Math.max(20, Math.min(400, Number(cols) || 100));
  const safeRows = Math.max(5, Math.min(120, Number(rows) || 26));

  // Inherit user environment cleanly without leaking CODELENS internal terminal token
  const childEnv = { ...process.env };
  delete childEnv.CODELENS_TERMINAL_TOKEN;
  childEnv.TERM = "xterm-256color";
  childEnv.COLORTERM = "truecolor";

  const ptyProc = pty.spawn(shell.path, shell.args, {
    name: "xterm-256color",
    cols: safeCols,
    rows: safeRows,
    cwd: resolvedCwd,
    env: childEnv,
    useConpty: true,
  });

  const id = `term_${crypto.randomUUID().slice(0, 8)}`;
  const session = {
    id,
    title: title || shell.name,
    shellId: shell.id,
    shellName: shell.name,
    cwd: resolvedCwd,
    projectRoot: resolvedProjectRoot,
    projectId: projectId ?? null,
    pid: ptyProc.pid,
    pty: ptyProc,
    status: "running",
    exitCode: null,
    cols: safeCols,
    rows: safeRows,
    scrollback: "",
    clients: new Set(),
    createdAt: new Date().toISOString(),
  };

  ptyProc.onData((data) => {
    session.scrollback += data;
    if (session.scrollback.length > MAX_SCROLLBACK_CHARS) {
      session.scrollback = session.scrollback.slice(-MAX_SCROLLBACK_CHARS);
    }
    const frame = JSON.stringify({ type: "output", data });
    for (const ws of session.clients) {
      if (ws.readyState === 1) {
        ws.send(frame);
      }
    }
  });

  ptyProc.onExit(({ exitCode, signal }) => {
    session.status = "exited";
    session.exitCode = exitCode;
    const frame = JSON.stringify({ type: "exit", exitCode, signal });
    for (const ws of session.clients) {
      if (ws.readyState === 1) {
        ws.send(frame);
      }
    }
  });

  sessions.set(id, session);
  attachProjectWatcher(session);
  return session;
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (!isOriginAllowed(req)) {
    return sendJson(res, 403, { error: "Origin not permitted" }, origin);
  }
  if (req.method === "OPTIONS") {
    return sendJson(res, 204, {}, origin);
  }

  const urlObj = new URL(req.url || "/", `http://${HOST}:${PORT}`);
  const pathname = urlObj.pathname;

  if (req.method === "GET" && pathname === "/health") {
    return sendJson(
      res,
      200,
      {
        status: "ok",
        host: HOST,
        port: PORT,
        activeSessions: Array.from(sessions.values()).filter((s) => s.status === "running").length,
        shells: detectShells().map(({ id, name, default: isDef }) => ({ id, name, default: isDef })),
      },
      origin
    );
  }

  if (!isAuthorized(req, urlObj)) {
    return sendJson(res, 401, { error: "Missing or invalid bridge authentication token" }, origin);
  }

  if (req.method === "POST" && pathname === "/internal/register-frontend-origin") {
    try {
      const body = await readBody(req);
      const registered = [];
      if (Array.isArray(body?.origins)) {
        for (const o of body.origins) {
          if (typeof o === "string" && LOCAL_FRONTEND_ORIGIN_RE.test(o)) {
            ALLOWED_ORIGINS.add(o);
            registered.push(o);
          }
        }
      }
      return sendJson(res, 200, { registered }, origin);
    } catch (err) {
      return sendJson(res, 400, { error: err.message || "Invalid payload" }, origin);
    }
  }

  if (req.method === "GET" && pathname === "/shells") {
    return sendJson(res, 200, { shells: detectShells() }, origin);
  }

  if (req.method === "GET" && pathname === "/sessions") {
    const projectIdParam = urlObj.searchParams.get("projectId");
    let list = Array.from(sessions.values());
    if (projectIdParam !== null) {
      list = list.filter((s) => String(s.projectId) === projectIdParam);
    }
    return sendJson(res, 200, { sessions: list.map(serializeSession) }, origin);
  }

  if (req.method === "POST" && pathname === "/sessions") {
    try {
      const body = await readBody(req);
      const sess = createPtySession(body);
      return sendJson(res, 201, { session: serializeSession(sess) }, origin);
    } catch (err) {
      return sendJson(res, 400, { error: err.message || "Failed to spawn terminal session" }, origin);
    }
  }

  const sessionMatch = pathname.match(/^\/sessions\/([^/]+)(?:\/(rename))?$/);
  if (sessionMatch) {
    const [, sid, action] = sessionMatch;
    const sess = sessions.get(sid);
    if (!sess) {
      return sendJson(res, 404, { error: "Terminal session not found" }, origin);
    }

    if (req.method === "PATCH" && action === "rename") {
      try {
        const body = await readBody(req);
        if (typeof body.title === "string" && body.title.trim()) {
          sess.title = body.title.trim().slice(0, 60);
        }
        return sendJson(res, 200, { session: serializeSession(sess) }, origin);
      } catch (err) {
        return sendJson(res, 400, { error: err.message }, origin);
      }
    }

    if (req.method === "DELETE" && !action) {
      const pid = sess.pid;
      for (const ws of sess.clients) {
        try {
          ws.close(1000, "Session closed");
        } catch {}
      }
      sess.clients.clear();
      if (sess.status === "running") {
        try {
          sess.pty.kill();
        } catch {}
        killProcessTree(pid);
      }
      detachProjectWatcher(sess);
      sessions.delete(sid);
      return sendJson(res, 200, { deleted: sid }, origin);
    }
  }

  return sendJson(res, 404, { error: "Not found" }, origin);
});

const wss = new WebSocketServer({ noServer: true });

server.on("upgrade", (req, socket, head) => {
  const urlObj = new URL(req.url || "/", `http://${HOST}:${PORT}`);
  if (!isOriginAllowed(req, { requireOrigin: true })) {
    socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    socket.destroy();
    return;
  }
  if (!isAuthorized(req, urlObj)) {
    socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
    socket.destroy();
    return;
  }
  const sid = urlObj.searchParams.get("sessionId");
  const sess = sid ? sessions.get(sid) : null;
  if (!sess) {
    socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
    socket.destroy();
    return;
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit("connection", ws, req, sess);
  });
});

wss.on("connection", (ws, _req, sess) => {
  sess.clients.add(ws);

  // Replay buffered scrollback so page navigation / reconnect restores terminal state seamlessly
  if (sess.scrollback) {
    ws.send(JSON.stringify({ type: "replay", data: sess.scrollback }));
  }
  if (sess.status === "exited") {
    ws.send(JSON.stringify({ type: "exit", exitCode: sess.exitCode, signal: null }));
  }

  ws.on("message", (raw) => {
    const text = raw.toString("utf8");
    try {
      const msg = JSON.parse(text);
      if (msg.type === "input" && typeof msg.data === "string") {
        if (sess.status === "running") {
          sess.pty.write(msg.data);
        }
      } else if (msg.type === "resize") {
        const cols = Math.max(20, Math.min(400, Number(msg.cols) || sess.cols));
        const rows = Math.max(5, Math.min(120, Number(msg.rows) || sess.rows));
        sess.cols = cols;
        sess.rows = rows;
        if (sess.status === "running") {
          sess.pty.resize(cols, rows);
        }
      }
    } catch {
      // ignore malformed control packets
    }
  });

  ws.on("close", () => {
    sess.clients.delete(ws);
  });
});

function cleanupAllAndExit() {
  for (const sess of sessions.values()) {
    if (sess.status === "running") {
      try {
        sess.pty.kill();
      } catch {}
      killProcessTree(sess.pid);
    }
  }
  try {
    if (fs.existsSync(SESSION_FILE)) fs.unlinkSync(SESSION_FILE);
  } catch {}
  process.exit(0);
}

process.on("SIGINT", cleanupAllAndExit);
process.on("SIGTERM", cleanupAllAndExit);

server.listen(PORT, HOST, () => {
  fs.writeFileSync(
    SESSION_FILE,
    JSON.stringify({ host: HOST, port: PORT, token: TOKEN, pid: process.pid }, null, 2),
    { mode: 0o600 }
  );
  console.log(`CODELENS Local PTY Terminal Bridge listening on http://${HOST}:${PORT}`);
});
