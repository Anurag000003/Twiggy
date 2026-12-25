import { Clock, Minus, Plus, ShoppingBag, Trash2 } from "lucide-react";
import type { Cart } from "../types";

interface CartPanelProps {
  cart: Cart | null;
  budget: number;
  busy: boolean;
  onQtyChange: (dishId: string, qty: number) => void;
  onClear: () => void;
  onPreview: () => void;
}

export function CartPanel({
  cart,
  budget,
  busy,
  onQtyChange,
  onClear,
  onPreview,
}: CartPanelProps) {
  if (!cart || cart.items.length === 0) {
    return (
      <div className="p-6 text-center text-stone-500 space-y-2">
        <div className="w-12 h-12 rounded-2xl bg-orange-50 text-orange-400 mx-auto flex items-center justify-center">
          <ShoppingBag className="w-6 h-6" />
        </div>
        <div className="text-sm font-medium text-stone-700">Your cart is empty</div>
        <p className="text-xs text-stone-400">
          Ask Genie for food ideas — safe dishes will appear here live.
        </p>
      </div>
    );
  }

  const budgetPct = Math.min(100, Math.round((cart.total / Math.max(budget, 1)) * 100));
  const overBudget = cart.total > budget;

  return (
    <div className="flex flex-col h-full">
      <div className="px-4 py-3 border-b border-stone-100 flex items-center justify-between">
        <div>
          <div className="text-xs font-semibold text-orange-600">
            {cart.restaurant_name}
          </div>
          {cart.eta_minutes !== null && (
            <div className="text-[11px] text-stone-500 inline-flex items-center gap-1">
              <Clock className="w-3 h-3" /> ~{cart.eta_minutes} min
              {cart.distance_km !== null ? ` • ${cart.distance_km} km` : ""}
            </div>
          )}
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={onClear}
          className="text-xs text-stone-400 hover:text-red-600 inline-flex items-center gap-1 cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Clear
        </button>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-stone-100 px-4">
        {cart.items.map((item) => (
          <div key={item.dish_id} className="py-3 flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span
                  className={`w-2.5 h-2.5 rounded-sm border shrink-0 ${
                    item.veg_type === "veg"
                      ? "border-emerald-600 bg-emerald-500"
                      : item.veg_type === "egg"
                      ? "border-amber-600 bg-amber-500"
                      : "border-red-600 bg-red-500"
                  }`}
                />
                <span className="text-sm font-medium text-stone-800 truncate">
                  {item.name}
                </span>
              </div>
              <div className="text-[11px] text-stone-400 mt-0.5">
                ₹{item.unit_price} each
                {item.jain_friendly ? " • Jain" : ""}
                {item.spice_level >= 3 ? ` • Spice ${item.spice_level}/5` : ""}
              </div>
            </div>

            <div className="flex flex-col items-end gap-1 shrink-0">
              <div className="inline-flex items-center border border-stone-200 rounded-lg overflow-hidden bg-white">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onQtyChange(item.dish_id, item.quantity - 1)}
                  className="px-1.5 py-1 hover:bg-stone-50 text-stone-600 cursor-pointer"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <span className="px-2 text-xs font-semibold text-stone-800">
                  {item.quantity}
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onQtyChange(item.dish_id, item.quantity + 1)}
                  className="px-1.5 py-1 hover:bg-stone-50 text-stone-600 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
              <span className="text-xs font-semibold text-stone-800">
                ₹{item.line_total}
              </span>
            </div>
          </div>
        ))}
      </div>

      <div className="border-t border-stone-100 p-4 space-y-3 bg-stone-50/60">
        <div className="space-y-1">
          <div className="flex justify-between text-[11px]">
            <span className={overBudget ? "text-amber-700 font-medium" : "text-stone-500"}>
              Budget: ₹{cart.total} / ₹{budget}
            </span>
            <span className="text-stone-400">{budgetPct}%</span>
          </div>
          <div className="h-1.5 bg-stone-200 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all ${
                cart.total > 2000
                  ? "bg-red-500"
                  : overBudget
                  ? "bg-amber-500"
                  : "bg-emerald-500"
              }`}
              style={{ width: `${budgetPct}%` }}
            />
          </div>
        </div>

        <div className="space-y-1 text-xs">
          <div className="flex justify-between text-stone-500">
            <span>Subtotal</span>
            <span>₹{cart.subtotal}</span>
          </div>
          <div className="flex justify-between text-stone-500">
            <span>Delivery fee</span>
            <span>{cart.delivery_fee === 0 ? "FREE" : `₹${cart.delivery_fee}`}</span>
          </div>
          <div className="flex justify-between text-sm font-bold text-stone-900 pt-1 border-t border-stone-200">
            <span>Total</span>
            <span>₹{cart.total}</span>
          </div>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={onPreview}
          className="w-full py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold transition cursor-pointer disabled:opacity-60"
        >
          Preview Order
        </button>
      </div>
    </div>
  );
}
