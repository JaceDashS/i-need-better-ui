# Data Flow

[Documentation Index](../00-index.md)

## Start and Registration

1. 에이전트가 프로젝트 폴더에서 `ineedbetterui`를 백그라운드로 실행하면 서버가 주소를 출력합니다.
2. `ineedbetterui register --model <model>` → `POST /api/agents` → `{agent, token}`
3. 이후 모든 명령은 `--token`(또는 `INEEDBETTERUI_TOKEN`)을 넘깁니다.

## One Question From Start to Reply

```mermaid
sequenceDiagram
  participant U as 사용자
  participant A as 에이전트
  participant C as CLI
  participant S as 서버
  participant P as 페이지
  U->>A: 메시지
  A->>C: record question --raw --cleaned
  C->>S: POST /api/entries {kind:question, knownHead}
  S-->>P: SSE {head, state}
  S-->>C: entry, brief, sync, next
  C->>C: sync.head 저장
  A->>C: progress "..."
  C->>S: POST /api/progress (기록 안 됨)
  S-->>P: SSE {head, state}
  opt 사용자에게 줄 파일
    A->>C: attach <path>
    C->>S: POST /api/files
    S-->>C: file.markdown 링크
  end
  alt Add reply 꺼짐
    A->>C: record done|report|decision|error|other --file reply.md
    C->>S: POST /api/entries
  else Add reply 켜짐 (brief.replyTo)
    A->>S: GET /api/entries/:id, 이어서 POST /api/pin/edit {old,new} 또는 {edits}
  end
  S-->>P: SSE {head, state}
  S-->>C: entry, sync, next (답변 닫힘)
```

