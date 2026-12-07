import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown, type Block, type Inline } from "./parse.ts";

const text = (t: string): Inline => ({ type: "text", text: t });

describe("parseInline", () => {
  it("parses code, bold, italic and links", () => {
    expect(parseInline("use `npm i` **now** and *then* [docs](https://x.dev/a)")).toEqual([
      text("use "),
      { type: "code", text: "npm i" },
      text(" "),
      { type: "strong", children: [text("now")] },
      text(" and "),
      { type: "em", children: [text("then")] },
      text(" "),
      { type: "link", href: "https://x.dev/a", children: [text("docs")] },
    ]);
  });

  it("leaves snake_case, arithmetic and non-http links alone", () => {
    expect(parseInline("my_var_name")).toEqual([text("my_var_name")]);
    expect(parseInline("2 * 3 * 4")).toEqual([text("2 * 3 * 4")]);
    expect(parseInline("[x](javascript:alert(1))")).toEqual([text("[x](javascript:alert(1))")]);
  });

  it("does not parse markup inside code spans", () => {
    expect(parseInline("`**not bold**`")).toEqual([{ type: "code", text: "**not bold**" }]);
  });
});

describe("parseMarkdown", () => {
  it("parses headings, paragraphs with line breaks and rules", () => {
    expect(parseMarkdown("## Title\nline one\nline two\n\n---")).toEqual<Block[]>([
      { type: "heading", level: 2, children: [text("Title")] },
      { type: "paragraph", children: [text("line one"), { type: "break" }, text("line two")] },
      { type: "hr" },
    ]);
  });

  it("parses fenced code, keeping an unterminated fence open (mid-stream)", () => {
    expect(parseMarkdown("```ts\nconst a = 1;\n```\nafter")).toEqual([
      { type: "code", lang: "ts", text: "const a = 1;", closed: true },
      { type: "paragraph", children: [text("after")] },
    ]);
    expect(parseMarkdown("```py\nprint(1)\n# still code")).toEqual([{ type: "code", lang: "py", text: "print(1)\n# still code", closed: false }]);
  });

  it("parses a list directly after a paragraph, with nested items and an indented code block", () => {
    const blocks = parseMarkdown("Steps:\n1. Install\n   ```bash\n   npm i\n   ```\n2. Run\n   - fast\n   - safe");
    expect(blocks[0]).toEqual({ type: "paragraph", children: [text("Steps:")] });
    const list = blocks[1];
    expect(list).toMatchObject({ type: "list", ordered: true, start: 1 });
    if (list.type !== "list") throw new Error("expected list");
    expect(list.items).toHaveLength(2);
    expect(list.items[0].blocks).toEqual([
      { type: "paragraph", children: [text("Install")] },
      { type: "code", lang: "bash", text: "npm i", closed: true },
    ]);
    expect(list.items[1].blocks[1]).toMatchObject({ type: "list", ordered: false, items: [{}, {}] });
  });

  it("keeps a loose list (blank lines between items) as one list", () => {
    const blocks = parseMarkdown("- a\n\n- b\n\n- c\n\nend");
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ type: "list", items: [{}, {}, {}] });
  });

  it("starts ordered lists at their first number", () => {
    expect(parseMarkdown("3. three\n4. four")[0]).toMatchObject({ type: "list", ordered: true, start: 3 });
  });

  it("parses tables with alignment and pads short rows", () => {
    const [table] = parseMarkdown("| Model | Size |\n|:--|--:|\n| llama | 2.0 GB |\n| qwen |");
    expect(table).toMatchObject({ type: "table", align: ["left", "right"] });
    if (table.type !== "table") throw new Error("expected table");
    expect(table.header).toEqual([[text("Model")], [text("Size")]]);
    expect(table.rows).toEqual([
      [[text("llama")], [text("2.0 GB")]],
      [[text("qwen")], []],
    ]);
  });

  it("parses block quotes recursively", () => {
    expect(parseMarkdown("> **note**\n> more")).toEqual([
      { type: "quote", children: [{ type: "paragraph", children: [{ type: "strong", children: [text("note")] }, { type: "break" }, text("more")] }] },
    ]);
  });

  it("treats HTML as plain text", () => {
    expect(parseMarkdown("<script>alert(1)</script>")).toEqual([{ type: "paragraph", children: [text("<script>alert(1)</script>")] }]);
  });
});
