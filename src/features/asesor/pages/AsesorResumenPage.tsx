import { useMutation, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ProfileBadge } from "@/components/ui/ProfileBadge";
import { QuarterBadge } from "@/components/ui/QuarterBadge";
import {
  ADVISOR_PROFILE_ALL,
  ADVISOR_QUARTERS,
  accountingStatusLabel,
  buildShareReportExpenseListFromParams,
  buildShareReportInvoiceListFromParams,
  collectShareReportAlerts,
  formatAdvisorCompactDate,
  formatAdvisorQuarterSelectionLabel,
  formatAdvisorSectionTitle,
  normAdvisorStatus,
  sortExpenseRowsForAdvisor,
  sortInvoiceRowsForAdvisor,
  type AdvisorInvoiceStatusFilter,
  type AdvisorShareScope,
} from "@/features/data/lib/advisorShareFilters";
import {
  ExpensePreviewListTrigger,
  InvoicePreviewListTrigger,
} from "@/features/shared/components/RecordListPreviewTriggers";
import { useSessionQuery } from "@/features/shared/hooks/useSessionQuery";
import { colorKeyForTemplateProfile } from "@/features/shared/lib/templateProfileLookup";
import { resolveCalendarQuarter, workbookQuarterRowToneClass } from "@/features/shared/lib/quarterVisual";
import { isTemplateProfileInScope, resolveSessionScope } from "@/features/shared/lib/sessionScope";
import { workbookDataTableBase, workbookDataTdTight, workbookDataTdVariable } from "@/features/shared/lib/workbookTableText";
import { buildShareReportViewerUrl, downloadControlWorkbookExport, postShareReport } from "@/infrastructure/api/exportReportsApi";
import { fetchRuntimeConfig } from "@/infrastructure/api/documentsApi";
import { fetchExpenses } from "@/infrastructure/api/expensesApi";
import { fetchHistoryInvoices } from "@/infrastructure/api/historyApi";
import { getErrorMessageFromUnknown } from "@/infrastructure/api/httpClient";
import { cn, formatCurrency } from "@/lib/utils";

type ProfileOption = { id: string; label?: string; colorKey?: string };

function scopeLabel(scope: AdvisorShareScope): string {
  if (scope === "invoices") return "Documentos";
  if (scope === "expenses") return "Solo gastos";
  return "Todo";
}

function profileLabelFromId(profileId: string, options: ProfileOption[]): string {
  if (profileId === ADVISOR_PROFILE_ALL) return "Todos los emisores";
  const hit = options.find((p) => p.id === profileId);
  return hit?.label || hit?.id || "Perfil";
}

