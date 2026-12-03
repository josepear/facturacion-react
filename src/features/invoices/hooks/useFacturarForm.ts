import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFieldArray, useForm, useFormState, useWatch } from "react-hook-form";

import { calculateTotals } from "@/domain/document/calculateTotals";
import {
  FACTURAR_CLIENT_HISTORY_EMPTY_LIST,
  FACTURAR_CLIENT_HISTORY_NEED_NAME,
  facturarClientHistoryCountTip,
} from "@/features/invoices/lib/facturarClientHistoryCopy";
import { createEmptyDocument } from "@/domain/document/defaults";
import { getNextNumber, validateNumberAvailability } from "@/domain/numbering/usecases/getNextNumber";
import { invoiceDocumentSchema } from "@/domain/document/schemas";
import { accountingQuarterSelectFromIssueDate } from "@/domain/accounting/quarter";
import type { CalculatedTotals, InvoiceDocument } from "@/domain/document/types";
import { fetchClients } from "@/infrastructure/api/clientsApi";
import { getAuthToken } from "@/infrastructure/api/httpClient";
import { useSessionQuery } from "@/features/shared/hooks/useSessionQuery";
import { isTemplateProfileInScope, resolveSessionScope } from "@/features/shared/lib/sessionScope";
import { formatNumber } from "@/lib/utils";
import { fetchDocumentDetail, fetchRuntimeConfig, saveDocument } from "@/infrastructure/api/documentsApi";
import { getDocLabels } from "@/features/invoices/lib/docTypeLabels";
import { clearDraft, loadDraft, loadDraftMeta, saveDraft, type DraftMeta } from "@/features/invoices/lib/draftStorage";
import {
  openOfficialDocumentInNewTab,
  type OfficialDocumentOutputKind,
} from "@/infrastructure/api/openOfficialDocumentOutput";
import { fetchHistoryInvoices } from "@/infrastructure/api/historyApi";
import { mapFormToLegacyDocument, mapLegacyDocumentToForm } from "@/infrastructure/mappers/documentMapper";
import { sameClientName } from "@/lib/clientMatching";

function readStorageScopeForNumbering(): string | undefined {
  try {
    const ls = globalThis.localStorage;
    if (!ls || typeof ls.getItem !== "function") {
      return undefined;
    }
    const scope = ls.getItem("facturacion-storage-scope") ?? "production";
    return scope === "sandbox" ? "sandbox" : undefined;
  } catch {
    return undefined;
  }
}

function readStorageScopeForSave(): "sandbox" | undefined {
  try {
    const ls = globalThis.localStorage;
    if (!ls || typeof ls.getItem !== "function") {
      return undefined;
    }
    return ls.getItem("facturacion-storage-scope") === "sandbox" ? "sandbox" : undefined;
  } catch {
    return undefined;
  }
}

function applyTotals(document: InvoiceDocument): InvoiceDocument {
  const totals = calculateTotals(document);
  return {
    ...document,
    items: totals.items,
    subtotal: totals.subtotal,
    taxAmount: totals.taxAmount,
    withholdingAmount: totals.withholdingAmount,
    total: totals.total,
  };
}

function totalsAreConsistent(document: InvoiceDocument, totals: CalculatedTotals) {
  const epsilon = 0.005;
  return (
    Math.abs(document.subtotal - totals.subtotal) <= epsilon &&
    Math.abs(document.taxAmount - totals.taxAmount) <= epsilon &&
    Math.abs(document.withholdingAmount - totals.withholdingAmount) <= epsilon &&
    Math.abs(document.total - totals.total) <= epsilon
  );
}

