# Broadcast

[Documentation Index](../00-index.md)

LAN 공유는 코어 패키지에 들어 있지 않습니다. 별도 npm 패키지 `@jace-s/ineedbetterui-broadcast`([packages/broadcast/](../../packages/broadcast/))가 담당합니다. `ineedbetterui-broadcast` 명령은 함께 묶인 코어를 쓰고(개발 중에는 현재 체크아웃, `--core`로 직접 지정 가능), 버전이 맞는지 확인한 뒤 코어의 `startProjectServer(feature)`에 LAN 바인딩·접근 토큰·QR 코드·설정 컨트롤을 더하는 기능 객체를 넘깁니다.

## Feature Extension Points

`startProjectServer(feature)`는 `createRuntime`, `mode`, `allowedHosts`, `authorize`, `settings`(`fields`, `validate`, `commit`), `ui`(`settingsHtml`, `css`, `script`), `tutorial`을 받습니다. [packages/broadcast/lib/network.mjs](../../packages/broadcast/lib/network.mjs)는 이것들로 다음을 합니다.

- 브로드캐스트가 켜져 있으면 `0.0.0.0`에 바인딩하고, 전환되면(`PATCH /api/settings {broadcast}`, 이 컴퓨터에서만) 같은 포트로 다시 바인딩하며 `broadcast` 이벤트를 씁니다.
- 프로세스마다 접근 토큰을 만들고, 공유 주소 `http://<lan-ip>:<port>/?t=<token>`과 그 QR 코드([qr.mjs](../../packages/broadcast/lib/qr.mjs))를 만듭니다.
- `<lan-ip>`은 `pickBroadcastAddress`([network.mjs](../../packages/broadcast/lib/network.mjs))가 고릅니다. 루프백, `169.254.*`, IPv6를 빼고, 이름이 WSL, Hyper-V(`vEthernet`), VirtualBox, VMware, Docker, VPN 같은 가상 어댑터는 맨 나중에 씁니다. 예: `vEthernet (WSL) 172.20.176.1`이 `Wi-Fi 192.168.0.12`보다 먼저 나와도 `192.168.0.12`를 씁니다. 가상 어댑터밖에 없으면 그 주소를 씁니다.
- 주소 복사 버튼은 Clipboard API(안전한 연결에서만 동작)를 먼저 쓰고, 다른 기기의 평문 `http`처럼 그게 없으면 `document.execCommand('copy')`를 씁니다. 둘 다 안 되면 QR 아래 주소를 선택해 두고 직접 복사하라고 알립니다([ui/page.js](../../packages/broadcast/ui/page.js)).
- 서버가 Windows에서 돌면 브로드캐스트 정보에 `windows: true`를 넣고, 페이지는 QR 아래에 "다른 기기에서 열리지 않으면 Windows Defender 방화벽에서 Node.js를 개인 네트워크에 허용하라"는 안내를 보여 줍니다. 방화벽 창에서 거절하면 휴대폰에서는 링크가 그냥 열리지 않는 것처럼 보이기 때문입니다.
- 페이지에 `globalThis.ineedbetteruiFeature`를 주입합니다. 페이지는 토큰을 `localStorage`에 보관하고, 주소 표시줄에서 지우고, 모든 요청에 붙입니다(`withToken`).

브로드캐스트 상태는 저장되지 않습니다. 일반적으로 다시 시작하면 로컬 모드입니다.

## Running Without Broadcast

- `ineedbetterui --broadcast`는 브로드캐스트 패키지 설치 명령을 안내하며 거부됩니다.
- 기능이 없으면 `<!--FEATURE_SETTINGS-->` 자리에 `ui/broadcast-install.html`이 들어갑니다. 사용자가 직접 켤 수 없으니 AI에게 브로드캐스트를 켜 달라고 요청하라는 안내입니다.
- 에이전트는 [references/broadcast.md](../../plugins/ineedbetterui/skills/ineedbetterui/references/broadcast.md)를 따릅니다. 사용자가 브로드캐스트를 켜 달라고 하면 `ineedbetterui-broadcast --broadcast`를 실행하고, 명령이 없으면 그 요청을 설치 요청으로 보고 npm에서 설치한 뒤 다시 실행합니다. 공유 주소를 건넬 때 토큰을 노출하지 말라고 경고합니다. 일부 보안 프로그램이 네트워크 코드를 악성으로 판단하기 때문에 기본 설치에는 넣지 않습니다.

## Standalone Install

- 브로드캐스트 패키지의 `prepack`([scripts/prepare-broadcast.mjs](../../scripts/prepare-broadcast.mjs))이 코어의 배포 파일을 `packages/broadcast/core/`에 복사합니다. 이 복사본은 Git에서 제외되고 패키징 직전에 다시 만들어집니다.
- 브로드캐스트 패키지의 전역 `postinstall`은 브로드캐스트 스킬을, 코어는 로컬 스킬을 등록합니다. 튜토리얼은 로컬 스킬 안에 있으며, 두 패키지 모두 `ineedbetterui-broadcast tutorial`·`ineedbetterui tutorial`로 실행합니다.
- 생성되는 `references/product.md`는 로컬 스킬이 옆에 있다고 가정하지 않고, 선택된 코어 위치를 찾아 씁니다.
- 어느 설치 과정도 서버를 시작하거나 LAN 접근을 켜지 않습니다.

소스에서 브로드캐스트를 실행하는 방법은 [개발 환경](../guides/10-development.md#running-from-source)을, 배포는 [패키징과 배포](../guides/20-release.md)를 보세요.
