# 브로드캐스트

[개발 문서 목차](README.md)

LAN 공유는 코어 패키지에 들어 있지 않습니다. 별도 npm 패키지 `@jace-s/ineedbetterui-broadcast`([packages/broadcast/](../packages/broadcast/))가 담당합니다. `ineedbetterui-broadcast` 명령은 함께 묶인 코어를 쓰고(개발 중에는 현재 체크아웃, `--core`로 직접 지정 가능), 버전이 맞는지 확인한 뒤 코어의 `startProjectServer(feature)`에 LAN 바인딩·접근 토큰·QR 코드·설정 컨트롤을 더하는 기능 객체를 넘깁니다.

## 기능 확장 지점

`startProjectServer(feature)`는 `createRuntime`, `mode`, `allowedHosts`, `authorize`, `settings`(`fields`, `validate`, `commit`), `ui`(`settingsHtml`, `css`, `script`), `tutorial`을 받습니다. [packages/broadcast/lib/network.mjs](../packages/broadcast/lib/network.mjs)는 이것들로 다음을 합니다.

- 브로드캐스트가 켜져 있으면 `0.0.0.0`에 바인딩하고, 전환되면(`PATCH /api/settings {broadcast}`, 이 컴퓨터에서만) 같은 포트로 다시 바인딩하며 `broadcast` 이벤트를 씁니다.
- 프로세스마다 접근 토큰을 만들고, 공유 주소 `http://<lan-ip>:<port>/?t=<token>`과 그 QR 코드([qr.mjs](../packages/broadcast/lib/qr.mjs))를 만듭니다.
- 페이지에 `globalThis.ineedbetteruiFeature`를 주입합니다. 페이지는 토큰을 `localStorage`에 보관하고, 주소 표시줄에서 지우고, 모든 요청에 붙입니다(`withToken`).

브로드캐스트 상태는 저장되지 않습니다. 일반적으로 다시 시작하면 로컬 모드입니다.

## 브로드캐스트 없이 실행할 때

- `ineedbetterui --broadcast`는 브로드캐스트 패키지 설치 명령을 안내하며 거부됩니다.
- 기능이 없으면 `<!--FEATURE_SETTINGS-->` 자리에 `ui/broadcast-install.html`이 들어갑니다. 버전을 붙이지 않은 설치 명령 하나와 브로드캐스트 스킬로 다시 시작하라는 안내입니다.
- 에이전트는 [references/broadcast.md](../plugins/ineedbetterui/skills/ineedbetterui/references/broadcast.md)를 따릅니다. 설치된 버전을 확인하고, 패키지가 없으면 직접 설치하지 않고 사용자에게 설치 명령을 알려 줍니다.

## 독립 설치와 공유 튜토리얼

- 브로드캐스트 패키지의 `prepack`([scripts/prepare-broadcast.mjs](../scripts/prepare-broadcast.mjs))이 코어의 배포 파일을 `packages/broadcast/core/`에 복사합니다. 이 복사본은 Git에서 제외되고 패키징 직전에 다시 만들어집니다.
- 브로드캐스트 패키지의 전역 `postinstall`은 브로드캐스트·튜토리얼 스킬을, 코어는 로컬·튜토리얼 스킬을 등록합니다. 둘 다 설치하면 스킬은 세 개이고 튜토리얼은 하나를 같이 씁니다.
- `lib/skill-install.mjs`는 튜토리얼 표식 하나에 소유 패키지를 함께 기록하고, 한쪽을 제거할 때 다른 쪽의 소유는 남겨 둡니다.
- 생성되는 `references/product.md`와 튜토리얼 실행기는 로컬 스킬이 옆에 있다고 가정하지 않고, 선택된 코어 위치를 찾아 씁니다.
- 어느 설치 과정도 서버를 시작하거나 LAN 접근을 켜지 않습니다.

소스에서 브로드캐스트를 실행하는 방법은 [개발 환경](development.md#소스에서-실행)을, 배포는 [패키징과 배포](release.md)를 보세요.
