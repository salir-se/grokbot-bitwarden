import { expect, test } from "bun:test";

import { snapshot } from "../update-compatibility.ts";
import { destinations, parseSurvey, validateObservation } from "../website-smoke.ts";
import {
  type Candidate,
  isRefusal,
  judgeStep,
  recipeFor,
  recipes,
  runRecipe,
  runStep,
  validateRecipes,
} from "../website-smoke/recipes.ts";

const link: Candidate = {
  tag: "a",
  type: "",
  role: "",
  hasHref: true,
  download: false,
  inForm: false,
  formaction: false,
};
const button: Candidate = { ...link, tag: "button", type: "button" };

test("the reviewed recipe table is well formed and keyed by exact site and entry", () => {
  // Given: the shipped recipes and the reviewed sample.
  // When: they are validated.
  // Then: no problem is reported and each lookup needs both exact fields.
  expect(validateRecipes(recipes, destinations())).toBeUndefined();
  expect(recipes.map(({ site }) => site)).toEqual(["Canva", "eBay", "Vultr"]);
  expect(recipeFor("Canva", "https://www.canva.com/login/")?.steps).toHaveLength(2);
  expect(recipeFor("Canva", "https://www.canva.com/login")).toBeUndefined();
  expect(recipeFor("canva", "https://www.canva.com/login/")).toBeUndefined();
  expect(recipes[2]!.steps[0]!.origins).toEqual(["https://console.vultr.com"]);
});

test("recipe validation rejects unknown kinds, accept wording and loose origins", () => {
  // Given: a valid reference recipe and several corrupted copies.
  const sample = [{ site: "A", url: "https://a.example/" }];
  const make = (step: object) => [{ site: "A", url: "https://a.example/", steps: [step] }];

  // When / Then: each defect is named and the sound table passes.
  expect(validateRecipes(make({ kind: "choose", text: "Next" }) as never, sample)).toBeUndefined();
  expect(validateRecipes(make({ kind: "type", text: "Next" }) as never, sample)).toBe("STEP_KIND");
  expect(validateRecipes(make({ kind: "choose", text: "Next", extra: 1 }) as never, sample)).toBe(
    "STEP_SHAPE",
  );
  expect(validateRecipes(make({ kind: "choose", text: " Next" }) as never, sample)).toBe(
    "STEP_TEXT",
  );
  expect(
    validateRecipes(make({ kind: "decline-cookies", text: "Accept all" }) as never, sample),
  ).toBe("STEP_ACCEPT");
  expect(
    validateRecipes(make({ kind: "decline-cookies", text: "Continue" }) as never, sample),
  ).toBe("STEP_NOT_REFUSAL");
  expect(
    validateRecipes(
      make({ kind: "choose", text: "Next", origins: ["https://a.example/x"] }) as never,
      sample,
    ),
  ).toBe("STEP_ORIGIN");
  expect(validateRecipes([{ site: "B", url: "https://b.example/", steps: [] }], sample)).toBe(
    "UNKNOWN_ENTRY",
  );
  expect(
    validateRecipes(make({ kind: "choose", text: "Accept all cookies" }) as never, sample),
  ).toBe("STEP_ACCEPT");
  expect(validateRecipes([], sample)).toBeUndefined();
});

test("cookie steps may only refuse", () => {
  // Given: refusal and acceptance wording.
  // When / Then: only refusals qualify and accept wording always wins.
  for (const text of ["Reject all cookies", "Decline All", "Reject All", "Necessary only"])
    expect(isRefusal(text)).toBe(true);
  for (const text of ["Accept all", "Allow all cookies", "Reject or accept", "Continue", "OK"])
    expect(isRefusal(text)).toBe(false);
});

test("a step stops unless exactly one non-submitting control matches", () => {
  // Given: page candidates with the same exact text.
  // When / Then: only a single plain button or link is clicked.
  expect(judgeStep("choose", "Next", [button])).toBe(0);
  expect(judgeStep("choose", "Next", [link])).toBe(0);
  expect(judgeStep("choose", "Next", [])).toBe(-1);
  expect(judgeStep("choose", "Next", [button, link])).toBe(-1);
});

