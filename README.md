<<<<<<< HEAD
# CODELENS — Next-Generation Interactive Code Visualization Platform

> **UNDERSTAND. DEBUG. OPTIMIZE. PREDICT.**  
> **Event:** CODERED'26 | **Team:** Abhyudaya | **Problem Statement:** Unisys PS02

CODELENS is a full-stack AI-assisted software intelligence platform that transforms Python and Java source-code repositories into interactive visual architecture maps, isolated execution traces, reviewable smart fixes, transitive change-ripple graphs, repeatable runtime/memory benchmarks, deterministic health reports, source-grounded AI Q&A, and architectural snapshot diffs.

---

## Architecture & Tech Stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, React Router, Lucide React, `@xyflow/react` (React Flow), Recharts, `@monaco-editor/react` (Monaco Editor), `@xterm/xterm` + `@xterm/addon-fit`, `@xterm/addon-web-links`, `@xterm/addon-search`, `@xterm/addon-webgl`
- **Local PTY Terminal Bridge:** Node.js + `node-pty` + `ws` (`terminal-bridge/server.mjs`), bound strictly to `127.0.0.1:8002` with Origin validation and token authentication
- **Backend:** Python, FastAPI, Pydantic v2, SQLAlchemy 2.x (analysis, file management, Bug Journey, Benchmarks, Health Radar, AI Assistant, Time Machine — no shell execution exposed via FastAPI)
- **Database:** SQLite (`backend/data/codelens.db` by default; PostgreSQL-compatible via `DATABASE_URL`)
- **Static Analysis:** Python `ast` + scope/complexity analyzer, `javalang` Java AST + syntax/semicolon analyzer
- **Execution & Profiling:** Isolated temp-dir runner (`docker` when Docker daemon is running, or `restricted_subprocess` with AST safety checks, clean env, and timeouts), Python `sys.settrace`, `time.perf_counter()`, `tracemalloc`
- **AI Assistant:** Environment-driven LLM abstraction (`GEMINI_API_KEY` / `OPENAI_API_KEY`) with deterministic local AST + source retrieval fallback

---

## Quick Start on Windows (PowerShell)

### 1. Environment Configuration (Optional)
```powershell
Copy-Item .env.example .env
```
Leave `GEMINI_API_KEY` / `OPENAI_API_KEY` empty to use the built-in local AST + source retrieval assistant, or provide a key in `.env`.

### 2. Backend Setup & Startup
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\pip.exe install -r requirements.txt
.\.venv\Scripts\uvicorn.exe app.main:app --reload --host 127.0.0.1 --port 8001
```
- Database tables are initialized automatically on FastAPI startup (`init_db()`).
- Interactive Swagger API docs: `http://127.0.0.1:8001/docs`

### 3. Local PTY Terminal Bridge Setup & Startup
In a second PowerShell terminal (required for the VS Code-style integrated terminal):
```powershell
cd terminal-bridge
npm.cmd install
node server.mjs
```
- Binds strictly to `127.0.0.1:8002` and detects Windows PowerShell, PowerShell 7 (if installed), CMD, and Git Bash (if installed).
- Writes a local pairing token to `terminal-bridge/.bridge-session.json` (paired automatically with the same-origin Vite frontend after explicit user consent in Code Workspace or Settings).

### 4. Frontend Setup & Startup
In a third PowerShell terminal:
```powershell
cd frontend
npm.cmd install
npm.cmd run dev -- --port 5173
```
- Open `http://localhost:5173` in your browser. Vite proxies `/api/*` requests directly to `http://127.0.0.1:8001` (override with `VITE_API_TARGET` if running backend on another port).

---

## Using the VS Code-Style Code Workspace & Integrated Terminal

1. Navigate to **Code Workspace** (`/workspace`) in the left sidebar.
2. Click **Open Local Folder** to upload an entire local directory directly via the browser (`webkitdirectory`) with nested folders preserved, **Open ZIP**, **New Project**, or **Load Demo Repository**.
3. Use the **Explorer** and **Search** sidebar to browse, search file names/contents, right-click to **New File**, **New Folder**, **Duplicate**, **Rename**, **Copy Path**, **Reveal in Explorer**, or **Delete**.
4. Edit multiple files across tabs in Monaco Editor (`Ctrl+S` save, **Save All**, Find/Replace, Go to Line, Minimap toggle, bracket matching, and unsaved-changes prompts).
5. In the bottom **Terminal** tab, consent to **Enable Local PTY Terminal** to launch genuine Windows shells (**PowerShell**, **CMD**, **Git Bash**) directly inside the project's `working_copy_path`:
   - Supports multiple persistent tabs, split panes, rename, clear (`Ctrl+L`), interrupt (`Ctrl+C`), copy/paste, output search, drag-resize, and maximize/restore.
   - Run real workflows (`python`, `pip`, `npm`, `node`, `git`, `javac`, `java`, `uvicorn`, `pytest`, pipes, env vars) and run multiple servers simultaneously in separate tabs.
   - Click the Explorer sync/refresh button (or **Analyze**) to sync files created in the terminal into CODELENS Explorer and all intelligence modules.

