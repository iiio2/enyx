/**
 * A small Markdown parser for model replies: fenced code, headings, lists (nested), block quotes,
 * tables, rules and paragraphs; inline code, bold, italic and http(s) links.
 * It returns a plain AST that the UI renders as React elements, so model output is never injected
 * as HTML. Unterminated code fences (mid-stream) are kept open until the end of the text.
 */

export type Inline =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "strong"; children: Inline[] }
  | { type: "em"; children: Inline[] }
  | { type: "link"; href: string; children: Inline[] }
  | { type: "break" };

export type Align = "left" | "center" | "right" | null;

export interface ListItem {
  blocks: Block[];
}

export type Block =
  | { type: "paragraph"; children: Inline[] }
  | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; children: Inline[] }
  | { type: "code"; lang: string; text: string; closed: boolean }
  | { type: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { type: "quote"; children: Block[] }
  | { type: "hr" }
  | { type: "table"; align: Align[]; header: Inline[][]; rows: Inline[][][] };

const FENCE = /^(\s*)(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const HR = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(.*)$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

interface ListMarker {
  indent: number;
  ordered: boolean;
  number: number;
  /** Column where the item's text starts; continuation lines are dedented up to here. */
  contentIndent: number;
  content: string;
}

const indentOf = (line: string) => line.length - line.trimStart().length;

function listMarker(line: string): ListMarker | null {
  const m = LIST_ITEM.exec(line);
  if (!m) return null;
  const [, lead, marker, gap, content] = m;
  const ordered = /\d/.test(marker);
  return {
    indent: lead.length,
    ordered,
    number: ordered ? Number.parseInt(marker, 10) : 1,
    contentIndent: lead.length + marker.length + Math.min(gap.length, 4),
    content,
  };
}

function isTableStart(lines: string[], i: number): boolean {
  const next = lines[i + 1];
  return lines[i].includes("|") && next !== undefined && next.includes("|") && next.includes("-") && TABLE_SEP.test(next);
}

/** Lines that end a paragraph without a blank line before them. */
function startsBlock(lines: string[], i: number): boolean {
  const line = lines[i];
  return FENCE.test(line) || HEADING.test(line) || HR.test(line) || QUOTE.test(line) || listMarker(line) !== null || isTableStart(lines, i);
}

function dedent(line: string, n: number): string {
  return line.slice(Math.min(n, indentOf(line)));
}

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

function cellAlign(sep: string): Align {
  const left = sep.startsWith(":");
  const right = sep.endsWith(":");
  if (left && right) return "center";
  if (right) return "right";
  if (left) return "left";
  return null;
}

function paragraphInlines(lines: string[]): Inline[] {
  return lines.flatMap((l, i) => (i === 0 ? parseInline(l.trim()) : [{ type: "break" } as const, ...parseInline(l.trim())]));
}

function parseBlocks(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      const [, lead, marker, lang] = fence;
      const close = new RegExp(`^\\s*${marker[0] === "`" ? "`" : "~"}{${marker.length},}\\s*$`);
      const body: string[] = [];
      let closed = false;
      for (i++; i < lines.length; i++) {
        if (close.test(lines[i])) {
          closed = true;
          i++;
          break;
        }
        body.push(dedent(lines[i], lead.length));
      }
      blocks.push({ type: "code", lang, text: body.join("\n"), closed });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1].length as 1 | 2 | 3 | 4 | 5 | 6, children: parseInline(heading[2]) });
      i++;
      continue;
    }

    if (HR.test(line)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    if (QUOTE.test(line)) {
      const inner: string[] = [];
      for (; i < lines.length; i++) {
        const q = QUOTE.exec(lines[i]);
        if (!q) break;
        inner.push(q[1]);
      }
      blocks.push({ type: "quote", children: parseBlocks(inner) });
      continue;
    }

    if (isTableStart(lines, i)) {
      const header = splitRow(line);
      const align = splitRow(lines[i + 1]).map(cellAlign);
      const rows: Inline[][][] = [];
      for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes("|"); i++) {
        const cells = splitRow(lines[i]);
        rows.push(header.map((_, c) => parseInline(cells[c] ?? "")));
      }
      blocks.push({ type: "table", align: header.map((_, c) => align[c] ?? null), header: header.map((h) => parseInline(h)), rows });
      continue;
    }

    const first = listMarker(line);
    if (first) {
      const list: Extract<Block, { type: "list" }> = { type: "list", ordered: first.ordered, start: first.number, items: [] };
      const base = first.indent;
      const isSibling = (m: ListMarker | null): m is ListMarker =>
        m !== null && m.ordered === list.ordered && m.indent >= base && m.indent < first.contentIndent;

      while (i < lines.length) {
        const item = listMarker(lines[i]);
        if (!isSibling(item)) break;
        const itemLines = [item.content];
        i++;

        while (i < lines.length) {
          const l = lines[i];
          if (!l.trim()) {
            let j = i + 1;
            while (j < lines.length && !lines[j].trim()) j++;
            // A blank line continues the item only if indented content follows it.
            if (j < lines.length && indentOf(lines[j]) > base && indentOf(lines[j]) >= Math.min(item.contentIndent, base + 2)) {
              for (; i < j; i++) itemLines.push("");
              continue;
            }
            break;
          }
          if (indentOf(l) > base && !isSibling(listMarker(l))) {
            itemLines.push(dedent(l, item.contentIndent));
            i++;
            continue;
          }
          // Lazy continuation of the item's paragraph.
          if (itemLines.at(-1)?.trim() && !startsBlock(lines, i)) {
            itemLines.push(l.trim());
            i++;
            continue;
          }
          break;
        }
        list.items.push({ blocks: parseBlocks(itemLines) });

        // Loose list: blank lines between siblings.
        let j = i;
        while (j < lines.length && !lines[j].trim()) j++;
        if (j < lines.length && isSibling(listMarker(lines[j]))) i = j;
        else break;
      }
      blocks.push(list);
      continue;
    }

    const para: string[] = [line];
    for (i++; i < lines.length && lines[i].trim() && !startsBlock(lines, i); i++) para.push(lines[i]);
    blocks.push({ type: "paragraph", children: paragraphInlines(para) });
  }
  return blocks;
}

