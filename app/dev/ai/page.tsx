import { notFound } from "next/navigation";
import { QaChatDiagnostics } from "@/components/qa-chat-diagnostics";
import { qaBuildSha, qaEnabled } from "@/lib/server/qa-chat-trace";

export const dynamic = "force-dynamic";

export default function QaAiPage() {
  if (!qaEnabled()) notFound();
  return <QaChatDiagnostics sha={qaBuildSha()} />;
}
