import { expect, test, type Page } from "@playwright/test";
import { startPlayingRoom, testRoom } from "../src/test/fixtures";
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

test("誰是臥底: a tie sends the table to a runoff between the tied players only", async ({ page: tv, context }) => {
  const room = startPlayingRoom(testRoom("whoisundercoveragent"), Date.now());
  Object.assign(room.gameState, {
    phase: "voting",
    timeLeft: 20,
    phaseEndsAt: Date.now() + 20000,
    votes: {},
    undercoverPlayerId: "p1",
  });
  await seed(tv, room, "tv");
  await tv.goto(`/room/${room.id}/host`);
  const phones = await Promise.all(["p1", "p2", "p3", "p4"].map(() => context.newPage()));
  await Promise.all(
    phones.map(async (phone, i) => {
      await seed(phone, room, `p${i + 1}`);
      await phone.goto(`/room/${room.id}/play`);
    }),
  );
  const name = (id: string) => room.players[id].nickname;
  const accuse = async (phone: Page, target: string) => {
    const button = phone.getByRole("button", { name: new RegExp(name(target)) });
    await button.click();
    await button.click(); // second tap confirms
  };
  // p2 and p3 get two votes each.
  await accuse(phones[0], "p2");
  await accuse(phones[1], "p3");
  await accuse(phones[2], "p2");
  await accuse(phones[3], "p3");
  await expect
    .poll(async () => ((await readRoom(tv, room.id)).gameState.runoffIds as string[] | undefined)?.length)
    .toBe(2);
  await expect(tv.getByText("⚖️ 平票！重新投票")).toBeVisible();
  // p1's phone only offers the two tied players.
  await expect(phones[0].getByText(/平票！只能在/)).toBeVisible();
  await expect(phones[0].getByRole("button", { name: new RegExp(name("p4")) })).toHaveCount(0);
  await expect(phones[0].getByRole("button", { name: new RegExp(name("p2")) })).toBeVisible();
});

test("密室推理: the hint button turns off when the clock cannot pay for it", async ({ page }) => {
  const room = startPlayingRoom(testRoom("mysteryroom"), Date.now());
  Object.assign(room.gameState, { timeLeft: 8, phaseEndsAt: Date.now() + 8000 });
  await seed(page, room, "p1");
  await page.goto(`/room/${room.id}/play`);
  const hint = page.getByRole("button", { name: "時間不夠換提示" });
  await expect(hint).toBeVisible();
  await expect(hint).toBeDisabled();
});
