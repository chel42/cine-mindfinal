import { test, expect } from '@playwright/test';

// IMPORTANT: These tests assume the dev server is started by Playwright's webServer

test('group session: host/guest sync participants and chat', async ({ browser }) => {
  const hostContext = await browser.newContext();
  const hostPage = await hostContext.newPage();

  // Host: open app and login
  await hostPage.goto('/');
  await hostPage.fill('input[placeholder="Enter display name"]', 'Host');
  await hostPage.click('img.w-14'); // choose avatar

  // Choose YouTube URL mode
  await hostPage.click('text=YouTube Link');
  await hostPage.fill('input[placeholder="Paste YouTube URL..."]', 'https://youtu.be/_nPOTl-I4cM');
  await hostPage.click('text=Group');

  // Start session
  await hostPage.click('text=Start Cine-Mind');

  // Wait for invite panel and session ID
  const idLocator = hostPage.locator('div:has-text("ID:") >> .truncate');
  await expect(idLocator).toBeVisible({ timeout: 10000 });
  const sessionId = (await idLocator.textContent())?.trim();
  expect(sessionId).toBeTruthy();

  // Compose join URL (same host origin, add query params)
  const base = hostPage.url().split('?')[0];
  const joinUrl = `${base}?session=${sessionId}&mode=GROUP&type=URL&url=${encodeURIComponent('https://youtu.be/_nPOTl-I4cM')}`;

  // Guest: open app with join link (simulate a separate browser)
  const guestContext = await browser.newContext();
  const guestPage = await guestContext.newPage();
  await guestPage.goto(joinUrl);

  // On Auth, join as Guest
  await guestPage.fill('input[placeholder="Enter display name"]', 'Guest');
  await guestPage.click('img.w-14');

  // After login, both should be in WATCHING state and participants should be visible
  const hostParticipants = hostPage.locator('.flex.-space-x-2 img');
  const guestParticipants = guestPage.locator('.flex.-space-x-2 img');

  // Ensure participants are visible: check numeric counts instead of unsupported matchers
  await expect.poll(async () => await hostParticipants.count(), { timeout: 10000 }).toBeGreaterThan(0);
  await expect.poll(async () => await guestParticipants.count(), { timeout: 10000 }).toBeGreaterThanOrEqual(1);

  // Guest sends a chat message
  await guestPage.fill('input[placeholder^="Ask Gemini or chat"]', 'Hello from guest');
  await guestPage.click('button:has(svg[aria-hidden="true"])'); // send button

  // Host should receive the guest message in chat
  await expect(hostPage.locator('text=Hello from guest')).toBeVisible({ timeout: 10000 });

  // Host should generate an AI response and broadcast it; guest should see it
  await expect(guestPage.locator('text=Gemini 3 Pro')).toBeVisible({ timeout: 20000 });

  // Cleanup
  await hostContext.close();
  await guestContext.close();
});
