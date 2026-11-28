# 행사비서 NAS 최초 외부 배포 보안 감사

- 감사일: 2026-11-29 (한국 시각)
- 비교 기준: GitHub `main`의 `bf8cd93be2c7eb992c7c7dc9e92a6c0ef4972dd4` (앱 버전 `0.2.0-rc.25`)
- 코드 수정·재검사 대상: `codex/nas-security-audit`의 `9337d9da3e647035ce79c2e18fe97a36bfac9a9c`
- 판단: **인터넷 직접 공개 보류.** 실제 NAS에서 역방향 프록시의 호스트·TLS·접근 경계를 확인한 후 다시 판단한다.
- 아래 표는 1차 감사 당시 기준이다. 확정된 행사방 정책과 이후 수정 사항은 [후속 검증](#후속-검증)을 우선한다.

감사 대상 Docker 앱은 호스트 포트를 열지 않았고, 격리된 내부 네트워크와 임시 `/data`만 사용했다. 사용자 간 권한 테스트는 가상 계정과 가상 행사로 만든 별도 SQLite DB에서 실행했다. 기존 3020·3025, 그 볼륨, 실제 NAS, GitHub `main`은 변경하지 않았다. Google·OpenAI·메일 연동의 실제 키는 감사 컨테이너에 전달하지 않았다. 모의 API 테스트 및 수동 탐지만 수행했다.

## 기존 구현과 경계

| 점검 | 판정 | 코드 근거와 검증 한계 |
| --- | --- | --- |
| 인증·세션 | 구현 완료 | [auth.ts](../../lib/server/auth.ts)의 `sessionCookie` 및 `requireUser`: 서버가 발행한 토큰의 해시를 저장한다. TTL은 최대 12시간이며 계정 만료보다 길 수 없다. `HttpOnly`, `SameSite=Lax`, 프로덕션 `Secure`와 비밀번호 변경·정지 시 세션 무효화가 있다. NAS에서 TLS 종단 뒤 브라우저 쿠키 발급·삭제는 별도 검증한다. |
| 비밀번호 | 구현 완료 | [password.ts](../../lib/server/password.ts): PBKDF2-SHA256 600,000회, 무작위 32바이트 salt, 상수 시간 비교. [bootstrap-admin.mjs](../../scripts/bootstrap-admin.mjs)는 기존 소유자 교체를 금지한다. 배포 이미지는 production으로만 실행한다. |
| 인증 요청 제한 | 부분 구현 | [auth.ts](../../lib/server/auth.ts)의 `takeRateLimit`: SQLite에 로그인 전역 100회/분 및 계정당 10회/분, 공개 초대 10회/분, 비밀번호 변경 5회/분을 적용한다. 클라이언트가 보낸 전달 헤더를 신뢰하지 않는다. NAS의 신뢰 가능한 프록시 단위 제한과 인증 이벤트 운영 모니터링은 별도다. |
| 관리자 권한 | 구현 완료 | [auth.ts](../../lib/server/auth.ts)의 `requirePermission`과 관리 API는 제1관리자/관리자 등급 및 권한을 서버에서 검사한다. 역할 이름만 믿지 않는다. |
| 행사방 접근 제어 | 부분 구현 | [records.ts](../../lib/server/records.ts)의 `readCatalog`, `readSnapshot`은 서비스 권한 `viewRoom`을 적용한다. **행사방별 초대/구성원 ACL은 미구현**이며 방문자 집계는 접근 권한을 결정하지 않는다. 초대받은 사용자 사이에서도 행사방·공동 일정을 나눠야 하는 배포에는 현재 구조가 맞지 않는다. |
| IDOR·읽기 권한 | 부분 구현 → 해당 결함 수정 | 개인 대화·설문 버전·파일은 계정/행사/대화 스코프로 조회한다. [conversation-scope.ts](../../lib/server/conversation-scope.ts), [chat-work-store.ts](../../lib/server/chat-work-store.ts), [files.ts](../../lib/server/files.ts). 공동 일정 조회에서 `viewCalendar` 누락을 수정했으며, 행사 단위 ACL 미구현과는 별개다. |
| CSRF | 부분 구현 | [http.ts](../../lib/server/http.ts)의 `assertSameOrigin`은 교차 사이트 Fetch Metadata와 Origin의 호스트 불일치를 거부한다. 헤더가 없는 비브라우저 요청도 허용하는 계약이며 고정 원본 허용 목록을 대신하지 않는다. OAuth는 state와 세션을 연결한다. 프록시의 Host 설정 확인이 필요하다. |
| CORS | 구현 완료 (앱 기본 정책), NAS는 검증 필요 | 앱 API에 임의 원본의 읽기를 허용하는 전역 CORS 설정이 없다. NAS 프록시·게이트웨이가 응답을 확장하지 않는지 확인한다. |
| XSS·SQL Injection | 부분 구현 | 검토한 UI는 React 텍스트 렌더링을 사용하고 다운로드에는 별도 격리 정책이 있다. [database.ts](../../lib/server/database.ts), [records.ts](../../lib/server/records.ts), [files.ts](../../lib/server/files.ts)의 조회는 바인딩 매개변수를 사용한다. 스크립트까지 제한하는 전체 CSP 또는 모든 문자열 렌더링/SQL 경로의 완전한 검증을 의미하지 않는다. |
| 파일 업로드·다운로드 | 부분 구현 | [files.ts](../../lib/server/files.ts), [파일 API](../../app/api/files/%5BroomId%5D/%5BdocumentId%5D/route.ts), [document-files.ts](../../lib/document-files.ts): 소유권, 업로드 권한, 확장자 허용 목록, 파일당 5 MiB 및 저장량 제한, 첨부 다운로드와 `nosniff`·sandbox CSP를 적용한다. 파일 형식 허용과 악성 파일 검사는 별개다. 비신뢰 업로더를 허용하기 전 미리보기와 악성 파일 정책을 별도로 검토한다. |
| Host·DNS Rebinding | 미구현 (앱 수준 Host 허용 목록), NAS 검증 필요 | 현재 Origin 확인은 요청의 Host와 비교한다. 전체 요청을 승인된 정규 호스트로 제한하는 별도 미들웨어가 없으며, HTTP 기본 가상 호스트의 응답 여부를 테스트하지 않았다. 앱 포트 직접 접근을 차단하고 NAS/앞단에서 정확한 도메인만 허용해야 한다. |
| HTTP 보안 헤더 | 부분 구현 → 기본 정책 추가 | JSON에 `no-store`와 `nosniff`, 파일 다운로드에 sandbox CSP가 기존에 있었다. [next.config.mjs](../../next.config.mjs)에 프레임 차단, MIME 검사, Referrer·Permissions 정책과 앱 페이지용 좁은 CSP를 추가했다. 전체 script CSP나 NAS의 HSTS를 대신하지 않는다. |
| AI 제한·개인정보 | 부분 구현 | [chat.ts](../../lib/server/chat.ts), [chat-openai.ts](../../lib/server/chat-openai.ts), [assistant-privacy.ts](../../lib/assistant-privacy.ts): 계정 동의, 스코프·도구 허용 목록, 동시 호출 4개/프로세스, 도구 5단계, 시한·출력 한도 및 `store:false`. 자유문 개인정보 탐지는 정규식만으로 완전하지 않으며 계정별 누적 비용 한도는 없다. 개인 명단 원문을 도구 결과로 제공하지 않는다. |
| Docker·영구 저장소 | 부분 구현 | [Dockerfile](../../Dockerfile), [compose.yaml](../../compose.yaml): 비루트 `node`, capability 제거, `no-new-privileges`, 제한된 CPU/RAM, 기본 루프백 포트, 영구 `/data` 볼륨. 실제 NAS의 볼륨 ACL·백업 암호화·복구, HTTPS, 아키텍처 및 외부 네트워크 경로는 아직 검증하지 않았다. |

## 위험 분류와 수정

| 등급 | 항목 | 판정 및 조치 |
| --- | --- | --- |
| Critical | 배포 기준 이미지의 Next.js 의존성 | 실제 설치 버전 `16.2.12`가 [Vercel 이미지 최적화 권고](https://github.com/vercel/next.js/security/advisories/GHSA-2464-fhr4-w9xw) 및 [AVIF 권고](https://github.com/vercel/next.js/security/advisories/GHSA-2xp9-vwfh-vxw4)의 영향을 받는 버전이다. 이 앱에서 공격이 성공했다고 판단한 것은 아니다. Next.js를 `16.4.6`으로만 지정 업데이트하고 제품이 쓰지 않는 이미지 최적화를 비활성화했다. |
| High (배포 정책에 따라) | 사용자별 공동 행사방 격리 없음 | 서비스 가입 여부와 행사방 가입 여부를 구분해야 하는 운영에는 공개 차단 사유다. 실제 코드의 범위 확인이며 관리자 우회나 개인 대화 노출 발견과는 다르다. 기존 동작을 바꾸는 ACL 수정은 보류했다. 정책을 확정하거나 신뢰할 수 있는 동일 운영진 그룹에만 VPN/접근 게이트를 열어야 한다. |
| Medium | 공동 일정 읽기 권한 검사 누락 | 가상 권한 조합에서 `viewCalendar` 없이도 일정 레코드가 응답 대상에 포함됨을 회귀 테스트로 확인했다. `readSnapshot`에서 명시적으로 제한했다. |
| Medium | 브라우저 기본 보안 헤더 누락 | ZAP Baseline의 프레이밍·MIME 검사 경고와 설정 검토로 확인했다. 공통 헤더와 페이지용 좁은 CSP를 추가했으며 첨부 파일 CSP는 보존했다. |
| Medium (배포 조건 확인) | 고정 Host·TLS·인증 제한 운영 | 앱 Origin 비교만으로는 승인된 호스트를 강제하지 않는다. NAS에서 정규 도메인, 기본 호스트 거절, 백엔드 포트 차단을 확인하기 전 WAN 공개를 보류한다. 인증 및 AI의 사용자별 예산 제한도 별도 작업이다. |
| Low | Google 암호화 레코드 계약 | Semgrep이 AES-GCM의 태그 길이 미명시를 표시했다. 기존에 쓰인 저장 태그도 16바이트였고 이번에 암복호화 양쪽의 길이와 레코드 형식을 명시했다. 실제 OAuth 없이 호환성을 테스트했다. |
| Informational | 비밀 탐지 및 이미지 설정 경고 | Gitleaks의 `generic-api-key`는 `scripts/run-qa-3025.mjs`에서 가상 DB 준비 여부를 확인하는 고정 SQLite 메타 키다. 코드 검토로 비밀이 아님을 확인했다. Trivy의 Dockerfile 건강 검사 경고는 이미지 단독 실행 기준이고 배포 Compose에는 healthcheck가 있다. |

Trivy는 Debian 이미지의 `libsqlite3-0`·`zlib1g`에서도 도구 기준 Critical 항목을 보고했다. [Debian SQLite](https://security-tracker.debian.org/tracker/CVE-2025-7458), [Debian zlib](https://security-tracker.debian.org/tracker/CVE-2023-45853)의 설명상 각각 임의 SQL 실행 및 MiniZip 경로가 전제된다. 앱이 사용하는 Node 내장 SQLite는 런타임에서 `3.54.1`로 확인됐고, 별도 `libminizip1` 패키지는 설치되어 있지 않았다. 이 근거는 OS 패키지 경고를 무시할 이유가 아니며 실제 도달 가능성은 미검증이다. NAS 공개 전에 패치된 베이스 이미지 후보로 Node·차량 계산·볼륨 복구를 검증하고 스캔을 다시 실행한다. 배포판은 이 작업에서 임의로 바꾸지 않았다. 이미지 안의 npm 도구 및 Python 가상환경의 pip/setuptools 권고도 남아 있으므로, 런타임에 필요 없는 빌드 도구 제거를 그때 검토한다.

## 검증 범위와 반복 실행

| 도구 | 버전 | 범위 |
| --- | --- | --- |
| Semgrep CE | 1.187.0 | Git 추적 소스, OWASP 및 JavaScript 규칙, 테스트 제외, 텔레메트리 비활성화 |
| Gitleaks | 8.30.1 | Git에서 내보낸 현재 추적 소스와 로컬에 보이는 refs의 Git 이력, 결과 마스킹 |
| Trivy | 0.76.2 | Git 추적 설정, 배포용 Docker 이미지의 OS·Node·Python 패키지와 비밀 |
| OSV-Scanner | 2.7.1 | `pnpm-lock.yaml` 및 `requirements-transport.txt`, 패키지 버전 기준 |
| OWASP ZAP | 2.17.0 | Docker 내부망의 비인증 Baseline(수동 탐지), 브라우저 로그인 뒤 페이지나 실제 NAS는 포함하지 않음 |

### 수정 전후 실측

| 검사 | 이전 (`bf8cd93`) | 수정 후 (`9337d9d`) |
| --- | --- | --- |
| Semgrep | 288개 대상, GCM 경고 1건 | 289개 대상, 탐지 0건. 두 검사 모두 Dockerfile 일부 파싱 경고 1건으로, 설정은 Trivy·Compose로 별도 확인 |
| Gitleaks | 현재 소스 1건, Git 이력 2건 | 동일. 모두 고정 합성 DB 메타 키여서 오탐으로 판정. 추적되지 않은 비밀 파일과 원격 미수집 refs는 검사하지 않음 |
| OSV-Scanner | 패키지·권고 조합 33건, 그중 Next.js 16건 | 10건, Next.js 0건. Vite·Vitest와 해당 잠금 파일의 전이 패키지 권고가 남음 |
| Trivy 이미지 | Debian 501, Node 38(도구 기준 Critical 5), Python 11 | Debian 501(도구 기준 Critical 2), Node 19(Critical 0), Python 11. 이미지 비밀 탐지 0건 |
| Trivy 설정·Compose | Dockerfile healthcheck 경고 1건 | 동일. 별도 Compose 설정 해석 성공, 배포용 Compose에 healthcheck 존재 |
| OWASP ZAP | 비인증 스캔에서 프레임 차단 및 MIME 헤더 누락, 기술 헤더 노출 경고 | 해당 경고는 사라짐. 스크립트·스타일을 통제하지 않는 페이지 CSP와 CSP를 적용하지 않은 일부 응답 경고는 남음. 인증 뒤 기능의 XSS 검증을 의미하지 않음 |

격리 이미지에서 `/login` 및 `/workspace`의 프레임 차단·MIME 검사·Referrer 정책·페이지 CSP를 확인했다. `/_next/image`는 일반 요청에 404를 반환했으며, 응답에서 `X-Powered-By`가 제거됐다. 최종 후보 이미지의 digest는 `sha256:8d742a39a5528bc0d4df448cd6828b868a6391ef34cf0c03b083c0c28928723c`이며 재빌드하면 공급자 이미지와 DB 시점에 따라 달라질 수 있다.

TypeScript와 Docker 프로덕션 빌드가 통과했다. 범위를 실제 `tests`로 고정한 Vitest 전체 실행은 **1,106건 통과, 실제 API 승인용 2건 건너뜀**이다. 가상 계정·행사로 아래 경계를 포함해 확인했다.

- [server-auth.test.ts](../../tests/server-auth.test.ts): 초대 권한과 관리자 등급, 인증 제한, 세션·계정 변경.
- [server-records.test.ts](../../tests/server-records.test.ts): 타 계정의 개인 대화와 준비 기록을 조회하지 못함, `viewRoom` 없는 사용자의 서버 거부 및 `viewCalendar` 없는 사용자의 일정 제외. `viewRoom` 있는 사용자의 공동 행사방 간 격리가 된다는 의미는 아님.
- [server-chat.test.ts](../../tests/server-chat.test.ts), [server-files-route.test.ts](../../tests/server-files-route.test.ts): 다른 계정·행사·대화의 설문 버전과 파일 조회 범위, 동의 철회, 권한 재검사. AI·Google·메일은 실제 호출하지 않았다.

원본 스캔 JSON·HTML, 입력 커밋, 이미지 digests, 종료 코드는 Git에서 제외되는 `.local/security-nas/`의 실행별 디렉터리에 보관한다. `Trivy`와 `Semgrep` 종료 코드 0은 경고가 없다는 뜻이 아니고, ZAP 2는 경고를 뜻한다. 도구가 내려받는 규칙·취약점 DB가 바뀌면 동일 버전 스캐너도 다른 결과를 낼 수 있다.

```powershell
pwsh -NoProfile -File scripts/run-nas-security-audit.ps1 -Ref HEAD
pnpm exec tsc --noEmit --pretty false
pnpm exec vitest run --dir tests
```

검사는 Git 커밋을 기준으로 수행한다. 로컬의 추적되지 않는 설정·키·DB는 검사 대상으로 가져오지 않는다. `-Scope Source` 또는 `-Scope Runtime`으로 나눠 실행할 수 있다. [ZAP Baseline 공식 문서](https://www.zaproxy.org/docs/docker/), [Gitleaks 공식 문서](https://github.com/gitleaks/gitleaks), [OSV-Scanner 잠금 파일 지원](https://google.github.io/osv-scanner/supported-languages-and-lockfiles/).

## 공개 전 게이트

1. **역방향 프록시:** 행사비서 전용 HTTPS 주소와 유효한 인증서만 허용한다. 기본 가상 호스트와 잘못된 호스트명이 앱에 도달하지 않도록 확인하고, 외부에서 앱 포트와 DSM 관리 화면에 직접 접근하지 못하게 한다. HSTS는 올바른 HTTPS 경로와 갱신을 확인한 뒤 설정한다.
2. **행사방 권한:** 이번 운영 정책은 `viewRoom`을 부여받은 사용자의 전체 공동 행사방 접근을 허용한다. 초대 및 권한 부여는 그 범위를 알아야 하는 운영진으로 제한한다. 개인 대화·자료·수정·삭제·관리자 범위는 여전히 각 서버 인가 규칙을 적용한다.
3. **NAS 실기기:** CPU/OS에 맞는 후보 이미지에서 교체·롤백, 3020과 독립적인 볼륨, 최소 권한, 암호화 백업·복원, 만료/로그아웃/비밀번호 변경 뒤 쿠키와 관리자 접근을 확인한다. 백업과 설정은 접근 제한된 위치에 둔다.
4. **실제 연동은 별도 승인:** NAS 도메인 OAuth 콜백과 공급자 권한, 개인정보 전송 동의, 송신 메일 및 비용 제한을 확인한다. QA 진단 모드와 개발 계정 모드는 공개 환경에서 사용하지 않는다.

## 후속 검증

- **행사방 접근 정책 확정:** `viewRoom`은 특정 행사방의 멤버십이 아니라, 모든 공동 행사방의 읽기 권한이다. 따라서 위의 조건부 High는 합의한 운영 정책에 해당하지 않는다. 행사방 ACL을 추가하지 않았다. 개인 대화, 자료의 기존 읽기 정책, 수정·삭제 및 관리 권한은 별개이며 그대로 유지했다.
- **요청 경계:** [proxy.ts](../../proxy.ts)는 인증이나 업무 처리 전에 실제 Host를 [환경별 허용 목록](../../lib/server/request-origin.ts)과 대조한다. 브라우저 Origin이 있으면 승인된 스킴·호스트·포트와 정확히 일치해야 한다. 요청자가 보낸 전달 헤더는 제거한 뒤 승인된 설정에서 필요한 값만 만든다. 정상 루트 리디렉션에도 그 설정을 사용한다. 차량 API 등 호스트 비교가 필요했던 쓰기 API는 [공통 검사](../../lib/server/http.ts)를 사용한다.
- **운영 설정:** 3020과 3025는 서로 다른 루프백 주소를 사용한다. [NAS 오버레이](../../compose.nas.yaml)는 허용 목록을 요구하고 HTTPS만 허용한다. 잘못된 목록은 503과 healthcheck 실패를 일으킨다. healthcheck는 백엔드 로컬 주소로 접속하면서 승인된 Host를 사용한다. OAuth 콜백은 실행 환경의 세션 쿠키를 기준으로 기존 state 검증을 유지한다. DNS TTL은 방어 수단으로 사용하지 않는다.
- **잔여 게이트:** 격리 Docker의 HTTP 경계 검증은 실제 NAS의 인증서, Host 전달, 기본 가상 호스트 차단, 외부의 백엔드 포트 접근 차단 및 DB 복구 검증을 대신하지 않는다.

### 후속 검사 결과

- 검사 기준 커밋: `4fe9b436296a32d16a3cafb90d47aadb63b0053b`, 브랜치 `codex/nas-security-audit`. 이미지 ID: `sha256:2fdbfca507805f9062fdaf2c36eb60f2704b4746b1a52f2a28e660508bc77fab`.
- TypeScript 및 Docker 운영 빌드 통과. Vitest는 **1,112건 통과, API 승인용 2건 건너뜀**. Python 3.13 런타임의 차량 배정 테스트는 20건 통과. 실제 Google·메일·OpenAI 연결은 실행하지 않았다.
- 최종 이미지에서 정상 Host의 로그인 200 및 루트 307, 미승인 Host 421, 교차 Origin 403, 전달 헤더 무시를 확인했다. OAuth용 교차 사이트 이동은 익명 요청에서 세션 검증까지 도달한 뒤 401을 반환했으며, 세션·state 로직은 모의 테스트로 검증했다. 배포 유형별로 3020/3025 각각 자기 주소만 허용, NAS 모드는 공개 HTTPS Host 허용 및 내부 Host 직접 요청 거부, 세 환경 모두 승인된 Host를 사용하는 내부 healthcheck 통과. NAS 허용 목록 누락 시 Compose 구성 실패, 앱의 요청 503, healthcheck 실패를 확인했다.
- 원본 결과: Git에서 제외된 `.local/security-nas/4fe9b436296a-6ab37882/`. `run.json`의 `healthcheck-unconfigured: 1`은 이 테스트의 정상 결과다. 재실행 시 위의 검사 명령을 사용한다.

| 검사 | 최종 결과 |
| --- | --- |
| Semgrep CE | 296개 대상, 탐지 0건. Dockerfile 파싱 경고 1건과 크기 제한으로 제외된 파일이 있어 전체 코드 무결성을 의미하지 않는다. |
| Gitleaks | 현재 소스 1건, Git 이력 2건. 모두 이전과 같은 합성 DB 메타 키 오탐. |
| OSV-Scanner | 패키지·권고 조합 10건, Next.js 0건. Vite·Vitest와 전이 패키지 권고가 남는다. |
| Trivy 이미지 | Debian 501 → 377, Node 19 → 19, Python 11 → 6. Critical 2 → **0**, 이미지 비밀 0건. Debian 런타임을 Trixie로 바꿨고, OS SQLite `3.46.1-7+deb13u2`, zlib `1:1.3.dfsg+really1.3.1-1+deb13u1` 설치 확인. High 권고는 Debian 84건, Node 6건이며 개별 도달 가능성은 미검증. |
| Trivy 설정 | Dockerfile 단독 healthcheck 경고 1건. 운영 Compose의 healthcheck 설정 및 정상·실패 응답을 별도 검증했다. |
| OWASP ZAP | 격리된 비인증 Baseline에 실패로 분류된 항목 0건. 제한적인 페이지 CSP와 일부 404 응답의 CSP 누락 경고는 남는다. 인증 뒤 영역, 실제 TLS 및 악용 가능성은 이 검사로 판정하지 않는다. |
