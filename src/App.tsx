import DrawingAnalysis from "./DrawingAnalysis";
import { removeQuoteImages } from "./analysisImageArchive";
import { hydrateDurableStore, writeDurableStore } from "./durableStore";
import { useState, useEffect, useRef } from "react";
import CustomerScopeEditor from "./CustomerScopeEditor";
import CustomerQuote from "./CustomerQuote";
import NumberInput from "./NumberInput";
import LineEditor from "./LineEditor";
import { MaterialCatalogueEditor } from "./EstimatingRateEditors";
import QuoteDetailsEditor from "./QuoteDetailsEditor";
import DrawingEstimate from "./DrawingEstimatePanel";
import { savedProductivity } from "./drawingEstimate";
import DrawingRecovery from "./DrawingRecovery";
import { matchingDrawingObservations, recoverDrawingEvidence } from "./recoverDrawingEvidence";
import PlansTakeoff, { type PdfOrientations } from "./PlansTakeoff";
import QuoteReview from "./QuoteReview";
import { generatePreliminaryBudget, preliminaryBudgetAlreadyExists } from "./preliminaryBudget";
import { buildMaterialEvidence } from "./materialEvidenceSummary";
import { scanAttachedPdfTextWithReport } from "./localPdfMaterialScan";
import { scanPdfImagesForMaterials } from "./pdfVisualMaterialScan";
import { cowanTrial, cowanBeamLinearFeet, isCowanOriginalPlanTrial, cowanTrialPileLine, hasCowanTrialPiles, applyCowanTrialPiles } from "./cowanTrial";
import { cowanLayout, cowanQuantityScenario } from "./cowanQuantityScenario";
import {
  TreePine,
  Plus,
  ArrowUpRight,
  ArrowLeft,
  Settings,
  LayoutDashboard,
  FileText,
  BriefcaseBusiness,
  Check,
  Trash2,
  Copy,
  Printer,
  Camera,
  X,
  Menu,
} from "lucide-react";
import {
  deleteQuote,
  quoteNumberHighWater,
  calculate,
  companyDefaults,
  paymentError,
  estimateFor,
  applyTemplate,
  templateApplied,
  constructionTemplates,
  expiryFor,
  markSent,
  categories,
  convert,
  duplicate,
  id,
  jobTotals,
  load,
  migrate,
  money,
  newQuote,
  persist,
  seed,
  templates,
  validate,
} from "./model";
import type { Quote, Role, Store, Pricing, Kind, Actual } from "./model";

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}
const priceLabels: Record<keyof Pricing, string> = {
  materialMarkup: "Material markup (%)",
  labourRate: "Customer labour rate ($/hour)",
  overhead: "General overhead & profit adjustment (%)",
  contingency: "Contingency (%)",
  hst: "HST (%)",
  internalLabourCost: "Internal labour cost ($/hour)",
  otherMarkup: "Other Costs / subcontractor markup (%)",
  targetMargin: "Target minimum gross margin (%)",
  validityDays: "Default quote validity (days)",
};
function PricingFields({
  value,
  onChange,
  disabled = false,
  company = false,
}: {
  value: Pricing;
  onChange: (p: Pricing) => void;
  company?: boolean;
  disabled?: boolean;
}) {
  const fields = (keys: (keyof Pricing)[]) => (
    <div className="fields">
      {keys.map((k) => (
        <Field key={k} label={priceLabels[k]}>
          <NumberInput
            step="1"
            value={value[k]}
            disabled={disabled}
            onChange={(n) => onChange({ ...value, [k]: n })}
          />
        </Field>
      ))}
    </div>
  );
  const normal = [
    "labourRate",
    "materialMarkup",
    "otherMarkup",
    "overhead",
    "contingency",
    "hst",
    "targetMargin",
  ] as (keyof Pricing)[];
  return (
    <>
      {fields(
        company ? (Object.keys(priceLabels) as (keyof Pricing)[]) : normal,
      )}
      <p className="muted">
        Material and subcontractor markup apply to their own internal line
        costs. General overhead &amp; profit adjustment and contingency each
        apply independently to the sum of line selling prices, not to each
        other. HST applies to the resulting subtotal. Target margin is advisory.
      </p>
      {!company && (
        <details className="advanced-pricing">
          <summary>Advanced pricing</summary>
          {fields(["internalLabourCost", "validityDays"])}
        </details>
      )}
    </>
  );
}

function Stat({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note: string;
}) {
  return (
    <div className="stat">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </div>
  );
}