export function useFacturarForm(
  initialRecordId?: string,
  initialTemplateProfileId?: string,
  initialDuplicateFromRecordId?: string,
  initialRectifyFromRecordId?: string,
  initialRectifyMode?: string,
  initialRectifyReason?: string,
  initialRectifyAnnulment?: boolean,
) {
  const [recordIdInput, setRecordIdInput] = useState("");
  const [serverRecordId, setServerRecordId] = useState("");
  const [numberAvailabilityText, setNumberAvailabilityText] = useState("");
  const [numberAvailabilityTone, setNumberAvailabilityTone] = useState<"neutral" | "success" | "error">("neutral");
  const [selectedClientOptionId, setSelectedClientOptionId] = useState("");
  const [selectedHistoryRecordId, setSelectedHistoryRecordId] = useState("");
  /** Hasta que el usuario elija IRPF o SIN IRPF, Fiscalidad sigue «Pendiente» (IGIC 7% por defecto). */
  const [fiscalIrpfChoiceAcknowledged, setFiscalIrpfChoiceAcknowledged] = useState(false);
  const fiscalIrpfChoiceAcknowledgedRef = useRef(false);
  useEffect(() => {
    fiscalIrpfChoiceAcknowledgedRef.current = fiscalIrpfChoiceAcknowledged;
  }, [fiscalIrpfChoiceAcknowledged]);

  /** Tras rellenar cliente, «Completo» solo al pulsar Seleccionar (País). */
  const [clientModuleConfirmed, setClientModuleConfirmed] = useState(false);
  const clientModuleConfirmedRef = useRef(false);
  useEffect(() => {
    clientModuleConfirmedRef.current = clientModuleConfirmed;
  }, [clientModuleConfirmed]);

  const [clientMoreDetailsOpen, setClientMoreDetailsOpen] = useState(false);
  const [officialOutputError, setOfficialOutputError] = useState<string | null>(null);
  const [officialOutputLoading, setOfficialOutputLoading] = useState<OfficialDocumentOutputKind | null>(null);
  /** Se incrementa al guardar o cargar un documento para refrescar la vista HTML incrustada en Facturar. */
  const [officialHtmlPreviewVersion, setOfficialHtmlPreviewVersion] = useState(0);
  /** Se incrementa solo tras un guardado OK para que FacturarPage restablezca acordeones y scroll del flujo. */
  const [workflowLayoutResetVersion, setWorkflowLayoutResetVersion] = useState(0);
  const [hasLastSetup, setHasLastSetup] = useState(false);
  const bootstrappedRecordIdRef = useRef("");
  const bootstrappedTemplateProfileRef = useRef("");
  const bootstrappedDuplicateFromRef = useRef("");
  const duplicatedFromRef = useRef(false);
  const rectifiedFromRef = useRef(false);
  const bootstrappedRectifyFromRef = useRef("");
  const lastSavedSnapshotRef = useRef<InvoiceDocument | null>(null);

  const form = useForm<InvoiceDocument>({
    resolver: zodResolver(invoiceDocumentSchema),
    defaultValues: applyTotals(createEmptyDocument()),
    mode: "onBlur",
  });

  const itemsArray = useFieldArray({
    control: form.control,
    name: "items",
  });

  const configQuery = useQuery({
    queryKey: ["runtime-config"],
    queryFn: fetchRuntimeConfig,
  });

  const sessionQuery = useSessionQuery();

  const clientsQuery = useQuery({
    queryKey: ["clients"],
    queryFn: fetchClients,
  });

  const historyQuery = useQuery({
    queryKey: ["history-invoices"],
    queryFn: fetchHistoryInvoices,
  });
  const sessionScope = useMemo(
    () => resolveSessionScope(sessionQuery.data, configQuery.data?.templateProfiles ?? []),
    [sessionQuery.data, configQuery.data?.templateProfiles],
  );
  const sessionScopePending =
    Boolean(getAuthToken()) &&
    !sessionQuery.data &&
    !sessionQuery.isError &&
    sessionQuery.isPending;

  const issueDateForQuarter = useWatch({ control: form.control, name: "issueDate" });

  useEffect(() => {
    const iso = String(issueDateForQuarter || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(iso)) {
      return;
    }
    const nextQ = accountingQuarterSelectFromIssueDate(iso);
    if (!nextQ) {
      return;
    }
    const current = String(form.getValues("accounting.quarter") || "").trim();
    if (current === nextQ) {
      return;
    }
    form.setValue("accounting.quarter", nextQ, {
      shouldDirty: Boolean(current),
      shouldValidate: true,
    });
  }, [issueDateForQuarter, form]);

  const watched = useWatch({ control: form.control });
  const { dirtyFields } = useFormState({ control: form.control });

  useEffect(() => {
    if (String(serverRecordId || "").trim()) {
      return;
    }
    if (dirtyFields.number) {
      return;
    }
    const profileId = String(watched.templateProfileId || "").trim();
    const layout = String(watched.templateLayout || "").trim();
    if (!profileId || !layout) {
      return;
    }
    if (!configQuery.data) {
      return;
    }
    const issueDate = String(watched.issueDate || "").trim();
    if (!issueDate) {
      return;
    }
    if (watched.type !== "factura" && watched.type !== "presupuesto" && watched.type !== "rectificativa") {
      return;
    }
    const invoiceNumberTag = String(
      configQuery.data.templateProfiles?.find((p) => p.id === profileId)?.invoiceNumberTag || "",
    ).trim();
    if (!invoiceNumberTag) {
      return;
    }

    const timer = setTimeout(() => {
      void (async () => {
        try {
          if (form.getFieldState("number").isDirty) {
            return;
          }
          const numberingType =
            watched.type === "presupuesto"
              ? "presupuesto"
              : watched.type === "rectificativa"
                ? "rectificativa"
                : "factura";
          const number = await getNextNumber({
            type: numberingType,
            issueDate,
            series: String(watched.series || "").trim(),
            templateProfileId: profileId,
            recordId: undefined,
            storageScope: readStorageScopeForNumbering(),
            invoiceNumberTag,
          });
          if (!form.getFieldState("number").isDirty) {
            form.setValue("number", number, { shouldDirty: false, shouldValidate: true });
          }
        } catch {
          // Sin sesión o API: no bloquear el formulario.
        }
      })();
    }, 280);
    return () => clearTimeout(timer);
  }, [
    serverRecordId,
    dirtyFields.number,
    watched.templateProfileId,
    watched.templateLayout,
    watched.issueDate,
    watched.type,
    watched.series,
    configQuery.data,
    form,
  ]);

  const liveDocument = useMemo(
    () => applyTotals(mapLegacyDocumentToForm(watched)),
    [watched],
  );

  // ── Borrador: auto-guardado cada 5 s si hay contenido ──
  const [draftMeta, setDraftMeta] = useState<DraftMeta | null>(() => loadDraftMeta());
  const [draftRestored, setDraftRestored] = useState(false);
  const draftAutoSaveRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    draftAutoSaveRef.current = setInterval(() => {
      try {
        const vals = form.getValues();
        // Solo guardar si hay algo mínimo (tipo o algún concepto)
        const hasContent =
          Boolean(vals.type) ||
          Boolean(vals.client?.name?.trim()) ||
          (Array.isArray(vals.items) && vals.items.some((it) => String(it.concept || it.description || "").trim()));
        if (!hasContent) {
          return;
        }
        // No re-crear el borrador si el formulario corresponde a un documento ya guardado
        // sin cambios: tras guardar se limpia el borrador y el autoguardado no debe resucitarlo.
        if (serverRecordId && !form.formState.isDirty) {
          return;
        }
        const doc = applyTotals(mapFormToLegacyDocument(vals as InvoiceDocument));
        saveDraft(doc);
        setDraftMeta(loadDraftMeta());
      } catch {
        // Borrador incompleto (p. ej. falta el estado contable): se reintenta
        // en el siguiente ciclo sin lanzar errores en consola.
      }
    }, 5000);
    return () => {
      if (draftAutoSaveRef.current) clearInterval(draftAutoSaveRef.current);
    };
  }, [form, serverRecordId]);

  /** Restaurar borrador guardado. */
  const restoreDraft = useCallback(() => {
    const saved = loadDraft();
    if (!saved) return;
    const mapped = applyTotals(mapLegacyDocumentToForm(saved.document));
    form.reset(mapped);
    // reset() limpia dirtyFields: el efecto de auto-numerado creería que el
    // número no se ha tocado y lo sustituiría por el siguiente. Si el borrador
    // ya trae número, se marca como tocado para conservarlo; si viene vacío se
    // deja que el servidor sugiera uno.
    const restoredNumber = String(mapped.number || "").trim();
    if (restoredNumber) {
      form.setValue("number", restoredNumber, { shouldDirty: true, shouldValidate: true });
    }
    setServerRecordId("");
    lastSavedSnapshotRef.current = null;
    setDraftRestored(true);
    // Marcar opciones si tiene datos
    if (mapped.client?.name?.trim()) {
      setClientModuleConfirmed(true);
    }
    if (mapped.withholdingRate !== undefined) {
      setFiscalIrpfChoiceAcknowledged(true);
    }
  }, [form]);

  /** Descartar borrador. */
  const discardDraft = useCallback(() => {
    clearDraft();
    setDraftMeta(null);
    setDraftRestored(false);
  }, []);

  const totals = useMemo(
    () =>
      calculateTotals({
        items: (watched.items ?? []).map((item) => ({
          concept: String(item.concept ?? ""),
          description: String(item.description ?? ""),
          quantity: item.quantity ?? 0,
          unitPrice: item.unitPrice ?? 0,
          lineTotal: item.lineTotal,
          unitLabel: item.unitLabel,
          hidePerPersonSubtotalInBudget: item.hidePerPersonSubtotalInBudget,
        })),
        totalsBasis: watched.totalsBasis ?? "items",
        manualGrossSubtotal: watched.manualGrossSubtotal ?? 0,
        taxRate: watched.taxRate ?? 0,
        withholdingRate: watched.withholdingRate ?? 0,
      }),
    [watched.items, watched.manualGrossSubtotal, watched.taxRate, watched.totalsBasis, watched.withholdingRate],
  );
  const taxValidation = useMemo(() => {
    const taxRate = Number(watched.taxRate ?? 0);
    const taxValid = Number.isFinite(taxRate) && taxRate >= 0;

    const withholdingValue = watched.withholdingRate;
    const withholdingNumeric = typeof withholdingValue === "number" ? withholdingValue : 0;
    const withholdingSyntaxValid =
      withholdingNumeric === 0 || withholdingNumeric === 7 || withholdingNumeric === 15 || withholdingNumeric === 19 || withholdingNumeric === 21;
    const withholdingMode = withholdingNumeric === 0 ? "sin_irpf" : `irpf_${withholdingNumeric}`;

    const isReady = taxValid && fiscalIrpfChoiceAcknowledged && withholdingSyntaxValid;

    return {
      igicValid: taxValid,
      irpfValid: withholdingSyntaxValid,
      withholdingMode,
      fiscalIrpfChoiceAcknowledged,
      irpfChoicePending: !fiscalIrpfChoiceAcknowledged,
      isReady,
      tip: !taxValid
        ? "Indica un IGIC válido."
        : !fiscalIrpfChoiceAcknowledged
          ? "Elige retención IRPF (15%, 19%, 21%) o marca SIN IRPF."
          : !withholdingSyntaxValid
            ? "Indica un IRPF válido (15%, 19%, 21%) o SIN IRPF."
            : "Fiscalidad lista.",
    };
  }, [watched.taxRate, watched.withholdingRate, fiscalIrpfChoiceAcknowledged]);

  const historyOptions = useMemo(
    () =>
      (historyQuery.data ?? [])
        .filter((item) => isTemplateProfileInScope(String(item.templateProfileId || "").trim(), sessionScope))
        .slice()
        .sort((left, right) => String(right.savedAt || right.issueDate).localeCompare(String(left.savedAt || left.issueDate)))
        .slice(0, 100)
        .map((item) => {
          const issueDate = String(item.issueDate || "").trim();
          const dateLabel = issueDate || "sin fecha";
          const numberLabel = String(item.number || "").trim() || "sin número";
          const clientLabel = String(item.clientName || "").trim() || "sin cliente";
          const typeLabel = String(item.typeLabel || item.type || "").trim();
          const totalLabel = Number.isFinite(Number(item.total))
            ? formatNumber(Number(item.total), { minimumFractionDigits: 2, maximumFractionDigits: 2 })
            : "";
          return {
            recordId: item.recordId,
            type: item.type,
            issueDate,
            label: `${numberLabel} · ${clientLabel} · ${dateLabel}${typeLabel ? ` · ${typeLabel}` : ""}${totalLabel ? ` · ${totalLabel} €` : ""}`,
          };
        }),
    [historyQuery.data, sessionScope],
  );

  /** Facturas/presupuestos guardados cuyo cliente coincide con el del borrador (sin filtros manuales). */
  const clientHistoryOptions = useMemo(() => {
    const name = String(watched.client?.name || "").trim();
    if (!name) {
      return [];
    }
    return (historyQuery.data ?? [])
      .filter(
        (item) =>
          isTemplateProfileInScope(String(item.templateProfileId || "").trim(), sessionScope) &&
          (item.type === "factura" || item.type === "presupuesto" || item.type === "rectificativa") &&
          sameClientName(String(item.clientName || ""), name),
      )
      .slice()
      .sort((left, right) => String(right.savedAt || right.issueDate).localeCompare(String(left.savedAt || left.issueDate)))
      .slice(0, 100)
      .map((item) => {
        const issueDate = String(item.issueDate || "").trim();
        const dateLabel = issueDate || "sin fecha";
        const numberLabel = String(item.number || "").trim() || "sin número";
        const clientLabel = String(item.clientName || "").trim() || "sin cliente";
        const typeLabel = String(item.typeLabel || item.type || "").trim();
        const totalLabel = Number.isFinite(Number(item.total))
          ? formatNumber(Number(item.total), { minimumFractionDigits: 2, maximumFractionDigits: 2 })
          : "";
        const totalNum = Number(item.total);
        const totalAmount = Number.isFinite(totalNum) ? totalNum : null;
        return {
          recordId: item.recordId,
          type: item.type,
          issueDate,
          number: numberLabel,
          typeLabel: typeLabel || (item.type === "presupuesto" ? "Presupuesto" : item.type === "rectificativa" ? "Rectificativa" : "Factura"),
          totalAmount,
          label: `${numberLabel} · ${clientLabel} · ${dateLabel}${typeLabel ? ` · ${typeLabel}` : ""}${totalLabel ? ` · ${totalLabel} €` : ""}`,
        };
      });
  }, [historyQuery.data, watched.client?.name, sessionScope]);

  const effectiveSelectedHistoryRecordId = clientHistoryOptions.some(
    (o) => o.recordId === String(selectedHistoryRecordId || "").trim(),
  )
    ? String(selectedHistoryRecordId || "").trim()
    : "";

  const workflowChecklist = useMemo(() => {
    const hasTemplateProfile = Boolean(String(watched.templateProfileId || "").trim());
    const hasTemplateLayout = Boolean(String(watched.templateLayout || "").trim());
    const emitterComplete = hasTemplateProfile && hasTemplateLayout;

    const documentTypeReady = watched.type === "factura" || watched.type === "presupuesto" || watched.type === "rectificativa";

    const documentComplete =
      documentTypeReady &&
      Boolean(String(watched.number || "").trim()) &&
      Boolean(String(watched.issueDate || "").trim());

    const hasClientName = Boolean(String(watched.client?.name || "").trim());
    const clientComplete = hasClientName;

    const manualGross = Number(watched.manualGrossSubtotal ?? 0);
    const isManualGrossMode = watched.totalsBasis === "gross" && manualGross > 0;

    const hasConceptText = (watched.items ?? []).some((item) =>
      Boolean(String(item.description || item.concept || "").trim()),
    );

    const hasValidConceptLine = (watched.items ?? []).some((item) => {
      const description = String(item.description || item.concept || "").trim();
      const quantity = Number(item.quantity ?? 0);
      const unitPrice = Number(item.unitPrice ?? 0);
      const lineAmount = quantity * unitPrice;
      const isRectification = watched.type === "rectificativa";
      return Boolean(
        description &&
        Number.isFinite(quantity) &&
        Number.isFinite(unitPrice) &&
        quantity > 0 &&
        (isRectification ? unitPrice !== 0 : unitPrice >= 0) &&
        Number.isFinite(lineAmount) &&
        (isRectification ? lineAmount !== 0 : lineAmount > 0),
      );
    });
    // En modo por bruto basta un concepto: el importe va en el bruto manual.
    const conceptsComplete = isManualGrossMode ? hasConceptText : hasValidConceptLine;

    const taxRateNumber = Number(watched.taxRate ?? 0);
    const taxRateValid = Number.isFinite(taxRateNumber) && taxRateNumber >= 0;
    const totalsCalculated = [totals.subtotal, totals.taxAmount, totals.withholdingAmount, totals.total].every((value) =>
      Number.isFinite(value),
    );
    const fiscalComplete = taxRateValid && totalsCalculated;
    const saveComplete = emitterComplete && documentComplete && clientComplete && conceptsComplete && fiscalComplete;

    return {
      emitter: {
        complete: emitterComplete,
        tip: emitterComplete
          ? "Emisor y plantilla/layout listos."
          : "Elige emisor y plantilla/layout.",
      },
      document: {
        complete: documentComplete,
        tip: documentComplete
          ? "Datos base de documento completos."
          : !documentTypeReady
            ? "Elige tipo de documento (factura, presupuesto o rectificativa)."
            : "Faltan número o fecha de emisión.",
      },
      client: {
        complete: clientComplete,
        tip: clientComplete ? "Cliente listo para facturar." : "Añade nombre o razón social del cliente.",
      },
      concepts: {
        complete: conceptsComplete,
        tip: conceptsComplete
          ? isManualGrossMode
            ? "Conceptos listos (modo por bruto: el importe va en el bruto manual)."
            : "Conceptos listos (hay al menos una línea con descripción e importe válido)."
          : isManualGrossMode
            ? "Escribe al menos un concepto."
            : "Añade al menos una línea con descripción e importe válido.",
      },
      fiscal: {
        complete: fiscalComplete,
        tip: fiscalComplete ? "Fiscalidad lista." : "Indica un IGIC válido y revisa totales calculados.",
      },
      history: {
        complete: true,
        tip: !hasClientName
          ? FACTURAR_CLIENT_HISTORY_NEED_NAME
          : clientHistoryOptions.length > 0
            ? facturarClientHistoryCountTip(clientHistoryOptions.length)
            : FACTURAR_CLIENT_HISTORY_EMPTY_LIST,
      },
      save: {
        complete: saveComplete,
        tip: saveComplete ? "Todo listo para guardar." : "Completa los módulos pendientes antes de guardar.",
      },
    };
  }, [
    watched.type,
    watched.client?.name,
    watched.issueDate,
    watched.items,
    watched.number,
    watched.taxRate,
    watched.totalsBasis,
    watched.manualGrossSubtotal,
    watched.templateProfileId,
    watched.templateLayout,
    clientHistoryOptions.length,
    totals.subtotal,
    totals.taxAmount,
    totals.withholdingAmount,
    totals.total,
  ]);

  const profileOptions = useMemo(
    () =>
      (configQuery.data?.templateProfiles ?? []).map((profile) => ({
        id: profile.id,
        label: profile.label || profile.id,
        colorKey: profile.colorKey,
      })).filter((profile) => isTemplateProfileInScope(profile.id, sessionScope)),
    [configQuery.data?.templateProfiles, sessionScope],
  );

  const activeTemplateProfileId = String(configQuery.data?.activeTemplateProfileId || "").trim();
  const selectedTemplateProfileId = String(watched.templateProfileId || "").trim();
  const effectiveTemplateProfileId = selectedTemplateProfileId || activeTemplateProfileId;

  const selectedProfile = useMemo(
    () => (configQuery.data?.templateProfiles ?? []).find((profile) => profile.id === effectiveTemplateProfileId) || null,
    [configQuery.data?.templateProfiles, effectiveTemplateProfileId],
  );
  useEffect(() => {
    if (sessionScopePending) {
      return;
    }
    if (!sessionScope.hasEmitterScope) {
      form.setValue("templateProfileId", "", { shouldDirty: false, shouldValidate: true });
      return;
    }
    const current = String(form.getValues("templateProfileId") || "").trim();
    if (current && !isTemplateProfileInScope(current, sessionScope)) {
      const fallback = profileOptions[0]?.id || "";
      form.setValue("templateProfileId", fallback, { shouldDirty: false, shouldValidate: true });
      return;
    }
    const activeProfileFallback =
      activeTemplateProfileId && isTemplateProfileInScope(activeTemplateProfileId, sessionScope)
        ? activeTemplateProfileId
        : "";
    const singleProfileId = profileOptions.length === 1 ? profileOptions[0]?.id : "";
    const fallback = activeProfileFallback || singleProfileId;
    if (!current && fallback) {
      form.setValue("templateProfileId", fallback, { shouldDirty: false, shouldValidate: true });
    }
  }, [activeTemplateProfileId, form, profileOptions, sessionScope, sessionScopePending]);

  const clientOptions = useMemo(
    () =>
      (clientsQuery.data ?? []).map((client, index) => {
        const optionId = String(client.recordId || "").trim() || `client-${index}`;
        const taxLabel = String(client.taxId || "").trim();
        const label = taxLabel ? `${client.name} · ${taxLabel}` : client.name;
        return {
          optionId,
          label,
          client,
        };
      }),
    [clientsQuery.data],
  );

  const profileIdForReload = String(watched.templateProfileId || "").trim();
  const profileDocumentReloadOptions = useMemo(() => {
    if (!profileIdForReload) {
      return [];
    }
    return (historyQuery.data ?? [])
      .filter(
        (item) =>
          isTemplateProfileInScope(String(item.templateProfileId || "").trim(), sessionScope) &&
          String(item.templateProfileId || "").trim() === profileIdForReload &&
          (item.type === "factura" || item.type === "presupuesto" || item.type === "rectificativa"),
      )
      .slice()
      .sort((left, right) => String(right.savedAt || right.issueDate).localeCompare(String(left.savedAt || left.issueDate)))
      .map((item) => {
        const issueDate = String(item.issueDate || "").trim();
        const dateLabel = issueDate || "sin fecha";
        const numberLabel = String(item.number || "").trim() || "sin número";
        const clientLabel = String(item.clientName || "").trim() || "sin cliente";
        const typeLabel = String(item.typeLabel || item.type || "").trim();
        const totalLabel = Number.isFinite(Number(item.total))
          ? formatNumber(Number(item.total), { minimumFractionDigits: 2, maximumFractionDigits: 2 })
          : "";
        return {
          recordId: item.recordId,
          label: `${numberLabel} · ${clientLabel} · ${dateLabel}${typeLabel ? ` · ${typeLabel}` : ""}${totalLabel ? ` · ${totalLabel} €` : ""}`,
        };
      });
  }, [historyQuery.data, profileIdForReload, sessionScope]);

  const ensureDefaults = () => {
    const current = form.getValues();
    const next = applyTotals(
      mapLegacyDocumentToForm({
        ...current,
        templateProfileId: String(current.templateProfileId || "").trim(),
        tenantId:
          current.tenantId
          || (sessionQuery.data?.authenticated ? sessionQuery.data.user.tenantId : undefined)
          || "default",
      }),
    );
    form.reset(next);
  };

  const applyTemplateProfile = (profileIdRaw: string) => {
    const profileId = String(profileIdRaw || "").trim();
    form.setValue("templateProfileId", profileId, { shouldDirty: true, shouldValidate: true });

    const profile = (configQuery.data?.templateProfiles ?? []).find((item) => item.id === profileId);
    if (!profile) {
      if (!profileId) {
        form.setValue("templateLayout", "", { shouldDirty: true, shouldValidate: true });
      }
      form.setValue("withholdingRate", 0, { shouldDirty: true, shouldValidate: true });
      setFiscalIrpfChoiceAcknowledged(false);
      return;
    }

    // Plantilla/layout solo la elige el usuario en el desplegable (no se rellena desde el perfil).
    form.setValue("templateLayout", "", { shouldDirty: true, shouldValidate: true });

    const profilePayment = String(profile.defaults?.paymentMethod || "").trim();
    if (profilePayment) {
      form.setValue("paymentMethod", profilePayment, { shouldDirty: true, shouldValidate: true });
    }

    const profileBank = String(profile.business?.bankAccount || "").trim();
    if (profileBank) {
      form.setValue("bankAccount", profileBank, { shouldDirty: true, shouldValidate: true });
    }

    // IGIC/IRPF no se heredan del perfil: IGIC por defecto 7% en documento vacío; IRPF hasta que el usuario elija.
    form.setValue("withholdingRate", 0, { shouldDirty: true, shouldValidate: true });
    setFiscalIrpfChoiceAcknowledged(false);
  };

  const applyWithholdingMode = (mode: "sin_irpf" | "irpf_15" | "irpf_19" | "irpf_21") => {
    if (mode === "sin_irpf") {
      form.setValue("withholdingRate", 0, { shouldDirty: true, shouldValidate: true });
      setFiscalIrpfChoiceAcknowledged(true);
      return;
    }

    const value = mode === "irpf_15" ? 15 : mode === "irpf_19" ? 19 : 21;
    form.setValue("withholdingRate", value, { shouldDirty: true, shouldValidate: true });
    setFiscalIrpfChoiceAcknowledged(true);
  };

  const commitFiscalIrpfChoiceFromInput = useCallback(() => {
    const v = form.getValues("withholdingRate");
    if (v === 0 || v === 7 || v === 15 || v === 19 || v === 21) {
      setFiscalIrpfChoiceAcknowledged(true);
    }
  }, [form]);

  const suggestNumberMutation = useMutation({
    mutationFn: async () => {
      ensureDefaults();
      const draft = form.getValues();
      if (draft.type !== "factura" && draft.type !== "presupuesto" && draft.type !== "rectificativa") {
        throw new Error("Selecciona factura, presupuesto o rectificativa antes de pedir el número.");
      }
      if (!draft.templateProfileId) {
        throw new Error("Selecciona emisor antes de pedir el número.");
      }
      const profileMeta = (configQuery.data?.templateProfiles ?? []).find((p) => p.id === draft.templateProfileId);
      const invoiceNumberTag = String(profileMeta?.invoiceNumberTag || "").trim() || undefined;
      const number = await getNextNumber({
        type: draft.type,
        issueDate: draft.issueDate,
        series: draft.series,
        templateProfileId: draft.templateProfileId,
        recordId: serverRecordId || undefined,
        storageScope: readStorageScopeForNumbering(),
        invoiceNumberTag,
      });
      form.setValue("number", number, { shouldDirty: true, shouldValidate: true });
      return number;
    },
    onSuccess: () => {
      setNumberAvailabilityText("Número sugerido desde el servidor.");
      setNumberAvailabilityTone("neutral");
    },
  });

  const checkAvailabilityMutation = useMutation({
    mutationFn: async () => {
      const draft = form.getValues();
      if (draft.type !== "factura" && draft.type !== "presupuesto" && draft.type !== "rectificativa") {
        throw new Error("Selecciona factura, presupuesto o rectificativa para validar el número.");
      }
      if (!draft.templateProfileId) {
        throw new Error("Selecciona emisor para validar número.");
      }
      const profileMeta = (configQuery.data?.templateProfiles ?? []).find((p) => p.id === draft.templateProfileId);
      const invoiceNumberTag = String(profileMeta?.invoiceNumberTag || "").trim() || undefined;
      const payload = await validateNumberAvailability({
        number: draft.number,
        type: draft.type,
        issueDate: draft.issueDate,
        series: draft.series,
        templateProfileId: draft.templateProfileId,
        recordId: serverRecordId || undefined,
        storageScope: readStorageScopeForNumbering(),
        invoiceNumberTag,
      });
      return payload;
    },
    onSuccess: (payload) => {
      if (payload.available) {
        setNumberAvailabilityText(`Número disponible${payload.canonicalNumber ? ` (${payload.canonicalNumber})` : ""}.`);
        setNumberAvailabilityTone("success");
      } else {
        setNumberAvailabilityText(payload.error || "Número no disponible.");
        setNumberAvailabilityTone("error");
      }
    },
  });

  const syncSelectedClientOptionByName = (clientNameRaw: string) => {
    const safeName = String(clientNameRaw || "").trim();
    if (!safeName) {
      setSelectedClientOptionId("");
      return;
    }
    const matched = clientOptions.find((option) => sameClientName(option.client.name || "", safeName));
    setSelectedClientOptionId(matched?.optionId || "");
    if (matched?.optionId) {
      setClientMoreDetailsOpen(true);
    }
  };

  const saveMutation = useMutation({
    mutationFn: async (values: InvoiceDocument) => {
      const normalized = applyTotals(mapFormToLegacyDocument(values));
      if (!normalized.client.name.trim()) {
        throw new Error("Cliente obligatorio.");
      }
      const usesManualGross =
        normalized.totalsBasis === "gross" && Number(normalized.manualGrossSubtotal ?? 0) > 0;

      if (!normalized.items.some((item) => String(item.description || item.concept || "").trim())) {
        throw new Error("Añade al menos una línea con concepto o descripción.");
      }

      if (!usesManualGross) {
        const isRectification = normalized.type === "rectificativa";
        const hasAmountLine = normalized.items.some((item) => {
          const description = String(item.description || item.concept || "").trim();
          const quantity = Number(item.quantity ?? 0);
          const unitPrice = Number(item.unitPrice ?? 0);
          const lineAmount = quantity * unitPrice;
          return Boolean(
            description &&
            Number.isFinite(quantity) &&
            Number.isFinite(unitPrice) &&
            quantity > 0 &&
            (isRectification ? unitPrice !== 0 : unitPrice >= 0) &&
            Number.isFinite(lineAmount) &&
            (isRectification ? lineAmount !== 0 : lineAmount > 0),
          );
        });
        if (!hasAmountLine) {
          throw new Error("Añade al menos una línea con descripción e importe válido, o usa el modo por bruto con un importe manual.");
        }
      }
      if (!totalsAreConsistent(normalized, calculateTotals(normalized))) {
        throw new Error("Los totales no son coherentes. Revisa líneas e impuestos.");
      }
      return saveDocument(normalized, serverRecordId || undefined, readStorageScopeForSave());
    },
    onSuccess: ({ recordId, document }) => {
      const mapped = applyTotals(mapLegacyDocumentToForm(document));
      setServerRecordId(recordId);
      setOfficialHtmlPreviewVersion((v) => v + 1);
      setOfficialOutputError(null);
      form.reset(mapped);
      lastSavedSnapshotRef.current = mapped;
      const snap = mapped;
      const hasClient = Boolean(snap.client?.name?.trim() || snap.client?.taxId?.trim());
      const hasItems =
        Array.isArray(snap.items) && snap.items.some((item) => String(item.concept || item.description || "").trim());
      setHasLastSetup(hasClient || hasItems);
      syncSelectedClientOptionByName(mapped.client?.name || "");
      setNumberAvailabilityText("Guardado correcto.");
      setNumberAvailabilityTone("success");
      setFiscalIrpfChoiceAcknowledged(true);
      setClientModuleConfirmed(true);
      setWorkflowLayoutResetVersion((v) => v + 1);
      // Limpiar borrador tras guardado exitoso
      clearDraft();
      setDraftMeta(null);
    },
  });

  const loadMutation = useMutation({
    mutationFn: async (rawRecordId: string) => {
      const safe = rawRecordId.trim();
      if (!safe) {
        throw new Error("Introduce un recordId para recargar.");
      }
      return fetchDocumentDetail(safe);
    },
    onSuccess: ({ recordId, document }) => {
      const mapped = applyTotals(mapLegacyDocumentToForm(document));
      const mappedProfileId = String(mapped.templateProfileId || "").trim();
      if (!isTemplateProfileInScope(mappedProfileId, sessionScope)) {
        setNumberAvailabilityText("No tienes acceso al emisor de ese documento.");
        setNumberAvailabilityTone("error");
        return;
      }
      setServerRecordId(recordId);
      setOfficialHtmlPreviewVersion((v) => v + 1);
      setOfficialOutputError(null);
      setRecordIdInput(recordId);
      setSelectedHistoryRecordId(recordId);
      form.reset(mapped);
      syncSelectedClientOptionByName(mapped.client?.name || "");
      setNumberAvailabilityText("Documento recargado.");
      setNumberAvailabilityTone("neutral");
      setFiscalIrpfChoiceAcknowledged(true);
      setClientModuleConfirmed(true);

      // Duplicar tras cargar el documento origen (mismo flujo que el antiguo efecto posterior a la carga).
      const safeDupFrom = String(initialDuplicateFromRecordId || "").trim();
      if (safeDupFrom && !duplicatedFromRef.current && recordId === safeDupFrom) {
        duplicatedFromRef.current = true;
        const today = new Date().toISOString().slice(0, 10);
        const copy = { ...mapped, number: "", issueDate: today, numberEnd: "" };
        setServerRecordId("");
        setRecordIdInput("");
        setOfficialOutputError(null);
        form.reset(copy);
        setNumberAvailabilityText("Duplicada. Edita el número y guarda para crear nuevo documento.");
        setNumberAvailabilityTone("neutral");
      }

      // Rectificar: parte de la factura original y genera un borrador de rectificativa.
      const safeRectFrom = String(initialRectifyFromRecordId || "").trim();
      if (safeRectFrom && !rectifiedFromRef.current && recordId === safeRectFrom) {
        rectifiedFromRef.current = true;
        const today = new Date().toISOString().slice(0, 10);
        const annulment = Boolean(initialRectifyAnnulment);
        const mode = initialRectifyMode === "replacement" && !annulment ? "replacement" : "differences";
        const reasonCode = ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "R9", "other"].includes(String(initialRectifyReason || ""))
          ? (String(initialRectifyReason) as InvoiceDocument["rectification"]["reasonCode"])
          : "R1";
        const items = annulment
          ? mapped.items.map((item) => ({
              ...item,
              unitPrice: -Number(item.unitPrice || 0),
              ...(item.lineTotal === undefined ? {} : { lineTotal: -Number(item.lineTotal) }),
            }))
          : mode === "differences"
            // Por diferencias: se parte de los conceptos con importes a 0 para introducir solo el ajuste.
            ? mapped.items.map((item) => ({ ...item, unitPrice: 0, lineTotal: undefined }))
            : mapped.items;
        const copy: InvoiceDocument = {
          ...mapped,
          type: "rectificativa",
          number: "",
          numberEnd: "",
          issueDate: today,
          items,
          rectification: {
            originalRecordId: recordId,
            originalNumber: mapped.number,
            originalIssueDate: mapped.issueDate,
            mode,
            reasonCode,
            reasonText: "",
            annulment,
          },
        };
        setServerRecordId("");
        setRecordIdInput("");
        setOfficialOutputError(null);
        form.reset(copy);
        setNumberAvailabilityText(
          annulment
            ? "Rectificativa de anulación preparada. Revisa los importes y guarda."
            : "Rectificativa por diferencias preparada. Los importes empiezan a 0: introduce solo el ajuste (puedes usar negativos) y guarda.",
        );
        setNumberAvailabilityTone("neutral");
      }
    },
  });

  useEffect(() => {
    const safeInitial = String(initialRecordId || "").trim();
    if (!safeInitial) {
      return;
    }
    if (bootstrappedRecordIdRef.current === safeInitial) {
      return;
    }
    if (loadMutation.isPending) {
      return;
    }
    bootstrappedRecordIdRef.current = safeInitial;
    loadMutation.mutate(safeInitial);
  }, [initialRecordId, loadMutation, sessionScope]);

  useEffect(() => {
    const safeDupFrom = String(initialDuplicateFromRecordId || "").trim();
    if (!safeDupFrom) {
      return;
    }
    if (bootstrappedDuplicateFromRef.current === safeDupFrom) {
      return;
    }
    if (loadMutation.isPending) {
      return;
    }
    bootstrappedDuplicateFromRef.current = safeDupFrom;
    loadMutation.mutate(safeDupFrom);
  }, [initialDuplicateFromRecordId, loadMutation, sessionScope]);

  useEffect(() => {
    const safeRectifyFrom = String(initialRectifyFromRecordId || "").trim();
    if (!safeRectifyFrom) {
      return;
    }
    if (bootstrappedRectifyFromRef.current === safeRectifyFrom) {
      return;
    }
    if (loadMutation.isPending) {
      return;
    }
    bootstrappedRectifyFromRef.current = safeRectifyFrom;
    loadMutation.mutate(safeRectifyFrom);
  }, [initialRectifyFromRecordId, loadMutation, sessionScope]);

  useEffect(() => {
    const safeProfileId = String(initialTemplateProfileId || "").trim();
    if (!safeProfileId) {
      return;
    }
    if (bootstrappedTemplateProfileRef.current === safeProfileId) {
      return;
    }
    if (!configQuery.data) {
      return;
    }
    const profile = (configQuery.data.templateProfiles ?? []).find((item) => item.id === safeProfileId);
    if (!profile) {
      return;
    }
    if (serverRecordId) {
      return;
    }
    bootstrappedTemplateProfileRef.current = safeProfileId;
    form.setValue("templateProfileId", safeProfileId, { shouldDirty: false, shouldValidate: true });
    const profilePayment = String(profile.defaults?.paymentMethod || "").trim();
    if (profilePayment) {
      form.setValue("paymentMethod", profilePayment, { shouldDirty: false, shouldValidate: true });
    }
    const profileBank = String(profile.business?.bankAccount || "").trim();
    if (profileBank) {
      form.setValue("bankAccount", profileBank, { shouldDirty: false, shouldValidate: true });
    }
    form.setValue("withholdingRate", 0, { shouldDirty: false, shouldValidate: true });
  }, [initialTemplateProfileId, configQuery.data, serverRecordId, form]);

  const replaceClientData = (selected: (typeof clientOptions)[number]["client"]) => {
    form.setValue("client.name", selected.name || "", { shouldDirty: true, shouldValidate: true });
    form.setValue("client.taxId", selected.taxId || "", { shouldDirty: true, shouldValidate: true });
    form.setValue("client.address", selected.address || "", { shouldDirty: true, shouldValidate: true });
    form.setValue("client.city", selected.city || "", { shouldDirty: true, shouldValidate: true });
    form.setValue("client.province", selected.province || "", { shouldDirty: true, shouldValidate: true });
    form.setValue("client.taxCountryCode", selected.taxCountryCode || "ES", { shouldDirty: true, shouldValidate: true });
    form.setValue("client.taxIdType", selected.taxIdType || "", { shouldDirty: true, shouldValidate: true });
    form.setValue("client.email", selected.email || "", { shouldDirty: true, shouldValidate: true });
    form.setValue("client.contactPerson", selected.contactPerson || "", { shouldDirty: true, shouldValidate: true });
  };

  const clearClientData = () => {
    setSelectedClientOptionId("");
    setClientModuleConfirmed(false);
    setClientMoreDetailsOpen(false);
    form.setValue("client.name", "", { shouldDirty: true, shouldValidate: true });
    form.setValue("client.taxId", "", { shouldDirty: true, shouldValidate: true });
    form.setValue("client.address", "", { shouldDirty: true, shouldValidate: true });
    form.setValue("client.city", "", { shouldDirty: true, shouldValidate: true });
    form.setValue("client.province", "", { shouldDirty: true, shouldValidate: true });
    form.setValue("client.taxCountryCode", "ES", { shouldDirty: true, shouldValidate: true });
    form.setValue("client.taxIdType", "", { shouldDirty: true, shouldValidate: true });
    form.setValue("client.email", "", { shouldDirty: true, shouldValidate: true });
    form.setValue("client.contactPerson", "", { shouldDirty: true, shouldValidate: true });
  };

  const applyClientByOptionId = (optionId: string) => {
    const safeOptionId = String(optionId || "").trim();
    setSelectedClientOptionId(safeOptionId);
    if (safeOptionId) {
      setClientMoreDetailsOpen(true);
    }

    if (!safeOptionId) {
      clearClientData();
      return;
    }

    const selected = clientOptions.find((option) => option.optionId === safeOptionId)?.client;
    if (!selected) {
      setClientModuleConfirmed(false);
      return;
    }

    replaceClientData(selected);
    setClientModuleConfirmed(false);
  };

  const applyClientByName = (name: string) => {
    const safeName = String(name || "").trim();
    if (!safeName) {
      return;
    }
    const selectedOption = clientOptions.find((option) => sameClientName(option.client.name || "", safeName));
    if (!selectedOption) {
      return;
    }
    setSelectedClientOptionId(selectedOption.optionId);
    setClientMoreDetailsOpen(true);
    replaceClientData(selectedOption.client);
    setClientModuleConfirmed(false);
  };

  const confirmClientModule = useCallback(() => {
    setClientModuleConfirmed(true);
    setClientMoreDetailsOpen(false);
  }, []);

  const submit = form.handleSubmit(async (values) => {
    await saveMutation.mutateAsync(values as InvoiceDocument);
  });

  const loadBySelectedHistory = () => {
    const safeRecordId = effectiveSelectedHistoryRecordId;
    if (!safeRecordId) {
      return;
    }
    loadMutation.mutate(safeRecordId);
  };

  const openOfficialOutput = useCallback(
    async (kind: OfficialDocumentOutputKind) => {
      const id = String(serverRecordId || "").trim();
      if (!id) {
        return;
      }
      setOfficialOutputError(null);
      setOfficialOutputLoading(kind);
      try {
        const result = await openOfficialDocumentInNewTab(id, kind);
        if (!result.ok) {
          setOfficialOutputError(result.message);
        }
      } finally {
        setOfficialOutputLoading(null);
      }
    },
    [serverRecordId],
  );

  const duplicateDocument = () => {
    const wasAck = fiscalIrpfChoiceAcknowledgedRef.current;
    const wasClientConfirm = clientModuleConfirmedRef.current;
    const current = form.getValues();
    const copy = { ...current, number: "" };
    setServerRecordId("");
    setRecordIdInput("");
    setSelectedHistoryRecordId("");
    setOfficialOutputError(null);
    form.reset(copy);
    setFiscalIrpfChoiceAcknowledged(wasAck);
    setClientModuleConfirmed(wasClientConfirm);
    setNumberAvailabilityText("Copia lista. Edita el número y guarda para crear nuevo documento.");
    setNumberAvailabilityTone("neutral");
  };

  const repeatLastSetup = () => {
    const snap = lastSavedSnapshotRef.current;
    if (!snap) {
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    const copy: InvoiceDocument = {
      ...snap,
      number: "",
      numberEnd: "",
      issueDate: today,
      dueDate: "",
      reference: "",
      accounting: { ...snap.accounting, status: "ENVIADA" },
    };
    setServerRecordId("");
    setRecordIdInput("");
    setSelectedHistoryRecordId("");
    setOfficialOutputError(null);
    form.reset(copy);
    setFiscalIrpfChoiceAcknowledged(true);
    setClientModuleConfirmed(true);
    setNumberAvailabilityText(getDocLabels(snap.type).repeatReady);
    setNumberAvailabilityTone("neutral");
  };

  return {
    form,
    submit,
    totals,
    itemsArray,
    profileOptions,
    selectedProfile,
    activeTemplateProfileId,
    applyTemplateProfile,
    duplicateDocument,
    hasLastSetup,
    repeatLastSetup,
    taxValidation,
    applyWithholdingMode,
    commitFiscalIrpfChoiceFromInput,
    workflowChecklist,
    clientOptions,
    clients: clientsQuery.data ?? [],
    ensureDefaults,
    applyClientByName,
    applyClientByOptionId,
    clearClientData,
    selectedClientOptionId,
    clientMoreDetailsOpen,
    setClientMoreDetailsOpen,
    confirmClientModule,
    suggestNumber: () => suggestNumberMutation.mutate(),
    checkNumberAvailability: () => checkAvailabilityMutation.mutate(),
    saveMutation,
    loadMutation,
    suggestNumberMutation,
    checkAvailabilityMutation,
    numberAvailabilityText,
    numberAvailabilityTone,
    recordIdInput,
    setRecordIdInput,
    loadByRecordId: () => loadMutation.mutate(recordIdInput),
    profileDocumentReloadOptions,
    historyOptions,
    clientHistoryOptions,
    selectedHistoryRecordId: effectiveSelectedHistoryRecordId,
    setSelectedHistoryRecordId,
    loadBySelectedHistory,
    loadingHistory: historyQuery.isLoading,
    totalHistoryCount: historyQuery.data?.length ?? 0,
    serverRecordId,
    openOfficialOutput,
    officialOutputError,
    officialOutputLoading,
    canOpenOfficialOutput: Boolean(serverRecordId),
    officialHtmlPreviewVersion,
    workflowLayoutResetVersion,
    loadingConfig: configQuery.isLoading,
    liveDocument,
    isDirty: form.formState.isDirty,
    sessionScope,
    sessionScopePending,
    // Borradores
    draftMeta,
    draftRestored,
    restoreDraft,
    discardDraft,
  };
}