export function AsesorResumenPage() {
  const sessionQuery = useSessionQuery();

  /* ── data queries ── */
  const historyQuery = useQuery({
    queryKey: ["history-invoices"],
    queryFn: fetchHistoryInvoices,
    staleTime: 60_000,
  });
  const expensesQuery = useQuery({
    queryKey: ["expenses"],
    queryFn: fetchExpenses,
    staleTime: 60_000,
  });
  const configQuery = useQuery({
    queryKey: ["runtime-config"],
    queryFn: fetchRuntimeConfig,
    staleTime: 300_000,
  });

  /* ── session scope & profiles ── */
  const profileOptions = useMemo(() => configQuery.data?.templateProfiles ?? [], [configQuery.data?.templateProfiles]);
  const sessionScope = useMemo(
    () => resolveSessionScope(sessionQuery.data, profileOptions),
    [sessionQuery.data, profileOptions],
  );
  const scopedProfileOptions = useMemo(
    () => profileOptions.filter((p) => isTemplateProfileInScope(p.id, sessionScope)),
    [profileOptions, sessionScope],
  );
  const visibleProfileOptions = sessionScope.isAdmin ? profileOptions : scopedProfileOptions;
  const includeAllProfilesOption = sessionScope.isAdmin;

  /* ── scoped items ── */
  const historyItemsRaw = useMemo(() => historyQuery.data ?? [], [historyQuery.data]);
  const expenseItemsRaw = useMemo(() => expensesQuery.data?.items ?? [], [expensesQuery.data?.items]);

  const historyItems = useMemo(
    () =>
      historyItemsRaw.filter((i) => {
        const pid = String(i.templateProfileId || "").trim();
        return pid ? isTemplateProfileInScope(pid, sessionScope) : sessionScope.isAdmin;
      }),
    [historyItemsRaw, sessionScope],
  );
  const expenseItems = useMemo(
    () =>
      expenseItemsRaw.filter((e) => {
        const pid = String(e.templateProfileId || "").trim();
        return pid ? isTemplateProfileInScope(pid, sessionScope) : sessionScope.isAdmin;
      }),
    [expenseItemsRaw, sessionScope],
  );

  const availableYears = useMemo(() => {
    const invoiceYears = historyItems.map((i) => String(i.issueDate || "").slice(0, 4));
    const expenseYears = expenseItems.map((e) => String(e.issueDate || "").slice(0, 4));
    return Array.from(new Set([...invoiceYears, ...expenseYears].filter(Boolean))).sort().reverse();
  }, [historyItems, expenseItems]);

  /* ── filter state ── */
  const preferredYear = String(new Date().getFullYear());
  const defaultYear = availableYears.includes(preferredYear) ? preferredYear : (availableYears[0] || "all");
  const defaultProfileId = String(scopedProfileOptions[0]?.id || "").trim();

  const [year, setYear] = useState(() => defaultYear);
  const [selectedQuarters, setSelectedQuarters] = useState<string[]>([]);
  const [profileId, setProfileId] = useState(() =>
    sessionScope.hasEmitterScope && defaultProfileId ? defaultProfileId : ADVISOR_PROFILE_ALL,
  );
  const [scope, setScope] = useState<AdvisorShareScope>("both");
  const [invoiceStatus, setInvoiceStatus] = useState<AdvisorInvoiceStatusFilter>("all");

  /* ── share / export state ── */
  const [shareUrl, setShareUrl] = useState("");
  const [urlStatus, setUrlStatus] = useState("");
  const [excelStatus, setExcelStatus] = useState("");

  /* ── spec & computed data ── */
  const spec = useMemo(
    () => ({
      year,
      quarter: selectedQuarters.length === 1 ? selectedQuarters[0]! : "all",
      quarters: selectedQuarters,
      profile: profileId,
      scope,
      invoiceStatus,
      client: "all" as const,
      expenseDeductible: "all" as const,
      vendor: "all" as const,
      category: "all" as const,
    }),
    [year, selectedQuarters, profileId, scope, invoiceStatus],
  );

  const {
    invoicePreview,
    expensePreview,
    wideInvoices,
    wideExpenses,
    periodLine,
    invTitle,
    expTitle,
    margin,
    invoiceTotalFiltered,
    expenseTotalFiltered,
  } = useMemo(() => {
    let inv = buildShareReportInvoiceListFromParams(historyItems, spec);
    let exp = buildShareReportExpenseListFromParams(expenseItems, spec);
    const sc = spec.scope || "both";
    if (sc === "invoices") exp = [];
    else if (sc === "expenses") inv = [];

    const sortedInv = sortInvoiceRowsForAdvisor(inv);
    const sortedExp = sortExpenseRowsForAdvisor(exp);

    const wideInvoicesInner = buildShareReportInvoiceListFromParams(historyItems, {
      ...spec,
      client: "all",
      invoiceStatus: "all",
    });
    const wideExpensesInner = buildShareReportExpenseListFromParams(expenseItems, {
      ...spec,
      vendor: "all",
      category: "all",
      expenseDeductible: "all",
    });

    const yearLabel = spec.year === "all" ? "Todos los ejercicios" : spec.year;
    const quarterLabel = formatAdvisorQuarterSelectionLabel(spec.quarters);
    const profileLabel = profileLabelFromId(spec.profile, visibleProfileOptions);
    const periodLineInner = `${yearLabel} · ${quarterLabel} · ${profileLabel} · ${scopeLabel(sc)} · ${sortedInv.length} facturas · ${sortedExp.length} gastos`;

    const invTitleInner = formatAdvisorSectionTitle("FACTURACIÓN", spec.year, spec.quarter, spec.quarters);
    const expTitleInner = formatAdvisorSectionTitle("GASTOS", spec.year, spec.quarter, spec.quarters);

    const invoiceTotalFilteredInner = sortedInv.reduce((acc, item) => acc + (Number(item.total) || 0), 0);
    const expenseTotalFilteredInner = sortedExp.reduce((acc, item) => acc + (Number(item.total) || 0), 0);

    const showMargin = sc === "both" && (sortedInv.length > 0 || sortedExp.length > 0);
    let marginInner: number | null = null;
    if (showMargin) {
      const totalVigente = sortedInv
        .filter((item) => normAdvisorStatus(item.status) !== "CANCELADA")
        .reduce((acc, item) => acc + (Number(item.total) || 0), 0);
      const expenseTotal = sortedExp.reduce((acc, item) => acc + (Number(item.total) || 0), 0);
      marginInner = totalVigente - expenseTotal;
    }

    return {
      invoicePreview: sortedInv,
      expensePreview: sortedExp,
      wideInvoices: wideInvoicesInner,
      wideExpenses: wideExpensesInner,
      periodLine: periodLineInner,
      invTitle: invTitleInner,
      expTitle: expTitleInner,
      margin: marginInner,
      invoiceTotalFiltered: invoiceTotalFilteredInner,
      expenseTotalFiltered: expenseTotalFilteredInner,
    };
  }, [expenseItems, historyItems, visibleProfileOptions, spec]);

  const alerts = useMemo(() => collectShareReportAlerts(wideInvoices, wideExpenses), [wideExpenses, wideInvoices]);

  /* ── mutations ── */
  const shareMutation = useMutation({
    mutationFn: () => {
      if (!profileId || profileId === ADVISOR_PROFILE_ALL) {
        throw new Error("Elige un emisor concreto (no «Todos los emisores») para generar el enlace.");
      }
      return postShareReport({
        templateProfileId: profileId,
        year: spec.year,
        quarter: spec.quarter,
        quarters: spec.quarters,
        scope: spec.scope,
        invoiceStatus: spec.invoiceStatus,
        client: spec.client,
        expenseDeductible: spec.expenseDeductible,
        vendor: spec.vendor,
        category: spec.category,
      });
    },
    onSuccess: (data) => {
      const token = String(data.token || "").trim();
      const reactUrl = token ? buildShareReportViewerUrl(token) : "";
      const legacyUrl = String(data.shareViewUrl || "").trim();
      const url = reactUrl || legacyUrl;
      setShareUrl(url);
      const when = new Date();
      const createdAtLabel = ` · Generado ${when.toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" })}`;
      setUrlStatus(
        url
          ? `Enlace listo${createdAtLabel}. Usa «Copiar enlace» o selecciona el texto.`
          : "Respuesta sin URL de vista.",
      );
    },
    onError: (error) => {
      setShareUrl("");
      setUrlStatus(getErrorMessageFromUnknown(error));
    },
  });

  const excelMutation = useMutation({
    mutationFn: async () => {
      if (!profileId || profileId === ADVISOR_PROFILE_ALL) {
        throw new Error("Elige un emisor concreto (no «Todos los emisores») para generar el Excel.");
      }
      const yearToken = String(spec.year || "all").trim() || "all";
      const quarterToken = spec.quarters.length === 1 ? spec.quarters[0]! : "all";
      const includeInvoices = spec.scope !== "expenses";
      const includeExpenses = spec.scope !== "invoices";
      await downloadControlWorkbookExport({
        invoiceYear: yearToken,
        expenseYear: yearToken,
        invoiceQuarter: quarterToken,
        expenseQuarter: quarterToken,
        invoiceQuarters: spec.quarters,
        expenseQuarters: spec.quarters,
        invoiceStatus: spec.invoiceStatus,
        expenseDeductible: "all",
        invoiceProfile: profileId,
        expenseProfile: profileId,
        includeInvoices,
        includeExpenses,
      });
    },
    onSuccess: () => {
      setExcelStatus("Descarga iniciada. El Excel saldrá con los mismos filtros del resumen.");
    },
    onError: (error) => {
      setExcelStatus(getErrorMessageFromUnknown(error));
    },
  });

  /* ── actions ── */
  const resetFilters = () => {
    const nextYear = availableYears.includes(preferredYear) ? preferredYear : (availableYears[0] || "all");
    setYear(nextYear);
    setSelectedQuarters([]);
    const first = String(visibleProfileOptions[0]?.id || "").trim();
    setProfileId(first || ADVISOR_PROFILE_ALL);
    setScope("both");
    setInvoiceStatus("all");
    setShareUrl("");
    setUrlStatus("");
    setExcelStatus("");
  };

  const toggleQuarterFilter = (quarter: string) => {
    setSelectedQuarters((prev) =>
      prev.includes(quarter) ? prev.filter((v) => v !== quarter) : [...prev, quarter].sort(),
    );
  };

  const copyShareUrl = async () => {
    const url = String(shareUrl || "").trim();
    if (!url) {
      setUrlStatus("Primero pulsa «Generar enlace».");
      return;
    }
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const ta = document.createElement("textarea");
        ta.value = url;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        if (!ok) throw new Error("copy");
      }
      setUrlStatus("Enlace copiado al portapapeles.");
    } catch {
      setUrlStatus("No pude copiar solo; selecciona el texto del enlace y cópialo a mano.");
    }
  };

  const handleGenerate = () => {
    setUrlStatus("");
    setShareUrl("");
    if (!profileId || profileId === ADVISOR_PROFILE_ALL) {
      setUrlStatus("Elige un emisor concreto (no «Todos los emisores») para generar el enlace.");
      return;
    }
    setUrlStatus("Generando enlace…");
    shareMutation.mutate();
  };

  const handleWorkbookDownload = () => {
    setExcelStatus("");
    if (!profileId || profileId === ADVISOR_PROFILE_ALL) {
      setExcelStatus("Elige un emisor concreto (no «Todos los emisores») para generar el Excel.");
      return;
    }
    setExcelStatus("Preparando Excel…");
    excelMutation.mutate();
  };

  const hasActiveFilters =
    year !== "all" || selectedQuarters.length > 0 || (profileId && profileId !== ADVISOR_PROFILE_ALL) || scope !== "both" || invoiceStatus !== "all";

  /* ── render ── */
  if (!sessionScope.hasEmitterScope) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Resumen asesor</CardTitle>
          <CardDescription>Sin emisores asignados en tu sesión no puedes generar el resumen.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <div className="grid gap-5">
      {/* ── Filtros ── */}
      <Card className="border-rose-200 bg-rose-50 dark:border-rose-900 dark:bg-rose-950/20">
        <CardHeader className="pb-2">
          <CardTitle>Resumen asesor</CardTitle>
          <CardDescription>
            Previsualiza facturas y gastos con los mismos criterios que la hoja de control, genera un enlace de solo
            lectura y compártelo con quien declare o revise (sin acceso al resto de la aplicación).
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 pt-1">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <label className="grid gap-1 text-sm">
              <span className="font-medium text-foreground">Ejercicio</span>
              <select
                className="flex h-10 min-h-[44px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm sm:min-h-10"
                value={year}
                onChange={(e) => setYear(e.target.value)}
              >
                <option value="all">Todos los años</option>
                {availableYears.map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              <span className="font-medium text-foreground">Emisor</span>
              <select
                className="flex h-10 min-h-[44px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm sm:min-h-10"
                value={profileId}
                onChange={(e) => setProfileId(e.target.value)}
              >
                {includeAllProfilesOption ? <option value={ADVISOR_PROFILE_ALL}>Todos los emisores</option> : null}
                {visibleProfileOptions.map((p) => (
                  <option key={p.id} value={p.id}>{p.label || p.id}</option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              <span className="font-medium text-foreground">Mostrar</span>
              <select
                className="flex h-10 min-h-[44px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm sm:min-h-10"
                value={scope}
                onChange={(e) => setScope(e.target.value as AdvisorShareScope)}
              >
                <option value="both">Todo</option>
                <option value="invoices">Documentos</option>
                <option value="expenses">Solo gastos</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              <span className="font-medium text-foreground">Estado documento</span>
              <select
                className="flex h-10 min-h-[44px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm sm:min-h-10"
                value={invoiceStatus}
                onChange={(e) => setInvoiceStatus(e.target.value as AdvisorInvoiceStatusFilter)}
              >
                <option value="all">Todas</option>
                <option value="COBRADA">Cobrada</option>
                <option value="ENVIADA">Enviada (pendiente de cobro)</option>
                <option value="CANCELADA">Cancelada</option>
                <option value="pending_any">No cobrada (incluye enviada y cancelada)</option>
              </select>
            </label>
            <div className="flex items-end gap-2">
              {hasActiveFilters ? (
                <Button type="button" variant="outline" size="sm" className="h-10 min-h-[44px] sm:min-h-10" onClick={resetFilters}>
                  Limpiar filtros
                </Button>
              ) : (
                <span className="pb-2 text-sm text-muted-foreground">Sin filtros activos</span>
              )}
            </div>
          </div>

          <div className="grid gap-3 rounded-md border border-border/60 bg-background/50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm font-medium text-foreground">Trimestres</span>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setSelectedQuarters([...ADVISOR_QUARTERS])}>
                  Todos
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setSelectedQuarters([])}>
                  Ninguno
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {ADVISOR_QUARTERS.map((quarter) => {
                const active = selectedQuarters.includes(quarter);
                return (
                  <Button
                    key={quarter}
                    type="button"
                    size="sm"
                    variant={active ? "default" : "outline"}
                    onClick={() => toggleQuarterFilter(quarter)}
                  >
                    {quarter.replace("T", "") + "T"}
                  </Button>
                );
              })}
            </div>
            <p className="text-xs text-informative">
              Si no marcas ninguno, se muestran todos. Puedes combinar, por ejemplo, 1T y 4T a la vez.
            </p>
          </div>
        </CardContent>
      </Card>

      {/* ── Resumen del periodo ── */}
      <section
        className="flex flex-wrap items-center gap-2 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3"
        role="status"
        title={periodLine}
      >
        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background/70 px-3 py-1 text-xs">
          <span className="font-medium uppercase tracking-wide text-informative">Ejercicio</span>
          <span className="font-semibold text-foreground">{year === "all" ? "Todos" : year}</span>
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background/70 px-3 py-1 text-xs">
          <span className="font-medium uppercase tracking-wide text-informative">Periodo</span>
          <span className="font-semibold text-foreground">{formatAdvisorQuarterSelectionLabel(selectedQuarters) || "Todos"}</span>
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background/70 px-3 py-1 text-xs">
          <span className="font-medium uppercase tracking-wide text-informative">Emisor</span>
          <span className="font-semibold text-foreground">{profileLabelFromId(profileId, visibleProfileOptions)}</span>
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background/70 px-3 py-1 text-xs">
          <span className="font-medium uppercase tracking-wide text-informative">Alcance</span>
          <span className="font-semibold text-foreground">{scopeLabel(scope)}</span>
        </span>
        <span className="ml-auto text-sm font-medium text-foreground">
          {invoicePreview.length} {invoicePreview.length === 1 ? "documento" : "documentos"} · {expensePreview.length}{" "}
          {expensePreview.length === 1 ? "gasto" : "gastos"}
        </span>
      </section>

      {/* ── Tablas de facturas y gastos ── */}
      <div
        className={cn(
          "grid min-w-0 gap-6",
          scope === "both" && "grid-cols-1 xl:grid-cols-[minmax(0,2.35fr)_minmax(0,1.65fr)] xl:items-start xl:gap-8",
          scope !== "both" && "grid-cols-1",
        )}
      >
        {scope !== "expenses" ? (
          <section className="grid min-w-0 gap-2 rounded-xl border border-border bg-background p-3 sm:p-4">
            <div className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-x-4">
              <h3 className="text-sm font-semibold tracking-wide text-foreground">{invTitle}</h3>
              <p className="flex flex-wrap items-center gap-2 text-sm tabular-nums" aria-label="Total facturación con filtros actuales">
                <span className="rounded-full border border-primary/25 bg-primary/5 px-2.5 py-0.5 font-semibold text-primary">
                  {formatCurrency(invoiceTotalFiltered)}
                </span>
                <span className="text-informative">
                  {invoicePreview.length} {invoicePreview.length === 1 ? "documento" : "documentos"}
                </span>
              </p>
            </div>
            <div className="max-h-[min(50vh,24rem)] overflow-auto overflow-x-auto rounded-md border border-border">
              {invoicePreview.length === 0 ? (
                <p className="p-3 text-sm text-informative">Sin facturas en este criterio.</p>
              ) : (
                <table className={cn(workbookDataTableBase, "min-w-full")}>
                  <thead>
                    <tr className="border-b bg-muted/40 text-left text-informative">
                      <th className="whitespace-nowrap p-2 font-medium">Trim.</th>
                      <th className="whitespace-nowrap p-2 font-medium">Número</th>
                      <th className="p-2 font-medium">Cliente</th>
                      <th className="whitespace-nowrap p-2 font-medium">Fecha</th>
                      <th className="whitespace-nowrap p-2 font-medium">Estado</th>
                      <th className="p-2 font-medium">Emisor</th>
                      <th className="whitespace-nowrap p-2 text-right font-medium">Total</th>
                      <th className="w-10 whitespace-nowrap p-2 text-center font-medium">Ver</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoicePreview.map((i) => {
                      const qNorm = resolveCalendarQuarter("", String(i.issueDate || ""));
                      const client = i.clientName || "—";
                      const statusLabel = accountingStatusLabel(String(i.status ?? ""));
                      return (
                        <tr key={i.recordId} className={`border-b border-border/60 ${workbookQuarterRowToneClass(qNorm)}`}>
                          <td className="p-2 align-middle">
                            <QuarterBadge issueDate={String(i.issueDate || "")} />
                          </td>
                          <td className={workbookDataTdVariable} title={i.number || undefined}>
                            {i.number || "—"}
                          </td>
                          <td className={workbookDataTdVariable} title={client !== "—" ? client : undefined}>
                            {client}
                          </td>
                          <td className={workbookDataTdTight} title={formatAdvisorCompactDate(String(i.issueDate || ""))}>
                            {formatAdvisorCompactDate(String(i.issueDate || ""))}
                          </td>
                          <td className={workbookDataTdVariable} title={statusLabel}>
                            {statusLabel}
                          </td>
                          <td className={workbookDataTdVariable} title={i.templateProfileLabel || undefined}>
                            {i.templateProfileLabel ? (
                              <span className="inline-flex min-w-0 max-w-full align-middle">
                                <ProfileBadge
                                  label={i.templateProfileLabel}
                                  colorKey={colorKeyForTemplateProfile(visibleProfileOptions, i.templateProfileId)}
                                />
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className={`${workbookDataTdTight} text-right tabular-nums`}>{formatCurrency(Number(i.total || 0))}</td>
                          <td className="p-2 text-center align-middle">
                            <InvoicePreviewListTrigger recordId={i.recordId} label={i.number || i.recordId} docType={i.type} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        ) : null}

        {scope !== "invoices" ? (
          <section className="grid min-w-0 gap-2 rounded-xl border border-border bg-background p-3 sm:p-4">
            <div className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-x-4">
              <h3 className="text-sm font-semibold tracking-wide text-foreground">{expTitle}</h3>
              <p className="flex flex-wrap items-center gap-2 text-sm tabular-nums" aria-label="Total gastos con filtros actuales">
                <span className="rounded-full border border-primary/25 bg-primary/5 px-2.5 py-0.5 font-semibold text-primary">
                  {formatCurrency(expenseTotalFiltered)}
                </span>
                <span className="text-informative">
                  {expensePreview.length} {expensePreview.length === 1 ? "gasto" : "gastos"}
                </span>
              </p>
            </div>
            <div className="max-h-[min(50vh,24rem)] overflow-auto overflow-x-auto rounded-md border border-border">
              {expensePreview.length === 0 ? (
                <p className="p-3 text-sm text-informative">Sin gastos en este criterio.</p>
              ) : (
                <table className={cn(workbookDataTableBase, "min-w-full")}>
                  <thead>
                    <tr className="border-b bg-muted/40 text-left text-informative">
                      <th className="whitespace-nowrap p-2 font-medium">Trim.</th>
                      <th className="p-2 font-medium">Proveedor</th>
                      <th className="p-2 font-medium">Concepto</th>
                      <th className="whitespace-nowrap p-2 font-medium">Fecha</th>
                      <th className="p-2 font-medium">Emisor</th>
                      <th className="whitespace-nowrap p-2 text-right font-medium">Total</th>
                      <th className="w-10 whitespace-nowrap p-2 text-center font-medium">Ver</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expensePreview.map((e) => {
                      const rid = String(e.recordId || e.id || "").trim() || `${e.issueDate}-${e.vendor}-${e.total}`;
                      const qNorm = resolveCalendarQuarter(String(e.quarter || ""), String(e.issueDate || ""));
                      const vendor = e.vendor || "—";
                      const concept = String(e.expenseConcept || e.description || "").trim() || "—";
                      return (
                        <tr key={rid} className={`border-b border-border/60 ${workbookQuarterRowToneClass(qNorm)}`}>
                          <td className="p-2 align-middle">
                            <QuarterBadge quarter={String(e.quarter || "")} issueDate={String(e.issueDate || "")} />
                          </td>
                          <td className={workbookDataTdVariable} title={vendor !== "—" ? vendor : undefined}>
                            {vendor}
                          </td>
                          <td className={workbookDataTdVariable} title={concept !== "—" ? concept : undefined}>
                            {concept}
                          </td>
                          <td className={workbookDataTdTight} title={formatAdvisorCompactDate(String(e.issueDate || ""))}>
                            {formatAdvisorCompactDate(String(e.issueDate || ""))}
                          </td>
                          <td className={workbookDataTdVariable} title={e.templateProfileLabel || undefined}>
                            {e.templateProfileLabel ? (
                              <span className="inline-flex min-w-0 max-w-full align-middle">
                                <ProfileBadge
                                  label={e.templateProfileLabel}
                                  colorKey={colorKeyForTemplateProfile(visibleProfileOptions, e.templateProfileId)}
                                />
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className={`${workbookDataTdTight} text-right tabular-nums`}>{formatCurrency(Number(e.total || 0))}</td>
                          <td className="p-2 text-center align-middle">
                            <ExpensePreviewListTrigger expense={e} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        ) : null}
      </div>

      {/* ── Margen ── */}
      {margin !== null ? (
        <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3" aria-live="polite">
          <p className="text-xs font-medium uppercase tracking-wide text-informative">
            Resultado aproximado (ingresos vigentes − gastos)
          </p>
          <p className="text-2xl font-semibold tabular-nums text-primary">{formatCurrency(margin)}</p>
        </section>
      ) : null}

      {/* ── Avisos ── */}
      <section className="grid gap-2 rounded-xl border border-border bg-muted/20 p-4" aria-live="polite">
        <h3 className="text-sm font-semibold tracking-wide text-foreground">Avisos</h3>
        {alerts.length ? (
          alerts.map((a) => (
            <p
              key={a.text}
              className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-100"
            >
              {a.text}
            </p>
          ))
        ) : (
          <p className="text-sm text-informative">No detectamos incidencias obvias en los datos de este periodo.</p>
        )}
      </section>

      {/* ── Compartir / Exportar ── */}
      <section className="grid gap-3 rounded-xl border border-border bg-background p-4 sm:p-5">
        <div className="space-y-1">
          <h3 className="text-base font-semibold tracking-tight text-foreground">Compartir con el asesor</h3>
          <p className="text-sm text-informative">
            Genera un enlace de <strong>solo lectura</strong>: quien lo abra ve esta misma información (facturas y gastos)
            sin acceso al resto de la aplicación. Para el enlace o el Excel elige un emisor concreto (no «Todos los emisores»).
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={shareMutation.isPending} onClick={handleGenerate}>
            {shareMutation.isPending ? "Generando enlace…" : "Generar enlace"}
          </Button>
          <Button type="button" variant="outline" disabled={excelMutation.isPending} onClick={handleWorkbookDownload}>
            {excelMutation.isPending ? "Generando Excel…" : "Descargar Excel"}
          </Button>
        </div>

        {shareUrl ? (
          <div className="grid gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-informative">Enlace para el asesor</p>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Input
                readOnly
                className="min-w-0 flex-1"
                value={shareUrl}
                onFocus={(event) => event.currentTarget.select()}
                aria-label="URL de vista compartida"
              />
              <div className="flex shrink-0 gap-2">
                <Button type="button" variant="outline" onClick={() => void copyShareUrl()}>
                  Copiar
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => window.open(shareUrl, "_blank", "noopener,noreferrer")}
                >
                  Abrir
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <Input
            readOnly
            className="min-w-0"
            value=""
            placeholder="Aún no hay enlace. Pulsa «Generar enlace»."
            aria-label="URL de vista compartida"
          />
        )}

        {urlStatus ? (
          <p className="text-sm text-informative" role="status">{urlStatus}</p>
        ) : null}
        {excelStatus ? (
          <p className="text-sm text-informative" role="status">{excelStatus}</p>
        ) : null}
      </section>
    </div>
  );
}
