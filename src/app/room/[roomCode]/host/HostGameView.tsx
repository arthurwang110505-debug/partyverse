"use client";

import type { ComponentType } from "react";
import { RULES_PHASE } from "@/engine/rulesTour";
import { useRoom } from "@/providers/RoomContext";
import { HostShell } from "@/components/game/HostShell";
import { RulesTour } from "@/components/game/RulesTour";
import { SessionClockBadge } from "@/components/game/SessionClockBadge";
import { isPhoneHostRoom } from "@/lib/hostMode";
import HostBombCountdown from "./views/HostBombCountdown";
import HostWerewolf from "./views/HostWerewolf";
import HostChristmasGift from "./views/HostChristmasGift";
import HostAiBullshit from "./views/HostAiBullshit";
import HostUndercover from "./views/HostUndercover";
import HostSong3Seconds from "./views/HostSong3Seconds";
import HostKingTonight from "./views/HostKingTonight";
import HostFireworkMaster from "./views/HostFireworkMaster";
import HostDrawAndGuess from "./views/HostDrawAndGuess";
import HostRealBattle from "./views/HostRealBattle";
import HostMysteryRoom from "./views/HostMysteryRoom";
import HostMusicalChairs from "./views/HostMusicalChairs";
import HostWhackMoles from "./views/HostWhackMoles";
import HostSimonSays from "./views/HostSimonSays";
import HostWordChain from "./views/HostWordChain";
import HostBrainTeaser from "./views/HostBrainTeaser";
import HostFollowMe from "./views/HostFollowMe";
import HostGeoGuessr from "./views/HostGeoGuessr";
import HostEstimation from "./views/HostEstimation";
import HostPartyQuiz from "./views/HostPartyQuiz";
import { preloadWordDictionary } from "@/hooks/useWordDictionary";
import { useEffect } from "react";

const VIEWS: Record<string, ComponentType> = {
  bombcountdown: HostBombCountdown,
  werewolf: HostWerewolf,
  christmasgift: HostChristmasGift,
  aibullshit: HostAiBullshit,
  whoisundercoveragent: HostUndercover,
  song3seconds: HostSong3Seconds,
  kingtonight: HostKingTonight,
  fireworkmaster: HostFireworkMaster,
  drawandguess: HostDrawAndGuess,
  realbattle: HostRealBattle,
  mysteryroom: HostMysteryRoom,
  musicalchairs: HostMusicalChairs,
  whackmoles: HostWhackMoles,
  simonsays: HostSimonSays,
  wordchain: HostWordChain,
  brainteaser: HostBrainTeaser,
  followme: HostFollowMe,
  geoguessr: HostGeoGuessr,
  estimation: HostEstimation,
  partyquiz: HostPartyQuiz,
};

/** Dispatch first: never interpret another game's state as bomb state. */
export default function HostGameView() {
  const { room } = useRoom();
  const gameId = room?.gameId;
  // 文字接龍 judges words with a dictionary: fetch it during the rules briefing.
  useEffect(() => {
    if (gameId === "wordchain") void preloadWordDictionary();
  }, [gameId]);
  if (!room) return null;
  const View = VIEWS[room.gameId];
  const body =
    (room.gameState as { phase?: string } | undefined)?.phase === RULES_PHASE ? (
      <RulesTour variant="host" />
    ) : View ? (
      <View />
    ) : (
      <HostShell>
        <p role="alert">找不到這個遊戲，請回大廳重新選擇。</p>
      </HostShell>
    );
  return (
    <>
      {body}
      {/* Random time box: keep the session countdown on the stage during play.
          Phone-host rooms show it inline instead (their bottom edge is the tab dock). */}
      {!isPhoneHostRoom(room) && <SessionClockBadge plan={room.sessionPlan} floating />}
    </>
  );
}
