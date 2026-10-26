# Development

[Documentation Index](../00-index.md)

Node.js 22 이상이 필요합니다. 의존성은 없습니다. 테스트는 Node.js 24와 22에서 모두 통과합니다. Node 22로 돌릴 때는 `npx -y -p node@22 node tests/run-all.mjs`처럼 시스템 Node를 바꾸지 않고 실행합니다.

## Running From Source

```sh
node bin/ineedbetterui.mjs          # 현재 폴더의 서버 시작
node bin/ineedbetterui.mjs stop     # 종료(기록은 유지)
node bin/ineedbetterui.mjs status
```

- 서버는 `node plugins/ineedbetterui/skills/ineedbetterui/ineedbetterui.mjs`로 직접 시작할 수도 있습니다.
- 페이지는 시작할 때 한 번 조립되므로, 서버나 UI 파일을 바꾸면 다시 시작해야 합니다.
- 소스에서 브로드캐스트를 실행하려면 프로젝트 폴더에서 `node packages/broadcast/ineedbetterui.mjs --broadcast`를 실행합니다. 현재 체크아웃의 코어를 우선 쓰고, 실행 중인 서버를 자동으로 전환합니다.

## DEV Switch

소스 체크아웃에서는 코어가 `scripts/dev-tools.mjs`를 불러와, 페이지 오른쪽 가장자리에 **Local**과 **Broadcast** 버튼이 있는 **DEV** 컨트롤을 넣습니다(튜토리얼 서버 제외).

1. 다른 버전을 누르면 `POST /api/dev/mode {mode}`를 보냅니다(이 컴퓨터의 페이지에서만).
2. 서버는 `202`로 답하고, 다른 실행 파일을 분리 실행한 뒤 종료합니다. 실행 파일은 `bin/ineedbetterui.mjs`, 또는 `--broadcast` 없이 `packages/broadcast/ineedbetterui.mjs --core <root>`이고, 환경 변수 `INEEDBETTERUI_DEV_WAIT_PID`와 `INEEDBETTERUI_DEV_PORT`를 넘깁니다.
3. 새 서버는 그 PID가 끝나기를 기다리고, 그 포트를 먼저 시도합니다(`createServerRuntime`의 `preferredPort`). 그래서 주소가 바뀌지 않습니다.
4. 페이지는 모드가 바뀔 때까지 `/api/health`를 확인하다가 새로 고칩니다. 출력은 같은 로그 파일로 갑니다.

npm 패키지에는 `scripts/`가 들어가지 않으므로 설치된 서버에는 이 스위치가 없습니다.

## Development Skill

저장소 전용 개발 스킬(Codex의 `$ineedbetterui-dev`, `node scripts/install-ineedbetterui-dev.mjs`를 실행한 뒤 Claude Code의 `/ineedbetterui-dev`)은 이 저장소에서 한 작업을 `node bin/ineedbetterui.mjs`로 기록합니다. 원본은 `.agents/skills/ineedbetterui-dev/`에 있고, 바꾼 뒤에는 설치 스크립트를 다시 실행합니다. 자세한 사용법은 [README의 Development](../../README.md#development)를 보세요.
