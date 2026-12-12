import type { Room, RoomSessionPlan } from "@/types";
import { CLOCK_RELAY_AFTER_MS, CLOCK_RELAY_STEP_MS, HOST_STALE_MS } from "@/constants/room";
import { BATTLE_GAME_COUNT } from "@/constants/playModes";
import { GAMES } from "@/constants/games";
import { normalizeSettings } from "@/constants/gameSettings";
import { getGameEngine } from "@/engine";
import { connectedParticipantIds, isParticipant, participantIds } from "@/engine/participants";
import { topScorers } from "@/engine/scoring";
import { arrayValue, normalizeGameState } from "@/engine/state";
import { hydrateGameState, splitSecrets } from "@/lib/privateState";
import { hostIsPlaying, isPhoneHostRoom } from "@/lib/hostMode";
import { addBattlePoints, battlePointsFor } from "@/lib/battleScoring";

type State = Record<string, unknown>;
export interface ActionPhase {
  gameId: string;
  phase: unknown;
  round: unknown;
  startedAt?: number;
  contextKey?: string;
}

function timerKey(state: State): "timeLeft" | "bombTimeLeft" {
  if (state.phase === "rules") return "timeLeft";
  return typeof state.bombTimeLeft === "number" ? "bombTimeLeft" : "timeLeft";
}
function seconds(state: State): number {
  const value = state[timerKey(state)];
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : 0;
}
function samePhase(a: State, b: State): boolean {
  return (
    a.phase === b.phase &&
    a.currentRound === b.currentRound &&
    a.handNumber === b.handNumber &&
    a.street === b.street &&
    a.toAct === b.toAct &&
    a.actionSeq === b.actionSeq
  );
}
function stamp(previous: State | null, next: State, now: number, action = false): State {
  let deadline = now + seconds(next) * 1000;
  if (previous && samePhase(previous, next) && typeof previous.phaseEndsAt === "number") {
    deadline = previous.phaseEndsAt;
    // An explicit game penalty/extension changes the deadline; a clock tick does not.
    if (action) deadline += (seconds(next) - seconds(previous)) * 1000;
  }
  return { ...next, phaseEndsAt: deadline };
}

/** Engines always see public ⊔ host secrets. */
function forEngine(room: Room): Room {
  const publicState = normalizeGameState(room.gameId, room.gameState);
  return {
    ...room,
    gameState: hydrateGameState(publicState, room.privateHost ?? null),
  };
}

/** Strip secrets before the room blob is stored / broadcast. */
function publish(room: Room): Room {
  const full = room.gameState as Record<string, unknown>;
  const { publicState, hostSecrets, playerSecrets } = splitSecrets(room.gameId, full);
  const hasSecrets = Object.keys(hostSecrets).length > 0 || Object.keys(playerSecrets).length > 0;
  // Firebase rejects `undefined` values, so never emit the key unless there is a value.
  const { privateHost: _ph, private: _pv, ...base } = room;
  const next: Room = { ...base, gameState: publicState };
  if (hasSecrets) {
    next.privateHost = hostSecrets;
    next.private = playerSecrets;
  } else {
    if (room.privateHost !== undefined) next.privateHost = room.privateHost;
    if (room.private !== undefined) next.private = room.private;
  }
  return next;
}

function finish(room: Room, now: number): Room {
  const live = forEngine(room);
  if (live.gameState.phase !== "result") return room;
  const engine = getGameEngine(live.gameId);
  if (!engine) return room;
  const summary = engine.endGame(live);
  const ids = participantIds(live);
  let winnerIds = summary.winnerIds ?? topScorers(summary.scores, ids);
  if (live.gameId === "mysteryroom") winnerIds = live.gameState.isUnlocked ? ids : [];
  if (live.gameState.winnerTeam === "civilians")
    winnerIds = ids.filter((id) => id !== live.gameState.undercoverPlayerId);
  if (live.gameState.winnerTeam === "undercover")
    winnerIds = ids.filter((id) => id === live.gameState.undercoverPlayerId);
  // On RESULTS, reveal host secrets publicly so the podium can name the spy / words.
  const revealed = {
    ...live.gameState,
    currentScores: summary.scores,
    achievements: summary.achievements,
    winnerId: winnerIds[0] ?? "",
    winnerIds,
  };
  // Keep private mirrors (when present) so a rematch path can clear them cleanly.
  return {
    ...room,
    status: "RESULTS",
    finishedAt: now,
    gameState: revealed,
  };
}

