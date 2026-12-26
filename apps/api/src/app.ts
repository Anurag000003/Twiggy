import fs from "node:fs";
import path from "node:path";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import type { DatabaseSync } from "node:sqlite";
import { config } from "./config/env.js";
import { createMcpRouter } from "./mcp/httpHandler.js";
import { createAgentRouter } from "./routes/agentRoutes.js";
import { createAuthRouter } from "./routes/authRoutes.js";
import { createCommerceRouter } from "./routes/commerceRoutes.js";
import { AppError } from "./utils/errors.js";

export function createApp(db: DatabaseSync): express.Express {
  const app = express();
  app.set("trust proxy", 1);

  app.use(
    cors({
      origin: config.corsOrigin === "*" ? true : config.corsOrigin,
      credentials: true,
      exposedHeaders: ["Mcp-Session-Id"],
    })
  );
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req, res) => {
    const counts = {
      restaurants: (
        db.prepare("SELECT COUNT(*) AS cnt FROM restaurants").get() as { cnt: number }
      ).cnt,
      dishes: (
        db.prepare("SELECT COUNT(*) AS cnt FROM dishes").get() as { cnt: number }
      ).cnt,
    };
    res.json({ status: "ok", service: "twiggy-api", ...counts });
  });

  app.use("/api", createAuthRouter(db));
  app.use("/api", createAgentRouter(db));
  app.use("/api", createCommerceRouter(db));
  app.use("/mcp", createMcpRouter(db));

  // Serve built Genie web app in single-container production deploys
  if (fs.existsSync(config.webDistDir)) {
    app.use(express.static(config.webDistDir));
    app.get(/^(?!\/api\/|\/mcp(?:\/|$)).*/, (_req, res) => {
      res.sendFile(path.join(config.webDistDir, "index.html"));
    });
  }

  app.use((_req, _res, next) => {
    next(new AppError(404, "NOT_FOUND", "Endpoint not found."));
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
          ...(err.details !== undefined ? { details: err.details } : {}),
        },
      });
      return;
    }

    console.error("Unhandled API error:", err);
    res.status(500).json({
      error: {
        code: "INTERNAL_ERROR",
        message: "Internal server error.",
      },
    });
  });

  return app;
}
