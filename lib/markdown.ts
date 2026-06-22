// Convert Groq's markdown output into Notion block objects.
// Supports headings, bullet/numbered lists, quotes, code fences, dividers,
// and inline bold / italic / inline-code / links. Long text is split to
// respect Notion's 2000-char rich-text limit.

type RichText = {
  type: "text";
  text: { content: string; link?: { url: string } };
  annotations?: Partial<{
    bold: boolean;
    italic: boolean;
    code: boolean;
    strikethrough: boolean;
  }>;
};

type Block = Record<string, unknown>;

const TEXT_LIMIT = 2000;

/** Split a string into <=2000 char chunks (Notion rich-text limit). */
function chunkText(content: string): string[] {
  if (content.length <= TEXT_LIMIT) return [content];
  const chunks: string[] = [];
  for (let i = 0; i < content.length; i += TEXT_LIMIT) {
    chunks.push(content.slice(i, i + TEXT_LIMIT));
  }
  return chunks;
}

/** Parse inline markdown (**bold**, *italic*, `code`, [text](url)) into rich text. */
export function parseInline(text: string): RichText[] {
  const tokens: RichText[] = [];
  // Order matters: links, then code, then bold, then italic.
  const pattern =
    /(\[([^\]]+)\]\(([^)]+)\))|(`([^`]+)`)|(\*\*([^*]+)\*\*)|(__([^_]+)__)|(\*([^*]+)\*)|(_([^_]+)_)/;

  let remaining = text;
  let guard = 0;
  while (remaining.length > 0 && guard++ < 10000) {
    const match = pattern.exec(remaining);
    if (!match) {
      pushText(tokens, remaining, {});
      break;
    }
    const index = match.index;
    if (index > 0) {
      pushText(tokens, remaining.slice(0, index), {});
    }

    if (match[1]) {
      // link
      pushText(tokens, match[2], {}, match[3]);
    } else if (match[4]) {
      // inline code
      pushText(tokens, match[5], { code: true });
    } else if (match[6]) {
      // **bold**
      pushText(tokens, match[7], { bold: true });
    } else if (match[8]) {
      // __bold__
      pushText(tokens, match[9], { bold: true });
    } else if (match[10]) {
      // *italic*
      pushText(tokens, match[11], { italic: true });
    } else if (match[12]) {
      // _italic_
      pushText(tokens, match[13], { italic: true });
    }

    remaining = remaining.slice(index + match[0].length);
  }

  return tokens.length > 0 ? tokens : [plain("")];
}

function plain(content: string): RichText {
  return { type: "text", text: { content } };
}

function pushText(
  tokens: RichText[],
  content: string,
  annotations: RichText["annotations"],
  link?: string,
) {
  if (content.length === 0) return;
  for (const chunk of chunkText(content)) {
    const rt: RichText = { type: "text", text: { content: chunk } };
    if (link) rt.text.link = { url: link };
    if (annotations && Object.keys(annotations).length > 0) {
      rt.annotations = annotations;
    }
    tokens.push(rt);
  }
}

function block(type: string, payload: object): Block {
  return { object: "block", type, [type]: payload };
}

/** Convert a full markdown document into an array of Notion blocks. */
export function markdownToBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Skip blank lines.
    if (trimmed === "") {
      i++;
      continue;
    }

    // Fenced code block.
    const fence = trimmed.match(/^```(\w*)$/);
    if (fence) {
      const language = fence[1] || "plain text";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && lines[i].trim() !== "```") {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // consume closing fence
      blocks.push(
        block("code", {
          language: normalizeLanguage(language),
          rich_text: [plain(codeLines.join("\n").slice(0, TEXT_LIMIT))],
        }),
      );
      continue;
    }

    // Horizontal rule.
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(block("divider", {}));
      i++;
      continue;
    }

    // Headings.
    const heading = trimmed.match(/^(#{1,3})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      const type = `heading_${level}` as
        | "heading_1"
        | "heading_2"
        | "heading_3";
      blocks.push(block(type, { rich_text: parseInline(heading[2]) }));
      i++;
      continue;
    }
    // Headings deeper than 3 → bold paragraph.
    const deepHeading = trimmed.match(/^#{4,6}\s+(.*)$/);
    if (deepHeading) {
      blocks.push(
        block("paragraph", {
          rich_text: parseInline(`**${deepHeading[1]}**`),
        }),
      );
      i++;
      continue;
    }

    // Quote.
    if (trimmed.startsWith(">")) {
      const quote = trimmed.replace(/^>\s?/, "");
      blocks.push(block("quote", { rich_text: parseInline(quote) }));
      i++;
      continue;
    }

    // Numbered list item.
    const numbered = trimmed.match(/^\d+\.\s+(.*)$/);
    if (numbered) {
      blocks.push(
        block("numbered_list_item", { rich_text: parseInline(numbered[1]) }),
      );
      i++;
      continue;
    }

    // Bulleted list item.
    const bullet = trimmed.match(/^[-*+]\s+(.*)$/);
    if (bullet) {
      // Checkbox support: "- [ ]" / "- [x]"
      const todo = bullet[1].match(/^\[([ xX])\]\s+(.*)$/);
      if (todo) {
        blocks.push(
          block("to_do", {
            checked: todo[1].toLowerCase() === "x",
            rich_text: parseInline(todo[2]),
          }),
        );
      } else {
        blocks.push(
          block("bulleted_list_item", { rich_text: parseInline(bullet[1]) }),
        );
      }
      i++;
      continue;
    }

    // Paragraph: gather consecutive plain lines.
    const paraLines = [trimmed];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !isBlockStart(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push(
      block("paragraph", { rich_text: parseInline(paraLines.join(" ")) }),
    );
  }

  return blocks;
}

function isBlockStart(trimmed: string): boolean {
  return (
    /^(#{1,6})\s+/.test(trimmed) ||
    /^```/.test(trimmed) ||
    /^>\s?/.test(trimmed) ||
    /^\d+\.\s+/.test(trimmed) ||
    /^[-*+]\s+/.test(trimmed) ||
    /^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)
  );
}

// Map common language aliases to Notion's accepted code languages.
const LANGUAGE_MAP: Record<string, string> = {
  js: "javascript",
  ts: "typescript",
  py: "python",
  sh: "shell",
  bash: "bash",
  html: "html",
  css: "css",
  json: "json",
  md: "markdown",
  txt: "plain text",
  text: "plain text",
  "": "plain text",
};

function normalizeLanguage(lang: string): string {
  const key = lang.toLowerCase();
  return LANGUAGE_MAP[key] ?? key;
}
