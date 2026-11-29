# Patzer Live Hint Search Budget

## Current behavior

Patzer has one **Hint** button for bot games. In **Settings → Sound & assistance**, players can set a hint search limit of depth 8–22 or 0.5–5 seconds. The default is depth 12, and depth searches run for up to 5 seconds. **Test hint** tries the current setting on a sample position without saving it. It reports the depth reached, the search time, and the number of half-moves in the suggested line when available. The settings guidance suggests depth 20 for a more thorough hint and notes that searching deeper may still yield the same move. [Hint settings](https://github.com/JacobStephens2/patzer/pull/8) · [Depth 20 guidance](https://github.com/JacobStephens2/patzer/pull/10)

## Original design and research

The original recommendation was to keep the quick **Hint** at depth 12 and give the separate **Think longer** button a saved duration preference with a 2.5-second default. That implementation ran a dedicated full-strength Stockfish process with a 2.5-second search budget and a 3.5-second server deadline that covered startup. It returned a suggested move and, when available, the engine's expected reply. The player could still move while it ran. [Patzer PR #4](https://github.com/JacobStephens2/patzer/pull/4), [server implementation](https://github.com/JacobStephens2/patzer/blob/722bc324d37ccfbadfda87f08d04dacf1baa97f3/server/src/ws/play.ts#L311-L369)

`go movetime` limits engine search to approximately the requested milliseconds. `go depth` targets an iteration depth, so the time varies with the position and machine. Stockfish searches selectively, so its reported depth summarizes the search across branches of different lengths. A time preset makes the wait easier to anticipate. Startup and delivery still add latency. [Stockfish UCI commands](https://official-stockfish.github.io/docs/stockfish-wiki/UCI-Protocol-and-Stockfish-Commands.html#go), [Stockfish 15.1 search timer](https://github.com/official-stockfish/Stockfish/blob/sf_15.1/src/search.cpp#L1631-L1656), [Stockfish FAQ](https://official-stockfish.github.io/docs/stockfish-wiki/Stockfish-FAQ.html)

The research also recommended retaining the separate depth control in Game Review. At the time, whole-game review accepted depths 8–22 and defaulted to 16. Local review compared three candidate lines per position, and the cache checked stored depth against the requested depth. [Game Review depth control](https://github.com/JacobStephens2/patzer/blob/722bc324d37ccfbadfda87f08d04dacf1baa97f3/web/src/pages/GameAnalyzer.tsx#L489-L512), [review analysis and cache](https://github.com/JacobStephens2/patzer/blob/722bc324d37ccfbadfda87f08d04dacf1baa97f3/server/src/routes/analyze.ts#L116-L138), [local review search](https://github.com/JacobStephens2/patzer/blob/722bc324d37ccfbadfda87f08d04dacf1baa97f3/server/src/routes/analyze.ts#L305-L321)

### Deployment measurements

Stockfish 15.1 ran with one thread and 32 MB of hash, cleared between searches. The measurements cover only engine search on a small convenience sample. Across five positions, depth 12 took 64–245 ms (median 104 ms). A 2.5-second budget reported depth 19–23 and gave a different top move from depth 12 in two positions.

| Search budget | Reported depth in a second run on three middlegame positions |
|---|---|
| 0.5 s | 15–17 |
| 1.2 s | 18–19 |
| 2.5 s | 20 in all three |
| 5 s | 22–26 |

Across those four budgets, the top move changed in two positions. Both positions also returned a different top move at 2.5 seconds in the first run. Depth 20 is a useful local estimate for 2.5 seconds. Move quality and end-to-end latency remain unmeasured.

### Earlier proposal for Think longer

- The proposal suggested **1.2 s** and **2.5 s** as initial choices, with **2.5 s** as the default. It suggested considering **5 s** after measuring click-to-result latency and server load during simultaneous games. It also called for showing the duration in settings and a pending state in play. [Pending and result states](https://github.com/JacobStephens2/patzer/blob/722bc324d37ccfbadfda87f08d04dacf1baa97f3/web/src/pages/Play.tsx#L1006-L1018)
- It proposed allowing only approved durations and retaining a deadline that included startup. The implementation allowed one pending Think longer search per bot session. The proposal called for a per-player limit across tabs and a server-wide concurrency cap if longer searches increased contention. [Search lifecycle in Patzer](https://github.com/JacobStephens2/patzer/blob/722bc324d37ccfbadfda87f08d04dacf1baa97f3/server/src/ws/play.ts#L311-L369)
- It proposed retaining cancellation on moves, rewinds, disconnects, and game end, and discarding results for stale requests or positions. Timed games kept counting down during analysis, and Patzer checked that time remained before starting and before returning a result. For customized durations, the proposal suggested capping the search to the remaining turn time with room for startup and delivery, or skipping it when too little time remained. [Patzer PR #4](https://github.com/JacobStephens2/patzer/pull/4), [clock and position checks](https://github.com/JacobStephens2/patzer/blob/722bc324d37ccfbadfda87f08d04dacf1baa97f3/server/src/ws/play.ts#L324-L355), [client request matching](https://github.com/JacobStephens2/patzer/blob/722bc324d37ccfbadfda87f08d04dacf1baa97f3/web/src/pages/Play.tsx#L638-L646)
