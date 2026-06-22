import { NextResponse } from "next/server";
import { getDatabase, verifyToken } from "@/lib/notion";
import { errorResponse } from "@/lib/api-error";

export const runtime = "nodejs";

/** POST /api/notion/database — fetch a database's schema (property list). */
export async function POST(req: Request) {
  try {
    const { token, databaseId } = (await req.json()) as {
      token?: string;
      databaseId?: string;
    };

    if (!token?.trim()) {
      return NextResponse.json(
        { error: "노션 API 키를 입력해 주세요." },
        { status: 400 },
      );
    }
    if (!databaseId?.trim()) {
      return NextResponse.json(
        { error: "데이터베이스 ID를 입력해 주세요." },
        { status: 400 },
      );
    }

    await verifyToken(token);
    const database = await getDatabase(token, databaseId);

    return NextResponse.json({ database });
  } catch (err) {
    return errorResponse(err);
  }
}
