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

test("文字接龍: dictionary words land instantly, homophones link, unknown words go to a table vote", async ({
  page: tv,
  context,
}) => {
  const base = testRoom("wordchain");
  base.settings.timer = 60; // 輕鬆 (default) = 同音可接
  const room = startPlayingRoom(base, Date.now());
  Object.assign(room.gameState, {
    headWord: "開心",
    requiredChar: "心",
    chain: ["開心"],
    timeLeft: 60,
    phaseEndsAt: Date.now() + 60000,
  });
  await seed(tv, room, "tv");
  await tv.goto(`/room/${room.id}/host`);
  const phones = await Promise.all(["p1", "p2", "p3"].map(() => context.newPage()));
  await Promise.all(
    phones.map(async (phone, i) => {
      await seed(phone, room, `p${i + 1}`);
      await phone.goto(`/room/${room.id}/play`);
    }),
  );
  const [p1, p2, p3] = phones;
  const input = (phone: Page) => phone.getByLabel("輸入接龍詞");
  const send = (phone: Page) => phone.getByRole("button", { name: "搶接！" });

  // 新聞 starts with a homophone of 心 and is in the dictionary: +10 at once, no vote.
  await expect(send(p1)).toBeVisible(); // the dictionary has loaded
  await input(p1).fill("新聞");
  await send(p1).click();
  await expect.poll(async () => (await readRoom(tv, room.id)).gameState.headWord).toBe("新聞");
  let state = (await readRoom(tv, room.id)).gameState;
  expect(state.phase).toBe("chaining");
  expect((state.currentScores as Record<string, number>).p1).toBe(10);
  await expect(p2.getByLabel("接龍詞：新聞")).toBeVisible();

  // 聞到爆 is not in the dictionary: the table votes; the author cannot.
  await input(p2).fill("聞到爆");
  await input(p2).press("Enter");
  await expect.poll(async () => (await readRoom(tv, room.id)).gameState.phase).toBe("voting");
  await expect(p2.getByText("（你自己不能投票）")).toBeVisible();
  await expect(tv.getByText("詞庫查無此詞，全場投票！")).toBeVisible();
  await p1.getByRole("button", { name: "有效 ✓" }).click();
  await p3.getByRole("button", { name: "無效 ✗" }).click();
  // p4 never votes, so the 5 s vote clock closes it: 1 有效 vs 1 無效 passes.
  await expect.poll(async () => (await readRoom(tv, room.id)).gameState.phase, { timeout: 9000 }).toBe("chaining");
  state = (await readRoom(tv, room.id)).gameState;
  expect(state.headWord).toBe("聞到爆");
  expect((state.currentScores as Record<string, number>).p2).toBe(10);
  expect(state.timeLeft).toBeGreaterThan(40); // the round clock was parked during the vote
});
