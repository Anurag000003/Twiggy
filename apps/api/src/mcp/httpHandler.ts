import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Router, type Request, type Response } from "express";
import type { DatabaseSync } from "node:sqlite";
import { getUserProfileById } from "../services/userService.js";
import { verifyToken } from "../utils/crypto.js";
import { createTwiggyMcpServer } from "./server.js";

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  if (scheme?.toLowerCase() !== "bearer" || !token) return null;
  return token.trim();
}

function sendUnauthorized(res: Response, message: string): void {
  res.setHeader("WWW-Authenticate", 'Bearer realm="Twiggy MCP"');
  res.status(401).json({
    jsonrpc: "2.0",
    error: {
      code: -32001,
      message,
    },
    id: null,
  });
}

export function createMcpRouter(db: DatabaseSync): Router {
  const router = Router();

  router.post("/", async (req, res) => {
    const token = extractBearer(req);
    if (!token) {
      sendUnauthorized(res, "Missing Bearer token for /mcp.");
      return;
    }

    const payload = verifyToken(token);
    if (!payload) {
      sendUnauthorized(res, "Invalid or expired Bearer token.");
      return;
    }

    let user;
    try {
      user = getUserProfileById(db, payload.sub);
    } catch {
      sendUnauthorized(res, "User account no longer exists.");
      return;
    }

    const server = createTwiggyMcpServer(db, user);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on("close", () => {
      void transport.close();
      void server.close();
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error("MCP request error:", err);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: {
            code: -32603,
            message: "Internal MCP server error.",
          },
          id: null,
        });
      }
    }
  });

  // Stateless Streamable HTTP does not keep long-lived GET/DELETE sessions
  router.get("/", (_req, res) => {
    res.status(405).json({
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: "Method not allowed. Use POST /mcp with a Bearer token.",
      },
      id: null,
    });
  });

  router.delete("/", (_req, res) => {
    res.status(405).json({
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: "Method not allowed. Stateless MCP server has no sessions to delete.",
      },
      id: null,
    });
  });

  return router;
}
