import { expect, test } from "@playwright/test";
import { newLine, seed, storageKey } from "../src/model";
import { structuredTakeoffFixture } from "../src/structuredTakeoff.fixture";
import { constructionPdf } from "./fixtures/constructionPdf";
import { readWorkspace } from "./fixtures/readWorkspace";

test("fresh and recovered evidence share estimating review, conversion and persistence", async ({
  page,
}) => {
  const store = seed();
  const [draft, donor] = store.quotes;
  draft.name = "Synthetic consolidated estimate";
  draft.takeoff = [];
  draft.lines = [];
  draft.takeoffPreferences = { availableStock: [10, 12], waste: 0 };
  draft.pricing.labourRate = 75;
  draft.pricing.internalLabourCost = 40;
  draft.pricing.materialMarkup = 20;
  const pdf = {
    name: "Synthetic estimate drawing.pdf",
    type: "application/pdf",
    data:
      "data:application/pdf;base64," +
      Buffer.from(constructionPdf()).toString("base64"),
    addedAt: "2026-01-01",
  };
  draft.documents = [{ ...pdf, id: "draft-pdf" }];
  donor.documents = [{ ...pdf, id: "source-pdf" }];
  const base = {
    documentId: "source-pdf",
    page: 1,
    notes: "Written cut schedule on the matched drawing.",
    origin: "ai" as const,
    status: "Approved" as const,
    confidence: "High" as const,
    quantity: 5,
    unit: "boards",
    specification: "2x8 PT",
    destination: "Materials" as const,
    scopeVerified: true,
    reviewAcknowledged: true,
  };
  donor.takeoff = [
    {
      ...base,
      id: "recovered-rim",
      description: "Rim joist stock",
      calculation: {
        kind: "rim-joist",
        verified: true,
        inputs: { count: 8, member: 4, stock: 10, kerf: 0.125, waste: 10 },
        inputSources: {
          count: "Cut schedule: 8 pieces",
          member: "Written 4 ft cut length",
        },
      },
    },
    {
      ...base,
      id: "conflict",
      description: "Conflicting ledger material",
      warnings: ["Conflicting ledger specifications"],
      quantity: null,
    },
  ];
  donor.analysisReports = [
    {
      id: "synthetic-saved-report",
      fingerprint: "fixture",
      createdAt: "2026-01-02",
      sourceDocuments: [{ id: "source-pdf", name: pdf.name }],
      assumptions: [],
      warnings: [],
      dimensions: [
        {
          ...base,
          description: "Saved rim member length",
          quantity: 4,
          unit: "ft",
          notes: "Synthetic written member dimension",
        },
      ],
    },
  ];
  // Exercise upgrading a previously recovered blank observation in place.
  draft.takeoff.push({
    id: "preserved-placeholder",
    description: "Rim joist stock",
    documentId: "draft-pdf",
    page: 1,
    notes: "Previously recovered observation",
    origin: "ai",
    status: "Proposed",
    confidence: "High",
    quantity: null,
    unit: "boards",
    analysisSourceKey: "recovered:" + donor.id + ":recovered-rim",
  });
  const donorLine = newLine("Materials", donor.pricing);
  donor.lines.push(donorLine);
  donor.takeoff[0].convertedLineId = donorLine.id;
  donor.estimateInputs = {
    "recovered-rim": { labourHoursPerUnit: 2, labourUnit: "pieces" },
  };
  store.materialCatalogue = [
    {
      id: "hanger",
      name: "Simpson LUS26",
      unit: "each",
      unitCost: 4,
      supplier: "",
      sku: "",
    },
    {
      id: "stock",
      name: "2x8 PT",
      unit: "boards",
      unitCost: 20,
      stockLengthFt: 10,
      supplier: "",
      sku: "",
    },
    {
      id: "wrong-length",
      name: "2x8 PT",
      unit: "boards",
      unitCost: 99,
      stockLengthFt: 12,
      supplier: "",
      sku: "",
    },
  ];
  await page.addInitScript(
    ({ key, value }) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
    },
    { key: storageKey, value: JSON.stringify(store) },
  );
  let mockCalls = 0;
  await page.route("**/api/plan-analysis", async (route) => {
    mockCalls++;
    const fixture = structuredTakeoffFixture();
    const documentId = route.request().postDataJSON().documents[0].id;
    for (const item of [...fixture.suggestions, ...(fixture.dimensions ?? [])])
      item.documentId = documentId;
    await route.fulfill({ json: fixture });
  });
  const region = page.getByRole("region", { name: "Drawing estimate review" });
  const openDraft = async () => {
    await page
      .getByRole("button", { name: /Synthetic consolidated estimate/ })
      .click();
    await page
      .getByRole("button", { name: "2. Plans & AI", exact: true })
      .click();
  };
  await page.goto("/");
  await openDraft();
  const initial = await readWorkspace(page);
  const recover = page.getByRole("button", {
    name: "Recover matching drawing observations",
  });
  const evidence = page.getByRole("region", {
    name: "Drawing Analysis",
    exact: true,
  });
  await evidence
    .locator("summary")
    .filter({ hasText: "Matching saved drawing evidence" })
    .click();
  await evidence
    .locator("summary")
    .filter({ hasText: "Saved rim member length" })
    .click();
  await expect(
    evidence
      .getByRole("region", { name: "Measurements and dimensions" })
      .getByText("Synthetic estimate drawing.pdf · Page 1", {
        exact: true,
      }),
  ).toBeVisible();
  await expect(
    evidence.getByText("Recorded quantity: 4 ft", { exact: true }),
  ).toBeVisible();
  await recover.click();
  const sourceSelect = page.getByRole("combobox", {
    name: "Source quote",
    exact: true,
  });
  if (await sourceSelect.count()) await sourceSelect.selectOption(donor.id);
  await page
    .getByRole("checkbox", { name: /I verified this source quote/ })
    .check();
  await page
    .getByRole("button", { name: "Recover from selected quote" })
    .click();
  await expect(
    page.getByText(/Recovered 2 drawing observations/),
  ).toBeVisible();
  const recovered = region.locator("details").filter({
    has: page.locator("summary").filter({ hasText: "Rim joist stock" }),
  });
  await recovered.locator("summary").first().click();
  await expect(recovered).toContainText("Purchase: 5 boards");
  await expect(recovered).toContainText("Material cost: $100");
  await evidence
    .locator("summary")
    .filter({ hasText: "Rim joist stock" })
    .click();
  await expect(
    evidence.getByText("Purchasing requirement: 5 boards", { exact: true }),
  ).toBeVisible();
  await expect(
    evidence.getByText(/Proposed material cost:.*100/),
  ).toBeVisible();
  await expect(
    recovered.getByLabel("Installed quantity for labour"),
  ).toHaveValue("8");
  await expect(
    recovered.getByLabel("Installed unit", { exact: true }),
  ).toHaveValue("pieces");
  await expect(recovered).toContainText("Using saved productivity");
  await recovered.getByLabel("Labour hours per installed unit").fill("3");
  await recovered.getByLabel("Labour hours per installed unit").fill("2");
  await region.getByLabel("Crew size").fill("2");
  await expect(recovered).toContainText("Labour: 16 hours · 1 crew days");
  await recovered.getByLabel("Equipment cost per crew-hour ($)").fill("30");
  await expect(recovered).toContainText(
    "Equipment: 8 crew hours · Internal cost: $240",
  );
  await expect(recovered).toContainText("$1,560");
  const approve = recovered.getByRole("button", {
    name: "Approve and add estimate lines",
  });
  await expect(approve).toBeDisabled();
  await expect
    .poll(
      async () =>
        (await readWorkspace(page)).quotes.find((q) => q.id === draft.id)
          ?.estimateInputs?.["preserved-placeholder"]?.labourHoursPerUnit,
    )
    .toBe(2);

  await page.reload();
  await openDraft();
  await recovered.locator("summary").first().click();
  await expect(recovered).toContainText("Labour: 16 hours · 1 crew days");
  await expect(
    recovered.getByLabel("Equipment cost per crew-hour ($)"),
  ).toHaveValue("30");
  await recovered
    .getByRole("checkbox", { name: /I reviewed this drawing evidence/ })
    .check();
  await approve.click();
  await expect(recovered).toContainText("Added to estimate");
  await expect
    .poll(
      async () =>
        (await readWorkspace(page)).quotes.find((q) => q.id === draft.id)?.lines
          .length,
    )
    .toBe(3);
  await page.reload();
  await openDraft();
  await expect(recovered).toContainText("Added to estimate");
  await expect(approve).toHaveCount(0);
  await recover.click();
  await expect(
    page.getByText("No new matching drawing observations found."),
  ).toBeVisible();
  const conflict = region.locator("details").filter({
    has: page
      .locator("summary")
      .filter({ hasText: "Conflicting ledger material" }),
  });
  await conflict.locator("summary").first().click();
  await expect(conflict.getByLabel("Items to resolve")).toContainText(
    /conflicting/i,
  );
  await expect(
    conflict.getByRole("button", { name: "Approve and add estimate lines" }),
  ).toBeDisabled();

  await page
    .getByRole("button", { name: "Analyze plans with AI", exact: true })
    .click();
  await expect(
    region
      .locator("summary")
      .filter({ hasText: "Simpson LUS26 joist hangers" }),
  ).toBeVisible({ timeout: 45000 });
  expect(mockCalls).toBe(1);
  const fresh = region.locator("details").filter({
    has: page
      .locator("summary")
      .filter({ hasText: "Simpson LUS26 joist hangers" }),
  });
  await fresh.locator("summary").first().click();
  await expect(fresh).toContainText("Purchase: 13 each");
  await expect(fresh).toContainText("Material cost: $52");
  await fresh
    .getByLabel("Work type", { exact: true })
    .selectOption("material-only");
  await fresh
    .getByRole("checkbox", { name: /I reviewed this drawing evidence/ })
    .check();
  await fresh
    .getByRole("button", { name: "Approve and add estimate lines" })
    .click();
  await expect
    .poll(
      async () =>
        (await readWorkspace(page)).quotes.find((q) => q.id === draft.id)?.lines
          .length,
    )
    .toBe(4);
  await expect
    .poll(async () =>
      (await readWorkspace(page)).quotes
        .find((q) => q.id === draft.id)
        ?.takeoff.some((row) => /LUS26 joist hangers/i.test(row.description)),
    )
    .toBe(true);
  const saved = await readWorkspace(page);
  expect(saved.quotes.find((q) => q.id === donor.id)).toEqual(
    initial.quotes.find((q) => q.id === donor.id),
  );
  const target = saved.quotes.find((q) => q.id === draft.id)!;
  expect(
    target.lines.find((line) => line.kind === "Other Costs")
      ?.equipmentForLabourId,
  ).toBe(target.lines.find((line) => line.kind === "Labour")?.id);
  expect(target.pricing).toEqual(
    initial.quotes.find((q) => q.id === draft.id)?.pricing,
  );
  expect(
    target.takeoff
      .filter((row) => row.description === "Rim joist stock")
      .map((row) => row.id),
  ).toEqual(["preserved-placeholder"]);
  expect(
    target.lines.map((line) => [line.kind, line.quantity, line.cost]),
  ).toEqual([
    ["Materials", 5, 20],
    ["Labour", 16, 40],
    ["Other Costs", 8, 30],
    ["Materials", 13, 4],
  ]);
});
