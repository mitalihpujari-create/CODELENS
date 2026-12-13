import React, { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Columns2,
  Edit3,
  Eraser,
  FolderOpen,
  Maximize2,
  Minimize2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  SquareTerminal,
  Trash2,
  X,
  ZapOff,
} from "lucide-react";
import { useProject } from "../context/ProjectContext";
import { useTerminal } from "../context/TerminalContext";
import { ConfirmDialog } from "./ConfirmDialog";
import { XTermPane, type XTermPaneHandle } from "./XTermPane";

interface IntegratedTerminalPanelProps {
  maximized: boolean;
  onToggleMaximize: () => void;
  onFilesMayHaveChanged?: () => void;
}

export function IntegratedTerminalPanel({
  maximized,
  onToggleMaximize,
  onFilesMayHaveChanged,
}: IntegratedTerminalPanelProps) {
  const { currentProject, notify } = useProject();
  const {
    terminalEnabled,
    setTerminalEnabled,
    bridgeConfig,
    bridgeOnline,
    bridgeError,
    connectBridge,
    shells,
    selectedShellId,
    setSelectedShellId,
    sessions,
    activeSessionId,
    setActiveSessionId,
    splitSessionId,
    setSplitSessionId,
    createTerminal,
    closeTerminal,
    renameTerminal,
  } = useTerminal();

  const [focusedPaneId, setFocusedPaneId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const [confirmCloseId, setConfirmCloseId] = useState<string | null>(null);

  const primaryPaneRef = useRef<XTermPaneHandle>(null);
  const splitPaneRef = useRef<XTermPaneHandle>(null);
  const autoSpawnedProjectsRef = useRef<Set<string>>(new Set());

  const focusedHandle =
    focusedPaneId && focusedPaneId === splitSessionId ? splitPaneRef.current : primaryPaneRef.current;

  useEffect(() => {
    // Auto-create an initial terminal in the active project's working directory if none exists for it yet
    if (!terminalEnabled || !bridgeOnline || !bridgeConfig) return;
    const projKey = currentProject ? String(currentProject.id) : "none";
    const hasSessionForProject = currentProject
      ? sessions.some((s) => s.projectId === currentProject.id && s.status === "running")
      : sessions.length > 0;
    if (!hasSessionForProject && !autoSpawnedProjectsRef.current.has(projKey)) {
      autoSpawnedProjectsRef.current.add(projKey);
      createTerminal();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terminalEnabled, bridgeOnline, bridgeConfig, currentProject?.id]);

  const handleRequestClose = (sid: string) => {
    const sess = sessions.find((s) => s.id === sid);
    if (sess && sess.status === "running") {
      setConfirmCloseId(sid);
    } else {
      closeTerminal(sid);
    }
  };

  if (!terminalEnabled) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-5 text-center bg-[#0B1020]">
        <div className="max-w-lg bg-[#151F32] border border-[#27354B] rounded-md p-5 space-y-3">
          <div className="flex items-center justify-center gap-2 text-[#F5B94C] text-xs font-semibold uppercase tracking-wider">
            <ShieldAlert className="w-4 h-4" />
            Local OS Shell Consent Required
          </div>
          <p className="text-xs text-[#9BA9BF] leading-relaxed">
            CODELENS Integrated Terminal connects directly to real Windows shells (PowerShell, CMD,
            Git Bash) via the local <span className="font-mono text-[#F4F6FC]">node-pty</span> bridge
            bound to <span className="font-mono text-[#42C6D9]">127.0.0.1</span>. Commands execute
            with your current Windows user permissions and development PATH.
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              onClick={() => setTerminalEnabled(true)}
              className="px-4 py-2 rounded bg-[#8B7CFF] hover:bg-[#7a69f5] text-xs font-medium text-white"
            >
              Enable Local PTY Terminal
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!bridgeOnline || !bridgeConfig) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-5 text-center bg-[#0B1020]">
        <div className="max-w-lg bg-[#151F32] border border-[#27354B] rounded-md p-5 space-y-3">
          <div className="text-xs font-semibold text-[#FF647C]">
            Local PTY Terminal Bridge Offline
          </div>
          <p className="text-xs text-[#9BA9BF] leading-relaxed">
            {bridgeError ||
              "Could not reach the local node-pty bridge on 127.0.0.1:8002. Start the companion bridge locally:"}
          </p>
          <pre className="text-[11px] font-mono bg-[#0B1020] border border-[#27354B] rounded px-3 py-2 text-[#42C6D9] text-left overflow-x-auto">
            cd terminal-bridge; node server.mjs
          </pre>
          <div className="flex items-center justify-center gap-2">
            <button
              onClick={() => connectBridge()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-[#42C6D9] hover:bg-[#36b2c4] text-xs font-semibold text-[#0B1020]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Reconnect Bridge
            </button>
            <button
              onClick={() => setTerminalEnabled(false)}
              className="px-3 py-1.5 rounded bg-[#1B2940] border border-[#27354B] text-xs text-[#9BA9BF]"
            >
              Disable Terminal
            </button>
          </div>
        </div>
      </div>
    );
  }

  const activeSession = sessions.find((s) => s.id === activeSessionId) || sessions[0] || null;
  const splitSession =
    splitSessionId && splitSessionId !== activeSession?.id
      ? sessions.find((s) => s.id === splitSessionId) || null
      : null;

  return (
    <div className="h-full flex flex-col bg-[#0B1020] min-h-0">
      {/* Terminal Toolbar */}
      <div className="h-8 bg-[#151F32] border-b border-[#27354B] px-2.5 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <select
            value={selectedShellId}
            onChange={(e) => setSelectedShellId(e.target.value)}
            title="Select Shell Profile"
            className="bg-[#101827] border border-[#27354B] rounded px-2 py-0.5 text-[11px] font-mono text-[#F4F6FC] focus:outline-none focus:border-[#8B7CFF]"
          >
            {shells.map((sh) => (
              <option key={sh.id} value={sh.id}>
                {sh.name}
              </option>
            ))}
          </select>

          <button
            onClick={() => createTerminal()}
            title="New Terminal"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#1B2940] hover:bg-[#233552] border border-[#27354B] text-[11px] text-[#F4F6FC]"
          >
            <Plus className="w-3 h-3 text-[#39C98A]" />
            New
          </button>

          {currentProject && (
            <button
              onClick={() =>
                createTerminal({
                  cwd: currentProject.working_copy_path,
                  title: `${currentProject.name.slice(0, 14)}`,
                })
              }
              title={`New Terminal in ${currentProject.working_copy_path}`}
              className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#101827] hover:bg-[#1B2940] border border-[#27354B] text-[11px] text-[#42C6D9]"
            >
              <FolderOpen className="w-3 h-3" />
              In Project
            </button>
          )}

          <button
            onClick={() => {
              if (splitSession) {
                setSplitSessionId(null);
              } else {
                createTerminal({ split: true });
              }
            }}
            title={splitSession ? "Unsplit Terminal" : "Split Terminal Pane"}
            className={`p-1 rounded hover:bg-[#1B2940] ${
              splitSession ? "text-[#8B7CFF]" : "text-[#9BA9BF]"
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
          </button>

          {activeSession && (
            <span
              className="hidden lg:inline-block text-[10px] font-mono text-[#9BA9BF] truncate max-w-[260px] ml-1"
              title={activeSession.cwd}
            >
              cwd: {activeSession.cwd}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {searchOpen && (
            <div className="flex items-center gap-1 bg-[#101827] border border-[#27354B] rounded px-1.5 py-0.5 mr-1">
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") focusedHandle?.findNext(searchQuery);
                }}
                placeholder="Find in terminal..."
                className="w-28 bg-transparent text-[11px] font-mono text-[#F4F6FC] focus:outline-none"
              />
              <button
                onClick={() => focusedHandle?.findPrevious(searchQuery)}
                className="text-[#9BA9BF] hover:text-white"
                title="Previous match"
              >
                <ChevronUp className="w-3 h-3" />
              </button>
              <button
                onClick={() => focusedHandle?.findNext(searchQuery)}
                className="text-[#9BA9BF] hover:text-white"
                title="Next match"
              >
                <ChevronDown className="w-3 h-3" />
              </button>
            </div>
          )}

          <button
            onClick={() => setSearchOpen((s) => !s)}
            title="Search Terminal Output"
            className={`p-1 rounded hover:bg-[#1B2940] ${
              searchOpen ? "text-[#42C6D9]" : "text-[#9BA9BF]"
            }`}
          >
            <Search className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => {
              focusedHandle?.sendInterrupt();
              notify("info", "Sent Ctrl+C interrupt to foreground process.");
            }}
            title="Send Ctrl+C Interrupt"
            className="p-1 rounded hover:bg-[#1B2940] text-[#F5B94C]"
          >
            <ZapOff className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => focusedHandle?.clear()}
            title="Clear Terminal (Ctrl+L)"
            className="p-1 rounded hover:bg-[#1B2940] text-[#9BA9BF] hover:text-[#F4F6FC]"
          >
            <Eraser className="w-3.5 h-3.5" />
          </button>

          {onFilesMayHaveChanged && (
            <button
              onClick={onFilesMayHaveChanged}
              title="Sync disk changes from terminal into Explorer"
              className="p-1 rounded hover:bg-[#1B2940] text-[#39C98A]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            onClick={onToggleMaximize}
            title={maximized ? "Restore Panel Size" : "Maximize Terminal"}
            className="p-1 rounded hover:bg-[#1B2940] text-[#9BA9BF] hover:text-[#F4F6FC]"
          >
            {maximized ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Main Split Panes + VS Code Right Session List */}
      <div className="flex-1 flex min-h-0">
        <div className="flex-1 flex min-w-0 min-h-0 divide-x divide-[#27354B]">
          {activeSession ? (
            <XTermPane
              key={activeSession.id}
              ref={primaryPaneRef}
              sessionId={activeSession.id}
              bridgeConfig={bridgeConfig}
              isFocused={!focusedPaneId || focusedPaneId === activeSession.id}
              onFocus={() => setFocusedPaneId(activeSession.id)}
            />
          ) : (
            <div className="flex-1 flex items-center justify-center text-xs text-[#9BA9BF]">
              Click "+ New" to launch a PowerShell, CMD, or Git Bash session.
            </div>
          )}

          {splitSession && (
            <XTermPane
              key={splitSession.id}
              ref={splitPaneRef}
              sessionId={splitSession.id}
              bridgeConfig={bridgeConfig}
              isFocused={focusedPaneId === splitSession.id}
              onFocus={() => setFocusedPaneId(splitSession.id)}
            />
          )}
        </div>

        {/* VS Code Session Tabs Sidebar */}
        <div className="w-44 bg-[#101827] border-l border-[#27354B] flex flex-col overflow-y-auto shrink-0">
          <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#9BA9BF] border-b border-[#27354B]">
            Terminals ({sessions.length})
          </div>
          <div className="p-1 space-y-0.5">
            {sessions.map((s) => {
              const isAct = s.id === activeSession?.id || s.id === splitSession?.id;
              return (
                <div
                  key={s.id}
                  onClick={() => setActiveSessionId(s.id)}
                  className={`group flex items-center justify-between gap-1 px-2 py-1 rounded text-[11px] cursor-pointer ${
                    isAct
                      ? "bg-[#8B7CFF]/15 text-[#F4F6FC] border border-[#8B7CFF]/40"
                      : "text-[#9BA9BF] hover:bg-[#151F32] border border-transparent"
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        s.status === "running" ? "bg-[#39C98A]" : "bg-[#64748B]"
                      }`}
                    />
                    <SquareTerminal className="w-3 h-3 shrink-0 text-[#42C6D9]" />
                    {renamingId === s.id ? (
                      <input
                        type="text"
                        autoFocus
                        value={renameText}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setRenameText(e.target.value)}
                        onBlur={() => {
                          renameTerminal(s.id, renameText);
                          setRenamingId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            renameTerminal(s.id, renameText);
                            setRenamingId(null);
                          } else if (e.key === "Escape") {
                            setRenamingId(null);
                          }
                        }}
                        className="w-full bg-[#0B1020] border border-[#8B7CFF] rounded px-1 text-[11px] text-[#F4F6FC] focus:outline-none"
                      />
                    ) : (
                      <span className="truncate font-mono">{s.title}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 shrink-0">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setRenamingId(s.id);
                        setRenameText(s.title);
                      }}
                      title="Rename Terminal"
                      className="p-0.5 hover:text-white"
                    >
                      <Edit3 className="w-2.5 h-2.5" />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRequestClose(s.id);
                      }}
                      title="Kill & Close Terminal"
                      className="p-0.5 hover:text-[#FF647C]"
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(confirmCloseId)}
        title="Terminate Active Terminal Process"
        message="This terminal session is still running. Closing it will terminate its shell and any child processes (such as dev servers). Continue?"
        confirmLabel="Terminate & Close"
        danger
        onConfirm={() => {
          if (confirmCloseId) closeTerminal(confirmCloseId);
          setConfirmCloseId(null);
        }}
        onCancel={() => setConfirmCloseId(null)}
      />
    </div>
  );
}
