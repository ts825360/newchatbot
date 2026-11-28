"use client";

import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import type { readQaChatTraces } from "@/lib/server/qa-chat-trace";

type Trace = ReturnType<typeof readQaChatTraces>[number];
const value = (n: number | null) => n === null ? "미측정" : n.toLocaleString("ko-KR");
const cost = (n: number | null) => n === null ? "미측정" : "$" + n.toFixed(8);

export function QaChatDiagnostics({ sha }: { sha: string | null }) {
  const [traces, setTraces] = useState<Trace[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/dev/chat-diagnostics", { signal: controller.signal, cache: "no-store" }).then(async response => {
      if (!response.ok) {
        setTraces([]);
        setError(response.status === 401 ? "로그인 후 다시 열어 주세요." : "테스트 관리자 권한 또는 진단 설정을 확인하세요.");
        return;
      }
      setTraces((await response.json()).traces);
      setError("");
    }).catch(() => {
      if (!controller.signal.aborted) setError("진단 정보를 불러오지 못했습니다.");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [revision]);

  return <main className="mx-auto grid max-w-6xl gap-5 px-4 py-6">
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
      <div><h1 className="text-xl font-bold">AI 요청 진단</h1><p className="break-all text-sm text-muted-foreground">실행 커밋 · <code>{sha ?? "미확인"}</code></p></div>
      <div className="flex items-center gap-4 text-sm">
        <a href="/workspace" className="underline">행사방</a>
        <button type="button" disabled={loading} onClick={() => { setLoading(true); setRevision(n => n + 1); }}
          className="inline-flex min-h-9 items-center gap-2 rounded-md border border-border px-3"><RefreshCw size={16} aria-hidden="true" /> 새로고침</button>
      </div>
    </header>
    {error ? <p role="alert">{error} <a className="underline" href="/login">로그인</a></p>
      : <section aria-label="최근 요청" className="overflow-auto">
        {!traces.length ? <p role="status">{loading ? "불러오는 중" : "기록된 요청이 없습니다."}</p> :
          <table className="w-full border-collapse text-left text-sm">
            <thead><tr className="border-b border-border">
              {["시각 · HTTP", "경로", "모델 호출", "도구", "입력 / 출력", "예상 텍스트 비용", "소요"].map(label => <th key={label} scope="col" className="p-2">{label}</th>)}
            </tr></thead>
            <tbody>{traces.map(trace => <tr key={trace.id} className="border-b border-border align-top">
              <td className="p-2">{new Date(trace.startedAt).toLocaleTimeString("ko-KR")} · {trace.httpStatus}</td>
              <td className="p-2"><code>{trace.route}</code></td>
              <td className="p-2">{trace.providerCalls ? <details><summary>{trace.providerCalls}회</summary>
                <ul className="mt-2 grid gap-1">{trace.rounds.map((round, i) => <li key={i}>{round.model} · {round.httpStatus ?? "연결 실패"} · {value(round.inputTokens)} / {value(round.outputTokens)} · {round.elapsedMs}ms</li>)}</ul>
              </details> : "미호출"}</td>
              <td className="p-2">{trace.toolAttempts.length || trace.tools.length ? <details>
                <summary>시도 {trace.toolAttempts.length}회 · 실행 {trace.tools.length}회</summary>
                {trace.stopReason && <p>종료: <code>{trace.stopReason}</code></p>}
                <ul>{trace.toolAttempts.map(({ name, outcome, status }, i) => <li key={i}><code>{name}</code> · {outcome}{status ? ` (${status})` : ""}</li>)}</ul>
                {trace.tools.includes("web_search") && <p><code>web_search</code> · 완료</p>}
                {!!trace.surveyPatches.length && <ul className="mt-2">{trace.surveyPatches.map((patch, i) => <li key={i}>
                  V{patch.version} · {patch.operation} · {patch.field ?? "대상 미확인"} · 번호 {patch.submittedNumber ?? "없음"} · 필수 {patch.required === null ? "유지" : patch.required ? "예" : "아니요"}
                  {patch.optionsChanged && " · 보기 수정"}{patch.otherChanged && " · 기타 수정"}
                </li>)}</ul>}
              </details> : "없음"}</td>
              <td className="p-2">{value(trace.inputTokens)} / {value(trace.outputTokens)}</td>
              <td className="p-2">{cost(trace.estimatedTextUsd)}</td>
              <td className="p-2">{trace.elapsedMs}ms</td>
            </tr>)}</tbody>
          </table>}
        <p className="mt-3 text-xs text-muted-foreground">최근 100건 · 텍스트 비용은 Luna 표준 단가 추정치이며 웹 검색 수수료는 제외합니다. 서버를 재시작하면 진단 기록만 지워집니다.</p>
      </section>}
  </main>;
}
