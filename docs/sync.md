# 동기화

[개발 문서 목차](README.md)

성공한 모든 쓰기는 `sync = syncResult(runtime, knownHead, {ownHash})`([lib/sync.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/sync.mjs))를 돌려줍니다. `GET /api/sync?knownHead=`는 쓰기 없이 같은 결과를 돌려줍니다.

- **knownHead**: `hashIndex`에서 찾습니다. 알면 그 뒤의 이벤트를, 모르거나 없으면 `lastResetIndex` 뒤의 이벤트를 돌려줍니다. `status`는 `current`, `behind`, `unknown`(서버가 모르는 head), `none`(head를 보내지 않음) 중 하나입니다.
- **ownHash 제외**: 요청 자신이 쓴 이벤트는 `unseen`에서 뺍니다. 에이전트가 자기 쓰기를 새 소식으로 보지 않게 합니다.
- **messageBatchSize 상한**: `current.messageBatchSize`(기본 20, `0`은 무제한, `GET /api/sync`에서는 `limit`가 우선)가 `unseen`의 *항목* 수를 제한합니다. 더 많으면 `unseen`은 마지막 N개 항목 중 첫 항목부터 시작해 그 뒤의 모든 이벤트를 담고, `truncated`가 참이 됩니다. `unseenCount`는 언제나 안 본 이벤트 전체를 셉니다.
- **본문**: `unseen` 항목은 종류마다 필요한 필드만 담은 요약입니다. 항목과 수정본은 전체 `body`를 담고(질문은 `questionMode`도), 고정 문서 편집은 문서 전체 대신 `old`/`new`나 `edits`가 담긴 `revises`를 담습니다.
- **messageBatch**: `{count, hasMore, beforeHead}`. `beforeHead`는 보여 준 가장 오래된 항목의 해시(보여 준 항목이 없으면 자기 head나 현재 head)이며, 마지막 초기화 뒤에 더 오래된 항목이 있을 때만 정해집니다. `GET /api/messages`의 커서이고, 그 응답의 `nextBeforeHead`로 더 이전으로 갑니다.
- **next**: `nextHint()`가 상황에 맞는 한 줄을 만듭니다. 뒤처졌거나 위치를 잃었을 때 `sync.unseen`을 읽는 법, `hasMore`일 때 `messages --beforeHead` 명령, 그리고 지금 할 일(답변 종류 순서와 `maxResponseChars`를 담은 답변 기록, Add reply가 켜져 있으면 고정 항목 편집, 답변이 취소되었으면 멈춤, 다음 메시지를 질문으로 기록)을 알려 주고 개요 단계 안내를 덧붙입니다.
- **리마인더**: 페이지가 아닌 에이전트용 응답에는 기록 규칙을 다시 적은 한 줄짜리 `reminder` 필드가 붙습니다. 또 `nextHint()`는 head를 모르는 에이전트의 첫 쓰기와 그 에이전트가 기록한 10번째 질문마다(`REMINDER_EVERY`) 더 긴 `REMINDER` 문구를 붙입니다. 페이지(`res.fromPage`)는 둘 다 받지 않고, 전송 단계에서 거부된 요청에도 `reminder`가 붙지 않습니다.
- **brief**(질문에만): `answerBrief()`가 답변이 지켜야 할 것을 요약합니다. `replyLimit`, `replyTo`, 진행 중인 개요 단계, 안 본 이벤트 종류별 개수(`in: "sync.unseen"`)입니다.

이 과정을 싸게 만드는 것은 CLI입니다. head 저장소 덕분에 각 쓰기는 보통 그 에이전트의 이전 쓰기 이후에 일어난 일만 돌려줍니다.
