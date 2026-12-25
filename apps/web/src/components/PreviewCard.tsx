import { AlertTriangle, Clock, MapPin, ShieldCheck } from "lucide-react";
import type { OrderPreview } from "../types";

interface PreviewCardProps {
  preview: OrderPreview;
  disabled?: boolean;
  onConfirm: (preview: OrderPreview) => void;
  onCancel: () => void;
}

export function PreviewCard({
  preview,
  disabled,
  onConfirm,
  onCancel,
}: PreviewCardProps) {
  return (
    <div className="mt-3 rounded-2xl border border-orange-200 bg-orange-50/40 p-4 space-y-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-orange-600">
            Order Preview
          </div>
          <div className="font-semibold text-stone-900">{preview.restaurant_name}</div>
        </div>
        <span className="text-[11px] font-mono bg-white border border-orange-200 text-orange-700 px-2 py-0.5 rounded-full">
          {preview.confirmation_id}
        </span>
      </div>

      <div className="space-y-1 text-xs border-y border-orange-100 py-2">
        {preview.items.map((item) => (
          <div key={item.dish_id} className="flex justify-between text-stone-700">
            <span>
              {item.quantity} × {item.name}
            </span>
            <span className="font-medium">₹{item.line_total}</span>
          </div>
        ))}
        <div className="flex justify-between text-stone-500 pt-1">
          <span>Delivery fee</span>
          <span>{preview.delivery_fee === 0 ? "FREE" : `₹${preview.delivery_fee}`}</span>
        </div>
        <div className="flex justify-between font-semibold text-stone-900 pt-1">
          <span>Total</span>
          <span>₹{preview.total}</span>
        </div>
      </div>

      <div className="flex flex-wrap gap-3 text-xs text-stone-600">
        {preview.eta_minutes !== null && (
          <span className="inline-flex items-center gap-1">
            <Clock className="w-3.5 h-3.5 text-orange-500" />
            ~{preview.eta_minutes} min
          </span>
        )}
        <span className="inline-flex items-center gap-1">
          <MapPin className="w-3.5 h-3.5 text-orange-500" />
          {preview.delivery_address}
        </span>
      </div>

      {preview.exceeds_default_budget && !preview.requires_high_value_ack && (
        <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            ₹{preview.budget_delta} above your default budget (₹{preview.default_budget}).
          </span>
        </div>
      )}

      {preview.requires_high_value_ack && (
        <div className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-xl px-3 py-2 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{preview.high_value_warning}</span>
        </div>
      )}

      <div className="flex gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => onConfirm(preview)}
          className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-semibold transition disabled:opacity-50 cursor-pointer"
        >
          <ShieldCheck className="w-4 h-4" />
          {preview.requires_high_value_ack
            ? `Confirm >₹${preview.high_value_threshold} Order`
            : "Yes, Place Order"}
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={onCancel}
          className="px-3 py-2 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-stone-600 text-xs font-medium transition disabled:opacity-50 cursor-pointer"
        >
          Edit
        </button>
      </div>
    </div>
  );
}