/** Start against the transaction's current roster, not a stale React snapshot. */
export function startRoomGame(room: Room, now = Date.now()): Room {
  if (room.status !== "LOBBY") return room;
  const engine = getGameEngine(room.gameId);
  if (!engine) throw new Error("這個遊戲還沒有可玩的內容");
  const ids = Object.values(room.players)
    .filter((p) => isParticipant(p) && p.isConnected !== false)
    .map((p) => p.id);
  const game = GAMES.find((entry) => entry.id === room.gameId);
  if (ids.length < (game?.minPlayers ?? 2)) {
    // Phone-host rooms have no separate screen: either the host counts (they
    // play) or the host phone is the display and only the other phones count.
    const need = game?.minPlayers ?? 2;
    const reason = !isPhoneHostRoom(room)
      ? "（電視不計入）"
      : hostIsPlaying(room)
        ? ""
        : "（主持手機不計入）";
    throw new Error(`至少需要 ${need} 位${isPhoneHostRoom(room) ? "玩家" : "手機玩家"}才能開始${reason}`);
  }
  if (ids.length > (game?.maxPlayers ?? 20)) throw new Error(`這款遊戲最多支援 ${game?.maxPlayers ?? 20} 位玩家`);
  const current: Room = { ...room, settings: normalizeSettings(room.gameId, room.settings), participantIds: ids };
  const { finishedAt: _finished, privateHost: _ph, private: _pv, ...base } = current;
  const fullState = stamp(null, engine.createGame(current), now);
  // A time-box session's budget starts counting with its first game.
  const plan = base.sessionPlan;
  const sessionPlan =
    plan && plan.budgetMinutes && !plan.clockStartedAt && !plan.completedAt ? { ...plan, clockStartedAt: now } : plan;
  return publish({
    ...base,
    ...(sessionPlan ? { sessionPlan } : {}),
    status: "PLAYING",
    startedAt: now,
    lastTickAt: now,
    gameState: fullState,
  });
}

/**
 * A stored deadline makes duplicate host tabs, a delayed tick, and host takeover
 * advance the same clock. Never skip an entire reveal after a backgrounded tab.
 */
export function advanceRoomGame(room: Room, now = Date.now(), heartbeat = false): Room {
  if (room.status !== "PLAYING") return room;
  const engine = getGameEngine(room.gameId);
  if (!engine) return room;
  const live = forEngine(room);
  const state = live.gameState as State;
  if (state.phase === "result") return finish(live, now);
  const key = timerKey(state);
  const deadline = typeof state.phaseEndsAt === "number" ? state.phaseEndsAt : now + seconds(state) * 1000;
  const remaining = Math.max(0, Math.ceil((deadline - now) / 1000));
  const next = engine.updateGameState({ ...live, gameState: { ...state, [key]: remaining + 1 } });
  const updated = publish({
    ...room,
    ...(heartbeat ? { lastTickAt: now } : {}),
    gameState: stamp({ ...state, phaseEndsAt: deadline }, next, now),
  });
  return finish(updated, now);
}

export function applyRoomAction(
  room: Room,
  playerId: string,
  action: unknown,
  expected: ActionPhase,
  now = Date.now(),
): Room {
  const livePhase = forEngine(room).gameState.phase;
  if (
    room.status !== "PLAYING" ||
    room.gameId !== expected.gameId ||
    room.startedAt !== expected.startedAt ||
    (!connectedParticipantIds(room).includes(playerId) &&
      !(
        livePhase === "rules" &&
        room.hostPlayerId === playerId &&
        room.players[playerId]?.isConnected !== false &&
        room.players[playerId] &&
        (action as { type?: string } | null)?.type === "skipRules"
      ))
  )
    return room;
  const current = advanceRoomGame(room, now);
  const live = forEngine(current);
  if (
    current.status !== "PLAYING" ||
    live.gameState.phase !== expected.phase ||
    live.gameState.currentRound !== expected.round ||
    (expected.contextKey !== undefined && actionContextKey(live.gameState as State) !== expected.contextKey)
  )
    return current;
  const engine = getGameEngine(current.gameId)!;
  const next = engine.handlePlayerAction(live, playerId, action);
  const stamped = stamp(live.gameState as State, next as State, now, true);
  return finish(publish({ ...current, gameState: stamped }), now);
}

