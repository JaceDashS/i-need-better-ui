# Subagents

[Recording Scenarios](00-index.md)

## Subagent Scenarios

- Design: [Subagent Write Guard](../../../design/recording/20-subagents.md#subagent-write-guard), [Follow-up Results](../../../design/recording/20-subagents.md#follow-up-results), [Subagent Activity](../../../design/recording/20-subagents.md#subagent-activity)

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

### Result Arrives After the Reply
- Input: 부모가 `a-1`에 답한 뒤 서브에이전트의 결과가 도착. `followUp: "a-1"`로 기록
- Steps: `checkFollowUp()` 통과 → 항목 추가 → 답변 상태는 그대로
- Result: `201`, `followUp: "a-1"`. 여러 번 추가할 수 있고, 같은 내용을 다시 보내면 한 항목
- Test: `subagents-test.mjs` → "a background result is recorded as a follow-up to its question", "the same follow-up sent again is one entry", "a question can take more than one follow-up"

### Follow-up While Another Agent Answers
- Input: 다른 에이전트가 `a-9`에 답변 중이고 진행 상태가 표시된 상태에서 부모가 `a-1`의 후속 결과를 기록
- Steps: `refuseOtherAnswer()`를 거치지 않음 → `answering`, `progress`를 바꾸지 않음
- Result: `201`. `a-9`의 답변과 진행 상태가 그대로 유지됨
- Test: `subagents-test.mjs` → "a follow-up leaves the answer another agent is giving, and its progress, alone"

### Follow-up With Add Reply On
- Input: 고정 문서의 답글 추가가 켜진 상태에서 후속 결과를 기록
- Steps: 고정 문서 편집을 요구하지 않고 별도 항목으로 추가
- Result: `201`, 답글 추가는 켜진 채로 남음
- Test: `subagents-test.mjs` → "a follow-up neither edits the pinned document nor uses up Add reply"

### Follow-up to an Unsuitable Target
- Input: 아직 답변을 기다리는 질문, 취소된 질문, 다른 에이전트가 답한 질문, 없는 ID, 질문이 아닌 항목
- Steps: `checkFollowUp()`이 거부
- Result: 앞의 셋은 `409`, 뒤의 둘은 `400`. 아무것도 기록되지 않음
- Test: `subagents-test.mjs` → "a follow-up to a question still waiting for its reply is refused", "only the agent that answered the question can follow it up", "a cancelled, unknown or non-question target, a question and an overlong text are refused"

### Background Result Prompt in Claude Code
- Input: `<task-notification>`으로 시작하는 `UserPromptSubmit`. 결과 본문에 `ineedbetterui`가 들어 있음
- Steps: 백그라운드 결과로 구분 → 세션을 새로 활성화하지 않음 → 이미 기록 중이면 후속 결과 안내를 넣음
- Result: 질문으로 기록하라는 알림이 나오지 않음
- Test: `subagents-test.mjs` → "a background result does not switch recording on, even when it names ineedbetterui", "a background result is not announced as a user message to record"

### Long Subagent Work Keeps the Answer
- Input: 마지막 진행 상태에서 10분이 넘게 지난 답변. 서브에이전트가 계속 도구를 사용
- Steps: 활동 보고 → `answering.activeAt` 갱신 → `answerLocked()`가 나중 시각을 기준으로 판단
- Result: 답변이 열려 있고, 다른 에이전트의 질문은 `409`. `since`는 그대로
- Test: `subagents-test.mjs` → "an answer whose subagent is still at work stays locked past ten minutes", "a working subagent is counted and takes back the overdue mark, without moving the agent's own clock"

### Subagent Work Keeps the Outline Claim
- Input: 부모가 개요 1번을 점유한 상태에서 서브에이전트가 연속으로 도구를 사용
- Steps: 첫 활동이 점유를 갱신 → 1분 안의 다음 활동은 갱신하지 않음
- Result: 점유가 유지되고, 도구를 쓸 때마다 기록 파일에 줄이 늘지 않음
- Test: `subagents-test.mjs` → "subagent work keeps the parent's outline claim, without a transcript line per tool call"

### Interrupted Subagent Leaves the Count
- Input: 사용자가 중단하여 `SubagentStop`이 오지 않음
- Steps: Claude Code는 다음 `Stop`의 `background_tasks`로 수를 교체. 다른 도구는 10분 뒤 제외
- Result: 끝난 서브에이전트가 작업 중으로 남지 않음
- Test: `subagents-test.mjs` → "subagents missed by an interruption are cleared at the next Stop", "a subagent that went silent without a stop event is dropped, a working one stays"

### Antigravity Subagent Waits for Its Own Subagents
- Input: 서브에이전트의 `Stop`에 `fullyIdle: false`
- Steps: 종료가 아니라 활동으로 처리 → `fullyIdle: true`인 `Stop`에서 종료
- Result: 완전히 끝날 때까지 작업 중으로 셈
- Test: `subagents-test.mjs` → "an Antigravity subagent counts from its first call until it is fully idle"

### Codex Subagent Uses Another Name
- Input: Codex 서브에이전트가 작업 중이고, `agent_id` 없는 `PreToolUse`에서 `ineedbetterui register`를 실행
- Steps: 세션의 에이전트에 작업 중인 서브에이전트가 있는지 조회 → 다른 이름을 쓰는 쓰기 명령이면 거부
- Result: 거부. 부모 토큰을 쓴 명령과 서브에이전트가 없을 때의 명령은 통과
- Test: `subagents-test.mjs` → "while Codex subagents run, only a write under another name is refused"
