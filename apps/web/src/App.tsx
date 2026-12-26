import { useEffect, useMemo, useRef, useState } from "react";
import {
  LogOut,
  Mic,
  MicOff,
  Package,
  Radio,
  RotateCcw,
  Send,
  Settings2,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  UtensilsCrossed,
  Volume2,
  VolumeX,
} from "lucide-react";
import { AuthView } from "./components/AuthView";
import { CartPanel } from "./components/CartPanel";
import { OrdersPanel } from "./components/OrdersPanel";
import { PreviewCard } from "./components/PreviewCard";
import { ProfileModal } from "./components/ProfileModal";
import { ToolTraceView } from "./components/ToolTrace";
import { api, streamChat, subscribeOrderStream } from "./lib/api";
import type {
  Cart,
  ChatMessage,
  Order,
  OrderPreview,
  ToolTrace,
  UserPreferences,
  UserProfile,
} from "./types";

const TOKEN_KEY = "twiggy_token";

export default function App() {
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem(TOKEN_KEY)
  );
  const [user, setUser] = useState<UserProfile | null>(null);
  const [booting, setBooting] = useState(Boolean(token));

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);

  const [cart, setCart] = useState<Cart | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [prefs, setPrefs] = useState<UserPreferences | null>(null);
  const [sideTab, setSideTab] = useState<"cart" | "orders">("cart");
  const [sideBusy, setSideBusy] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [sseConnected, setSseConnected] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceReplyEnabled, setVoiceReplyEnabled] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const seenStatusesRef = useRef<Map<string, string>>(new Map());
  const recognitionRef = useRef<any>(null);

  const speechSupported =
    typeof window !== "undefined" &&
    Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages]);

  // Restore existing session on reload
  useEffect(() => {
    if (!token) {
      setBooting(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const [profRes, cartRes, ordersRes, prefsRes] = await Promise.all([
          api.getProfile(token),
          api.getCart(token),
          api.listOrders(token),
          api.getPreferences(token),
        ]);
        if (cancelled) return;
        setUser(profRes.user);
        setCart(cartRes.cart);
        setOrders(ordersRes.orders);
        setPrefs(prefsRes.preferences);
        for (const o of ordersRes.orders) {
          seenStatusesRef.current.set(o.id, o.status);
        }
      } catch {
        localStorage.removeItem(TOKEN_KEY);
        if (!cancelled) {
          setToken(null);
          setUser(null);
        }
      } finally {
        if (!cancelled) setBooting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Subscribe to live order tracking SSE stream (G3)
  useEffect(() => {
    if (!token || !user) return;
    setSseConnected(true);
    const unsub = subscribeOrderStream(
      token,
      (snapshot) => {
        setOrders(snapshot);
        for (const o of snapshot) {
          seenStatusesRef.current.set(o.id, o.status);
        }
      },
      (updated) => {
        setOrders((prev) => {
          const exists = prev.some((o) => o.id === updated.id);
          return exists
            ? prev.map((o) => (o.id === updated.id ? updated : o))
            : [updated, ...prev];
        });

        const prevStatus = seenStatusesRef.current.get(updated.id);
        if (prevStatus !== updated.status) {
          seenStatusesRef.current.set(updated.id, updated.status);
          const latestEvent = updated.events[updated.events.length - 1];
          setMessages((msgs) => [
            ...msgs,
            {
              id: `status_${updated.id}_${updated.status}_${Date.now()}`,
              role: "system_status",
              content: `Order ${updated.id} (${updated.restaurant_name}) → ${updated.status.replace(/_/g, " ")}${latestEvent?.note ? ` — ${latestEvent.note}` : ""}`,
              order: updated,
              created_at: new Date().toISOString(),
            },
          ]);
        }
      }
    );
    return () => {
      setSseConnected(false);
      unsub();
    };
  }, [token, user?.id]);

  const quickPrompts = useMemo(() => {
    const prompts: string[] = [];
    if (prefs?.usual_suggestion) {
      prompts.push(`Order my usual (${prefs.top_dishes[0]?.name})`);
    }
    prompts.push("Order something spicy under ₹300 arriving in 30 mins");
    prompts.push("Kuch tasty veg dinner suggest karo");
    prompts.push("I'm hungry, surprise me");
    return prompts.slice(0, 4);
  }, [prefs]);

  function handleAuth(newToken: string, newUser: UserProfile) {
    localStorage.setItem(TOKEN_KEY, newToken);
    setToken(newToken);
    setUser(newUser);
    setMessages([]);
    setSessionId(null);
    setOrders([]);
    setCart(null);
  }

  function handleLogout() {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setUser(null);
    setMessages([]);
    setSessionId(null);
    setCart(null);
    setOrders([]);
    setPrefs(null);
    seenStatusesRef.current.clear();
  }

  function speakReply(text: string) {
    if (!voiceReplyEnabled || typeof window === "undefined" || !("speechSynthesis" in window)) {
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const plain = text.replace(/[*_`#]/g, "").slice(0, 320);
      const utter = new SpeechSynthesisUtterance(plain);
      utter.lang = "en-IN";
      utter.rate = 1.02;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore speech synthesis errors on unsupported environments
    }
  }

  function toggleVoiceInput() {
    if (!speechSupported || sending) return;
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const SpeechCtor =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechCtor) return;
    const recognition = new SpeechCtor();
    recognition.lang = "en-IN";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event: any) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        setInput(transcript);
        void sendMessage(transcript);
      }
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }

  async function refreshPreferences() {
    if (!token) return;
    try {
      const res = await api.getPreferences(token);
      setPrefs(res.preferences);
    } catch {
      // ignore
    }
  }

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || !token || sending) return;

    setInput("");
    setSending(true);

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: "user",
      content: trimmed,
      created_at: new Date().toISOString(),
    };
    const assistantId = `a_${Date.now() + 1}`;
    const placeholder: ChatMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      tool_calls: [],
      streaming: true,
      created_at: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg, placeholder]);

    try {
      await streamChat(token, trimmed, sessionId, {
        onSession: (sid) => setSessionId(sid),
        onToolCall: (tc: ToolTrace) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? { ...m, tool_calls: [...(m.tool_calls ?? []), tc] }
                : m
            )
          );
        },
        onToolResult: (tr: ToolTrace) => {
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== assistantId) return m;
              const nextCalls = (m.tool_calls ?? []).map((t) =>
                t.id === tr.id ? { ...t, ...tr, pending: false } : t
              );
              return { ...m, tool_calls: nextCalls };
            })
          );
        },
        onDelta: (chunk) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId ? { ...m, content: m.content + chunk } : m
            )
          );
        },
        onPreview: (preview) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, preview } : m))
          );
        },
        onOrder: (order) => {
          setSideTab("orders");
          void refreshPreferences();
          setOrders((prev) => {
            const exists = prev.some((o) => o.id === order.id);
            return exists
              ? prev.map((o) => (o.id === order.id ? order : o))
              : [order, ...prev];
          });
        },
        onCart: (nextCart) => {
          setCart(nextCart);
        },
        onDone: (payload) => {
          const finalContent = payload.message?.content || "";
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    streaming: false,
                    metrics: payload.metrics,
                    content: m.content || finalContent,
                  }
                : m
            )
          );
          if (finalContent) speakReply(finalContent);
        },
        onError: (errMsg) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    streaming: false,
                    content: `Sorry, something went wrong: ${errMsg}`,
                  }
                : m
            )
          );
        },
      });
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                streaming: false,
                content:
                  err instanceof Error ? err.message : "Failed to reach Genie.",
              }
            : m
        )
      );
    } finally {
      setSending(false);
    }
  }

  async function handleQtyChange(dishId: string, qty: number) {
    if (!token) return;
    setSideBusy(true);
    try {
      const res = await api.updateCartQty(token, dishId, Math.max(0, qty));
      setCart(res.cart);
    } finally {
      setSideBusy(false);
    }
  }

  async function handleClearCart() {
    if (!token) return;
    setSideBusy(true);
    try {
      const res = await api.clearCart(token);
      setCart(res.cart);
    } finally {
      setSideBusy(false);
    }
  }

  async function handlePreviewFromCart() {
    if (!token) return;
    setSideBusy(true);
    try {
      const res = await api.previewOrder(token);
      setMessages((prev) => [
        ...prev,
        {
          id: `prev_${Date.now()}`,
          role: "assistant",
          content: "Here's your order preview. Reply **yes** or click confirm below to place it!",
          preview: res.preview,
          created_at: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: "assistant",
          content: err instanceof Error ? err.message : "Could not preview order.",
          created_at: new Date().toISOString(),
        },
      ]);
    } finally {
      setSideBusy(false);
    }
  }

  async function handleConfirmPreview(preview: OrderPreview) {
    if (!token) return;
    setSideBusy(true);
    try {
      const res = await api.placeConfirmedOrder(
        token,
        preview.confirmation_id,
        preview.requires_high_value_ack ? true : undefined
      );
      const cartRes = await api.getCart(token);
      setCart(cartRes.cart);
      setSideTab("orders");
      void refreshPreferences();
      setMessages((prev) => [
        ...prev,
        {
          id: `placed_${Date.now()}`,
          role: "assistant",
          content: `Order **${res.order.id}** placed from ${res.order.restaurant_name} (₹${res.order.total}, ~${res.order.eta_minutes} min). I'll push live updates right here!`,
          created_at: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: "assistant",
          content:
            err instanceof Error ? err.message : "Could not place order.",
          created_at: new Date().toISOString(),
        },
      ]);
    } finally {
      setSideBusy(false);
    }
  }

  async function handleCancelOrder(orderId: string) {
    if (!token) return;
    setSideBusy(true);
    try {
      await api.cancelOrder(token, orderId);
    } finally {
      setSideBusy(false);
    }
  }

  async function handleAdvanceOrder(orderId: string) {
    if (!token) return;
    setSideBusy(true);
    try {
      await api.advanceOrder(token, orderId);
    } finally {
      setSideBusy(false);
    }
  }

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#faf8f5] text-stone-500 text-sm">
        Loading Twiggy Genie...
      </div>
    );
  }

  if (!token || !user) {
    return <AuthView onAuth={handleAuth} />;
  }

  const activeOrderCount = orders.filter(
    (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED"
  ).length;

  return (
    <div className="h-screen flex flex-col bg-[#faf8f5]">
      {/* Header */}
      <header className="h-14 shrink-0 bg-white border-b border-stone-200 px-4 lg:px-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-orange-500 to-amber-500 text-white flex items-center justify-center shrink-0">
            <UtensilsCrossed className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-bold text-stone-900 text-sm">Twiggy Genie</span>
              <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                <Radio className={`w-2.5 h-2.5 ${sseConnected ? "animate-pulse" : ""}`} />
                MCP + SSE live
              </span>
            </div>
            <div className="text-[11px] text-stone-500 truncate">
              {user.city} • {user.diet.toUpperCase()}
              {user.allergens.length > 0 ? ` • No ${user.allergens.join(", ")}` : ""}
              {` • ₹${user.default_budget} budget`}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setMessages([]);
              setSessionId(null);
            }}
            title="New chat"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-stone-600 hover:bg-stone-100 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">New chat</span>
          </button>
          <button
            type="button"
            onClick={() => setShowProfile(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-stone-700 bg-stone-100 hover:bg-stone-200 cursor-pointer"
          >
            <Settings2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Profile &amp; MCP</span>
          </button>
          <button
            type="button"
            onClick={handleLogout}
            title="Log out"
            className="p-1.5 rounded-lg text-stone-500 hover:bg-red-50 hover:text-red-600 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Split Layout */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Chat Pane */}
        <main className="flex-1 min-w-0 min-h-0 flex flex-col">
          <div
            ref={scrollRef}
            className="flex-1 overflow-y-auto chat-scroll p-4 lg:p-6 space-y-4 max-w-3xl w-full mx-auto"
          >
            {messages.length === 0 ? (
              <div className="py-10 space-y-6 text-center">
                <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-orange-500 to-amber-500 text-white mx-auto flex items-center justify-center shadow-lg shadow-orange-200">
                  <Sparkles className="w-7 h-7" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-xl font-bold text-stone-900">
                    Hey {user.name}, what are we eating in {user.city}?
                  </h2>
                  <p className="text-sm text-stone-500 max-w-md mx-auto">
                    Ask in English or Hinglish. Genie enforces your{" "}
                    <span className="font-medium text-stone-700">{user.diet}</span> diet
                    {user.allergens.length > 0 && (
                      <>
                        {" "}
                        and blocks{" "}
                        <span className="font-medium text-red-600">
                          {user.allergens.join(", ")}
                        </span>
                      </>
                    )}{" "}
                    right inside the MCP server.
                  </p>
                </div>
                <div className="grid sm:grid-cols-2 gap-2.5 max-w-xl mx-auto text-left">
                  {quickPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void sendMessage(prompt)}
                      className="p-3 rounded-2xl bg-white border border-stone-200 hover:border-orange-300 hover:bg-orange-50/40 text-xs font-medium text-stone-700 transition cursor-pointer shadow-xs"
                    >
                      “{prompt}”
                    </button>
                  ))}
                </div>
                <div className="inline-flex items-center gap-1.5 text-[11px] text-stone-400">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                  Always previews your cart &amp; asks for “yes” before ordering.
                </div>
              </div>
            ) : (
              messages.map((msg) => {
                if (msg.role === "system_status") {
                  return (
                    <div key={msg.id} className="flex justify-center">
                      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-orange-50 border border-orange-200 text-orange-800 text-xs font-medium">
                        <Radio className="w-3 h-3" />
                        {msg.content}
                      </div>
                    </div>
                  );
                }

                const isUser = msg.role === "user";
                return (
                  <div
                    key={msg.id}
                    className={`flex ${isUser ? "justify-end" : "justify-start"}`}
                  >
                    <div
                      className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                        isUser
                          ? "bg-orange-500 text-white rounded-br-md shadow-xs"
                          : "bg-white border border-stone-200 text-stone-800 rounded-bl-md shadow-xs"
                      }`}
                    >
                      {msg.content ? (
                        <div className="whitespace-pre-wrap">{msg.content}</div>
                      ) : msg.streaming ? (
                        <div className="flex items-center gap-1 py-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-orange-400 animate-pulse-dot" />
                          <span
                            className="w-1.5 h-1.5 rounded-full bg-orange-400 animate-pulse-dot"
                            style={{ animationDelay: "0.2s" }}
                          />
                          <span
                            className="w-1.5 h-1.5 rounded-full bg-orange-400 animate-pulse-dot"
                            style={{ animationDelay: "0.4s" }}
                          />
                        </div>
                      ) : null}

                      {!isUser && msg.tool_calls && msg.tool_calls.length > 0 && (
                        <ToolTraceView traces={msg.tool_calls} />
                      )}

                      {!isUser && msg.preview && (
                        <PreviewCard
                          preview={msg.preview}
                          disabled={sideBusy || sending}
                          onConfirm={(p) => void handleConfirmPreview(p)}
                          onCancel={() => void sendMessage("Wait, let me edit the cart")}
                        />
                      )}

                      {!isUser && msg.metrics && (
                        <div className="mt-2 text-[10px] text-stone-400">
                          {msg.metrics.provider}/{msg.metrics.model} •{" "}
                          {msg.metrics.latency_ms}ms • {msg.metrics.tool_calls} tool call
                          {msg.metrics.tool_calls === 1 ? "" : "s"}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Chat Composer */}
          <div className="shrink-0 bg-white border-t border-stone-200 p-3 lg:p-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage(input);
              }}
              className="max-w-3xl mx-auto flex gap-2"
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={sending}
                placeholder={
                  listening
                    ? "Listening... speak in English or Hinglish"
                    : 'Ask Genie: "make it two", "swap paneer for milder", "haan order kar do"...'
                }
                className="flex-1 px-4 py-2.5 rounded-2xl border border-stone-200 bg-stone-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-400 text-sm"
              />
              {speechSupported && (
                <button
                  type="button"
                  onClick={toggleVoiceInput}
                  disabled={sending}
                  title={listening ? "Stop listening" : "Voice order (en-IN / Hinglish)"}
                  className={`px-3 py-2.5 rounded-2xl border transition cursor-pointer disabled:opacity-50 ${
                    listening
                      ? "bg-red-500 border-red-500 text-white animate-pulse"
                      : "bg-stone-50 border-stone-200 text-stone-600 hover:bg-orange-50 hover:text-orange-600 hover:border-orange-200"
                  }`}
                >
                  {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
              )}
              <button
                type="button"
                onClick={() => setVoiceReplyEnabled((v) => !v)}
                title={voiceReplyEnabled ? "Mute Genie voice replies" : "Read Genie replies aloud"}
                className={`px-3 py-2.5 rounded-2xl border transition cursor-pointer ${
                  voiceReplyEnabled
                    ? "bg-orange-50 border-orange-300 text-orange-600"
                    : "bg-stone-50 border-stone-200 text-stone-500 hover:bg-stone-100"
                }`}
              >
                {voiceReplyEnabled ? (
                  <Volume2 className="w-4 h-4" />
                ) : (
                  <VolumeX className="w-4 h-4" />
                )}
              </button>
              <button
                type="submit"
                disabled={sending || !input.trim()}
                className="px-4 py-2.5 rounded-2xl bg-orange-500 hover:bg-orange-600 text-white font-semibold text-sm inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                <span className="hidden sm:inline">Send</span>
              </button>
            </form>
          </div>
        </main>

        {/* Right Sidebar: Live Cart & Orders */}
        <aside className="lg:w-[340px] shrink-0 bg-white border-t lg:border-t-0 lg:border-l border-stone-200 flex flex-col min-h-[240px] max-h-[42vh] lg:max-h-none">
          <div className="grid grid-cols-2 border-b border-stone-200 text-xs font-semibold shrink-0">
            <button
              type="button"
              onClick={() => setSideTab("cart")}
              className={`py-3 inline-flex items-center justify-center gap-1.5 border-b-2 transition cursor-pointer ${
                sideTab === "cart"
                  ? "border-orange-500 text-orange-600"
                  : "border-transparent text-stone-500 hover:text-stone-800"
              }`}
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              Cart ({cart?.item_count ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setSideTab("orders")}
              className={`py-3 inline-flex items-center justify-center gap-1.5 border-b-2 transition cursor-pointer ${
                sideTab === "orders"
                  ? "border-orange-500 text-orange-600"
                  : "border-transparent text-stone-500 hover:text-stone-800"
              }`}
            >
              <Package className="w-3.5 h-3.5" />
              Orders ({activeOrderCount || orders.length})
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-hidden">
            {sideTab === "cart" ? (
              <CartPanel
                cart={cart}
                budget={user.default_budget}
                busy={sideBusy}
                onQtyChange={(id, q) => void handleQtyChange(id, q)}
                onClear={() => void handleClearCart()}
                onPreview={() => void handlePreviewFromCart()}
              />
            ) : (
              <OrdersPanel
                orders={orders}
                busy={sideBusy}
                onCancel={(id) => void handleCancelOrder(id)}
                onAdvance={(id) => void handleAdvanceOrder(id)}
              />
            )}
          </div>
        </aside>
      </div>

      {showProfile && (
        <ProfileModal
          token={token}
          user={user}
          onClose={() => setShowProfile(false)}
          onSaved={(updated) => setUser(updated)}
        />
      )}
    </div>
  );
}
