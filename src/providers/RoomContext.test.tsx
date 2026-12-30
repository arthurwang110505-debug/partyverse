// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

/**
 * Regression cover for the reported "the second room flashes to /join" bug, on
 * the transport that caused it: Firebase, where the room snapshot is a network
 * round trip behind the membership check.
 *
 * The React tree is exercised for real (`RoomProvider` + `RoomGate`), with the
 * Firebase SDK replaced by an in-memory database whose room snapshots are only
 * released when the test says so. `/create` and `/room` mount different
 * providers, so "navigating" between them is unmounting one `RoomProvider` and
 * mounting another — which is exactly what these tests do.
 */

const fake = vi.hoisted(() => {
  const rooms = new Map<string, unknown>();
  const systemQueue: Array<() => void> = [];
  const roomQueue: Array<() => void> = [];

  const read = (path: string): unknown => {
    let prefix = path;
    let rest = "";
    while (!rooms.has(prefix)) {
      const cut = prefix.lastIndexOf("/");
      if (cut < 0) return undefined;
      rest = rest ? `${prefix.slice(cut + 1)}/${rest}` : prefix.slice(cut + 1);
      prefix = prefix.slice(0, cut);
    }
    let value = rooms.get(prefix);
    for (const key of rest ? rest.split("/") : []) {
      if (value === null || typeof value !== "object") return undefined;
      value = (value as Record<string, unknown>)[key];
    }
    return value;
  };

  return {
    auth: { currentUser: null as { uid: string } | null },
    snapshot: (value: unknown) => ({
      val: () => value ?? null,
      exists: () => value !== undefined && value !== null,
    }),
    read,
    write: (path: string, value: unknown) => rooms.set(path, value),
    reset: () => {
      rooms.clear();
      systemQueue.length = 0;
      roomQueue.length = 0;
      fake.auth.currentUser = null;
    },
    deferSystem: (deliver: () => void) => systemQueue.push(deliver),
    deferRoom: (deliver: () => void) => roomQueue.push(deliver),
    /** Auth state and `.info/*` reads: fast, "next tick" work. */
    flushSystem: () => systemQueue.splice(0).forEach((deliver) => deliver()),
    /** Room snapshots: the slow round trip that used to be mistaken for absence. */
    flushRooms: () => roomQueue.splice(0).forEach((deliver) => deliver()),
    pendingRooms: () => roomQueue.length,
  };
});

const nav = vi.hoisted(() => ({ replace: [] as string[], push: [] as string[] }));

vi.mock("@/lib/firebase", () => ({
  db: { name: "fake-db" },
  auth: {
    get currentUser() {
      return fake.auth.currentUser;
    },
  },
}));

vi.mock("firebase/database", () => ({
  ref: (_db: unknown, path: string) => ({ path }),
  get: (target: { path: string }) => Promise.resolve(fake.snapshot(fake.read(target.path))),
  onValue: (target: { path: string }, next: (snap: unknown) => void) => {
    let active = true;
    const deliver = () => {
      if (active) next(fake.snapshot(fake.read(target.path)));
    };
    if (target.path.startsWith(".info")) fake.deferSystem(deliver);
    else fake.deferRoom(deliver);
    return () => {
      active = false;
    };
  },
  runTransaction: (target: { path: string }, updater: (current: unknown) => unknown) => {
    const next = updater(fake.read(target.path) ?? null);
    if (next === undefined) return Promise.resolve({ committed: false, snapshot: fake.snapshot(undefined) });
    fake.write(target.path, next);
    return Promise.resolve({ committed: true, snapshot: fake.snapshot(next) });
  },
  update: (target: { path: string }, values: Record<string, unknown>) => {
    const current = (fake.read(target.path) ?? {}) as Record<string, unknown>;
    fake.write(target.path, { ...current, ...values });
    return Promise.resolve();
  },
  remove: () => Promise.resolve(),
  goOnline: () => undefined,
  onDisconnect: () => ({ update: () => Promise.resolve(), cancel: () => Promise.resolve() }),
  serverTimestamp: () => 0,
}));

