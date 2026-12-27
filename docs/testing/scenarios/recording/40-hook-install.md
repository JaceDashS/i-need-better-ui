# Hook Install Scenarios

[Recording Scenarios](00-index.md) · [Hook Install Design](../../../design/recording/40-hook-install.md)

## Account Folder Named by the Environment

- Input: `~/.claude`에만 훅이 있고 `CLAUDE_CONFIG_DIR`가 다른 폴더를 가리킴
- Steps: 상태 확인 → 훅 설치 → 다시 확인
- Result: 처음에는 미설치, 설치 후에는 두 폴더 모두 설치됨. 다른 앱의 훅은 유지
- Test: `tests/hooks-test.mjs` → "installing covers the folder the environment names and the usual one"

## Missing Usual Folder

- Input: `CODEX_HOME`이 다른 폴더를 가리키고 `~/.codex`가 없음
- Steps: 훅 설치
- Result: `CODEX_HOME`에만 설치하고 `~/.codex`는 만들지 않음
- Test: `tests/hooks-test.mjs` → "a missing usual folder is not created", `tests/cli-test.mjs` → "hooks install writes to the folder CODEX_HOME names"

## Uninstall from Both Folders

- Input: 계정 폴더와 기본 폴더 모두에 훅이 설치됨
- Steps: 훅 제거
- Result: 두 폴더에서 이 앱의 훅만 사라짐
- Test: `tests/hooks-test.mjs` → "uninstalling cleans both folders and keeps other apps' hooks"

## Skill Copied Without the Npm Package

- Input: `npx skills add`로 스킬만 복사했고 `ineedbetterui` 명령이 없음
- Steps: 페이지에서 Install hooks 선택
- Result: `npx @jace-s/ineedbetterui@latest setup`을 실행하라는 오류
- Test: `tests/hooks-test.mjs` → "a skill copied without the npm package names the command that installs it"

## Skill Copied with the Npm Package

- Input: `npx skills add`로 복사한 스킬과 전역 npm 패키지가 함께 있음
- Steps: 페이지에서 Install hooks 선택
- Result: 훅이 전역 npm 패키지의 CLI를 실행
- Test: `tests/hooks-test.mjs` → "a skill copied without a marker uses the npm package on PATH"

## Skills Offered by the Skills CLI

- Input: `npx skills add <저장소> --list`
- Steps: 저장소에서 스킬 검색
- Result: `ineedbetterui` 하나만 표시. 개발용 스킬과 방송 스킬은 숨김
