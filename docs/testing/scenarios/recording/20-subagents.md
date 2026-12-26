# Subagents

[Recording Scenarios](00-index.md)

## Subagent Scenarios

- Design: [Subagent Write Guard](../../../design/recording/20-subagents.md#subagent-write-guard)

### Subagent Records a Partial Result
- Input: 부모가 답변 중이고, 서브에이전트가 `ineedbetterui record report --token <부모 토큰>`을 실행
- Steps: `PreToolUse` → `subagentOf()`가 부모 세션을 찾음 → `isRecordingWrite()`가 쓰기로 판정
- Result: 도구별 형식으로 거부. 기록되는 항목이 없고 부모의 답변은 열려 있음
- Test: `hooks-test.mjs` → "a subagent write is denied in the shape each tool reads"

### Subagent Reads the Record
- Input: 서브에이전트가 `ineedbetterui status` 또는 `grep -rn "ineedbetterui record" docs`를 실행
- Steps: 실행 위치에 쓰기 명령이 없음
- Result: 통과
- Test: `hooks-test.mjs` → "isRecordingWrite matches commands that write, not reads or searches", "reads, the main agent and subagents of a session that does not record are left alone"

### Subagent Events Leave the Parent Session Alone
- Input: 부모의 답변이 열린 상태에서 서브에이전트의 `PostToolUse`(다른 토큰의 기록 명령), `Stop`, `PreInvocation`이 도착
- Steps: 서브에이전트로 구분 → 세션 파일을 쓰지 않음 → 이어서 부모의 `Stop`이 도착
- Result: 서브에이전트 이벤트는 모두 `{}`, 부모의 `Stop`은 여전히 차단됨
- Test: `hooks-test.mjs` → "subagent events never rebind the session, so the parent is still held to its open answer"

### Main Session Started With an Agent Type
- Input: `claude --agent reviewer`로 시작한 주 세션. 이벤트에 `agent_type`만 있고 `agent_id`는 없음
- Steps: `subagentOf()`는 `agent_id`가 있을 때만 서브에이전트로 봄
- Result: 부모와 똑같이 기록할 수 있음
- Test: `hooks-test.mjs` → "subagentOf tells a subagent from its parent, and from a main session started with --agent"

### Hooks Installed Before the Guard
- Input: `PreToolUse`가 없는 이전 버전의 훅 설정
- Steps: `detectHookStatus()`가 필요한 이벤트를 모두 확인
- Result: 설치되지 않은 것으로 표시하고, 다시 설치하면 정상으로 바뀜
- Test: `hooks-test.mjs` → "an install made before the subagent guard counts as missing until it is installed again"
