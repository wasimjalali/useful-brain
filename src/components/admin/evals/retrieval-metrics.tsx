import type { RetrievalMetricView } from "@/lib/contracts/admin-insights-view";

export function RetrievalMetrics({ metrics }: { metrics: RetrievalMetricView[] }) {
  return (
    <dl className="m-0 grid grid-cols-2 gap-2 border-t border-border sm:grid-cols-4">
      {metrics.map((m) => (
        <div className="flex flex-col-reverse gap-0.5 pt-3.5" key={m.id}>
          <dt className="text-xs leading-4 text-muted-foreground">{m.label}</dt>
          <dd
            className={`m-0 font-mono text-base leading-6 ${m.tone === "success" ? "text-success" : "text-foreground"}`}
          >
            {m.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
