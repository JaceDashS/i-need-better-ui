# Setup Scenarios

[Recording Scenarios](00-index.md) · [Setup Design](../../../design/recording/50-setup.md)

## First Run Through Npx

- Input: Claude Code와 Codex가 있고 전역 패키지가 없는 컴퓨터
- Steps: `npx @jace-s/ineedbetterui@latest setup --yes --broadcast`
- Result: 전역 명령, 스킬, 훅, LAN 공유 패키지가 설치되고 훅은 `npx` 캐시가 아닌 전역 복사본을 실행
- Test: `tests/setup-test.mjs` → "the hooks run the installed copy, not the npx cache"

## Default Answers

- Input: 모든 질문에 Enter
- Steps: 발견된 에이전트 선택 → 훅 예 → LAN 공유 아니요 → 계속
- Result: 발견된 에이전트에만 스킬과 훅을 설치. 다른 설정과 훅은 유지
- Test: `tests/setup-test.mjs` → "Enter on every question sets up the agents found on this computer with hooks"

## Changed Choice

- Input: Codex와 Claude Code를 고른 뒤 다시 실행해 Codex와 Antigravity 선택, 훅 아니요
- Steps: 계획에 제거할 에이전트 표시 → 계속
- Result: Claude Code의 스킬과 모든 훅이 제거되고 Antigravity에 스킬이 생김
- Test: `tests/setup-test.mjs` → "running setup again moves to the new choice"

## Update Follows the Choice

- Input: Claude Code를 고르지 않은 상태에서 패키지 업데이트
- Steps: 설치 스크립트가 저장된 선택을 읽음
- Result: Claude Code에 스킬을 다시 만들지 않음
- Test: `tests/setup-test.mjs` → "an update installs only into the chosen agents"

## Cancelled Setup

- Input: 마지막 확인에서 아니요, 또는 질문 중 Ctrl+C, Esc, 입력 끊김
- Steps: 설치 전에 종료
- Result: 아무 파일도 바뀌지 않음
- Test: `tests/setup-test.mjs` → "nothing changes when setup is declined"

## Interrupted Installation

- Input: 전역 명령을 설치하는 동안 Ctrl+C
- Steps: npm과 setup이 함께 멈춤
- Result: 다시 실행하라고 안내하고 커서와 키 입력이 정상으로 돌아옴. 에이전트 설정은 바뀌지 않음

## No Agent Selected

- Input: 목록에서 모두 끄고 Enter
- Steps: 안내를 표시하고 같은 질문에 머묾 → 하나 이상 고르고 Enter
- Result: 고른 에이전트로 다음 질문 진행
- Test: `tests/setup-test.mjs` → "the list needs one agent, and other keys do nothing"

## Narrow Terminal

- Input: 44칸 너비 창에서 설정
- Steps: 키를 누를 때마다 질문을 다시 그림
- Result: 이전에 그린 줄이 남지 않고, 답한 질문이 한 번씩만 보임
- Test: `tests/setup-test.mjs` → "a narrow terminal is redrawn without leftovers"

## Console With Wide Symbols

- Input: 기호를 두 칸으로 그리는 옛 콘솔
- Steps: 기호를 그리고 커서 위치 확인 → 예상보다 오른쪽
- Result: 질문 화면을 ASCII로 표시
- Test: `tests/setup-test.mjs` → "a console that draws the symbols too wide gets plain ASCII"

## No Terminal

- Input: AI나 스크립트가 `--yes` 없이 실행
- Steps: 계획 출력
- Result: 아무것도 바꾸지 않고 `--yes`를 안내하며 종료 코드 `1`
- Test: `tests/setup-test.mjs` → "without a terminal or --yes setup only shows the plan"

## Partial Failure

- Input: Codex 훅 파일이 깨져 있고 npm 연결이 안 됨
- Steps: 나머지 설치를 계속
- Result: Claude Code는 설치되고, 실패한 두 부분을 알려 주며 종료 코드 `1`. 깨진 파일은 그대로
- Test: `tests/setup-test.mjs` → "one unreadable settings file and a failed npm install are named, and the rest is done"

## Skill Copied by Another Tool

- Input: `npx skills add`가 만든 스킬 폴더
- Steps: setup 실행
- Result: 복사된 스킬은 그대로 두고 훅만 추가
- Test: `tests/setup-test.mjs` → "a skill copied by another tool is kept and still gets the hooks"