test("a step refuses form submitters and formaction controls", () => {
  // Given: controls that could submit a form.
  const submit = { ...button, type: "submit", inForm: true };
  const implicit = { ...button, type: "submit", inForm: true };
  const image = { ...button, tag: "input", type: "image", inForm: true };

  // When / Then: none are clicked, while a typed button in a form is allowed.
  expect(judgeStep("choose", "Next", [submit])).toBe(-1);
  expect(judgeStep("choose", "Next", [implicit])).toBe(-1);
  expect(judgeStep("choose", "Next", [image])).toBe(-1);
  // A missing, empty or unknown type attribute resolves to submit, so it is refused in a form.
  for (const type of ["", "foo", "submit "])
    expect(judgeStep("choose", "Next", [{ ...button, type, inForm: true }])).toBe(-1);
  expect(judgeStep("choose", "Next", [{ ...button, formaction: true }])).toBe(-1);
  expect(judgeStep("choose", "Next", [{ ...button, inForm: true }])).toBe(0);
  expect(judgeStep("choose", "Next", [{ ...link, download: true }])).toBe(-1);
  expect(judgeStep("choose", "Next", [{ ...link, hasHref: false }])).toBe(-1);
});

test("the page refuses an accept pattern even if a recipe asks for it", () => {
  // Given: a cookie step with accept wording that bypassed validation.
  // When / Then: the in-page decision still refuses.
  expect(judgeStep("decline-cookies", "Accept all cookies", [button])).toBe(-1);
  expect(judgeStep("decline-cookies", "Reject all cookies", [button])).toBe(0);
  expect(judgeStep("type", "Reject all", [button])).toBe(-1);
  // And: a plain choose step with accept wording is refused as well.
  expect(judgeStep("choose", "Accept all cookies", [button])).toBe(-1);
});

test("survey flags: prepare needs headed and nothing else changes", () => {
  // Given: the survey arguments.
  // When / Then: --prepare is valid only with --headed, once.
  expect(parseSurvey([]).prepare).toBe(false);
  expect(parseSurvey(["--headed"]).prepare).toBe(false);
  expect(parseSurvey(["--headed", "--prepare", "--sites=Canva,eBay"])).toMatchObject({
    headed: true,
    prepare: true,
  });
  expect(() => parseSurvey(["--prepare"])).toThrow("DISCOVERY_SAMPLE_INVALID");
  expect(() => parseSurvey(["--prepare", "--sites=Canva"])).toThrow("DISCOVERY_SAMPLE_INVALID");
  expect(() => parseSurvey(["--headed", "--prepare", "--prepare"])).toThrow(
    "DISCOVERY_SAMPLE_INVALID",
  );
});

test("a recipe_broken status is never a valid directory observation", () => {
  // Given: a recipe row.
  // When / Then: the observation validator does not accept it.
  expect(validateObservation({ status: "recipe_broken" }).status).toBe("invalid");
});

test("the importer rejects prepared headed rows", () => {
  // Given: a full survey whose first row came from a prepared headed run.
  const sites = destinations();
  const rows = sites.map(({ site }) => ({ site, status: "timeout" }));
  const accepted = rows.map((row) => JSON.stringify(row)).join("\n");
  expect(() => snapshot(accepted, "2026-12-17")).not.toThrow();

  // When: the first row carries the headed marker and the step count.
  const prepared = [{ ...rows[0], mode: "headed", steps: 2 }, ...rows.slice(1)]
    .map((row) => JSON.stringify(row))
    .join("\n");

  // Then: the importer refuses it.
  expect(() => snapshot(prepared, "2026-12-17")).toThrow();
});

function fakeTransport(outcomes: unknown[]) {
  const calls: string[] = [];
  const browser = {
    async call(method: string, params: { expression?: string }) {
      calls.push(method);
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "f" } } };
      if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      const next = outcomes.shift();
      if (next === "throw") throw new Error("context destroyed");
      calls.push(params.expression ?? "");
      return { result: { value: next } };
    },
  };
  return { browser: browser as never, calls };
}