vi.mock("firebase/auth", () => ({
  onAuthStateChanged: (_auth: unknown, next: (user: unknown) => void) => {
    let active = true;
    fake.deferSystem(() => {
      if (active) next(fake.auth.currentUser);
    });
    return () => {
      active = false;
    };
  },
  signInAnonymously: () => Promise.resolve({ user: fake.auth.currentUser }),
}));

// `useRouter()` returns a stable object in the App Router; an unstable one here
// would re-run effects that depend on it on every render.
const router = { replace: (href: string) => nav.replace.push(href), push: (href: string) => nav.push.push(href) };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => <a href={href}>{children}</a>,
}));

const { RoomProvider, useRoom } = await import("./RoomContext");
const { normalizeSettings } = await import("@/constants/gameSettings");
const { forgetRoomSession } = await import("@/lib/roomSession");
const { RoomGate } = await import("@/app/room/[roomCode]/RoomGate");
const { ToastProvider } = await import("./ToastProvider");

let api: ReturnType<typeof useRoom> | null = null;

function Probe() {
  api = useRoom();
  return null;
}

function Tree({ roomCode }: { roomCode: string }) {
  return (
    <RoomProvider>
      <ToastProvider>
        <Probe />
        <RoomGate roomCode={roomCode} hostOnly>
          <div data-testid="host-view">大螢幕</div>
        </RoomGate>
      </ToastProvider>
    </RoomProvider>
  );
}

/** The create form's side of the world: a provider with no room gate at all. */
function CreateTree() {
  return (
    <RoomProvider>
      <ToastProvider>
        <Probe />
      </ToastProvider>
    </RoomProvider>
  );
}

async function createRoom() {
  let code = "";
  await act(async () => {
    code = await api!.createRoom("bombcountdown", "客廳電視");
  });
  return code;
}

/** A hand-written playlist, so the assertions do not depend on a random draw. */
function flashPlan() {
  return {
    mode: "flash" as const,
    budgetMinutes: 3,
    entries: [
      { gameId: "whackmoles", minutes: 1, settings: normalizeSettings("whackmoles", { timer: 2, rounds: 10 }) },
      { gameId: "brainteaser", minutes: 2, settings: normalizeSettings("brainteaser", { timer: 10, rounds: 4 }) },
    ],
    played: [],
    startedAt: 1000,
  };
}

/** Publish a room snapshot into the fake database and hand it to the provider. */
async function publishRoom(roomCode: string, patch: Record<string, unknown>) {
  const current = fake.read(`rooms/${roomCode}`) as Record<string, unknown>;
  fake.write(`rooms/${roomCode}`, { ...current, ...patch });
  // Refreshing auth re-subscribes the room listener, which is how the fake
  // database hands out the new snapshot.
  await flush("system");
  await flush("rooms");
}

async function flush(which: "system" | "rooms") {
  for (let round = 0; round < 3; round++) {
    await act(async () => {
      if (which === "system") fake.flushSystem();
      else fake.flushRooms();
      await Promise.resolve();
    });
  }
}

beforeEach(() => {
  fake.reset();
  nav.replace.length = 0;
  nav.push.length = 0;
  sessionStorage.clear();
  localStorage.clear();
  forgetRoomSession();
  fake.auth.currentUser = { uid: "tv-uid" };
});

afterEach(() => {
  cleanup();
  api = null;
});

