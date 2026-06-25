// Render & security tests for the Markdown component.
// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import { Markdown } from "@/components/Markdown";

function render(src: string, opts: { streaming?: boolean } = {}) {
  return renderToString(<Markdown streaming={opts.streaming}>{src}</Markdown>);
}

describe("Markdown - rendering", () => {
  it("renders paragraphs and inline formatting", () => {
    const html = render("Hello **bold** and *italic* and `code`.");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<em>italic</em>");
    expect(html).toContain("<code");
    expect(html).toContain("code");
  });

  it("renders headings", () => {
    const html = render("# h1\n## h2\n### h3");
    expect(html).toContain("<h1");
    expect(html).toContain("<h2");
    expect(html).toContain("<h3");
  });

  it("renders bullet and numbered lists", () => {
    const html = render("- a\n- b\n\n1. one\n2. two");
    expect(html).toContain("<ul");
    expect(html).toContain("<ol");
    expect(html).toContain("<li");
  });

  it("renders GFM tables", () => {
    const md = `| h1 | h2 |\n|----|----|\n| a  | b  |`;
    const html = render(md);
    expect(html).toContain("<table");
    expect(html).toContain("<th");
    expect(html).toContain("<td");
  });

  it("renders GFM strikethrough", () => {
    const html = render("~~gone~~");
    expect(html).toContain("<del>gone</del>");
  });

  it("renders task lists", () => {
    const html = render("- [x] done\n- [ ] todo");
    expect(html).toContain('type="checkbox"');
  });

  it("renders fenced code with language class for highlighting", () => {
    const html = render("```js\nconst x = 1;\n```");
    expect(html).toContain("language-js");
    expect(html).toContain("const");
  });

  it("renders <details>/<summary> tool traces", () => {
    const html = render("<details><summary>✓ weather (12ms)</summary>\n\n```json\n{\"temp\": 27}\n```\n\n</details>");
    expect(html).toContain("<details");
    expect(html).toContain("<summary");
  });

  it("external links get target=_blank and rel=noreferrer", () => {
    const html = render("[click](https://example.com)");
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noreferrer noopener"');
  });
});

describe("Markdown - security (XSS hardening)", () => {
  it("strips <script> tags so JS never executes", () => {
    const html = render("hi <script>alert(1)</script> there");
    expect(html).not.toContain("<script");
    // The literal text "alert(1)" may remain as visible text — that's safe;
    // what matters is that no executable <script> tag is present.
    expect(html).not.toMatch(/<script[\s>]/i);
  });

  it("strips inline event handlers", () => {
    const html = render('<a href="https://x.com" onclick="alert(1)">link</a>');
    expect(html).not.toContain("onclick");
    expect(html).not.toContain("alert(1)");
  });

  it("strips javascript: URLs", () => {
    const html = render('[bad](javascript:alert(1))');
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("alert(1)");
  });

  it("strips data: URLs in href", () => {
    const html = render('[bad](data:text/html,<script>alert(1)</script>)');
    expect(html).not.toContain("data:text/html");
  });

  it("strips <iframe> and <object>", () => {
    const html = render('<iframe src="//evil"></iframe><object data="//evil"></object>');
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("<object");
  });

  it("strips style attributes and <style>", () => {
    const html = render('<style>body{display:none}</style><p style="display:none">hi</p>');
    expect(html).not.toContain("<style");
    // p style attr stripped by sanitize defaults
    expect(html).not.toMatch(/<p[^>]*style=/);
  });

  it("strips form elements that could phish", () => {
    const html = render('<form action="//evil"><input name="pw" type="password"></form>');
    expect(html).not.toContain("<form");
    expect(html).not.toContain('name="pw"');
  });

  it("preserves highlight.js spans (whitelisted)", () => {
    const html = render("```js\nconst x = 1;\n```");
    // Either hljs class or the plain language- class should survive
    expect(html).toMatch(/hljs|language-js/);
  });
});

describe("Markdown - streaming mode", () => {
  it("renders without crashing on partial markdown", () => {
    // partial bold, missing closing
    const html = render("hello **world", { streaming: true });
    expect(html).toContain("hello");
    // streaming mode skips highlight but still sanitizes; no script leakage
    expect(html).not.toContain("<script");
  });

  it("handles partial fenced code block (no closing fence yet)", () => {
    const html = render("```js\nconst x = 1\n// still typing", { streaming: true });
    expect(html).toContain("const x = 1");
    expect(html).not.toContain("<script");
  });
});
