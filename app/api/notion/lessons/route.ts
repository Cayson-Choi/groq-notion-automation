import { NextResponse } from "next/server";
import {
  queryAllPages,
  readProperty,
  readTitle,
  pageHasBody,
} from "@/lib/notion";
import { errorResponse } from "@/lib/api-error";
import type { LessonRow, PropertyMapping } from "@/lib/types";

export const runtime = "nodejs";

const CONCURRENCY = 6;

/** Run an async mapper over items with bounded concurrency. */
async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * POST /api/notion/lessons
 * Body: { token, databaseId, mapping }
 * Returns every row with its mapped fields + whether it already has a body.
 */
export async function POST(req: Request) {
  try {
    const { token, databaseId, mapping } = (await req.json()) as {
      token?: string;
      databaseId?: string;
      mapping?: PropertyMapping;
    };

    if (!token?.trim() || !databaseId?.trim()) {
      return NextResponse.json(
        { error: "노션 API 키와 데이터베이스 ID가 필요합니다." },
        { status: 400 },
      );
    }
    if (!mapping?.topic) {
      return NextResponse.json(
        { error: "최소한 수업주제 속성을 매핑해 주세요." },
        { status: 400 },
      );
    }

    const pages = await queryAllPages(token, databaseId);

    const lessons: LessonRow[] = await mapLimit(
      pages,
      CONCURRENCY,
      async (page) => {
        const hasBody = await pageHasBody(token, page.id);
        return {
          pageId: page.id,
          title: readTitle(page),
          topic: mapping.topic ? readProperty(page, mapping.topic) : "",
          objective: mapping.objective
            ? readProperty(page, mapping.objective)
            : "",
          content: mapping.content ? readProperty(page, mapping.content) : "",
          hasBody,
          url: page.url,
        } satisfies LessonRow;
      },
    );

    return NextResponse.json({
      lessons,
      total: lessons.length,
      pending: lessons.filter((l) => !l.hasBody).length,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
