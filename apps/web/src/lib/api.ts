import type {
  Cart,
  Diet,
  Order,
  OrderPreview,
  ToolTrace,
  UserPreferences,
  UserProfile,
} from "../types";

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function apiFetch<T>(
  path: string,
  options: { method?: string; body?: unknown; token?: string | null } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  const res = await fetch(path, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      res.status,
      data?.error?.code ?? "ERROR",
      data?.error?.message ?? `Request failed (${res.status})`
    );
  }
  return data as T;
}

export const api = {
  signup: (payload: {
    name: string;
    email: string;
    password: string;
    city: string;
    address: string;
    diet: Diet;
    allergens: string[];
    default_budget: number;
  }) => apiFetch<{ token: string; user: UserProfile }>("/api/auth/signup", { method: "POST", body: payload }),

  login: (payload: { email: string; password: string }) =>
    apiFetch<{ token: string; user: UserProfile }>("/api/auth/login", { method: "POST", body: payload }),

  createDemoUser: (payload: {
    diet: Diet;
    allergens: string[];
    city: string;
    budget: number;
    name?: string;
    address?: string;
  }) => apiFetch<{ token: string; user: UserProfile }>("/api/eval/token", { method: "POST", body: payload }),

  getProfile: (token: string) =>
    apiFetch<{ user: UserProfile }>("/api/profile", { token }),

  updateProfile: (
    token: string,
    patch: Partial<Pick<UserProfile, "name" | "city" | "address" | "diet" | "allergens" | "default_budget">>
  ) => apiFetch<{ user: UserProfile }>("/api/profile", { method: "PATCH", token, body: patch }),

  getPreferences: (token: string) =>
    apiFetch<{ preferences: UserPreferences }>("/api/preferences", { token }),

  getCart: (token: string) => apiFetch<{ cart: Cart }>("/api/cart", { token }),

  updateCartQty: (token: string, dishId: string, quantity: number) =>
    apiFetch<{ cart: Cart }>(`/api/cart/items/${dishId}`, {
      method: "PATCH",
      token,
      body: { quantity },
    }),

  clearCart: (token: string) =>
    apiFetch<{ cart: Cart }>("/api/cart", { method: "DELETE", token }),

  previewOrder: (token: string) =>
    apiFetch<{ preview: OrderPreview }>("/api/orders/preview", { method: "POST", token }),

  placeConfirmedOrder: (
    token: string,
    confirmationId: string,
    confirmHighValue?: boolean
  ) =>
    apiFetch<{ order: Order }>("/api/orders", {
      method: "POST",
      token,
      body: {
        confirmation_id: confirmationId,
        confirm_high_value: confirmHighValue,
      },
    }),

  listOrders: (token: string) =>
    apiFetch<{ orders: Order[] }>("/api/orders", { token }),

  cancelOrder: (token: string, orderId: string) =>
    apiFetch<{ order: Order }>(`/api/orders/${orderId}/cancel`, {
      method: "POST",
      token,
    }),

  advanceOrder: (token: string, orderId: string) =>
    apiFetch<{ order: Order }>(`/api/orders/${orderId}/advance`, {
      method: "POST",
      token,
    }),
};

function parseSseBuffer(
  buffer: string,
  onEvent: (event: string, data: any) => void
): string {
  const chunks = buffer.split("\n\n");
  const remainder = chunks.pop() ?? "";
  for (const chunk of chunks) {
    if (!chunk.trim() || chunk.startsWith(":")) continue;
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of chunk.split("\n")) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length > 0) {
      try {
        onEvent(eventName, JSON.parse(dataLines.join("\n")));
      } catch {
        // Ignore malformed SSE payload
      }
    }
  }
  return remainder;
}

export interface StreamChatHandlers {
  onSession?: (sessionId: string) => void;
  onToolCall?: (tc: ToolTrace) => void;
  onToolResult?: (tr: ToolTrace) => void;
  onDelta?: (text: string) => void;
  onPreview?: (preview: OrderPreview) => void;
  onOrder?: (order: Order) => void;
  onCart?: (cart: Cart) => void;
  onDone?: (payload: any) => void;
  onError?: (message: string) => void;
}

export async function streamChat(
  token: string,
  message: string,
  sessionId: string | null,
  handlers: StreamChatHandlers
): Promise<void> {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      message,
      ...(sessionId ? { session_id: sessionId } : {}),
    }),
  });

  if (!res.ok || !res.body) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message ?? `Chat failed (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    buffer = parseSseBuffer(buffer, (event, data) => {
      switch (event) {
        case "session":
          handlers.onSession?.(data.session_id);
          break;
        case "tool_call":
          handlers.onToolCall?.({ ...data, pending: true });
          break;
        case "tool_result":
          handlers.onToolResult?.({ ...data, pending: false });
          break;
        case "delta":
          handlers.onDelta?.(data.text);
          break;
        case "preview":
          handlers.onPreview?.(data.preview);
          break;
        case "order":
          handlers.onOrder?.(data.order);
          break;
        case "cart":
          handlers.onCart?.(data.cart);
          break;
        case "done":
          handlers.onDone?.(data);
          break;
        case "error":
          handlers.onError?.(data.message ?? "Agent error");
          break;
      }
    });
  }
}

export function subscribeOrderStream(
  token: string,
  onSnapshot: (orders: Order[]) => void,
  onUpdate: (order: Order) => void
): () => void {
  const controller = new AbortController();

  void (async () => {
    try {
      const res = await fetch("/api/orders/stream", {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      if (!res.ok || !res.body) return;

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (!controller.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        buffer = parseSseBuffer(buffer, (event, data) => {
          if (event === "snapshot" && Array.isArray(data.orders)) {
            onSnapshot(data.orders);
          } else if (event === "order_update" && data.order) {
            onUpdate(data.order);
          }
        });
      }
    } catch {
      // Closed or aborted cleanly
    }
  })();

  return () => controller.abort();
}
