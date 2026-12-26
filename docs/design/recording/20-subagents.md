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
  - `plugins/ineedbetterui/skills/ineedbetterui/lib/hooks.mjs` → `HOOK_EVENTS`(도구별 이벤트와 매처), `runHookEvent()`
- Steps:
  1. `PreToolUse`이고 서브에이전트가 아니면 파일을 읽지 않고 바로 `{}`를 돌려줍니다. 셸 도구를 쓸 때마다 실행되므로 짧게 끝내야 합니다.
  2. 서브에이전트이면 부모 세션을 찾습니다. 부모가 기록 중이고 명령이 쓰기이면 거부합니다.
  3. 서브에이전트의 다른 이벤트는 세션 바인딩, 알림, 종료 차단을 하지 않습니다.
- Limit: `isRecordingWrite()`는 명령 텍스트로 판정하므로 스크립트 파일 안에 숨은 호출은 찾지 못합니다. Codex가 `PreToolUse`에 `agent_id`를 넣지 않으면 거부하지 못하고 SKILL.md의 규칙에 의존합니다.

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
