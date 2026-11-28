# 행사비서

행사비서는 수련회·예배·절기 행사를 준비하는 교회 담당자를 위한 웹 서비스입니다. 행사방에서 일정, 준비 항목, 참가·이동 계획, 자료를 관리하고, AI 채팅으로 저장된 준비 상태를 확인하거나 검토할 초안을 만들 수 있습니다.

현재 개발 버전은 `0.2.0-rc.25`입니다. 같은 버전 안에서도 기준선과 QA 빌드의 구현이 다르므로 실행 중인 브랜치와 커밋 SHA를 함께 확인하세요. 운영 데이터, 실제 참가자 정보, API 키는 저장소에 포함하지 않습니다.

## 주요 기능

| 영역 | 할 수 있는 일 |
| --- | --- |
| 행사방 | 검색·필터·즐겨찾기로 행사방을 찾고, 행사별 개인 대화와 준비 작업을 이어갑니다. |
| 일정 | 공동 캘린더에서 행사·회의 일정을 관리하고, 별도 타임테이블에서 행사 당일 시간표를 작성합니다. |
| 행사 준비 | 저장된 일정과 체크리스트를 살펴보고, 진행도를 점검하거나 변경 제안을 검토합니다. 진행도와 체크리스트 완료율은 별개입니다. |
| 참가·이동 | 설문 초안 및 응답 집계, 참가 명단, 차량·숙소 배정을 관리합니다. |
| AI 행사비서 | 권한이 있는 행사 정보를 조회하고, 참가 설문을 만들거나 문항을 일부 수정합니다. 설문은 버전별로 보존되며 내부 저장과 Google Forms 생성·게시 상태를 구분합니다. |
| 환경설정 | 화면·접근성, 알림, 답변 스타일, 개인정보 동의 및 외부 서비스 연결을 관리합니다. |

AI 초안은 확정 기록이 아닙니다. 일정·준비 항목 등 변경 제안은 담당자 승인 후 반영하며, Google Forms 미게시 초안 생성도 별도 승인이 필요합니다. 외부 AI 이용은 계정 동의가 필요하며, 참가자 명단 원문·연락처·개인 메모는 외부 모델에 보내지 않습니다.

## 코드 검토 시작점

`main`은 검토 기준 소스이고, **`codex/handoff-rc25`**는 AI 개선 전 비교 기준선입니다. 이 README의 화면은 **`codex/qa-3025`**의 앱 빌드에서 촬영했습니다. 버전은 [`package.json`](package.json), 변경 내역은 [변경 이력](CHANGELOG.md)에서 확인하세요.

| 찾는 내용 | 경로 |
| --- | --- |
| rc.25 소스와 검증 범위, 데이터 경계, 후속 이슈 | [개발 인수인계](docs/development-handoff.md) |
| 비밀값이 없는 로컬·Docker 환경 설정 예시 | [.env.example](.env.example) · [Docker 설정 예시](config/local.env.example) |
| AI 판단 원칙, 현재 연결 범위, 다음 개선 작업 | [AI 개선 로드맵](docs/assistant-improvement-roadmap.md) |
| 행사 중심 AI 구현과 별도 테스트 서버 | [1차 구현 기록](docs/ai/event-first-phase1.md), [3025 QA 운영 안내](docs/qa-3025.md) |
| 구현·검토할 때 유지할 프로젝트 규칙 | [AGENTS.md](AGENTS.md) |
| 사용자 요구사항 ID, 검증 범위와 다음 작업 | [요구사항 추적](docs/requirements/traceability.md) |
| AI 요청 처리, 도구 조회 및 응답 형식 | [채팅 서버](lib/server/chat.ts), [공통 프롬프트](lib/server/chat-advisor-prompt.ts), [응답 스키마](lib/chat-advisor.ts) |
| 채팅 UI와 제안 승인 | [채팅 화면](components/chat-panel.tsx), [승인 카드](components/chat-work-card.tsx), [제안 반영](lib/proposal-application.ts) |
| 회귀 테스트와 가상 질문 평가 | [테스트](tests), [이전 파일럿 평가](docs/assistant-pilot-evaluation.md) |
| 릴리스와 Docker 운영 예시 | [릴리스 절차](docs/releases.md), [Docker 운영 안내](docs/docker-nas-operations.md) |

## 실행 방법

**로컬 개발:** Node.js 24 이상과 pnpm이 필요합니다. 처음 실행할 때는 비어 있는 로컬 DB에 관리자 계정을 만듭니다.

저장소 루트의 [`.env.example`](.env.example)을 복사하여 로컬 설정 파일을 만듭니다. 기존 `.env.local`이 있다면 덮어쓰지 말고 필요한 항목만 추가하세요.

```powershell
if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
```

macOS/Linux에서는 `cp -n .env.example .env.local`을 사용합니다.

