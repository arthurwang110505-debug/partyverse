import type { Achievement, GameEngine, GameSummary, Room } from "@/types";

export const REDPACKET_GAME_ID = "redpacket";

export type PacketKind = "gold" | "lucky" | "cake" | "orange" | "cracker";

export interface RedPacket {
  id: string;
  title: string;
  icon: string;
  color: string;
  kind: PacketKind;
  points: number;
}

export type RoundTwistId = "normal" | "double_gold" | "wealth_bonus" | "cracker_shield";

export interface RoundTwist {
  id: RoundTwistId;
  title: string;
  description: string;
  icon: string;
}

export interface RedPacketState {
  phase: "picking" | "reveal" | "result";
  currentRound: number;
  totalRounds: number;
  timeLeft: number;
  twist: RoundTwist;
  packets: RedPacket[];
  picks: Record<string, string>;
  roundDeltas: Record<string, number>;
  soloWins: Record<string, number>;
  crackerHits: Record<string, number>;
  currentScores: Record<string, number>;
  winnerId: string | null;
}

export interface PickPacketAction {
  type: "pickPacket";
  packetId: string;
}

const PACKET_DESIGNS = [
  { id: "packet_red", title: "大紅燙金包", icon: "🧧", color: "#ef4444" },
  { id: "packet_gold", title: "招財進寶包", icon: "🪙", color: "#facc15" },
  { id: "packet_lantern", title: "花燈迎福包", icon: "🏮", color: "#f97316" },
  { id: "packet_blossom", title: "花開富貴包", icon: "🌸", color: "#ec4899" },
  { id: "packet_fish", title: "年年有餘包", icon: "🐟", color: "#06b6d4" },
];

const TWISTS: RoundTwist[] = [
  {
    id: "normal",
    icon: "🧧",
    title: "經典抽紅包",
    description: "獨自抽中紅包全額獨吞；多人撞包平分分數，抽到鞭炮的人扣分！",
  },
  {
    id: "double_gold",
    icon: "✨",
    title: "財神加持 ×2",
    description: "本回合的最大金元寶分數直接翻倍！小心大家全都衝這包！",
  },
  {
    id: "wealth_bonus",
    icon: "🪙",
    title: "財神爺加碼",
    description: "只要你是該正分紅包的唯一挑選者，額外獲得 +10 分財神加碼金！",
  },
  {
    id: "cracker_shield",
    icon: "🧨",
    title: "爆竹護體",
    description: "本回合鞭炮扣分減半；若全場無人抽中鞭炮，全員 +5 分好彩頭！",
  },
];

function shuffle<T>(arr: T[], rand: () => number = Math.random): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildRound(round: number, rand: () => number = Math.random): { twist: RoundTwist; packets: RedPacket[] } {
  const twist = round === 1 ? TWISTS[0] : TWISTS[Math.floor(rand() * TWISTS.length)] ?? TWISTS[0];
  const rewards: Array<{ kind: PacketKind; points: number }> = shuffle(
    [
      { kind: "gold", points: twist.id === "double_gold" ? 60 : 30 },
      { kind: "lucky", points: 20 },
      { kind: "cake", points: 15 },
      { kind: "orange", points: 10 },
      { kind: "cracker", points: twist.id === "cracker_shield" ? -5 : -15 },
    ],
    rand,
  );
  const designs = shuffle(PACKET_DESIGNS, rand);
  const packets: RedPacket[] = designs.map((design, idx) => ({
    ...design,
    kind: rewards[idx].kind,
    points: rewards[idx].points,
  }));
  return { twist, packets };
}

function initialScores(players: Room["players"]): Record<string, number> {
  const scores: Record<string, number> = {};
  for (const id of Object.keys(players)) scores[id] = 0;
  return scores;
}

function pickDuration(room: Room<RedPacketState>): number {
  return Math.max(8, Math.min(30, room.settings?.timer ?? 12));
}

