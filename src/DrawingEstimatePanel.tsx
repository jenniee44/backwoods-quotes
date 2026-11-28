import { useMemo, useState } from "react";
import { calculateMaterial } from "../shared/materialCalculators";
import { applyTakeoffPreferences, proposedMaterialRecipe } from "./deckTakeoff";
import {
  convertDrawingEstimate,
  drawingEstimate,
  type DrawingEstimateSettings,
  type SavedProductivity,
} from "./drawingEstimate";
import type { EstimateInput } from "./evidenceEstimate";
import type { MaterialCatalogueEntry } from "./estimatingRates";
import { initializeBeamCalculator } from "./initializeBeamCalculator";
import type { Quote, TakeoffItem } from "./model";
import { applyQuickMaterialChanges } from "./quickMaterialEdit";
import {
  applyScopeOverride,
  scopeDecisions,
  type ScopeDecision,
} from "./scopeOverride";
import SimpleMaterialCalculator from "./SimpleMaterialCalculator";
import { acknowledgeSeparate, unresolvedOverlaps } from "./takeoffOverlap";
import { materialInputProblem } from "../shared/materialInputs";
import { spatialBeamReviewProblem } from "./spatialBeamPrefill";
import { includedScope, workScope } from "./takeoffScope";

const format = (value: number | null) =>
  value === null
    ? "To confirm"
    : value.toLocaleString("en-CA", { maximumFractionDigits: 3 });

function NumberField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | null | undefined;
  onChange: (value: number | null) => void;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        min="0"
        step="any"
        value={value ?? ""}
        onChange={(event) =>
          onChange(
            event.target.value === "" ? null : Number(event.target.value),
          )
        }
      />
    </label>
  );
}

export default function DrawingEstimate({
  quote,
  catalogue,
  productivity,
  onChange,
  onError,
}: {
  quote: Quote;
  catalogue: MaterialCatalogueEntry[];
  productivity: SavedProductivity[];
  onChange: (patch: Partial<Quote>) => void;
  onError: (message: string) => void;
}) {
  const prepared = useMemo(
    () =>
      quote.takeoffPreferences
        ? applyTakeoffPreferences(
            quote,
            quote.takeoffPreferences.availableStock,
            quote.takeoffPreferences.waste,
          )
        : quote,
    [quote],
  );
  const rows = quote.takeoff.filter(
    (item) =>
      item.origin === "ai" &&
      quote.documents.some((document) => document.id === item.documentId),
  );
  if (!rows.length) return null;
  const crew = quote.estimateCrew ?? {
    size: 1,
    hoursPerDay: 8,
    efficiencyPercent: 100,
  };
  return (
    <section className="info" aria-label="Drawing estimate review">
      <h3>Drawing estimate review</h3>
      <p>
        Review calculated quantities, purchasing and labour from drawing
        analysis and recovered evidence. Confirm each item before adding it to
        the estimate.
      </p>
      <div className="fields compact">
        <NumberField
          label="Default purchasing waste (%)"
          value={quote.takeoffPreferences?.waste}
          onChange={(waste) => {
            if (waste !== null && (waste < 0 || waste > 100)) {
              onError("Enter purchasing waste between 0 and 100%.");
              return;
            }
            onError("");
            onChange({
              takeoffPreferences: {
                availableStock: quote.takeoffPreferences?.availableStock ?? [],
                waste,
              },
            });
          }}
        />
        <NumberField
          label="Crew size"
          value={crew.size}
          onChange={(size) =>
            onChange({ estimateCrew: { ...crew, size: size ?? 0 } })
          }
        />
        <NumberField
          label="Working hours per day"
          value={crew.hoursPerDay}
          onChange={(hoursPerDay) =>
            onChange({
              estimateCrew: { ...crew, hoursPerDay: hoursPerDay ?? 0 },
            })
          }
        />
        <NumberField
          label="Crew efficiency (%)"
          value={crew.efficiencyPercent}
          onChange={(efficiencyPercent) =>
            onChange({
              estimateCrew: {
                ...crew,
                efficiencyPercent: efficiencyPercent ?? 0,
              },
            })
          }
        />
      </div>
      {rows.map((original) => {
        const proposed = prepared.takeoff.find((row) => row.id === original.id);
        const source = {
          ...original,
          calculation:
            proposed?.calculation ?? proposedMaterialRecipe(original),
        };
        const recipe = initializeBeamCalculator(source);
        // Preserve the original observation and quantity. Calculator output is a separate proposal.
        const item =
          recipe && recipe !== original.calculation
            ? { ...original, calculation: recipe }
            : original;
        return (
          <EstimateRow
            key={item.id}
            {...{ quote, item, catalogue, productivity, onChange, onError }}
          />
        );
      })}
    </section>
  );
}

