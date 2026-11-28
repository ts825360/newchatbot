import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { hasObviousPrivateData } from "../assistant-privacy";
import { classifyContinuation } from "../chat-continuity";
import { defaultSurveyItems, isSurveyDraft, isSurveyWorkId, isSurveyWorkVersion, surveyDraftOutline, surveyTemplateVersion, type SurveyDraft, type SurveyDraftItem } from "../chat-survey-draft";
import type { ConversationScope } from "../conversation-scope";
import type { ChatMessage } from "../types";
import type { ChatTool } from "./chat-openai";
import { requireOwnedConversation } from "./conversation-scope";
import { ApiError } from "./http";
import { object } from "./record-schema";
import { publicSurveyWorkState, surveyWorkState, type SurveyWorkState } from "./chat-survey-work-state";
import { qaSurveyPatch } from "./qa-chat-trace";

const scoped = (s: ConversationScope) => [s.accountId, s.roomId, s.conversationId] as const;
const where = "owner_id=? AND room_id=? AND conversation_id=?";
const unavailable = () => new ApiError(404, "이 대화에서 설문 초안을 찾을 수 없습니다.");
const stale = () => new ApiError(409, "설문 초안이 변경되었습니다. 최신 버전을 확인해 주세요.");
const invalid = (detail = "문항과 변경 내용을 확인해 주세요.") => new ApiError(422, `설문 수정: ${detail}`);
const toolError = () => new ApiError(502, "AI의 작업 도구 입력을 확인하지 못했습니다. 다시 요청해 주세요.");
const result = (s: SurveyDraft | null) => JSON.stringify(s ? { found: true, ...surveyDraftOutline(s) } : { found: false, kind: "survey" });

function findLatest(db: DatabaseSync, scope: ConversationScope, workId: string) {
  const row = db.prepare(`SELECT data_json,version FROM chat_work_versions WHERE ${where} AND work_id=? AND kind='survey' ORDER BY version DESC LIMIT 1`).get(...scoped(scope), workId);
  if (!row) return null;
  const draft: unknown = JSON.parse(String(row.data_json));
  if (!isSurveyDraft(draft) || draft.id !== workId || draft.version !== row.version) throw new ApiError(500, "저장된 설문 버전을 읽을 수 없습니다.");
  return draft;
}

function latestInConversation(db: DatabaseSync, scope: ConversationScope) {
  const row = db.prepare(`SELECT work_id FROM chat_work_versions WHERE ${where} AND kind='survey' ORDER BY rowid DESC LIMIT 1`).get(...scoped(scope));
  return typeof row?.work_id === "string" ? findLatest(db, scope, row.work_id) : null;
}

export function readCurrentSurveyTask(db: DatabaseSync, scope: ConversationScope) {
  requireOwnedConversation(db, scope);
  const draft = latestInConversation(db, scope);
  return draft && surveyWorkState(db, scope, draft);
}

function latest(db: DatabaseSync, scope: ConversationScope, workId: string) {
  const draft = findLatest(db, scope, workId);
  if (!draft) throw unavailable();
  return draft;
}

export function requireSurveyWorkVersion(db: DatabaseSync, scope: ConversationScope, workId: unknown, version: unknown) {
  if (!isSurveyWorkId(workId) || !isSurveyWorkVersion(version)) throw new ApiError(400, "설문 초안 버전을 확인해 주세요.");
  requireOwnedConversation(db, scope);
  const draft = latest(db, scope, workId);
  if (draft.version !== version) throw stale();
  return draft;
}

export function readSurveyWorkVersion(db: DatabaseSync, scope: ConversationScope, workId: unknown, version: unknown) {
  if (!isSurveyWorkId(workId) || !isSurveyWorkVersion(version)) throw new ApiError(400, "설문 초안 버전을 확인해 주세요.");
  requireOwnedConversation(db, scope);
  const row = db.prepare(`SELECT data_json FROM chat_work_versions WHERE ${where} AND work_id=? AND version=? AND kind='survey'`).get(...scoped(scope), workId, version);
  if (!row) throw unavailable();
  const draft: unknown = JSON.parse(String(row.data_json));
  if (!isSurveyDraft(draft) || draft.id !== workId || draft.version !== version) throw new ApiError(500, "저장된 설문 버전을 읽을 수 없습니다.");
  return draft;
}