- 기본 기능은 API 키 없이 테스트할 수 있습니다.
- OpenAI 사용 시 `AI_PROVIDER=openai`와 `OPENAI_API_KEY`를 설정하고, 필요하면 지원되는 모델을 지정합니다. 앱에서 외부 AI 이용 동의도 필요합니다.
- Google 연동은 OAuth 클라이언트와 필요한 API 설정이 별도로 필요합니다. 다른 포트에서는 `APP_BASE_URL`, `CHURCH_ALLOWED_ORIGINS`, OAuth 콜백 주소와 Google 등록값을 모두 맞추세요.
- 실제 키와 비밀값은 `.env.local`에만 저장하고 공유하거나 커밋하지 마세요. NAS/Docker 운영 설정은 별도 운영 안내를 따릅니다.

```powershell
pnpm install --frozen-lockfile
pnpm setup:owner
pnpm dev --port 3000
```

브라우저에서 `http://127.0.0.1:3000`을 열고 준비한 계정으로 로그인합니다.
이 주소는 현재 기기에서만 접근할 수 있습니다. 개발 서버를 외부에 공개하지 마세요.

다른 사용자의 계정은 관리자가 발급한 초대코드로 가입합니다. 테스트에는 실제 명단이나 다른 곳에서 쓰는 비밀번호 대신 가상 데이터를 사용하세요.

**Docker:** [Docker 운영 안내](docs/docker-nas-operations.md)를 따르세요. 이 저장소의 별도 로컬 QA 환경은 `127.0.0.1:3025`에서 실행하며, 운영용 `3020`과 SQLite 볼륨·로그인 세션을 공유하지 않습니다. [QA 운영 안내](docs/qa-3025.md)에 실행·업데이트·진단 방법이 있습니다.

**접속 허용 목록:** `CHURCH_ALLOWED_ORIGINS`에는 스킴·호스트·포트가 일치하는 사이트 주소만 쉼표로 구분해 지정합니다. 안정화 Compose는 3020 루프백 주소, QA Compose는 3025 루프백 주소만 기본 허용합니다. NAS에서는 `compose.nas.yaml`을 함께 사용하고 `CHURCH_ALLOWED_ORIGINS=https://events.example.test`의 예시 주소를 실제 HTTPS 도메인으로 바꿉니다. 환경값이 비었거나 잘못된 운영 설정은 요청과 healthcheck를 통과하지 못합니다. 프록시에서 공개 Host를 보존하고 앱 포트는 루프백에 유지하세요. 구체적인 값은 [환경변수 예제](.env.example)를 참고하세요.

`viewRoom` 권한이 있는 계정은 모든 공동 행사방을 열 수 있습니다. 개인 대화, 자료, 수정·삭제 및 관리자 기능은 각 서버 권한 정책에 따릅니다.

**검증:** `pnpm exec tsc --noEmit`, `pnpm exec vitest run tests/`로 검사합니다. 기본 테스트는 외부 AI·Google 계정을 연결하지 않아도 실행할 수 있습니다. 차량 계산용 Python 의존성은 Docker 이미지에 포함됩니다. AI 답변, Google 연동, 신고 메일은 별도 설정이 필요합니다.

## 화면 미리보기

3025 테스트 서버의 합성 수련회에서 앱 빌드 `4540735`를 촬영했습니다. 실명, 로그인 정보, 실제 교회 기록은 포함하지 않았습니다.

### 행사방 목록

가운데에서 행사방을 찾고, 오른쪽에서 오늘의 묵상·행사·전체 진행 현황을 확인합니다. [로그인 화면](docs/screenshots/login.png)

![행사방 목록과 우측 대시보드](docs/screenshots/rooms.png)

### 개인 대화와 설문 초안

설문 버전과 문항 구성 이유를 대화에서 확인합니다. 검토 중인 초안은 아직 Google Forms에 게시된 설문이 아닙니다.

![설문 초안과 구성 근거가 보이는 개인 대화](docs/screenshots/survey-draft.png)

### 준비 현황

공동 일정과 내 체크리스트의 저장된 상태를 펼쳐 볼 수 있습니다. 기록이 없거나 미정인 항목은 확정으로 표시하지 않습니다.

![대화에서 펼친 공동 일정과 준비 항목](docs/screenshots/preparation.png)

### 타임테이블과 환경설정

타임테이블은 공동 캘린더와 별도로 관리합니다. 환경설정은 행사방 목록과 행사방 안에서 같은 화면으로 열립니다.

| 타임테이블 | 화면 및 접근성 |
| --- | --- |
| ![행사 당일 시간표](docs/screenshots/timetable.png) | ![화면 및 접근성 환경설정](docs/screenshots/settings.png) |

[이전 프로토타입 화면](docs/prototypes/screenshots)은 비교용으로 보존합니다.

기능별 기획과 진행 기록은 [Issues](https://github.com/ts825360/newchatbot/issues)에서 확인할 수 있습니다.
