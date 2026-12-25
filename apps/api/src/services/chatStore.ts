import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { AppError } from "../utils/errors.js";

export interface ChatSessionDTO {
  id: string;
  user_id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface StoredToolTrace {
  id: string;
  name: string;
  args: Record<string, unknown>;
  is_error: boolean;
  duration_ms: number;
  summary: string;
}

export interface ChatMessageDTO {
  id: string;
  session_id: string;
  role: "user" | "assistant";
  content: string;
  tool_calls: StoredToolTrace[];
  preview: Record<string, unknown> | null;
  created_at: string;
}

export function ensureChatSession(
  db: DatabaseSync,
  userId: string,
  sessionId?: string,
  initialTitle?: string
): ChatSessionDTO {
  if (sessionId) {
    const existing = db
      .prepare("SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?")
      .get(sessionId, userId) as ChatSessionDTO | undefined;
    if (existing) return existing;
    throw new AppError(404, "SESSION_NOT_FOUND", `Chat session ${sessionId} not found.`);
  }

  const id = `SES_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  const title = (initialTitle?.trim() || "New order chat").slice(0, 60);
  db.prepare(
    "INSERT INTO chat_sessions (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)"
  ).run(id, userId, title, now, now);
  return { id, user_id: userId, title, created_at: now, updated_at: now };
}

export function listChatSessions(db: DatabaseSync, userId: string): ChatSessionDTO[] {
  return db
    .prepare(
      "SELECT * FROM chat_sessions WHERE user_id = ? ORDER BY updated_at DESC LIMIT 30"
    )
    .all(userId) as unknown as ChatSessionDTO[];
}

export function deleteChatSession(
  db: DatabaseSync,
  userId: string,
  sessionId: string
): void {
  const res = db
    .prepare("DELETE FROM chat_sessions WHERE id = ? AND user_id = ?")
    .run(sessionId, userId);
  if (res.changes === 0) {
    throw new AppError(404, "SESSION_NOT_FOUND", `Chat session ${sessionId} not found.`);
  }
}

export function appendChatMessage(
  db: DatabaseSync,
  sessionId: string,
  input: {
    role: "user" | "assistant";
    content: string;
    tool_calls?: StoredToolTrace[];
    preview?: Record<string, unknown> | null;
  }
): ChatMessageDTO {
  const id = `MSG_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO chat_messages (id, session_id, role, content, tool_calls_json, preview_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    sessionId,
    input.role,
    input.content,
    input.tool_calls ? JSON.stringify(input.tool_calls) : null,
    input.preview ? JSON.stringify(input.preview) : null,
    now
  );
  db.prepare("UPDATE chat_sessions SET updated_at = ? WHERE id = ?").run(now, sessionId);

  return {
    id,
    session_id: sessionId,
    role: input.role,
    content: input.content,
    tool_calls: input.tool_calls ?? [],
    preview: input.preview ?? null,
    created_at: now,
  };
}

export function getChatMessages(
  db: DatabaseSync,
  userId: string,
  sessionId: string,
  limit = 40
): ChatMessageDTO[] {
  const session = db
    .prepare("SELECT id FROM chat_sessions WHERE id = ? AND user_id = ?")
    .get(sessionId, userId) as { id: string } | undefined;
  if (!session) {
    throw new AppError(404, "SESSION_NOT_FOUND", `Chat session ${sessionId} not found.`);
  }

  const rows = db
    .prepare(
      `SELECT id, session_id, role, content, tool_calls_json, preview_json, created_at
       FROM chat_messages
       WHERE session_id = ?
       ORDER BY created_at DESC, rowid DESC
       LIMIT ?`
    )
    .all(sessionId, limit) as unknown as Array<{
    id: string;
    session_id: string;
    role: "user" | "assistant";
    content: string;
    tool_calls_json: string | null;
    preview_json: string | null;
    created_at: string;
  }>;

  return rows.reverse().map((r) => ({
    id: r.id,
    session_id: r.session_id,
    role: r.role,
    content: r.content,
    tool_calls: r.tool_calls_json ? JSON.parse(r.tool_calls_json) : [],
    preview: r.preview_json ? JSON.parse(r.preview_json) : null,
    created_at: r.created_at,
  }));
}
