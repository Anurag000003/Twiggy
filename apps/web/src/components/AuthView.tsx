import { useState } from "react";
import { ShieldCheck, Sparkles, UtensilsCrossed } from "lucide-react";
import { api } from "../lib/api";
import { CITIES, COMMON_ALLERGENS, type Diet, type UserProfile } from "../types";

interface AuthViewProps {
  onAuth: (token: string, user: UserProfile) => void;
}

export function AuthView({ onAuth }: AuthViewProps) {
  const [mode, setMode] = useState<"demo" | "login" | "signup">("demo");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("Anurag");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("Indiranagar 100ft Rd, Bengaluru");
  const [diet, setDiet] = useState<Diet>("veg");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [budget, setBudget] = useState(500);

  function toggleAllergen(item: string) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((x) => x !== item) : [...prev, item]
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === "demo") {
        const res = await api.createDemoUser({
          name: name || "Demo Diner",
          city,
          address: address || `${city} City Center`,
          diet,
          allergens,
          budget: Number(budget) || 500,
        });
        onAuth(res.token, res.user);
      } else if (mode === "login") {
        const res = await api.login({ email, password });
        onAuth(res.token, res.user);
      } else {
        const res = await api.signup({
          name,
          email,
          password,
          city,
          address,
          diet,
          allergens,
          default_budget: Number(budget) || 500,
        });
        onAuth(res.token, res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-gradient-to-br from-orange-50 via-[#faf8f5] to-amber-50">
      <div className="w-full max-w-4xl grid md:grid-cols-5 bg-white rounded-3xl shadow-xl shadow-orange-100/70 border border-orange-100 overflow-hidden">
        <div className="md:col-span-2 bg-gradient-to-br from-orange-500 to-amber-600 p-8 text-white flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-2 bg-white/15 backdrop-blur px-3 py-1.5 rounded-full text-sm font-medium mb-6">
              <UtensilsCrossed className="w-4 h-4" />
              Twiggy Genie
            </div>
            <h1 className="text-3xl font-bold leading-tight mb-3">
              Order food with AI, safely over MCP.
            </h1>
            <p className="text-orange-50/90 text-sm leading-relaxed">
              120 restaurants, 3,000 dishes across 6 cities. Genie uses the exact
              same authenticated Streamable HTTP MCP tools as Claude Desktop and
              Cursor.
            </p>
          </div>
          <div className="space-y-3 mt-8 text-sm">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-5 h-5 shrink-0 mt-0.5 text-amber-100" />
              <span>Code-enforced diet, allergen &amp; ₹2,000 guardrails</span>
            </div>
            <div className="flex items-start gap-2.5">
              <Sparkles className="w-5 h-5 shrink-0 mt-0.5 text-amber-100" />
              <span>Streaming tool-call trace, live cart &amp; SSE order updates</span>
            </div>
          </div>
        </div>

        <div className="md:col-span-3 p-8">
          <div className="flex gap-1 bg-stone-100 p-1 rounded-xl mb-6 text-sm font-medium">
            {(
              [
                ["demo", "Quick Demo"],
                ["login", "Log In"],
                ["signup", "Sign Up"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setMode(key);
                  setError(null);
                }}
                className={`flex-1 py-2 rounded-lg transition cursor-pointer ${
                  mode === key
                    ? "bg-white text-orange-600 shadow-sm"
                    : "text-stone-500 hover:text-stone-800"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode !== "login" && (
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">
                    Name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 focus:outline-none focus:ring-2 focus:ring-orange-400 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">
                    City
                  </label>
                  <select
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 focus:outline-none focus:ring-2 focus:ring-orange-400 text-sm bg-white"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {mode !== "demo" && (
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">
                    Email
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 focus:outline-none focus:ring-2 focus:ring-orange-400 text-sm"
                    placeholder="you@example.com"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">
                    Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={mode === "signup" ? 6 : 1}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 focus:outline-none focus:ring-2 focus:ring-orange-400 text-sm"
                    placeholder="••••••"
                  />
                </div>
              </div>
            )}

            {mode !== "login" && (
              <>
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">
                    Delivery Address (locked for MCP orders)
                  </label>
                  <input
                    type="text"
                    required
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 focus:outline-none focus:ring-2 focus:ring-orange-400 text-sm"
                  />
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-stone-600 mb-1">
                      Diet
                    </label>
                    <select
                      value={diet}
                      onChange={(e) => setDiet(e.target.value as Diet)}
                      className="w-full px-3 py-2 rounded-xl border border-stone-200 focus:outline-none focus:ring-2 focus:ring-orange-400 text-sm bg-white"
                    >
                      <option value="veg">Vegetarian</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-Veg</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-600 mb-1">
                      Default Budget (₹)
                    </label>
                    <input
                      type="number"
                      min={100}
                      max={20000}
                      value={budget}
                      onChange={(e) => setBudget(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-xl border border-stone-200 focus:outline-none focus:ring-2 focus:ring-orange-400 text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1.5">
                    Blocked Allergens (enforced in code)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {COMMON_ALLERGENS.map((item) => {
                      const active = allergens.includes(item);
                      return (
                        <button
                          key={item}
                          type="button"
                          onClick={() => toggleAllergen(item)}
                          className={`px-2.5 py-1 rounded-full text-xs font-medium border transition cursor-pointer ${
                            active
                              ? "bg-red-50 border-red-300 text-red-700"
                              : "bg-stone-50 border-stone-200 text-stone-600 hover:border-stone-300"
                          }`}
                        >
                          {item.replace("_", " ")}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {error && (
              <div className="text-xs text-red-700 bg-red-50 border border-red-200 px-3 py-2 rounded-xl">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-semibold text-sm transition disabled:opacity-60 cursor-pointer shadow-sm"
            >
              {loading
                ? "Please wait..."
                : mode === "demo"
                ? "Launch Genie Session"
                : mode === "login"
                ? "Log In"
                : "Create Account"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