function EstimateRow({
  quote,
  item,
  catalogue,
  productivity,
  onChange,
  onError,
}: {
  quote: Quote;
  item: TakeoffItem;
  catalogue: MaterialCatalogueEntry[];
  productivity: SavedProductivity[];
  onChange: (patch: Partial<Quote>) => void;
  onError: (message: string) => void;
}) {
  const [confirmation, setConfirmation] = useState<string>();
  const [calculatorOpen, setCalculatorOpen] = useState(false);
  const {
    input,
    result,
    reasons,
    candidate,
    proposal,
    groups,
    stockLength,
    specification,
    priceFromCatalogue,
    savedRateUsed,
  } = drawingEstimate(quote, item, catalogue, productivity);
  const converted =
    !!item.convertedLineId ||
    quote.lines.some((line) => line.takeoffId === item.id);
  const informational =
    (item.destination === "Informational" && !item.scopeOverride) ||
    item.itemRole === "Supporting evidence";
  const conflicts =
    materialInputProblem(item.materialInputs) ||
    spatialBeamReviewProblem(item) ||
    item.warnings?.some((warning) => /conflicting/i.test(warning)) ||
    proposal.missing.some((reason) => /conflict/i.test(reason));
  const peers = unresolvedOverlaps(quote, candidate);
  const evidenceKey = JSON.stringify([input, item, reasons]);
  const material = input.workType !== "labour-only";
  const labour =
    input.workType === "supply-install" || input.workType === "labour-only";
  const settings = quote.estimateInputs?.[item.id] ?? {};
  const apply = (action: () => void) => {
    setConfirmation(undefined);
    try {
      action();
      onError("");
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
  };
  const save = (change: DrawingEstimateSettings) =>
    apply(() =>
      onChange({
        estimateInputs: {
          ...quote.estimateInputs,
          [item.id]: { ...settings, ...change },
        },
      }),
    );
  const update = (row: TakeoffItem) =>
    apply(() =>
      onChange({
        takeoff: quote.takeoff.map((old) => (old.id === item.id ? row : old)),
      }),
    );

  return (
    <details className="info">
      <summary>
        {item.description} ·{" "}
        {converted
          ? "Added to estimate"
          : informational
            ? "Drawing reference"
            : reasons.length
              ? "Needs review"
              : "Ready to confirm"}
      </summary>
      <p>{input.evidence || "Drawing reference required"}</p>
      {item.specification && <p>Specification: {item.specification}</p>}
      {item.sourceFacts?.length ? (
        <ul>
          {item.sourceFacts.map((fact, index) => (
            <li key={index}>{fact}</li>
          ))}
        </ul>
      ) : null}
      {item.warnings?.length ? (
        <ul>
          {item.warnings.map((warning, index) => (
            <li key={index}>{warning}</li>
          ))}
        </ul>
      ) : null}
      {item.assumptions?.length ? (
        <ul>
          {item.assumptions.map((assumption, index) => (
            <li key={index}>{assumption}</li>
          ))}
        </ul>
      ) : null}
      {!converted && !informational && (
        <>
          <div className="fields compact">
            <label>
              Contract scope
              <select
                aria-label="Contract scope"
                value={item.scopeOverride ?? ""}
                onChange={(event) =>
                  apply(() =>
                    onChange({
                      takeoff: applyScopeOverride(
                        quote,
                        item.id,
                        event.target.value as ScopeDecision,
                      ).takeoff,
                    }),
                  )
                }
              >
                <option value="" disabled>
                  {workScope(item)}
                  {includedScope(item) ? " (included)" : ""}
                </option>
                {scopeDecisions.map((scope) => (
                  <option key={scope}>{scope}</option>
                ))}
              </select>
            </label>
            <label>
              Work type
              <select
                aria-label="Work type"
                value={input.workType}
                onChange={(event) =>
                  save({
                    workType: event.target.value as EstimateInput["workType"],
                    materialUnitCost: undefined,
                  })
                }
              >
                <option value="supply-install">Supply and install</option>
                <option value="material-only">Material only</option>
                <option value="labour-only">Labour only</option>
                <option value="subcontract">Subcontracted work</option>
              </select>
            </label>
            {material && !input.stockPurchases && (
              <NumberField
                label={
                  "Unit cost ($ per " + (input.unit || "purchase unit") + ")"
                }
                value={input.materialUnitCost}
                onChange={(materialUnitCost) =>
                  save({
                    materialUnitCost,
                    priceUnit: input.unit,
                    priceSpecification: specification,
                    priceStockLength: stockLength ?? null,
                  })
                }
              />
            )}
            {labour && (
              <>
                <NumberField
                  label="Installed quantity for labour"
                  value={input.labourQuantity}
                  onChange={(labourQuantity) => save({ labourQuantity })}
                />
                <label>
                  Installed unit
                  <input
                    value={input.labourUnit ?? ""}
                    onChange={(event) =>
                      save({
                        labourUnit: event.target.value,
                        labourHoursPerUnit: null,
                      })
                    }
                  />
                </label>
                <NumberField
                  label="Internal labour cost per hour ($)"
                  value={input.labourCostPerHour}
                  onChange={(labourCostPerHour) => save({ labourCostPerHour })}
                />
                <NumberField
                  label="Customer labour rate per hour ($)"
                  value={input.labourSellRatePerHour}
                  onChange={(labourSellRatePerHour) =>
                    save({ labourSellRatePerHour })
                  }
                />
                <NumberField
                  label="Labour hours per installed unit"
                  value={input.labourHoursPerUnit}
                  onChange={(labourHoursPerUnit) =>
                    save({ labourHoursPerUnit, labourUnit: input.labourUnit })
                  }
                />
              </>
            )}
          </div>
          {labour && savedRateUsed && (
            <p>Using saved productivity for this task and installed unit.</p>
          )}
          {priceFromCatalogue && (
            <p>
              Saved catalogue price: {priceFromCatalogue.name}
              {priceFromCatalogue.sku && " · " + priceFromCatalogue.sku}
            </p>
          )}
          {proposal.quantity !== null && (
            <p>
              Drawing quantity: {format(proposal.quantity)} {proposal.unit}.{" "}
              {proposal.formula}
            </p>
          )}
          {proposal.sources.length > 0 && (
            <ul>
              {proposal.sources.map((source) => (
                <li key={source}>{source}</li>
              ))}
            </ul>
          )}
          {material && (
            <p>
              Purchase: {format(result.purchaseQuantity)} {input.unit}
              {stockLength ? " · " + stockLength + " ft stock" : ""}
              {" · Material cost: $"}
              {format(result.materialCost)}
            </p>
          )}
          {input.stockPurchases && (
            <ul>
              {groups.map((group) => (
                <li key={group.key}>
                  {group.quantity} boards · {group.description}
                  <NumberField label={`Cost per board ($) · ${group.description}`} value={group.unitCost}
                    onChange={unitCost => save({ stockPrices: { ...settings.stockPrices, [group.key]: unitCost } })} />
                </li>
              ))}
            </ul>
          )}
          {labour && (
            <NumberField label="Equipment cost per crew-hour ($)" value={input.equipmentPerCrewHour}
              onChange={equipmentPerCrewHour => save({ equipmentPerCrewHour: equipmentPerCrewHour ?? undefined })} />
          )}
          {labour && input.equipmentPerCrewHour != null && input.equipmentPerCrewHour > 0 && (
            <p>Equipment: {format(result.equipmentHours)} crew hours · Internal cost: ${format(result.equipmentCost)}</p>
          )}
          {labour && (
            <p>
              Labour: {format(result.labourHours)} hours ·{" "}
              {format(result.estimatedWorkDays)} crew days
              {" · Internal labour cost: $"}
              {format(result.labourCost)}
            </p>
          )}
          <p>
            Customer subtotal before overhead, contingency and tax: $
            {format(result.customerSubtotal)}
          </p>
          <details
            onToggle={(event) => setCalculatorOpen(event.currentTarget.open)}
          >
            <summary>Adjust quantity, specification or stock</summary>
            {calculatorOpen && (
              <SimpleMaterialCalculator
                item={item}
                disabled={false}
                onEdit={(delta) =>
                  update(applyQuickMaterialChanges(item, delta))
                }
                onPatch={(delta) =>
                  update(applyQuickMaterialChanges(item, delta))
                }
                onCalculate={(recipe) => {
                  const calculated = calculateMaterial(recipe);
                  update(
                    applyQuickMaterialChanges(item, {
                      calculation: recipe,
                      quantity: calculated.quantity,
                      unit: calculated.unit || item.unit,
                      quantityMethod:
                        calculated.quantity === null ? "Unknown" : "Calculated",
                      calculationBasis: calculated.formula,
                    }),
                  );
                }}
              />
            )}
          </details>
          {!!peers.length && (
            <div>
              <p>
                Compare possible duplicates before adding this item. Exclude the
                duplicate using its contract scope.
              </p>
              <ul>
                {peers.map((peer) => (
                  <li key={peer.id}>
                    {peer.description} ·{" "}
                    {peer.specification || "Specification to confirm"}
                    {" · "}
                    {peer.sourceDocumentName || "Drawing"}
                    {peer.page === null ? "" : " page " + peer.page}
                    <button
                      type="button"
                      onClick={() =>
                        apply(() =>
                          onChange({
                            takeoff: acknowledgeSeparate(quote, candidate, peer)
                              .takeoff,
                          }),
                        )
                      }
                    >
                      Confirm these are separate assemblies
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!!conflicts && (
            <label>
              <input
                type="checkbox"
                checked={!!item.conflictsVerified}
                onChange={(event) =>
                  update(
                    applyQuickMaterialChanges(item, {
                      conflictsVerified: event.target.checked,
                    }),
                  )
                }
              />
              I reconciled the conflicting evidence against the drawing and
              verified the revised specification and inputs.
            </label>
          )}
          {!!reasons.length && (
            <ul aria-label="Items to resolve">
              {reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          )}
          <label>
            <input
              type="checkbox"
              checked={confirmation === evidenceKey}
              disabled={reasons.length > 0}
              onChange={(event) =>
                setConfirmation(event.target.checked ? evidenceKey : undefined)
              }
            />
            I reviewed this drawing evidence, scope, quantities and costs.
          </label>
          <button
            type="button"
            className="button"
            disabled={reasons.length > 0 || confirmation !== evidenceKey}
            onClick={() =>
              apply(() => {
                const next = convertDrawingEstimate(
                  quote,
                  item,
                  catalogue,
                  productivity,
                );
                onChange({
                  takeoff: next.takeoff,
                  lines: next.lines,
                  estimateCrew: next.estimateCrew,
                  estimateInputs: next.estimateInputs,
                });
              })
            }
          >
            Approve and add estimate lines
          </button>
        </>
      )}
    </details>
  );
}
