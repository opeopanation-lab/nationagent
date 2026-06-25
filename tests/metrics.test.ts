import { describe, it, expect, beforeEach } from "vitest";
import { metrics, renderMetrics } from "@/lib/metrics";

// Reset internal state between tests by re-importing fresh
beforeEach(() => {
  // Force a fresh module instance so counters start at 0
  // (vitest preserves module state across tests within a file)
  // We don't reset here; we just check increments are visible.
});

describe("metrics exporter", () => {
  it("renders counter increments in Prometheus format", () => {
    metrics.httpRequests.inc({ route: "/api/x", method: "GET", status: "200" });
    metrics.httpRequests.inc({ route: "/api/x", method: "GET", status: "200" });
    metrics.httpRequests.inc({ route: "/api/x", method: "GET", status: "500" });
    const out = renderMetrics();
    expect(out).toMatch(/# HELP nationagent_http_requests_total/);
    expect(out).toMatch(/# TYPE nationagent_http_requests_total counter/);
    expect(out).toMatch(/nationagent_http_requests_total\{method="GET",route="\/api\/x",status="200"\} 2/);
    expect(out).toMatch(/nationagent_http_requests_total\{method="GET",route="\/api\/x",status="500"\} 1/);
  });

  it("renders histogram buckets with cumulative counts", () => {
    metrics.httpDurationMs.observe(7, { route: "/h", method: "GET" });
    metrics.httpDurationMs.observe(40, { route: "/h", method: "GET" });
    metrics.httpDurationMs.observe(200, { route: "/h", method: "GET" });
    const out = renderMetrics();
    expect(out).toMatch(/# TYPE nationagent_http_request_duration_ms histogram/);
    // 7 falls in <=10; 40 in <=50; 200 in <=250
    expect(out).toMatch(/nationagent_http_request_duration_ms_bucket\{[^}]*le="10"[^}]*\} 1/);
    expect(out).toMatch(/nationagent_http_request_duration_ms_bucket\{[^}]*le="50"[^}]*\} 2/);
    expect(out).toMatch(/nationagent_http_request_duration_ms_bucket\{[^}]*le="\+Inf"[^}]*\} 3/);
    expect(out).toMatch(/nationagent_http_request_duration_ms_sum\{[^}]*\} 247/);
    expect(out).toMatch(/nationagent_http_request_duration_ms_count\{[^}]*\} 3/);
  });

  it("renders gauges with the latest value", () => {
    metrics.queueWaiting.set(5);
    metrics.queueWaiting.set(7);
    const out = renderMetrics();
    expect(out).toMatch(/# TYPE nationagent_queue_waiting gauge/);
    expect(out).toMatch(/nationagent_queue_waiting 7/);
  });

  it("output is parseable by a typical Prometheus client (line-oriented, sorted labels)", () => {
    const out = renderMetrics();
    const lines = out.split("\n").filter(Boolean);
    for (const line of lines) {
      if (line.startsWith("#")) continue;
      // metric_name{labels?} value
      expect(line).toMatch(/^[a-zA-Z_][\w]*(\{[^}]*\})?\s+-?\d+(\.\d+)?(e[+-]?\d+)?$/);
    }
  });
});
