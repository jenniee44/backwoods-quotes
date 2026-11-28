import type { AnalysisSuggestion } from "../shared/analysis";
import { calculators, calculateMaterial } from "../shared/materialCalculators";
import {
  drawingEstimate,
  estimateTakeoffItems,
  type SavedProductivity,
} from "./drawingEstimate";
import type { MaterialCatalogueEntry } from "./estimatingRates";
import { estimateFor, lineCost, linePrice, type Quote } from "./model";

const amount = (n?: number | null) =>
  n == null
    ? "To confirm"
    : n.toLocaleString("en-CA", { maximumFractionDigits: 4 });
const money = (n?: number | null) =>
  n == null
    ? "To confirm"
    : n.toLocaleString("en-CA", { style: "currency", currency: "CAD" });
type Report = NonNullable<Quote["analysisReports"]>[number];

function source(q: Quote, id: string, page: number | null, report?: Report) {
  const name =
    q.documents.find((doc) => doc.id === id)?.name ??
    report?.sourceDocuments?.find((doc) => doc.id === id)?.name ??
    "Drawing reference unavailable";
  return name + (page == null ? "" : " · Page " + page);
}

function Notes({ values }: { values: (string | undefined)[] }) {
  const notes = [...new Set(values.filter(Boolean))];
  return notes.length ? (
    <ul>
      {notes.map((note, index) => (
        <li key={index}>{note}</li>
      ))}
    </ul>
  ) : null;
}

