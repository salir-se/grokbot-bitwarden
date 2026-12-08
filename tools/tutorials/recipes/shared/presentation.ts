import { expect } from "@argo-video/cli";

export async function prepare(page: any, title: string) {
  await page.goto("/pair/s.abcdefghijklmnopqrstuv");
  await page.waitForFunction(() => window.demo?.ready);
  await page.evaluate(() => document.fonts.ready);
  const captureCss = `
    html{scroll-behavior:smooth;scroll-padding-top:110px;scroll-padding-bottom:180px}
    body{padding-top:96px!important;padding-bottom:170px!important}
    #hosted-owner,#approvals,#access-settings,#unlock{scroll-margin-top:112px;scroll-margin-bottom:180px}
    #demo-notification{top:105px!important;max-width:492px!important;font-size:15px!important}
    #tutorial-heading{position:fixed;inset:0 0 auto;z-index:11000;background:#10263b;color:#fff;padding:14px 22px 13px;border-bottom:3px solid #82b8ff;box-sizing:border-box;font:600 19px/1.3 system-ui;min-height:84px;pointer-events:none}
    #tutorial-heading small{display:block;color:#bcd6fa;font:500 12px/1.5 system-ui;letter-spacing:.04em;margin-bottom:3px}
    #tutorial-proof{position:fixed;bottom:62px;left:18px;right:18px;z-index:11001;background:#fff8e9;border:2px solid #ae7543;border-radius:16px;box-shadow:0 4px 18px #10263b24;padding:14px 16px;display:grid;grid-template-columns:52px minmax(0,1fr);align-items:center;gap:14px;color:#332113;font:600 19px/1.3 system-ui;box-sizing:border-box;pointer-events:none}
    #tutorial-proof[hidden]{display:none}
    #tutorial-proof .medal{display:grid;place-items:center;width:48px;height:48px;border-radius:50%;background:#c18d54;border:3px solid #704824;color:#23190f;box-sizing:border-box;font:800 25px/1 system-ui}
    #tutorial-guide{position:fixed;bottom:65px;left:18px;right:18px;z-index:11001;background:#f3f8ff;color:#10263b;border:1px solid #85a9d8;border-radius:14px;padding:14px 16px;font:500 16px/1.5 system-ui;box-sizing:border-box;pointer-events:none}
    #tutorial-guide[hidden]{display:none}
    #tutorial-guide strong{display:block;font-size:17px;margin-bottom:5px}
    #tutorial-disclosure{position:fixed;inset:auto 0 0;margin:0;padding:10px 15px;background:#10263b;color:#fff;z-index:12000;text-align:center;font:500 13px/1.4 system-ui;pointer-events:none;box-sizing:border-box;min-height:48px}
    button,input{scroll-margin-top:130px;scroll-margin-bottom:200px}
  `;
  await page.route("**/tutorial-capture.css", (route) =>
    route.fulfill({ contentType: "text/css", body: captureCss }),
  );
  await page.addStyleTag({ url: "/tutorial-capture.css" });
  await page.evaluate((title) => {
    const old = [...document.querySelectorAll("body > p")].find((x) =>
      x.textContent?.startsWith("UI sample"),
    );
    if (old) old.remove();
    const heading = document.createElement("header");
    heading.id = "tutorial-heading";
    const tag = document.createElement("small");
    tag.textContent = "GROK BOT BITWARDEN · LOCAL REVIEW DRAFT";
    const name = document.createElement("div");
    name.textContent = title;
    heading.append(tag, name);
    const proof = document.createElement("aside");
    proof.id = "tutorial-proof";
    proof.hidden = true;
    const number = document.createElement("span");
    number.className = "medal";
    const label = document.createElement("span");
    label.className = "achievement";
    proof.append(number, label);
    const guide = document.createElement("aside");
    guide.id = "tutorial-guide";
    guide.hidden = true;
    const gtitle = document.createElement("strong");
    gtitle.textContent = "Written setup: Ask Grok Bot to set it up";
    const url = document.createElement("div");
    url.textContent = "gbb.salir.one/#grok-bot";
    guide.append(gtitle, url);
    const disclosure = document.createElement("p");
    disclosure.id = "tutorial-disclosure";
    disclosure.textContent = "UI sample · simulated requests and notification delivery";
    document.body.append(heading, proof, guide, disclosure);
  }, title);
  await page.locator("#unlock").scrollIntoViewIfNeeded();
  await expect(page.locator("#unlock-heading")).toHaveText("Bitwarden connected");
  await expect(page.locator("#connection")).toHaveText("Connected");
  await page.waitForTimeout(500);
}

export async function guide(page: any, show: boolean) {
  await page
    .locator("#tutorial-guide")
    .evaluate((e: any, show: boolean) => (e.hidden = !show), show);
}

export async function medal(page: any, number: number, label: string) {
  await page.locator("#tutorial-proof").evaluate(
    (e: any, { number, label }: any) => {
      e.querySelector(".medal").textContent = String(number);
      e.querySelector(".achievement").textContent = label;
      e.hidden = false;
    },
    { number, label },
  );
  const bounds = await page.locator("#tutorial-proof").boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(540);
  expect(bounds!.y + bounds!.height).toBeLessThan(910);
}

export async function clearMedal(page: any) {
  await page.locator("#tutorial-proof").evaluate((e: any) => (e.hidden = true));
}

export async function frameRequest(page: any) {
  await page
    .locator("#hosted-owner-heading")
    .evaluate((e: any) => e.scrollIntoView({ block: "start", behavior: "smooth" }));
  await page.waitForTimeout(1000);
  const heading = await page.locator("#hosted-owner-heading").boundingBox();
  const header = await page.locator("#tutorial-heading").boundingBox();
  expect(heading!.y).toBeGreaterThanOrEqual(header!.y + header!.height + 8);
  const footer = await page.locator("#tutorial-disclosure").boundingBox();
  const controls = [];
  for (const name of [/^Allow fill/, "Deny"]) {
    const button = page
      .locator("#hosted-fill-list > li")
      .last()
      .getByRole("button", { name, exact: name === "Deny" });
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(box!.y).toBeGreaterThan(header!.y + header!.height);
    expect(box!.y + box!.height).toBeLessThan(footer!.y - 8);
    controls.push({ name: String(name), ...box });
  }
  return { heading, header, footer, controls };
}

export async function settings(page: any) {
  await page
    .locator("#approvals")
    .evaluate((e: any) => e.scrollIntoView({ block: "start", behavior: "smooth" }));
  await page.waitForTimeout(900);
  const detail = page.locator("#access-settings");
  if (!(await detail.evaluate((e: any) => e.open)))
    await page.getByText("When Grok Bot should ask", { exact: true }).tap();
  await expect(page.getByText("Approval mode", { exact: true })).toBeVisible();
}

export async function speak(
  page: any,
  narration: any,
  name: string,
  action?: () => Promise<void>,
  delay = 1500,
) {
  if (action) {
    await page.waitForTimeout(delay);
    await action();
  }
  await page.waitForTimeout(Math.max(300, narration.durationFor(name) + 650));
}
