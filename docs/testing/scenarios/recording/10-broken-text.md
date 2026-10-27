# Broken Text

[Recording Scenarios](00-index.md)

## Broken Text Scenarios

- Design: [Broken Text Design](../../../design/recording/10-broken-text.md#broken-text-check)

### Broken Progress Argument
- Input: 답변이 열린 상태에서 `ineedbetterui progress "�� 중입니다"`
- Steps: `argumentText()`가 U+FFFD를 찾음 → 서버에 보내지 않음
- Result: 종료 코드가 0이 아니고, 출력에 `arrived broken (U+FFFD U+FFFD`와 `--file -`가 있음
- Test: `cli-test.mjs` → "progress with a broken argument sends nothing and says to use --file -"

### Lone Surrogate Argument on Windows
- Input: Windows에서 `progress "\udced占 x"`를 인수로 받은 경우. 피드백에서 Git Bash가 넘긴 "한글"의 첫 코드포인트가 `0xDCED`였습니다.
- Steps: Windows가 명령줄에서 짝 없는 서러게이트를 U+FFFD로 바꿈 → `argumentText()`가 거부
- Result: 종료 코드 1, `The progress text arrived broken (U+FFFD U+5360 U+0020 ...)`
- Test: 수동 확인(2026-10-28, Windows 11, Node 24.14.0). 자동 테스트는 위의 U+FFFD 경우로 확인합니다.

### Progress From Standard Input
- Input: `ineedbetterui progress --file -`에 표준 입력으로 `테스트 실행 중`을 전달
- Steps: `readStdin()`이 UTF-8로 읽음 → 검사하지 않고 전송
- Result: `state.answering.progress`가 `테스트 실행 중`과 정확히 같음
- Test: `cli-test.mjs` → "progress from standard input keeps non-ASCII exactly"

### Lone Surrogate in a Request Body
- Input: `POST /api/progress {"text":"\udced占 reading"}`, `POST /api/entries {"kind":"report","body":"ok","heading":"x\udced"}`
- Steps: `readJson()`이 파싱한 뒤 `brokenTextPath()`가 첫 번째로 깨진 필드를 찾음
- Result: `400`, 오류가 `text has a lone surrogate` 또는 `heading has a lone surrogate`로 시작하고 `--file -`를 안내함. progress는 바뀌지 않고 아무것도 기록되지 않음
- Test: `core-test.mjs` → "text with a lone surrogate is refused with how to resend it, and not shown", "a lone surrogate anywhere in the body is refused, with where it is"

### Terminal Shows Correct Text as Broken
- Input: cp949 터미널에 정상 UTF-8 값을 출력함
- Steps: 화면에는 깨져 보이지만, 코드포인트나 해시를 원본과 비교함
- Result: 값이 같으면 정상으로 판정함. 출력 모양만 보고 다시 보내지 않음
- Test: 없음(판정 규칙이며 SKILL.md와 reference.md에 적혀 있음)
