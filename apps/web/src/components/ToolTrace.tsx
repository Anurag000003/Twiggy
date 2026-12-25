import { useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Loader2, Wrench } from "lucide-react";
import type { ToolTrace } from "../types";

interface ToolTraceProps {
  traces: ToolTrace[];
}

export function ToolTraceView({ traces }: ToolTraceProps) {
  const [expanded, setExpanded] = useState(false);

  if (!traces || traces.length === 0) return null;

  const hasError = traces.some((t) => t.is_error);
  const anyPending = traces.some((t) => t.pending);

  return (
    <div className="mt-2 rounded-xl border border-stone-200/80 bg-stone-50/80 overflow-hidden text-xs">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-stone-100/70 transition cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5 font-medium text-stone-600">
          {anyPending ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-orange-500" />
          ) : (
            <Wrench className="w-3.5 h-3.5 text-orange-500" />
          )}
          {traces.length} MCP tool call{traces.length === 1 ? "" : "s"}
          {hasError && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
              guarded
            </span>
          )}
        </span>
        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5 text-stone-400" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-stone-400" />
        )}
      </button>

      {expanded && (
        <div className="border-t border-stone-200/80 divide-y divide-stone-200/60 bg-white">
          {traces.map((t) => (
            <div key={t.id} className="px-3 py-2 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-stone-800">
                  {t.pending ? (
                    <Loader2 className="w-3 h-3 animate-spin text-orange-500" />
                  ) : t.is_error ? (
                    <AlertTriangle className="w-3 h-3 text-amber-600" />
                  ) : (
                    <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                  )}
                  {t.name}
                </span>
                {t.duration_ms !== undefined && (
                  <span className="text-[10px] text-stone-400">{t.duration_ms}ms</span>
                )}
              </div>
              {t.summary && (
                <div className={t.is_error ? "text-amber-700" : "text-stone-600"}>
                  {t.summary}
                </div>
              )}
              {Object.keys(t.args || {}).length > 0 && (
                <pre className="text-[10px] text-stone-500 bg-stone-50 rounded p-1.5 overflow-x-auto">
                  {JSON.stringify(t.args)}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
