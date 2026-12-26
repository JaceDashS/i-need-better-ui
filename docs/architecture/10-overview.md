# Overview

[Documentation Index](../00-index.md)

```text
 에이전트 (Codex / Claude Code / Antigravity)    브라우저 페이지 (사용자)
        |  셸                                  |  fetch + EventSource
        v                                      v
 bin/ineedbetterui.mjs  --HTTP-->  skill/ineedbetterui.mjs  (프로젝트마다 서버 하나)
 (CLI, head 저장소)      127.0.0.1        |
                                          v
                       <project>/node_modules/.ineedbetterui/
                       transcript.jsonl, project.json, cli-heads.json, files/
```

- **CLI** ([bin/ineedbetterui.mjs](../../bin/ineedbetterui.mjs)): 스킬과 3도구 자동 훅(`hooks`)을 설치하고, 프로젝트 서버를 시작·종료하고, 쓰기 API(`register`, `record`, `progress`, `attach`, `outline`, `messages`, `status`)와 훅 실행기(`hook`)를 감쌉니다. 에이전트는 HTTP를 직접 작성하지 않고 명령 하나로 기록합니다. 서버는 `project.json`으로 찾고 `GET /api/health`의 `sessionId`로 확인합니다.
- **프로젝트 서버** ([skill/ineedbetterui.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/ineedbetterui.mjs)): `startProjectServer(feature)`가 이벤트 로그로 런타임을 만들고, 라우트 모듈을 연결하고, 페이지를 제공합니다. 기능(feature) 없이 시작하면 로컬 모드입니다.
- **페이지** (`skill/ui/`): 시작할 때 CSS와 JS를 인라인으로 넣어 만든 HTML 파일 하나입니다. 대화 데이터는 담지 않고 모두 API로 불러옵니다.
- **브로드캐스트 패키지** ([packages/broadcast/](../../packages/broadcast/)): 코어와 별개인 npm 패키지 `@jace-s/ineedbetterui-broadcast`입니다. 자세한 내용은 [브로드캐스트](60-broadcast.md)를 보세요.
- **개발 도구** ([scripts/dev-tools.mjs](../../scripts/dev-tools.mjs)): 스킬 옆에 파일이 있을 때, 즉 소스 체크아웃에서만 코어가 불러옵니다. 로컬·브로드캐스트 전환 스위치를 추가합니다. [개발 환경](../guides/10-development.md#dev-switch)을 보세요.

## Projects Sessions and Ports

- `sessionIdFor(folder)` ([lib/paths.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/paths.mjs))는 실제 프로젝트 경로(Windows에서는 소문자)의 SHA-256 앞 12자리 16진수입니다. 프로젝트 폴더 하나에 서버 하나입니다.
- 서버는 `127.0.0.1`에 바인딩합니다. 포트는 다음 순서로 고릅니다([lib/server-runtime.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/server-runtime.mjs)).
  1. `project.json`에 적힌 포트에서 이 서버가 응답하면 그 포트
  2. 그 포트, 또는 프로젝트 포트 `40000 + (sessionId 앞부분 % 20000)`
  3. 아무 빈 포트

  두 번째로 시작하면 실행 중인 서버를 찾아 `already running on ...`을 출력합니다.
- `start.lock`(`wx`로 생성, 10초 뒤 만료)이 동시 시작을 직렬화합니다. 시작할 때 health로 프로젝트가 같은지 확인하고, 다른 모드(`local`과 `broadcast`)의 서버는 잠금을 잡은 채 자동으로 교체합니다. 이전 PID가 끝나기를 기다리고 포트는 그대로 씁니다. 명시적인 브로드캐스트 시작은 공유가 꺼진 브로드캐스트 서버도 교체합니다.
- 시작하면 `project.json.server`(`port`, `pid`, `startedAt`)와 `open.html`(페이지로 이동하는 파일)을 씁니다. 종료할 때 두 값이 아직 자기 PID를 가리키면 지웁니다. Windows에서 종료된 프로세스는 신호를 받지 못하므로, `ineedbetterui stop`은 `/api/health`의 PID를 종료한 뒤 직접 정리합니다.

## Agents and Tokens

- `POST /api/agents {model}` ([lib/agents.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/agents.mjs))은 `claude-otter` 같은 이름([lib/names.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/names.mjs))과 무작위 토큰을 돌려줍니다. 에이전트는 토큰을 키로 `project.json.agents`에 `lastSeenAt`과 함께 저장됩니다. 7일 동안 보이지 않은 에이전트는 하루에 한 번 정리됩니다.
- `POST /api/agents`를 제외한 모든 GET 외 요청은 `X-Ineedbetterui-Agent`에 에이전트 토큰이나 문자열 `user`를 담아야 합니다. 없으면 `401`입니다. `identify()`가 이 헤더를 작성자 이름(`res.writer`)으로 바꾸고, 작성자가 `user`이면 `res.fromPage`가 참입니다.
- CLI는 `--token`, `INEEDBETTERUI_TOKEN`, `--agent <name>`(`project.json`에서 조회) 중 하나로 토큰을 받습니다. 신원을 추측하지 않습니다.
- **head 저장소**: CLI는 `cli-heads.json`(토큰 → 마지막 `sync.head`)을 유지합니다. `send()`가 모든 쓰기에 저장된 head를 `knownHead`로 붙이고 돌아온 `sync.head`를 저장하므로, 에이전트가 head를 직접 들고 다닐 필요가 없습니다. 항목이 100개를 넘으면 등록부 기준으로 정리합니다.
- **3도구 자동 훅 ([lib/hooks.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/hooks.mjs), [lib/hook-events.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/hook-events.mjs))**: `ineedbetterui hooks install [--all]`이 Antigravity(`~/.gemini/config/hooks.json`), Claude Code(`~/.claude/settings.json`, 최초 편집 시 `.bak` 백업 생성), Codex CLI(`~/.codex/hooks.json`)에 비파괴적으로 훅을 병합합니다. `CLAUDE_CONFIG_DIR`·`CODEX_HOME`이 다른 폴더를 가리키면 그 폴더에도 설치합니다([훅 설치 설계](../design/recording/40-hook-install.md)). 프로젝트 서버가 실행 중이고 해당 세션이 `ineedbetterui`를 활성화한 경우에만 `hook-sessions.json`에 세션을 기록하고, 프롬프트 제출 시 기록 알림을 주입하며, `PostToolUse`에서 `POST /api/agents/session`으로 에이전트와 세션을 바인딩하고, 열린 답변이 끝나기 전에 `Stop`이 호출되면 정지를 차단(`continue`/`block`)합니다. 서브에이전트의 이벤트는 세션을 바꾸지 않으며, 서브에이전트의 기록 명령은 `PreToolUse`에서 거부하고([서브에이전트 설계](../design/recording/20-subagents.md#subagent-write-guard)), 활동은 `POST /api/agents/activity`로 보고해 작업 중인 수만 표시합니다.
- **네이티브 채팅과 세션 복구 ([lib/agent-runner.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/agent-runner.mjs), [lib/api/chat.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/api/chat.mjs))**: 로컬 페이지(`res.fromPage && isLoopbackRequest(req)`)의 하단 채팅 컴포저(`#native-chat`)에서 등록된 에이전트를 전환하거나 새 3도구 에이전트(`+ New Antigravity`, `+ New Claude Code`, `+ New Codex`)를 생성(`POST /api/chat/spawn`)하고 메시지를 보낼 수 있습니다(`POST /api/chat/send`). CLI 실행 실패나 세션 미바인딩 시 에이전트를 `offline`으로 표시하며, 저장된 `nativeSessionId`가 있는 오프라인 에이전트는 `POST /api/chat/resume`으로 세션을 다시 깨워 `online`으로 복구합니다.

## Request Guards

`requestRefusal()`이 모든 라우트보다 먼저 실행됩니다.

- `Host`는 `127.0.0.1`, `localhost`, `[::1]`이어야 합니다(브로드캐스트가 켜져 있으면 LAN 주소 포함). DNS 리바인딩을 막습니다.
- 로컬 모드는 루프백 소켓만 받습니다. 브로드캐스트 모드(`feature.authorize`)는 `?t=`나 `X-Ineedbetterui-Token`에 접근 토큰이 있을 때만 다른 기기를 받습니다.
- 쓰기 요청은 `Content-Type: application/json`이어야 하고, `Origin`이 있으면 `http://<host>`와 같아야 합니다.
- 거부 응답은 상태 없이 `{ok:false, error, written:false}`만 돌려줍니다.

사용자만 할 수 있는 동작은 `res.fromPage && isLoopbackRequest(req)`를 확인합니다. 초기화, 답변 취소, 개요 지우기, 편집기에서 파일 열기, 브로드캐스트 전환, 네이티브 채팅(`/api/chat/*`)이 여기에 해당합니다.

## Server to Page

- `GET /api/events`는 Server-Sent Events 스트림입니다. `appendEvent()`와 진행 상태 줄이 바뀔 때마다 `notifyWatchers()`가 `{head, state}`(`state`는 `runtime.stateVersion`)를 보냅니다. 25초마다 keepalive 주석을 보냅니다.
- 페이지([ui/transcript.js](../../plugins/ineedbetterui/skills/ineedbetterui/ui/transcript.js))는 받은 head나 state 버전이 바뀌면 새로 고치고, 대비책으로 30초마다 새로 고칩니다. 새로 고침은 `GET /api/state`, 이어서 `GET /api/sync?knownHead=<seen>&limit=0`을 읽습니다. 새 항목은 `GET /api/entries?after=...`로 가져오고, 메모나 수정본이 생기면 해당 항목을 다시 가져옵니다. `sync.unseen`에 초기화가 있거나 head를 모르면 전체를 다시 불러옵니다.
- 페이지의 모든 요청(`ui/page.js`의 `fetchJson`)은 `X-Ineedbetterui-Agent: user`를 보냅니다. 서버는 이것으로 `res.fromPage`를 정합니다. 페이지에는 개요와 브로드캐스트 QR을 포함한 전체 `state`를, 에이전트에는 그것을 뺀 작은 `state`를 돌려줍니다(`responseState()`).
