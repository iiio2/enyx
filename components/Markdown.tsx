/** Renders the Markdown AST from lib/markdown as React elements: model output is never injected as HTML. */
import { parseMarkdown, type Align, type Block, type Inline } from "@/lib/markdown/parse";
import { CopyButton } from "./CopyButton";

function Inlines({ nodes }: { nodes: Inline[] }) {
  return nodes.map((n, i) => {
    switch (n.type) {
      case "text":
        return n.text;
      case "break":
        return <br key={i} />;
      case "code":
        return (
          <code key={i} className="rounded bg-zinc-200/70 px-1 py-0.5 font-mono text-[0.875em] dark:bg-zinc-800">
            {n.text}
          </code>
        );
      case "strong":
        return (
          <strong key={i} className="font-semibold">
            <Inlines nodes={n.children} />
          </strong>
        );
      case "em":
        return (
          <em key={i}>
            <Inlines nodes={n.children} />
          </em>
        );
      case "link":
        return (
          <a key={i} href={n.href} target="_blank" rel="noopener noreferrer" className="text-sky-700 underline underline-offset-2 dark:text-sky-400">
            <Inlines nodes={n.children} />
          </a>
        );
    }
  });
}

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  return (
    <div className="overflow-hidden rounded-lg border border-zinc-200 dark:border-zinc-800">
      <div className="flex items-center justify-between bg-zinc-100 px-3 py-1 text-xs text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
        <span className="font-mono">{lang || "code"}</span>
        <CopyButton text={text} label="Copy code" />
      </div>
      <pre className="overflow-x-auto bg-zinc-50 p-3 text-[0.8125rem] leading-relaxed dark:bg-zinc-950">
        <code className="font-mono">{text}</code>
      </pre>
    </div>
  );
}

const alignClass = (a: Align) => (a === "center" ? "text-center" : a === "right" ? "text-right" : "text-left");

const headingClass = ["text-xl font-semibold", "text-lg font-semibold", "text-base font-semibold", "text-base font-semibold", "text-sm font-semibold", "text-sm font-semibold"];

function Blocks({ blocks }: { blocks: Block[] }) {
  return blocks.map((b, i) => {
    switch (b.type) {
      case "paragraph":
        return (
          <p key={i}>
            <Inlines nodes={b.children} />
          </p>
        );
      case "heading": {
        // Shifted down: the page and the chat title own h1/h2.
        const Tag = (["h3", "h4", "h5", "h6", "h6", "h6"] as const)[b.level - 1];
        return (
          <Tag key={i} className={`${headingClass[b.level - 1]} mt-2`}>
            <Inlines nodes={b.children} />
          </Tag>
        );
      }
      case "code":
        return <CodeBlock key={i} lang={b.lang} text={b.text} />;
      case "list": {
        const items = b.items.map((item, j) => (
          <li key={j} className="space-y-2 pl-1">
            <Blocks blocks={item.blocks} />
          </li>
        ));
        return b.ordered ? (
          <ol key={i} start={b.start} className="list-decimal space-y-1 pl-6 marker:text-zinc-500">
            {items}
          </ol>
        ) : (
          <ul key={i} className="list-disc space-y-1 pl-6 marker:text-zinc-400">
            {items}
          </ul>
        );
      }
      case "quote":
        return (
          <blockquote key={i} className="space-y-2 border-l-4 border-zinc-300 pl-3 text-zinc-600 dark:border-zinc-700 dark:text-zinc-400">
            <Blocks blocks={b.children} />
          </blockquote>
        );
      case "hr":
        return <hr key={i} className="border-zinc-200 dark:border-zinc-800" />;
      case "table":
        return (
          <div key={i} className="overflow-x-auto">
            <table className="min-w-full border-collapse text-sm">
              <thead>
                <tr>
                  {b.header.map((cell, c) => (
                    <th key={c} scope="col" className={`border-b border-zinc-300 px-2 py-1.5 font-semibold dark:border-zinc-700 ${alignClass(b.align[c])}`}>
                      <Inlines nodes={cell} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((row, r) => (
                  <tr key={r} className="border-b border-zinc-200 dark:border-zinc-800">
                    {row.map((cell, c) => (
                      <td key={c} className={`px-2 py-1.5 align-top ${alignClass(b.align[c])}`}>
                        <Inlines nodes={cell} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
    }
  });
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="space-y-3 break-words">
      <Blocks blocks={parseMarkdown(text)} />
    </div>
  );
}
