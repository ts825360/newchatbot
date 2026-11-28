import { describe, expect, it } from "vitest";
import { buildChatChecklist, chatProposalCandidates, isPreparationStatusChat, isStandaloneHeadcountRead, mergeChatRoster, parseChatRoster, preparationStatusRoute } from "@/lib/chat-tool-candidates";
import { createTransportDraft } from "@/lib/transport";

it.each([
  ["준비는 지금 어디까지 됐어?", "read"],
  ["현재 준비 현황 확인 부탁", "read"],
  ["준비 현황을 체크리스트로 정리해줘", "checklist"],
  ["준비 현황을 알려줘. 참가 신청 양식 초안과 문항 선택 근거도.", "confirm-analysis"],
  ["준비 상황 확인\n그리고 참석 조사 양식과 문항 구성 이유", "confirm-analysis"],
  ["준비 현황 요약 및 다음 달 재정 검토 초안 부탁", "confirm-analysis"],
  ["준비 상황을 봤을 때 무엇을 먼저 하면 좋을까?", null],
] as const)("classifies the complete preparation request: %s", (request, route) => {
  expect(preparationStatusRoute(request)).toBe(route);
});

it("limits the count shortcut to a standalone count request", () => {
  expect(isStandaloneHeadcountRead("우리 총 몇명이 가는거야?")).toBe(true);
  expect(isStandaloneHeadcountRead("우리 총 몇명이 가는거야? 참가 신청 양식과 선택 이유도.")).toBe(false);
});
const scope = { accountId: "one", roomId: "room", conversationId: "talk" };

describe("chat tool candidates", () => {
  it("reads actual progress requests locally without intercepting prompt questions and hypothetical plans", () => {
    for (const text of ["지금까지 진행된 진행도에 대해서 알려줘", "지금 준비 현황 좀 보여줘", "준비는 지금 어디까지 됐어?"]) expect(isPreparationStatusChat(text)).toBe(true);
    for (const text of ["준비 진행도 계산 방법 알려줘", "가상의 행사 준비 상태를 어떻게 설명하는지 알려줘", "준비할 것들을 알려줘"]) expect(isPreparationStatusChat(text)).toBe(false);
  });
  it("opens a stable checklist draft without inferring a relative deadline", () => {
    const text = "준비 항목: 안내문 작성\n담당자: 안내팀\n마감: 내일";
    const draft = buildChatChecklist(scope, { id: "message", text });
    expect(draft).toMatchObject({ title: "안내문 작성", owner: "안내팀", due: "", status: "needsReview" });
    expect(buildChatChecklist(scope, { id: "message", text: text.replace("내일", "2028-02-29") })).toMatchObject({ id: draft.id, due: "2028-02-29" });
  });

  it("takes marked proposals only from server assistant replies and rejects incomplete calendar dates", () => {
    const text = "[준비 제안] 차량 확인\n[일정 제안] 다음 주 | 집합\n[일정 제안] 2027-05-03 | 집합";
    const candidates = chatProposalCandidates([
      { id: "user", sender: "user", time: "", text: "[준비 제안] 이 줄은 사용자 원문이며 미반영\n집합 날짜: 2027-05-03" }, { id: `gemini-${"a".repeat(64)}`, sender: "assistant", time: "", text },
    ]);
    expect(candidates.map(item => [item.kind, item.title, item.date])).toEqual([["checklist", "차량 확인", ""], ["calendar", "집합", "2027-05-03"]]);
    expect(candidates.every(item => text.includes(item.excerpt))).toBe(true);
    expect(chatProposalCandidates([{ id: `gemini-${"a".repeat(64)}`, sender: "assistant", time: "", text }]).map(item => item.kind)).toEqual(["checklist"]);
  });

  it("keeps an existing roster and saved source IDs, and leaves missing travel data unresolved", () => {
    const input = createTransportDraft();
    const rows = parseChatRoster("이름,소속,출발 팀\n가상 참가자,청년부,본대\n가상 참가자2,,");
    const first = mergeChatRoster(input, scope, "msg", rows);
    expect(first.people[0]).toMatchObject({ name: "가상 참가자", department: "청년부", outboundTripId: "main", returnEntry: "미정" });
    expect(first.people[1]).toMatchObject({ department: "미분류", outboundEntry: "미정" });
    expect(mergeChatRoster(first, scope, "msg", rows)).toBe(first);
    expect(mergeChatRoster(first, scope, "another", parseChatRoster("별도 참가자")).people).toHaveLength(3);
    expect(() => parseChatRoster("이름,알수없는열\n나,가")).toThrow();
    expect(() => parseChatRoster("이름,소속\n" + "가상 참가자,청년부\n".repeat(501))).toThrow();
  });
});
