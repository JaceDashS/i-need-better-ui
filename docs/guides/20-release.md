# Packaging and Release

[Documentation Index](../00-index.md)

이 저장소는 npm 패키지 두 개를 만듭니다.

| 패키지 | 위치 | 들어가는 것 |
|---|---|---|
| `@jace-s/ineedbetterui` | 저장소 루트 | `files`에 따라 `bin/`과 `plugins/ineedbetterui/skills/`만(`*.private.*` 제외). `packages/`, `scripts/`, 테스트, 개발 스킬은 빠지며 `cli-test`가 확인함 |
| `@jace-s/ineedbetterui-broadcast` | `packages/broadcast/` | `ineedbetterui.mjs`, `lib/`, `ui/`, `skills/`, 생성되는 `core/` 런타임. `bin`, 전역 설치에서만 스킬을 등록하는 `postinstall`, 코어 복사본을 만드는 `prepack`이 있음. `broadcast-test`가 내용을 확인함 |

- 두 패키지 모두 `@jace-s` 스코프를 쓰고, `publishConfig.access: "public"`으로 공개 배포됩니다. 스코프 패키지는 기본이 비공개라 이 설정이 없으면 배포가 거부됩니다. 설치되는 명령, 스킬 이름, 기록 폴더 이름은 스코프 없이 `ineedbetterui`, `ineedbetterui-broadcast`입니다.
- `@jace-s`는 npm 사용자 `jace-s`의 사용자 스코프라 조직이 필요 없고, `jace-s`로 로그인해 배포합니다. GitHub 저장소는 `JaceDashS/i-need-better-ui`라 이름이 달라도 동작에는 영향이 없습니다. 저장소를 옮기면 `git grep JaceDashS`로 찾은 곳(두 `package.json`의 `repository`·`homepage`·`bugs`, README 스크린샷 주소, 설정 화면의 Source 링크, glossary)을 함께 바꿉니다.
- 예전 스코프 없는 `ineedbetterui`(0.3.1까지)는 같은 `ineedbetterui` 명령을 설치하므로, 사용자는 먼저 `npm uninstall -g ineedbetterui`를 해야 합니다. 새 버전을 배포한 뒤 `npm deprecate ineedbetterui "Moved to @jace-s/ineedbetterui"`로 옛 패키지에 안내를 남깁니다.
- 두 패키지는 항상 같은 버전입니다. 브로드캐스트 패키지의 `ineedbetteruiCoreVersion`이 함께 실행할 코어 버전 하나를 정합니다.
- `postinstall`은 전역 설치일 때만 [`setup`에서 고른 에이전트](../design/recording/50-setup.md)에, 고른 적이 없으면 세 도구 모두에 스킬을 등록하고(Codex는 `~/.agents/skills/`, Claude Code는 `~/.claude/skills/`, Antigravity는 `~/.gemini/config/skills/`, 각각 `.ineedbetterui-install.json` 표식 포함) 배너를 출력합니다.
- 두 패키지 모두 `prepublishOnly`로 전체 테스트를 실행합니다.

## Release Steps

1. 루트 `package.json`의 `version`, `packages/broadcast/package.json`의 `version`과 `ineedbetteruiCoreVersion`을 같은 값으로 올립니다.
2. 저장소 루트에서 `npm run release`를 실행합니다.

```sh
npm run release -- --dry-run      # 실제로 올리지 않고 두 패키지 확인
npm run release                   # 코어 → 브로드캐스트 순서로 배포
npm run release -- --otp=<code>   # 옵션은 두 배포에 모두 전달됨
```

[scripts/release.mjs](../../scripts/release.mjs)는 세 버전이 다르면 아무것도 올리지 않습니다. 코어를 `npm publish`한 뒤, 성공했을 때만 `packages/broadcast`를 배포합니다. 각 배포가 `prepublishOnly`로 테스트를 돌리므로 전체 테스트가 두 번 실행됩니다. 코어만 올라가고 브로드캐스트 배포가 실패했다면 `npm publish ./packages/broadcast`만 다시 실행합니다.

루트에서 그냥 `npm publish`를 하면 코어만 배포됩니다. 루트에 `workspaces`가 없기 때문입니다. workspaces를 쓰면 루트 `npm install`이 브로드캐스트의 `postinstall`을 실행해 개발자 컴퓨터에 스킬을 등록하므로 쓰지 않습니다.