export function parseMarkdown(source: string): Block[] {
  return parseBlocks(source.replace(/\r\n?/g, "\n").split("\n"));
}

/**
 * 1 code span · 3 **strong** · 4 __strong__ · 5 *em* · 6 _em_ · 7–8 [text](http-url).
 * Underscore emphasis needs non-word characters around it so snake_case stays plain text.
 */
const INLINE =
  /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|\*\*(?=\S)([\s\S]*?\S)\*\*|(?<![A-Za-z0-9])__(?=\S)([\s\S]*?\S)__(?![A-Za-z0-9])|\*(?=[^\s*])([\s\S]*?[^\s*])\*(?!\*)|(?<![A-Za-z0-9_])_(?=[^\s_])([\s\S]*?[^\s_])_(?![A-Za-z0-9_])|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push({ type: "text", text: text.slice(last, m.index) });
    if (m[1] !== undefined) {
      const code = m[2];
      // CommonMark: one space of padding on both sides is stripped.
      out.push({ type: "code", text: code.length > 2 && code.startsWith(" ") && code.endsWith(" ") ? code.slice(1, -1) : code });
    } else if (m[3] !== undefined || m[4] !== undefined) {
      out.push({ type: "strong", children: parseInline(m[3] ?? m[4]) });
    } else if (m[5] !== undefined || m[6] !== undefined) {
      out.push({ type: "em", children: parseInline(m[5] ?? m[6]) });
    } else {
      out.push({ type: "link", href: m[8], children: parseInline(m[7]) });
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ type: "text", text: text.slice(last) });
  return out;
}
