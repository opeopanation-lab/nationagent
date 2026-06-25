// @vitest-environment jsdom
// Visual-fidelity check: render a realistic assistant message that includes
// every markdown feature we care about, then assert specific structural HTML.
import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import { Markdown } from "@/components/Markdown";

const REAL_ASSISTANT_MESSAGE = `Here are the **top 3** ways to monitor a server:

1. **CPU & memory** via \`uptime\` and \`free -m\`
2. **Disk** via \`df -h\`
3. **Network** via \`ss -tlnp\`

\`\`\`bash
#!/bin/bash
# Quick health check
uptime && df -h / && free -m
\`\`\`

| Metric | Threshold | Action      |
|--------|-----------|-------------|
| CPU    | > 80%     | Investigate |
| Disk   | > 90%     | Clean up    |
| Memory | > 95%     | Alert       |

> **Note**: Adjust thresholds for your workload.

[More on monitoring](https://example.com/monitoring)

<details><summary>✓ websearch · search (143ms)</summary>

\`\`\`json
[
  {"title": "Linux monitoring", "url": "https://example.com/1"}
]
\`\`\`

</details>`;

describe("Markdown - realistic assistant message", () => {
  const html = renderToString(<Markdown>{REAL_ASSISTANT_MESSAGE}</Markdown>);

  it("renders ordered list", () => {
    expect(html).toMatch(/<ol[^>]*>/);
    expect(html.match(/<li/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it("renders inline code with our chip styling", () => {
    expect(html).toContain("uptime");
    expect(html).toMatch(/<code[^>]*>uptime<\/code>/);
  });

  it("renders syntax-highlighted bash code block", () => {
    expect(html).toContain("language-bash");
    expect(html).toContain("Quick health check");
    expect(html).toContain("hljs"); // highlight.js spans applied
  });

  it("renders a GFM table with header + 3 data rows", () => {
    expect(html).toMatch(/<table[^>]*>/);
    expect(html.match(/<th[^e]/g)?.length).toBe(3); // exclude <thead>
    // 3 data rows (the header row uses ths inside thead, so <tr> count varies by renderer)
    expect((html.match(/<tr/g)?.length ?? 0)).toBeGreaterThanOrEqual(3);
    expect(html).toContain("Investigate");
    expect(html).toContain("Clean up");
    expect(html).toContain("Alert");
  });

  it("renders a blockquote with bold inside", () => {
    expect(html).toMatch(/<blockquote[^>]*>/);
    expect(html).toContain("<strong>Note</strong>");
  });

  it("renders external link with target=_blank rel=noreferrer", () => {
    expect(html).toContain('href="https://example.com/monitoring"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noreferrer noopener"');
  });

  it("renders the tool-trace <details>/<summary>", () => {
    expect(html).toContain("<details");
    expect(html).toContain("<summary");
    expect(html).toContain("websearch");
  });

  it("renders embedded JSON code block inside details", () => {
    expect(html).toContain("language-json");
    expect(html).toContain("Linux monitoring");
  });

  it("never contains executable HTML", () => {
    expect(html).not.toMatch(/<script[\s>]/i);
    expect(html).not.toMatch(/onclick=/i);
    expect(html).not.toMatch(/javascript:/i);
  });
});
