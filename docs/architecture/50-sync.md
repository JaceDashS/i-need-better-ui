# Sync

[Documentation Index](../00-index.md)

성공한 모든 쓰기는 `sync = syncResult(runtime, knownHead, {ownHash})`([lib/sync.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/sync.mjs))를 돌려줍니다. `GET /api/sync?knownHead=`는 쓰기 없이 같은 결과를 돌려줍니다.

- **knownHead**: `hashIndex`에서 찾습니다. 알면 그 뒤의 이벤트를, 모르거나 없으면 `lastResetIndex` 뒤의 이벤트를 돌려줍니다. `status`는 `current`, `behind`, `unknown`(서버가 모르는 head), `none`(head를 보내지 않음) 중 하나입니다.
- **ownHash 제외**: 요청 자신이 쓴 이벤트는 `unseen`에서 뺍니다. 에이전트가 자기 쓰기를 새 소식으로 보지 않게 합니다.
- **messageBatchSize 상한**: `current.messageBatchSize`(기본 20, `0`은 무제한, `GET /api/sync`에서는 `limit`가 우선)가 `unseen`의 *항목* 수를 제한합니다. 더 많으면 `unseen`은 마지막 N개 항목 중 첫 항목부터 시작해 그 뒤의 모든 이벤트를 담고, `truncated`가 참이 됩니다. `unseenCount`는 언제나 안 본 이벤트 전체를 셉니다.
- **본문**: `unseen` 항목은 종류마다 필요한 필드만 담은 요약입니다. 항목과 수정본은 전체 `body`를 담고(질문은 `questionMode`도), 고정 문서 편집은 문서 전체 대신 `old`/`new`나 `edits`가 담긴 `revises`를 담습니다.
- **messageBatch**: `{count, hasMore, beforeHead}`. `beforeHead`는 보여 준 가장 오래된 항목의 해시(보여 준 항목이 없으면 자기 head나 현재 head)이며, 마지막 초기화 뒤에 더 오래된 항목이 있을 때만 정해집니다. `GET /api/messages`의 커서이고, 그 응답의 `nextBeforeHead`로 더 이전으로 갑니다.
- **next**: `nextHint()`가 상황에 맞는 한 줄을 만듭니다. 뒤처졌거나 위치를 잃었을 때 `sync.unseen`을 읽는 법, `hasMore`일 때 `messages --beforeHead` 명령, 그리고 지금 할 일(답변 종류 순서와 `maxResponseChars`를 담은 답변 기록, Add reply가 켜져 있으면 고정 항목 편집, 답변이 취소되었으면 멈춤, 다음 메시지를 질문으로 기록)을 알려 주고 개요 단계 안내를 덧붙입니다.
- **리마인더**: 페이지가 아닌 에이전트용 응답에는 기록 규칙을 다시 적은 한 줄짜리 `reminder` 필드가 붙습니다. 또 `nextHint()`는 head를 모르는 에이전트의 첫 쓰기와 그 에이전트가 기록한 10번째 질문마다(`REMINDER_EVERY`) 더 긴 `REMINDER` 문구를 붙입니다. 페이지(`res.fromPage`)는 둘 다 받지 않고, 전송 단계에서 거부된 요청에도 `reminder`가 붙지 않습니다.
- **brief**(질문에만): `answerBrief()`가 답변이 지켜야 할 것을 요약합니다. `replyLimit`, `replyTo`, 진행 중인 개요 단계, 안 본 이벤트 종류별 개수(`in: "sync.unseen"`)입니다.

이 과정을 싸게 만드는 것은 CLI입니다. head 저장소 덕분에 각 쓰기는 보통 그 에이전트의 이전 쓰기 이후에 일어난 일만 돌려줍니다.

## Question Body Rules

모든 조회는 **조회 시점 프로젝트 설정**을 사용합니다. `questionMode=cleaned`이면 AI 정리본, `raw`이면 원문을 `body`로 전달하며, `questionMode`도 현재 값을 나타냅니다. 자동 `sync.unseen`, 직접 sync 조회, 이전 배치, 전체/단건 항목 조회, CLI `status`·`messages`, 새 기록 및 중복 기록 응답 모두 같은 규칙입니다. 응답에는 원문과 정리본을 함께 넣지 않습니다. 본문 없는 메타데이터 조회는 그대로입니다.

저장할 때는 두 형태와 당시 설정·본문을 유지합니다. 조회용 변환은 저장 이벤트, 해시, ID, 커서를 바꾸지 않습니다. 과거 기록에 선택한 형태가 없거나 빈 문자열이면 저장된 `body`, 그것도 없으면 빈 문자열로 대체합니다. 답변·고정 문서 패치에는 이 선택을 적용하지 않습니다. 이미 전달한 내용은 소급 변경할 수 없으므로 설정 변경 후 다시 조회해야 합니다.

설정은 프로젝트 전체에서 공유되고 재시작 후에도 유지됩니다. 로컬·브로드캐스트·독립 튜토리얼 서버가 동일한 코어 규칙을 따릅니다. 브라우저도 선택된 본문만 받으며, 설정 변경 시 이미 불러온 질문을 다시 조회합니다. 불러온 과거 항목을 유지하고 화면 위치를 복원합니다. 서로 다른 요청 사이에 설정이 바뀔 수 있으므로 각 응답은 해당 요청을 처리한 시점의 설정을 따릅니다.

구현은 `questionBody()`와 `publicEntry()`로 모읍니다. API 컨텍스트는 현재 런타임 설정을 전달하며, 자동 sync도 같은 선택 함수를 사용합니다. 상세 계약은 [reference.md의 Question mode](../../plugins/ineedbetterui/skills/ineedbetterui/references/reference.md#61-question-mode)에 있습니다.
