# Cache Estimate

[Recording Design](00-index.md)

## Prompt Cache Estimate

선택한 에이전트 옆에 마지막 사용 시각과 프롬프트 캐시가 남아 있을 가능성을 표시합니다. 캐시가 만료된 에이전트에 말을 걸면 이전 대화를 다시 처리하므로 느리고 비용이 더 듭니다.

- Input: Claude Code 세션 파일(훅의 `transcript_path`) 또는 관리형 실행의 `result` 이벤트에 있는 `usage.cache_creation`
- Output: `GET /api/agents`의 `lastUsedAt`, `cacheTtlSeconds`(`3600`, `300` 또는 `null`)와 페이지의 배지
- Code:
  - `plugins/ineedbetterui/skills/ineedbetterui/lib/cache-ttl.mjs` → `cacheTtlSeconds()`, `readTranscriptCacheTtl()`
  - `plugins/ineedbetterui/skills/ineedbetterui/lib/hook-events.mjs` → 부모의 `Stop`에서 `{used: true, cacheTtlSeconds}`를 보고
  - `plugins/ineedbetterui/skills/ineedbetterui/lib/agent-runner.mjs` → `readTurnMetadata()`
  - `plugins/ineedbetterui/skills/ineedbetterui/ui/page.js` → `cacheEstimate()`
- Steps: 세션 파일의 마지막 512 KB를 최신 줄부터 읽음 → 서브에이전트 줄(`isSidechain`)과 캐시를 읽기만 한 요청은 건너뜀 → 캐시를 쓴 마지막 요청의 종류로 1시간 또는 5분을 결정 → 마지막 사용 시각부터 남은 시간을 표시

```mermaid
flowchart LR
    A["부모의 Stop"] --> B{"Claude Code?"}
    B -- "예" --> C["세션 파일에서 유지 시간 읽기"]
    B -- "아니오" --> D["마지막 사용 시각만 갱신"]
    C --> E["남은 시간 표시"]
    D --> F["5분 기준의 추정 표시"]
```

- Limit: 서버 쪽에서 캐시를 더 일찍 지울 수 있어 보장이 아닌 추정입니다. Codex와 Antigravity는 유지 시간을 알려 주지 않아 5분을 기준으로 삼고 "may be"로 표시합니다. 이 5분은 측정값이 아닙니다.
- Scenario: 구독 요금제의 `claude-otter`가 8분 전에 답변을 마침 → 마지막 캐시 쓰기가 1시간용 → "Last used 8m ago · Cache warm for about 52m"
- All scenarios: [Cache Estimate Scenarios](../../testing/scenarios/recording/30-cache-estimate.md#cache-estimate-scenarios)
- Architecture: [Agents and Tokens](../../architecture/10-overview.md#agents-and-tokens)