---

## Using the Built-In Demo Repository (`CODELENS_DEMO_REPOSITORY`)

1. Open CODELENS at `http://localhost:5173`.
2. On **Overview** or **Projects**, click **Load CODELENS Demo Repository** (or zip `CODELENS_DEMO_REPOSITORY/` and upload it manually).
3. Explore all modules connected to the same project:
   - **Architecture Mapper:** Inspect `app`, `services.order_service`, `services.pricing_calculator`, `validators.order_validator`, `models.order`, and `java_sample.OrderMetric`.
   - **Bug Journey:** Trace `app.py` (normal checkout) or `broken_examples/buggy_runtime.py` (`ZeroDivisionError` call stack) and step through recorded `sys.settrace` events.
   - **Smart Fixes:** Review `broken_examples/BrokenGreeter.java` (missing semicolon) and `broken_examples/quality_issues.py`, then click **Apply to Working Copy & Validate**. Original files remain preserved and recoverable.
   - **Change Ripple:** Select `validators.order_validator.validate_discount` to inspect direct dependents, indirect callers, affected files, and recommended `tests/test_order_flow.py`.
   - **Performance Intelligence:** Compare `benchmarks/pair_search.py` → `count_target_pairs_bruteforce` vs `count_target_pairs_hashset` with identical input `400`.
   - **Health Radar:** View complexity, coupling, modularity, maintainability scores, and documented scoring formulas.
   - **AI Assistant:** Ask *"Where does the application start?"* or *"Which files depend on validate_discount?"* with clickable file/line citations.
   - **Architecture Time Machine:** Capture a snapshot of `original`, apply a fix or edit a working file, capture a `working_copy` snapshot, and compare the diff graph.

---

## Supported Language & Feature Matrix

| Capability | Python | Java | Notes |
| --- | :---: | :---: | --- |
| File indexing & Monaco viewer | Yes | Yes | Plus JS/TS/JSX/TSX/HTML/CSS/JSON/MD/C/C++/SQL/YAML/TXT |
| AST classes, functions, imports, complexity | Yes | Yes | Python `ast`, Java `javalang` |
| Architecture Mapper dependency graph | Yes | Yes | Modules, classes, methods, calls, imports |
| Bug Journey execution trace | Yes (`sys.settrace`) | Compile + Run (`javac`/`java`) | Java shows compile/runtime output; line-by-line trace is Python-only |
| Smart Fix Suggestions | Yes | Yes | Rule-based syntax & quality fixes on working copy |
| Change Ripple impact prediction | Yes | Yes | Static transitive dependency BFS |
| Performance Intelligence benchmarks | Yes | No | Python `perf_counter` + `tracemalloc` |
| Architecture Health Radar | Yes | Yes | Deterministic formulas + cycle detection |
| AI Assistant & Time Machine | Yes | Yes | Grounded local retrieval + snapshot diffing |

---

## Running Tests

### Backend Tests (Pytest)
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```

### Frontend Type Check & Production Build
```powershell
cd frontend
npm.cmd run build
```

### Live PTY Terminal End-to-End Test (requires backend, terminal-bridge, and frontend running)
```powershell
node terminal-bridge\test_pty_e2e.mjs
```

---

## Known Limitations & Security Notes

- **Local PTY Terminal Permissions & Pairing:** The integrated terminal (`terminal-bridge/server.mjs`) runs real OS shells (`powershell.exe`, `cmd.exe`, Git `bash.exe`) with the current Windows user's permissions and `PATH`. To reduce risk, it binds exclusively to `127.0.0.1`, validates localhost `Origin` headers, requires a per-run secret pairing token, is never exposed through FastAPI, and requires explicit user enablement in the UI/Settings. Notice that automatic same-origin pairing (`/__codelens/terminal-pairing`) runs in Vite dev mode; when serving a static production build (`vite preview`), paste `CODELENS_TERMINAL_TOKEN` into **Settings → Optional Manual Bridge Token**.
- **Bug Journey & Benchmark Sandbox on Windows Hosts without Docker:** When Docker is not installed/running (`SANDBOX_MODE=auto`), Bug Journey and Performance Intelligence fall back to `restricted_subprocess` (isolated temp workspace, clean environment without API keys, AST safety blocklist, and strict wall-clock timeouts) rather than OS container cgroups. Set `SANDBOX_MODE=disabled` to block Bug Journey / Benchmark execution.
- **Java Tracing Scope:** Java files support full static AST analysis, Smart Fix semicolon detection, and `javac`/`java` compile-and-run checks when JDK is installed, but do not produce line-by-line JVM bytecode step traces like Python's `sys.settrace`.
- **Static Call Resolution:** Change Ripple and call graphs are derived from static AST resolution and indicate *potential* impact rather than guaranteed runtime execution paths.
=======
# CODELENS
AI-powered Code Exploration and Visualization Platform
>>>>>>> 70c3c27bce313337aec521154bfe9b69cda89759
