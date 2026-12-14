import { expect, test, type Page } from "@playwright/test";
import { advanceRoomGame } from "../src/lib/gameSession";
import { startPlayingRoom, testRoom } from "../src/test/fixtures";
import { ESTIMATE_QUESTIONS } from "../src/engine/estimationQuestions";
import type { Room } from "../src/types";

async function seed(page: Page, room: Room, playerId: string) {
  await page.addInitScript(
    ({ room, playerId }) => {
      if (!localStorage.getItem(`partyverse_room_${room.id}`))
        localStorage.setItem(`partyverse_room_${room.id}`, JSON.stringify(room));
      sessionStorage.setItem("partyverse_local_uid", playerId);
      sessionStorage.setItem(
        "partyverse_session",
        JSON.stringify({
          roomCode: room.id,
          userId: playerId,
          nickname: room.players[playerId].nickname,
          mode: "local",
        }),
      );
    },
    { room, playerId },
  );
}
async function readRoom(page: Page, code: string): Promise<Room> {
  return page.evaluate((code) => JSON.parse(localStorage.getItem(`partyverse_room_${code}`)!), code);
}
type Pos = { x: number; y: number; dx?: number; dy?: number };

test("大亂鬥: the joystick fallback steers smoothly and the phone shows a mini-map", async ({
  page: phone,
  context,
}) => {
  const room = startPlayingRoom(testRoom("realbattle"), Date.now());
  Object.assign(room.gameState, {
    phase: "battle",
    timeLeft: 40,
    settledAt: Date.now(),
    items: [],
    positions: {
      p1: { x: 20, y: 50, score: 0 },
      p2: { x: 80, y: 15, score: 0 },
      p3: { x: 80, y: 85, score: 0 },
      p4: { x: 50, y: 90, score: 0 },
    },
  });
  await seed(phone, room, "p1");
  await phone.goto(`/room/${room.id}/play`);
  const tv = await context.newPage();
  await seed(tv, room, "tv");
  await tv.goto(`/room/${room.id}/host`);

  await expect(phone.getByRole("img", { name: "大亂鬥競技場" })).toBeVisible();
  await expect(phone.getByRole("button", { name: "開啟傾斜控制" })).toBeVisible();
  await phone.getByRole("button", { name: "改用搖桿" }).click();
  const pad = phone.getByRole("application", { name: /搖桿/ });
  const box = (await pad.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await phone.mouse.move(cx, cy);
  await phone.mouse.down();
  await phone.mouse.move(cx + 100, cy, { steps: 5 });
  await expect
    .poll(async () => ((await readRoom(tv, room.id)).gameState.positions as Record<string, Pos>).p1.dx)
    .toBe(1);
  // Hold for a while: the character keeps running right without any new input.
  await expect
    .poll(async () => ((await readRoom(tv, room.id)).gameState.positions as Record<string, Pos>).p1.x, {
      timeout: 6000,
    })
    .toBeGreaterThan(45);
  await phone.mouse.up();
  await expect
    .poll(async () => ((await readRoom(tv, room.id)).gameState.positions as Record<string, Pos>).p1.dx ?? 0)
    .toBe(0);
  const stored = (await readRoom(tv, room.id)).gameState.positions as Record<string, Pos>;
  expect(Object.keys(stored)).not.toContain("tv");
});

test("跟著做: the phone hides the command, shuffles fallback buttons, and traps punish moving", async ({
  page: phone,
  context,
}) => {
  let room = startPlayingRoom(testRoom("followme"), Date.now());
  room = advanceRoomGame(room, Date.now() + 1000);
  Object.assign(room.gameState, { phase: "command", simonSays: true, command: 2, timeLeft: 8, commandDuration: 8 });
  await seed(phone, room, "p1");
  await phone.goto(`/room/${room.id}/play`);
  const tv = await context.newPage();
  await seed(tv, room, "tv");
  await tv.goto(`/room/${room.id}/host`);

  await expect(tv.getByText("老師說：", { exact: true })).toBeVisible();
  await expect(phone.getByText("看大螢幕！")).toBeVisible();
  await expect(phone.getByText("老師說：", { exact: true })).toHaveCount(0);
  await expect(phone.getByRole("button", { name: "開啟動作感應和麥克風" })).toBeVisible();
  await phone.getByRole("button", { name: "這支手機沒辦法，改用按鈕" }).click();
  const labels = ["搖一搖", "翻面", "轉一圈", "大喊派對！"];
  for (const name of labels) await expect(phone.getByRole("button", { name, exact: true })).toBeVisible();
  await phone.getByRole("button", { name: "轉一圈", exact: true }).dispatchEvent("pointerdown");
  await expect.poll(async () => ((await readRoom(tv, room.id)).gameState.answers as Record<string, number>).p1).toBe(2);
  await expect
    .poll(async () => ((await readRoom(tv, room.id)).gameState.roundPoints as Record<string, number>).p1)
    .toBeGreaterThan(9);
});

test("跟著做: on a trap the TV drops 老師說 and moving costs points", async ({ page: phone, context }) => {
  let room = startPlayingRoom(testRoom("followme"), Date.now());
  room = advanceRoomGame(room, Date.now() + 1000);
  Object.assign(room.gameState, {
    phase: "command",
    currentRound: 5,
    simonSays: false,
    command: 0,
    timeLeft: 8,
    commandDuration: 8,
    currentScores: { p1: 40, p2: 0, p3: 0, p4: 0 },
  });
  await seed(phone, room, "p1");
  await phone.addInitScript(() => sessionStorage.setItem("partyverse_followme_mode", "buttons"));
  await phone.goto(`/room/${room.id}/play`);
  const tv = await context.newPage();
  await seed(tv, room, "tv");
  await tv.goto(`/room/${room.id}/host`);
  await expect(tv.getByText("有「老師說」才做，沒說就別動！")).toBeVisible();
  await expect(tv.getByText("老師說：", { exact: true })).toHaveCount(0);
  await phone.getByRole("button", { name: "搖一搖", exact: true }).dispatchEvent("pointerdown");
  await expect
    .poll(async () => ((await readRoom(tv, room.id)).gameState.roundPoints as Record<string, number>).p1)
    .toBe(-10);
  await expect(phone.getByText(/-10 分/)).toBeVisible();
});

test("你畫我猜: the drawer can erase, and the canvas sits right under the word", async ({ page: drawer }) => {
  let room = startPlayingRoom(testRoom("drawandguess"), Date.now() - 3100);
  room = advanceRoomGame(room, Date.now());
  const drawerId = room.gameState.drawerPlayerId as string;
  await seed(drawer, room, drawerId);
  await drawer.setViewportSize({ width: 375, height: 740 });
  await drawer.goto(`/room/${room.id}/play`);
  const canvas = drawer.getByRole("img", { name: "繪畫畫布" });
  const box = (await canvas.boundingBox())!;
  // The whole canvas plus the undo button fit on one phone screen.
  expect(box.y + box.height).toBeLessThan(740);
  await expect(drawer.getByRole("button", { name: "復原上一筆" })).toBeInViewport();

  await drawer.getByRole("button", { name: "橡皮擦", exact: true }).click();
  await drawer.getByRole("button", { name: "粗橡皮擦" }).click();
  await drawer.mouse.move(box.x + 40, box.y + 40);
  await drawer.mouse.down();
  await drawer.mouse.move(box.x + 160, box.y + 160, { steps: 6 });
  await drawer.mouse.up();
  await expect
    .poll(async () => (await readRoom(drawer, room.id)).gameState.strokes as Array<{ color: string; width: number }>)
    .toEqual([expect.objectContaining({ color: "#020617", width: 40 })]);
  // Picking a color switches back to the pen.
  await drawer.getByRole("button", { name: "紅色", exact: true }).click();
  await expect(drawer.getByRole("button", { name: "畫筆", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("音樂椅: the seat button is live during the music, an early tap is 搶坐, and the out player only spectates", async ({
  page: phone,
  context,
}) => {
  let room = startPlayingRoom(testRoom("musicalchairs"), Date.now());
  room = advanceRoomGame(room, Date.now() + 1000);
  Object.assign(room.gameState, {
    phase: "music",
    timeLeft: 0,
    musicStartedAt: Date.now(),
    survivors: ["p1", "p2", "p3"],
    eliminatedPlayerIds: ["p4"],
  });
  // Keep the music playing for the whole test: the stop is a host-only secret.
  room.privateHost = { ...(room.privateHost ?? {}), musicLeft: 60, musicDuration: 60 };
  delete (room.gameState as Record<string, unknown>).musicLeft;
  delete (room.gameState as Record<string, unknown>).musicDuration;
  await seed(phone, room, "p1");
  await phone.goto(`/room/${room.id}/play`);
  const tv = await context.newPage();
  await seed(tv, room, "tv");
  await tv.goto(`/room/${room.id}/host`);
  const out = await context.newPage();
  await seed(out, room, "p4");
  await out.goto(`/room/${room.id}/play`);

  await expect(out.getByRole("heading", { name: "你已出局" })).toBeVisible();
  await expect(out.getByRole("button", { name: /坐下/ })).toHaveCount(0);

  const seat = phone.getByRole("button", { name: "坐下！" });
  await expect(seat).toBeEnabled();
  await seat.dispatchEvent("pointerdown");
  await expect
    .poll(async () => Object.keys(((await readRoom(tv, room.id)).gameState.falseStarts ?? {}) as object))
    .toEqual(["p1"]);
  await expect(phone.getByRole("button", { name: "🚫 搶坐" })).toBeDisabled();
  await expect(tv.getByText("🚫 搶坐")).toBeVisible();
  const stored = await readRoom(tv, room.id);
  expect(stored.gameState.musicLeft).toBeUndefined();
  expect(stored.gameState.musicDuration).toBeUndefined();
});

test("估算王: keypad guesses stay secret until the reveal, then the TV lines everyone up", async ({
  page: phone,
  context,
}) => {
  const room = startPlayingRoom(testRoom("estimation", 2), Date.now());
  expect(room.gameState.phase).toBe("question");
  // Pin the question: 台北 101 is 508 m.
  const q101 = ESTIMATE_QUESTIONS.find((q) => q.id === "tw-101")!;
  room.privateHost = { ...(room.privateHost ?? {}), question: q101 };
  room.gameState.question = { id: q101.id, category: q101.category, question: q101.question, unit: q101.unit };
  room.gameState.timeLeft = 60;
  await seed(phone, room, "p1");
  await phone.goto(`/room/${room.id}/play`);
  const tv = await context.newPage();
  await seed(tv, room, "tv");
  await tv.goto(`/room/${room.id}/host`);
  const other = await context.newPage();
  await seed(other, room, "p2");
  await other.goto(`/room/${room.id}/play`);

  await expect(phone.getByText(q101.question)).toBeVisible();
  await expect(phone.getByRole("button", { name: "確定送出" })).toBeDisabled();
  for (const key of ["5", "0", "9", "刪除", "8"]) await phone.getByRole("button", { name: key, exact: true }).click();
  await expect(phone.getByTestId("estimation-display")).toContainText("508");
  await phone.getByRole("button", { name: "確定送出" }).click();
  await expect(phone.getByText("你猜的是")).toBeVisible();
  await expect(phone.getByText("508 公尺")).toBeVisible();

  // The public blob only says p1 is done; the number itself is host/own-only.
  await expect
    .poll(async () => ((await readRoom(tv, room.id)).privateHost?.guesses as Record<string, number> | undefined)?.p1)
    .toBe(508);
  const stored = await readRoom(tv, room.id);
  expect(stored.gameState.guesses ?? {}).toEqual({});
  expect((stored.gameState.guessed as Record<string, boolean>).p1).toBe(true);
  expect((stored.gameState.question as Record<string, unknown>).answer).toBeUndefined();
  expect(stored.private?.p2 ?? {}).toEqual({});
  await expect(tv.getByText("已送出 1 / 2", { exact: false })).toBeVisible();
  await expect(other.getByText("508 公尺")).toHaveCount(0);

  // ×萬 turns "1" into 10,000.
  await other.getByRole("button", { name: "1", exact: true }).click();
  await other.getByRole("radio", { name: "× 萬" }).click();
  await expect(other.getByTestId("estimation-display")).toContainText("10,000 公尺");
  await other.getByRole("button", { name: "確定送出" }).click();

  await expect(tv.getByTestId("estimation-line")).toBeVisible();
  await expect(tv.getByText("🎯 最接近")).toBeVisible();
  await expect(tv.getByText("+120")).toBeVisible();
  await expect(phone.getByText("（最接近！）")).toBeVisible();
  await expect(phone.getByText("完全正確！", { exact: false })).toBeVisible();
  await expect(other.getByText(/多了 20 倍/)).toBeVisible();
});

test("大亂鬥: desktop keyboard steers diagonally and stops on blur", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const room = startPlayingRoom(testRoom("realbattle"), Date.now());
  Object.assign(room.gameState, {
    phase: "battle", timeLeft: 40, settledAt: Date.now(), items: [],
    positions: { p1: { x: 20, y: 50, score: 0 }, p2: { x: 80, y: 15, score: 0 }, p3: { x: 80, y: 85, score: 0 }, p4: { x: 50, y: 90, score: 0 } },
  });
  await seed(page, room, "p1");
  await page.goto(`/room/${room.id}/play`);
  await page.getByRole("button", { name: "改用搖桿" }).click();
  await page.keyboard.down("w");
  await page.keyboard.down("d");
  await expect.poll(async () => ((await readRoom(page, room.id)).gameState.positions as Record<string, Pos>).p1.dx).toBeGreaterThan(0);
  await expect.poll(async () => ((await readRoom(page, room.id)).gameState.positions as Record<string, Pos>).p1.dy).toBeLessThan(0);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect.poll(async () => ((await readRoom(page, room.id)).gameState.positions as Record<string, Pos>).p1.dx ?? 0).toBe(0);
  await expect.poll(async () => ((await readRoom(page, room.id)).gameState.positions as Record<string, Pos>).p1.dy ?? 0).toBe(0);
});
