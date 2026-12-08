import { readFile, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";

import { expect, test } from "@argo-video/cli";
const clips = JSON.parse(await readFile("audio/measured.json", "utf8"));
const captionPlan = JSON.parse(await readFile("caption-plan.json", "utf8"));
const actions = JSON.parse(await readFile("action-plan.json", "utf8"));

test.use({
  launchOptions: {
    ...(process.env.GBB_VIDEO_CHROME ? { executablePath: process.env.GBB_VIDEO_CHROME } : {}),
    args: ["--no-sandbox"],
  },
});
test("emergency", async ({ page, narration }) => {
  test.setTimeout(600000);
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort(),
  );
  await page.request.get("/fixture/reset");
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  const actual = page.frameLocator("#actual-frame");
  await page.evaluate(() => window.demo.show("log-open"));
  await expect(actual.locator("#disconnect")).toBeVisible();
  await page.request.get("/fixture/activity");
  await expect
    .poll(() =>
      actual
        .locator("body")
        .evaluate(() =>
          JSON.parse(sessionStorage.getItem("gbb-access-log:" + location.pathname)).records.some(
            (x) => x.entry.state === "delivering",
          ),
        ),
    )
    .toBe(true);
  await actual.locator("#disconnect").click();
  await expect
    .poll(() =>
      actual
        .locator("body")
        .evaluate(() =>
          JSON.parse(sessionStorage.getItem("gbb-access-log:" + location.pathname)).records.some(
            (x) => x.entry.event === "disconnect" && x.entry.state === "observed",
          ),
        ),
    )
    .toBe(true);
  await actual.locator("body").evaluate(() => location.reload());
  await expect(actual.locator("#download-access-log")).toBeEnabled();
  await expect(actual.locator("#unlock-form")).toBeVisible();
  await actual.locator("#unlock").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.evaluate(() => window.demo.show("branding"));
  await expect(page.frameLocator("#brand-frame").locator(".episode")).toHaveText(
    "Emergency reaction",
  );
  await page.locator("#setup-video").evaluate(async (v: any) => {
    if (v.readyState < 2)
      await new Promise((resolve) => v.addEventListener("loadeddata", resolve, { once: true }));
  });
  await page.evaluate(() => window.demo.show("urgent"));
  await expect(page.locator("#title")).toHaveText("Disconnect first.");
  await expect(page.locator("#stage button")).toHaveCount(1);
  await expect(page.locator("#stage")).not.toContainText("Allow fill");
  await expect(page.locator("#stage")).not.toContainText("Deny");
  await page.evaluate(() => window.demo.show("branding"));
  await expect(page.locator("#brand-frame")).toBeVisible();
  await expect(page.locator("#actual-frame")).toBeHidden();
  await narration.startRecording(page);
  const captures: any[] = [];
  const captions: any[] = [];
  const timedActions: any[] = [];
  for (const row of clips) {
    await page.evaluate((id) => window.demo.show(id), row.scene);
    if (["branding", "bridge-project", "milestone-1", "milestone-3"].includes(row.scene))
      await expect(page.locator("#actual-frame")).toBeHidden();
    if (row.scene === "bridge-setup")
      await page.locator("#setup-video").evaluate((v: any) => {
        v.currentTime = 0;
        v.pause();
      });
    if (row.scene.startsWith("milestone-")) {
      const n = Number(row.scene.split("-")[1]);
      if (n === 1) {
        expect(await page.evaluate(() => window.demo.state.pendingReset)).toBe(false);
        expect(await page.evaluate(() => window.demo.state.revision)).toBe(1);
      }
      if (n === 2)
        expect((await readFile("actual/gbb-access-log-sample.jsonl", "utf8")).startsWith("{")).toBe(
          true,
        );
      if (n === 3)
        expect(JSON.parse(await readFile("actual/selected-observation.json", "utf8")).state).toBe(
          "outcome_unconfirmed",
        );
      await page.evaluate(({ n, label }) => window.demo.medal(n, label), {
        n,
        label: [
          "Illustrated connection reset",
          "Access log saved",
          "Unconfirmed outcome identified",
        ][n - 1],
      });
      const b = await page.locator("#tutorial-proof").boundingBox();
      expect(b!.x).toBeGreaterThanOrEqual(0);
      expect(b!.x + b!.width).toBeLessThanOrEqual(540);
      expect(b!.y + b!.height).toBeLessThan(810);
      const med = await page.locator(".medal").boundingBox(),
        lab = await page.locator(".achievement").boundingBox();
      expect(Math.abs(med!.y + med!.height / 2 - lab!.y - lab!.height / 2)).toBeLessThan(2);
    }
    narration.mark(row.scene);
    const started = performance.now();
    const at = async (seconds: number) =>
      page.waitForTimeout(Math.max(0, seconds * 1000 - (performance.now() - started)));
    const note = (action: string, target: number) =>
      timedActions.push({
        scene: row.scene,
        action,
        targetSeconds: target,
        actualSeconds: (performance.now() - started) / 1000,
        audioFile: row.file,
        audioSHA256: row.sha256,
        anchorPrecision: "Approximate local offline ASR; not phonetic alignment",
      });
    const actionTask = (async () => {
      if (row.scene === "bridge-setup") {
        await page.locator("#setup-video").evaluate((v: any) => v.play());
        note("start native public-browser source with retimed idle holds", 0);
        await at(actions.setup_return);
        await expect
          .poll(() => page.locator("#setup-video").evaluate((v: any) => v.ended), { timeout: 1500 })
          .toBe(true);
        await page.evaluate(() => window.demo.show("urgent"));
        note(
          "return to illustrated access-page context after spoken return cue",
          actions.setup_return,
        );
      }
      if (row.scene === "locate") {
        await at(actions.locate_focus);
        await page.evaluate(() => window.demo.scrollVault());
        note("focus illustrated vault connection card", actions.locate_focus);
        await at(actions.disconnect);
        await expect(page.locator("#disconnect")).toBeInViewport();
        const box = await page.locator("#disconnect").boundingBox();
        expect(box).not.toBeNull();
        await page.evaluate((box) => {
          const p = document.getElementById("pointer")!;
          p.style.left = box!.x + box!.width / 2 - 28 + "px";
          p.style.top = box!.y + box!.height / 2 - 28 + "px";
          p.style.display = "block";
        }, box);
        await page.locator("#disconnect").tap();
        note("choose Disconnect during its spoken label", actions.disconnect);
        expect(await page.evaluate(() => window.demo.state.pendingReset)).toBe(true);
        await page.waitForTimeout(250);
        await page.locator("#pointer").evaluate((p: any) => (p.style.display = "none"));
      }
      if (row.scene === "log-instructions") {
        await at(actions.log_focus);
        await actual.locator("#access-log").evaluate((el) =>
          window.scrollTo({
            top: window.scrollY + el.getBoundingClientRect().top - 20,
            behavior: "smooth",
          }),
        );
        await page.waitForTimeout(500);
        await expect(actual.locator("#download-access-log")).toBeInViewport();
        note("settled on actual Your access log card", actions.log_focus + 0.5);
        await at(actions.download);
        const pending = page.waitForEvent("download");
        await actual.locator("#download-access-log").click();
        note("choose actual Download access log after spoken label", actions.download);
        const download = await pending;
        await download.saveAs("actual/gbb-access-log-sample.jsonl");
        const bytes = await readFile("actual/gbb-access-log-sample.jsonl", "utf8");
        const rows = bytes
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line));
        const sample = rows.find(
          (x) =>
            x.event === "observation" &&
            x.state === "outcome_unconfirmed" &&
            x.origin === "https://login.example.test",
        );
        expect(rows[0].scope).toBe("this_tab");
        expect(sample).toBeTruthy();
        expect(sample.approval).toBe("allowance");
        expect(bytes).not.toContain("Demo vault");
        expect(bytes).not.toContain("illustratedlocalexample22");
        expect(bytes).not.toContain("abcdefghijklmnopqrstuv");
        await writeFile("actual/selected-observation.json", JSON.stringify(sample, null, 2) + "\n");
        await page.evaluate((sample) => {
          window.demo.setLogSample(sample);
          document.getElementById("title")!.textContent = "Local JSONL file saved.";
        }, sample);
        note("actual saved bytes verified before checkpoint", actions.download);
      }
      if (row.scene === "recovery") {
        await at(actions.settings);
        await page.evaluate(() => {
          window.demo.show("ask");
          document.querySelector(".radioline")!.classList.remove("selected");
        });
        note("show Access settings as future recovery plan", actions.settings);
        await at(actions.expand);
        await page.locator("#recovery-settings").evaluate((el: any) => (el.open = true));
        note("open When Grok Bot should ask during spoken label", actions.expand);
        await at(actions.ask);
        await page
          .locator(".radioline")
          .first()
          .evaluate((el) => el.classList.add("selected"));
        note("select Ask me every time during spoken label; illustrated plan only", actions.ask);
      }
    })();
    let actionError: any;
    actionTask.catch((error) => {
      actionError = error;
    });
    const chunks = captionPlan.by_scene[row.scene] ?? [];
    for (const cue of chunks) {
      await at(cue.start);
      await page.evaluate((text) => window.demo.caption(text), cue.text);
      captions.push({
        scene: row.scene,
        startMs: cue.start * 1000,
        endMs: cue.end * 1000,
        text: cue.text,
      });
      await at(cue.end);
    }
    await page.evaluate(() => window.demo.caption(""));
    await actionTask;
    if (actionError) throw actionError;
    if (row.scene === "reset") {
      await expect.poll(() => page.evaluate(() => window.demo.state.revision)).toBe(1);
      await expect(page.locator(".unlock")).toBeEnabled();
      await expect(page.locator("#stage")).toContainText("New request on old binding: refused");
    }
    await page.waitForTimeout(
      Math.max(0, (row.duration_seconds + row.hold_seconds) * 1000 - (performance.now() - started)),
    );

    await page.screenshot({ path: `evidence/${row.scene}-recorded.png` });
    captures.push({
      scene: row.scene,
      durationMs: performance.now() - started,
      chapter: row.chapter,
    });
  }
  await writeFile(
    "evidence/capture-actions.json",
    JSON.stringify(
      {
        result: "passed",
        illustrated: true,
        realVault: false,
        realPush: false,
        liveAccountChanges: false,
        noExternalRequests: true,
        actualLatestUI: true,
        sourceRevision: "current checked-out GBB source; see run provenance",
        actualDownload: "actual/gbb-access-log-sample.jsonl",
        localEmbedPolicy:
          "Frame ancestors self for local fixture only; not a security-header qualification",
        milestones: [1, 2, 3],
        conceptOpening: true,
        actualPublicBrowserSource: "assets/website-browser-10s.mp4",
        publicBrowserRetiming: "evidence/setup-retiming.json",
        timedActions,
        actionAnchorSources: [
          "timing/bridge-setup.words.json",
          "timing/locate.words.json",
          "timing/log-instructions.words.json",
          "timing/recovery.words.json",
        ],
        trace: await page.evaluate(() => window.demo.trace),
        captures,
        captions,
      },
      null,
      2,
    ) + "\n",
  );
});
