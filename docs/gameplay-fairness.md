# Gameplay fairness — 2026-11-29

An audit found five things that skewed results in ways players can't control. They were fixed in four phases, each with regression tests in `src/engine/fairness.test.ts`.

## Phase 1 — rules that rewarded the wrong thing

| Problem | Fix |
|---|---|
| **Whack-a-Mole:** whacking empty holes was free, so mashing every hole beat aiming (simulated 25–0). | An empty whack costs 1 point (floor 0), resets the streak and stuns the hand for 0.8 s (`MISS_PENALTY`, `MISS_STUN_MS`). Losing a race to the same mole, or a lag-delayed tap on a mole the phone saw (`LATE_FORGIVE_MS`), is not a miss. The phone mirrors the stun and stops sending taps. |
| **Musical Chairs:** the TV showed a countdown to the music stopping, the shell ticked through the final 5 s, and the beat sped up to the round's real length. | No countdown or tick during the music (`isHiddenTimerPhase`); the tempo ramps over the longest possible song (`MUSIC_MAX_SECONDS`) with jitter. |
| **Musical Chairs:** non-tappers were eliminated by join order, so a disconnected player could outlast a connected one and still earn +10. | `seatingOrder`: tappers by tap time → idle connected players (random) → disconnected players (random). Only connected survivors earn points. |

## Phase 2 — speed judged by the tap, not the network

Every timed action now carries `at`, the server-clock time of the tap. `tapTime()` (`src/engine/clock.ts`) trusts it only within 2 s back / 250 ms ahead of the apply time and never before the window opened; otherwise it uses the apply time. A slow phone or a retried Firebase transaction no longer costs points, and back-dating is bounded.

- **Brain Teaser:** speed points come from the tap; the +5 first-correct bonus is settled at the reveal by the earliest tap (`correctAt`).
- **Follow Me:** speed points and the fastest crown go by tap time (`fastestAt`).
- **Song in 3 Seconds:** response time is measured from the tap.
- **Whack-a-Mole:** hit windows and the stun are judged at the tap.
- **Musical Chairs:** seats are ranked by tap time (`sitAt`), clamped to the moment the music stopped (`sitStartedAt`).

**Residual:** the question still appears on each phone after a one-way network delay. For most games the clock starts at the host, not when each phone shows the question; Whack-a-Mole avoids this by scheduling moles ahead of time.

## Phase 3 — a quiet host no longer freezes the game

- If the host hasn't ticked for 3 s (TV asleep, host phone in the background) or has disconnected, the first connected match player keeps the clock (`shouldRelayClock` / `relayRoomClock` in `src/lib/gameSession.ts`; the loop is in `RoomContext`). Further backups step in 2 s apart, only if every phone ahead is quiet too.
- Relayed ticks advance the stored deadlines, which is safe if a host comes back on the same deadline. They record `lastRelayAt` and never change host ownership or the host heartbeat (`lastTickAt`).
- The takeover button appears after 10 s (was 20 s). The notice tells players the game is still running.
- **Musical Chairs grace second:** the engine keeps the sit window open one hidden second (`SIT_GRACE_SECONDS`), so taps made in time but delivered late count. Taps stamped after the visible 3 s are rejected, and the phone button shows 時間到.
- `database.rules.json` validates `lastRelayAt`.

**Verified in a browser:** with the TV tab closed mid-question, the phone showed the relay notice within seconds, and the 10 s question was revealed on schedule.

## Phase 4 — battle mode weighs all 8 games equally

Games score on very different scales, so summing raw points let whichever high-scoring games were drawn decide the battle. Now each game's top score is worth 100 battle points and everyone else scales in proportion (`src/lib/battleScoring.ts`), for a maximum of 800. The final results screen shows a per-game breakdown (`sessionPlan.gamePoints`). Battles started before this change (no `scoring: "scaled"` marker) keep raw sums until they finish.

## Known limits (not addressed here)

- Game authority is client-side. The room-level read rule cascades, so members can read `privateHost`, and Brain Teaser scores and answers are visible during the question. Truly private state needs trusted backend logic (Cloud Functions).
- Party-mode auto-advance between games still depends on the host device.
- `e2e/random-session.spec.ts` asserts an old `/random` heading (時間有多少，就玩多少) that changed before this work.
