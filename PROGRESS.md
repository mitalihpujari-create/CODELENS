# CODELENS Development Checkpoint (`PROGRESS.md`)

## Current Status: Complete (VS Code-Style Code Workspace + Real Local PTY Integrated Terminal)

### Local PTY Terminal Architecture (`terminal-bridge/`)
- **`terminal-bridge/server.mjs`:** Localhost-only (`127.0.0.1:8002`) Node.js companion bridge using `node-pty` (Windows ConPTY) and `ws`.
  - Dynamically detects Windows PowerShell, PowerShell 7 (`pwsh`), Command Prompt (`cmd`), and Git Bash (`C:\Program Files\Git\bin\bash.exe`).
  - Validates localhost `Origin` allowlist and 256-bit random session token (`Authorization: Bearer` + WebSocket `?token=`).
  - Owns per-tab PTY processes with rolling 120 KB scrollback replay on reconnect, resize events (`cols`/`rows`), `Ctrl+C` (`\x03`) foreground interruption, process exit tracking, and Windows process-tree cleanup (`taskkill /T /F`) on close/exit.
- **FastAPI Separation & Sync (`backend/app/routers/projects.py`, `project_service.py`):**
  - Removed the allowlisted `terminal_service.py` and `/terminal/exec` endpoint so FastAPI never exposes host shell execution.
  - Added `working_copy_path` on `ProjectOut` and `POST /api/projects/{id}/files/sync` so files/folders created in the PTY terminal sync into CODELENS Explorer and all analysis modules.
- **Frontend Terminal UI (`frontend/src/`):**
  - `context/TerminalContext.tsx`: Persistent session state across route navigation, explicit user enable/disable consent toggle, shell selection, split pane tracking, and manual token fallback.
  - `components/XTermPane.tsx`: `@xterm/xterm` with `FitAddon`, `WebLinksAddon`, `SearchAddon`, `WebglAddon` (with automatic canvas fallback), copy/paste (`Ctrl+C`/`Ctrl+V`), `Ctrl+L` clear, resize observer, and WebSocket reconnect.
  - `components/IntegratedTerminalPanel.tsx`: Shell selector, New Terminal, New Terminal in Project, Split Terminal, inline Rename, Search bar, Clear, Ctrl+C interrupt, Maximize/Restore, and drag-resize in `CodeWorkspacePage.tsx`.
  - `vite.config.ts`: Same-origin pairing middleware `/__codelens/terminal-pairing` (`sec-fetch-site === 'same-origin'`).

### Verified Tests (All Passing)
- `backend\.venv\Scripts\python.exe -m pytest -v`: `4 passed`
- `frontend`: `npm.cmd run build` (`tsc && vite build`): exited `0`
- `terminal-bridge\test_pty_e2e.mjs`: `ALL_PTY_E2E_TESTS_PASSED` (401/403 security checks, PowerShell `Get-Location`/`Get-ChildItem`/`mkdir`/`New-Item`/`cd`/`python`/`node`/`npm`/`git`, Explorer sync, Monaco-to-PTY visibility, simultaneous FastAPI `:18081` + Vite `:18082`, `Ctrl+C` isolation, resize, and WebSocket scrollback reconnect) + CMD & Git Bash PTY verification (`cmd true`, `gitbash true`).
