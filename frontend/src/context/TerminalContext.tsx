import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  type BridgeConfig,
  fetchLocalBridgePairing,
  terminalBridgeApi,
} from "../api/terminalBridge";
import type { PtySessionInfo, ShellProfile } from "../types";
import { useProject } from "./ProjectContext";

interface TerminalContextValue {
  terminalEnabled: boolean;
  setTerminalEnabled: (enabled: boolean) => void;
  bridgeConfig: BridgeConfig | null;
  bridgeOnline: boolean;
  bridgeError: string | null;
  manualToken: string;
  setManualToken: (tok: string) => void;
  connectBridge: () => Promise<BridgeConfig | null>;
  shells: ShellProfile[];
  selectedShellId: string;
  setSelectedShellId: (id: string) => void;
  sessions: PtySessionInfo[];
  activeSessionId: string | null;
  setActiveSessionId: (id: string | null) => void;
  splitSessionId: string | null;
  setSplitSessionId: (id: string | null) => void;
  createTerminal: (opts?: { shellId?: string; cwd?: string; title?: string; split?: boolean }) => Promise<PtySessionInfo | null>;
  closeTerminal: (sessionId: string) => Promise<void>;
  renameTerminal: (sessionId: string, title: string) => Promise<void>;
  refreshSessions: () => Promise<void>;
  markSessionExited: (sessionId: string, exitCode: number | null) => void;
  registerPaneSender: (sessionId: string, sender: (data: string) => void) => () => void;
  sendInputToSession: (sessionId: string, data: string) => boolean;
  subscribeFsEvents: (
    cb: (ev: { type: "fs_change" | "fs_error"; projectId: number | null; changedPath?: string | null; message?: string }) => void
  ) => () => void;
  emitFsEvent: (ev: {
    type: "fs_change" | "fs_error";
    projectId: number | null;
    changedPath?: string | null;
    message?: string;
  }) => void;
}

const TerminalContext = createContext<TerminalContextValue | undefined>(undefined);

