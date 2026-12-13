import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

function parseOriginHeader(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

function getViteAllowedOrigins(port: number, isHttps: boolean): Set<string> {
  const proto = isHttps ? "https" : "http";
  return new Set([`${proto}://localhost:${port}`, `${proto}://127.0.0.1:${port}`]);
}

function isValidLocalHostHeader(hostHeader: string | undefined, port: number): boolean {
  if (!hostHeader) return false;
  return hostHeader === `localhost:${port}` || hostHeader === `127.0.0.1:${port}`;
}

async function syncOriginWithBridge(sessionFile: string, origins: string[]): Promise<void> {
  if (!fs.existsSync(sessionFile)) return;
  try {
    const data = JSON.parse(fs.readFileSync(sessionFile, "utf8"));
    if (!data?.host || !data?.port || !data?.token) return;
    await fetch(`http://${data.host}:${data.port}/internal/register-frontend-origin`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${data.token}`,
      },
      body: JSON.stringify({ origins }),
    });
  } catch {
    // Bridge may not be running yet; bridge also reads frontend/.vite-origin.json on startup
  }
}

function codelensBridgePairingPlugin(): Plugin {
  const sessionFile = path.resolve(__dirname, "../terminal-bridge/.bridge-session.json");
  const originFile = path.resolve(__dirname, ".vite-origin.json");

  return {
    name: "codelens-bridge-pairing",
    configureServer(server) {
      const getActualPort = (): number | null => {
        const addr = server.httpServer?.address();
        if (addr && typeof addr === "object" && typeof addr.port === "number") {
          return addr.port;
        }
        return server.config.server.port ?? null;
      };

      const isHttps = Boolean(server.config.server.https);

      const persistAndRegisterOrigins = () => {
        const actualPort = getActualPort();
        if (!actualPort) return;
        const origins = Array.from(getViteAllowedOrigins(actualPort, isHttps));
        try {
          fs.writeFileSync(
            originFile,
            JSON.stringify({ port: actualPort, origins, updatedAt: new Date().toISOString() }, null, 2)
          );
        } catch {
          // ignore write errors
        }
        void syncOriginWithBridge(sessionFile, origins);
      };

      server.httpServer?.once("listening", persistAndRegisterOrigins);

      server.middlewares.use("/__codelens/terminal-pairing", async (req, res) => {
        const actualPort = getActualPort();
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Cache-Control", "no-store");

        if (!actualPort) {
          res.statusCode = 503;
          res.end(JSON.stringify({ error: "Vite server port is not initialized yet." }));
          return;
        }

        const allowedOrigins = getViteAllowedOrigins(actualPort, isHttps);
        const hostOk = isValidLocalHostHeader(req.headers.host, actualPort);
        const reqOrigin = parseOriginHeader(req.headers.origin);
        const refererOrigin = parseOriginHeader(req.headers.referer);
        const fetchSite = req.headers["sec-fetch-site"];

        // Reject explicit cross-site metadata immediately
        if (fetchSite && fetchSite !== "same-origin") {
          res.statusCode = 403;
          res.end(JSON.stringify({ error: "Cross-site pairing requests are forbidden." }));
          return;
        }

        let authorized = false;
        if (reqOrigin) {
          // When Origin header is present, it must match this exact local Vite instance
          authorized = hostOk && allowedOrigins.has(reqOrigin);
        } else {
          // Same-origin GET requests may omit Origin; require matching Host + explicit same-origin proof
          const refererMatches = Boolean(refererOrigin && allowedOrigins.has(refererOrigin));
          const sameOriginMetadata = fetchSite === "same-origin";
          authorized = hostOk && (sameOriginMetadata || refererMatches);
        }

        if (!authorized) {
          res.statusCode = 403;
          res.end(JSON.stringify({ error: "Origin not permitted for terminal pairing." }));
          return;
        }

        if (!fs.existsSync(sessionFile)) {
          res.statusCode = 404;
          res.end(JSON.stringify({ error: "Local PTY terminal bridge is not running." }));
          return;
        }

        try {
          const data = JSON.parse(fs.readFileSync(sessionFile, "utf8"));
          const originsList = Array.from(allowedOrigins);
          try {
            fs.writeFileSync(
              originFile,
              JSON.stringify({ port: actualPort, origins: originsList, updatedAt: new Date().toISOString() }, null, 2)
            );
          } catch {
            // ignore
          }
          await syncOriginWithBridge(sessionFile, originsList);

          res.statusCode = 200;
          res.end(
            JSON.stringify({
              httpUrl: `http://${data.host}:${data.port}`,
              wsUrl: `ws://${data.host}:${data.port}`,
              token: data.token,
            })
          );
        } catch {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: "Failed to read bridge session file." }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), codelensBridgePairingPlugin()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: process.env.VITE_API_TARGET || "http://127.0.0.1:8001",
        changeOrigin: true,
      },
    },
  },
});