test("a recipe runs every step in order and reports the count", async () => {
  // Given: a two step recipe whose controls are both found.
  const { browser, calls } = fakeTransport([true, true]);
  const recipe = recipeFor("Canva", "https://www.canva.com/login/")!;
  const pauses: number[] = [];

  // When: the recipe runs.
  const result = await runRecipe(browser, "p", recipe, async (ms) => void pauses.push(ms));

  // Then: both clicks ran, the page settled after each and no text was typed.
  expect(result).toEqual({ steps: 2 });
  expect(pauses).toEqual([1250, 1250]);
  expect(calls.filter((c) => c.includes("Reject all cookies"))).toHaveLength(1);
  expect(calls.filter((c) => c.includes("Continue with email"))).toHaveLength(1);
  expect(calls.some((c) => c.startsWith("Input."))).toBe(false);
});

test("a failed step stops the recipe and reports its index", async () => {
  // Given: the second step finds nothing and a third attempt would be possible.
  const recipe = recipeFor("Canva", "https://www.canva.com/login/")!;
  const second = fakeTransport([true, false]);

  // When / Then: the recipe stops at index 1 after one click.
  expect(await runRecipe(second.browser, "p", recipe, async () => {})).toEqual({
    steps: 1,
    broken: 1,
  });

  // And: a navigation that destroys the page context stops at the first step.
  const destroyed = fakeTransport(["throw"]);
  expect(await runRecipe(destroyed.browser, "p", recipe, async () => {})).toEqual({
    steps: 0,
    broken: 0,
  });
});

// A minimal page model for the in-page step. Real behavior is covered by the headed survey.
function withPage(
  origin: string,
  elements: object[],
  extra: { hidden?: boolean; top?: boolean; choices?: object[] | undefined } = {},
) {
  const g = globalThis as Record<string, unknown>;
  const saved = ["top", "window", "location", "document", "HTMLInputElement"].map(
    (key) => [key, g[key]] as const,
  );
  const win = {};
  g.window = win;
  g.top = extra.top === false ? {} : win;
  g.location = { origin, protocol: new URL(origin).protocol };
  g.HTMLInputElement = class {};
  g.document = {
    hidden: extra.hidden ?? false,
    querySelectorAll: (selector: string) =>
      selector.startsWith("input[type=checkbox]") ? (extra.choices ?? []) : elements,
    elementFromPoint: () => elements[0],
  };
  return () => {
    for (const [key, value] of saved) g[key] = value;
  };
}

function control(text: string, attributes: Record<string, string> = {}, tag = "BUTTON") {
  const clicks = { count: 0 };
  const element = {
    tagName: tag,
    innerText: text,
    clicks,
    matches: () => false,
    closest: (selector: string) => (selector === "form" && "in-form" in attributes ? {} : null),
    checkVisibility: () => true,
    getBoundingClientRect: () => ({ x: 0, y: 0, width: 40, height: 20 }),
    contains: () => true,
    type: ["button", "reset"].includes(attributes.type ?? "") ? attributes.type : "submit",
    getAttribute: (name: string) => attributes[name] ?? null,
    hasAttribute: (name: string) => name in attributes,
    click: () => void clicks.count++,
    form: null,
  };
  return element;
}

test("the in-page step clicks one visible control on the reviewed origin only", async () => {
  // Given: one matching button on the reviewed origin.
  const origin = "https://a.example";
  const run = (list: object[], allowed = [origin], extra = {}) => {
    const restore = withPage(origin, list, extra);
    return runStep(allowed, "Next", "choose", false, judgeStep).finally(restore);
  };
  const one = control("Next", { type: "button" });

  // When / Then: it is clicked exactly once.
  expect(await run([one])).toBe(true);
  expect(one.clicks.count).toBe(1);

  // And: a different origin, a hidden tab, a subframe, other text, two matches or a submitter stop it.
  const other = control("Next", { type: "button" });
  expect(await run([other], ["https://b.example"])).toBe(false);
  expect(await run([other], [origin], { hidden: true })).toBe(false);
  expect(await run([other], [origin], { top: false })).toBe(false);
  expect(await run([control("Other", { type: "button" })])).toBe(false);
  expect(await run([control("Next", {}, "BUTTON"), control("Next", {})])).toBe(false);
  const submit = control("Next", { type: "submit", "in-form": "" });
  expect(await run([submit])).toBe(false);
  // And: a form button with an empty or unknown type resolves to submit and is never clicked.
  const empty = control("Next", { type: "", "in-form": "" });
  const unknown = control("Next", { type: "foo", "in-form": "" });
  expect(await run([empty])).toBe(false);
  expect(await run([unknown])).toBe(false);
  expect(submit.clicks.count + other.clicks.count + empty.clicks.count + unknown.clicks.count).toBe(
    0,
  );
});

