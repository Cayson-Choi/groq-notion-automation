// Thin Notion REST wrapper. We call the REST API directly (rather than the SDK)
// so we can pin a stable Notion-Version and avoid the newer data-source surface.

import type { DatabaseInfo, NotionPropertyMeta } from "./types";

const NOTION_API = "https://api.notion.com/v1";
const NOTION_VERSION = "2022-06-28";

export class NotionError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "NotionError";
    this.status = status;
    this.code = code;
  }
}

async function notionFetch<T = unknown>(
  token: string,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(`${NOTION_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Notion-Version": NOTION_VERSION,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    // Notion data is user-specific; never cache.
    cache: "no-store",
  });

  if (!res.ok) {
    let message = `Notion API error (${res.status})`;
    let code: string | undefined;
    try {
      const body = (await res.json()) as { message?: string; code?: string };
      if (body.message) message = body.message;
      code = body.code;
    } catch {
      // ignore body parse failure
    }
    throw new NotionError(message, res.status, code);
  }

  return (await res.json()) as T;
}

/** Normalize a Notion id (strip dashes / URL noise) back into a raw 32-char id. */
export function normalizeId(raw: string): string {
  const trimmed = raw.trim();
  // Accept full URLs by grabbing the last 32 hex chars.
  const match = trimmed.replace(/-/g, "").match(/[0-9a-fA-F]{32}/g);
  if (match && match.length > 0) return match[match.length - 1];
  return trimmed.replace(/-/g, "");
}

interface RawDatabase {
  id: string;
  url?: string;
  title?: Array<{ plain_text?: string }>;
  properties: Record<string, { id: string; type: string }>;
}

export async function getDatabase(
  token: string,
  databaseId: string,
): Promise<DatabaseInfo> {
  const id = normalizeId(databaseId);
  const db = await notionFetch<RawDatabase>(token, `/databases/${id}`);

  const properties: NotionPropertyMeta[] = Object.entries(db.properties).map(
    ([name, meta]) => ({ id: meta.id, name, type: meta.type }),
  );

  const title =
    db.title?.map((t) => t.plain_text ?? "").join("").trim() || "(제목 없음)";

  return { id: db.id, title, url: db.url ?? "", properties };
}

export interface NotionPage {
  id: string;
  url: string;
  properties: Record<string, unknown>;
}

interface QueryResponse {
  results: NotionPage[];
  has_more: boolean;
  next_cursor: string | null;
}

/** Fetch every row in a database, following pagination. */
export async function queryAllPages(
  token: string,
  databaseId: string,
): Promise<NotionPage[]> {
  const id = normalizeId(databaseId);
  const pages: NotionPage[] = [];
  let cursor: string | null = null;

  do {
    const body: Record<string, unknown> = { page_size: 100 };
    if (cursor) body.start_cursor = cursor;

    const data: QueryResponse = await notionFetch<QueryResponse>(
      token,
      `/databases/${id}/query`,
      { method: "POST", body: JSON.stringify(body) },
    );

    pages.push(...data.results);
    cursor = data.has_more ? data.next_cursor : null;
  } while (cursor);

  return pages;
}

/** Extract a plain-text value from a Notion property of (almost) any type. */
export function readProperty(
  page: NotionPage,
  propertyName: string,
): string {
  const prop = page.properties?.[propertyName] as
    | Record<string, unknown>
    | undefined;
  if (!prop) return "";
  const type = prop.type as string;

  const richToText = (arr: unknown): string =>
    Array.isArray(arr)
      ? arr.map((t) => (t as { plain_text?: string }).plain_text ?? "").join("")
      : "";

  switch (type) {
    case "title":
      return richToText(prop.title);
    case "rich_text":
      return richToText(prop.rich_text);
    case "number":
      return prop.number != null ? String(prop.number) : "";
    case "select":
      return (prop.select as { name?: string } | null)?.name ?? "";
    case "status":
      return (prop.status as { name?: string } | null)?.name ?? "";
    case "multi_select":
      return Array.isArray(prop.multi_select)
        ? (prop.multi_select as Array<{ name?: string }>)
            .map((s) => s.name ?? "")
            .join(", ")
        : "";
    case "date": {
      const d = prop.date as { start?: string; end?: string } | null;
      if (!d?.start) return "";
      return d.end ? `${d.start} → ${d.end}` : d.start;
    }
    case "url":
      return (prop.url as string) ?? "";
    case "email":
      return (prop.email as string) ?? "";
    case "phone_number":
      return (prop.phone_number as string) ?? "";
    case "checkbox":
      return prop.checkbox ? "true" : "false";
    case "formula": {
      const f = prop.formula as Record<string, unknown> | null;
      if (!f) return "";
      const ft = f.type as string;
      const val = f[ft];
      return val != null ? String(val) : "";
    }
    case "people":
      return Array.isArray(prop.people)
        ? (prop.people as Array<{ name?: string }>)
            .map((p) => p.name ?? "")
            .filter(Boolean)
            .join(", ")
        : "";
    default:
      return "";
  }
}

/** Read the title property name + value for display. */
export function readTitle(page: NotionPage): string {
  for (const [name, raw] of Object.entries(page.properties ?? {})) {
    const prop = raw as Record<string, unknown>;
    if (prop?.type === "title") {
      const text = readProperty(page, name);
      if (text) return text;
    }
  }
  return "(제목 없음)";
}

interface BlocksResponse {
  results: Array<{ type: string; [key: string]: unknown }>;
}

/**
 * Decide whether a page already has meaningful body content.
 * Empty pages (no blocks, or only blank paragraphs) count as "no body".
 */
export async function pageHasBody(
  token: string,
  pageId: string,
): Promise<boolean> {
  const data = await notionFetch<BlocksResponse>(
    token,
    `/blocks/${pageId}/children?page_size=25`,
  );
  const blocks = data.results ?? [];

  for (const block of blocks) {
    const type = block.type;
    if (type === "paragraph") {
      const para = block.paragraph as
        | { rich_text?: Array<{ plain_text?: string }> }
        | undefined;
      const rt = para?.rich_text ?? [];
      if (rt.some((t) => (t.plain_text ?? "").trim().length > 0)) return true;
    } else if (type === "child_page" || type === "child_database") {
      // Sub-pages/dbs aren't "lesson body" — skip.
      continue;
    } else {
      // Any heading / list / quote / code / etc. means there is real content.
      return true;
    }
  }
  return false;
}

type NotionBlock = Record<string, unknown>;

/** Append blocks to a page in chunks of 100 (Notion's per-request limit). */
export async function appendBlocks(
  token: string,
  pageId: string,
  blocks: NotionBlock[],
): Promise<number> {
  let added = 0;
  for (let i = 0; i < blocks.length; i += 100) {
    const chunk = blocks.slice(i, i + 100);
    await notionFetch(token, `/blocks/${pageId}/children`, {
      method: "PATCH",
      body: JSON.stringify({ children: chunk }),
    });
    added += chunk.length;
  }
  return added;
}

/** Lightweight check that a token is valid + reachable. */
export async function verifyToken(token: string): Promise<void> {
  await notionFetch(token, `/users/me`);
}
