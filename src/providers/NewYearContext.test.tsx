// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import type { Room } from "@/types";
import { startRoomGame } from "@/lib/gameSession";
import { startPlayingRoom, testRoom } from "@/test/fixtures";
import { FESTOON_COUNT, NewYearProvider, useNewYear, usePauseFestoons } from "./NewYearContext";
import { RoomGate } from "@/app/room/[roomCode]/RoomGate";

const nav = vi.hoisted(() => ({ replace: vi.fn() }));
const roomState = vi.hoisted(() => ({
  current: null as {
    room: Room | null;
    player: Room["players"][string] | null;
    loading: boolean;
    pendingRoomCode: string | null;
    lostRoomCode: string | null;
    isHost: boolean;
  } | null,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace, push: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => <a href={href}>{children}</a>,
}));

vi.mock("@/providers/RoomContext", () => ({
  useRoom: () => roomState.current,
}));

function PauseConsumer({ paused }: { paused: boolean }) {
  usePauseFestoons(paused);
  return null;
}

function festoonCount() {
  return document.querySelectorAll(".newyear-festoon").length;
}

function setGateRoom(room: Room, playerId: string) {
  roomState.current = {
    room,
    player: room.players[playerId] ?? null,
    loading: false,
    pendingRoomCode: null,
    lostRoomCode: null,
    isHost: playerId === room.hostPlayerId,
  };
}

function GateTree({ hostOnly = false }: { hostOnly?: boolean }) {
  return (
    <NewYearProvider>
      <RoomGate roomCode="TESTA" hostOnly={hostOnly}>
        <p>房間畫面</p>
      </RoomGate>
    </NewYearProvider>
  );
}

beforeEach(() => {
  nav.replace.mockClear();
  roomState.current = null;
});

afterEach(cleanup);

describe("NewYearProvider festoon pausing", () => {
  it("unmounts every animated lantern while paused and restores them when unpaused", () => {
    const tree = (paused: boolean) => (
      <NewYearProvider>
        <PauseConsumer paused={paused} />
      </NewYearProvider>
    );

    const { rerender } = render(tree(false));
    expect(screen.getByTestId("festoon-overlay")).toBeTruthy();
    expect(festoonCount()).toBe(FESTOON_COUNT);

    rerender(tree(true));
    expect(screen.queryByTestId("festoon-overlay")).toBeNull();
    expect(festoonCount()).toBe(0);

    rerender(tree(false));
    expect(screen.getByTestId("festoon-overlay")).toBeTruthy();
    expect(festoonCount()).toBe(FESTOON_COUNT);
  });

  it("reference-counts overlapping pauses and releases cleanly on unmount under StrictMode", () => {
    const tree = (first: boolean, second: boolean) => (
      <StrictMode>
        <NewYearProvider>
          <PauseConsumer paused={first} />
          {second && <PauseConsumer paused />}
        </NewYearProvider>
      </StrictMode>
    );

    const { rerender } = render(tree(true, true));
    expect(festoonCount()).toBe(0);

    rerender(tree(false, true));
    expect(festoonCount()).toBe(0);

    rerender(tree(false, false));
    expect(festoonCount()).toBe(FESTOON_COUNT);
  });

  it("is a safe no-op outside NewYearProvider and still reports newYearMode", () => {
    let mode: boolean | null = null;
    function Bare() {
      mode = useNewYear().newYearMode;
      usePauseFestoons(true);
      return <p>無外層 Provider</p>;
    }

    render(<Bare />);
    expect(screen.getByText("無外層 Provider")).toBeTruthy();
    expect(mode).toBe(true);
    expect(festoonCount()).toBe(0);
  });
});

describe("RoomGate festoon layer during gameplay", () => {
  it.each([
    { label: "host", hostOnly: true, playerId: "tv" },
    { label: "player", hostOnly: false, playerId: "p1" },
  ])("keeps lanterns in the $label lobby, removes them for briefing and play, and restores them afterwards", ({ hostOnly, playerId }) => {
    const base = testRoom("drawandguess");
    setGateRoom(base, playerId);
    const view = (host: boolean) => <GateTree hostOnly={host} />;

    const { rerender } = render(view(hostOnly));
    expect(screen.getByText("房間畫面")).toBeTruthy();
    expect(festoonCount()).toBe(FESTOON_COUNT);

    // Rules briefing is already PLAYING: onboarding must be unobstructed too.
    setGateRoom(startRoomGame(base, 1000), playerId);
    rerender(view(hostOnly));
    expect(screen.getByText("房間畫面")).toBeTruthy();
    expect(festoonCount()).toBe(0);

    setGateRoom(startPlayingRoom(base, 1000), playerId);
    rerender(view(hostOnly));
    expect(screen.getByText("房間畫面")).toBeTruthy();
    expect(festoonCount()).toBe(0);

    const results: Room = { ...startPlayingRoom(base, 1000), status: "RESULTS" };
    setGateRoom(results, playerId);
    rerender(view(hostOnly));
    expect(nav.replace).toHaveBeenCalledWith("/room/TESTA/results");
    expect(festoonCount()).toBe(FESTOON_COUNT);

    setGateRoom(base, playerId);
    rerender(view(hostOnly));
    expect(screen.getByText("房間畫面")).toBeTruthy();
    expect(festoonCount()).toBe(FESTOON_COUNT);
  });

  it("restores lanterns when leaving a live match unmounts the gate under a persistent root provider", () => {
    setGateRoom(startPlayingRoom(testRoom("whackmoles"), 1000), "p1");
    const tree = (inRoom: boolean) => (
      <NewYearProvider>
        {inRoom ? (
          <RoomGate roomCode="TESTA">
            <p>遊戲中</p>
          </RoomGate>
        ) : (
          <p>回到首頁</p>
        )}
      </NewYearProvider>
    );

    const { rerender } = render(tree(true));
    expect(festoonCount()).toBe(0);

    rerender(tree(false));
    expect(screen.getByText("回到首頁")).toBeTruthy();
    expect(festoonCount()).toBe(FESTOON_COUNT);
  });
});
