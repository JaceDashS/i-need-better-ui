# Broken Text

[Recording Design](00-index.md)

## Broken Text Check

에이전트가 보낸 텍스트가 오는 길에 인코딩이 깨지면 화면에 깨진 줄이 그대로 뜨고 에이전트는 알 수 없습니다. 예를 들어 Windows의 Git Bash가 한글 인수를 ANSI 코드페이지(cp949)로 다시 인코딩하는 경우입니다. 그래서 CLI와 서버 둘 다 깨진 텍스트를 받으면 거부하고, 다시 보내는 방법을 알려 줍니다.

- Input: CLI 인수로 받은 텍스트(`progress` 텍스트, `--text`, `--raw`, `--cleaned`, `--heading`, `record`의 위치 인수), 그리고 모든 쓰기 요청의 JSON 본문
- Output: 정상이면 그대로 전달합니다. 깨졌으면 CLI는 아무것도 보내지 않고 종료 코드 1로 끝나며 첫 코드포인트들을 보여 줍니다. 서버는 `400`과 함께 깨진 필드의 경로를 알려 줍니다(`text`, `heading`, `edits[0].new` 등).
- Code:
  - `plugins/ineedbetterui/skills/ineedbetterui/lib/checks.mjs` → `brokenTextPath()`, `BROKEN_TEXT_HINT`
  - `plugins/ineedbetterui/skills/ineedbetterui/ineedbetterui.mjs` → `readJson()`: 본문을 파싱한 뒤 검사하므로 모든 라우트에 적용됩니다
  - `bin/ineedbetterui.mjs` → `argumentText()`: 인수로 받은 텍스트만 검사하고, 파일과 표준 입력은 검사하지 않습니다
- Steps: 판정 기준은 코드포인트입니다. 짝이 없는 UTF-16 서러게이트는 정상 텍스트에 나올 수 없으므로 양쪽에서 거부합니다. U+FFFD는 CLI 인수에서만 거부합니다. Linux와 macOS에서는 깨진 인수가 U+FFFD로 들어오고, Windows도 짝 없는 서러게이트를 명령줄에서 U+FFFD로 바꿉니다. 반면 답변 본문이나 파일에는 U+FFFD가 의도적으로 인용될 수 있습니다.
- Limit: `0x5360`처럼 형태가 올바른 문자로 바뀐 깨짐(mojibake)은 구분할 수 없습니다.

```mermaid
flowchart LR
    A["progress 한글 인수"] --> B{"argumentText: 서러게이트나 U+FFFD?"}
    B -- "있음" --> E["전송하지 않고 --file - 안내"]
    B -- "없음" --> C{"readJson: 짝 없는 서러게이트?"}
    C -- "있음" --> G["400과 필드 경로"]
    C -- "없음" --> F["표시하거나 기록"]
```

- Scenario: Git Bash에서 `ineedbetterui progress "한글"`을 보냈는데 인수가 `U+FFFD U+5360 …`으로 도착했습니다 → `argumentText()`가 거부하고 `--file -`와 heredoc을 안내합니다 → 에이전트가 표준 입력으로 다시 보내고, 페이지에 정상으로 표시됩니다.
- All scenarios: [Broken Text Scenarios](../../testing/scenarios/recording/10-broken-text.md#broken-text-scenarios)
- Architecture: [Module Map](../../architecture/40-modules.md#server-modules)
- Command reference: [reference.md](../../../plugins/ineedbetterui/skills/ineedbetterui/references/reference.md#34-recording-from-the-command-line)
