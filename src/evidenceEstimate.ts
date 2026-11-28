/**
 * Evidence-based estimating primitives.
 * No invented takeoff quantities, prices, or labour production rates.
 * This module deliberately does not modify existing quotes.
 */
import { calculateCrewEstimate } from "./estimatingRates";

export type EvidenceStatus = "drawing" | "contractor" | "assumption";
export interface EstimateInput {
  id: string;
  workType?: "supply-install" | "material-only" | "labour-only" | "subcontract";
  description: string;
  quantity: number | null;
  unit: string;
  source: EvidenceStatus;
  evidence?: string;
  materialUnitCost?: number | null;
  stockPurchases?: { description: string; quantity: number; unitCost: number | null }[];
  labourQuantity?: number | null;
  labourUnit?: string;
  labourHoursPerUnit?: number | null;
  labourCostPerHour?: number | null;
  labourSellRatePerHour?: number | null;
  materialMarkupPercent?: number;
  wastePercent?: number;
  equipmentPerCrewHour?: number | null;
  equipmentMarkupPercent?: number;
  crewSize?: number;
  workHoursPerDay?: number;
  crewEfficiencyPercent?: number;
}
export interface EstimateResult {
  id: string;
  purchaseQuantity: number | null;
  materialCost: number | null;
  labourHours: number | null;
  estimatedWorkDays: number | null;
  equipmentHours: number | null;
  equipmentCost: number | null;
  labourCost: number | null;
  customerSubtotal: number | null;
  reviewReasons: string[];
  readyForQuote: boolean;
}
const valid = (n: number | null | undefined): n is number =>
  typeof n === "number" && Number.isFinite(n) && n >= 0;