function Observation({
  q,
  item,
  report,
}: {
  q: Quote;
  item: AnalysisSuggestion;
  report?: Report;
}) {
  return (
    <>
      <p>
        {source(q, item.documentId, item.page, report)}
        {item.sourceDetailView ? " · Detail view " + item.sourceDetailView : ""}
        {item.assemblyReference ? " · " + item.assemblyReference : ""}
      </p>
      {item.specification && <p>Specification: {item.specification}</p>}
      {item.location && <p>Location: {item.location}</p>}
      {item.quantity != null && (
        <p>
          Recorded quantity: {amount(item.quantity)} {item.unit}
          {item.quantityMethod ? " · " + item.quantityMethod : ""}
        </p>
      )}
      {!!item.assumptions?.length && (
        <div aria-label="Unresolved assumptions">
          <strong>Assumptions to verify</strong>
          <Notes values={item.assumptions} />
        </div>
      )}
      {!!item.warnings?.length && (
        <div aria-label="Warnings and conflicts">
          <strong>Warnings and conflicts</strong>
          <Notes values={item.warnings} />
        </div>
      )}
      <Notes
        values={[
          item.calculationBasis,
          item.notes,
          ...(item.sourceFacts ?? []),
        ]}
      />
      {!!item.drawingDimensions?.length && (
        <ul aria-label="Extracted written measurements">
          {item.drawingDimensions.map((d, index) => (
            <li key={index}>
              {d.written || "Unclear dimension"} · {d.role}
              {d.value == null ? "" : " · " + amount(d.value) + " " + d.unit}
              {" · "}
              {d.readable ? d.association : "Unreadable"}
              {d.assemblyRef ? " · " + d.assemblyRef : ""}
              {d.evidence && <p>{d.evidence}</p>}
            </li>
          ))}
        </ul>
      )}
      {!!item.materialInputs?.length && (
        <ul aria-label="Material calculation inputs">
          {item.materialInputs.map((field, index) => (
            <li key={index}>
              {field.field}: {amount(field.value)} {field.unit} ·{" "}
              {source(q, item.documentId, field.page, report)}
              {field.readable ? "" : " · Unreadable"}
              {field.evidence ? " · " + field.evidence : ""}
            </li>
          ))}
        </ul>
      )}
      {!!item.beamAssemblies?.length && (
        <ul aria-label="Individual beam evidence">
          {item.beamAssemblies.map((beam, index) => (
            <li key={index}>
              {beam.drawingLabel || beam.view || "Beam evidence"} ·{" "}
              {source(q, item.documentId, beam.page, report)}
              {beam.sheet ? " · " + beam.sheet : ""} ·{" "}
              {beam.specification || "Specification to confirm"} · {beam.scope}
              <Notes
                values={[
                  beam.evidence,
                  ...beam.dimensions.map((d) =>
                    [d.written, d.role, d.association, d.evidence]
                      .filter(Boolean)
                      .join(" · "),
                  ),
                ]}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function ReportEvidence({
  q,
  report,
  documentId,
}: {
  q: Quote;
  report: Report;
  documentId?: string;
}) {
  const sections = [
    ["Measurements and dimensions", report.dimensions],
    ["Saved source observations", report.sourceObservations],
    ["Repeated drawing evidence", report.duplicateEvidence],
  ] as const;
  return (
    <>
      {!documentId && (
        <Notes
          values={[
            ...(report.summary?.majorScope ?? []),
            ...(report.summary?.readableSpecifications ?? []),
            ...(report.summary?.majorUnknowns ?? []),
            ...(report.summary?.siteVerification ?? []),
            ...(report.summary?.observations ?? []),
            ...report.assumptions,
            ...report.warnings,
          ]}
        />
      )}
      {sections.map(([title, list]) => {
        const items =
          list?.filter(
            (item) => !documentId || item.documentId === documentId,
          ) ?? [];
        return (
          items.length > 0 && (
            <section key={title} aria-label={title}>
              <h4>{title}</h4>
              {items.map((item, index) => (
                <details key={index}>
                  <summary>{item.description}</summary>
                  <Observation {...{ q, item, report }} />
                </details>
              ))}
            </section>
          )
        );
      })}
      <Notes
        values={(report.dimensionDecisions ?? [])
          .filter((d) => !documentId || d.documentId === documentId)
          .map((d) =>
            [
              d.written,
              source(q, d.documentId, d.page, report),
              d.assemblyRef,
              d.field,
              d.status,
              d.reason,
            ]
              .filter(Boolean)
              .join(" · "),
          )}
      />
    </>
  );
}

function linkedReports(q: Quote, quotes: Quote[]) {
  const links = new Map<
    string,
    { donor: Quote; report: Report; documentId: string }
  >();
  for (const target of q.takeoff) {
    const key = target.analysisSourceKey?.match(/^recovered:([^:]+):(.+)$/);
    const attachment = q.documents.find((doc) => doc.id === target.documentId);
    if (!key || attachment?.type !== "application/pdf") continue;
    const donor = quotes.find((item) => item.id === key[1]);
    const original = donor?.takeoff.find((item) => item.id === key[2]);
    const files =
      donor?.documents.filter((doc) => doc.id === original?.documentId) ?? [];
    const matches = q.documents.filter(
      (doc) => doc.type === attachment.type && doc.data === attachment.data,
    );
    if (
      !donor ||
      !original ||
      files.length !== 1 ||
      matches.length !== 1 ||
      files[0].type !== attachment.type ||
      files[0].data !== attachment.data
    )
      continue;
    for (const report of donor.analysisReports ?? []) {
      if (
        original.analysisId
          ? report.id !== original.analysisId
          : !report.sourceDocuments?.some(
              (doc) => doc.id === original.documentId,
            )
      )
        continue;
      links.set(JSON.stringify([donor.id, report.id, original.documentId]), {
        donor,
        report,
        documentId: original.documentId,
      });
    }
  }
  return [...links.entries()];
}

export default function DrawingAnalysis({
  quote,
  quotes,
  catalogue,
  productivity,
}: {
  quote: Quote;
  quotes: Quote[];
  catalogue: MaterialCatalogueEntry[];
  productivity: SavedProductivity[];
}) {
  const reports = quote.analysisReports ?? [];
  const donors = linkedReports(quote, quotes);
  if (!reports.length && !quote.takeoff.length) return null;
  const historical = quote.status !== "Draft" || !!quote.job;
  const items = estimateTakeoffItems(quote);
  const estimate = estimateFor(quote);
  const labour = estimate.lines.filter((line) => line.kind === "Labour");
  return (
    <section
      className="info"
      aria-label="Drawing Analysis"
      id="drawing-analysis"
    >
      <h3>Drawing Analysis</h3>
      <p>
        Saved drawing evidence, purchasing calculations and internal estimate
        costs.
      </p>
      {reports.map((report) => (
        <details key={report.id}>
          <summary>
            Saved analysis · {new Date(report.createdAt).toLocaleDateString()}
          </summary>
          <ReportEvidence q={quote} report={report} />
        </details>
      ))}
      {donors.map(([key, { donor, report, documentId }]) => (
        <details key={key}>
          <summary>
            Matching saved drawing evidence · {donor.number} ·{" "}
            {new Date(report.createdAt).toLocaleDateString()}
          </summary>
          <ReportEvidence q={donor} report={report} documentId={documentId} />
        </details>
      ))}
      {!!labour.length && (
        <details>
          <summary>Saved quote labour lines</summary>
          <ul>
            {labour.map((line) => (
              <li key={line.id}>
                {line.description} · {amount(line.quantity)} {line.unit}
                {" · Internal cost "}
                {money(lineCost(line, estimate.pricing))}
                {" · Customer price "}
                {money(linePrice(line, estimate.pricing))}
                {line.materialNotes && <p>{line.materialNotes}</p>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {items.map((item) => {
        const { input, result, reasons, proposal, groups } = drawingEstimate(
          quote,
          item,
          catalogue,
          productivity,
        );
        const calculated =
          item.calculation && calculateMaterial(item.calculation, false);
        const lines = estimate.lines.filter(
          (line) =>
            line.takeoffId === item.id || line.id === item.convertedLineId,
        );
        const pricing =
          !historical &&
          item.origin === "ai" &&
          item.destination !== "Informational" &&
          item.status !== "Rejected" &&
          !lines.length;
        return (
          <details key={item.id}>
            <summary>
              {item.description} · {item.status}
            </summary>
            {item.status === "Approved" && item.reviewAcknowledged && (
              <p>Contractor-approved takeoff</p>
            )}
            {item.calculation?.verified && (
              <p>Calculator inputs marked verified</p>
            )}
            <Observation q={quote} item={item} />
            {item.identitySource && (
              <details>
                <summary>Original evidence before material review</summary>
                <Observation q={quote} item={item.identitySource} />
              </details>
            )}
            <p>
              Calculated quantity for review: {amount(proposal.quantity)}{" "}
              {proposal.unit}
            </p>
            <p>
              Purchasing requirement:{" "}
              {amount(calculated?.quantity ?? proposal.purchase)}{" "}
              {calculated?.unit || proposal.purchaseUnit}
            </p>
            <Notes
              values={[
                proposal.formula,
                calculated?.formula,
                ...proposal.sources,
                ...(calculated?.steps ?? []),
              ]}
            />
            {item.calculation && (
              <details>
                <summary>Individual cuts, stock and calculator inputs</summary>
                <ul>
                  {Object.entries(item.calculation.inputs).map(
                    ([field, value]) => (
                      <li key={field}>
                        {calculators
                          .find(
                            (definition) =>
                              definition.kind === item.calculation?.kind,
                          )
                          ?.fields.find((input) => input.key === field)
                          ?.label ?? field}
                        : {amount(value)}
                        {item.calculation?.inputSources?.[field]
                          ? " · " + item.calculation.inputSources[field]
                          : ""}
                      </li>
                    ),
                  )}
                </ul>
              </details>
            )}
            {!!groups.length && (
              <ul>
                {groups.map((group) => (
                  <li key={group.key}>
                    {group.quantity} boards · {group.description}
                    {pricing
                      ? " · " + money(group.unitCost) + " per board"
                      : ""}
                  </li>
                ))}
              </ul>
            )}
            {pricing && (
              <>
                <p>
                  Proposed material cost: {money(result.materialCost)}
                  {input.materialUnitCost == null
                    ? ""
                    : " · " +
                      money(input.materialUnitCost) +
                      " per " +
                      input.unit}
                </p>
                {(input.workType === "supply-install" ||
                  input.workType === "labour-only") && (
                  <p>
                    Estimated labour: {amount(result.labourHours)} hours ·{" "}
                    {amount(input.labourQuantity)} {input.labourUnit}
                    {" × "}
                    {amount(input.labourHoursPerUnit)} hours per installed unit
                    · {amount(result.estimatedWorkDays)} crew days
                    {" · Internal labour cost: "}
                    {money(result.labourCost)}
                  </p>
                )}
              </>
            )}
            {!!lines.length && (
              <ul aria-label="Linked estimate lines">
                {lines.map((line) => (
                  <li key={line.id}>
                    {line.description} · {amount(line.quantity)} {line.unit} ·{" "}
                    {"Internal cost "}
                    {money(lineCost(line, estimate.pricing))}
                    {" · Customer price "}
                    {money(linePrice(line, estimate.pricing))}
                    {line.materialNotes && <p>{line.materialNotes}</p>}
                  </li>
                ))}
              </ul>
            )}
            <Notes
              values={[
                ...proposal.missing,
                ...(pricing ? reasons : []),
                ...(calculated?.missing ?? []),
              ]}
            />
          </details>
        );
      })}
    </section>
  );
}
