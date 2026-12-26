import { Router, type Response } from "express";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { runGenieAgent } from "../agent/genieAgent.js";
import { config } from "../config/env.js";
import { createAuthMiddleware } from "../middleware/auth.js";
import { getCart } from "../services/cartService.js";
import {
  appendChatMessage,
  deleteChatSession,
  ensureChatSession,
  getChatMessages,
  listChatSessions,
} from "../services/chatStore.js";
import { orderEventBus } from "../services/orderEvents.js";
import { listOrders } from "../services/orderService.js";
import { getUserPreferences } from "../services/preferenceService.js";
import { AppError } from "../utils/errors.js";

const chatRequestSchema = z.object({
  message: z.string().min(1).max(2000),
  session_id: z.string().min(1).optional(),
});

function sendSseEvent(res: Response, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function createAgentRouter(db: DatabaseSync): Router {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(db);

  // G2: Preference memory derived from past orders
  router.get("/preferences", requireAuth, (req, res, next) => {
    try {
      const preferences = getUserPreferences(db, req.user!.id);
      res.json({ preferences });
    } catch (err) {
      next(err);
    }
  });

  // G3: Live order tracking SSE stream pushed to chat & UI
  router.get("/orders/stream", requireAuth, (req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const userId = req.user!.id;
    const currentOrders = listOrders(db, userId);
    sendSseEvent(res, "snapshot", { orders: currentOrders });

    const unsubscribe = orderEventBus.subscribeUser(userId, (evt) => {
      sendSseEvent(res, "order_update", evt);
    });

    const keepAlive = setInterval(() => {
      res.write(": ping\n\n");
    }, 20_000);
    keepAlive.unref?.();

    req.on("close", () => {
      clearInterval(keepAlive);
      unsubscribe();
      res.end();
    });
  });

  // Chat session persistence
  router.get("/chat/sessions", requireAuth, (req, res, next) => {
    try {
      const sessions = listChatSessions(db, req.user!.id);
      res.json({ sessions });
    } catch (err) {
      next(err);
    }
  });

  router.get("/chat/sessions/:id/messages", requireAuth, (req, res, next) => {
    try {
      const messages = getChatMessages(db, req.user!.id, req.params.id);
      res.json({ messages });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/chat/sessions/:id", requireAuth, (req, res, next) => {
    try {
      deleteChatSession(db, req.user!.id, req.params.id);
      res.json({ deleted: true });
    } catch (err) {
      next(err);
    }
  });

  // G1 + M4: Streaming Genie chat endpoint backed by /mcp
  router.post("/chat", requireAuth, async (req, res, next) => {
    const parsed = chatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      next(
        new AppError(
          400,
          "VALIDATION_ERROR",
          "Message is required.",
          parsed.error.flatten()
        )
      );
      return;
    }

    const authHeader = req.headers.authorization ?? "";
    const bearerToken = authHeader.replace(/^Bearer\s+/i, "").trim();
    const user = req.user!;

    let session;
    try {
      session = ensureChatSession(
        db,
        user.id,
        parsed.data.session_id,
        parsed.data.message
      );
    } catch (err) {
      next(err);
      return;
    }

    const priorMessages = getChatMessages(db, user.id, session.id, 20).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    // Persist user message immediately
    appendChatMessage(db, session.id, {
      role: "user",
      content: parsed.data.message,
    });

    // Call this server's own /mcp endpoint over local loopback to avoid
    // reverse-proxy http->https redirects behind Railway/Render TLS termination.
    const localPort = req.socket?.localPort || config.port;
    const mcpUrl = `http://127.0.0.1:${localPort}/mcp`;

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    sendSseEvent(res, "session", { session_id: session.id });

    try {
      const result = await runGenieAgent({
        db,
        user,
        bearerToken,
        mcpUrl,
        history: priorMessages,
        userMessage: parsed.data.message,
        onEvent: (evt) => {
          sendSseEvent(res, evt.type, evt.data);
        },
      });

      const savedAssistant = appendChatMessage(db, session.id, {
        role: "assistant",
        content: result.reply,
        tool_calls: result.tool_calls,
        preview: result.preview,
      });

      const cart = getCart(db, user);
      sendSseEvent(res, "cart", { cart });
      sendSseEvent(res, "done", {
        session_id: session.id,
        message: savedAssistant,
        tool_calls: result.tool_calls,
        preview: result.preview,
        order: result.order,
        metrics: result.metrics,
      });
    } catch (err) {
      console.error("Genie chat error:", err);
      sendSseEvent(res, "error", {
        message:
          err instanceof Error ? err.message : "Failed to process chat message.",
      });
    } finally {
      res.end();
    }
  });

  return router;
}
