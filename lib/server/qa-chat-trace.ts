import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

type Route = "undetermined" | "request-rejected" | "compound-confirmation" | "consent-required" | "replayed" | "cancel"
  | "survey-read" | "calendar" | "survey" | "timetable" | "headcount" | "venue-route" | "venue-history"
  | "retreat-review" | "preparation-read" | "preparation-checklist" | "nearby" | "advisor" | "compound-advisor";

type Round = {
  model: string; httpStatus: number | null; inputTokens: number | null; outputTokens: number | null;
  cachedInputTokens: number | null; estimatedTextUsd: number | null; elapsedMs: number;
};
type SurveyPatch = { version: number; operation: "add" | "update" | "remove"; field: string | null;
  submittedNumber: number | null; required: boolean | null; optionsChanged: boolean; otherChanged: boolean };
type ToolOutcome = "executed" | "reused" | "not_ready" | "blocked" | "rejected";
type ToolAttempt = { name: string; outcome: ToolOutcome; status?: number };
export type QaToolStop = "duplicate" | "duplicate_read" | "draft_already_staged" | "budget";

type Trace = {
  id: string; startedAt: string; route: Route; httpStatus: number; elapsedMs: number;
  tools: string[]; rounds: Round[]; toolAttempts: ToolAttempt[]; stopReason?: QaToolStop; surveyPatches: SurveyPatch[];
};

const workspace = globalThis as typeof globalThis & { __churchQaChat?: {
  context: AsyncLocalStorage<Trace>; entries: { owner: string; trace: Trace }[];
} };
const limits = { traces: 100, tools: 24 };
const state = () => workspace.__churchQaChat ??= { context: new AsyncLocalStorage<Trace>(), entries: [] };
export const qaEnabled = () => process.env.CHURCH_QA_EVAL === "1";
export const qaBuildSha = () => /^[a-f0-9]{40}$/.test(process.env.CHURCH_BUILD_SHA ?? "") ? process.env.CHURCH_BUILD_SHA! : null;

export async function traceQaChat(owner: string, run: () => Promise<Response>) {
  if (!qaEnabled()) return run();
  const { context, entries } = state();
  const start = performance.now();
  const trace: Trace = { id: randomUUID(), startedAt: new Date().toISOString(), route: "undetermined", httpStatus: 500, elapsedMs: 0,
    tools: [], rounds: [], toolAttempts: [], surveyPatches: [] };
  try {
    const response = await context.run(trace, run);
    trace.httpStatus = response.status;
    if (trace.route === "undetermined" && response.status >= 400) trace.route = "request-rejected";
    response.headers.set("x-qa-chat-trace", trace.id);
    return response;
  } finally {
    trace.elapsedMs = Math.round(performance.now() - start);
    entries.unshift({ owner, trace });
    if (entries.length > limits.traces) entries.length = limits.traces;
  }
}

export function qaChatRoute(route: Route) {
  const trace = workspace.__churchQaChat?.context.getStore();
  if (trace) trace.route = route;
}

const toolNames = new Set(["get_preparation_status", "get_current_event_venue", "create_survey_draft",
  "get_survey_work_status", "get_work_draft", "update_survey_draft", "patch_survey_draft", "web_search"]);
export function qaChatTool(tool: string) {
  const trace = workspace.__churchQaChat?.context.getStore();
  if (trace && trace.tools.length < limits.tools && toolNames.has(tool)) trace.tools.push(tool);
}

export function qaToolAttempt(name: string, outcome: ToolOutcome, status?: number) {
  const trace = workspace.__churchQaChat?.context.getStore();
  if (trace && trace.toolAttempts.length < limits.tools && toolNames.has(name)) trace.toolAttempts.push({ name, outcome, status });
}

export function qaToolStopped(reason: QaToolStop) {
  const trace = workspace.__churchQaChat?.context.getStore();
  if (trace) trace.stopReason = reason;
}

// Accept only normalized built-in question IDs, never model-supplied titles or choices.
export function qaSurveyPatch(patch: SurveyPatch) {
  const trace = workspace.__churchQaChat?.context.getStore();
  if (trace && trace.surveyPatches.length < 12) trace.surveyPatches.push(patch);
}

const count = (value: unknown): number | null => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
const fields = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

export function qaOpenAIRound(model: string) {
  const trace = workspace.__churchQaChat?.context.getStore();
  if (!trace) return;
  const start = performance.now();
  const round: Round = { model: model === "gpt-6-luna" || model === "gpt-6.2-sol" ? model : "unknown",
    httpStatus: null, inputTokens: null, outputTokens: null, cachedInputTokens: null, estimatedTextUsd: null, elapsedMs: 0 };
  trace.rounds.push(round);
  return (status: number | null, response?: unknown) => {
    round.elapsedMs = Math.round(performance.now() - start);
    round.httpStatus = status;
    const body = fields(response);
    const usage = fields(body.usage);
    round.inputTokens = count(usage.input_tokens);
    round.outputTokens = count(usage.output_tokens);
    const cached = count(fields(usage.input_tokens_details).cached_tokens);
    if (cached !== null && round.inputTokens !== null && cached <= round.inputTokens) round.cachedInputTokens = cached;
    if (round.model === "gpt-6-luna" && round.inputTokens !== null && round.outputTokens !== null && round.inputTokens <= 272_000) {
      const discount = round.cachedInputTokens ?? 0;
      round.estimatedTextUsd = ((round.inputTokens - discount) * 0.10 + discount * 0.01 + round.outputTokens * 0.50) / 1_000_000;
    }
    if (Array.isArray(body.output)) for (const item of body.output) {
      if (fields(item).type === "web_search_call" && fields(item).status === "completed") qaChatTool("web_search");
    }
  };
}

export function readQaChatTraces(owner: string) {
  if (!qaEnabled()) return [];
  const sum = (rounds: Round[], key: "inputTokens" | "outputTokens" | "estimatedTextUsd") =>
    rounds.every(round => round[key] !== null) ? rounds.reduce((total, round) => total + (round[key] ?? 0), 0) : null;
  return state().entries.filter(entry => entry.owner === owner).map(({ trace }) => ({
    ...trace, providerCalls: trace.rounds.length,
    inputTokens: sum(trace.rounds, "inputTokens"), outputTokens: sum(trace.rounds, "outputTokens"),
    estimatedTextUsd: sum(trace.rounds, "estimatedTextUsd"),
  }));
}