- **질문**: `rawBody`와 `cleanedBody`를 담은 `POST /api/entries`입니다. 저장되는 `body`는 `questionMode`를 따릅니다. 다른 에이전트가 답하는 중이면 `409`로 거부됩니다. 답변이 열린 동안 같은 텍스트로, 또는 같은 `clientRef`로 다시 보내면 기존 항목을 돌려줍니다(`deduplicated: true`). 응답에는 `brief`(`replyLimit`, Add reply가 켜져 있으면 `replyTo`, 진행 중인 개요 단계 `{no, title, description?}`, 종류별 `unseen` 개수), `sync`, `next`가 들어 있습니다.
- **진행 상태**: `POST /api/progress {text}`(최대 200자)는 `runtime.progress`를 정하고, 10분 잠금 시간을 다시 재고, 페이지에 알립니다. 아무것도 기록하지 않습니다. `wait: true`면 응답을 미뤄 두었다가, 3분 동안 progress가 없으면 `waited: "prompt"`, 사용자가 취소하면 바로 `"cancelled"`, 그 밖에 답변이 닫히면 `"closed"`, 새 `wait`가 오면 `"replaced"`로 답합니다. `wait` 없는 progress는 시계만 다시 재고 열린 요청은 그대로 둡니다. 5분 동안 progress가 없으면 `answering.quiet`가 켜지고 페이지가 빨간 글씨로 알립니다. 다음 progress가 오면 꺼집니다([lib/answer-watch.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/answer-watch.mjs)).
- **첨부**: `POST /api/files {name, content(base64)}`(최대 20 MB)는 답변에 넣을 `/api/files/<id>/<name>` 링크를 돌려줍니다. 이름과 내용이 같은 파일이 이미 있으면 새로 복사하지 않고 그 링크를 돌려줍니다(`deduplicated: true`).
- **답변**: 질문이 아닌 `kind`와 `body`를 담은 `POST /api/entries`입니다. 열린 답변이 없을 때, 다른 에이전트가 답하는 중일 때, `maxResponseChars`를 넘을 때, Add reply가 켜져 있을 때 거부됩니다. 진행 중인 개요 단계는 `outlineNo`로 저장되고, 이 항목이 답변을 닫습니다. 같은 `clientRef`로, 또는 답변이 닫힌 뒤 마지막 항목인 자기 답변과 `kind`, `heading`, 본문이 같게 다시 보내면 그 답변을 돌려줍니다(`deduplicated: true`).
- **후속 결과**: 이미 답한 질문의 ID를 `followUp`에 담은 답변입니다. 열린 답변이 없거나 다른 에이전트가 답하는 중이어도 기록하고, `answering`은 바꾸지 않습니다([후속 결과 설계](../design/recording/20-subagents.md#follow-up-results)).
- **Add reply와 고정 문서 편집**: 사용자가 답변을 고정하고 Add reply를 켜면(`pin-reply` 이벤트), 에이전트의 답변은 `{old, new}`나 `{edits:[...]}`를 담은 `POST /api/pin/edit`이어야 합니다. 각 `old`는 정확히 한 번 나와야 하고 서로 겹치면 안 됩니다. 서버는 `revises`와 새 본문 전체를 담은 새 항목을 쓰고, 고정을 그 항목으로 옮기는 `pin` 이벤트를 씁니다. Add reply를 계속 켜 두면 `pinReply` 대상이 새 수정본을 따라가고, 아니면 답변 하나로 꺼집니다. 같은 `clientRef`로, 또는 마지막 항목인 자기 수정본과 같은 `old`/`new`로 다시 보내면 다른 검사보다 먼저 그 수정본을 돌려줍니다.
- **개요**(선택): `PATCH /api/outline {items, version}`이 단계를 정합니다. 각 항목은 `{no, title, type}`에 더해 에이전트용 선택 필드 `description`(Markdown, 공백 제거 후 최대 4,000자, 페이지 응답에서는 제외)을 가질 수 있습니다. 개요가 이미 있으면 현재 `version`이 필요하고, 에이전트는 항목을 지우거나 시작된 항목의 번호를 바꿀 수 없습니다. `PATCH /api/outline/status`는 하위 항목이 없는 항목을 `pending` ↔ `active` ↔ `done`으로 한 단계씩 옮기며, `active`로 옮길 때 호출한 에이전트·세션의 점유 잠금(`claim`)을 기록합니다. 다른 에이전트가 신선한 잠금(마지막 하트비트 후 10분 미만)을 가진 항목은 `409`로 거부됩니다. 두 요청 모두 적용한 결과가 지금 개요와 같으면 `version`과 상관없이 아무것도 쓰지 않고 `deduplicated: true`를 돌려줍니다. 여러 로컬 서버가 한 개요를 공유할 때는 `ineedbetterui outline link --port <port>`(`POST /api/outline/link`, [lib/outline-link.mjs](../../plugins/ineedbetterui/skills/ineedbetterui/lib/outline-link.mjs))로 허브 포트에 연결해 개요 읽기와 상태 변경을 프록시합니다.

## When Context Is Short

- 이전 묶음: `ineedbetterui messages --beforeHead <sync.messageBatch.beforeHead>` → `GET /api/messages?beforeHead=...&limit=...`. `batch.messages`(`hash`가 붙은 전체 항목), `hasMore`, 다음 호출용 `nextBeforeHead`를 돌려줍니다.
- 항목 하나: `GET /api/entries/:id`가 항목 하나를 통째로 돌려줍니다. 고정 문서를 편집하기 전에 읽을 때도 씁니다.
- 페이지와 `status`의 페이징: `GET /api/entries?last=N`, `?before=<id>&limit=N`, `?after=<id>`, `&full=1`, `?replyTo=<id>`

## After Losing Context

`ineedbetterui status`는 토큰이 필요 없습니다. `project.json`, `GET /api/health`, `GET /api/state`, `GET /api/agents`, 최근 `messageBatchSize`개 항목을 읽어 다음을 출력합니다: 서버, 등록된 에이전트와 토큰·질문 수, 답하고 있는 에이전트, 개요, 고정, 본문이 담긴 `recent` 항목, `next` 안내. 전에 등록한 대화는 예전 토큰을 다시 쓰고, 새 대화는 자기 이름으로 등록합니다. head를 모르는 에이전트는 다음 `sync`에서 마지막 초기화 이후의 대화를 받습니다(상태 `none` 또는 `unknown`).

## APIs the Page Uses

| 동작 | API |
|---|---|
| 처음 불러오기와 위로 스크롤 | `GET /api/state`, `GET /api/entries?last=N&full=1`, `?before=<id>` |
| 실시간 갱신 | `GET /api/events`(SSE), `GET /api/sync?knownHead=&limit=0`, `GET /api/entries?after=` |
| 고정 패널 | `GET /api/entries/:id`, `GET /api/entries?replyTo=<id>&full=1` |
| 고정·고정 해제 | `POST /api/pin {target}` |
| Add reply 스위치 | `POST /api/pin/reply {active, persistent}` |
| 설정 | `PATCH /api/settings {questionMode, maxResponseChars, messageBatchSize}`(브로드캐스트 모드에서는 `broadcast` 추가) |
| 개요 포트 연결·해제 및 잠금 해제 | `GET`/`POST`/`DELETE /api/outline/link`, `POST /api/outline/release` |
| 개요 지우기 | `DELETE /api/outline` |
| 답변 취소 | `POST /api/answer/cancel` |
| 초기화 | `POST /api/reset {confirm:true}` |
| `file:` 링크 | `GET /api/local?path=`(보기, 최대 1 MB 텍스트), `POST /api/local/open {path, line}`(`INEEDBETTERUI_EDITOR`의 편집기, 기본 `code`) |
| 첨부 파일 | `GET /api/files/:id/:name` |
| 메시지 고정 사이드 채팅 | `GET /api/threads?anchorEntryId=`, `POST /api/threads`, `GET /api/threads/:id/context`, `POST /api/threads/:id/messages`(앵커 항목까지만 잘라낸 문맥으로 독립 에이전트 소환) |

질문 저장 필드와 API 응답 필드는 다릅니다. 저장은 두 형태와 기록 당시 설정을 유지하고, 모든 응답은 조회 시점 설정으로 선택한 본문 하나만 전달합니다. 전체 규칙과 예외는 [동기화 문서](50-sync.md#question-body-rules)를 따릅니다.
