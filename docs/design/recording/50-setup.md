# Setup

`ineedbetterui setup`은 스킬, 기록 훅, LAN 공유 패키지를 질문 세 개로 한 번에 설치합니다. npm은 설치 스크립트의 입출력을 가로채 질문할 수 없으므로 별도 명령으로 두었습니다.

- Input: 사용자의 답, 또는 `--yes`, `--tools`, `--hooks`/`--no-hooks`, `--broadcast`/`--no-broadcast`
- Output: 고른 에이전트의 스킬과 훅, 저장된 선택(`~/.ineedbetterui/setup.json`), 다음 할 일 안내. 실패하면 종료 코드 `1`
- Code:
  - `plugins/ineedbetterui/skills/ineedbetterui/lib/setup.mjs` → `parseSetupOptions()`, `runSetup()`, `isTemporaryPackage()`, `runCommand()`
  - `plugins/ineedbetterui/skills/ineedbetterui/lib/terminal-prompts.mjs` → `createPrompts()`, `drawsSymbols()`, `wrapText()`
  - `plugins/ineedbetterui/skills/ineedbetterui/lib/setup-choice.mjs` → `readSetupChoice()`, `writeSetupChoice()`, `removeSetupChoice()`
  - `plugins/ineedbetterui/skills/ineedbetterui/lib/hooks.mjs` → `detectTools()`, `hookTargets()`, `installedHookFiles()`
- Hooks: [Hook Install](40-hook-install.md)
- Architecture: [Modules](../../architecture/40-modules.md)
- Scenarios: [Setup Scenarios](../../testing/scenarios/recording/50-setup.md)

## Steps

기본값을 정하고, 묻고, 바뀔 파일을 보여 주고, 동의를 받은 뒤에만 설치합니다.

```mermaid
flowchart TD
    A["설치된 에이전트와 저장된 선택 확인"] --> B{"터미널에서 실행?"}
    B -- "예" --> C["질문"] --> D["바뀔 내용 표시"] --> E{"계속?"}
    E -- "아니요" --> X["변경 없이 끝"]
    B -- "아니요" --> F{"--yes?"}
    F -- "아니요" --> G["계획만 출력"] --> X
    F -- "예" --> H
    E -- "예" --> H{"npx 캐시에서 실행?"}
    H -- "예" --> I["같은 버전을 전역 설치하고 그 복사본이 이어서 실행"] --> J
    H -- "아니요" --> J["스킬, 훅, LAN 공유 설치"]
```

## Question Screen

왼쪽 세로선을 따라 단계가 이어지고, 답한 질문은 한 줄로 접힙니다. 로고는 창이 충분히 넓을 때만 나옵니다.

```text
◇  Which agents do you use?
│  Codex, Claude Code
│
◆  Install the recording hooks?
│  They let the page follow each session and remind the agent to record. Without them nothing is recorded.
│  ● Yes / ○ No
│
│  ←→ change · y/n answer · enter confirm
└
```

- **키:** 목록은 `↑↓`로 옮기고 `space`로 고르며 `a`로 모두 켜거나 끕니다. 예/아니요는 `←→` 또는 `y`/`n`입니다. `Enter`로 확정하고 `Esc`나 `Ctrl+C`로 취소합니다. 질문이 바뀌는 사이에 눌린 키는 버려, `Enter`를 여러 번 눌러도 다음 질문이 넘어가지 않습니다.
- **문자:** 옛 콘솔은 이 기호들을 두 칸으로 그려 화면이 어긋납니다. 코드 페이지로 추측하지 않고 기호를 한 줄 그린 뒤 커서 위치를 물어, 폭이 다르면 `[x]`, `>`, `|` 같은 ASCII로 바꿉니다. 터미널이 답하지 않으면 코드 페이지로 정합니다.
- **다시 그리기:** 줄이 접히면 지울 줄 수가 달라지므로, 열린 질문의 줄은 창 너비에 맞춰 자릅니다. 설명은 미리 나눠 씁니다.
- **설치 중:** 진행 표시를 돌리고 키 입력을 터미널에 돌려주어 `Ctrl+C`가 npm도 멈추게 합니다. 끝나면 커서와 입력 방식을 되돌립니다.
- **외부 패키지:** 이 저장소는 의존성이 없으므로 화면을 직접 그립니다.

## Rules

- **설치 경로:** `npx` 캐시와 프로젝트의 `node_modules`는 나중에 지워집니다. 그 경로가 훅에 남지 않도록 전역 패키지를 먼저 설치하고, 나머지는 전역 복사본이 처리합니다. 더 새로운 전역 버전이 있으면 그대로 씁니다.
- **선택 저장:** `installSkillTargets()`가 저장된 선택을 읽습니다. 두 npm 패키지의 설치 스크립트가 이 함수를 쓰므로 업데이트도 고른 에이전트에만 설치합니다. 선택이 없으면 세 도구 모두에 설치합니다.
- **선택 변경:** 다시 실행해 뺀 에이전트에서는 이 앱이 만든 스킬과 훅만 제거합니다. 다른 도구가 만든 스킬 폴더와 다른 앱의 훅은 그대로 둡니다.
- **LAN 공유:** 이미 설치되어 있으면 묻지 않고 같은 버전으로 맞춥니다. 설치하지 않는다고 답해도 있던 패키지를 지우지 않습니다.
- **실패:** 한 부분이 실패해도 나머지를 계속하고, 실패한 부분을 모두 알려 줍니다. 전역 설치가 실패하면 아무것도 바꾸지 않습니다.

## Example Scenario

- Input: Claude Code와 Codex가 있는 컴퓨터에서 `npx @jace-s/ineedbetterui@latest setup`을 실행하고 모두 Enter
- Steps: 두 에이전트를 기본값으로 표시 → 훅 예, LAN 공유 아니요 → 계획 확인 → 전역 설치 → 스킬과 훅 설치
- Result: 두 에이전트에 스킬과 훅이 생기고, 재시작과 Codex 훅 승인을 안내
