import { calculateMaterial } from "../shared/materialCalculators";
import { beamStockGroups } from "../shared/beamLumber";
import { purchaseQuantityProblem } from "../shared/componentIdentity";
import { approveEvidenceEstimate } from "./approveEvidenceEstimate";
import { initializeBeamCalculator } from "./initializeBeamCalculator";
import {
  applyTakeoffPreferences,
  proposedMaterialRecipe,
  materialTakeoffProposal,
} from "./deckTakeoff";
import {
  calculateEvidenceEstimate,
  type EstimateInput,
} from "./evidenceEstimate";
import type { MaterialCatalogueEntry } from "./estimatingRates";
import type { Quote, TakeoffItem } from "./model";
import { approveTakeoff, reviewTakeoff } from "./planAnalysis";
import { materialStockLength, needsStockLength } from "./quickMaterialEdit";
import { completenessProblem } from "./takeoffRequirements";
import { reviewBucket } from "./takeoffReview";
import { draftEstimateFromTakeoff } from "./takeoffEstimateAdapter";

export type DrawingEstimateSettings = Partial<
  Pick<
    EstimateInput,
    | "workType"
    | "materialUnitCost"
    | "labourHoursPerUnit"
    | "labourQuantity"
    | "labourUnit"
  >
> & {
  equipmentPerCrewHour?: number | null;
  stockPrices?: Record<string, number | null>;
  labourCostPerHour?: number | null;
  labourSellRatePerHour?: number | null;
  priceUnit?: string;
  priceSpecification?: string;
  priceStockLength?: number | null;
};

export type SavedProductivity = {
  description: string;
  specification: string;
  unit: string;
  hours: number;
};

export function savedProductivity(quotes: Quote[]): SavedProductivity[] {
  return quotes.flatMap((quote) =>
    quote.takeoff.flatMap((item) => {
      const draft = quote.estimateInputs?.[item.id];
      if (
        item.status !== "Approved" ||
        !item.convertedLineId ||
        !draft?.labourUnit ||
        draft.workType === "material-only" ||
        draft.workType === "subcontract" ||
        !draft.labourHoursPerUnit ||
        !Number.isFinite(draft.labourHoursPerUnit) ||
        draft.labourHoursPerUnit < 0 ||
        !quote.lines.some((line) => line.id === item.convertedLineId)
      )
        return [];
      return [
        {
          description: item.description,
          specification: item.specification ?? "",
          unit: draft.labourUnit,
          hours: draft.labourHoursPerUnit,
        },
      ];
    }),
  );
}

const normalized = (text: string) =>
  text.trim().replace(/\s+/g, " ").toLowerCase();

export function estimateTakeoffItems(quote: Quote) {
  if (quote.status !== "Draft" || quote.job) return quote.takeoff;
  const prepared = quote.takeoffPreferences
    ? applyTakeoffPreferences(
        quote,
        quote.takeoffPreferences.availableStock,
        quote.takeoffPreferences.waste,
      )
    : quote;
  const byId = new Map(prepared.takeoff.map((item) => [item.id, item]));
  return quote.takeoff.map((original) => {
    const source = {
      ...original,
      calculation:
        byId.get(original.id)?.calculation ?? proposedMaterialRecipe(original),
    };
    const recipe = initializeBeamCalculator(source);
    return recipe && recipe !== original.calculation
      ? { ...original, calculation: recipe }
      : original;
  });
}

