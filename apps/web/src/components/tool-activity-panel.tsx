'use client';

import { useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, ChevronUp, Loader2, Wrench } from 'lucide-react';
import { getToolDisplayMeta } from '@/lib/tool-labels';
import type { ToolTraceItem } from '@/lib/types';

interface ToolActivityPanelProps {
  traces: ToolTraceItem[];
  defaultOpen?: boolean;
}

export function ToolActivityPanel({ traces, defaultOpen = false }: ToolActivityPanelProps) {
  const hasRunning = traces.some((t) => t.status === 'running');
  const hasError = traces.some((t) => t.status === 'error');
  const [open, setOpen] = useState(defaultOpen || hasRunning || hasError);

  if (traces.length === 0) return null;

  const activeTrace = traces.find((t) => t.status === 'running');
  const headerText = activeTrace
    ? getToolDisplayMeta(activeTrace.toolName).runningLabel
    : hasError
      ? `${traces.length} step${traces.length === 1 ? '' : 's'} · attention needed`
      : `${traces.length} step${traces.length === 1 ? '' : 's'} completed`;

  return (
    <div className="mb-2.5 overflow-hidden rounded-xl border border-line bg-canvas/80 text-xs">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-muted transition hover:bg-white/70"
        aria-expanded={open}
      >
        <span className="flex items-center gap-2 font-medium text-ink/80">
          {hasRunning ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-brand" aria-hidden="true" />
          ) : hasError ? (
            <AlertCircle className="h-3.5 w-3.5 text-red-600" aria-hidden="true" />
          ) : (
            <Wrench className="h-3.5 w-3.5 text-safe" aria-hidden="true" />
          )}
          {headerText}
        </span>
        {open ? (
          <ChevronUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        )}
      </button>

      {open && (
        <ol className="divide-y divide-line border-t border-line bg-white/60">
          {traces.map((trace, idx) => {
            const meta = getToolDisplayMeta(trace.toolName);
            const order = trace.order ?? idx + 1;
            return (
              <li
                key={trace.id ?? `${trace.toolName}-${idx}`}
                className="flex items-start gap-2.5 px-3 py-2"
              >
                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-canvas text-[10px] font-semibold text-muted">
                  {order}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 font-medium text-ink">
                    {trace.status === 'running' ? (
                      <Loader2 className="h-3 w-3 animate-spin text-brand" aria-hidden="true" />
                    ) : trace.status === 'error' ? (
                      <AlertCircle className="h-3 w-3 text-red-600" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="h-3 w-3 text-safe" aria-hidden="true" />
                    )}
                    <span>{trace.status === 'running' ? meta.runningLabel : meta.doneLabel}</span>
                    <span className="font-mono text-[10px] font-normal text-muted">
                      ({trace.toolName})
                    </span>
                    {typeof trace.durationMs === 'number' && trace.status !== 'running' && (
                      <span className="ml-auto text-[10px] font-normal text-muted">
                        {trace.durationMs}ms
                      </span>
                    )}
                  </div>
                  {trace.resultSummary && (
                    <p
                      className={`mt-0.5 break-words ${
                        trace.status === 'error' ? 'text-red-700' : 'text-muted'
                      }`}
                    >
                      {trace.resultSummary}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