function newSurvey(db: DatabaseSync, scope: ConversationScope): SurveyDraft {
  const row = db.prepare("SELECT data_json FROM rooms WHERE id=?").get(scope.roomId);
  if (!row) throw unavailable();
  const value: unknown = JSON.parse(String(row.data_json));
  const name = object(value) && typeof value.name === "string" ? value.name.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").trim().slice(0, 80) : "";
  return { id: randomUUID(), version: 1, template: "retreat", templateVersion: surveyTemplateVersion,
    title: `${name && name.isWellFormed() && !hasObviousPrivateData(name) ? name : "행사"} 참가 설문`, description: "", items: defaultSurveyItems() };
}

const patchFields = {
  operation: { type: "string", enum: ["update", "remove", "add"] },
  title: { type: ["string", "null"] }, required: { type: ["boolean", "null"] },
  options: { type: ["array", "null"], items: { type: "string" } }, other: { type: ["boolean", "null"] },
};
const batchFields = { ...patchFields, number: { type: ["integer", "null"] }, field: { type: ["string", "null"] } };

function applySurveyChanges(draft: SurveyDraft, changes: readonly unknown[]): SurveyDraft {
  const questions = draft.items.filter(item => item.kind !== "section");
  const outline = surveyDraftOutline(draft).questions;
  const keys = new Map(outline.flatMap(item => item.key ? [[item.key, item.number] as const] : []));
  const labelKey = (value: string) => value.normalize("NFKC").trim().toLowerCase();
  const titles = new Map(questions.map((item, index) => [labelKey(item.title), index + 1] as const));
  const choices = (values: string[], freeEntry: boolean) => [...values.map(value => ({ value: value.trim() })), ...(freeEntry ? [{ value: "기타", isOther: true as const }] : [])];
  const replacements = new Map<string, SurveyDraftItem | null>();
  const insertions = new Map<number, SurveyDraftItem[]>();
  // Resolve every target against the same snapshot so deleting a question cannot shift another edit.
  for (const patch of changes) {
    if (!object(patch) || Object.keys(patch).length !== Object.keys(batchFields).length
      || Object.keys(patch).some(key => !Object.hasOwn(batchFields, key))) throw toolError();
    const { operation, number, field, title, required, options, other } = patch;
    if (!(field === null || typeof field === "string") || !(number === null || Number.isSafeInteger(number))
      || field === null && number === null
      || operation !== "remove" && operation !== "update" && operation !== "add"
      || !(title === null || typeof title === "string") || !(required === null || typeof required === "boolean")
      || !(options === null || Array.isArray(options) && options.every(option => typeof option === "string")) || !(other === null || typeof other === "boolean")) throw toolError();
    const named = field === null ? undefined : keys.get(field.trim()) ?? titles.get(labelKey(field));
    const index = field === null ? Number(number) : named;
    qaSurveyPatch({ version: draft.version, operation, field: index ? outline[index - 1]?.key ?? null : null,
      submittedNumber: typeof number === "number" ? number : null, required, optionsChanged: options !== null, otherChanged: other !== null });
    if (field !== null && number !== null && named !== number) throw invalid("문항 이름과 번호가 같은 문항을 가리켜야 합니다.");
    if (index === undefined || index < 1 || index > questions.length + 1) throw invalid("지정한 문항을 현재 버전에서 찾지 못했습니다.");
    const target = questions[index - 1];
    if (operation === "add") {
      if (!title || index < 3) throw invalid();
      const base = { id: randomUUID(), title: title.trim(), required: required ?? false };
      const item: SurveyDraftItem = options === null && !other ? { ...base, kind: "text", paragraph: false }
        : { ...base, kind: "choice", options: choices(options ?? [], other ?? false) };
      const at = target ? draft.items.indexOf(target) : draft.items.length;
      insertions.set(at, [...(insertions.get(at) ?? []), item]);
      continue;
    }
    if (!target) throw invalid("지정한 문항을 현재 버전에서 찾지 못했습니다.");
    if (outline[index - 1]?.editable === false) throw invalid("참석 여부·이름·이동 분기에 필요한 고정 문항은 변경할 수 없습니다.");
    if (replacements.has(target.id)) throw invalid("같은 문항의 변경은 하나로 합쳐 주세요.");
    if (operation === "remove") {
      if ([title, required, options, other].some(value => value !== null)) throw invalid();
      replacements.set(target.id, null);
      continue;
    }
    const changed = { ...target, ...(title !== null && { title: title.trim() }), ...(required !== null && { required }) };
    if (changed.kind === "choice" && (options !== null || other !== null)) {
      replacements.set(target.id, { ...changed,
        options: choices(options ?? changed.options.filter(option => !option.isOther).map(option => option.value), other ?? changed.options.some(option => option.isOther)) });
    } else {
      if (changed.kind === "text" && (options !== null || other !== null)) throw invalid();
      replacements.set(target.id, changed);
    }
  }
  const items = draft.items.flatMap((item, index) => {
    const changed = replacements.has(item.id) ? replacements.get(item.id) : item;
    return [...(insertions.get(index) ?? []), ...(changed ? [changed] : [])];
  });
  items.push(...(insertions.get(draft.items.length) ?? []));
  const next = { ...draft, version: draft.version + 1, items };
  if (!isSurveyDraft(next)) throw invalid("변경 후 문항 또는 응답 선택지가 설문 형식과 맞지 않습니다.");
  return next;
}

