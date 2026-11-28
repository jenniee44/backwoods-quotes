import type { Quote, TakeoffItem } from "./model";

const name = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();

function documentedQuantity(item: TakeoffItem) {
  return !item.calculation &&
    item.page !== null &&
    item.notes.trim() &&
    (item.quantityMethod === "Written" || item.quantityMethod === "Counted") &&
    typeof item.quantity === "number" &&
    Number.isFinite(item.quantity) &&
    item.quantity > 0
    ? item.quantity
    : null;
}

function structured(item: TakeoffItem) {
  return !!(
    item.specification ||
    item.materialInputs?.length ||
    item.drawingDimensions?.length ||
    item.beamAssemblies?.length ||
    item.sourceFacts?.length ||
    item.calculation ||
    documentedQuantity(item) !== null
  );
}

export function matchingDrawingObservations(target: Quote, source: Quote) {
  if (target.status !== "Draft" || target.job || target.id === source.id)
    throw new Error("Recovery requires a separate editable draft.");
  const results: {
    item: TakeoffItem;
    document: Quote["documents"][number];
    key: string;
    analysisDate?: string;
    existing?: TakeoffItem;
  }[] = [];
  const seen = [...target.takeoff];
  for (const item of source.takeoff) {
    if (item.origin !== "ai" || item.status === "Rejected") continue;
    const originals = source.documents.filter(
      (doc) => doc.id === item.documentId,
    );
    if (
      originals.length !== 1 ||
      originals[0].type !== "application/pdf" ||
      !originals[0].data
    )
      continue;
    const matches = target.documents.filter(
      (doc) => doc.type === originals[0].type && doc.data === originals[0].data,
    );
    if (matches.length !== 1) continue;
    const document = matches[0];
    if (target.documents.filter((doc) => doc.id === document.id).length !== 1)
      continue;
    const key = "recovered:" + source.id + ":" + item.id;
    const sameObservation = (old: TakeoffItem) =>
      old.documentId === document.id &&
      old.page === item.page &&
      name(old.description) === name(item.description);
    const existing = structured(item)
      ? seen.find(
          (old) =>
            old.analysisSourceKey === key &&
            sameObservation(old) &&
            old.status === "Proposed" &&
            old.quantity === null &&
            !old.convertedLineId &&
            !target.lines.some((line) => line.takeoffId === old.id) &&
            !old.reviewAcknowledged &&
            !old.scopeVerified &&
            !old.scopeOverride &&
            !old.calculationBasis &&
            !target.estimateInputs?.[old.id] &&
            !structured(old),
        )
      : undefined;
    if (
      seen.some(
        (old) =>
          old !== existing &&
          (old.analysisSourceKey === key || sameObservation(old)),
      )
    )
      continue;
    const reports = (source.analysisReports ?? []).filter((report) =>
      item.analysisId
        ? report.id === item.analysisId
        : report.sourceDocuments?.some((doc) => doc.id === item.documentId),
    );
    results.push({
      item,
      document,
      key,
      existing,
      analysisDate: reports.length === 1 ? reports[0].createdAt : undefined,
    });
    seen.push({ ...item, documentId: document.id, analysisSourceKey: key });
  }
  return results;
}

/** Recover unapproved drawing proposals while keeping source quotes and prices intact. */
export function recoverDrawingEvidence(target: Quote, source: Quote): Quote {
  const updated = new Map(target.takeoff.map((item) => [item.id, item]));
  for (const { item, document, key, existing } of matchingDrawingObservations(
    target,
    source,
  )) {
    const quantity = documentedQuantity(item);
    const recovered: TakeoffItem = {
      id: existing?.id ?? crypto.randomUUID(),
      description: item.description,
      quantity,
      quantityMethod: quantity === null ? "Unknown" : item.quantityMethod,
      unit: item.unit,
      documentId: document.id,
      sourceDocumentName: document.name,
      page: item.page,
      notes:
        (existing?.notes ?? item.notes + "\nRecovered from " + source.number) +
        "\nDrawing evidence from " +
        source.number +
        ". Revalidate against the exact matching drawing before approval.",
      status: "Proposed",
      confidence: item.confidence,
      origin: "ai",
      analysisSourceKey: key,
      classification: "Contractor input required",
      assumptions: item.assumptions,
      warnings: [
        ...(item.warnings ?? []),
        "Recovered evidence requires revalidation.",
      ],
      specification: item.specification,
      materialInputs: item.materialInputs,
      drawingDimensions: item.drawingDimensions,
      sourceFacts: item.sourceFacts,
      beamAssemblies: item.beamAssemblies,
      assemblyReference: item.assemblyReference,
      location: item.location,
      supportBasis: item.supportBasis,
      subcontractorBasis: item.subcontractorBasis,
      category: item.category,
      destination: item.destination,
      itemRole: item.itemRole,
      workScope: item.originalScope?.workScope ? undefined : item.workScope,
      alternativeGroup: item.alternativeGroup,
      alternativeOption: item.alternativeOption,
      calculation: item.calculation
        ? {
            ...item.calculation,
            verified: false,
            supportReviews: undefined,
            geometryConfirmed:
              item.calculation.geometryConfirmed === undefined
                ? undefined
                : false,
            inputs: Object.fromEntries(
              Object.entries(item.calculation.inputs).filter(
                ([field]) => !/^layout\d*$/.test(field),
              ),
            ),
          }
        : undefined,
      scopeVerified: false,
      reviewAcknowledged: false,
    };
    updated.set(recovered.id, recovered);
  }
  const takeoff = [...updated.values()];
  return takeoff.some((item, i) => target.takeoff[i] !== item)
    ? { ...target, takeoff }
    : target;
}
