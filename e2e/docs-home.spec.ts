import { expect, test } from "@playwright/test";

for (const colorScheme of ["light", "dark"] as const) {
  test(`home page in ${colorScheme} theme`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });

    await page.emulateMedia({ colorScheme });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);

    const root = page.locator("html");
    if (colorScheme === "dark") {
      await expect(root).toHaveClass(/dark/);
    } else {
      await expect(root).not.toHaveClass(/dark/);
    }
    await expect(
      page.getByRole("heading", { level: 1, name: "The database that remembers why." }),
    ).toBeVisible();
    const content = page.locator("#VPContent");
    await expect(content.getByRole("link", { name: /Get started/ })).toHaveAttribute(
      "href",
      "/getting-started",
    );
    await expect(content.getByRole("link", { name: "Modeling guide for agents" })).toHaveAttribute(
      "href",
      "/agents",
    );
    await expect(
      page.getByRole("heading", { name: "Reading this as a coding agent?" }),
    ).toBeVisible();

    // The six client steps render every region of the checked homepage program.
    await expect(content).toContainText("npm install @triplex-build/triplex effect");
    await expect(page.locator(".th-steps .th-step")).toHaveCount(6);
    const examples = page.locator('.th-steps .th-window div[class*="language-"]');
    await expect(examples).toHaveCount(7);
    for (const example of await examples.all()) {
      await expect(example).toBeVisible();
    }
    await expect(content).toContainText("db.command");
    await expect(content).toContainText("db.asOf");
    await expect(page.getByRole("tab")).toHaveCount(0);
    expect(errors).toEqual([]);

    await expect(page).toHaveScreenshot(`home-${colorScheme}.png`, {
      animations: "disabled",
      fullPage: true,
    });
  });
}

test("home examples remain visible on mobile without page overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const examples = page.locator('.th-steps .th-window div[class*="language-"]');
  await expect(examples).toHaveCount(7);
  for (const example of await examples.all()) {
    await expect(example).toBeVisible();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("bitemporal coordinate plane updates basis, authorization, and provenance", async ({
  page,
}) => {
  await page.goto("/");
  const plane = page.locator(".bt-plane");
  const initialCell = plane.getByRole("button", { name: /tx#1 Initial grant, valid Mar 2/ });
  const correctedCell = plane.getByRole("button", {
    name: /tx#2 Retroactive fix, valid Mar 2/,
  });
  const revokedCell = plane.getByRole("button", {
    name: /tx#3 Early revocation, valid Mar 8/,
  });

  await expect(initialCell).toHaveAttribute("aria-pressed", "true");
  await expect(plane.locator(".bt-plane__result strong")).toHaveText("true");
  await expect(plane.locator(".bt-plane__basis")).toContainText(
    'db.asOf({ recordedPosition: 1, validAt: "2026-03-02" })',
  );
  await expect(plane.locator(".bt-plane__why")).toContainText("agent:planner");
  await expect(plane.locator(".bt-plane__why")).toContainText("policy-v1#8a4c");

  await correctedCell.click();
  await expect(correctedCell).toHaveAttribute("aria-pressed", "true");
  await expect(initialCell).toHaveAttribute("aria-pressed", "false");
  await expect(plane.locator(".bt-plane__result strong")).toHaveText("false");
  await expect(plane.locator(".bt-plane__basis")).toContainText(
    'db.asOf({ recordedPosition: 2, validAt: "2026-03-02" })',
  );
  await expect(plane.locator(".bt-plane__why")).toContainText("user:auditor");

  await revokedCell.click();
  await expect(revokedCell).toHaveAttribute("aria-pressed", "true");
  await expect(plane.locator(".bt-plane__result strong")).toHaveText("false");
  await expect(plane.locator(".bt-plane__basis")).toContainText(
    'db.asOf({ recordedPosition: 3, validAt: "2026-03-08" })',
  );
  await expect(plane.locator(".bt-plane__why")).toContainText("ops:revoke");
  await expect(plane.locator(".bt-plane__why")).toContainText("policy-v2#3f1e");
});

test("engine showcase switches across all four capability lenses", async ({ page }) => {
  await page.goto("/");
  const showcase = page.locator(".engine-showcase");

  const datalog = showcase.getByRole("button", { name: "Datalog", exact: true });
  const derivations = showcase.getByRole("button", { name: "Derivations", exact: true });
  const sealed = showcase.getByRole("button", { name: "Sealed values", exact: true });
  const validators = showcase.getByRole("button", { name: "Rules & validators", exact: true });

  await expect(datalog).toHaveAttribute("aria-pressed", "true");
  await expect(showcase).toContainText("One Datalog engine across KV, SQLite, and PostgreSQL.");

  await derivations.click();
  await expect(derivations).toHaveAttribute("aria-pressed", "true");
  await expect(datalog).toHaveAttribute("aria-pressed", "false");
  await expect(showcase).toContainText("Derivation.reconcile");
  await expect(showcase).toContainText("nextTemporalBoundary");

  await sealed.click();
  await expect(sealed).toHaveAttribute("aria-pressed", "true");
  await expect(showcase).toContainText("Attribute.sensitive");
  await expect(showcase).toContainText("SensitiveQueryError");

  await validators.click();
  await expect(validators).toHaveAttribute("aria-pressed", "true");
  await expect(showcase).toContainText("CommitValidation.make");
  await expect(showcase).toContainText("self_approval_forbidden");
});

test("agent-readable documentation is served as plain text", async ({ request }) => {
  const index = await request.get("/llms.txt");
  expect(index.ok()).toBe(true);
  expect(index.headers()["content-type"]).toContain("text/plain");
  const body = await index.text();
  expect(body).toMatch(/^# Triplex\n\n> The database that remembers why/);
  expect(body).toContain("(https://triplex.build/agents.md)");

  const guide = await request.get("/agents.md");
  expect(guide.headers()["content-type"]).toContain("text/markdown");
  const markdown = await guide.text();
  expect(markdown).toMatch(/^# Modeling a back-office domain/);
  // Code imports are resolved into fenced code rather than left as VitePress directives.
  expect(markdown).toContain("commandId: `create:${placement}`");
  expect(markdown).not.toContain("<<<");

  const full = await request.get("/llms-full.txt");
  expect(await full.text()).toContain("# Troubleshooting and FAQ");
});
