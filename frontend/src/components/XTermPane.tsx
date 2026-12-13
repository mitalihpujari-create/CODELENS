import React, { useEffect, useImperativeHandle, useRef, useState } from "react";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import type { BridgeConfig } from "../api/terminalBridge";
import { useTerminal } from "../context/TerminalContext";

export interface XTermPaneHandle {
  clear: () => void;
  findNext: (query: string) => void;
  findPrevious: (query: string) => void;
  sendInterrupt: () => void;
  focus: () => void;
}

interface XTermPaneProps {
  sessionId: string;
  bridgeConfig: BridgeConfig;
  isFocused?: boolean;
  onFocus?: () => void;
}

export const XTermPane = React.forwardRef<XTermPaneHandle, XTermPaneProps>(
  ({ sessionId, bridgeConfig, isFocused, onFocus }, ref) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const termRef = useRef<Terminal | null>(null);
    const fitAddonRef = useRef<FitAddon | null>(null);
    const searchAddonRef = useRef<SearchAddon | null>(null);
    const wsRef = useRef<WebSocket | null>(null);
    const [connStatus, setConnStatus] = useState<"connecting" | "connected" | "disconnected" | "exited">("connecting");
    const { markSessionExited, registerPaneSender, emitFsEvent } = useTerminal();

    const sendRaw = (data: string) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "input", data }));
      }
    };

    useImperativeHandle(ref, () => ({
      clear: () => {
        termRef.current?.clear();
        sendRaw("\x0c"); // Ctrl+L
      },
      findNext: (q: string) => {
        if (q) searchAddonRef.current?.findNext(q);
      },
      findPrevious: (q: string) => {
        if (q) searchAddonRef.current?.findPrevious(q);
      },
      sendInterrupt: () => {
        sendRaw("\x03"); // Ctrl+C
      },
      focus: () => {
        termRef.current?.focus();
      },
    }));

    useEffect(() => {
      const unreg = registerPaneSender(sessionId, sendRaw);
      return unreg;
    }, [sessionId, registerPaneSender]);

    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      const term = new Terminal({
        cursorBlink: true,
        cursorStyle: "block",
        fontFamily: "'JetBrains Mono', Consolas, 'Courier New', monospace",
        fontSize: 13,
        lineHeight: 1.25,
        scrollback: 5000,
        allowProposedApi: true,
        theme: {
          background: "#0B1020",
          foreground: "#F4F6FC",
          cursor: "#8B7CFF",
          cursorAccent: "#0B1020",
          selectionBackground: "rgba(139, 124, 255, 0.35)",
          black: "#101827",
          red: "#FF647C",
          green: "#39C98A",
          yellow: "#F5B94C",
          blue: "#8B7CFF",
          magenta: "#C084FC",
          cyan: "#42C6D9",
          white: "#F4F6FC",
          brightBlack: "#64748B",
          brightRed: "#FF8095",
          brightGreen: "#5FE0A6",
          brightYellow: "#F9CE74",
          brightBlue: "#A69BFF",
          brightMagenta: "#D8B4FE",
          brightCyan: "#6ADDF0",
          brightWhite: "#FFFFFF",
        },
      });

      const fitAddon = new FitAddon();
      const webLinksAddon = new WebLinksAddon();
      const searchAddon = new SearchAddon();
      term.loadAddon(fitAddon);
      term.loadAddon(webLinksAddon);
      term.loadAddon(searchAddon);
      term.open(container);

      try {
        const webgl = new WebglAddon();
        webgl.onContextLoss(() => webgl.dispose());
        term.loadAddon(webgl);
      } catch {
        // Canvas/DOM renderer works automatically when WebGL is unavailable
      }

      fitAddon.fit();
      termRef.current = term;
      fitAddonRef.current = fitAddon;
      searchAddonRef.current = searchAddon;

      // Handle Ctrl+C copy when text is selected, otherwise send SIGINT (\x03) to PTY
      // Handle Ctrl+V paste from clipboard
      term.attachCustomKeyEventHandler((ev: KeyboardEvent) => {
        if (ev.type !== "keydown") return true;
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "c" && term.hasSelection()) {
          navigator.clipboard?.writeText(term.getSelection());
          term.clearSelection();
          return false;
        }
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "v") {
          navigator.clipboard?.readText().then((txt) => {
            if (txt) sendRaw(txt);
          });
          return false;
        }
        return true;
      });

      let closedByCleanup = false;
      let reconnectTimer: number | null = null;
      let hasExited = false;
      let reconnectDelay = 600;

      const connectWs = () => {
        if (closedByCleanup || hasExited) return;
        setConnStatus("connecting");
        const wsUrl = `${bridgeConfig.wsUrl}/ws?sessionId=${encodeURIComponent(
          sessionId
        )}&token=${encodeURIComponent(bridgeConfig.token)}`;
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        ws.onopen = () => {
          setConnStatus("connected");
          reconnectDelay = 600;
          fitAddon.fit();
          ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
        };

        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(ev.data);
            if (msg.type === "replay" && typeof msg.data === "string") {
              term.reset();
              term.write(msg.data);
            } else if (msg.type === "output" && typeof msg.data === "string") {
              term.write(msg.data);
            } else if (msg.type === "fs_change") {
              emitFsEvent({
                type: "fs_change",
                projectId: msg.projectId ?? null,
                changedPath: msg.changedPath ?? null,
              });
            } else if (msg.type === "fs_error") {
              emitFsEvent({
                type: "fs_error",
                projectId: msg.projectId ?? null,
                message: msg.message || "Filesystem watcher error",
              });
            } else if (msg.type === "exit") {
              hasExited = true;
              setConnStatus("exited");
              markSessionExited(sessionId, msg.exitCode ?? 0);
              term.write(`\r\n\x1b[90m[Process exited with code ${msg.exitCode ?? 0}]\x1b[0m\r\n`);
            }
          } catch {
            // ignore non-JSON
          }
        };

        ws.onclose = () => {
          if (closedByCleanup || hasExited) return;
          setConnStatus("disconnected");
          reconnectTimer = window.setTimeout(() => {
            reconnectDelay = Math.min(4000, reconnectDelay * 1.5);
            connectWs();
          }, reconnectDelay);
        };
      };

      connectWs();

      const dataDisp = term.onData((data) => {
        sendRaw(data);
      });

      const resizeDisp = term.onResize(({ cols, rows }) => {
        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "resize", cols, rows }));
        }
      });

      const ro = new ResizeObserver(() => {
        try {
          fitAddon.fit();
        } catch {
          // ignore if container hidden
        }
      });
      ro.observe(container);

      return () => {
        closedByCleanup = true;
        if (reconnectTimer !== null) clearTimeout(reconnectTimer);
        ro.disconnect();
        dataDisp.dispose();
        resizeDisp.dispose();
        wsRef.current?.close();
        term.dispose();
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sessionId, bridgeConfig.wsUrl, bridgeConfig.token]);

    useEffect(() => {
      if (isFocused) {
        termRef.current?.focus();
      }
    }, [isFocused]);

    return (
      <div
        onClick={() => {
          onFocus?.();
          termRef.current?.focus();
        }}
        className={`relative flex-1 h-full min-w-0 bg-[#0B1020] overflow-hidden ${
          isFocused ? "ring-1 ring-inset ring-[#8B7CFF]/40" : ""
        }`}
      >
        <div ref={containerRef} className="w-full h-full p-1.5" />
        {connStatus !== "connected" && (
          <div className="absolute top-1.5 right-2 px-2 py-0.5 rounded bg-[#151F32]/90 border border-[#27354B] text-[10px] font-mono text-[#F5B94C]">
            {connStatus === "connecting"
              ? "connecting PTY..."
              : connStatus === "exited"
              ? "exited"
              : "reconnecting..."}
          </div>
        )}
      </div>
    );
  }
);