export default function App() {
  // View-only state; never written to quote storage or customer documents.
  const [pdfOrientations, setPdfOrientations] = useState<PdfOrientations>({});
  const [selectedTemplate, setSelectedTemplate] = useState("");
  const [initial] = useState(() => {
    try {
      return { store: load(), error: "" };
    } catch (e) {
      return {
        store: seed(),
        error: `Could not read saved data: ${(e as Error).message}. Your stored data has not been overwritten. Reload after restoring your browser data.`,
      };
    }
  });
  const [store, setStore] = useState<Store>(initial.store),
    [error, setError] = useState(initial.error),
    [notice, setNotice] = useState(""),
    [saveState, setSaveState] = useState("Loading…");
  const [role, setRole] = useState<Role>("Admin/Owner"),
    [page, setPage] = useState("Overview"),
    [filter, setFilter] = useState("All"),
    [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Quote | null>(null),
    [preview, setPreview] = useState<Quote | null>(null),
    [tab, setTab] = useState("Customer & job"),
    [mobileMenu, setMobileMenu] = useState(false),
    [reviewing, setReviewing] = useState(false),
    [quoteDefaults, setQuoteDefaults] = useState(store.quoteDefaults);
  const [advancedEditor, setAdvancedEditor] = useState(false);
  const [scanningPdf, setScanningPdf] = useState(false);
  const [pdfScanFeedback, setPdfScanFeedback] = useState("");
  const [visualScanBusy, setVisualScanBusy] = useState(false);
  const [visualScanFeedback, setVisualScanFeedback] = useState("");
  const [visualOcrPreview, setVisualOcrPreview] = useState("");
  const [company, setCompany] = useState(store.company ?? companyDefaults);
  const [settings, setSettings] = useState(store.settings),
    [actual, setActual] = useState<Actual>({
      id: id(),
      description: "",
      category: "Labour",
      quantity: 1,
      cost: 0,
    });
  const [durableReady, setDurableReady] = useState(false);
  const [durableError, setDurableError] = useState("");
  const [startupError, setStartupError] = useState(initial.error);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const hydrated = await hydrateDurableStore(() => {
          if (initial.error) throw new Error(initial.error);
          return initial.store;
        });
        if (cancelled) return;
        storeRef.current = hydrated;
        setStore(hydrated);
        setCompany(hydrated.company ?? companyDefaults);
        setSettings(hydrated.settings);
        setQuoteDefaults(hydrated.quoteDefaults);
        setStartupError("");
        setError("");
        setDurableReady(true);
        setSaveState("Saved");
      } catch (e) {
        if (!cancelled) setDurableError(`Durable storage unavailable: ${(e as Error).message}. No existing quotes were changed.`);
      }
    })();
    return () => { cancelled = true; };
  }, []);
  function exportUnsavedQuote() {
    if (!editing) return;
    // Emergency export is intentionally independent of localStorage: a full
    // storage quota must never prevent the user from recovering editor changes.
    const payload = {
      format: "backwoods-unsaved-quote-recovery",
      version: 1,
      exportedAt: new Date().toISOString(),
      quote: editing,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `backwoods-unsaved-quote-${editing.number || "draft"}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function saveStore(next: Store, expected: Store = store): Promise<boolean> {
    next = { ...next, lastQuoteNumber: quoteNumberHighWater(next) };
    if (startupError || !durableReady || durableError) {
      setError(durableError || "Durable storage is not ready. No changes were saved.");
      return false;
    }
    try {
      // Serialize writes so autosaves cannot finish out of order.
      const write = saveQueue.current.catch(() => {}).then(() => writeDurableStore(next, expected));
      saveQueue.current = write;
      await write;
      storeRef.current = next;
      setStore(next);
      setError("");
      return true;
    } catch (e) {
      setError(`Save failed in durable storage: ${(e as Error).message}. Download a recovery copy before leaving.`);
      return false;
    }
  }
  async function saveQuote(q: Quote, close = false, silent = false): Promise<boolean> {
    setSaveState("Saving…");
    const problem = validate(q);
    if (problem) {
      setError(problem);
      setSaveState("Save failed");
      return false;
    }
    const base = storeRef.current;
    const storedJob = base.jobs?.find((x) => x.id === q.id);
    const stored = base.quotes.find((x) => x.id === q.id) ?? storedJob;
    if (
      stored &&
      stored.status !== "Draft" &&
      JSON.stringify({
        lines: q.lines,
        pricing: q.pricing,
        customer: q.customer,
        name: q.name,
        description: q.description,
        terms: q.terms,
        details: q.details,
        customerScopes: q.customerScopes,
        company: q.company,
        date: q.date,
        expiry: q.expiry,
      }) !==
        JSON.stringify({
          lines: stored.lines,
          pricing: stored.pricing,
          customer: stored.customer,
          name: stored.name,
          description: stored.description,
          terms: stored.terms,
          details: stored.details,
          customerScopes: stored.customerScopes,
          company: stored.company,
          date: stored.date,
          expiry: stored.expiry,
        })
    ) {
      setError(
        "This historical quote is locked. Duplicate it to revise the estimate.",
      );
      setSaveState("Save failed");
      return false;
    }
    const exists = !!stored;
    if (
      await saveStore({
        ...base,
        ...(storedJob
          ? { jobs: base.jobs!.map((x) => (x.id === q.id ? q : x)) }
          : {}),
        quotes: storedJob
          ? base.quotes
          : exists
            ? base.quotes.map((x) => (x.id === q.id ? q : x))
            : [q, ...base.quotes],
      }, base)
    ) {
      setSaveState("Saved");
      if (!silent) setNotice("Saved on this device");
      if (close) setEditing(null);
      // Autosave must not replace newer editor state (e.g. a just-read upload).
      else if (!silent) setEditing(q);
      return true;
    }
    setSaveState("Save failed");
    return false;
  }
  const storeRef = useRef(store);
  storeRef.current = store;
  useEffect(() => {
    if (
      !editing ||
      startupError ||
      JSON.stringify(editing) ===
        JSON.stringify(
          [...storeRef.current.quotes, ...(storeRef.current.jobs ?? [])].find(
            (q) => q.id === editing.id,
          ),
        )
    )
      return;
    setSaveState("Saving…");
    const timer = setTimeout(() => { void saveQuote(editing, false, true); }, 600);
    return () => clearTimeout(timer);
  }, [editing, startupError]);
  function navigate(p: string, f = "All") {
    if (
      editing &&
      JSON.stringify(editing) !==
        JSON.stringify(
          [...store.quotes, ...(store.jobs ?? [])].find(
            (q) => q.id === editing.id,
          ),
        ) &&
      !confirm("Leave the quote editor? Unsaved changes will be lost.")
    )
      return;
    setEditing(null);
    setReviewing(false);
    setPreview(null);
    setPage(p);
    setFilter(f);
    setMobileMenu(false);
    setError(startupError);
  }
  async function removeQuote() {
    if (!editing || !store.quotes.some((q) => q.id === editing.id)) return;
    if (startupError || !durableReady || durableError) {
      setError("Durable storage must be ready before deletion.");
      return;
    }
    const target = store.quotes.find((q) => q.id === editing.id)!;
    if (
      !confirm(
        `Delete quote ${target.number} — ${target.customer.name || "Customer not added"} / ${target.name || "Untitled project"}?\n\nThis removes the quote from the active workspace. Retained migration copies and exported backups may still contain it.${target.job ? "\n\nThe existing job, original estimate and actual costs will be preserved separately." : ""}`,
      )
    )
      return;
    try {
      const base = storeRef.current;
      const next = deleteQuote(base, target.id);
      if (!(await saveStore(next, base))) return;
      void removeQuoteImages(target.id).then((ok) => {
        if (!ok)
          setNotice(
            "Quote removed from the active workspace. Browser storage did not confirm analysis-image cleanup.",
          );
      });
      setEditing(null);
      setPreview(null);
      setReviewing(false);
      setPdfOrientations((previous) => {
        const next = { ...previous };
        for (const document of target.documents) delete next[document.id];
        return next;
      });
      setPage("Quotes");
      setFilter("All");
      setSearch("");
      setError("");
      setNotice(
        `Quote ${target.number} removed from the active workspace.${target.job ? " Its job was preserved in Jobs." : ""}`,
      );
    } catch {
      setError(
        "Could not delete the quote. Check browser storage and backup data, then try again.",
      );
    }
  }
  function create() {
    setEditing(
      newQuote(
        store.settings,
        store.quotes,
        store.quoteDefaults,
        store.company ?? companyDefaults,
        quoteNumberHighWater(store),
      ),
    );
    setTab("Customer & job");
    setSelectedTemplate("");
    setNotice("");
    setError(startupError);
  }
  const active = store.quotes.filter(
    (q) => q.status === "Draft" || q.status === "Sent",
  );
  const accepted = [...store.quotes, ...(store.jobs ?? [])].filter(
    (q) => q.status === "Accepted",
  );
  const listed = (
    page === "Jobs" ? [...store.quotes, ...(store.jobs ?? [])] : store.quotes
  ).filter(
    (q) =>
      (filter === "All" || q.status === filter) &&
      `${q.name} ${q.customer.name} ${q.number}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const current = editing;
  const retainedJob =
    !!current && !!store.jobs?.some((job) => job.id === current.id);
  const locked =
    !!current &&
    (!!current.job ||
      current.status === "Sent" ||
      current.status === "Accepted" ||
      current.status === "Completed");
  const totals = current ? calculate(estimateFor(current)) : null;
  function patch(p: Partial<Quote>) {
    if (current)
      setEditing((previous) =>
        previous?.id === current.id ? { ...previous, ...p } : previous,
      );
    setNotice("");
  }
  async function photos(files: FileList | null) {
    if (!files || !current) return;
    try {
      if (current.photos.length + files.length > 8)
        throw new Error("Keep up to 8 photos per quote.");
      const images = await Promise.all(
        Array.from(files).map(
          (file) =>
            new Promise<string>((resolve, reject) => {
              if (
                !["image/jpeg", "image/png", "image/webp"].includes(
                  file.type,
                ) ||
                file.size > 700000
              ) {
                reject(
                  new Error(
                    "Use JPEG, PNG or WebP photos smaller than 700 KB.",
                  ),
                );
                return;
              }
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result));
              reader.onerror = () => reject(new Error("Unable to read photo."));
              reader.readAsDataURL(file);
            }),
        ),
      );
      patch({ photos: [...current.photos, ...images] });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function addActual() {
    if (!current?.job) return;
    if (
      !actual.description.trim() ||
      ![actual.quantity, actual.cost].every((n) => Number.isFinite(n) && n >= 0)
    ) {
      setError(
        "Enter an actual cost description and non-negative hours/quantity and unit cost.",
      );
      return;
    }
    const q = {
      ...current,
      job: {
        ...current.job,
        actuals: [...current.job.actuals, { ...actual, id: id() }],
      },
    };
    if (await saveQuote(q))
      setActual({
        id: id(),
        description: "",
        category: "Labour",
        quantity: 1,
        cost: 0,
      });
  }
  const nav = [
    { name: "Overview", icon: LayoutDashboard },
    { name: "Quotes", icon: FileText },
    { name: "Jobs", icon: BriefcaseBusiness },
    { name: "Settings", icon: Settings },
  ];
  if (!durableReady) return <main className="panel" role="status">{durableError || "Loading saved Backwoods projects…"}</main>;
  return (
    <>
      <div className={`shell ${preview ? "printing" : ""}`}>
        <aside className={mobileMenu ? "sidebar open" : "sidebar"}>
          <a
            href="#"
            className="brand"
            onClick={(e) => {
              e.preventDefault();
              navigate("Overview");
            }}
          >
            <div className="brand-mark">
              <TreePine size={26} />
            </div>
            <div>
              BACKWOODS<small>QUOTES & JOBS</small>
            </div>
          </a>
          <div className="workspace-label">YOUR WORKSPACE</div>
          <nav>
            {nav
              .filter((n) => n.name !== "Settings" || role === "Admin/Owner")
              .map((n) => (
                <button
                  key={n.name}
                  className={page === n.name ? "nav-item selected" : "nav-item"}
                  onClick={() =>
                    navigate(n.name, n.name === "Jobs" ? "Accepted" : "All")
                  }
                >
                  <n.icon size={19} />
                  {n.name}
                  {n.name === "Quotes" && <span>{active.length}</span>}
                </button>
              ))}
          </nav>
          <div className="sidebar-bottom">
            <div className="local-pill">
              <span /> Local development
            </div>
            <p>
              Fictional sample data.
              <br />
              Changes stay in this browser.
            </p>
            <label className="role-picker">
              Development role
              <select
                aria-label="Development role"
                value={role}
                onChange={(e) => {
                  const r = e.target.value as Role;
                  setRole(r);
                  if (r === "Estimator" && page === "Settings")
                    navigate("Overview");
                }}
              >
                <option>Admin/Owner</option>
                <option>Estimator</option>
              </select>
            </label>
            <div className="profile">
              <div className="avatar">BW</div>
              <div>
                Backwoods team<small>{role}</small>
              </div>
            </div>
          </div>
        </aside>
        <div className="content">
          <header className="topbar">
            <button
              className="icon mobile-toggle"
              aria-label="Toggle navigation"
              onClick={() => setMobileMenu(!mobileMenu)}
            >
              <Menu />
            </button>
            <span>Backwoods Building & Maintenance</span>
            <span className="top-tag">ESTIMATING WORKSPACE</span>
          </header>
          <main>
            {!durableReady && !durableError && <div className="notice">Loading durable quote storage…</div>}
            {durableError && <div className="alert" role="alert">{durableError}</div>}
            {error && (
              <div className="alert" role="alert">
                {error}
                <button
                  className="icon"
                  onClick={() => setError("")}
                  aria-label="Dismiss error"
                >
                  <X size={16} />
                </button>
              </div>
            )}
            {notice && (
              <div className="notice" role="status">
                <Check size={16} />
                {notice}
              </div>
            )}
            {current ? (
              <>
                <div className="page-heading">
                  <div>
                    <button className="back" onClick={() => navigate(page)}>
                      <ArrowLeft size={16} /> Back to workspace
                    </button>
                    <div className="eyebrow">
                      {current.number}{" "}
                      <span className={`badge ${current.status.toLowerCase()}`}>
                        {current.status}
                      </span>
                    </div>
                    <h1>{current.name || "New quote"}</h1>
                    <div
                      className={`save-indicator ${saveState === "Save failed" ? "failed" : ""}`}
                      role="status"
                    >
                      {saveState === "Saved"
                        ? "Saved on this device"
                        : saveState === "Save failed"
                          ? "NOT SAVED — export recovery copy below"
                          : saveState}
                    </div>
                    {saveState === "Save failed" && (
                      <div className="alert" role="alert">
                        This quote has not been saved. Download an emergency
                        recovery copy before closing this tab. The download
                        includes the current quote, attachments and analysis.
                        <button className="button secondary" type="button" onClick={exportUnsavedQuote}>
                          Download unsaved quote recovery
                        </button>
                      </div>
                    )}
                    {retainedJob && (
                      <p className="tiny">
                        The source quote was deleted. This separate job retains
                        its original estimate and actual costs.
                      </p>
                    )}
                    <p>
                      {locked
                        ? "Original estimate is locked. Record job actuals separately."
                        : "A clear scope. A confident price."}
                    </p>
                  </div>
                  <div className="heading-actions">
                    <button
                      className="button secondary"
                      onClick={async () => {
                        if (await saveQuote(current)) setPreview(current);
                      }}
                    >
                      <Printer size={17} /> Customer quote
                    </button>
                    <button
                      className="button"
                      onClick={() => { void saveQuote(current); } }
                    >
                      <Check size={17} />{" "}
                      {retainedJob ? "Save job" : "Save quote"}
                    </button>
                  </div>
                </div>
                {!current.job && !advancedEditor && (
                  <section className="panel" aria-label="Simple quote workflow" style={{ marginBottom: 12 }}>
                    <h2>Build your quote in four steps</h2>
                    <p className="muted">
                      Upload the drawing, analyze it once, check the estimate and create the quote.
                      Unverified measurements and prices remain clearly marked; nothing is approved automatically.
                    </p>
                    <div className="tabs">
                      {[
                        { name: "1. Project", target: "Customer & job" },
                        { name: "2. Plans & AI", target: "Plans & Takeoff" },
                        { name: "3. Review estimate", target: "Simple review" },
                      ].map((step) => (
                        <button
                          key={step.name}
                          type="button"
                          className={tab === step.target ? "active" : ""}
                          onClick={() => setTab(step.target)}
                        >
                          {step.name}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setPreview(current)}
                        disabled={!current.customer.name.trim() || !current.name.trim()}
                      >
                        4. Customer quote
                      </button>
                    </div>
                    <button className="button secondary" type="button" onClick={() => setAdvancedEditor(true)}>
                      Show advanced tools
                    </button>
                  </section>
                )}
                {(advancedEditor || !!current.job) && (
                <div className="tabs">
                  {[
                    "Customer & job",
                    "Labour",
                    "Materials",
                    "Subcontractors & Other Costs",
                    "Pricing",
                    "Plans & Takeoff",
                    ...(current.job ? ["Job actuals"] : []),
                  ].map((t) => (
                    <button
                      key={t}
                      className={tab === t ? "active" : ""}
                      onClick={() => setTab(t)}
                    >
                      {t}
                    </button>
                  ))}
                  <button
                    className="totals-shortcut"
                    onClick={() =>
                      document
                        .getElementById("quote-private-summary")
                        ?.scrollIntoView({ behavior: "smooth", block: "start" })
                    }
                  >
                    Private totals · {money(totals!.total)}
                  </button>
                </div>
                )}
                                {(advancedEditor || !!current.job) && (
                  <button type="button" className="button secondary" onClick={() => { setAdvancedEditor(false); setTab("Simple review"); }}>
                    Use simple workflow
                  </button>
                )}
                
                <div className="builder">
                  <section className="panel editor">
                    <div className="section-heading">
                      <h2>{tab}</h2>
                      {locked && <span className="badge">Estimate locked</span>}
                    </div>
                    {tab === "Customer & job" && (
                      <>
                        <fieldset disabled={locked}>
                          <div className="fields">
                            <Field label="Customer name *">
                              <input
                                value={current.customer.name}
                                onChange={(e) =>
                                  patch({
                                    customer: {
                                      ...current.customer,
                                      name: e.target.value,
                                    },
                                  })
                                }
                              />
                            </Field>
                            <Field label="Job name *">
                              <input
                                value={current.name}
                                onChange={(e) =>
                                  patch({ name: e.target.value })
                                }
                              />
                            </Field>
                            <Field label="Phone">
                              <input
                                type="tel"
                                value={current.customer.phone}
                                onChange={(e) =>
                                  patch({
                                    customer: {
                                      ...current.customer,
                                      phone: e.target.value,
                                    },
                                  })
                                }
                              />
                            </Field>
                            <Field label="Email">
                              <input
                                type="email"
                                value={current.customer.email}
                                onChange={(e) =>
                                  patch({
                                    customer: {
                                      ...current.customer,
                                      email: e.target.value,
                                    },
                                  })
                                }
                              />
                            </Field>
                          </div>
                          <Field label="Customer mailing address (optional)">
                            <input
                              value={current.customer.mailingAddress ?? ""}
                              onChange={(e) =>
                                patch({
                                  customer: {
                                    ...current.customer,
                                    mailingAddress: e.target.value,
                                  },
                                })
                              }
                            />
                          </Field>
                          <Field label="Job address">
                            <input
                              value={current.customer.address}
                              onChange={(e) =>
                                patch({
                                  customer: {
                                    ...current.customer,
                                    address: e.target.value,
                                  },
                                })
                              }
                            />
                          </Field>
                          <Field label="Project description / scope of work">
                            <textarea
                              rows={4}
                              value={current.description}
                              onChange={(e) =>
                                patch({ description: e.target.value })
                              }
                            />
                          </Field>
                          <div className="fields">
                            <Field label="Measurements">
                              <textarea
                                value={current.measurements}
                                onChange={(e) =>
                                  patch({ measurements: e.target.value })
                                }
                              />
                            </Field>
                            <Field label="Internal notes · never on customer quote">
                              <textarea
                                value={current.notes}
                                onChange={(e) =>
                                  patch({ notes: e.target.value })
                                }
                              />
                            </Field>
                            <Field label="Quote date">
                              <input
                                type="date"
                                required
                                value={current.date}
                                onChange={(e) =>
                                  patch({
                                    date: e.target.value,
                                    expiry: expiryFor(
                                      e.target.value,
                                      current.pricing.validityDays ?? 0,
                                    ),
                                  })
                                }
                              />
                            </Field>
                            <Field label="Expiry date (optional)">
                              <input
                                type="date"
                                min={current.date}
                                value={current.expiry}
                                onChange={(e) =>
                                  patch({ expiry: e.target.value })
                                }
                              />
                            </Field>
                            <Field label="Project category">
                              <select
                                value={current.templateCategory ?? ""}
                                onChange={(e) =>
                                  patch({ templateCategory: e.target.value })
                                }
                              >
                                <option value="">Choose a category</option>
                                {[
                                  ...new Set([
                                    ...templates,
                                    ...constructionTemplates.map((t) => t.name),
                                  ]),
                                ].map((t) => (
                                  <option key={t}>{t}</option>
                                ))}
                              </select>
                            </Field>
                          </div>
                          <p className="hint">
                            Project category is a label only. To add suggested
                            estimate items, choose and apply a construction
                            template below.
                          </p>
                          <Field label="Apply construction template">
                            <select
                              value={selectedTemplate}
                              onChange={(e) =>
                                setSelectedTemplate(e.target.value)
                              }
                            >
                              <option value="">Choose a template…</option>
                              {constructionTemplates.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.name}
                                </option>
                              ))}
                            </select>
                          </Field>
                          <button
                            type="button"
                            disabled={
                              !selectedTemplate ||
                              constructionTemplates.some(
                                (t) =>
                                  t.id === selectedTemplate &&
                                  templateApplied(current, t),
                              )
                            }
                            onClick={() => {
                              const template = constructionTemplates.find(
                                (t) => t.id === selectedTemplate,
                              );
                              if (
                                !template ||
                                templateApplied(current, template)
                              )
                                return;
                              if (
                                current.lines.length &&
                                !confirm(
                                  `Add ${template.name} suggestions? Your ${current.lines.length} existing estimate lines will remain. ${template.lines.length} new suggested items will be added with zero quantities.`,
                                )
                              )
                                return;
                              setEditing((previous) =>
                                previous
                                  ? applyTemplate(previous, template)
                                  : previous,
                              );
                              setNotice(
                                `${template.name} template applied — ${template.lines.length} suggested items added.`,
                              );
                              if (template.lines.length)
                                setTab(template.lines[0].kind);
                            }}
                          >
                            Apply selected template
                          </button>
                          <p role="status">
                            Applied templates:{" "}
                            {(current.appliedTemplateIds ?? [])
                              .map(
                                (id) =>
                                  constructionTemplates.find((t) => t.id === id)
                                    ?.name ?? id,
                              )
                              .join(", ") || "None"}
                          </p>
                          <div className="info">
                            <p>
                              Templates append suggested lines and
                              quote-specific groups. Enter your own quantities
                              and prices; quote defaults apply unless a line
                              overrides them.
                            </p>
                          </div>
                          <CustomerScopeEditor
                            quote={current}
                            onChange={(customerScopes) =>
                              patch({ customerScopes })
                            }
                          />
                          <QuoteDetailsEditor
                            value={current.details}
                            onChange={(details) => patch({ details })}
                          />
                          <Field label="Customer terms">
                            <textarea
                              rows={4}
                              value={current.terms}
                              onChange={(e) => patch({ terms: e.target.value })}
                            />
                          </Field>
                          <label className="upload">
                            <Camera size={20} /> Add job photos{" "}
                            <small>
                              Up to 8 · JPEG, PNG or WebP · under 700 KB each
                            </small>
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              multiple
                              onChange={(e) => {
                                void photos(e.target.files);
                                e.target.value = "";
                              }}
                            />
                          </label>
                          <div className="photo-grid">
                            {current.photos.map((src, i) => (
                              <div key={i}>
                                <img src={src} alt={`Job photo ${i + 1}`} />
                                <button
                                  className="icon"
                                  aria-label={`Remove photo ${i + 1}`}
                                  onClick={() =>
                                    patch({
                                      photos: current.photos.filter(
                                        (_, n) => n !== i,
                                      ),
                                    })
                                  }
                                >
                                  <X size={16} />
                                </button>
                              </div>
                            ))}
                          </div>
                        </fieldset>
                      </>
                    )}
                    {[
                      "Labour",
                      "Materials",
                      "Subcontractors & Other Costs",
                    ].includes(tab) && (
                      <LineEditor
                        quote={current}
                        kind={
                          tab === "Subcontractors & Other Costs"
                            ? "Other Costs"
                            : (tab as Kind)
                        }
                        locked={locked}
                        materialCatalogue={store.materialCatalogue}
                        onChange={(lines) => patch({ lines })}
                        onGroup={(group) =>
                          patch({
                            scopeGroups: [
                              ...new Set([
                                ...(current.scopeGroups ?? []),
                                group,
                              ]),
                            ],
                          })
                        }
                      />
                    )}
                    {tab === "Simple review" && (
                      <>
                        {!locked && current.status === "Draft" && !current.job && <DrawingEstimate key={current.id}
                          quote={current} catalogue={store.materialCatalogue ?? []} productivity={savedProductivity(store.quotes)} onChange={patch} onError={setError} />}
                        {!locked && !current.takeoff.some(item => item.origin === "ai" && current.documents.some(document => document.id === item.documentId)) && !!(current.documents?.length || current.analysisReports?.length || current.takeoff.length) && (
                          <section className="info" style={{ marginBottom: 20 }}>
                            <h3>Create your editable preliminary estimate</h3>
                            <p>
                              Uses this quote's already-saved plan analysis and deck
                              replacement scope. Adds editable materials, labour and
                              subcontractor allowance lines with illustrative costs.
                              No new AI request, purchased quantities, verified pile
                              count or engineer approval is implied.
                            </p>
                            <button
                              type="button"
                              className="button"
                              disabled={preliminaryBudgetAlreadyExists(current)}
                              onClick={() => {
                                try {
                                  const next = generatePreliminaryBudget(current);
                                  patch({ lines: next.lines, details: next.details });
                                  setNotice("Preliminary budget added to this quote. Review every allowance before sending or ordering.");
                                  setError("");
                                } catch (e) {
                                  setError((e as Error).message);
                                }
                              }}
                            >
                              {preliminaryBudgetAlreadyExists(current)
                                ? "Preliminary budget created"
                                : "Generate Preliminary Estimate"}
                            </button>
                          </section>
                        )}
                        {preliminaryBudgetAlreadyExists(current) && (
                          <p className="margin-warning">
                            Preliminary budget only: quantities, labour hours and
                            costs below are illustrative assumptions, not
                            confirmed prices or an approved material takeoff.
                            Verify every item before creating a customer quote.
                          </p>
                        )}
                        <section className="info" style={{ marginBottom: 20 }}>
                          <h3>Materials found in saved plan analysis</h3>
                          <p>
                            Read-only summary of material observations already saved with this quote.
                            No new AI request and no change to prices. Quantities listed here may
                            describe spans, supports or suggestions rather than purchasing units.
                          </p>
                          {!locked && current.documents.some(d => d.type === "application/pdf") && (
                            <button
                              type="button"
                              className="button"
                              disabled={scanningPdf}
                              onClick={async () => {
                                setScanningPdf(true);
                                try {
                                  const report = await scanAttachedPdfTextWithReport(current);
                                  const next = report.quote;
                                  const diagnostics = `${report.pdfCount} PDF(s), ${report.pagesRead} page(s) checked, ${report.pagesWithText} with selectable text, ${report.matchesAdded} new material label(s).`;
                                  setPdfScanFeedback(diagnostics);
                                  if (next === current) {
                                    setNotice("PDF scan completed. " + diagnostics + " No new observations added.");
                                  } else {
                                    patch({takeoff: next.takeoff});
                                    setNotice("PDF scan completed. " + diagnostics + " Review all proposed items before estimating.");
                                  }
                                  setError("");
                                } catch (e) {
                                  setPdfScanFeedback("PDF scan failed: " + (e as Error).message);
                                  setError("Local PDF scan failed: " + (e as Error).message);
                                } finally {
                                  setScanningPdf(false);
                                }
                              }}
                            >
                              {scanningPdf ? "Reading PDF on this device…" : "Scan attached PDF for material labels — no AI charge"}
                            </button>
                          )}
                          {!locked && current.documents.some(d => d.type === "application/pdf") && (
                            <>
                              <button
                                type="button"
                                className="button"
                                disabled={visualScanBusy || scanningPdf}
                                onClick={async () => {
                                  if (!confirm("Experimental image-based PDF reading downloads the Tesseract OCR engine and English language data from external CDN servers. It reads the drawing image in this browser without using paid AI, but results may be incomplete or wrong. Continue?")) return;
                                  setVisualScanBusy(true);
                                  setVisualOcrPreview("");
                                  setVisualScanFeedback("Preparing image scan…");
                                  try {
                                    const result = await scanPdfImagesForMaterials(current, setVisualScanFeedback);
                                    if (result.quote !== current) patch({takeoff: result.quote.takeoff});
                                    setVisualOcrPreview(result.matchesAdded === 0 ? result.recognizedTextPreview : "");
                                    setVisualScanFeedback(`Image scan finished: ${result.pagesRead} page(s), ${result.pagesWithRecognizedText} with recognized words, ${result.matchesAdded} new material label(s). Nothing added to quote prices.`);
                                    setError("");
                                  } catch (e) {
                                    setVisualScanFeedback("Image scan failed: " + (e as Error).message);
                                  } finally {
                                    setVisualScanBusy(false);
                                  }
                                }}
                              >
                                {visualScanBusy ? "Reading drawing images…" : "Read material labels from drawing image (experimental, no AI charge)"}
                              </button>
                              <p className="muted">
                                Image OCR downloads its engine from third-party servers and processes
                                this PDF locally in your browser. This is text recognition, not an
                                engineered material takeoff. Review all labels, locations and scope.
                              </p>
                              {visualScanFeedback && <p className="margin-warning" role="status">{visualScanFeedback}</p>}
                              {visualOcrPreview && <p className="muted">Sample of text recognized locally (not verified): {visualOcrPreview}</p>}
                            </>
                          )}
                          {pdfScanFeedback && (
                            <p className="margin-warning" role="status">
                              Last scan: {pdfScanFeedback}
                            </p>
                          )}
                          <p className="muted">
                            Reads only selectable text from the attached PDF on this device.
                            It cannot identify materials in scanned images, determine counts,
                            measure lumber, or approve construction scope.
                          </p>
                          {buildMaterialEvidence(current).length === 0 ? (
                            <p className="margin-warning">
                              No recoverable material observations were found in this quote's
                              saved takeoff index or saved analysis reports. An attached PDF
                              and the preliminary budget cannot reconstruct past AI results.
                              Your existing pricing remains unchanged.
                            </p>
                          ) : (
                            <div className="table-scroll">
                              <table>
                                <thead>
                                  <tr><th>Material</th><th>Recorded quantity</th><th>Evidence</th><th>To verify</th></tr>
                                </thead>
                                <tbody>
                                  {buildMaterialEvidence(current).map((item) => (
                                    <tr key={item.key}>
                                      <td>{item.description}<small> {item.category}</small></td>
                                      <td>{item.quantity == null ? "Unknown" : item.quantity} {item.unit}</td>
                                      <td>{item.source}; {item.status}; {item.confidence} confidence</td>
                                      <td>{item.needsReview.length ? item.needsReview.join("; ") : "No review flags recorded; check ordering and engineer requirements"}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </section>
                        {isCowanOriginalPlanTrial(current) && (
                          <section className="info" style={{ marginBottom: 20 }}>
                            <h3>Cowan Park original-plan trial benchmark</h3>
                            <p>
                              Test settings only: {cowanTrial.pileCount} new helical piles;
                              { " " }{cowanTrial.beamRuns} timber beam runs, each {cowanTrial.beamLengthFeet.toFixed(2)} ft,
                              { " " }{cowanTrial.beamPlies}-ply 2x10 PT ({cowanBeamLinearFeet.toFixed(2)} linear feet of individual plies);
                              { " " }{cowanTrial.joistSize} joists at {cowanTrial.joistSpacingInches} in. on centre.
                            </p>
                            <div className="table-scroll">
                              <table>
                                <thead>
                                  <tr><th>Material / component</th><th>Trial quantity</th><th>Verification</th></tr>
                                </thead>
                                <tbody>
                                  <tr><td>Helical piles</td><td>{cowanTrial.pileCount} locations</td><td>Trial assumption only; subcontractor price unverified</td></tr>
                                  <tr><td>2x10 PT timber beam runs</td><td>{cowanTrial.beamRuns} × 24 ft 3 in</td><td>Contractor-confirmed trial measurements</td></tr>
                                  <tr><td>2x10 PT beam plies</td><td>{cowanTrial.beamRuns * cowanTrial.beamPlies} plies; {cowanBeamLinearFeet.toFixed(2)} linear ft</td><td>Geometric length only, not stock-board count</td></tr>
                                  <tr><td>2x6 PT joists</td><td>16 in on centre</td><td>Spacing from drawing; count and cut lengths unverified</td></tr>
                                  <tr><td>Deck boards / fasteners</td><td>To measure</td><td>Not a purchase quantity</td></tr>
                                  <tr><td>Hangers / connectors</td><td>To count</td><td>Not a purchase quantity</td></tr>
                                  <tr><td>PT guards / stairs</td><td>To measure</td><td>Guard lengths and stair geometry unverified</td></tr>
                                </tbody>
                              </table>
                            </div>
                            <h4>Calculated layout scenarios (not order quantities)</h4>
                            <div className="table-scroll">
                              <table>
                                <thead><tr><th>Calculation</th><th>Result</th><th>Limits</th></tr></thead>
                                <tbody>
                                  <tr>
                                    <td>Joist stations along 28 ft 10 in run</td>
                                    <td>{cowanQuantityScenario.narrowStations} station positions</td>
                                    <td>16 in spacing, assumes an end station; not joist-board count</td>
                                  </tr>
                                  <tr>
                                    <td>Joist stations along 24 ft 3 in run</td>
                                    <td>{cowanQuantityScenario.wideStations} station positions</td>
                                    <td>16 in spacing, assumes an end station; not joist-board count</td>
                                  </tr>
                                  <tr>
                                    <td>Illustrative rectangle areas</td>
                                    <td>{cowanQuantityScenario.narrowArea.toFixed(1)} + {cowanQuantityScenario.wideArea.toFixed(1)} sq ft</td>
                                    <td>Two independent rectangular scenarios, not confirmed non-overlapping deck area</td>
                                  </tr>
                                  <tr>
                                    <td>Conditional decking surface</td>
                                    <td>{cowanQuantityScenario.combinedArea.toFixed(1)} sq ft</td>
                                    <td>Valid only if the two rectangles do not overlap and cover the exact deck footprint</td>
                                  </tr>
                                  <tr>
                                    <td>Conditional decking linear footage</td>
                                    <td>{Math.ceil(cowanQuantityScenario.deckingLinearFeet)} linear ft</td>
                                    <td>Assumes {cowanLayout.assumedDeckingFaceInches} in effective board coverage and {Math.round(cowanLayout.assumedDeckingWasteFraction * 100)}% waste; not an order or stock-board count</td>
                                  </tr>
                                  <tr>
                                    <td>Conditional 2x6 PT joist segments</td>
                                    <td>{cowanQuantityScenario.conditionalJoistPieces} projected segments</td>
                                    <td>Assumes one narrow-section piece per station plus two wide-section spans per station. Not a board order, count of hangers or approved layout.</td>
                                  </tr>
                                  <tr>
                                    <td>Joist hangers, double joists and structural connectors</td>
                                    <td>Not calculated</td>
                                    <td>Requires verified connection and actual joist layout</td>
                                  </tr>
                                  <tr>
                                    <td>Railings and stairs</td>
                                    <td>Not calculated</td>
                                    <td>Requires measured exposed edges, openings, height and stair geometry</td>
                                  </tr>
                                </tbody>
                              </table>
                            </div>
                            <h4>Trial material schedule — what can actually be counted</h4>
                            <div className="table-scroll">
                              <table>
                                <thead><tr><th>Item</th><th>Preliminary scope</th><th>Before ordering</th></tr></thead>
                                <tbody>
                                  <tr><td>2x10 PT 3-ply beams</td><td>9 plies × 24 ft 3 in; 218.25 linear ft</td><td>Stock length, engineered splices and cutting layout unverified</td></tr>
                                  <tr><td>2x6 PT joists</td><td>{cowanQuantityScenario.conditionalJoistPieces} projected segments; 16 in on centre</td><td>Verify actual joist orientations, span and double-edge pieces</td></tr>
                                  <tr><td>PT decking</td><td>About {Math.ceil(cowanQuantityScenario.deckingLinearFeet)} linear ft conditionally</td><td>Choose board profile, orientation, gaps, joinery and confirm actual footprint</td></tr>
                                  <tr><td>6x6 PT posts / helical pile caps</td><td>{cowanTrial.pileCount} test pile positions</td><td>Do not equate pile count to post count; verify retained supports and heights</td></tr>
                                  <tr><td>2x6 ledger, blocking and flashing</td><td>Specified on original drawing</td><td>Measure true ledger length and blocking layout</td></tr>
                                  <tr><td>LUS26 hangers and structural fasteners</td><td>Specified type, not counted</td><td>Verify every supported joist end and connection detail</td></tr>
                                  <tr><td>PT railings, stair stringers and treads</td><td>Included in trial scope</td><td>Guard lengths, post spacing, stair rise/run and openings missing</td></tr>
                                </tbody>
                              </table>
                            </div>
                            <p className="margin-warning">
                              This material schedule is a conditional trial worksheet, NOT an automatic purchasable bill of materials. The narrow extension is marked approximately 6 ft 10 1/4 in wide on the source plan (earlier 8 ft assumption corrected). Confirm the L-shaped footprint and what areas are rebuilt before treating the displayed decking result as a takeoff. Do not order lumber from linear-foot totals: beam joining, stock lengths,
                              hardware, joist layout and site dimensions still need verification.
                              No additional AI analysis is needed.
                            </p>
                            {cowanTrialPileLine(current) && !hasCowanTrialPiles(current) && !locked && (
                              <button
                                type="button"
                                className="button"
                                onClick={() => {
                                  try {
                                    const next = applyCowanTrialPiles(current);
                                    patch({ lines: next.lines });
                                    setNotice("12-pile trial scenario applied. The existing pile budget total is unchanged; the calculated per-pile rate is NOT a subcontractor quote.");
                                    setError("");
                                  } catch (e) {
                                    setError((e as Error).message);
                                  }
                                }}
                              >
                                Apply 12-pile trial scenario (keep budget total)
                              </button>
                            )}
                            {hasCowanTrialPiles(current) && (
                              <p className="margin-warning">
                                12-pile trial scenario applied. The unit cost is calculated
                                from the old lump-sum allowance, NOT a verified pile price.
                              </p>
                            )}
                          </section>
                        )}
                        <p className="muted">
                          Review everything in one place. These are the current quote lines,
                          not unverified drawing suggestions. Missing materials or prices
                          must be added or checked before sending.
                        </p>
                        {(["Materials", "Labour", "Other Costs"] as Kind[]).map((kind) => (
                          <section key={kind} style={{ marginBottom: 24 }}>
                            <h3>{kind === "Other Costs" ? "Subcontractors & other costs" : kind}</h3>
                            <LineEditor
                              quote={current}
                              kind={kind}
                              locked={locked}
                              materialCatalogue={store.materialCatalogue}
                              onChange={(lines) => patch({ lines })}
                              onGroup={(group) =>
                                patch({ scopeGroups: [...new Set([...(current.scopeGroups ?? []), group])] })
                              }
                            />
                          </section>
                        ))}
                        <h3>Pricing & totals</h3>
                        <PricingFields
                          value={current.pricing}
                          disabled={locked}
                          onChange={(pricing) => patch({ pricing })}
                        />
                        <p className="muted">
                          Supplier prices, subcontractor costs, labour hours and structural
                          quantities require review. Blank figures are not estimates.
                        </p>
                        <button className="button" type="button" onClick={() => setPreview(current)}>
                          Preview customer quote
                        </button>
                      </>
                    )}
                    {tab === "Plans & Takeoff" && (
                      <>
                      <DrawingAnalysis quote={current} quotes={store.quotes} catalogue={store.materialCatalogue ?? []}
                        productivity={savedProductivity(store.quotes)} />
                      {!locked && current.status === "Draft" && !current.job && (
                        <DrawingRecovery
                          key={current.id}
                          target={current}
                          quotes={store.quotes}
                          onRecover={async source => {
                            try {
                              if (storeRef.current.quotes.find(quote => quote.id === source.id) !== source) {
                                setError("The source quote changed. Reopen recovery and verify the source again.");
                                return false;
                              }
                              const next = recoverDrawingEvidence(current, source);
                              const added = next.takeoff.filter(item => !current.takeoff.includes(item));
                              if (!added.length) {
                                setNotice("No new matching drawing observations found.");
                                return false;
                              }
                              if (!(await saveQuote(next, false, true))) return false;
                              setEditing(previous => {
                                if (previous?.id !== next.id) return previous;
                                if (previous === current) return next;
                                if (previous.status !== "Draft" || previous.job) return previous;
                                const available = matchingDrawingObservations(previous, source);
                                const applicable = added.filter(item => available.some(match =>
                                  match.key === item.analysisSourceKey && match.document.id === item.documentId &&
                                  match.existing === current.takeoff.find(old => old.id === item.id),
                                ));
                                return applicable.length ? {...previous, takeoff: [
                                  ...previous.takeoff.map(old => applicable.find(item => item.id === old.id) ?? old),
                                  ...applicable.filter(item => !previous.takeoff.some(old => old.id === item.id)),
                                ]} : previous;
                              });
                              const count = added.length;
                              setNotice("Recovered " + count + (count === 1 ? " drawing observation." : " drawing observations.") + " Review quantities before pricing.");
                              return true;
                            } catch (error) {
                              setError(error instanceof Error ? error.message : String(error));
                              return false;
                            }
                          }}
                        />
                      )}
                      {!locked && current.status === "Draft" && !current.job && <DrawingEstimate key={current.id}
                          quote={current} catalogue={store.materialCatalogue ?? []} productivity={savedProductivity(store.quotes)} onChange={patch} onError={setError} />}
                      <PlansTakeoff
                        orientations={pdfOrientations}
                        setOrientations={setPdfOrientations}
                        simpleMode={!advancedEditor && !current.job}
                        onViewEstimate={() => setTab(!advancedEditor && !current.job ? "Simple review" : "Materials")}
                        quote={current}
                        locked={locked}
                        onChange={(q) => {
                          setEditing((previous) =>
                            previous?.id === q.id ? q : previous,
                          );
                          setNotice("");
                        }}
                        onPersistAnalysis={async (q, phase) => {
                          const saved = await saveQuote(q, false, true);
                          if (saved) {
                            setNotice(phase === "source" ? "Quote and original drawing saved before analysis. AI results are not yet complete." : "AI analysis and material observations saved on this device.");
                          }
                          return saved;
                        }}
                        onError={setError}
                      />
                      </>
                    )}
                    {tab === "Pricing" && (
                      <>
                        <p className="muted">
                          Company Settings → quote defaults → optional line
                          override. These values are this quote’s defaults.
                          Editing a line replaces its default; markups never
                          stack.
                        </p>
                        <PricingFields
                          value={current.pricing}
                          disabled={locked}
                          onChange={(p) => {
                            const updates: Partial<Quote> = { pricing: p };
                            if (
                              p.validityDays !== current.pricing.validityDays
                            ) {
                              const d = new Date(`${current.date}T12:00:00`);
                              d.setDate(d.getDate() + (p.validityDays ?? 0));
                              updates.expiry = p.validityDays
                                ? d.toLocaleDateString("en-CA")
                                : "";
                            }
                            patch(updates);
                          }}
                        />
                        <div className="info">
                          <b>Markup ≠ margin</b>
                          <p>
                            A $100 cost with 20% markup sells for $120, giving a
                            16.7% margin. Margin is profit divided by selling
                            price. HST is excluded from profit.
                          </p>
                        </div>
                      </>
                    )}
                    {tab === "Job actuals" && current.job && (
                      <div className="info">
                        <b>Change orders · foundation</b>
                        <p>
                          Original contract:{" "}
                          {money(calculate(current.job.snapshot).subtotal)}{" "}
                          before HST. Future approved changes will be recorded
                          separately, with their own scope, price, HST and
                          customer approval; they never rewrite this estimate.
                          Approval and contract adjustment entry are not enabled
                          in this pass.
                        </p>
                      </div>
                    )}
                    {tab === "Job actuals" && current.job && (
                      <>
                        <p className="muted">
                          Record actual labour as hours × internal hourly cost.
                          Record expenses as quantity × unit cost. These entries
                          never change your estimate.
                        </p>
                        <div className="actual-stats">
                          {(() => {
                            const j = jobTotals(current);
                            return (
                              <>
                                <Stat
                                  label="Estimated cost"
                                  value={money(j.cost)}
                                  note="Locked original estimate"
                                />
                                <Stat
                                  label="Actual cost"
                                  value={money(j.actual)}
                                  note={`${money(j.variance)} over / under estimate`}
                                />
                                <Stat
                                  label="Original quoted price"
                                  value={money(j.subtotal)}
                                  note="Before HST"
                                />
                                <Stat
                                  label="Estimated gross contribution"
                                  value={money(j.profit)}
                                  note={`${j.margin.toFixed(1)}% expected margin`}
                                />
                                <Stat
                                  label={current.status === "Completed" ? "Recorded gross contribution" : "Quote less recorded costs"}
                                  value={money(j.actualProfit)}
                                  note={current.status === "Completed" ? `${j.actualMargin.toFixed(1)}% of quoted revenue; excludes unrecorded costs` : "Interim balance only — not final profit"}
                                />
                              </>
                            );
                          })()}
                        </div>
                        {current.status !== "Completed" && (
                          <div className="line-card">
                            <div className="fields">
                              <Field label="Description">
                                <input
                                  value={actual.description}
                                  onChange={(e) =>
                                    setActual({
                                      ...actual,
                                      description: e.target.value,
                                    })
                                  }
                                />
                              </Field>
                              <Field label="Category">
                                <select
                                  value={actual.category}
                                  onChange={(e) =>
                                    setActual({
                                      ...actual,
                                      category: e.target.value,
                                    })
                                  }
                                >
                                  {["Labour", ...categories, "Materials"].map(
                                    (c) => (
                                      <option key={c}>{c}</option>
                                    ),
                                  )}
                                </select>
                              </Field>
                              <Field
                                label={
                                  actual.category === "Labour"
                                    ? "Actual hours"
                                    : "Quantity"
                                }
                              >
                                <NumberInput
                                  value={actual.quantity}
                                  onChange={(n) =>
                                    setActual({ ...actual, quantity: n })
                                  }
                                />
                              </Field>
                              <Field
                                label={
                                  actual.category === "Labour"
                                    ? "Internal cost / hour ($)"
                                    : "Unit cost ($)"
                                }
                              >
                                <NumberInput
                                  step={
                                    actual.category === "Labour" ? "1" : "0.01"
                                  }
                                  value={actual.cost}
                                  onChange={(n) =>
                                    setActual({ ...actual, cost: n })
                                  }
                                />
                              </Field>
                            </div>
                            <button className="button" onClick={addActual}>
                              <Plus size={17} /> Record actual cost
                            </button>
                          </div>
                        )}
                        <div className="actual-list">
                          {current.job.actuals.map((a) => (
                            <div key={a.id}>
                              <div>
                                <b>{a.description}</b>
                                <small>
                                  {a.category} · {a.quantity} × {money(a.cost)}
                                </small>
                              </div>
                              <strong>{money(a.quantity * a.cost)}</strong>
                              {current.status !== "Completed" && (
                                <button
                                  className="icon danger"
                                  aria-label={`Remove actual ${a.description}`}
                                  onClick={() =>
                                    void saveQuote({
                                      ...current,
                                      job: {
                                        ...current.job!,
                                        actuals: current.job!.actuals.filter(
                                          (x) => x.id !== a.id,
                                        ),
                                      },
                                    })
                                  }
                                >
                                  <Trash2 size={16} />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                        {current.job.actuals.length === 0 && (
                          <div className="empty-inline">
                            No actuals recorded. Profit is provisional until all
                            costs are entered.
                          </div>
                        )}
                        {current.status !== "Completed" && (
                          <button
                            className="button secondary"
                            onClick={() => {
                              if (
                                confirm(
                                  "Complete this job? Confirm all actual costs have been recorded.",
                                )
                              )
                                void saveQuote({ ...current, status: "Completed" });
                            }}
                          >
                            <Check size={17} /> Mark job completed
                          </button>
                        )}
                      </>
                    )}
                  </section>
                  <aside className="panel summary" id="quote-private-summary">
                    <div className="eyebrow">PRIVATE · INTERNAL ONLY</div>
                    <h2>Quote summary</h2>
                    <h3 className="subheading">Estimated actual cost</h3>
                    <dl>
                      <div>
                        <dt>Labour cost</dt>
                        <dd>{money(totals!.labourCost)}</dd>
                      </div>
                      <div>
                        <dt>Material cost (with waste)</dt>
                        <dd>{money(totals!.materialCost)}</dd>
                      </div>
                      <div>
                        <dt>Other costs</dt>
                        <dd>{money(totals!.otherCost)}</dd>
                      </div>
                      <div>
                        <dt>Total direct / estimated actual cost</dt>
                        <dd>{money(totals!.cost)}</dd>
                      </div>
                    </dl>
                    <h3 className="subheading">Customer pricing</h3>
                    <dl>
                      <div>
                        <dt>Labour selling price</dt>
                        <dd>{money(totals!.labourPrice)}</dd>
                      </div>
                      <div>
                        <dt>Materials selling price</dt>
                        <dd>{money(totals!.materialPrice)}</dd>
                      </div>
                      <div>
                        <dt>Other-cost selling price</dt>
                        <dd>{money(totals!.otherPrice)}</dd>
                      </div>
                      <div>
                        <dt>Line selling prices (base)</dt>
                        <dd>{money(totals!.base)}</dd>
                      </div>
                      <div>
                        <dt>General overhead & profit adjustment</dt>
                        <dd>{money(totals!.overhead)}</dd>
                      </div>
                      <div>
                        <dt>Contingency</dt>
                        <dd>{money(totals!.contingency)}</dd>
                      </div>
                      <div className="subtotal">
                        <dt>Selling price before tax</dt>
                        <dd>{money(totals!.subtotal)}</dd>
                      </div>
                      <div>
                        <dt>HST ({current.pricing.hst}%)</dt>
                        <dd>{money(totals!.tax)}</dd>
                      </div>
                      <div className="grand-total">
                        <dt>Customer total</dt>
                        <dd>{money(totals!.total)}</dd>
                      </div>
                    </dl>
                    <p className="calculation-explanation">
                      {money(totals!.base)} line selling prices +{" "}
                      {money(totals!.overhead)} overhead/profit +{" "}
                      {money(totals!.contingency)} contingency ={" "}
                      {money(totals!.subtotal)} before HST. Line markups replace
                      quote defaults.
                    </p>
                    <h3 className="subheading">Profit analysis</h3>
                    <div className="profit-box">
                      <span>Estimated gross contribution</span>
                      <strong>{money(totals!.profit)}</strong>
                      <small>{totals!.margin.toFixed(1)}% gross margin</small>
                    </div>
                    <dl>
                      <div>
                        <dt>Break-even selling price</dt>
                        <dd>{money(totals!.breakEven)}</dd>
                      </div>
                      <div>
                        <dt>Target gross margin</dt>
                        <dd>{totals!.targetMargin}%</dd>
                      </div>
                      <div>
                        <dt>Required price for target</dt>
                        <dd>
                          {totals!.targetPrice === null
                            ? "Not achievable"
                            : money(totals!.targetPrice)}
                        </dd>
                      </div>
                    </dl>
                    <p className="tiny">
                      Difference from target:{" "}
                      {(totals!.margin - totals!.targetMargin).toFixed(1)}{" "}
                      percentage points
                    </p>
                    {!totals!.belowTarget && (
                      <p className="target-met">
                        ✓ Target met · {totals!.margin.toFixed(1)}% expected /{" "}
                        {totals!.targetMargin}% target
                      </p>
                    )}
                    {totals!.belowTarget && (
                      <div className="margin-warning" role="status">
                        Expected gross margin is below the{" "}
                        {totals!.targetMargin}% target.
                        {totals!.targetPrice !== null && (
                          <p>
                            Minimum pre-tax selling price:{" "}
                            {money(totals!.targetPrice)}. Suggested increase:{" "}
                            {money(
                              Math.max(
                                0,
                                totals!.targetPrice - totals!.subtotal,
                              ),
                            )}
                            . Advisory only.
                          </p>
                        )}
                      </div>
                    )}
                    <p className="tiny">
                      Contribution excludes HST and unrecorded business overhead. Pricing defaults are editable in
                      Settings; existing quotes keep their own settings.
                    </p>
                    <div className="workflow">
                      {current.status === "Draft" && (
                        <button
                          className="button secondary"
                          onClick={() => {
                            setReviewing(true);
                          }}
                        >
                          Mark as sent <ArrowUpRight size={17} />
                        </button>
                      )}
                      {current.status === "Sent" && (
                        <button
                          className="button"
                          onClick={() => {
                            if (
                              confirm(
                                "Record that the customer has accepted this quote? This locks the estimate.",
                              )
                            )
                              saveQuote({ ...current, status: "Accepted" });
                          }}
                        >
                          Record acceptance <Check size={17} />
                        </button>
                      )}
                      {current.status === "Accepted" && !current.job && (
                        <button
                          className="button"
                          onClick={async () => {
                            const q = convert(current);
                            if (await saveQuote(q)) setTab("Job actuals");
                          }}
                        >
                          Convert to job <ArrowUpRight size={17} />
                        </button>
                      )}
                      <button
                        className="button secondary"
                        onClick={() => {
                          const q = duplicate(
                            current,
                            [...store.quotes, ...(store.jobs ?? [])],
                            quoteNumberHighWater(store),
                          );
                          setEditing(q);
                          setTab("Customer & job");
                        }}
                      >
                        <Copy size={16} /> Duplicate quote
                      </button>
                    </div>
                    {store.quotes.some((q) => q.id === current.id) && (
                      <section
                        className="quote-delete-actions"
                        aria-label="Quote actions"
                      >
                        <h3 className="subheading">Quote actions</h3>
                        <p className="tiny">
                          Remove this quote from the active workspace. Retained copies may still contain it.
                          Existing jobs are preserved.
                        </p>
                        <button
                          className="button secondary danger"
                          onClick={removeQuote}
                        >
                          <Trash2 size={16} /> Delete quote
                        </button>
                      </section>
                    )}
                  </aside>
                </div>
              </>
            ) : page === "Settings" ? (
              <>
                <div className="page-heading">
                  <div className="heading-text">
                    <div className="eyebrow">MAKE IT YOURS</div>
                    <h1>Company settings</h1>
                    <p>Set your starting point. Every quote can be adjusted.</p>
                  </div>
                </div>
                <section className="panel settings-panel">
                  <h2>Company / contact information</h2>
                  <div className="fields">
                    {(["name", "phone", "email", "address"] as const).map(
                      (key) => (
                        <Field key={key} label={`Company ${key}`}>
                          <input
                            value={company[key]}
                            onChange={(e) =>
                              setCompany({ ...company, [key]: e.target.value })
                            }
                          />
                        </Field>
                      ),
                    )}
                  </div>
                  <h2>Default pricing</h2>
                  <p className="muted">
                    Business rates start at zero until you choose them. Sample
                    quotes use fictional illustrative rates. Company settings
                    apply only to new quotes. Existing quotes keep their copied
                    profiles; new lines inherit their quote profile.
                  </p>
                  <PricingFields
                    company
                    value={settings}
                    onChange={setSettings}
                  />
                  <QuoteDetailsEditor
                    value={quoteDefaults}
                    onChange={setQuoteDefaults}
                    company
                  />
                  <button
                    className="button"
                    onClick={async () => {
                      if (
                        Object.values(settings).some(
                          (n) => !Number.isFinite(n) || n < 0,
                        )
                      ) {
                        setError("Use non-negative pricing values.");
                        return;
                      }
                      if (
                        (settings.targetMargin ?? 0) >= 100 ||
                        !Number.isInteger(settings.validityDays ?? 0)
                      ) {
                        setError(
                          "Target margin must be below 100%; validity days must be a whole number.",
                        );
                        return;
                      }
                      const paymentProblem = paymentError(
                        quoteDefaults.payment,
                      );
                      if (paymentProblem) {
                        setError(paymentProblem);
                        return;
                      }
                      if (
                        await saveStore({
                          ...store,
                          settings,
                          quoteDefaults,
                          company,
                        })
                      )
                        setNotice("Pricing defaults saved");
                    }}
                  >
                    <Check size={17} /> Save defaults
                  </button>
                  <div className="data-tools">
                    <button
                      disabled={!!startupError}
                      className="button secondary"
                      onClick={() => {
                        const blob = new Blob(
                          [JSON.stringify(store, null, 2)],
                          { type: "application/json" },
                        );
                        const url = URL.createObjectURL(blob);
                        const link = document.createElement("a");
                        link.href = url;
                        link.download = `backwoods-quotes-v2-${new Date().toISOString().slice(0, 10)}.json`;
                        link.click();
                        setTimeout(() => URL.revokeObjectURL(url), 1000);
                      }}
                    >
                      Export data backup
                    </button>
                    <label className="button secondary" style={{ display: "inline-block", marginLeft: 8 }}>
                      Import backup or recovery (preserve existing projects)
                      <input
                        type="file"
                        accept=".json,application/json"
                        style={{ display: "none" }}
                        disabled={!!startupError}
                        onChange={async (event) => {
                          const input = event.currentTarget;
                          const file = input.files?.[0];
                          if (!file) return;
                          try {
                            if (file.size > 40 * 1024 * 1024) throw new Error("Backup is larger than 40 MB. Contact support before importing.");
                            const parsed: unknown = JSON.parse(await file.text());
                            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Not a Backwoods backup.");
                            const data = parsed as Record<string, unknown>;
                            const recovery = data.format === "backwoods-unsaved-quote-recovery" && data.version === 1;
                            const restored = migrate(recovery ? { ...store, quotes: [data.quote], jobs: [] } : data);
                            if (!recovery && window.confirm("Restore the entire backup workspace, including pricing and settings? Cancel to use the existing add-missing-projects mode.")) {
                              const ids = [...restored.quotes, ...(restored.jobs ?? [])].map(q => q.id);
                              if (new Set(ids).size !== ids.length) throw new Error("Backup contains duplicate project IDs.");
                              const base = storeRef.current;
                              // Full restoration is deliberately non-destructive: refuse to replace any different existing project.
                              const preserves = (active: Quote[], restoredRecords: Quote[]) => {
                                const incoming = new Map(restoredRecords.map(q => [q.id, q]));
                                return active.every(q => JSON.stringify(incoming.get(q.id)) === JSON.stringify(q));
                              };
                              if (!preserves(base.quotes, restored.quotes) || !preserves(base.jobs ?? [], restored.jobs ?? [])) {
                                // Preserve every existing record, including sample projects; never identify disposable data by name.
                                throw new Error("Full restoration would replace or remove existing projects. Cancel full restoration and use add-missing-projects mode. No records changed.");
                              }
                              if (!window.confirm("Restore backup pricing and settings? Export your current workspace first if you need to retain its settings.")) return;
                              const lastQuoteNumber = Math.max(quoteNumberHighWater(base), quoteNumberHighWater(restored));
                              const materialCatalogue = restored.materialCatalogue ?? base.materialCatalogue;
                              if (await saveStore({ ...restored, lastQuoteNumber, materialCatalogue }, base)) {
                                setCompany(restored.company ?? companyDefaults);
                                setSettings(restored.settings);
                                setQuoteDefaults(restored.quoteDefaults);
                                setNotice("Backup workspace restored.");
                              }
                              return;
                            }
                            const incomingQuotes = restored.quotes;
                            const incomingJobs = restored.jobs ?? [];
                            if (recovery && [...store.quotes, ...(store.jobs ?? [])].some(q => q.id === incomingQuotes[0].id)) {
                              const original = incomingQuotes[0];
                              if (original.status !== "Draft" || original.job) throw new Error("Historical recovery requires manual review.");
                              if (!window.confirm("This quote already exists. Restore the unsaved version as a separate draft, keeping the existing quote unchanged?")) return;
                              const identity = newQuote(original.pricing, [...store.quotes, ...(store.jobs ?? [])], original.details, original.company, quoteNumberHighWater(store));
                              // Preserve the complete internal evidence graph, including document and line references.
                              const copy: Quote = { ...structuredClone(original), id: identity.id, number: identity.number, name: original.name + " (recovered draft)", status: "Draft", snapshot: undefined, sentAt: undefined, job: undefined };
                              if (await saveStore({...store, quotes: [copy, ...store.quotes]})) setNotice("Recovered draft as a separate quote. Existing quote preserved.");
                              return;
                            }
                            const existingIds = new Set([...store.quotes, ...(store.jobs ?? [])].map(q => q.id));
                            const incomingIds = new Set<string>();
                            for (const q of [...incomingQuotes, ...incomingJobs] as Quote[]) {
                              if (incomingIds.has(q.id)) throw new Error("Backup contains duplicate project IDs.");
                              incomingIds.add(q.id);
                            }
                            const additions = (incomingQuotes as Quote[]).filter(q => !existingIds.has(q.id));
                            const jobAdditions = (incomingJobs as Quote[]).filter(q => !existingIds.has(q.id));
                            if (!additions.length && !jobAdditions.length) {
                              setNotice("All backup projects already exist here. No changes made.");
                              return;
                            }
                            const names = [...additions, ...jobAdditions].map(q => q.name).slice(0, 5).join(", ");
                            if (!window.confirm(`Import ${additions.length} quote(s) and ${jobAdditions.length} job(s)? Existing projects and pricing settings will not be changed. New projects include: ${names}`)) return;
                            const next: Store = {
                              ...store,
                              quotes: [...store.quotes, ...additions],
                              jobs: [...(store.jobs ?? []), ...jobAdditions],
                            };
                            if (await saveStore(next)) setNotice(`Imported ${additions.length} quote(s) and ${jobAdditions.length} job(s). Check attached drawings and saved analysis before estimating.`);
                          } catch (e) {
                            setError(`Backup import failed: ${(e as Error).message}`);
                          } finally {
                            input.value = "";
                          }
                        }}
                      />
                    </label>
                    <p className="muted">
                      Includes private estimates and attached files. Keep this
                      backup securely. The original legacy records are retained in this browser after migration.
                    </p>
                  </div>
                  <div className="info">
                    <b>Development access</b>
                    <p>
                      The role switch is a development convenience, not secure
                      authentication. Estimators can manage quotes and jobs;
                      only owners can edit default pricing in the interface.
                      Production requires server-enforced access and a shared
                      database.
                    </p>
                  </div>
                </section>
                <MaterialCatalogueEditor
                  entries={store.materialCatalogue ?? []}
                  onSave={async materialCatalogue => {
                    const base = storeRef.current;
                    const saved = await saveStore({ ...base, materialCatalogue }, base);
                    if (saved) setNotice("Material catalogue saved.");
                    return saved;
                  }}
                />
              </>
            ) : (
              <>
                <div className="page-heading">
                  <div>
                    <div className="eyebrow">
                      {page === "Overview"
                        ? "A GOOD DAY TO BUILD"
                        : "BACKWOODS WORKSPACE"}
                    </div>
                    <h1>
                      {page === "Overview"
                        ? "Your work, at a glance."
                        : page === "Jobs"
                          ? "From estimate to outcome."
                          : "Every project starts here."}
                    </h1>
                    <p>
                      {page === "Overview"
                        ? "Less paperwork. More time on the job."
                        : page === "Jobs"
                          ? "Keep an eye on your costs and the profit you bring home."
                          : "Build clear quotes and keep the next job moving."}
                    </p>
                  </div>
                  <button className="button" onClick={create}>
                    <Plus size={19} /> Create New Quote
                  </button>
                </div>
                {page === "Overview" && (
                  <>
                    <div className="stats-grid">
                      <Stat
                        label="Active quoted value"
                        value={money(
                          active.reduce(
                            (s, q) => s + calculate(estimateFor(q)).subtotal,
                            0,
                          ),
                        )}
                        note={`${active.length} draft & sent quotes · before HST`}
                      />
                      <Stat
                        label="Estimated job contribution"
                        value={money(
                          accepted.reduce(
                            (s, q) => s + calculate(estimateFor(q)).profit,
                            0,
                          ),
                        )}
                        note={`${accepted.length} accepted jobs · before HST`}
                      />
                      <div className="stat accent-stat">
                        <span>Built for your next job</span>
                        <strong>Quote with confidence.</strong>
                        <small>Know your costs. Protect your margin.</small>
                        <TreePine className="stat-tree" size={80} />
                      </div>
                    </div>
                    <div className="status-grid">
                      {(
                        ["Draft", "Sent", "Accepted", "Completed"] as const
                      ).map((s, i) => (
                        <button
                          key={s}
                          onClick={() => navigate(i < 2 ? "Quotes" : "Jobs", s)}
                        >
                          <span className={`status-dot ${s.toLowerCase()}`} />
                          <strong>
                            {
                              [
                                ...store.quotes,
                                ...(i >= 2 ? (store.jobs ?? []) : []),
                              ].filter((q) => q.status === s).length
                            }
                          </strong>
                          <span>
                            {s} {i < 2 ? "Quotes" : "Jobs"}
                          </span>
                          <ArrowUpRight size={17} />
                        </button>
                      ))}
                    </div>
                  </>
                )}
                <section className="panel quote-list">
                  <div className="list-header">
                    <div>
                      <h2>
                        {page === "Overview"
                          ? "Recent projects"
                          : page === "Jobs"
                            ? "Your jobs"
                            : "Your quotes"}
                      </h2>
                      <p className="muted">
                        {page === "Overview"
                          ? "The latest from your workspace."
                          : "Everything you need, in one place."}
                      </p>
                    </div>
                    <input
                      aria-label="Search projects"
                      className="search"
                      placeholder="Search projects or customers…"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </div>
                  <div className="list-tabs">
                    {(page === "Jobs"
                      ? ["Accepted", "Completed"]
                      : ["All", "Draft", "Sent", "Accepted", "Completed"]
                    ).map((f) => (
                      <button
                        key={f}
                        className={filter === f ? "active" : ""}
                        onClick={() => setFilter(f)}
                      >
                        {f}
                        {f === "All" ? " projects" : ""}
                      </button>
                    ))}
                  </div>
                  <div className="table-heading">
                    <span>PROJECT / CUSTOMER</span>
                    <span>STATUS</span>
                    <span>QUOTED VALUE</span>
                    <span>ESTIMATED CONTRIBUTION</span>
                    <span />
                  </div>
                  {listed.length ? (
                    listed.map((q, i) => {
                      const t = calculate(estimateFor(q));
                      return (
                        <button
                          className="project-row"
                          key={q.id}
                          onClick={() => {
                            setEditing(structuredClone(q));
                            setTab(q.job ? "Job actuals" : "Customer & job");
                            setNotice("");
                          }}
                        >
                          <div className="project-cell">
                            <div className={`project-icon color-${i % 3}`}>
                              <BriefcaseBusiness size={22} />
                            </div>
                            <div>
                              <b>{q.name || "Untitled quote"}</b>
                              <small>
                                {q.customer.name || "Customer not added"}{" "}
                                <span>· {q.number}</span>
                              </small>
                            </div>
                          </div>
                          <span className={`badge ${q.status.toLowerCase()}`}>
                            {q.status}
                          </span>
                          <div className="row-amount">
                            <b>{money(t.subtotal)}</b>
                            <small>before HST</small>
                          </div>
                          <div className="row-profit">
                            <b>{money(t.profit)}</b>
                            <small>{t.margin.toFixed(1)}% margin</small>
                          </div>
                          <ArrowUpRight size={18} />
                        </button>
                      );
                    })
                  ) : (
                    <div className="empty-inline">
                      <FileText size={32} />
                      <h3>No projects here yet</h3>
                      <p>Create a quote or try another search.</p>
                      <button className="button" onClick={create}>
                        <Plus size={16} /> New Quote
                      </button>
                    </div>
                  )}
                </section>
                <div className="workspace-footer">
                  <TreePine size={16} /> BACKWOODS BUILDING & MAINTENANCE{" "}
                  <span>Built on solid numbers.</span>
                </div>
              </>
            )}
          </main>
        </div>
      </div>
      {reviewing && current && (
        <QuoteReview
          quote={current}
          onClose={() => setReviewing(false)}
          onSend={async () => {
            if (
              confirm("Mark this quote Sent and lock the estimate?") &&
              (await saveQuote(markSent(current)))
            )
              setReviewing(false);
          }}
        />
      )}
      {preview && (
        <CustomerQuote
          quote={preview}
          onClose={() => setPreview(null)}
          onDetails={async (details) => {
            const q = { ...preview, details };
            if (preview.status === "Draft") {
              if (await saveQuote(q)) setPreview(q);
            } else setPreview(q);
          }}
          onMode={async (mode) => {
            const q = { ...preview, mode };
            if (preview.status === "Draft") {
              if (await saveQuote(q)) setPreview(q);
            } else setPreview(q);
          }}
        />
      )}
    </>
  );
}
