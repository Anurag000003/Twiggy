import { CheckCircle2, FastForward, Package, XCircle } from "lucide-react";
import type { Order, OrderStatus } from "../types";

const STEPS: OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

const LABELS: Record<OrderStatus, string> = {
  PLACED: "Placed",
  ACCEPTED: "Accepted",
  PREPARING: "Preparing",
  OUT_FOR_DELIVERY: "On the way",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

interface OrdersPanelProps {
  orders: Order[];
  busy: boolean;
  onCancel: (orderId: string) => void;
  onAdvance: (orderId: string) => void;
}

export function OrdersPanel({
  orders,
  busy,
  onCancel,
  onAdvance,
}: OrdersPanelProps) {
  if (orders.length === 0) {
    return (
      <div className="p-6 text-center text-stone-500 space-y-2">
        <div className="w-12 h-12 rounded-2xl bg-stone-100 text-stone-400 mx-auto flex items-center justify-center">
          <Package className="w-6 h-6" />
        </div>
        <div className="text-sm font-medium text-stone-700">No orders yet</div>
        <p className="text-xs text-stone-400">
          Live status updates stream directly into your chat via SSE.
        </p>
      </div>
    );
  }

  return (
    <div className="overflow-y-auto h-full divide-y divide-stone-100 p-3 space-y-3">
      {orders.map((order) => {
        const currentIdx = STEPS.indexOf(order.status);
        const cancellable = order.status === "PLACED" || order.status === "ACCEPTED";
        const active = order.status !== "DELIVERED" && order.status !== "CANCELLED";

        return (
          <div
            key={order.id}
            className="rounded-2xl border border-stone-200 bg-white p-3.5 space-y-2.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs font-mono text-stone-400">{order.id}</div>
                <div className="text-sm font-semibold text-stone-900">
                  {order.restaurant_name}
                </div>
              </div>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                  order.status === "DELIVERED"
                    ? "bg-emerald-50 text-emerald-700"
                    : order.status === "CANCELLED"
                    ? "bg-red-50 text-red-700"
                    : "bg-orange-50 text-orange-700"
                }`}
              >
                {LABELS[order.status]}
              </span>
            </div>

            {order.status === "CANCELLED" ? (
              <div className="text-xs text-red-600 inline-flex items-center gap-1">
                <XCircle className="w-3.5 h-3.5" /> Order cancelled
              </div>
            ) : (
              <div className="grid grid-cols-5 gap-1 pt-1">
                {STEPS.map((step, idx) => {
                  const done = idx <= currentIdx;
                  return (
                    <div key={step} className="space-y-1">
                      <div
                        className={`h-1.5 rounded-full transition-colors ${
                          done ? "bg-orange-500" : "bg-stone-200"
                        }`}
                      />
                      <div className="text-[9px] text-center text-stone-500 truncate">
                        {LABELS[step]}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="text-xs text-stone-500 space-y-0.5">
              {order.items.map((item) => (
                <div key={item.dish_id} className="flex justify-between">
                  <span>
                    {item.quantity} × {item.dish_name}
                  </span>
                  <span>₹{item.line_total}</span>
                </div>
              ))}
              <div className="flex justify-between font-semibold text-stone-800 pt-1">
                <span>Total</span>
                <span>₹{order.total}</span>
              </div>
            </div>

            {order.status === "DELIVERED" && (
              <div className="text-xs text-emerald-700 inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> Delivered to {order.delivery_address}
              </div>
            )}

            {active && (
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onAdvance(order.id)}
                  className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-lg border border-orange-200 bg-orange-50 hover:bg-orange-100 text-orange-700 text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  <FastForward className="w-3 h-3" /> Next step
                </button>
                {cancellable && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onCancel(order.id)}
                    className="px-2.5 py-1.5 rounded-lg border border-stone-200 hover:bg-red-50 hover:text-red-700 hover:border-red-200 text-stone-500 text-xs font-medium cursor-pointer disabled:opacity-50"
                  >
                    Cancel
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
