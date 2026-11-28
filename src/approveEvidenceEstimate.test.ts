import { describe, expect, it } from "vitest";
import { approveEvidenceEstimate } from "./approveEvidenceEstimate";
import type { Quote } from "./model";
import type { EstimateInput } from "./evidenceEstimate";

const input: EstimateInput = {
  id: "deck-1", description: "Deck joists", quantity: 10, unit: "each",
  source: "drawing", evidence: "Drawing S1 page 2", materialUnitCost: 30,
  labourHoursPerUnit: 0.5, labourCostPerHour: 35,
  labourSellRatePerHour: 75, materialMarkupPercent: 15, wastePercent: 10,
};
const quote = (overrides: Partial<Quote> = {}): Quote => ({
  status: "Draft", lines: [], takeoff: [], documents: [], analysisReports: [],
  pricing: { materialMarkup: 15, labourRate: 75, internalLabourCost: 35,
    overhead: 5, contingency: 3, hst: 13 },
  ...overrides,
} as Quote);
describe("reviewed estimate conversion safety", () => {
  it("rejects a missing takeoff item without changing the quote", () => {
    const q = quote();
    expect(() => approveEvidenceEstimate(q, input)).toThrow("no longer exists");
    expect(q.lines).toHaveLength(0);
  });
  it("rejects sent quotes", () => {
    expect(() => approveEvidenceEstimate(quote({ status: "Sent" }), input))
      .toThrow("editable draft");
  });
  it("does not modify a source quote when approval fails", () => {
    const q = quote({ takeoff: [{ id: "deck-1", description: "Deck joists", quantity: 10, unit: "each", status: "Proposed" }] as Quote["takeoff"] });
    expect(() => approveEvidenceEstimate(q, { ...input, crewSize: 2 })).toThrow();
    expect(q.estimateCrew).toBeUndefined();
    expect(q.lines).toHaveLength(0);
  });
  it("prevents duplicate conversions", () => {
    const q = quote({ takeoff: [{ id: "deck-1", convertedLineId: "already" }] as Quote["takeoff"] });
    expect(() => approveEvidenceEstimate(q, input)).toThrow("already been converted");
  });
  it("keeps priced beam groups separate and rejects mismatched groups", () => {
    const q = quote({ takeoff: [{
      ...input, description: "Beam stock", specification: "2x8 PT", unit: "boards",
      quantity: 4, page: 1, documentId: "synthetic-drawing", confidence: "High", notes: "Synthetic beam schedule",
      destination: "Materials", status: "Approved",
      calculation: {
        kind: "beam-runs", verified: true, arrangements: { "1": "Synthetic continuous cut", "2": "Synthetic continuous cut" },
        inputs: { runs: 2, waste: 0, length1: 10, plies1: 2, stock1: 10, pieces1: 1, layout1: 1,
          length2: 12, plies2: 2, stock2: 12, pieces2: 1, layout2: 1 },
      },
    }] as Quote["takeoff"] });
    const reviewed: EstimateInput = { ...input, quantity: 4, unit: "boards", wastePercent: 0, workType: "material-only",
      stockPurchases: [{ description: "2x8 PT · 10 ft", quantity: 2, unitCost: 11 },
        { description: "2x8 PT · 12 ft", quantity: 2, unitCost: 16 }] };
    expect(() => approveEvidenceEstimate(q, { ...reviewed, stockPurchases: [
      { description: "Different stock", quantity: 2, unitCost: 11 }, reviewed.stockPurchases![1],
    ] })).toThrow("differ from the reviewed beam");
    const saved = approveEvidenceEstimate(q, reviewed);
    expect(saved.lines.map(line => [line.quantity, line.cost])).toEqual([[2, 11], [2, 16]]);
    expect(new Set(saved.lines.map(line => line.id)).size).toBe(2);
    expect(() => approveEvidenceEstimate(saved, reviewed)).toThrow("already been converted");
  });
  it("prevents approval when takeoff review is incomplete", () => {
    const q = quote({ takeoff: [{ id: "deck-1", description: "Deck joists",
      quantity: 10, unit: "each", status: "Proposed" }] as Quote["takeoff"] });
    expect(() => approveEvidenceEstimate(q, input)).toThrow("Resolve the drawing takeoff");
  });
});
