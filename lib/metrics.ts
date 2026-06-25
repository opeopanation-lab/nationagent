// Lightweight in-process Prometheus exporter. No external deps.
// Counters + histograms + gauges only — what we actually need for the SLOs we care about.

type LabelMap = Record<string, string>;

function labelKey(labels: LabelMap): string {
  const keys = Object.keys(labels).sort();
  return keys.map((k) => `${k}=${JSON.stringify(labels[k])}`).join(",");
}
function labelString(labels: LabelMap): string {
  const keys = Object.keys(labels).sort();
  if (keys.length === 0) return "";
  return "{" + keys.map((k) => `${k}=${JSON.stringify(labels[k])}`).join(",") + "}";
}

interface MetricMeta { name: string; help: string; type: "counter" | "gauge" | "histogram"; }

class Counter {
  meta: MetricMeta;
  private data = new Map<string, { labels: LabelMap; value: number }>();
  constructor(name: string, help: string) { this.meta = { name, help, type: "counter" }; }
  inc(labels: LabelMap = {}, by = 1) {
    const k = labelKey(labels);
    const cur = this.data.get(k);
    if (cur) cur.value += by;
    else this.data.set(k, { labels, value: by });
  }
  render(): string {
    const lines = [`# HELP ${this.meta.name} ${this.meta.help}`, `# TYPE ${this.meta.name} counter`];
    for (const { labels, value } of this.data.values()) {
      lines.push(`${this.meta.name}${labelString(labels)} ${value}`);
    }
    return lines.join("\n");
  }
}

class Gauge {
  meta: MetricMeta;
  private data = new Map<string, { labels: LabelMap; value: number }>();
  constructor(name: string, help: string) { this.meta = { name, help, type: "gauge" }; }
  set(value: number, labels: LabelMap = {}) {
    this.data.set(labelKey(labels), { labels, value });
  }
  render(): string {
    const lines = [`# HELP ${this.meta.name} ${this.meta.help}`, `# TYPE ${this.meta.name} gauge`];
    for (const { labels, value } of this.data.values()) {
      lines.push(`${this.meta.name}${labelString(labels)} ${value}`);
    }
    return lines.join("\n");
  }
}

class Histogram {
  meta: MetricMeta;
  private buckets: number[];
  // per labelKey: { labels, counts[], sum, count }
  private data = new Map<string, { labels: LabelMap; counts: number[]; sum: number; count: number }>();
  constructor(name: string, help: string, buckets: number[]) {
    this.meta = { name, help, type: "histogram" };
    this.buckets = buckets;
  }
  observe(value: number, labels: LabelMap = {}) {
    const k = labelKey(labels);
    let row = this.data.get(k);
    if (!row) {
      row = { labels, counts: new Array(this.buckets.length).fill(0), sum: 0, count: 0 };
      this.data.set(k, row);
    }
    row.sum += value;
    row.count += 1;
    for (let i = 0; i < this.buckets.length; i++) {
      if (value <= this.buckets[i]) row.counts[i] += 1;
    }
  }
  render(): string {
    const lines = [`# HELP ${this.meta.name} ${this.meta.help}`, `# TYPE ${this.meta.name} histogram`];
    for (const { labels, counts, sum, count } of this.data.values()) {
      for (let i = 0; i < this.buckets.length; i++) {
        const labelStr = labelString({ ...labels, le: String(this.buckets[i]) });
        lines.push(`${this.meta.name}_bucket${labelStr} ${counts[i]}`);
      }
      const inf = labelString({ ...labels, le: "+Inf" });
      lines.push(`${this.meta.name}_bucket${inf} ${count}`);
      lines.push(`${this.meta.name}_sum${labelString(labels)} ${sum}`);
      lines.push(`${this.meta.name}_count${labelString(labels)} ${count}`);
    }
    return lines.join("\n");
  }
}

// ─── The actual metric registry ────────────────────────────────────────────
export const metrics = {
  httpRequests: new Counter("nationagent_http_requests_total", "HTTP requests received"),
  httpDurationMs: new Histogram(
    "nationagent_http_request_duration_ms",
    "HTTP request handler duration in milliseconds",
    [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000]
  ),
  invocations: new Counter("nationagent_invocations_total", "App-store invocations executed"),
  invocationDurationMs: new Histogram(
    "nationagent_invocation_duration_ms",
    "Connector / skill / tool invocation duration in milliseconds",
    [10, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000, 60000]
  ),
  jobRuns: new Counter("nationagent_job_runs_total", "Automation job runs"),
  chatTokens: new Counter("nationagent_chat_tokens_total", "Chat tokens streamed (count of stream chunks)"),
  authAttempts: new Counter("nationagent_auth_attempts_total", "Auth attempts (login/register)"),
  rateLimitHits: new Counter("nationagent_rate_limit_hits_total", "Rate-limit rejections"),

  // Gauges populated on-demand at /metrics scrape time
  processUptime: new Gauge("nationagent_process_uptime_seconds", "Process uptime in seconds"),
  processMemoryRss: new Gauge("nationagent_process_memory_rss_bytes", "Process resident memory bytes"),
  processMemoryHeapUsed: new Gauge("nationagent_process_memory_heap_used_bytes", "Process heap used bytes"),
  queueWaiting: new Gauge("nationagent_queue_waiting", "Jobs waiting in the queue"),
  queueActive: new Gauge("nationagent_queue_active", "Jobs actively processing"),
  queueCompleted: new Gauge("nationagent_queue_completed", "Total completed jobs"),
  queueFailed: new Gauge("nationagent_queue_failed", "Total failed jobs"),
  queueDelayed: new Gauge("nationagent_queue_delayed", "Total delayed jobs"),
};

export function renderMetrics(): string {
  const parts: string[] = [];
  for (const m of Object.values(metrics)) parts.push((m as any).render());
  return parts.join("\n\n") + "\n";
}
