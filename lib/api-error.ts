import { NextResponse } from "next/server";
import { NotionError } from "./notion";

/** Map any thrown error into a friendly JSON response. */
export function errorResponse(err: unknown) {
  if (err instanceof NotionError) {
    const friendly =
      err.status === 401
        ? "노션 API 키가 올바르지 않거나 권한이 없습니다."
        : err.status === 404
          ? "대상을 찾을 수 없습니다. ID가 맞는지, 통합(Integration)에 페이지가 공유됐는지 확인하세요."
          : err.status === 429
            ? "노션 API 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요."
            : err.message;
    const status = err.status >= 400 && err.status < 600 ? err.status : 502;
    return NextResponse.json({ error: friendly, status: err.status }, { status });
  }
  const message = err instanceof Error ? err.message : "알 수 없는 오류가 발생했습니다.";
  return NextResponse.json({ error: message }, { status: 500 });
}
