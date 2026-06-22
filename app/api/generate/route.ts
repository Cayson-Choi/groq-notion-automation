import { NextResponse } from "next/server";
import { appendBlocks, pageHasBody } from "@/lib/notion";
import { generateLesson } from "@/lib/groq";
import { markdownToBlocks } from "@/lib/markdown";
import { errorResponse } from "@/lib/api-error";

export const runtime = "nodejs";
// Generation can take a while; allow a generous budget.
export const maxDuration = 300;

/**
 * POST /api/generate
 * Body: { token, pageId, topic, objective, content, force? }
 * Generates lesson content with Groq and appends it to the Notion page body.
 */
export async function POST(req: Request) {
  try {
    const { token, pageId, topic, objective, content, force } =
      (await req.json()) as {
        token?: string;
        pageId?: string;
        topic?: string;
        objective?: string;
        content?: string;
        force?: boolean;
      };

    if (!token?.trim() || !pageId?.trim()) {
      return NextResponse.json(
        { error: "노션 API 키와 페이지 ID가 필요합니다." },
        { status: 400 },
      );
    }
    if (!topic?.trim() && !objective?.trim() && !content?.trim()) {
      return NextResponse.json(
        { error: "수업주제·수업목표·수업내용 중 최소 하나는 있어야 합니다." },
        { status: 400 },
      );
    }

    // Guard against double-writing unless explicitly forced.
    if (!force) {
      const already = await pageHasBody(token, pageId);
      if (already) {
        return NextResponse.json(
          { error: "이미 본문이 있는 페이지입니다. (force로 덮어쓰기 가능)" },
          { status: 409 },
        );
      }
    }

    const markdown = await generateLesson({
      topic: topic ?? "",
      objective: objective ?? "",
      content: content ?? "",
    });

    const blocks = markdownToBlocks(markdown);
    const added = await appendBlocks(token, pageId, blocks);

    return NextResponse.json({ ok: true, blocksAdded: added });
  } catch (err) {
    return errorResponse(err);
  }
}
