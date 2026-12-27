# Subagents

[Recording Design](00-index.md)

기록은 사용자와 대화하는 부모 에이전트만 합니다. 서브에이전트는 맡은 작업만 하고 결과를 부모에게 돌려줍니다.

## Subagent Write Guard

서브에이전트는 부모와 같은 세션을 쓰거나 부모 세션의 ID를 함께 보냅니다. 구분하지 않으면 서브에이전트가 등록하는 순간 부모 세션이 다른 이름에 묶이고, 부모의 답변은 `409`로 거부됩니다. 서브에이전트가 부모 토큰으로 기록하면 부분 결과가 부모의 답변을 닫습니다. 그래서 훅이 서브에이전트를 구분하고 기록 명령을 실행 전에 거부합니다.

| 도구 | 서브에이전트 이벤트의 특징 | 확인 |
| --- | --- | --- |
| Claude Code | `session_id`는 부모와 같고 `agent_id`가 추가됨 | 실제 실행으로 확인(2026-12-27) |
| Antigravity | 자체 `conversationId`를 쓰고 `rootConversationId`가 부모를 가리킴 | 실제 실행으로 확인(2026-12-27) |
| Codex CLI | 문서상 `session_id`는 부모와 같음. `agent_id`는 서브에이전트 시작·종료 이벤트에만 적혀 있음 | 실제 실행으로 확인하지 못함 |

- Input: 훅 이벤트 JSON(`session_id`, `agent_id`, `conversationId`, `rootConversationId`, 실행할 명령)과 `hook-sessions.json`의 부모 세션
- Output: 서브에이전트의 기록 명령이면 도구별 형식의 거부(`permissionDecision: "deny"`, Antigravity는 `decision: "deny"`), 나머지는 `{}`
- Code:
  - `plugins/ineedbetterui/skills/ineedbetterui/lib/hook-subagents.mjs` → `subagentOf()`, `isRecordingWrite()`, `denyToolUse()`
  - `plugins/ineedbetterui/skills/ineedbetterui/lib/hooks.mjs` → `HOOK_EVENTS`(도구별 이벤트와 매처)
  - `plugins/ineedbetterui/skills/ineedbetterui/lib/hook-events.mjs` → `runHookEvent()`
- Steps:
  1. `PreToolUse`이고 서브에이전트가 아니면 파일을 읽지 않고 바로 `{}`를 돌려줍니다. 셸 도구를 쓸 때마다 실행되므로 짧게 끝내야 합니다.
  2. 서브에이전트이면 부모 세션을 찾습니다. 부모가 기록 중이고 명령이 쓰기이면 거부합니다.
  3. 서브에이전트의 다른 이벤트는 세션 바인딩, 알림, 종료 차단을 하지 않습니다.
- Limit: `isRecordingWrite()`는 명령 텍스트로 판정하므로 스크립트 파일 안에 숨은 호출은 찾지 못합니다. Codex가 `PreToolUse`에 `agent_id`를 넣지 않으면 서브에이전트를 직접 구분할 수 없습니다. 대신 Codex 서브에이전트가 작업 중인 동안 같은 세션에서 새로 등록하거나 다른 에이전트의 이름을 쓰는 명령을 거부합니다. 부모의 토큰을 그대로 쓰는 경우는 SKILL.md의 규칙에 의존합니다.

```mermaid
flowchart LR
    A["PreToolUse"] --> B{"서브에이전트?"}
    B -- "아니오" --> P["통과"]
    B -- "예" --> C{"부모 세션이 기록 중?"}
    C -- "아니오" --> P
    C -- "예" --> D{"기록 명령?"}
    D -- "아니오" --> P
    D -- "예" --> E["거부하고 이유 안내"]
```

