import type { Metadata } from "next";
import { AuthScreen } from "@/components/auth-screen";
import { qaEnabled, qaBuildSha } from "@/lib/server/qa-chat-trace";

export const metadata: Metadata = { title: "로그인 | 행사비서" };
export const dynamic = "force-dynamic";

export default function LoginPage() {
  return <AuthScreen mode="login" qaCommit={qaEnabled() ? qaBuildSha() ?? "빌드 SHA 미확인" : undefined} />;
}
