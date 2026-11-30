"use client";

import { useEffect, useState } from "react";
import { CLOCK_RELAY_AFTER_MS, HOST_STALE_MS } from "@/constants/room";
import { useRoom } from "@/providers/RoomContext";
import { useToast } from "@/providers/ToastProvider";
import { Button } from "@/components/ui/Button";

/** Independent clock: an absent host cannot trigger React renders for us. */
export function HostRecoveryNotice() {
  const { room, isHost, claimHost, connectionStatus } = useRoom();
  const { toast } = useToast();
  const [now, setNow] = useState(0);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  if (!room || room.status !== "PLAYING") return null;
  const disconnected = connectionStatus === "disconnected" || connectionStatus === "reconnecting";
  const hostLeft = room.players[room.hostPlayerId]?.isConnected === false;
  const silentFor = now - (room.lastTickAt ?? now);
  // The game clock is relayed by a player phone after a few quiet seconds, so
  // the game keeps going; taking over the host screen is only offered later.
  const relaying = !isHost && (hostLeft || silentFor > CLOCK_RELAY_AFTER_MS);
  const stale = !isHost && (hostLeft || silentFor > HOST_STALE_MS);
  if (!disconnected && !relaying) return null;
  const takeOver = async () => {
    setPending(true);
    try {
      await claimHost();
      toast("已接管房主，遊戲繼續");
    } catch (error) {
      toast(error instanceof Error ? error.message : "接管失敗，請重試");
    } finally {
      setPending(false);
    }
  };
  return (
    <div className="mt-4 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-center" role="status">
      <p className="text-sm text-amber-200">
        {disconnected
          ? "正在重新連線，請保留此頁面…"
          : stale
            ? "主畫面離線中，玩家手機正代為計時，遊戲不中斷。需要主畫面時可以由你接管。"
            : "主畫面暫時沒有回應，玩家手機正代為計時…"}
      </p>
      {stale && !disconnected && (
        <Button className="mt-2" size="sm" variant="ghost" loading={pending} onClick={() => void takeOver()}>
          由我接管房主
        </Button>
      )}
    </div>
  );
}