describe("creating a room after closing one", () => {
  it("keeps the host on the big screen across both creations", async () => {
    // 1. Host creates the first room from /create.
    render(<CreateTree />);
    const first = await createRoom();
    expect(first).toMatch(/^[A-Z0-9]{5}$/);

    // 2. `/room/<code>/host` is a different route segment: another provider.
    cleanup();
    render(<Tree roomCode={first} />);
    expect(screen.getByTestId("host-view")).toBeTruthy();
    await flush("system");
    await flush("rooms");
    expect(screen.getByTestId("host-view")).toBeTruthy();
    expect(nav.replace).toEqual([]);

    // 3. Close it. The room is gone, so the honest destination is home.
    await act(async () => {
      await api!.endRoom();
    });
    cleanup();
    render(<Tree roomCode={first} />);
    await flush("system");
    expect(nav.replace).not.toContain(`/join/${first}`);

    // 4. Same device, second room, from /create again.
    cleanup();
    render(<CreateTree />);
    const second = await createRoom();
    expect(second).not.toBe(first);
    // The room listener has NOT delivered yet — the historically fatal moment.
    expect(fake.pendingRooms()).toBeGreaterThan(0);

    // 5. Back to the host screen with a fresh provider and no snapshot in hand.
    cleanup();
    nav.replace.length = 0;
    render(<Tree roomCode={second} />);
    expect(screen.getByTestId("host-view")).toBeTruthy();
    expect(nav.replace).toEqual([]);

    // 6. Auth resolves and the membership check runs; the room snapshot is still
    //    in flight. The host screen must not be handed to the join form.
    await flush("system");
    expect(nav.replace).toEqual([]);
    expect(screen.getByTestId("host-view")).toBeTruthy();

    // 7. The snapshot lands; the host screen must still be the host screen.
    await flush("rooms");
    expect(nav.replace).toEqual([]);
    expect(screen.getByTestId("host-view")).toBeTruthy();
  });

  it("still sends a device with no session to the join form", async () => {
    render(<Tree roomCode="ABCDE" />);
    await flush("system");
    await flush("rooms");
    expect(nav.replace).toEqual(["/join/ABCDE"]);
    expect(screen.queryByTestId("host-view")).toBeNull();
  });

  it("sends a phone that is not the host to its controller", async () => {
    render(<CreateTree />);
    const code = await createRoom();
    // The phone joins: the room node itself gains its player record.
    const room = fake.read(`rooms/${code}`) as Record<string, unknown>;
    fake.write(`rooms/${code}`, {
      ...room,
      players: {
        ...(room.players as Record<string, unknown>),
        phone: {
          id: "phone",
          nickname: "好友1",
          avatar: "🦊",
          isHost: false,
          role: "player",
          isConnected: true,
          isReady: false,
          score: 0,
        },
      },
    });

    // The phone scanned the QR code: its own identity and its own session.
    cleanup();
    fake.auth.currentUser = { uid: "phone" };
    sessionStorage.setItem(
      "partyverse_session",
      JSON.stringify({ userId: "phone", roomCode: code, nickname: "好友1", mode: "firebase" }),
    );
    render(<Tree roomCode={code} />);
    await flush("system");
    await flush("rooms");
    expect(nav.replace).toEqual([`/room/${code}/play`]);
  });

  it("draws a playlist at create time and rolls it game by game", async () => {
    const plan = flashPlan();
    render(<CreateTree />);
    let code = "";
    await act(async () => {
      code = await api!.createRoom("whackmoles", "客廳電視", plan.entries[0].settings, plan);
    });

    // The room carries the whole drawn session, not just its first game.
    const stored = fake.read(`rooms/${code}`) as { gameId: string; sessionPlan: { entries: { gameId: string }[] } };
    expect(stored.gameId).toBe("whackmoles");
    expect(stored.sessionPlan.entries.map((entry) => entry.gameId)).toEqual(["whackmoles", "brainteaser"]);

    await flush("rooms");
    expect(api!.room?.sessionPlan?.mode).toBe("flash");

    // Game one ends on the results screen; the host rolls on to game two.
    await publishRoom(code, { status: "RESULTS" });
    let next: unknown = "unset";
    await act(async () => {
      next = await api!.advanceSession();
    });
    expect(next).not.toBeNull();

    const rolled = fake.read(`rooms/${code}`) as {
      gameId: string;
      status: string;
      settings: { timer: number };
      sessionPlan: { played: string[]; entries: { gameId: string }[] };
    };
    expect(rolled.gameId).toBe("brainteaser");
    expect(rolled.status).toBe("LOBBY");
    // The entry's suggested settings came with it, ready for the host to tweak.
    expect(rolled.settings.timer).toBe(10);
    expect(rolled.sessionPlan.played).toEqual(["whackmoles"]);
    expect(rolled.sessionPlan.entries.map((entry) => entry.gameId)).toEqual(["brainteaser"]);

    // A reloaded TV (new provider) reads the rolled room — and its session — back.
    cleanup();
    render(<CreateTree />);
    await flush("system");
    await flush("rooms");
    expect(api!.room?.gameId).toBe("brainteaser");
    expect(api!.room?.sessionPlan?.played).toEqual(["whackmoles"]);

    // Last game ends: the session closes instead of switching anywhere.
    await publishRoom(code, { status: "RESULTS" });
    let finished: unknown = "unset";
    await act(async () => {
      finished = await api!.advanceSession();
    });
    expect(finished).toBeNull();
    const done = fake.read(`rooms/${code}`) as {
      status: string;
      sessionPlan: { entries: unknown[]; completedAt: number };
    };
    expect(done.status).toBe("RESULTS");
    expect(done.sessionPlan.entries).toEqual([]);
    expect(done.sessionPlan.completedAt).toBeGreaterThan(0);
  });

  it("starts a drawn session from a waiting lobby, and drops it on a manual switch", async () => {
    render(<CreateTree />);
    const code = await createRoom();
    await flush("rooms");
    expect(api!.room?.id).toBe(code);

    await act(async () => {
      await api!.startSession(flashPlan());
    });
    const started = fake.read(`rooms/${code}`) as { gameId: string; sessionPlan: { entries: unknown[] } };
    expect(started.gameId).toBe("whackmoles");
    expect(started.sessionPlan.entries).toHaveLength(2);

    // Picking a different game by hand means leaving the random session behind.
    await act(async () => {
      await api!.switchGame("brainteaser");
    });
    const switched = fake.read(`rooms/${code}`) as { gameId: string; sessionPlan?: unknown };
    expect(switched.gameId).toBe("brainteaser");
    expect(switched.sessionPlan).toBeUndefined();
  });
});

