import { requireUser } from "@/lib/server/auth";
import { ApiError, errorResponse, json } from "@/lib/server/http";
import { qaBuildSha, qaEnabled, readQaChatTraces } from "@/lib/server/qa-chat-trace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  try {
    if (!qaEnabled()) throw new ApiError(404, "진단 기능이 꺼져 있습니다.");
    const actor = requireUser(request);
    if (actor.grade !== 1) throw new ApiError(403, "테스트 서버의 제1관리자만 볼 수 있습니다.");
    return json({ sha: qaBuildSha(), traces: readQaChatTraces(actor.id) });
  } catch (error) { return errorResponse(error); }
}
