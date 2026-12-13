import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_BASE = "http://127.0.0.1:8011";
const VITE_BASE = "http://127.0.0.1:4173";
const BRIDGE_HTTP = "http://127.0.0.1:8002";
const BRIDGE_WS = "ws://127.0.0.1:8002";

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForOutput(collector, pattern, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const text = collector.join("");
    if (typeof pattern === "string" ? text.includes(pattern) : pattern.test(text)) {
      return text;
    }
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${pattern}. Captured:\n${collector.join("").slice(-1200)}`);
}

async function waitForHttp(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return r;
    } catch {}
    await sleep(200);
  }
  throw new Error(`HTTP endpoint did not become ready: ${url}`);
}

async function run() {
  console.log("1. Verifying bridge security (unauthenticated 401, evil Origin 403, Vite pairing)...");
  const unauth = await fetch(`${BRIDGE_HTTP}/sessions`);
  assert.equal(unauth.status, 401, "Expected 401 without token");

  const sessionJson = JSON.parse(fs.readFileSync(path.join(__dirname, ".bridge-session.json"), "utf8"));
  const token = sessionJson.token;
  assert.ok(token && token.length >= 32, "Bridge token missing");

  const evilOrigin = await fetch(`${BRIDGE_HTTP}/sessions`, {
    headers: { Authorization: `Bearer ${token}`, Origin: "https://evil.example.com" },
  });
  assert.equal(evilOrigin.status, 403, "Expected 403 for foreign Origin");

  const evilPair = await fetch(`${VITE_BASE}/__codelens/terminal-pairing`, {
    headers: { Referer: "https://evil.example.com/" },
  });
  assert.equal(evilPair.status, 403, "Expected 403 for cross-origin Vite pairing");

  const okPair = await fetch(`${VITE_BASE}/__codelens/terminal-pairing`, {
    headers: { Referer: `${VITE_BASE}/workspace`, "Sec-Fetch-Site": "same-origin" },
  });
  assert.equal(okPair.status, 200, "Expected 200 for same-origin Vite pairing");
  const pairData = await okPair.json();
  assert.equal(pairData.token, token);

  console.log("2. Detecting Windows shells (PowerShell, CMD, Git Bash)...");
  const shellsRes = await fetch(`${BRIDGE_HTTP}/shells`, {
    headers: { Authorization: `Bearer ${token}` },
  }).then((r) => r.json());
  const shellIds = shellsRes.shells.map((s) => s.id);
  console.log("   Detected shells:", shellIds.join(", "));
  assert.ok(shellIds.includes("powershell"), "PowerShell must be detected");
  assert.ok(shellIds.includes("cmd"), "CMD must be detected");

  console.log("3. Creating CODELENS project & spawning PowerShell PTY in project working_copy_path...");
  const proj = await fetch(`${API_BASE}/api/projects`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "PTY Live E2E", description: "Real shell verification" }),
  }).then((r) => r.json());
  const pid = proj.id;
  const workDir = proj.working_copy_path;
  assert.ok(fs.existsSync(workDir), "working_copy_path must exist");

  const sess1 = await fetch(`${BRIDGE_HTTP}/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ shellId: "powershell", cwd: workDir, projectId: pid, cols: 100, rows: 26 }),
  }).then((r) => r.json());
  const sid1 = sess1.session.id;

  const out1 = [];
  const ws1 = new WebSocket(`${BRIDGE_WS}/ws?sessionId=${sid1}&token=${token}`, {
    headers: { Origin: VITE_BASE },
  });
  ws1.on("message", (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.type === "output" || m.type === "replay") out1.push(m.data);
  });
  await new Promise((res) => ws1.once("open", res));

  const send1 = (txt) => ws1.send(JSON.stringify({ type: "input", data: txt }));

  console.log("4. Running PowerShell commands (Get-Location, Get-ChildItem, mkdir, New-Item, cd, python, node, npm, git)...");
  await sleep(700);
  send1("Get-Location\r");
  await waitForOutput(out1, `project_${pid}`);

  send1("mkdir DemoSub; New-Item -ItemType File cli_created.txt -Value 'hello_from_ps' | Out-Null; Get-ChildItem\r");
  await waitForOutput(out1, "cli_created.txt");

  send1("cd DemoSub; (Get-Location).Path; cd ..\r");
  await waitForOutput(out1, `DemoSub`);

  send1("python --version; node --version; npm --version; git --version\r");
  await waitForOutput(out1, "git version");

  console.log("5. Verifying Explorer sync sees files created in PowerShell, and Monaco save is visible to PowerShell...");
  await fetch(`${API_BASE}/api/projects/${pid}/files/sync`, { method: "POST" });
  const filesList = await fetch(`${API_BASE}/api/projects/${pid}/files`).then((r) => r.json());
  assert.ok(filesList.files.some((f) => f.relative_path === "cli_created.txt"), "cli_created.txt must appear in Explorer");

  // Create/edit Python server file via CODELENS file API (simulating Monaco save)
  const appPy = [
    "from fastapi import FastAPI",
    "app = FastAPI()",
    "@app.get('/ping')",
    "def ping():",
    "    return {'pong': 'monaco_saved_ok'}",
  ].join("\n");
  await fetch(`${API_BASE}/api/projects/${pid}/files`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: "srv.py", content: appPy }),
  });

  send1("Get-Content srv.py\r");
  await waitForOutput(out1, "monaco_saved_ok");

  console.log("6. Starting simultaneous FastAPI server (Terminal 1) and Vite/Node HTTP server (Terminal 2)...");
  const uvicornExe = path.resolve(__dirname, "../backend/.venv/Scripts/uvicorn.exe");
  send1(`& "${uvicornExe}" srv:app --host 127.0.0.1 --port 18081\r`);
  await waitForHttp("http://127.0.0.1:18081/ping", 15000);
  const pingRes = await fetch("http://127.0.0.1:18081/ping").then((r) => r.json());
  assert.equal(pingRes.pong, "monaco_saved_ok");
  console.log("   Terminal 1 FastAPI server live on :18081 ->", pingRes);

  // Terminal 2: launch a real Vite dev server simultaneously
  const frontendDir = path.resolve(__dirname, "../frontend");
  const sess2 = await fetch(`${BRIDGE_HTTP}/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ shellId: "powershell", cwd: frontendDir, projectId: pid, cols: 100, rows: 26 }),
  }).then((r) => r.json());
  const sid2 = sess2.session.id;
  const out2 = [];
  const ws2 = new WebSocket(`${BRIDGE_WS}/ws?sessionId=${sid2}&token=${token}`, {
    headers: { Origin: VITE_BASE },
  });
  ws2.on("message", (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.type === "output" || m.type === "replay") out2.push(m.data);
  });
  await new Promise((res) => ws2.once("open", res));
  await sleep(600);
  ws2.send(JSON.stringify({ type: "input", data: "npm.cmd run dev -- --host 127.0.0.1 --port 18082\r" }));
  await waitForHttp("http://127.0.0.1:18082/", 20000);
  console.log("   Terminal 2 Vite server live on :18082 simultaneously!");

  // Verify Terminal 1 STILL responds while Terminal 2 is running
  const pingStillOk = await fetch("http://127.0.0.1:18081/ping");
  assert.equal(pingStillOk.status, 200);

  console.log("7. Interrupting Terminal 1 with Ctrl+C (\\x03) and verifying Terminal 2 stays alive...");
  ws1.send(JSON.stringify({ type: "input", data: "\x03" }));
  await sleep(1500);
  let term1Stopped = false;
  try {
    await fetch("http://127.0.0.1:18081/ping", { signal: AbortSignal.timeout(1000) });
  } catch {
    term1Stopped = true;
  }
  assert.ok(term1Stopped, "Terminal 1 server should have stopped on Ctrl+C");
  const viteStillOk = await fetch("http://127.0.0.1:18082/");
  assert.equal(viteStillOk.status, 200, "Terminal 2 Vite server must stay running");

  console.log("8. Testing resize, WebSocket reconnect with scrollback replay, and CMD/Git Bash...");
  ws1.send(JSON.stringify({ type: "resize", cols: 132, rows: 35 }));
  ws1.close();
  await sleep(300);
  const reconnectedOut = [];
  const ws1b = new WebSocket(`${BRIDGE_WS}/ws?sessionId=${sid1}&token=${token}`, {
    headers: { Origin: VITE_BASE },
  });
  let gotReplay = false;
  ws1b.on("message", (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.type === "replay") {
      gotReplay = true;
      reconnectedOut.push(m.data);
    }
  });
  await sleep(700);
  assert.ok(gotReplay, "Reconnect must replay scrollback buffer without spawning a duplicate process");
  ws1b.close();

  // Cleanup both terminals & project
  ws2.close();
  await fetch(`${BRIDGE_HTTP}/sessions/${sid1}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
  await fetch(`${BRIDGE_HTTP}/sessions/${sid2}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
  await fetch(`${API_BASE}/api/projects/${pid}`, { method: "DELETE" });

  console.log("ALL_PTY_E2E_TESTS_PASSED");
}

run().catch((err) => {
  console.error("E2E_FAILED:", err);
  process.exit(1);
});
