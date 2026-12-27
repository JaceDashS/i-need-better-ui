# Cache Estimate

[Recording Scenarios](00-index.md)

## Cache Estimate Scenarios

- Design: [Prompt Cache Estimate](../../../design/recording/30-cache-estimate.md#prompt-cache-estimate)

### Lifetime From the Session File
- Input: 1시간 캐시를 쓴 요청 뒤에 읽기만 한 요청, 5분 캐시를 쓴 서브에이전트 요청, 잘린 줄이 있는 세션 파일
- Steps: 최신 줄부터 읽으며 해당하지 않는 줄을 건너뜀
- Result: `3600`. 파일이 없거나 정보가 없으면 `null`
- Test: `subagents-test.mjs` → "the cache lifetime comes from the main agent's last request that wrote to the cache"

### Subagent Work Is Not Use of the Parent Cache
- Input: 부모가 쉬는 동안 서브에이전트가 시작하고 끝남. 이어서 부모의 `Stop`이 도착
- Steps: 서브에이전트 활동은 `lastUsedAt`을 바꾸지 않음 → 부모의 `Stop`이 갱신
- Result: 부모의 마지막 사용 시각은 부모가 실행됐을 때만 바뀜
- Test: `subagents-test.mjs` → "the main agent's Stop marks the last use and lifetime of its cache, a subagent's work does not"

### Known and Unknown Lifetime on the Page
- Input: 8분 전에 사용. 유지 시간이 1시간인 경우와 알 수 없는 경우
- Steps: `cacheEstimate()`
- Result: "Cache warm for about 52m"과 "Cache may be cold"
- Test: `render-test.mjs` → "a known cache lifetime counts down, an unknown one stays a guess"
