import type { PtySessionInfo, ShellProfile } from "../types";

export interface BridgeConfig {
  httpUrl: string;
  wsUrl: string;
  token: string;
}

export async function fetchLocalBridgePairing(): Promise<BridgeConfig> {
  const resp = await fetch("/__codelens/terminal-pairing", { cache: "no-store" });
  if (!resp.ok) {
    let msg = "Local PTY terminal bridge is unavailable.";
    try {
      const err = await resp.json();
      if (err?.error) msg = err.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return resp.json();
}

async function bridgeRequest<T>(cfg: BridgeConfig, path: string, options?: RequestInit): Promise<T> {
  const resp = await fetch(`${cfg.httpUrl}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${cfg.token}`,
      ...(options?.headers || {}),
    },
  });
  if (!resp.ok) {
    let msg = `Bridge error (${resp.status})`;
    try {
      const data = await resp.json();
      if (data?.error) msg = data.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return resp.json();
}

export const terminalBridgeApi = {
  health: async (httpUrl: string) => {
    const resp = await fetch(`${httpUrl}/health`, { cache: "no-store" });
    if (!resp.ok) throw new Error("Terminal bridge offline");
    return resp.json() as Promise<{
      status: string;
      activeSessions: number;
      shells: ShellProfile[];
    }>;
  },
  listShells: (cfg: BridgeConfig) =>
    bridgeRequest<{ shells: ShellProfile[] }>(cfg, "/shells"),
  listSessions: (cfg: BridgeConfig, projectId?: number | null) =>
    bridgeRequest<{ sessions: PtySessionInfo[] }>(
      cfg,
      projectId !== undefined && projectId !== null
        ? `/sessions?projectId=${projectId}`
        : "/sessions"
    ),
  createSession: (
    cfg: BridgeConfig,
    payload: {
      shellId?: string;
      cwd?: string;
      projectRoot?: string;
      projectId?: number | null;
      title?: string;
      cols?: number;
      rows?: number;
    }
  ) =>
    bridgeRequest<{ session: PtySessionInfo }>(cfg, "/sessions", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  renameSession: (cfg: BridgeConfig, sessionId: string, title: string) =>
    bridgeRequest<{ session: PtySessionInfo }>(cfg, `/sessions/${encodeURIComponent(sessionId)}/rename`, {
      method: "PATCH",
      body: JSON.stringify({ title }),
    }),
  closeSession: (cfg: BridgeConfig, sessionId: string) =>
    bridgeRequest<{ deleted: string }>(cfg, `/sessions/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
    }),
};
