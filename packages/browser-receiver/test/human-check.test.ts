import { expect, test } from "bun:test";

import { isHumanCheck, type PageSigns } from "../src/human-check.ts";

const ordinary: PageSigns = {
  host: "shop.example",
  path: "/signin",
  scripts: [],
  panels: [],
  textInput: false,
};
const signs = (change: Partial<PageSigns>): PageSigns => ({ ...ordinary, ...change });
const fullPage = { width: 1440, height: 1000 };

test.each([
  [
    "GitLab's Cloudflare verification page",
    signs({
      scripts: ["https://shop.example/cdn-cgi/challenge-platform/h/g/orchestrate/chl_page/v1"],
    }),
  ],
  [
    "an Etsy security panel",
    signs({ panels: [{ url: "https://geo.captcha-delivery.com/captcha/?x=1", ...fullPage }] }),
  ],
  [
    "a PayPal slider",
    signs({ panels: [{ url: "https://geo.ddc.paypal.com/captcha/", ...fullPage }] }),
  ],
  ["Hetzner's automatic check", signs({ host: "accounts.hetzner.com", path: "/_ray/pow" })],
  [
    "Mozilla's image question, which has a text box of its own",
    signs({ scripts: ["https://shop.example/_fs-ch-1T1wmsGaOgGaSxcX/script.js"], textInput: true }),
  ],
  [
    "Reddit's checkbox with nothing to sign in to",
    signs({
      panels: [
        {
          url: "https://www.google.com/recaptcha/api2/anchor?size=normal",
          width: 304,
          height: 78,
        },
      ],
    }),
  ],
])("the owner is needed at %s", (_name, page) => {
  // Given: a page that replaced the sign-in form with a check for people.
  // When: the receiver looks at the signs of a reviewed check.
  // Then: it recognizes that a person has to act before any field can appear.
  expect(isHumanCheck(page)).toBe(true);
});

test.each([
  ["a page with no form yet", ordinary],
  [
    "a passive background script on a normal page",
    signs({
      scripts: ["https://shop.example/cdn-cgi/challenge-platform/scripts/jsd/main.js"],
    }),
  ],
  [
    "a check script hosted by another site",
    signs({
      scripts: [
        "https://other.example/cdn-cgi/challenge-platform/h/g/orchestrate/chl_page/v1",
        "https://other.example/_fs-ch-abc/script.js",
      ],
    }),
  ],
  [
    "a login page with its own verification widget",
    signs({
      panels: [
        {
          url: "https://www.google.com/recaptcha/api2/anchor?size=normal",
          width: 304,
          height: 78,
        },
      ],
      textInput: true,
    }),
  ],
  [
    "the invisible reCAPTCHA badge beside a sign-in choice",
    signs({
      panels: [
        {
          url: "https://www.google.com/recaptcha/api2/anchor?size=invisible",
          width: 256,
          height: 60,
        },
      ],
    }),
  ],
  [
    "a security panel too small to act on",
    signs({ panels: [{ url: "https://geo.captcha-delivery.com/x", width: 1, height: 1 }] }),
  ],
  [
    "lookalike hosts and paths",
    signs({
      host: "accounts.hetzner.com.example",
      path: "/_ray/pow",
      panels: [
        { url: "https://geo.captcha-delivery.com.example/", ...fullPage },
        { url: "not a url", ...fullPage },
      ],
    }),
  ],
])("the owner is not interrupted by %s", (_name, page) => {
  // Given: an ordinary page or a sign that resembles a check.
  // When: the receiver looks for a reviewed check.
  // Then: the agent is not told to hand the browser to the owner.
  expect(isHumanCheck(page)).toBe(false);
});
