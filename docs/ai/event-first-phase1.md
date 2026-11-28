# Event-first: phase 1

Base: `93a16c3`. This slice covers preparation evidence and the existing attendance/registration survey template. A private survey draft is not a shared record, an approved draft, a published form, or a response collection.

| Existing boundary | Phase 1 behavior |
| --- | --- |
| Chat endpoint and history revisions | The authenticated account/room/conversation and saved user turn bind all reads. One transaction validates the history revision and saves the draft version and assistant reply. A completed message replay writes nothing again. |
| Local routing and model tools | Existing direct commands remain local. A recognized request to display a survey or check its status also works without external consent. Ambiguous or compound requests already routed to AI can select preparation/read/draft tools in the same bounded tool loop; no additional classifier call was introduced. |
| Work versions and Forms approval | The existing immutable draft and exact version are the source of truth for questions, conditions, and artifact ID. The draft's source-message ID and recorded time stay server-side. Status projects the approval ledger for that exact version: review pending, creation outcome unknown, form created but questions unconfirmed, or unpublished draft created. That ledger does not establish the current publication state. No new database or migration. |
| Scope and data minimization | Shared-calendar aggregates and the user's private planning facts remain separate. Survey tools return scoped version, phase, finite status fields, and the allowlisted question outline; no custom draft labels, Forms IDs, account IDs, or previous answer text are forwarded by these tools. Recheck session/permissions, consent, history, and observed evidence before save. |
| Response and UI | Legacy v1 chat/plan replies and stored records remain readable. V2 adds a numbered display list, bounded separately from the four plan rows and four approval proposals. The server attaches the typed survey work card, and no model-supplied artifact ID or display text is executed. The old prompt-only runner still targets the v1 schema. |

## Boundaries and follow-up

- Scope is the existing account/room/conversation and role checks, not a new per-room membership ACL. No cross-conversation or cross-account memory is introduced. Cancelling ends implicit draft selection but does not delete saved work. Quoted versions can be redisplayed but edits based on a superseded version are rejected.
- The fixed template, its protected branches, and single-question edits are unchanged. Free-form surveys and multi-artifact transactional workflows remain out of scope. An existing status-only local route is not forwarded externally to solve a mixed request.
- The existing Forms ledger preserves remote-write deduplication. Its historical counts and the active draft's exact-version status are different measures. No Google publication or remote-state check occurs in chat.
- The current per-process pending lock and transactional optimistic revision protect writes; they do not guarantee one inference call across worker processes. Actual model interpretation, real Forms behavior, release deployment and further adaptive blocks are not verified by the offline tests.

## Verification

- TypeScript passed. Vitest: 1,068 passed, two opt-in live tests skipped. The mocked provider and isolated SQLite exercised the preparation-to-survey flow, scope isolation, consent revocation, quote conflicts, duplicate request handling, and existing approvals.
- Chrome with an isolated synthetic database at 1440x900 and 390x844 preserved the legacy plan, ten-item list, and survey version on reload. The desktop chat composer also submitted a local survey status request without external-AI consent. No OpenAI or Google Forms API calls.

## Phase 1 follow-up

- A turn may use up to five sequential tool steps and six provider requests, including one final response. The adapter checks prerequisites, suppresses equivalent calls in the same work state even if their JSON key order or call ID changes, and allows at most one draft action. A duplicate, a second draft or the step budget closes tool selection and asks for a final answer from the evidence already returned. Network errors, malformed replies and timeouts are not retried. The original 45-second turn deadline remains.
- Plain answers and the existing prompt-only evaluation default to 1,200 output tokens. Only the live chat adapter opts in to a 1,800-token cap after at least two successful tool steps indicate a more involved turn. The parser's field, list and proposal limits still apply independently; larger limits do not turn incomplete or invalid responses into completed work.
- One survey revision can include 1-6 operations against the same read version. The model maps meaning to allowlisted template keys (for example, lodging) or uses the original question number. The server rejects stale versions, conflicting edits to the same question, and changes that break protected branches. A rejected batch saves no revision. Private custom labels remain unavailable to the model and custom questions still require their ordinal.
- Model explanations and rationale now survive survey creation or lookup. The message stores a separate server-validated work result and the existing approval card. The server status appears before the advisory content and is copied separately. Only an existing manual approval can create a Google Forms draft; displayed status is not evidence of current publication.
- The preparation/headcount fast paths handle only complete, supported local requests. A recognized subject with extra or ambiguous clauses keeps the whole turn for explicit analysis instead of returning a partial local answer. This also covers elliptical requests without a second command verb and status/checklist requests with another deliverable attached. The client submits to the local server first; external analysis requires both per-turn confirmation and current account consent. The standalone preparation-checklist shortcut, calendar/timetable commands, venue and other specialized routes remain available.
- Prompt review should compare natural paraphrases, simultaneous edit and explanation requests, models that repeat or skip tools, and ten-item list detail at the unchanged single-turn budget. Track actual tool rounds, input/output tokens, incomplete responses and approval correctness with user-approved runs only. Mocked behavior is not a quality or cost measurement.

## Compound status regression

The running rc.25 Docker image at port 3020 did not contain the compound confirmation route. The same image with an isolated SQLite fixture, disabled provider, and no network reproduced the status-only reply. The c3b3f2e source recognized the original request but could still eat additional tasks phrased as fragments or appended to the checklist shortcut. The local route now accepts only covered read intents and presentation options; lack of a saved roster or checklist is displayed as missing evidence, not proof of zero attendance or incomplete preparation.