function resolveRound(state: RedPacketState, room: Room<RedPacketState>): RedPacketState {
  const scores = { ...state.currentScores };
  const soloWins = { ...state.soloWins };
  const crackerHits = { ...state.crackerHits };
  const roundDeltas: Record<string, number> = {};
  for (const id of Object.keys(room.players)) roundDeltas[id] = 0;

  const packetPickers: Record<string, string[]> = {};
  for (const packet of state.packets) packetPickers[packet.id] = [];
  for (const [playerId, packetId] of Object.entries(state.picks)) {
    if (packetPickers[packetId]) packetPickers[packetId].push(playerId);
  }

  let anyoneHitCracker = false;

  for (const packet of state.packets) {
    const pickers = packetPickers[packet.id] ?? [];
    if (pickers.length === 0) continue;

    if (packet.kind === "cracker") {
      anyoneHitCracker = true;
      for (const id of pickers) {
        roundDeltas[id] = (roundDeltas[id] ?? 0) + packet.points;
        crackerHits[id] = (crackerHits[id] ?? 0) + 1;
      }
    } else {
      const share = Math.max(1, Math.round(packet.points / pickers.length));
      const soloBonus = pickers.length === 1 && state.twist.id === "wealth_bonus" ? 10 : 0;
      for (const id of pickers) {
        roundDeltas[id] = (roundDeltas[id] ?? 0) + share + soloBonus;
        if (pickers.length === 1) {
          soloWins[id] = (soloWins[id] ?? 0) + 1;
        }
      }
    }
  }

  if (state.twist.id === "cracker_shield" && !anyoneHitCracker) {
    for (const id of Object.keys(room.players)) {
      roundDeltas[id] = (roundDeltas[id] ?? 0) + 5;
    }
  }

  for (const id of Object.keys(room.players)) {
    scores[id] = Math.max(0, (scores[id] ?? 0) + (roundDeltas[id] ?? 0));
  }

  return {
    ...state,
    phase: "reveal",
    timeLeft: 7,
    roundDeltas,
    soloWins,
    crackerHits,
    currentScores: scores,
  };
}

export const RedPacketEngine: GameEngine<RedPacketState> = {
  createGame(room) {
    const totalRounds = Math.max(1, Math.min(8, room.settings?.rounds ?? 4));
    const { twist, packets } = buildRound(1);
    return {
      phase: "picking",
      currentRound: 1,
      totalRounds,
      timeLeft: pickDuration(room),
      twist,
      packets,
      picks: {},
      roundDeltas: {},
      soloWins: initialScores(room.players),
      crackerHits: initialScores(room.players),
      currentScores: initialScores(room.players),
      winnerId: null,
    };
  },

  startGame(room) {
    return this.createGame(room);
  },

  handlePlayerAction(room, playerId, action) {
    const state = room.gameState;
    if (!state || state.phase !== "picking") return state;
    const act = action as PickPacketAction;
    if (act?.type !== "pickPacket" || typeof act.packetId !== "string") return state;
    if (!state.packets.some((p) => p.id === act.packetId)) return state;

    const picks = { ...state.picks, [playerId]: act.packetId };
    const nextState: RedPacketState = { ...state, picks };
    const connected = Object.keys(room.players).filter((id) => room.players[id]?.isConnected !== false);
    if (connected.length > 0 && connected.every((id) => Boolean(picks[id]))) {
      return resolveRound(nextState, room);
    }
    return nextState;
  },

  updateGameState(room) {
    const state = room.gameState;
    if (!state || state.phase === "result") return state;

    const nextTime = state.timeLeft - 1;
    if (nextTime > 0) return { ...state, timeLeft: nextTime };

    if (state.phase === "picking") {
      return resolveRound(state, room);
    }

    if (state.phase === "reveal") {
      if (state.currentRound >= state.totalRounds) {
        const entries = Object.entries(state.currentScores).sort((a, b) => b[1] - a[1]);
        return {
          ...state,
          phase: "result",
          timeLeft: 0,
          winnerId: entries[0]?.[0] ?? null,
        };
      }
      const nextRound = state.currentRound + 1;
      const { twist, packets } = buildRound(nextRound);
      return {
        ...state,
        phase: "picking",
        currentRound: nextRound,
        timeLeft: pickDuration(room),
        twist,
        packets,
        picks: {},
        roundDeltas: {},
      };
    }

    return state;
  },

  endRound(room) {
    return this.createGame(room);
  },

  endGame(room): GameSummary {
    const state = room.gameState;
    const scores = state?.currentScores ?? {};
    const entries = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    const winnerId = state?.winnerId ?? entries[0]?.[0] ?? "";

    const achievements: Achievement[] = [];
    if (winnerId) {
      achievements.push({
        id: "newyear_lucky_star",
        name: "新春財神",
        icon: "🧧",
        description: "累積最多過年紅包分數，榮登新春派對焦點",
        playerId: winnerId,
      });
    }
    const topSolo = Object.entries(state?.soloWins ?? {}).sort((a, b) => b[1] - a[1])[0];
    if (topSolo && topSolo[1] > 0) {
      achievements.push({
        id: "packet_hog",
        name: "紅包獨吞王",
        icon: "🪙",
        description: `成功獨佔紅包 ${topSolo[1]} 次，精準避開撞包`,
        playerId: topSolo[0],
      });
    }
    const topCracker = Object.entries(state?.crackerHits ?? {}).sort((a, b) => b[1] - a[1])[0];
    if (topCracker && topCracker[1] > 0) {
      achievements.push({
        id: "cracker_magnet",
        name: "鞭炮吸引器",
        icon: "🧨",
        description: `抽中鞭炮 ${topCracker[1]} 次，衰運退散、明年再來！`,
        playerId: topCracker[0],
      });
    }

    return { scores, achievements, winnerId };
  },

  calculateScores(room) {
    return room.gameState?.currentScores ?? {};
  },
};