export function drawingEstimate(
  quote: Quote,
  item: TakeoffItem,
  catalogue: MaterialCatalogueEntry[],
  productivity: SavedProductivity[] = [],
) {
  const settings = quote.estimateInputs?.[item.id] ?? {};
  const proposal = materialTakeoffProposal(item);
  const recipe = item.calculation;
  const purchase = recipe ? calculateMaterial(recipe, false) : null;
  const workType =
    settings.workType ??
    (item.destination === "Labour"
      ? "labour-only"
      : item.destination === "Subcontractor"
        ? "subcontract"
        : item.destination === "Other Costs"
          ? "material-only"
          : "supply-install");
  const material = workType !== "labour-only";
  const labour = workType === "labour-only" || workType === "supply-install";
  const directQuantity =
    proposal.quantity !== null ||
    /^Manual /i.test(item.calculationBasis ?? "") ||
    (item.status === "Approved" && item.reviewAcknowledged)
      ? item.quantity
      : null;
  const installedQuantity =
    proposal.quantity ?? (!recipe ? directQuantity : null);
  const installedUnit =
    proposal.quantity === null
      ? directQuantity === null
        ? ""
        : item.unit
      : proposal.unit;
  const labourQuantity =
    settings.labourQuantity === undefined
      ? installedQuantity
      : settings.labourQuantity;
  const labourUnit = settings.labourUnit ?? installedUnit;
  const unit = material ? purchase?.unit || item.unit : labourUnit;
  const quantity = material
    ? recipe
      ? (purchase?.quantity ?? null)
      : directQuantity
    : labourQuantity;
  const groups =
    recipe?.kind === "beam-runs" && purchase?.quantity != null
      ? beamStockGroups(recipe, item.specification)
      : [];
  const groupPrices = groups.map((group) => {
    const key = JSON.stringify([group.specification, group.stock]);
    const matches = catalogue.filter(
      (entry) =>
        normalized(entry.unit) === normalized(purchase?.unit || "") &&
        entry.stockLengthFt === group.stock &&
        normalized(entry.name) === normalized(group.specification),
    );
    const unitCost =
      settings.stockPrices?.[key] !== undefined
        ? settings.stockPrices[key]
        : matches.length === 1
          ? matches[0].unitCost
          : null;
    return {
      ...group,
      key,
      description: `${group.specification} · ${group.stock} ft`,
      unitCost,
    };
  });
  const stockLength =
    groups.length === 1 ? groups[0].stock : materialStockLength(item);
  const specification =
    groups.length === 1 ? groups[0].specification : (item.specification ?? "");
  const matches =
    workType === "material-only" || workType === "supply-install"
      ? catalogue.filter(
          (entry) =>
            normalized(entry.unit) === normalized(unit) &&
            (stockLength == null
              ? entry.stockLengthFt === undefined
              : entry.stockLengthFt === stockLength) &&
            normalized(specification || item.description) ===
              normalized(entry.name),
        )
      : [];
  const overrideMatches =
    settings.priceUnit === unit &&
    settings.priceSpecification === specification &&
    settings.priceStockLength === (stockLength ?? null);
  const price =
    overrideMatches && settings.materialUnitCost !== undefined
      ? settings.materialUnitCost
      : matches.length === 1
        ? matches[0].unitCost
        : null;

  const savedRates = [
    ...new Set(
      productivity
        .filter(
          (rate) =>
            normalized(rate.description) === normalized(item.description) &&
            normalized(rate.specification) ===
              normalized(item.specification ?? "") &&
            normalized(rate.unit) === normalized(labourUnit),
        )
        .map((rate) => rate.hours),
    ),
  ];
  const savedRate = savedRates.length === 1 ? savedRates[0] : null;
  const input: EstimateInput = {
    ...draftEstimateFromTakeoff(quote, item).input,
    workType,
    quantity,
    unit,
    labourQuantity,
    labourUnit,
    materialUnitCost: price,
    stockPurchases:
      groups.length > 1 &&
      (workType === "supply-install" || workType === "material-only")
        ? groupPrices
        : undefined,
    equipmentPerCrewHour: settings.equipmentPerCrewHour,
    equipmentMarkupPercent: quote.pricing.otherMarkup ?? 0,
    materialMarkupPercent:
      workType === "subcontract"
        ? (quote.pricing.otherMarkup ?? 0)
        : quote.pricing.materialMarkup,
    labourHoursPerUnit:
      settings.labourHoursPerUnit === undefined
        ? savedRate
        : settings.labourHoursPerUnit,
    labourCostPerHour:
      settings.labourCostPerHour === undefined
        ? quote.pricing.internalLabourCost
        : settings.labourCostPerHour,
    labourSellRatePerHour:
      settings.labourSellRatePerHour === undefined
        ? quote.pricing.labourRate
        : settings.labourSellRatePerHour,
    // Purchase calculators return the final stock requirement, including their own waste.
    wastePercent: recipe ? 0 : (quote.takeoffPreferences?.waste ?? 0),
  };
  const candidate: TakeoffItem = {
    ...item,
    quantity,
    unit,
    destination: item.destination ?? "Materials",
    calculation: recipe ? { ...recipe, verified: true } : undefined,
    quantityMethod: recipe ? "Calculated" : item.quantityMethod,
  };
  const bucket = reviewBucket(quote, candidate);
  const result = calculateEvidenceEstimate(input);
  const reasons = [
    ...new Set(
      [
        ...(purchase?.missing.length ? purchase.missing : []),
        ...(!material &&
        recipe &&
        purchase?.quantity != null &&
        (quantity !== purchase.quantity || unit !== purchase.unit)
          ? [
              "Use a separate labour scope when installed units differ from this item’s purchasing calculation.",
            ]
          : []),
        ...(material &&
        !recipe &&
        needsStockLength(item) &&
        (!/^Manual /i.test(item.calculationBasis ?? "") || stockLength === null)
          ? [
              "Confirm lumber stock length and calculate purchased pieces or enter a verified purchase quantity.",
            ]
          : []),

        ...(material && matches.length > 1 && price === null
          ? ["Multiple catalogue prices match. Confirm a unit price."]
          : []),
        ...(labour &&
        savedRates.length > 1 &&
        settings.labourHoursPerUnit == null
          ? [
              "Saved productivity rates disagree. Confirm the rate for this work.",
            ]
          : []),
        ...(labour &&
        settings.labourHoursPerUnit != null &&
        settings.labourUnit !== labourUnit
          ? ["Confirm the labour rate for the installed unit."]
          : []),
        ...(!quote.documents.some((document) => document.id === item.documentId)
          ? ["Original drawing attachment is missing."]
          : []),
        completenessProblem(candidate),
        purchaseQuantityProblem(candidate),
        ...(bucket === "Ready for review" ? [] : [bucket]),
        ...(!item.conflictsVerified
          ? proposal.missing.filter((reason) => /conflict/i.test(reason))
          : []),
        ...result.reviewReasons,
        ...(quantity !== null && quantity <= 0
          ? ["Enter a positive estimate quantity or exclude this work."]
          : []),
      ].filter(Boolean),
    ),
  ];
  return {
    input,
    result,
    reasons,
    candidate,
    proposal,
    groups: groupPrices,
    stockLength,
    specification,
    savedRateUsed:
      settings.labourHoursPerUnit === undefined && savedRate !== null,
    priceFromCatalogue:
      price !== null && !overrideMatches ? matches[0] : undefined,
  };
}

export function convertDrawingEstimate(
  quote: Quote,
  item: TakeoffItem,
  catalogue: MaterialCatalogueEntry[],
  productivity: SavedProductivity[] = [],
) {
  const preview = drawingEstimate(quote, item, catalogue, productivity);
  if (preview.reasons.length) throw new Error(preview.reasons[0]);
  const { input } = preview;
  const approved = approveTakeoff(reviewTakeoff(preview.candidate));
  return approveEvidenceEstimate(
    {
      ...quote,
      takeoff: quote.takeoff.map((row) =>
        row.id === item.id ? approved : row,
      ),
      estimateInputs: {
        ...quote.estimateInputs,
        [item.id]: {
          ...quote.estimateInputs?.[item.id],
          workType: input.workType,
          labourHoursPerUnit: input.labourHoursPerUnit,
          labourUnit: input.labourUnit,
        },
      },
    },
    input,
  );
}
