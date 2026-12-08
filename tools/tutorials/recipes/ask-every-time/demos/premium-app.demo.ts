import { readFile, writeFile } from "node:fs/promises";

import { expect, test } from "@argo-video/cli";

import { clearMedal, frameRequest, medal, prepare, settings } from "../presentation.ts";

test.use({
  launchOptions: {
    ...(process.env.GBB_VIDEO_CHROME ? { executablePath: process.env.GBB_VIDEO_CHROME } : {}),
    args: ["--no-sandbox"],
  },
});
test("premium-app", async ({ page, narration }) => {
  test.setTimeout(420000);
  const measured = JSON.parse(await readFile("audio/measured.json", "utf8"));
  const voice = Object.fromEntries(measured.map((r: any) => [r.scene, r]));
  const cues = JSON.parse(await readFile("capture-cues.json", "utf8"));
  const events: any[] = [];
  let sceneStarted = 0,
    currentScene = "";
  async function scene(id: string, actions?: () => Promise<void>, hold = 1.2) {
    currentScene = id;
    narration.mark(id);
    sceneStarted = Date.now();
    if (actions) await actions();
    await page.waitForTimeout(
      Math.max(100, voice[id].duration_seconds * 1000 + hold * 1000 - (Date.now() - sceneStarted)),
    );
  }
  async function at(key: string, action: () => Promise<void>) {
    const planned = cues[currentScene][key];
    expect(planned).toBeGreaterThanOrEqual(0);
    await page.waitForTimeout(Math.max(0, planned * 1000 - (Date.now() - sceneStarted)));
    const started = (Date.now() - sceneStarted) / 1000;
    await action();
    events.push({
      scene: currentScene,
      action: key,
      planned_seconds: planned,
      started_scene_seconds: started,
      completed_scene_seconds: (Date.now() - sceneStarted) / 1000,
    });
  }
  // Given: the existing synthetic source is connected, with the actual enabled-demo notification state.
  await prepare(page, "Example · already connected");
  const initialScroll = await page.evaluate(() => window.scrollY);
  await expect(page.locator("#notification-status")).toHaveText(
    "Notifications enabled on this demo device",
  );
  await page.evaluate(() => {
    const box = document.getElementById("tutorial-guide")!;
    box.replaceChildren();
    const title = document.createElement("strong");
    title.textContent = "Keep this access page open and unlocked";
    const note = document.createElement("div");
    note.textContent = "Already-connected synthetic example";
    box.append(title, note);
    box.hidden = false;
  });
  await narration.startRecording(page);
  await scene(
    "bridge-notifications",
    async () => {
      await at("show_notifications", async () => {
        await page
          .locator("#notification-panel")
          .evaluate((e: any) => e.scrollIntoView({ block: "center", behavior: "smooth" }));
        await page.waitForTimeout(900);
        await expect(page.locator("#notification-status")).toBeVisible();
      });
      await at("return_source", async () => {
        await page.evaluate((top) => window.scrollTo({ top, behavior: "smooth" }), initialScroll);
        await page.waitForTimeout(1000);
        await page.evaluate(() => {
          document.getElementById("tutorial-guide")!.hidden = true;
          document.querySelector("#tutorial-heading > div")!.textContent =
            "02 · Decide on each request";
        });
        expect(await page.evaluate(() => window.scrollY)).toBe(initialScroll);
      });
    },
    1.5,
  );
  // When: each consequential gesture follows the premium voice's actual spoken label.
  await scene("navigate", async () => {
    await at("scroll", () => settings(page));
  });
  await expect(page.locator("#mode-ask")).toBeChecked();
  await medal(page, 1, "Each request needs a decision");
  await scene("milestone-1", undefined, 3);
  await clearMedal(page);
  await scene("request", async () => {
    await at("arrive", async () => {
      await page.evaluate(() => window.demo.request());
      await expect(page.locator("#demo-notification")).toContainText("needs your decision");
    });
  });
  await scene("review", async () => {
    await at("open", async () => {
      await page.locator("#demo-notification").tap();
      await page.locator("#hosted-fill-list > li").last().scrollIntoViewIfNeeded();
      await expect(page.locator("#hosted-owner-heading")).toHaveText("Allow this fill?");
      await expect(page.locator("#hosted-fill-list")).toContainText(
        "Requested fields: username, password",
      );
    });
  });
  await scene("allow", async () => {
    await at("approve", async () => {
      await page.getByRole("button", { name: /^Allow fill/ }).tap();
      await expect(page.locator("#hosted-fill-list")).toContainText("Approved locally");
    });
  });
  // Then: each numbered achievement follows an asserted outcome and remains for at least three seconds after its speech.
  await medal(page, 2, "One request approved locally");
  await scene("milestone-2", undefined, 3);
  await clearMedal(page);
  await scene("separate", async () => {
    await at("arrive", async () => {
      await page.evaluate(() => window.demo.request("totp"));
      await expect(page.locator("#demo-notification")).toContainText("needs your decision");
    });
    await at("open", async () => {
      await page.locator("#demo-notification").tap();
      await page.locator("#hosted-fill-list > li").last().scrollIntoViewIfNeeded();
      await expect(page.locator("#hosted-fill-list > li").last()).toContainText("TOTP code");
      await frameRequest(page);
    });
  });
  await scene("deny", async () => {
    await at("deny", async () => {
      await page
        .locator("#hosted-fill-list > li")
        .last()
        .getByRole("button", { name: "Deny", exact: true })
        .tap();
      await expect(page.locator("#hosted-fill-list")).toContainText("You denied this fill");
    });
  });
  await medal(page, 3, "Separate request refused");
  await scene("milestone-3", undefined, 3);
  await clearMedal(page);
  // And: the final state remains visible after the complete natural-speed narration.
  await scene("close", undefined, 3.2);
  await page.screenshot({ path: "evidence/premium-final-state.png" });
  await writeFile(
    "evidence/capture-events.json",
    JSON.stringify(
      {
        result: "passed",
        events,
        initial_scroll_y: initialScroll,
        native_voice_speed: 1,
        milestone_hold_seconds: 3,
        final_tail_seconds: 3.2,
        synthetic: true,
        physical_push_verified: false,
      },
      null,
      2,
    ) + "\n",
  );
});
