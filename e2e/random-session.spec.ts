import { expect, test } from "@playwright/test";

/**
 * The 隨機時段派對 flow: pick a time box, get a playlist that fits inside it,
 * open the room on the first game, then roll to the next one without anyone
 * re-scanning a QR code.
 *
 * Local/demo data only (no Firebase config), fresh browser profile per test, so
 * the draw starts from an empty play history and 3 分鐘 reliably fits two games.
 */
test("drawing a 3-minute playlist fills the budget and opens the room on its first game", async ({ page }) => {
  await page.goto("/random");
  await expect(page.getByRole("heading", { name: "挑一種玩法，剩下交給派對" })).toBeVisible();

  // The three advertised time boxes.
  for (const label of ["3分鐘快閃", "5分鐘正常", "10分鐘最久"]) {
    await expect(page.getByRole("radio", { name: new RegExp(label) })).toBeVisible();
  }

  /** Total minutes the drawn playlist advertises (the draw runs on the client). */
  const drawnTotal = async () => {
    const text = await page
      .getByText(/預估總計/)
      .first()
      .innerText()
      .catch(() => "");
    return Number(text.match(/預估總計\s*(\d+)\s*分/)?.[1] ?? NaN);
  };

  await page.getByRole("radio", { name: /3分鐘快閃/ }).click();
  await expect.poll(drawnTotal).toBeGreaterThan(0);
  expect(await drawnTotal()).toBeLessThanOrEqual(3);

  // Re-drawing stays inside the same budget.
  await page.getByRole("button", { name: "重新抽一次" }).click();
  await expect.poll(drawnTotal).toBeLessThanOrEqual(3);

  // Open the room on the first entry of the playlist.
  await page.getByLabel("房主暱稱（顯示在電視上）").fill("客廳電視");
  await page.getByRole("button", { name: /開始 3分鐘快閃/ }).click();
  await page.waitForURL(/\/room\/[^/]+\/host$/);
  await expect(page.getByRole("heading", { name: "遊戲大廳" })).toBeVisible();

  // The lobby shows the drawn session, not a bare single-game room.
  await expect(page.getByText(/3分鐘快閃/).first()).toBeVisible();
  await expect(page.getByText(/第 1 \/ \d+ 款/)).toBeVisible();
  // The 3-minute time box is shown but does not count while players join.
  await expect(page.getByRole("timer")).toContainText("3:00 · 第一款開始後計時");

  // Skipping the current game promotes the next entry without leaving the room.
  const roomPath = new URL(page.url()).pathname;
  await page.getByRole("button", { name: /跳過這款/ }).click();
  await expect(page.getByText(/第 2 \/ \d+ 款/)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(roomPath);
});

test("the time box counts down from the first game and the playlist rolls into the next game", async ({
  page: tv,
  context,
}) => {
  const errors: string[] = [];
  tv.on("pageerror", (error) => errors.push(error.message));
  await tv.goto("/random");
  await tv.getByRole("radio", { name: /5分鐘正常/ }).click();
  await tv.getByLabel("房主暱稱（顯示在電視上）").fill("客廳電視");
  await tv.getByRole("button", { name: /開始 5分鐘正常/ }).click();
  await tv.waitForURL(/\/room\/[^/]+\/host$/);
  const code = tv.url().split("/").at(-2)!;
  await expect(tv.getByRole("timer")).toContainText("5:00 · 第一款開始後計時");

  const phones = await Promise.all(Array.from({ length: 4 }, () => context.newPage()));
  await Promise.all(
    phones.map(async (phone, i) => {
      await phone.goto(`/join/${code}`);
      await phone.getByLabel("你的暱稱").fill(`好友${i + 1}`);
      await phone.getByRole("button", { name: "加入派對" }).click();
      await phone.waitForURL(new RegExp(`/room/${code}/play$`));
      await phone.getByRole("button", { name: /點擊確認準備就緒/ }).click();
    }),
  );
  await tv.getByRole("button", { name: "全員就緒！立刻開始" }).click();

  // In game: the stage carries the live session countdown.
  const clock = tv.getByRole("timer").filter({ hasText: "5分鐘正常" });
  await expect(clock).toContainText(/剩 [45]:\d\d/);
  const first = await clock.innerText();
  await expect.poll(() => clock.innerText(), { timeout: 5000 }).not.toBe(first);

  await tv.getByRole("button", { name: /結束並結算/ }).click();
  await tv.getByRole("button", { name: "確認結算" }).click();
  await tv.waitForURL(new RegExp(`/room/${code}/results$`));
  await expect(tv.getByRole("timer").first()).toContainText(/剩 [45]:\d\d/);

  await tv.getByRole("button", { name: /立刻前往下一款/ }).click();
  await tv.waitForURL(new RegExp(`/room/${code}/host$`));
  await expect(tv.getByText(/第 2 \/ \d+ 款/)).toBeVisible();
  // The clock keeps running in the lobby between games.
  await expect(tv.getByRole("timer")).toContainText(/剩 [45]:\d\d/);
  expect(errors).toEqual([]);
});