/** Rematch and switching games are lobby transitions, not an in-game endRound. */
export function returnRoomToLobby(room: Room, gameId = room.gameId): Room {
  if (!getGameEngine(gameId)) throw new Error("找不到這個遊戲");
  const {
    startedAt: _started,
    finishedAt: _finished,
    lastTickAt: _tick,
    participantIds: _ids,
    nextGameVotes: _votes,
    privateHost: _ph,
    private: _pv,
    ...base
  } = room;
  // Raw database rooms can lack an empty `gameState` / `players` (RTDB drops empty objects).
  const usedPromptIds = (room.gameState as State | undefined)?.usedPromptIds;
  const history = Array.isArray(usedPromptIds) ? (usedPromptIds as string[]) : [];
  const lobby: Room = {
    ...base,
    gameId,
    status: "LOBBY",
    gameState: {},
    settings: normalizeSettings(gameId, gameId === room.gameId ? room.settings : undefined),
    contentHistory: { ...room.contentHistory, ...(history.length ? { [room.gameId]: history.slice(-64) } : {}) },
    players: Object.fromEntries(
      Object.entries(room.players ?? {}).map(([id, p]) => [id, { ...p, score: 0, isReady: p.isHost }]),
    ),
  };
  // A rematch of the same game must keep the host's custom question deck:
  // every other host secret belongs to the finished match and is dropped.
  // Switching to a different game drops the deck too — the picker restores it.
  const keptQuizDeck = gameId === room.gameId ? room.privateHost?.quizDeck : undefined;
  if (keptQuizDeck !== undefined) lobby.privateHost = { quizDeck: keptQuizDeck };
  return lobby;
}

export function restartRoomGame(room: Room, now = Date.now()): Room {
  return startRoomGame(returnRoomToLobby(room), now);
}

/**
 * Load a freshly drawn random-playlist session into the room.
 *
 * The first entry becomes the room's game, carrying its suggested settings —
 * suggestions only, so the lobby can still edit them before the host starts.
 */
export function startRoomSession(room: Room, plan: RoomSessionPlan, now = Date.now()): Room {
  const entry = plan.entries[0];
  if (!entry) throw new Error("這個時段沒有排到遊戲，請重新抽一次");
  if (
    plan.mode === "battle" &&
    (plan.entries.length !== BATTLE_GAME_COUNT || new Set(plan.entries.map((item) => item.gameId)).size !== BATTLE_GAME_COUNT)
  ) {
    throw new Error(`決戰模式需要 ${BATTLE_GAME_COUNT} 款不同的遊戲，請重新抽選`);
  }
  if (plan.entries.some((item) => !getGameEngine(item.gameId))) throw new Error("清單中有找不到的遊戲，請重新抽選");
  const lobby = returnRoomToLobby(room, entry.gameId);
  const { totalScores: _oldScores, completedAt: _oldCompletion, clockStartedAt: _oldClock, gamePoints: _oldPoints, scoring: _oldScoring, ...freshPlan } = plan;
  return {
    ...lobby,
    settings: normalizeSettings(entry.gameId, entry.settings),
    sessionPlan: {
      ...freshPlan,
      // New battles weigh every game equally; see lib/battleScoring.
      ...(plan.mode === "battle" ? { scoring: "scaled" as const } : {}),
      played: [],
      startedAt: plan.startedAt || now,
    },
  };
}

function finishedGameScores(room: Room): Record<string, unknown> {
  const gameScores = (room.gameState as { currentScores?: unknown } | null)?.currentScores;
  return gameScores && typeof gameScores === "object" && !Array.isArray(gameScores)
    ? (gameScores as Record<string, unknown>)
    : {};
}

/** Battle points for the game that just finished (scaled plans only). */
export function battlePointsForRoom(room: Room): Record<string, number> {
  return battlePointsFor(finishedGameScores(room), participantIds(room));
}

function accumulatedScores(plan: RoomSessionPlan, room: Room): Record<string, number> {
  if (plan.scoring === "scaled") return addBattlePoints(plan.totalScores, battlePointsForRoom(room));
  // Legacy plans (started before scaling shipped) keep summing raw scores.
  const totals = { ...(plan.totalScores ?? {}) };
  const scores = finishedGameScores(room);

  // Keep a zero score for every participant who took part, even if they never
  // earned points in this particular game. Scores from past games remain when
  // a player disconnects before the next one.
  for (const id of participantIds(room)) totals[id] ??= 0;
  for (const [id, value] of Object.entries(scores)) {
    if (typeof value === "number" && Number.isFinite(value)) totals[id] = (totals[id] ?? 0) + value;
  }
  return totals;
}

/**
 * Finish the session's current game and promote the next entry.
 *
 * Battle sessions can only advance from RESULTS, so a game cannot be skipped.
 * Its score is added once as the current entry is removed. The last advance
 * leaves the room on RESULTS with the complete cumulative scoreboard.
 * Returns `null` when there is no active session to advance.
 */