function choice(state: { checked?: boolean; aria?: string; disabled?: boolean } = {}) {
  return {
    checked: state.checked ?? false,
    indeterminate: false,
    getAttribute: (name: string) => (name === "aria-checked" ? (state.aria ?? null) : null),
    matches: () => state.disabled ?? false,
  };
}

test("saving cookie choices needs every optional choice switched off", async () => {
  // Given: a consent panel that only closes when its reviewed save button is pressed.
  const origin = "https://a.example";
  const save = (choices: object[] | undefined) => {
    const target = control("Confirm");
    const restore = withPage(origin, [target], { choices });
    return runStep([origin], "Confirm", "save-choices", false, judgeStep)
      .finally(restore)
      .then((clicked) => [clicked, target.clicks.count]);
  };

  // When / Then: optional choices are off and the required one is locked on, so it saves.
  expect(await save([choice(), choice({ checked: true, aria: "true", disabled: true })])).toEqual([
    true,
    1,
  ]);

  // And: any enabled choice that is on, or a panel whose choices cannot be read, stops the step.
  expect(await save([choice(), choice({ checked: true })])).toEqual([false, 0]);
  expect(await save([choice({ aria: "true" })])).toEqual([false, 0]);
  expect(await save([choice({ aria: "mixed" })])).toEqual([false, 0]);
  expect(await save([])).toEqual([false, 0]);
  expect(await save(undefined)).toEqual([false, 0]);

  // And: the decision itself refuses without a verified count, for a submitter, or accept wording.
  expect(judgeStep("save-choices", "Confirm", [button], 0)).toBe(0);
  expect(judgeStep("save-choices", "Confirm", [button])).toBe(-1);
  expect(judgeStep("save-choices", "Confirm", [button], 1)).toBe(-1);
  expect(
    judgeStep("save-choices", "Confirm", [{ ...button, type: "submit", inForm: true }], 0),
  ).toBe(-1);
  expect(judgeStep("save-choices", "Accept and save", [button], 0)).toBe(-1);
});

test("a save step is only valid directly after a refusal", () => {
  // Given: recipe tables that end with saving the consent panel.
  const sample = [{ site: "A", url: "https://a.example/" }];
  const table = (steps: Parameters<typeof validateRecipes>[0][number]["steps"]) => [
    { site: "A", url: "https://a.example/", steps },
  ];

  // When / Then: saving right after a refusal is well formed.
  expect(
    validateRecipes(
      table([
        { kind: "decline-cookies", text: "Reject All" },
        { kind: "save-choices", text: "Confirm" },
      ]),
      sample,
    ),
  ).toBeUndefined();

  // And: saving first, after another choice, or with accept wording is rejected.
  expect(validateRecipes(table([{ kind: "save-choices", text: "Confirm" }]), sample)).toBe(
    "STEP_SAVE_ORDER",
  );
  expect(
    validateRecipes(
      table([
        { kind: "decline-cookies", text: "Reject All" },
        { kind: "choose", text: "Next" },
        { kind: "save-choices", text: "Confirm" },
      ]),
      sample,
    ),
  ).toBe("STEP_SAVE_ORDER");
  expect(
    validateRecipes(
      table([
        { kind: "decline-cookies", text: "Reject All" },
        { kind: "save-choices", text: "Accept and save" },
      ]),
      sample,
    ),
  ).toBe("STEP_ACCEPT");
});