export function TerminalProvider({ children }: { children: React.ReactNode }) {
  const { currentProject, currentProjectId, notify } = useProject();

  const [terminalEnabled, setTerminalEnabledState] = useState<boolean>(() => {
    return localStorage.getItem("codelens_local_terminal_enabled") === "true";
  });
  const [manualToken, setManualTokenState] = useState<string>(() => {
    return localStorage.getItem("codelens_terminal_manual_token") || "";
  });
  const [bridgeConfig, setBridgeConfig] = useState<BridgeConfig | null>(null);
  const [bridgeOnline, setBridgeOnline] = useState(false);
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [shells, setShells] = useState<ShellProfile[]>([]);
  const [selectedShellId, setSelectedShellId] = useState("powershell");
  const [sessions, setSessions] = useState<PtySessionInfo[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [splitSessionId, setSplitSessionId] = useState<string | null>(null);

  const paneSendersRef = useRef<Map<string, (data: string) => void>>(new Map());
  const fsListenersRef = useRef<
    Set<(ev: { type: "fs_change" | "fs_error"; projectId: number | null; changedPath?: string | null; message?: string }) => void>
  >(new Set());

  const setTerminalEnabled = useCallback((enabled: boolean) => {
    setTerminalEnabledState(enabled);
    localStorage.setItem("codelens_local_terminal_enabled", String(enabled));
    if (!enabled) {
      setBridgeOnline(false);
    }
  }, []);

  const setManualToken = useCallback((tok: string) => {
    setManualTokenState(tok);
    localStorage.setItem("codelens_terminal_manual_token", tok);
  }, []);

  const connectBridge = useCallback(async (): Promise<BridgeConfig | null> => {
    if (!terminalEnabled) return null;
    setBridgeError(null);
    try {
      let cfg: BridgeConfig;
      try {
        cfg = await fetchLocalBridgePairing();
      } catch (pairErr: any) {
        if (manualToken.trim()) {
          cfg = {
            httpUrl: "http://127.0.0.1:8002",
            wsUrl: "ws://127.0.0.1:8002",
            token: manualToken.trim(),
          };
        } else {
          throw pairErr;
        }
      }

      const [{ shells: detected }, { sessions: existing }] = await Promise.all([
        terminalBridgeApi.listShells(cfg),
        terminalBridgeApi.listSessions(cfg),
      ]);
      setBridgeConfig(cfg);
      setBridgeOnline(true);
      setShells(detected);
      const defShell = detected.find((s) => s.default) || detected[0];
      if (defShell && !detected.some((s) => s.id === selectedShellId)) {
        setSelectedShellId(defShell.id);
      }
      setSessions(existing);
      if (existing.length > 0 && !activeSessionId) {
        setActiveSessionId(existing[0].id);
      }
      return cfg;
    } catch (err: any) {
      setBridgeOnline(false);
      setBridgeConfig(null);
      setBridgeError(
        err.message ||
          "Local PTY Terminal Bridge is offline. Start 'node server.mjs' inside terminal-bridge/."
      );
      return null;
    }
  }, [terminalEnabled, manualToken, selectedShellId, activeSessionId]);

  useEffect(() => {
    if (terminalEnabled) {
      connectBridge();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terminalEnabled]);

  const refreshSessions = useCallback(async () => {
    if (!bridgeConfig) return;
    try {
      const { sessions: list } = await terminalBridgeApi.listSessions(bridgeConfig);
      setSessions(list);
    } catch {
      setBridgeOnline(false);
    }
  }, [bridgeConfig]);

  const createTerminal = useCallback(
    async (opts?: { shellId?: string; cwd?: string; title?: string; split?: boolean }) => {
      let cfg = bridgeConfig;
      if (!cfg) {
        cfg = await connectBridge();
      }
      if (!cfg) return null;

      try {
        const targetCwd = opts?.cwd || currentProject?.working_copy_path || undefined;
        const shellToUse = opts?.shellId || selectedShellId;
        const { session } = await terminalBridgeApi.createSession(cfg, {
          shellId: shellToUse,
          cwd: targetCwd,
          projectRoot: currentProject?.working_copy_path || targetCwd,
          projectId: currentProjectId,
          title: opts?.title,
        });
        setSessions((prev) => [...prev, session]);
        if (opts?.split && activeSessionId) {
          setSplitSessionId(session.id);
        } else {
          setActiveSessionId(session.id);
        }
        return session;
      } catch (err: any) {
        notify("error", err.message || "Failed to spawn terminal session");
        return null;
      }
    },
    [bridgeConfig, connectBridge, currentProject, currentProjectId, selectedShellId, activeSessionId, notify]
  );

  const closeTerminal = useCallback(
    async (sessionId: string) => {
      if (!bridgeConfig) return;
      try {
        await terminalBridgeApi.closeSession(bridgeConfig, sessionId);
      } catch {
        // ignore if already gone
      }
      setSessions((prev) => {
        const remaining = prev.filter((s) => s.id !== sessionId);
        if (activeSessionId === sessionId) {
          setActiveSessionId(remaining.length > 0 ? remaining[remaining.length - 1].id : null);
        }
        if (splitSessionId === sessionId) {
          setSplitSessionId(null);
        }
        return remaining;
      });
    },
    [bridgeConfig, activeSessionId, splitSessionId]
  );

  const renameTerminal = useCallback(
    async (sessionId: string, title: string) => {
      if (!bridgeConfig || !title.trim()) return;
      try {
        const { session } = await terminalBridgeApi.renameSession(bridgeConfig, sessionId, title.trim());
        setSessions((prev) => prev.map((s) => (s.id === sessionId ? session : s)));
      } catch (err: any) {
        notify("error", err.message || "Failed to rename terminal");
      }
    },
    [bridgeConfig, notify]
  );

  const markSessionExited = useCallback((sessionId: string, exitCode: number | null) => {
    setSessions((prev) =>
      prev.map((s) => (s.id === sessionId ? { ...s, status: "exited", exitCode } : s))
    );
  }, []);

  const registerPaneSender = useCallback((sessionId: string, sender: (data: string) => void) => {
    paneSendersRef.current.set(sessionId, sender);
    return () => {
      paneSendersRef.current.delete(sessionId);
    };
  }, []);

  const sendInputToSession = useCallback((sessionId: string, data: string) => {
    const sender = paneSendersRef.current.get(sessionId);
    if (!sender) return false;
    sender(data);
    return true;
  }, []);

  // When active project changes, focus an existing session for that project if one exists
  useEffect(() => {
    if (!currentProjectId) return;
    const match = sessions.find((s) => s.projectId === currentProjectId && s.status === "running");
    if (match && match.id !== activeSessionId) {
      setActiveSessionId(match.id);
    }
  }, [currentProjectId, sessions, activeSessionId]);

  const subscribeFsEvents = useCallback(
    (
      cb: (ev: {
        type: "fs_change" | "fs_error";
        projectId: number | null;
        changedPath?: string | null;
        message?: string;
      }) => void
    ) => {
      fsListenersRef.current.add(cb);
      return () => {
        fsListenersRef.current.delete(cb);
      };
    },
    []
  );

  const emitFsEvent = useCallback(
    (ev: {
      type: "fs_change" | "fs_error";
      projectId: number | null;
      changedPath?: string | null;
      message?: string;
    }) => {
      for (const cb of fsListenersRef.current) {
        cb(ev);
      }
    },
    []
  );

  return (
    <TerminalContext.Provider
      value={{
        terminalEnabled,
        setTerminalEnabled,
        bridgeConfig,
        bridgeOnline,
        bridgeError,
        manualToken,
        setManualToken,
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
        refreshSessions,
        markSessionExited,
        registerPaneSender,
        sendInputToSession,
        subscribeFsEvents,
        emitFsEvent,
      }}
    >
      {children}
    </TerminalContext.Provider>
  );
}

export function useTerminal() {
  const ctx = useContext(TerminalContext);
  if (!ctx) throw new Error("useTerminal must be used inside TerminalProvider");
  return ctx;
}