export function advanceRoomSession(room: Room, now = Date.now()): Room | null {
  const stored = room.sessionPlan;
  if (!stored) return null;
  // RTDB drops empty arrays: a session that just started has no stored `played`.
  const plan: RoomSessionPlan = { ...stored, entries: arrayValue(stored.entries) as RoomSessionPlan["entries"],
    played: arrayValue(stored.played).filter((id): id is string => typeof id === "string"),
  };
  if (!plan.entries.length) return null;
  if (plan.mode === "battle" && room.status !== "RESULTS") {
    throw new Error("決戰模式不能跳過遊戲，請先完成目前這一局");
  }

  const [current, ...rest] = plan.entries;
  const played = plan.played.includes(current.gameId) ? plan.played : [...plan.played, current.gameId];
  const totalScores = plan.mode === "battle" ? accumulatedScores(plan, room) : plan.totalScores;
  const gamePoints =
    plan.mode === "battle" && plan.scoring === "scaled"
      ? { ...(plan.gamePoints ?? {}), [current.gameId]: battlePointsForRoom(room) }
      : plan.gamePoints;
  const nextPlan = {
    ...plan,
    entries: rest,
    played,
    ...(totalScores ? { totalScores } : {}),
    ...(gamePoints ? { gamePoints } : {}),
  };

  if (!rest.length) {
    return { ...room, sessionPlan: { ...nextPlan, completedAt: now } };
  }
  const next = rest[0];
  const lobby = returnRoomToLobby(room, next.gameId);
  return {
    ...lobby,
    settings: normalizeSettings(next.gameId, next.settings),
    sessionPlan: nextPlan,
  };
}

/** A manual game switch leaves a running session behind. */
export function leaveRoomSession(room: Room, gameId: string): Room {
  const plan = room.sessionPlan;
  if (!plan || (arrayValue(plan.entries) as RoomSessionPlan["entries"])[0]?.gameId === gameId) return room;
  const { sessionPlan: _dropped, ...rest } = room;
  return rest;
}

export function endRoomGame(room: Room, now = Date.now()): Room {
  if (room.status !== "PLAYING") return room;
  const live = forEngine(room);
  return finish(
    { ...live, gameState: { ...live.gameState, phase: "result" } },
    now,
  );
}

/**
 * Backup clock keepers, in order: connected match players other than the host.
 * Rank 0 relays as soon as the host goes quiet; rank k only after everyone
 * ahead of it has been quiet too, so normally exactly one phone writes.
 */
export function clockRelayRank(room: Room, userId: string): number {
  return connectedParticipantIds(room)
    .filter((id) => id !== room.hostPlayerId)
    .indexOf(userId);
}

/** Should `userId`'s phone advance the game clock now on behalf of a silent host? */
export function shouldRelayClock(room: Room, userId: string, now: number): boolean {
  if (room.status !== "PLAYING" || room.hostPlayerId === userId) return false;
  const rank = clockRelayRank(room, userId);
  if (rank < 0) return false;
  const hostLeft = room.players?.[room.hostPlayerId]?.isConnected === false;
  const lastHostTick = room.lastTickAt ?? room.startedAt ?? now;
  if (!hostLeft && now - lastHostTick <= CLOCK_RELAY_AFTER_MS) return false;
  if (rank === 0) return true;
  const lastAnyTick = Math.max(lastHostTick, room.lastRelayAt ?? 0);
  // Rank k waits one extra step per phone ahead of it, measured from the last
  // tick by anyone, so it only starts once every phone ahead has gone quiet.
  return now - lastAnyTick > CLOCK_RELAY_AFTER_MS + rank * CLOCK_RELAY_STEP_MS;
}

/**
 * Advance the stored deadlines without touching host ownership or the host
 * heartbeat (`lastTickAt`), so the takeover offer still appears if the host
 * stays away. Deadline-based ticks are idempotent, so a relay racing a
 * returning host can never double-advance a phase.
 */
export function relayRoomClock(room: Room, userId: string, now: number): Room {
  if (!shouldRelayClock(room, userId, now)) return room;
  const next = advanceRoomGame(room, now, false);
  return { ...next, lastRelayAt: now };
}

/** Compare-and-swap ownership; leave the current phase deadline untouched. */
export function claimRoomHost(room: Room, userId: string, expectedHostId: string, now: number): Room | null {
  const host = room.players?.[room.hostPlayerId];
  const stale = room.status === "PLAYING" && now - (room.lastTickAt ?? now) > HOST_STALE_MS;
  if (room.hostPlayerId !== expectedHostId || (host && host.isConnected !== false && !stale)) return null;
  if (!room.players?.[userId]?.isConnected) return null;
  return {
    ...room,
    hostPlayerId: userId,
    lastTickAt: now,
    // A phone player recovering a TV room must still be able to present the
    // shared stage (e.g. the Draw & Guess canvas). Phone-host mode gives them
    // both the stage and their own controller.
    ...(isParticipant(room.players[userId]) ? { hostMode: "phone" as const } : {}),
    players: Object.fromEntries(Object.entries(room.players).map(([id, p]) => [id, { ...p, isHost: id === userId }])),
  };
}

/** Bind taps to a poker decision or word challenge, even within the same phase. */
export function actionContextKey(state: State): string {
  return JSON.stringify([
    state.phase,
    state.currentRound,
    state.handNumber,
    state.street,
    state.toAct,
    state.actionSeq,
    state.wordSeq,
  ]);
}
