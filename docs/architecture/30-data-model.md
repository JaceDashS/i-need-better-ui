# Data Model

[Documentation Index](../00-index.md)

## Records Folder

`recordsDirFor(project)`는 `<project>/node_modules/.ineedbetterui/`입니다.

| 파일 | 내용 |
|---|---|
| `transcript.jsonl` | 덧붙이기만 하는 이벤트 로그. 한 줄에 JSON 객체 하나 |
| `project.json` | `app`, `sessionId`, `projectPath`, 시각, `server`(실행 중일 때), `agents`(토큰별). 임시 파일을 거쳐 원자적으로 씀 |
| `cli-heads.json` | CLI head 저장소. 토큰 → head |
| `files/<id>/<name>` | 첨부 파일(`POST /api/files`). 올릴 때 복사함 |
| `open.html` | 실행 중인 페이지로 이동 |
| `start.lock` | 시작 직렬화용. 잠깐만 존재 |
| `.gitignore` | `*`. `node_modules` 규칙 밖에서도 폴더가 무시되게 함 |

## Events

모든 쓰기는 `appendEvent(event)`입니다. 줄을 덧붙인 뒤 `ingestLine()`([lib/transcript.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/transcript.mjs))에 넣습니다. 덧붙이기 전에 파일 바이트를 마지막으로 쓴 바이트(`runtime.fileBytes`)와 비교하고, 다르면 파일 전체를 다시 재생합니다. 손으로 고친 내용이나 다른 프로세스의 쓰기도 이렇게 반영됩니다.

이벤트 종류(`t`):

| 구분 | 종류 | 효과 |
|---|---|---|
| 체인 | `entry` | 질문 또는 답변(`id` `a-<n>`, `kind`, `body`, 질문은 `rawBody`/`cleanedBody`/`questionMode`, `agent`, `outlineNo`, `clientRef`, 후속 결과는 `followUp`, 고정 문서 편집은 `revises` + `patch`/`patches`) |
| 체인 | `cancel`(예전 이름 `turn`) | 사용자가 열린 답변을 취소함. 질문에 `cancelled` 표시 |
| 체인 | `reset` | 빈 대화로 새로 시작 |
| 체인(이전 형식) | `note`, `revision` | 재생은 되지만 API는 새로 받지 않음 |
| 상태 전환 | `pin`, `pin-reply`(예전 이름 `reply-target`), `settings`, `outline`, `outline-heartbeat`, `broadcast`, `thread`, `thread-entry` | 현재 값을 바꿈. 해시에 포함되지 않음 |

## Hash Chain and Head

- 체인 이벤트는 head를 늘립니다. `head = sha256(이전 head + "\n" + 줄)`의 앞 16자리 16진수이고, 시작 head는 `0000000000000000`입니다. `hashIndex`는 모든 head를 이벤트 위치에 대응시킵니다.
- 상태 전환은 head를 바꾸지 않고 `stateVersion`(`outline`이면 `outlineVersion`도)을 올립니다. 이때 `appendEvent()`는 `null`을 돌려주므로 sync에서 제외할 자기 해시가 없습니다.
- 에이전트의 위치는 마지막으로 본 head(`knownHead`)입니다. 그 뒤의 이벤트는 그 에이전트에게 "안 본" 이벤트입니다.

## Replaying Into the Runtime

`loadRuntime(bytes)`는 모든 줄을 `runtime`으로 재생합니다.

- `events`(체인 이벤트의 `{hash, event}`), `head`, `hashIndex`, `fileBytes`
- `allEntries`(초기화 이전을 포함한 모든 항목), `nextEntryNo`, `nextThreadNo`, `nextThreadEntryNo`(초기화해도 항목·스레드 ID는 반복되지 않음), `clientRefs`(중복 제거), `questionCount`(에이전트별. 리마인더 주기와 `/api/agents`에 사용)
- `lastResetIndex`, `outlineVersion`, `stateVersion`, `progress`(메모리에만 있음. 후속 결과가 아닌 다음 항목이 지움)
- `current`: 마지막 초기화 이후의 대화. `entries`, `byId`, `threads`(메시지 앵커별 사이드 스레드와 독립 `answering` 상태), `outline.items`, `pin`, `pinReply`, `pinReplyPersistent`, `questionMode`, `maxResponseChars`(기본 3000), `messageBatchSize`(기본 20), `broadcast`, `answering`(`open`, `since`, `agent`, `question`, `cancelled`)

질문은 `answering`을 열고, 다른 항목은 닫습니다. `followUp`이 있는 후속 결과는 열린 답변과 Add reply를 그대로 둡니다. 10분 동안 쓰기가 없으면 잠금이 만료되며, `POST /api/progress`가 이 시간을 다시 잽니다. 서브에이전트 활동은 메모리에만 있는 `answering.activeAt`을 갱신해 잠금을 유지하고, `since`는 바꾸지 않습니다.

## Reset

`reset` 이벤트는 `lastResetIndex`를 정하고 `current`, `questionCount`, `clientRefs`를 비웁니다. 파일의 줄은 모두 남습니다. sync와 메시지 묶음은 `lastResetIndex` 이전을 보지 않습니다. head를 모르는 에이전트는 초기화 이후의 대화를 받고, `GET /api/messages`는 초기화 이전의 `beforeHead`에 `409`로 답합니다. 초기화는 페이지에서만 할 수 있고, 답변이 열려 있으면 거부됩니다.

질문 저장 필드와 API 응답 필드는 다릅니다. 저장은 두 형태와 기록 당시 설정을 유지하고, 모든 응답은 조회 시점 설정으로 선택한 본문 하나만 전달합니다. 전체 규칙과 예외는 [동기화 문서](50-sync.md#question-body-rules)를 따릅니다.
