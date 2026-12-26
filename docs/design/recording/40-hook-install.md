# Hook Install

훅은 도구가 **지금 읽는** 설정 폴더에 있어야 실행됩니다. 이 문서는 설치할 폴더를 정하는 방법을 설명합니다.

- Code: `plugins/ineedbetterui/skills/ineedbetterui/lib/hooks.mjs` → `installHooks()`, `uninstallHooks()`, `detectHookStatus()`, `checkAgentRecordingHooks()`
- Architecture: [Overview](../../architecture/10-overview.md)
- Scenarios: [Hook Install Scenarios](../../testing/scenarios/recording/40-hook-install.md)

## Settings Folders

- Input: 홈 폴더, 환경 변수 `CLAUDE_CONFIG_DIR`와 `CODEX_HOME`
- Output: 도구별 설정 파일 목록. 첫 번째가 도구가 지금 읽는 파일입니다.

| 도구 | 지금 읽는 폴더 | 함께 설치하는 폴더 |
|---|---|---|
| Claude Code | `CLAUDE_CONFIG_DIR`, 없으면 `~/.claude` | `~/.claude` |
| Codex | `CODEX_HOME`, 없으면 `~/.codex` | `~/.codex` |
| Antigravity | `~/.gemini/config` | 없음 |

- 설치와 제거는 두 폴더를 모두 다룹니다. 변수가 없는 터미널에서도 훅이 동작하고, 제거한 뒤 남는 훅이 없습니다. 존재하지 않는 기본 폴더는 만들지 않습니다.
- 설치 여부와 기록 차단은 지금 읽는 파일만 봅니다. 다른 폴더의 훅은 실행되지 않기 때문입니다.
- 다른 계정의 폴더는 알 수 없으므로, 계정을 바꾸면 그 계정의 터미널에서 다시 설치합니다.
- `homeDir`를 직접 넘기면 환경 변수를 보지 않습니다.

## Example Scenario

- Input: `CLAUDE_CONFIG_DIR`가 계정 폴더를 가리키는 터미널에서 `ineedbetterui hooks install` 실행
- Steps: 계정 폴더와 `~/.claude`의 `settings.json`에 훅을 병합 → 상태는 계정 폴더로 판단
- Result: 두 터미널 모두에서 훅이 실행되고, 다른 앱의 훅은 그대로 남음
