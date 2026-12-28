# Module Map

[Documentation Index](../00-index.md)

## Server Modules

| 파일 | 역할 |
|---|---|
| [ineedbetterui.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/ineedbetterui.mjs) | `startProjectServer`: 런타임, `appendEvent`, SSE 구독자, 응답 구성, 답변 잠금, 요청 가드, 라우트 분배, 페이지 조립 |
| [lib/paths.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/paths.mjs) | 실제 프로젝트 경로, 세션 ID, 기록 폴더(CLI와 공유) |
| [lib/transcript.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/transcript.mjs) | 이벤트 재생: 해시 체인, `current` 상태, 초기화 |
| [lib/sync.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/sync.mjs) | `syncResult`, `messagesBeforeHead`, `nextHint`, `answerBrief`, `publicEntry` |
| [lib/checks.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/checks.mjs) | 입력 검사: 필수 텍스트, 답변 길이 제한, 고정 문서 편집용 `applyPatch`, 깨진 텍스트 검사 `brokenTextPath`(CLI와 공유) |
| [lib/outline.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/outline.mjs) | 개요 검증, 병합, 단계 점유 잠금(`claim`)·하트비트·해제, 상태 단계, 상위 항목 상태 계산, 개요 안내 |
| [lib/outline-link.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/outline-link.mjs) | 포트 기반 허브-스포크 개요 공유, 루프백 프록시, 백그라운드 SSE 동기화, 허브 재시작 포트 재탐색 |
| [lib/agents.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/agents.mjs) | `project.json`의 에이전트 등록부: 등록, 식별, 세션 메타데이터(`tool`, `nativeSessionId`, `status`, `lastError`) 바인딩·갱신, 목록, 만료 정리 |
| [lib/agent-runner.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/agent-runner.mjs) | 3도구(`agy`, `claude`, `codex`) CLI 감지, 비대화형 JSON 턴 실행 및 세션 재개(`--resume`, `exec resume`, `--conversation`), 출력 파싱 |
| [lib/hooks.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/hooks.mjs) | 3도구(Antigravity, Claude Code, Codex CLI) 자동 기록 훅 설치·제거·상태 감지 |
| [lib/setup.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/setup.mjs) | `ineedbetterui setup`의 질문, 변경 계획, 설치([설계](../design/recording/50-setup.md)) |
| [lib/terminal-prompts.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/terminal-prompts.mjs) | 화살표와 스페이스로 고르는 터미널 질문 화면([설계](../design/recording/50-setup.md#question-screen)) |
| [lib/setup-choice.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/setup-choice.mjs) | `setup`에서 고른 에이전트를 홈 폴더에 저장 |
| [lib/hook-events.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/hook-events.mjs) | 설치된 훅이 실행할 이벤트 처리(`runHookEvent`)와 세션 기록(`hook-sessions.json`) |
| [lib/hook-subagents.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/hook-subagents.mjs) | 훅 이벤트가 서브에이전트에서 왔는지 구분하고(`subagentOf`), 거부할 기록 명령을 판별(`isRecordingWrite`) |
| [lib/cache-ttl.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/cache-ttl.mjs) | Claude Code 사용량 데이터에서 프롬프트 캐시 유지 시간을 읽음 |
| [lib/subagent-activity.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/subagent-activity.mjs), [lib/api/activity.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/api/activity.mjs) | 에이전트별로 작업 중인 서브에이전트 수(메모리)와 훅이 보고하는 `POST /api/agents/activity` |
| [lib/names.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/names.mjs) | 에이전트 이름: 모델 계열 + 쓰지 않은 동물 이름 |
| [lib/project-info.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/project-info.mjs) | `project.json` 읽기·쓰기, `open.html`, 예전 `server-<port>.html` 파일 |
| [lib/server-runtime.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/server-runtime.mjs) | HTTP 수명 주기: 시작 잠금, 포트 선택, 재사용, 재바인딩, 종료 정리, 루프백 확인 |
| [lib/answer-watch.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/answer-watch.mjs) | progress 시계: 열린 `progress --wait`에 progress가 늦으면 답하고, 5분 동안 없으면 답변을 `quiet`로 표시 |
| [lib/api/read.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/api/read.mjs) | `GET /api/events`, `health`, `agents`, `state`, `sync`, `messages`, `entries` |
| [lib/api/mutations.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/api/mutations.mjs) | `POST /api/entries`, `pin/edit`, `GET /api/entries/:id`, `progress`, `pin`, `pin/reply`, `answer/cancel`, `reset` |
| [lib/api/chat.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/api/chat.mjs) | `POST /api/agents/session`, 로컬 전용 네이티브 채팅 `GET /api/chat/tools`, `POST /api/chat/spawn`, `POST /api/chat/send`, `POST /api/chat/resume` |
| [lib/api/threads.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/api/threads.mjs) | 메시지 앵커 사이드 채팅 스레드 `GET`/`POST /api/threads`, `GET /api/threads/:id/context`, `POST /api/threads/:id/messages`, 범위 제한 문맥 생성(`buildThreadContext`) |
| [lib/api/outline.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/api/outline.mjs) | `GET`/`PATCH`/`DELETE /api/outline`, `PATCH /api/outline/status`, `POST /api/outline/release`, `GET`/`POST`/`DELETE /api/outline/link` |
| [lib/api/settings.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/api/settings.mjs) | `PATCH /api/settings`(기능이 정의한 필드 포함) |
| [lib/api/files.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/api/files.mjs) | `POST /api/files` 업로드, `GET /api/files/:id/:name` 다운로드(항상 `attachment`) |
| [lib/api/local-files.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/api/local-files.mjs) | 어떤 항목에 들어 있는 `file:` 링크용 `GET /api/local`, `POST /api/local/open` |

## Page Modules

아래 순서대로 이어 붙여 스크립트 하나로 만듭니다.

| 파일 | 역할 |
|---|---|
| [page.html](../../plugins/ineedbetterui/skills/ineedbetterui/ui/page.html) | `/*CSS*/`, `/*JS*/`, `<!--FEATURE_SETTINGS-->` 자리 표시자가 있는 틀 |
| [broadcast-install.html](../../plugins/ineedbetterui/skills/ineedbetterui/ui/broadcast-install.html) | 브로드캐스트 설정을 제공하는 기능이 없을 때 그 자리에 넣는 설정 블록. AI에게 브로드캐스트를 켜 달라고 요청하라는 안내 |
| [page.css](../../plugins/ineedbetterui/skills/ineedbetterui/ui/page.css) | 모든 스타일(밝은·어두운 테마) |
| [markdown.js](../../plugins/ineedbetterui/skills/ineedbetterui/ui/markdown.js) | Markdown → HTML, 코드 강조 |
| [diagrams.js](../../plugins/ineedbetterui/skills/ineedbetterui/ui/diagrams.js) | Mermaid 다이어그램. 고정된 CDN 버전에서 필요할 때 불러옴 |
| [entries.js](../../plugins/ineedbetterui/skills/ineedbetterui/ui/entries.js) | 항목 렌더링, 에이전트 색, 고정 문서 편집 표시 |
| [settings.js](../../plugins/ineedbetterui/skills/ineedbetterui/ui/settings.js) | 설정 창, `PATCH /api/settings` |
| [layout.js](../../plugins/ineedbetterui/skills/ineedbetterui/ui/layout.js) | 사이드바, 개요 표, 크기 조절 패널 |
| [transcript.js](../../plugins/ineedbetterui/skills/ineedbetterui/ui/transcript.js) | 클라이언트 상태: 항목 페이징, SSE + sync로 새로 고침, 고정 항목 불러오기 |
| [page.js](../../plugins/ineedbetterui/skills/ineedbetterui/ui/page.js) | 연결: 렌더 루프, 고정, Add reply, 취소, 초기화, 개요 지우기, 로컬 파일 보기 |

## Other Code

| 파일 | 역할 |
|---|---|
| [bin/ineedbetterui.mjs](../../bin/ineedbetterui.mjs) | CLI: 설치·제거, 배너, 시작·종료, tutorial, status, register, record, progress, attach, messages, head 저장소, 인수 텍스트 검사 `argumentText` |
| [tutorial.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/tutorial.mjs) | `ineedbetterui tutorial`: 새 임시 폴더에서 튜토리얼 서버(`tutorial: true`)를 분리 실행 |
| [packages/broadcast/ineedbetterui.mjs](../../packages/broadcast/ineedbetterui.mjs) | `ineedbetterui-broadcast` 명령: 코어를 찾고 버전을 확인한 뒤 브로드캐스트 기능으로 시작 |
| [packages/broadcast/lib/network.mjs](../../packages/broadcast/lib/network.mjs) | 브로드캐스트 기능: LAN 바인딩, 토큰, 설정 필드, QR |
| [packages/broadcast/lib/qr.mjs](../../packages/broadcast/lib/qr.mjs) | 의존성 없는 QR 인코더 |
| [packages/broadcast/ui/](../../packages/broadcast/ui/) | 주입되는 설정 HTML, CSS, 토큰 처리 스크립트 |
| [scripts/dev-tools.mjs](../../scripts/dev-tools.mjs) | 체크아웃 전용 개발 스위치: `POST /api/dev/mode`, 페이지 컨트롤, 이전 서버 종료 대기와 포트 인계 |
| [scripts/install-ineedbetterui-dev.mjs](../../scripts/install-ineedbetterui-dev.mjs) | 개발·브로드캐스트 스킬을 저장소의 `.claude/`·`.agents/` 스킬 폴더로 복사 |
| [scripts/prepare-broadcast.mjs](../../scripts/prepare-broadcast.mjs) | 브로드캐스트 패키지의 `prepack`: 코어의 배포 파일을 `packages/broadcast/core/`로 복사 |
| [scripts/release.mjs](../../scripts/release.mjs) | `npm run release`: 버전 확인 후 두 패키지를 순서대로 배포 |
| [tests/](../../tests/) | 테스트 모음. [테스트](../testing/10-strategy.md) 참고 |
| `tester/` | 샘플 프로젝트와 Codex 테스트 세션용 PowerShell 도우미 |
