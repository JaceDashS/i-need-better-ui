# 개발 문서

코드를 고치는 사람을 위한 문서입니다. 주제별로 나뉘어 있으니 필요한 문서만 읽으면 됩니다.

| 문서 | 내용 |
|---|---|
| [구성 요소](components.md) | CLI·프로젝트 서버·페이지·브로드캐스트 패키지의 관계, 프로젝트·세션·포트, 에이전트 토큰, 요청 가드, 서버에서 페이지로의 알림 |
| [데이터 모델](data-model.md) | 기록 폴더, 이벤트 종류, 해시 체인과 head, 런타임 재생, 초기화 |
| [모듈 지도](modules.md) | 서버·페이지·기타 코드의 파일별 역할 |
| [주요 흐름](flows.md) | 시작과 등록, 질문 하나의 처리 과정, 컨텍스트가 부족할 때, 페이지가 쓰는 API |
| [동기화](sync.md) | `sync` 응답의 각 필드와 `next` 안내, 리마인더 |
| [브로드캐스트](broadcast.md) | 브로드캐스트 기능 확장, 설치 안내, 독립 설치와 공유 튜토리얼 |
| [개발 환경](development.md) | 소스에서 실행, DEV 전환 스위치, 개발용 스킬 |
| [테스트](testing.md) | 테스트 모음과 docs-test 규칙 |
| [패키징과 배포](release.md) | 두 npm 패키지의 구성과 `npm run release` |

함께 보면 좋은 문서:

- 사용자 도움말: [README](../README.md)
- CLI·HTTP API·기록 형식 전체: [reference.md](../plugins/ineedbetterui/skills/ineedbetterui/references/reference.md)
- 에이전트가 따르는 규칙: [SKILL.md](../plugins/ineedbetterui/skills/ineedbetterui/SKILL.md)
- 용어: [용어집](../glossary.md)

문서 안에서 `plugins/ineedbetterui/skills/ineedbetterui/`는 `skill/`로 줄여 씁니다. 코드 식별자, API 경로, 명령은 원문 그대로 씁니다.