describe("phone-host rooms", () => {
  type HostSeat = { role?: string; isReady?: boolean; hostMode?: string };

  it("makes a playing phone host a participant who still has to get ready", async () => {
    render(<CreateTree />);
    let code = "";
    await act(async () => {
      code = await api!.createRoom("brainteaser", "主持手機", undefined, undefined, {
        hostMode: "phone",
        hostPlays: true,
      });
    });

    const stored = fake.read(`rooms/${code}`) as { hostMode?: string; players: Record<string, HostSeat> };
    expect(stored.hostMode).toBe("phone");
    const host = stored.players["tv-uid"];
    expect(host.role).toBe("player");
    expect(host.isReady).toBe(false);

    // A reloaded provider parses the mode back instead of silently downgrading
    // the room to the big-screen flow.
    await flush("rooms");
    expect(api!.room?.hostMode).toBe("phone");
    expect(api!.room?.players["tv-uid"].role).toBe("player");
  });

  it("keeps a presenting phone host out of the roster", async () => {
    render(<CreateTree />);
    let code = "";
    await act(async () => {
      code = await api!.createRoom("brainteaser", "主持手機", undefined, undefined, {
        hostMode: "phone",
        hostPlays: false,
      });
    });
    const stored = fake.read(`rooms/${code}`) as { players: Record<string, HostSeat> };
    expect(stored.players["tv-uid"].role).toBe("display");
    expect(stored.players["tv-uid"].isReady).toBe(true);
  });

  it("leaves big-screen rooms exactly as they were", async () => {
    render(<CreateTree />);
    const code = await createRoom();
    const stored = fake.read(`rooms/${code}`) as { hostMode?: string; players: Record<string, HostSeat> };
    // No new field is written, so old clients keep reading the same room shape.
    expect(stored.hostMode).toBeUndefined();
    expect(stored.players["tv-uid"].role).toBe("display");
    expect(stored.players["tv-uid"].isReady).toBe(true);
    expect(api!.room?.hostMode).toBeUndefined();
  });
});