- Scenario: `claude-otter`가 `a-7`에 답하는 중에 시작한 서브에이전트가 `ineedbetterui record report --file part.md`를 실행합니다 → 이벤트에 부모의 `session_id`와 `agent_id`가 있습니다 → 명령을 거부하고, `a-7`은 부모의 답변을 기다리며 열려 있습니다.
- All scenarios: [Subagent Scenarios](../../testing/scenarios/recording/20-subagents.md#subagent-scenarios)
- Architecture: [Agents and Tokens](../../architecture/10-overview.md#agents-and-tokens)

## Follow-up Results

서브에이전트가 백그라운드에서 끝나면 부모는 이미 답변을 마친 뒤일 수 있습니다. 이때 부모가 전하는 결과를 원래 질문에 연결된 후속 결과로 기록합니다. 질문 하나에 답변 하나라는 규칙의 유일한 예외입니다.

- Input: `POST /api/entries`의 `followUp`(질문 ID) 또는 CLI의 `--followUp`, 그리고 답변 종류와 본문
- Output: `followUp`이 저장된 새 항목(`201`). 같은 내용을 다시 보내면 기존 항목(`200`, `deduplicated`)
- Code:
  - `plugins/ineedbetterui/skills/ineedbetterui/lib/api/mutations.mjs` → `checkFollowUp()`, `repeatedFollowUp()`
  - `plugins/ineedbetterui/skills/ineedbetterui/lib/transcript.mjs` → `applyEvent()`: 후속 결과는 `answering`과 `pinReply`를 바꾸지 않습니다
  - `plugins/ineedbetterui/skills/ineedbetterui/lib/sync.mjs` → `nextHint()`: 답변을 기록하면 후속 결과에 쓸 질문 ID를 알려 줍니다
  - `plugins/ineedbetterui/skills/ineedbetterui/lib/hook-events.mjs` → `HOOK_BACKGROUND_MESSAGE`: Claude Code는 끝난 백그라운드 작업을 `<task-notification>` 프롬프트로 전달하므로, 사용자 메시지로 기록하라는 알림 대신 후속 결과 안내를 넣습니다
  - `plugins/ineedbetterui/skills/ineedbetterui/ui/entries.js` → `.follow-up-label`: 누르면 원래 질문으로 이동합니다
- Steps: 대상이 본인이 답한 질문이고, 취소되지 않았고, 답변을 기다리는 중이 아닌지 확인 → 글자 수 제한 확인 → 기록. 다른 에이전트가 답변 중이어도 기록할 수 있습니다. 대상 질문이 명시되어 있어 대화가 섞이지 않기 때문입니다.
- Limit: Antigravity는 백그라운드 완료로 다시 불릴 때도 원래 사용자 입력을 그대로 보내므로 구분할 수 없습니다. 그래서 일반 알림 문구에도 후속 결과 안내를 함께 넣습니다.
- Scenario: 부모가 `a-7`에 "백그라운드에서 점검을 시작했습니다."라고 답함 → 5분 뒤 점검이 끝남 → `record report --followUp a-7` → `a-7`에 연결된 항목이 추가되고, 그 사이 `codex-lynx`가 답하던 `a-9`는 그대로 열려 있음
- All scenarios: [Subagent Scenarios](../../testing/scenarios/recording/20-subagents.md#subagent-scenarios)
- Architecture: [Data Flow](../../architecture/20-data-flow.md)

## Subagent Activity

부모가 서브에이전트를 기다리는 동안에는 진행 상태를 보내지 못해, 일하는 중인데도 답변 잠금과 개요 점유가 10분 뒤 풀릴 수 있습니다. 그래서 훅이 서브에이전트의 활동을 서버에 알리고, 페이지는 작업 중인 수만 보여 줍니다. 이름이나 작업 내용은 표시하지 않습니다.

- Input: `POST /api/agents/activity`에 부모 토큰과 `{subagent, state}` 또는 `{running: [ID]}`
- Output: `{ok, subagents}`. `GET /api/agents`의 `subagents`와 `answering.subagents`에 같은 수가 나타납니다. 기록되는 항목은 없습니다
- Code:
  - `plugins/ineedbetterui/skills/ineedbetterui/lib/subagent-activity.mjs` → `createSubagentActivity()`
  - `plugins/ineedbetterui/skills/ineedbetterui/lib/api/activity.mjs` → `handleActivityRoutes()`
  - `plugins/ineedbetterui/skills/ineedbetterui/lib/answer-watch.mjs` → `lastSignOfLife()`: 잠금과 빨간 경고는 부모의 진행 상태와 서브에이전트 활동 중 나중 시각을 기준으로 합니다. 진행 상태를 다시 보내 달라는 3분 알림은 부모의 진행 상태만 봅니다
  - `plugins/ineedbetterui/skills/ineedbetterui/ui/page.js` → `updateChatSubagents()`, `subagentText()`
- Steps:

| 도구 | 시작·활동 | 종료 | 수 바로잡기 |
| --- | --- | --- | --- |
| Claude Code | `SubagentStart`, 서브에이전트의 `PostToolUse` | `SubagentStop` | 부모 `Stop`의 `background_tasks`로 전체 교체 |
| Antigravity | 서브에이전트의 `PreInvocation`, `PostToolUse` | 서브에이전트의 `Stop`(`fullyIdle`이 `false`가 아닐 때) | 10분 동안 활동이 없으면 제외 |
| Codex CLI | `SubagentStart` | `SubagentStop` | 10분 동안 활동이 없으면 제외 |

- Limit: 개요 점유 갱신은 기록 파일에 한 줄씩 남으므로 에이전트마다 1분에 한 번으로 제한합니다. 10분 넘게 도구를 쓰지 않는 서브에이전트는 작업 중이어도 수에서 빠집니다. 1분과 10분은 정한 값이며 측정한 최적값이 아닙니다.
- Scenario: `claude-otter`가 `a-7`에 답하며 서브에이전트 2개를 시작하고 12분 동안 기다림 → 서브에이전트가 도구를 쓸 때마다 활동이 보고됨 → 답변 줄에 "2 subagents working"이 표시되고, 잠금과 점유가 유지되어 다른 에이전트가 끼어들지 못함
- All scenarios: [Subagent Scenarios](../../testing/scenarios/recording/20-subagents.md#subagent-scenarios)
- Architecture: [Data Model](../../architecture/30-data-model.md)