export function createWorkSession(db: DatabaseSync, scope: ConversationScope, messages: readonly ChatMessage[], user: ChatMessage, recheck: () => void) {
  let write: SurveyDraft | undefined;
  let displayed: SurveyDraft | undefined;
  let readVersion: SurveyDraft | undefined;
  let observed: { draft: SurveyDraft; state: SurveyWorkState } | undefined;
  let observedQuotedVersion = false;
  let displayedQuotedVersion = false;
  let statusRead = false;
  let surveySelected = false;
  let operation: "create" | "show" | "regenerate" | "edit" | undefined;
  const quoted = user.reference?.kind === "reply";
  const refIndex = quoted ? messages.findIndex(item => item.id === user.reference?.messageId) : -1;
  const anchor = quoted ? refIndex < 0 ? undefined : messages[refIndex + (messages[refIndex].sender === "user" ? 1 : 0)]
    : classifyContinuation(user.text) === "new" ? undefined
      : messages.slice(messages.findLastIndex(item => item.sender === "assistant" && item.actions?.includes("context-cancelled")
        || item.sender === "user" && classifyContinuation(item.text) === "new") + 1)
        .findLast(item => item.sender === "assistant" && (item.workProposal || item.nearbyTask));
  const previousSurvey = anchor?.workProposal?.kind === "survey" ? anchor.workProposal : undefined;
  let legacy: SurveyDraft | undefined;
  const assertQuotedVersion = (draft: SurveyDraft) => {
    if (refIndex >= 0 && (previousSurvey?.draft?.version ?? 1) !== draft.version) throw stale();
  };
  const selected = () => {
    if (previousSurvey?.draft) return latest(db, scope, previousSurvey.draft.id);
    if (!previousSurvey || !anchor) return surveySelected && !quoted ? latestInConversation(db, scope) : null;
    // Title-only cards had no stored items; adopt the same default preview on first use.
    if (!legacy) {
      const hash = createHash("sha256").update(JSON.stringify([...scoped(scope), anchor.id])).digest("hex");
      legacy = { ...newSurvey(db, scope), id: `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`, title: previousSurvey.title };
    }
    return findLatest(db, scope, legacy.id) ?? legacy;
  };
  const show = (current: SurveyDraft) => {
    if (write) return;
    if (legacy === current) { stage(current, "show"); return; }
    displayed = current;
    operation = "show";
  };
  const quotedSnapshot = () => previousSurvey?.draft && quoted
    ? readSurveyWorkVersion(db, scope, previousSurvey.draft.id, previousSurvey.draft.version) : null;
  const observe = (current: SurveyDraft | null, historical: boolean) => {
    statusRead = true;
    if (!current || legacy === current) return null;
    observedQuotedVersion = historical;
    observed = { draft: current, state: surveyWorkState(db, scope, current) };
    return observed.state;
  };
  const status = () => {
    surveySelected = true;
    const snapshot = quotedSnapshot();
    return observe(snapshot ?? selected(), !!snapshot);
  };
  const stage = (draft: SurveyDraft, action: NonNullable<typeof operation>) => {
    if (write || !isSurveyDraft(draft)) throw invalid();
    write = displayed = draft;
    operation = action;
    return result(draft);
  };
  const tool = (name: string, description: string, properties: Record<string, object>, run: (args: Record<string, unknown>) => string, policy?: ChatTool["policy"]): ChatTool => ({
    definition: { type: "function", name, description, strict: true, parameters: { type: "object", properties, required: Object.keys(properties), additionalProperties: false } },
    policy,
    run(args) {
      recheck();
      if (!object(args) || Object.keys(args).length !== Object.keys(properties).length || Object.keys(args).some(key => !Object.hasOwn(properties, key))) throw toolError();
      return run(args);
    },
  });
  const create = () => stage(newSurvey(db, scope), "create");
  const edit = (version: unknown, changes: readonly unknown[]) => {
    if (!readVersion) throw invalid();
    if (quoted && selected()?.version !== readVersion.version) throw stale();
    assertQuotedVersion(readVersion);
    if (version !== readVersion.version || selected()?.version !== version) throw stale();
    const next = applySurveyChanges(readVersion, changes);
    if (!isDeepStrictEqual(readVersion.items, next.items)) return stage(next, "edit");
    show(readVersion);
    observe(readVersion, quoted);
    return result(readVersion);
  };
  const editPolicy = { requires: ["get_work_draft"], effect: () => "draft" as const };
  const draftContextKey = () => write ? "staged" : surveySelected ? "explicit" : "implicit";
  const stagedOutline = (draft: SurveyDraft) => JSON.stringify({ found: true, ...surveyDraftOutline(draft), status: "staged_for_review" });
  const tools: ChatTool[] = [
    tool("create_survey_draft", "현재 행사의 기본 참가 신청·참석 조사 양식 복사본을 새로 만듭니다. 참가 신청, 참석 여부 수집 의도를 표현에 상관없이 판단하세요. 새 작업일 때만 호출합니다. Google에 생성하거나 게시하지 않습니다.", {}, () => create(), { effect: () => "draft" }),
    tool("get_survey_work_status", "이 개인 대화의 이전 참가 설문을 명시적으로 참조하거나 진행 상태를 확인할 때만 사용합니다. 최신 버전의 조건과 검토·Google 미게시 생성 기록을 확인합니다. 결과의 게시·응답 상태는 미확인입니다. 다른 작업 이후 특정 설문을 다시 조회·수정할 때 이 도구로 대상을 먼저 선택하세요.", {}, () => {
      if (write) return stagedOutline(write);
      const state = status();
      return JSON.stringify(state ? publicSurveyWorkState(state) : { found: false, kind: "survey" });
    }, { stateKey: () => write ? "staged" : "saved" }),
    tool("get_work_draft", "현재 대화에서 답장한 초안 또는 직전 작업을 조회합니다. 문항 번호 확인은 read, 기존안 재표시는 show, 기존 조건 그대로 새 검토 버전을 만드는 재생성은 regenerate를 사용합니다.",
      { mode: { type: "string", enum: ["read", "show", "regenerate"] } }, ({ mode }) => {
        if (mode !== "read" && mode !== "show" && mode !== "regenerate") throw toolError();
        if (write) return stagedOutline(write);
        const snapshot = mode !== "regenerate" && quotedSnapshot();
        const current = snapshot || selected();
        if (!current) return result(null);
        if (mode === "read") readVersion = current;
        if (mode === "regenerate") {
          assertQuotedVersion(current);
          return stage({ ...current, version: current.version + 1 }, "regenerate");
        }
        if (mode === "show") {
          show(current);
          displayedQuotedVersion = !!snapshot;
          if (!write) observe(current, !!snapshot);
        }
        return result(current);
      }, { effect: args => args.mode === "regenerate" ? "draft" : "read",
        satisfies: args => args.mode === "read" && readVersion !== undefined, stateKey: draftContextKey }),
    tool("update_survey_draft", "get_work_draft(mode=read)의 버전과 번호로 한 문항을 수정합니다. null 필드는 보존합니다. 의미로 지정하거나 여러 문항을 바꿀 때는 patch_survey_draft를 사용하세요.", {
      version: { type: "integer" }, number: { type: "integer" }, ...patchFields,
    }, ({ version, ...patch }) => edit(version, [{ ...patch, field: null }]), editPolicy),
    tool("patch_survey_draft", "get_work_draft(mode=read)의 같은 버전에서 1~6개 문항을 한 번에 수정합니다. field에는 질문의 key를 우선 쓰고, 번호로만 지정하는 경우 field는 null입니다. 둘 다 있으면 같은 문항이어야 합니다. 필수 여부만 수정할 때는 required만 바꾸고 title, options, other는 null로 보존합니다. add는 지정 문항 앞에 추가합니다. editable=false 문항과 분기는 변경하지 않습니다.", {
      version: { type: "integer" },
      changes: { type: "array", items: { type: "object", properties: batchFields, required: Object.keys(batchFields), additionalProperties: false } },
    }, ({ version, changes }) => {
      if (!Array.isArray(changes) || !changes.length || changes.length > 6) throw toolError();
      return edit(version, changes);
    }, editPolicy),
  ];
  return {
    tools,
    hasPrevious: Boolean(previousSurvey),
    createLocal: create,
    localRead(mode: "show" | "status") {
      requireOwnedConversation(db, scope);
      const state = status();
      if (mode === "show") {
        const snapshot = quotedSnapshot();
        const draft = snapshot ?? selected();
        if (draft) show(draft);
        displayedQuotedVersion = !!snapshot;
      }
      return state;
    },
    observedStatus: () => statusRead ? observed?.state ?? null : undefined,
    pending: () => displayed && operation ? { draft: displayed, operation } : undefined,
    commit(sourceMessageId: string) {
      if (observed) {
        const current = observedQuotedVersion ? readSurveyWorkVersion(db, scope, observed.draft.id, observed.draft.version) : latest(db, scope, observed.draft.id);
        if (!isDeepStrictEqual(surveyWorkState(db, scope, current), observed.state)) throw stale();
      }
      if (readVersion && !quoted && legacy !== readVersion && latest(db, scope, readVersion.id).version !== readVersion.version) throw stale();
      if (!displayed) return;
      if (!write) {
        if (displayedQuotedVersion) readSurveyWorkVersion(db, scope, displayed.id, displayed.version);
        else if (latest(db, scope, displayed.id).version !== displayed.version) throw stale();
        return;
      }
      const current = findLatest(db, scope, write.id);
      const save = (draft: SurveyDraft, messageId: string) => db.prepare(`INSERT INTO chat_work_versions(owner_id,room_id,conversation_id,work_id,version,kind,source_message_id,data_json,created_at)
        VALUES(?,?,?,?,?,'survey',?,?,?)`).run(...scoped(scope), draft.id, draft.version, messageId, JSON.stringify(draft), new Date().toISOString());
      if (!current && legacy?.id === write.id && write.version === 2 && anchor && isSurveyDraft(legacy)) save(legacy, anchor.id);
      else if ((current?.version ?? 0) + 1 !== write.version) throw stale();
      save(write, sourceMessageId);
    },
  };
}
