# Test Strategy

[Documentation Index](../00-index.md)

`npm test`(= `node tests/run-all.mjs`)는 각 테스트 모음을 별도 프로세스로 실행하고 실패한 모음을 알려 줍니다.

| 모음 | 확인하는 것 |
|---|---|
| `docs-test.mjs` | reference.md가 코드와 맞는지(아래 참고) |
| `sync-test.mjs` | 기록 폴더, `project.json`, 재시작과 포트 재사용, 해시 체인, sync와 메시지 묶음 |
| `render-test.mjs` | 페이지 스크립트가 컴파일되고 항목과 컨트롤을 그리는지 |
| `core-test.mjs` | 서버 API: 질문, 답변, 답변 잠금, 중복 제거, 고정, 개요, 설정, 초기화 |
| `subagents-test.mjs` | 답변 뒤에 도착한 서브에이전트 결과(후속 결과) 기록과 백그라운드 결과 훅 알림, 작업 중인 서브에이전트 수와 답변 잠금·점유 유지, 프롬프트 캐시 유지 시간 |
| `cli-test.mjs` | `npm pack`, 임시 경로로 전역 설치, 스킬 등록, 시작·종료, 제거, 패키지 내용 |
| `setup-test.mjs` | `ineedbetterui setup`의 질문 화면(키 조작, 좁은 창, ASCII 대체)과 옵션, 선택 저장과 변경, 취소, 부분 실패, 로컬 npm 레지스트리를 통한 `npx` 실행 |
| `broadcast-test.mjs` | 브로드캐스트 패키지 내용, 임시 전역 경로에 두 패키지 설치, LAN 토큰, 모드 분리, 로컬 설치 안내, 개발 스위치 |
| `tutorial-test.mjs` | 튜토리얼 실행기: 실행마다 별도 폴더와 서버, 첫 보고 |

`tests/helpers/`의 도우미가 임시 폴더에서 서버를 시작하고, API 클라이언트와 결과 보고를 제공합니다.

`tests/helpers/terminal-screen.mjs`는 커서 이동과 지우기 코드를 따라가는 작은 터미널입니다. 화면에 실제로 남는 글자를 검사하므로 다시 그릴 때 생기는 찌꺼기를 찾습니다.

`tests/helpers/config-homes.mjs`는 물려받은 `CLAUDE_CONFIG_DIR`와 `CODEX_HOME`을 지웁니다. 테스트가 임시 `HOME`을 쓰더라도 이 변수가 남아 있으면 개발자의 실제 설정 파일에 훅을 설치하게 되기 때문입니다.

`cli-test`와 `broadcast-test`는 물려받은 `npm_config_*` 환경 변수를 지운 뒤 npm을 실행합니다. `npm publish --dry-run`처럼 배포 중에 테스트가 돌 때 그 옵션이 테스트 안의 `npm install`까지 전달되지 않게 하기 위해서입니다.

## Docs Test Rules

docs-test는 서버(`ineedbetterui.mjs`와 `lib/**/*.mjs`)와 CLI를 훑어, reference.md에 다음이 모두 적혀 있지 않으면 실패합니다.

- `url.pathname`과 비교하는 모든 `/api/...` 경로(`/api/entries/:id` 포함)
- 모든 `searchParams.get(...)` 쿼리 옵션
- `t: '...'`로 쓰는 모든 이벤트 종류
- 모든 CLI 명령과 `--flag`
- 스킬 폴더의 비공개가 아닌 모든 파일

경로, 쿼리 옵션, 이벤트 종류, 명령, 플래그, 스킬 파일을 추가하면 같은 변경에서 reference.md에도 적어야 합니다.

질문 전달 회귀 검증: `sync-test.mjs`는 기록 후 raw → cleaned → raw 전환마다 자동 sync·이전 배치·전체/단건 조회·중복 쓰기 응답의 본문과 모드가 현재 설정과 일치하고 두 원문 필드가 응답에 없음을 확인합니다. `cli-test.mjs`는 선택된 응답과 별도로 파일 입력의 따옴표·역슬래시·한글이 저장 원문에 그대로 남는지 확인합니다.