const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export function calculateEvidenceEstimate(input: EstimateInput): EstimateResult {
  const reviewReasons: string[] = [];
  const type = input.workType ?? "supply-install";
  const material = type !== "labour-only";
  const labour = type === "supply-install" || type === "labour-only";
  // Subcontract pricing uses the quoted unit cost and markup, without material waste.
  input = { ...input, ...(!material ? { materialUnitCost: 0, wastePercent: 0, materialMarkupPercent: 0 } : {}), ...(type === "subcontract" ? { wastePercent: 0 } : {}), ...(!labour ? { labourHoursPerUnit: 0, labourCostPerHour: 0, labourSellRatePerHour: 0, crewSize: 1, workHoursPerDay: 8, crewEfficiencyPercent: 100 } : {}) };
  if (!valid(input.quantity)) reviewReasons.push("Quantity missing or invalid");
  if (input.source === "assumption") reviewReasons.push("Quantity is an assumption");
  if (input.source === "drawing" && !input.evidence?.trim())
    reviewReasons.push("Drawing reference missing");
  const stock = material ? input.stockPurchases : undefined;
  const stockReady = stock?.length && stock.every(group => valid(group.quantity) && group.quantity > 0 &&
    valid(group.unitCost) && group.unitCost > 0) &&
    stock.reduce((sum, group) => sum + group.quantity, 0) === input.quantity && input.wastePercent === 0;
  if (stock && !stockReady) reviewReasons.push("Confirm a unit price for every lumber stock group");
  if (material && !stock && (!valid(input.materialUnitCost) || input.materialUnitCost === 0)) reviewReasons.push("Material unit price missing or zero; confirm pricing");
  if (labour && (!valid(input.labourHoursPerUnit) || input.labourHoursPerUnit === 0)) reviewReasons.push("Labour production rate missing or zero; confirm hours");
  if (labour && (!valid(input.labourCostPerHour) || input.labourCostPerHour === 0)) reviewReasons.push("Internal labour rate missing or zero");
  if (labour && (!valid(input.labourSellRatePerHour) || input.labourSellRatePerHour === 0)) reviewReasons.push("Customer labour rate missing or zero");
  if (!valid(input.wastePercent) || input.wastePercent! > 100)
    reviewReasons.push("Waste percentage missing or invalid");
  if (!valid(input.materialMarkupPercent) || input.materialMarkupPercent! > 1000)
    reviewReasons.push("Material markup missing or invalid");
  const purchaseQuantity = valid(input.quantity) && valid(input.wastePercent) && input.wastePercent! <= 100
    ? input.quantity * (1 + input.wastePercent! / 100) : null;
  const materialCost = stock ? stockReady ? money(stock.reduce((sum, group) => sum + money(group.quantity * group.unitCost!), 0)) : null : purchaseQuantity !== null && valid(input.materialUnitCost)
    ? money(purchaseQuantity * input.materialUnitCost) : null;
  const labourQuantity = !labour ? 0 : input.labourQuantity === undefined ? input.quantity : input.labourQuantity;
  if (labour && (!valid(labourQuantity) ||
      (input.labourQuantity !== undefined && (labourQuantity === 0 || !input.labourUnit?.trim()))))
    reviewReasons.push("Installed quantity and unit required for labour");
  const labourHours = valid(labourQuantity) && valid(input.labourHoursPerUnit)
    ? labourQuantity * input.labourHoursPerUnit : null;
  const crewSize = input.crewSize ?? 1;
  const workHoursPerDay = input.workHoursPerDay ?? 8;
  const crewEfficiencyPercent = input.crewEfficiencyPercent ?? 100;
  if (!Number.isInteger(crewSize) || crewSize < 1 || crewSize > 100)
    reviewReasons.push("Crew size must be a whole number between 1 and 100");
  if (!Number.isFinite(workHoursPerDay) || workHoursPerDay <= 0 || workHoursPerDay > 24)
    reviewReasons.push("Working hours per day must be between 0 and 24");
  if (!Number.isFinite(crewEfficiencyPercent) || crewEfficiencyPercent <= 0 || crewEfficiencyPercent > 100)
    reviewReasons.push("Crew efficiency must be greater than 0 and no more than 100%");
  const estimatedWorkDays = labourHours !== null &&
    Number.isInteger(crewSize) && crewSize >= 1 && crewSize <= 100 &&
    workHoursPerDay > 0 && workHoursPerDay <= 24 &&
    crewEfficiencyPercent > 0 && crewEfficiencyPercent <= 100
    ? Math.round((labourHours / (crewSize * workHoursPerDay * crewEfficiencyPercent / 100)) * 100) / 100
    : null;
  const labourCost = labourHours !== null && valid(input.labourCostPerHour)
    ? money(labourHours * input.labourCostPerHour) : null;
  const equipmentRate = labour && input.equipmentPerCrewHour !== undefined ? input.equipmentPerCrewHour : 0;
  const equipmentMarkup = input.equipmentMarkupPercent ?? 0;
  if (labour && (!valid(equipmentRate) || (equipmentRate > 0 && (!valid(equipmentMarkup) || equipmentMarkup > 1000))))
    reviewReasons.push("Confirm equipment rate and markup");
  const equipment = valid(equipmentRate) && equipmentRate > 0 && estimatedWorkDays !== null &&
    valid(labourHours) && labourHours > 0
    ? calculateCrewEstimate({
        quantity: labourHours, unitsPerCrewHour: crewSize, crewMembers: crewSize,
        efficiencyPercent: crewEfficiencyPercent, wagePerHour: 0, burdenPercent: 0,
        equipmentPerCrewHour: equipmentRate,
      })
    : null;
  const equipmentHours = equipmentRate === 0 ? 0 : equipment?.crewHours ?? null;
  const equipmentCost = equipmentRate === 0 ? 0 : equipment ? money(equipment.equipmentCost) : null;
  if (equipmentRate !== null && equipmentRate > 0 && equipmentCost === null)
    reviewReasons.push("Complete crew and labour inputs to calculate equipment costs");
  const customerSubtotal = equipmentCost !== null && materialCost !== null && labourHours !== null &&
    valid(input.materialMarkupPercent) && valid(input.labourSellRatePerHour)
    ? money(materialCost * (1 + input.materialMarkupPercent / 100) +
        labourHours * input.labourSellRatePerHour + equipmentCost * (1 + equipmentMarkup / 100)) : null;
  return { id: input.id, purchaseQuantity, materialCost, labourHours, estimatedWorkDays, labourCost,
    equipmentHours, equipmentCost, customerSubtotal, reviewReasons, readyForQuote: reviewReasons.length === 0 };
}
