import { handleChat, handleChatConsent } from "@/lib/server/chat";
import { requireUser } from "@/lib/server/auth";
import { qaEnabled, traceQaChat } from "@/lib/server/qa-chat-trace";

export const runtime = "nodejs";

export const GET = (request: Request) => handleChatConsent(request);
export const PUT = (request: Request) => handleChatConsent(request);
export const DELETE = (request: Request) => handleChatConsent(request);

export async function POST(request: Request) {
  if (qaEnabled()) {
    const owner = (() => {
      try { const actor = requireUser(request); return actor.grade === 1 ? actor.id : null; }
      catch { return null; }
    })();
    if (owner) return traceQaChat(owner, () => handleChat(request));
  }
  return handleChat(request);
}
