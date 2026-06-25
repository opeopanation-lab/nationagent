"use client";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema, type Options as SanitizeOptions } from "rehype-sanitize";
import rehypeHighlight from "rehype-highlight";
import { useState, useMemo, memo } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";

// Allow <details>/<summary> (we use them for tool traces) and the rehype-highlight
// span classes. Strip everything else dangerous (script tags, on-* handlers, etc.).
const sanitizeSchema: SanitizeOptions = {
  ...defaultSchema,
  tagNames: [
    ...(defaultSchema.tagNames || []),
    "details",
    "summary",
  ],
  attributes: {
    ...(defaultSchema.attributes || {}),
    code: [["className", /^language-[\w+-]+$/]],
    span: [["className", /^hljs(-[\w-]+)?$/]],
    div: [["className"]],
    pre: [["className"]],
    details: [["open"]],
    a: [
      ...((defaultSchema.attributes && defaultSchema.attributes.a) || []),
      ["target"],
      ["rel"],
    ],
  },
  // Cap protocols on links — no javascript:, data:, vbscript:
  protocols: {
    ...(defaultSchema.protocols || {}),
    href: ["http", "https", "mailto", "tel"],
    src: ["http", "https", "data"],
  },
};

function CodeBlock({ className, children }: { className?: string; children: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  const lang = (className?.match(/language-([\w+-]+)/) || [])[1] || "";
  const text = useMemo(() => {
    // children is the highlighted HTML tree from rehype-highlight; flatten to text for copy
    const flatten = (node: any): string => {
      if (typeof node === "string") return node;
      if (Array.isArray(node)) return node.map(flatten).join("");
      if (node?.props?.children) return flatten(node.props.children);
      return "";
    };
    return flatten(children);
  }, [children]);

  function copy() {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }).catch(() => {});
  }

  return (
    <div className="relative group/code my-3 rounded-lg border border-border bg-[#0d1117] overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-border bg-panel2/40 text-[10px] text-muted">
        <span className="font-mono uppercase tracking-wider">{lang || "code"}</span>
        <button
          onClick={copy}
          className="flex items-center gap-1 px-2 py-0.5 rounded hover:bg-panel2 transition opacity-0 group-hover/code:opacity-100"
          aria-label="Copy code"
        >
          {copied ? <Check className="w-3 h-3 text-ok" /> : <Copy className="w-3 h-3" />}
          {copied ? "copied" : "copy"}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 m-0 text-xs leading-relaxed">
        <code className={className}>{children}</code>
      </pre>
    </div>
  );
}

const baseComponents: Components = {
  // Code: distinguish inline vs fenced. ReactMarkdown v10: there is no `inline`
  // prop — we infer from presence of a language class or newline.
  code({ className, children, ...props }) {
    const isFenced = /language-/.test(className || "") || String(children).includes("\n");
    if (isFenced) {
      return <CodeBlock className={className}>{children}</CodeBlock>;
    }
    return (
      <code
        className="px-1.5 py-0.5 rounded bg-panel2 border border-border text-[0.9em] font-mono text-ink"
        {...props}
      >
        {children}
      </code>
    );
  },
  // We render <pre> ourselves inside CodeBlock; flatten the wrapper here
  // so we don't get pre>pre.
  pre({ children }) {
    return <>{children}</>;
  },
  a({ children, href, ...props }) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        className="text-brand hover:underline break-words"
        {...props}
      >
        {children}
      </a>
    );
  },
  h1: ({ children }) => <h1 className="text-xl font-semibold mt-4 mb-2">{children}</h1>,
  h2: ({ children }) => <h2 className="text-lg font-semibold mt-4 mb-2">{children}</h2>,
  h3: ({ children }) => <h3 className="text-base font-semibold mt-3 mb-1.5">{children}</h3>,
  h4: ({ children }) => <h4 className="text-sm font-semibold mt-3 mb-1">{children}</h4>,
  p: ({ children }) => <p className="my-2 leading-relaxed">{children}</p>,
  ul: ({ children }) => <ul className="list-disc pl-5 my-2 space-y-1">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal pl-5 my-2 space-y-1">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="border-l-2 border-brand/60 pl-3 my-2 text-muted italic">{children}</blockquote>
  ),
  hr: () => <hr className="my-4 border-border" />,
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto">
      <table className="border-collapse text-sm">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-panel2">{children}</thead>,
  th: ({ children }) => <th className="border border-border px-2 py-1 text-left font-medium">{children}</th>,
  td: ({ children }) => <td className="border border-border px-2 py-1">{children}</td>,
  details: ({ children, ...props }) => (
    <details
      className="my-2 rounded-lg border border-border bg-panel2/30 px-3 py-1.5 [&[open]>summary]:mb-2 [&>summary]:cursor-pointer [&>summary]:list-none [&>summary]:font-medium [&>summary]:text-xs [&>summary]:text-muted hover:[&>summary]:text-ink [&>summary::-webkit-details-marker]:hidden"
      {...(props as any)}
    >
      {children}
    </details>
  ),
  img: ({ src, alt }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} className="max-w-full rounded-lg border border-border my-2" loading="lazy" />
  ),
};

export interface MarkdownProps {
  children: string;
  className?: string;
  /** When true, skips syntax highlighting (faster for actively streaming tokens). */
  streaming?: boolean;
}

function MarkdownImpl({ children, className, streaming = false }: MarkdownProps) {
  // Pipeline order is CRITICAL for security:
  //   1. rehypeRaw — promotes embedded HTML (like our <details>) to real nodes
  //   2. rehypeHighlight — adds .hljs spans inside code blocks (skipped while streaming for perf)
  //   3. rehypeSanitize — runs LAST, using an allow-list that includes hljs spans + <details>/<summary>
  // Anything not in the allow-list (script tags, event handlers, javascript: URLs, …) gets stripped here.
  const rehypePlugins: any[] = streaming
    ? [rehypeRaw, [rehypeSanitize, sanitizeSchema]]
    : [rehypeRaw, [rehypeHighlight, { detect: true, ignoreMissing: true }], [rehypeSanitize, sanitizeSchema]];

  return (
    <div className={cn("markdown-body text-sm break-words", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={rehypePlugins}
        components={baseComponents}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}

// Memo to avoid re-rendering on every token append for the streaming bubble's
// non-streaming siblings. The streaming bubble itself passes `streaming` and a
// changing `children`, which intentionally bypasses the memo.
export const Markdown = memo(MarkdownImpl, (prev, next) =>
  prev.children === next.children &&
  prev.streaming === next.streaming &&
  prev.className === next.className
);
