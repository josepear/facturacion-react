import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { ProfileBadge } from "@/components/ui/ProfileBadge";
import { QuarterBadge } from "@/components/ui/QuarterBadge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { calculateTotals } from "@/domain/document/calculateTotals";
import type { HistoryInvoice } from "@/features/history/types/historyInvoice";
import { PageHeader } from "@/features/shared/components/PageHeader";
import { EmptyState } from "@/components/ui/empty-state";
import { InfoCallout } from "@/components/ui/info-callout";
import { SectionTitle } from "@/components/ui/section-title";
import { Select } from "@/components/ui/select";
import { getDocLabels } from "@/features/invoices/lib/docTypeLabels";
import { CLOSE } from "@/features/shared/lib/uiActionCopy";
import { InvoicePreviewListTrigger } from "@/features/shared/components/RecordListPreviewTriggers";
import { useSessionQuery } from "@/features/shared/hooks/useSessionQuery";
import { hasSendableRecipients, parseRecipientList } from "@/features/shared/lib/emailRecipients";
import { describeEmailSend, formatEmailSentAt } from "@/features/shared/lib/emailSendRecord";
import { isTemplateProfileInScope, resolveSessionScope } from "@/features/shared/lib/sessionScope";
import { ACCOUNTING_STATUS_OPTIONS, formatAccountingStatusLabel } from "@/features/shared/lib/accountingStatusOptions";
import {
  RECTIFICATION_MODE_OPTIONS,
  RECTIFICATION_REASON_OPTIONS,
  type RectificationModeValue,
  type RectificationReasonValue,
} from "@/features/shared/lib/rectificationOptions";
import { colorKeyForTemplateProfile } from "@/features/shared/lib/templateProfileLookup";
import { resolveCalendarQuarter, workbookQuarterRowToneClass } from "@/features/shared/lib/quarterVisual";
import { archiveDocument, archiveDocumentYear, fetchDocumentDetail, fetchRuntimeConfig } from "@/infrastructure/api/documentsApi";
import {
  fetchGmailOAuthStartUrl,
  fetchGmailStatus,
  sendGmailInvoice,
  sendGmailInvoiceBatch,
} from "@/infrastructure/api/gmailApi";
import { openGmailOAuthPopupAndWait } from "@/infrastructure/gmail/oauthPopup";
import { buildShareReportViewerUrl, postShareReport } from "@/infrastructure/api/exportReportsApi";
import { getErrorMessageFromUnknown } from "@/infrastructure/api/httpClient";
import { openOfficialDocumentInNewTab } from "@/infrastructure/api/openOfficialDocumentOutput";
import { fetchHistoryInvoices } from "@/infrastructure/api/historyApi";
import { deleteTrashEntries, fetchTrash, restoreTrashEntries } from "@/infrastructure/api/trashApi";
import { mapLegacyDocumentToForm } from "@/infrastructure/mappers/documentMapper";
import { formatCurrency } from "@/lib/utils";

function formatDate(value: string): string {
  const safe = String(value || "").trim();
  if (!safe) {
    return "-";
  }
  return safe;
}

export function HistoryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialSearch = String(searchParams.get("q") || "").trim();
  const initialType = String(searchParams.get("type") || "").trim();
  const initialYear = String(searchParams.get("year") || "").trim();
  const initialStatus = String(searchParams.get("status") || "").trim();
  const initialProfile = String(searchParams.get("profile") || "").trim();
  const initialRecordId = String(searchParams.get("recordId") || "").trim();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchTerm, setSearchTerm] = useState(initialSearch);
  const [filterType, setFilterType] = useState<"" | "factura" | "presupuesto" | "rectificativa">(
    initialType === "factura" || initialType === "presupuesto" || initialType === "rectificativa" ? initialType : "",
  );
  const [rectifyTarget, setRectifyTarget] = useState<HistoryInvoice | null>(null);
  const [rectifyMode, setRectifyMode] = useState<RectificationModeValue>("differences");
  const [rectifyReason, setRectifyReason] = useState<RectificationReasonValue>("R1");
  const [rectifyAnnulment, setRectifyAnnulment] = useState(false);
  const rectifyDialogRef = useRef<HTMLDialogElement>(null);
  const [filterYear, setFilterYear] = useState(initialYear);
  const [filterStatus, setFilterStatus] = useState(initialStatus);
  const [filterProfile, setFilterProfile] = useState(initialProfile);
  const [selectedRecordId, setSelectedRecordId] = useState(initialRecordId);
  const [archiveYear, setArchiveYear] = useState("");
  const [archiveProfileId, setArchiveProfileId] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [statusTone, setStatusTone] = useState<"neutral" | "success" | "error">("neutral");
  const [outputFeedback, setOutputFeedback] = useState<{ text: string; tone: "error" } | null>(null);
  const [officialOutputLoading, setOfficialOutputLoading] = useState<"html" | "pdf" | null>(null);
  const [recordIdCopyFeedback, setRecordIdCopyFeedback] = useState<{ text: string; tone: "success" | "error" } | null>(null);
  const [shareProfileId, setShareProfileId] = useState("");
  const [shareUrl, setShareUrl] = useState("");
  const [shareMessage, setShareMessage] = useState<{ text: string; tone: "neutral" | "success" | "error" } | null>(null);
  const [gmailDialog, setGmailDialog] = useState(false);
  const [gmailTo, setGmailTo] = useState("");
  const gmailRecipients = useMemo(() => parseRecipientList(gmailTo), [gmailTo]);
  const [gmailBodyText, setGmailBodyText] = useState("");
  const [gmailSentMessage, setGmailSentMessage] = useState("");
  const gmailDialogRef = useRef<HTMLDialogElement>(null);
  const [selectedRecordIds, setSelectedRecordIds] = useState<Set<string>>(() => new Set());
  const [gmailBatchDialog, setGmailBatchDialog] = useState(false);
  const [gmailBatchTo, setGmailBatchTo] = useState("");
  const gmailBatchRecipients = useMemo(() => parseRecipientList(gmailBatchTo), [gmailBatchTo]);
  const [gmailBatchBody, setGmailBatchBody] = useState("");
  const [gmailBatchMessage, setGmailBatchMessage] = useState("");
  const gmailBatchDialogRef = useRef<HTMLDialogElement>(null);

  const selectRecord = useCallback(
    (recordId: string) => {
      setSelectedRecordId(recordId);
      const next = new URLSearchParams(searchParams);
      const safeRecordId = String(recordId || "").trim();
      if (safeRecordId) {
        next.set("recordId", safeRecordId);
      } else {
        next.delete("recordId");
      }
      setSearchParams(next, { replace: true });
      setOutputFeedback(null);
      setRecordIdCopyFeedback(null);
    },
    [searchParams, setSearchParams],
  );

  const historyQuery = useQuery({
    queryKey: ["history-invoices"],
    queryFn: fetchHistoryInvoices,
  });

  const configQuery = useQuery({
    queryKey: ["runtime-config"],
    queryFn: fetchRuntimeConfig,
  });

  const sessionQuery = useSessionQuery();
  const profileOptions = useMemo(
    () => configQuery.data?.templateProfiles ?? [],
    [configQuery.data?.templateProfiles],
  );
  const sessionScope = useMemo(
    () => resolveSessionScope(sessionQuery.data, profileOptions),
    [sessionQuery.data, profileOptions],
  );
  const scopedProfileOptions = useMemo(
    () => profileOptions.filter((profile) => isTemplateProfileInScope(profile.id, sessionScope)),
    [profileOptions, sessionScope],
  );

  const trashQuery = useQuery({
    queryKey: ["trash"],
    queryFn: fetchTrash,
  });

  const detailQuery = useQuery({
    queryKey: ["document-detail", selectedRecordId],
    queryFn: () => fetchDocumentDetail(selectedRecordId),
    enabled: Boolean(
      selectedRecordId &&
      (historyQuery.data ?? []).some(
        (item) =>
          String(item.recordId || "").trim() === String(selectedRecordId || "").trim() &&
          isTemplateProfileInScope(String(item.templateProfileId || "").trim(), sessionScope),
      ),
    ),
  });
  useEffect(() => {
    const safeSelected = String(selectedRecordId || "").trim();
    if (!safeSelected) {
      return;
    }
    const inScope = (historyQuery.data ?? []).some(
      (item) =>
        String(item.recordId || "").trim() === safeSelected &&
        isTemplateProfileInScope(String(item.templateProfileId || "").trim(), sessionScope),
    );
    if (inScope) {
      return;
    }
    const timeoutId = globalThis.setTimeout(() => selectRecord(""), 0);
    return () => globalThis.clearTimeout(timeoutId);
  }, [historyQuery.data, selectedRecordId, sessionScope, selectRecord]);

  const toggleRecordSelection = (recordId: string, docType: string) => {
    if (docType !== "factura" && docType !== "rectificativa") {
      return;
    }
    setSelectedRecordIds((prev) => {
      const next = new Set(prev);
      if (next.has(recordId)) {
        next.delete(recordId);
      } else if (next.size >= 20) {
        return prev;
      } else {
        next.add(recordId);
      }
      return next;
    });
  };

  const clearSelection = () => setSelectedRecordIds(new Set());

  useEffect(() => {
    const dialog = rectifyDialogRef.current;
    if (!dialog) {
      return;
    }
    if (rectifyTarget) {
      dialog.showModal();
    } else {
      dialog.close();
    }
  }, [rectifyTarget]);

  const rectifiedByMap = useMemo(() => {
    const map = new Map<string, HistoryInvoice>();
    for (const item of historyQuery.data ?? []) {
      const originalId = String(item.rectification?.originalRecordId || "").trim();
      if (item.type === "rectificativa" && originalId) {
        map.set(originalId, item);
      }
    }
    return map;
  }, [historyQuery.data]);

  const confirmRectify = () => {
    if (!rectifyTarget) {
      return;
    }
    const params = new URLSearchParams({
      rectify: rectifyTarget.recordId,
      mode: rectifyAnnulment ? "differences" : rectifyMode,
      reason: rectifyReason,
      annulment: rectifyAnnulment ? "1" : "0",
    });
    setRectifyTarget(null);
    navigate(`/facturar?${params.toString()}`);
  };

  // Valores efectivos (fuera del alcance del usuario => se ignoran).
  const effectiveFilterProfile =
    filterProfile && isTemplateProfileInScope(filterProfile, sessionScope) ? filterProfile : "";
  const effectiveArchiveProfileId =
    archiveProfileId && isTemplateProfileInScope(archiveProfileId, sessionScope) ? archiveProfileId : "";
  const effectiveShareProfileId = (() => {
    const preferred = String(shareProfileId || "").trim();
    if (preferred && isTemplateProfileInScope(preferred, sessionScope)) {
      return preferred;
    }
    return effectiveFilterProfile;
  })();

  const filteredItems = useMemo(() => {
    const term = String(searchTerm || "").trim().toLowerCase();
    let items: HistoryInvoice[] = (historyQuery.data ?? []).filter((item) =>
      isTemplateProfileInScope(String(item.templateProfileId || "").trim(), sessionScope),
    );
    if (filterType) {
      items = items.filter((item) => item.type === filterType);
    }
    if (filterYear) {
      items = items.filter((item) => String(item.issueDate || "").startsWith(filterYear));
    }
    if (filterStatus) {
      items = items.filter((item) => String(item.status || "").toUpperCase() === filterStatus.toUpperCase());
    }
    if (effectiveFilterProfile) {
      items = items.filter((item) => item.templateProfileId === effectiveFilterProfile);
    }
    if (!term) {
      return items;
    }
    return items.filter((item) => {
      const recordId = String(item.recordId || "").toLowerCase();
      const number = String(item.number || "").toLowerCase();
      const client = String(item.clientName || "").toLowerCase();
      const typeLabel = String(item.typeLabel || "").toLowerCase();
      const typeRaw = String(item.type || "").toLowerCase();
      const profileLabel = String(item.templateProfileLabel || "").toLowerCase();
      return (
        recordId.includes(term) ||
        number.includes(term) ||
        client.includes(term) ||
        typeLabel.includes(term) ||
        typeRaw.includes(term) ||
        profileLabel.includes(term)
      );
    });
  }, [historyQuery.data, searchTerm, filterType, filterYear, filterStatus, effectiveFilterProfile, sessionScope]);

  const visibleFacturas = useMemo(
    () => filteredItems.filter((i) => i.type === "factura" || i.type === "rectificativa"),
    [filteredItems],
  );

  const facturaSliceIds = useMemo(() => visibleFacturas.slice(0, 20).map((i) => i.recordId), [visibleFacturas]);

  const toggleSelectAllVisibleFacturas = () => {
    setSelectedRecordIds((prev) => {
      const slice = filteredItems
        .filter((i) => i.type === "factura" || i.type === "rectificativa")
        .slice(0, 20)
        .map((i) => i.recordId);
      if (slice.length === 0) {
        return prev;
      }
      const allSelected = slice.every((id) => prev.has(id));
      if (allSelected) {
        const next = new Set(prev);
        for (const id of slice) {
          next.delete(id);
        }
        return next;
      }
      return new Set(slice);
    });
  };

  const selectedRows = useMemo(
    () =>
      filteredItems.filter(
        (i) => selectedRecordIds.has(i.recordId) && (i.type === "factura" || i.type === "rectificativa"),
      ),
    [filteredItems, selectedRecordIds],
  );

  const batchProfileIdSet = useMemo(
    () => new Set(selectedRows.map((r) => String(r.templateProfileId || "").trim()).filter(Boolean)),
    [selectedRows],
  );
  const batchProfileConflict = batchProfileIdSet.size > 1;
  const gmailBatchProfileId = String(selectedRows[0]?.templateProfileId || "").trim();

  const openedDocument = useMemo(() => {
    if (!detailQuery.data?.document) {
      return null;
    }
    const mapped = mapLegacyDocumentToForm(detailQuery.data.document);
    return {
      ...mapped,
      computedTotals: calculateTotals(mapped),
    };
  }, [detailQuery.data]);

  /** Fila del listado (incluye `gmailLastSend`; el detalle no lo devuelve). */
  const selectedHistoryItem = useMemo(
    () => (historyQuery.data ?? []).find((row) => row.recordId === selectedRecordId) ?? null,
    [historyQuery.data, selectedRecordId],
  );

  const years = useMemo(
    () =>
      Array.from(new Set((historyQuery.data ?? []).map((item) => String(item.issueDate || "").slice(0, 4)).filter(Boolean)))
        .sort((a, b) => b.localeCompare(a)),
    [historyQuery.data],
  );

  /** Solo lectura: `id` viene del detalle; `label` solo si coincide con `/api/config` ya cargado (sin inferir). */
  const documentProfileSummary = useMemo(() => {
    if (!openedDocument) {
      return null;
    }
    const id = String(openedDocument.templateProfileId || "").trim();
    if (!id) {
      return null;
    }
    const label = profileOptions.find((p) => p.id === id)?.label?.trim();
    return label ? `${label} (${id})` : id;
  }, [openedDocument, profileOptions]);

  const gmailProfileId = String(openedDocument?.templateProfileId || "").trim();

  const gmailStatusQuery = useQuery({
    queryKey: ["gmail-status", gmailProfileId],
    queryFn: () => fetchGmailStatus(gmailProfileId),
    enabled: Boolean(selectedRecordId && gmailProfileId),
    staleTime: 60_000,
  });

  const gmailConfigured = Boolean(gmailStatusQuery.data?.configured);
  const gmailConnected = Boolean(gmailStatusQuery.data?.connected);

  useEffect(() => {
    const el = gmailDialogRef.current;
    if (!el) {
      return;
    }
    if (gmailDialog) {
      if (typeof el.showModal === "function") {
        el.showModal();
      }
    } else if (typeof el.close === "function") {
      el.close();
    }
  }, [gmailDialog]);

  const gmailSendMutation = useMutation({
    mutationFn: () =>
      sendGmailInvoice({
        recordId: selectedRecordId,
        templateProfileId: gmailProfileId,
        to: gmailRecipients.normalized,
        bodyText: gmailBodyText || undefined,
      }),
    onSuccess: async (data) => {
      setGmailSentMessage(describeEmailSend(data.gmailLastSend) || getDocLabels(openedDocument?.type || "").gmailSentMessage);
      setGmailDialog(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["gmail-status", gmailProfileId] }),
        queryClient.invalidateQueries({ queryKey: ["history-invoices"] }),
        queryClient.invalidateQueries({ queryKey: ["document-detail", selectedRecordId] }),
      ]);
    },
    onError: (err) => {
      setGmailSentMessage(getErrorMessageFromUnknown(err));
    },
  });

  const gmailBatchStatusQuery = useQuery({
    queryKey: ["gmail-status-batch", gmailBatchProfileId],
    queryFn: () => fetchGmailStatus(gmailBatchProfileId),
    enabled: Boolean(gmailBatchProfileId && selectedRows.length > 0),
    staleTime: 60_000,
  });

  const gmailBatchConfigured = Boolean(gmailBatchStatusQuery.data?.configured);
  const gmailBatchConnected = Boolean(gmailBatchStatusQuery.data?.connected);

  useEffect(() => {
    const el = gmailBatchDialogRef.current;
    if (!el) {
      return;
    }
    if (gmailBatchDialog) {
      if (typeof el.showModal === "function") {
        el.showModal();
      }
    } else if (typeof el.close === "function") {
      el.close();
    }
  }, [gmailBatchDialog]);

  useEffect(() => {
    const onFocus = () => {
      void queryClient.invalidateQueries({ queryKey: ["gmail-status", gmailProfileId] });
      void queryClient.invalidateQueries({ queryKey: ["gmail-status-batch", gmailBatchProfileId] });
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [queryClient, gmailProfileId, gmailBatchProfileId]);

  const gmailBatchSendMutation = useMutation({
    mutationFn: () =>
      sendGmailInvoiceBatch({
        recordIds: selectedRows.map((r) => r.recordId),
        templateProfileId: gmailBatchProfileId,
        to: gmailBatchTo.trim() ? gmailBatchRecipients.normalized : undefined,
        bodyText: gmailBatchBody.trim() || undefined,
      }),
    onSuccess: async (data) => {
      setGmailBatchMessage(describeEmailSend(data.gmailLastSend) || "Correo enviado.");
      setGmailBatchDialog(false);
      clearSelection();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["history-invoices"] }),
        queryClient.invalidateQueries({ queryKey: ["document-detail"] }),
        queryClient.invalidateQueries({ queryKey: ["gmail-status-batch", gmailBatchProfileId] }),
      ]);
    },
    onError: (err) => {
      setGmailBatchMessage(getErrorMessageFromUnknown(err));
    },
  });

  const isAdmin =
    Boolean(sessionQuery.data?.authenticated) &&
    String(sessionQuery.data?.user?.role || "").trim().toLowerCase() === "admin";
  const trashDocumentItems = useMemo(
    () => (trashQuery.data?.items ?? []).filter((item) => item.category === "documentos"),
    [trashQuery.data?.items],
  );

  const rawHistoryCount = historyQuery.data?.length ?? 0;
  const hasActiveFilters = Boolean(filterType || filterYear || filterStatus || effectiveFilterProfile || String(searchTerm || "").trim());
  const selectionHiddenByFilters = Boolean(
    selectedRecordId && !filteredItems.some((item) => item.recordId === selectedRecordId),
  );
  const syncFiltersToUrl = (
    nextSearch: string,
    nextType: "" | "factura" | "presupuesto" | "rectificativa",
    nextYear: string,
    nextStatus: string,
    nextProfile: string,
  ) => {
    const next = new URLSearchParams(searchParams);
    const safeSearch = String(nextSearch || "").trim();
    const safeYear = String(nextYear || "").trim();
    const safeStatus = String(nextStatus || "").trim();
    const safeProfile = String(nextProfile || "").trim();
    if (safeSearch) { next.set("q", safeSearch); } else { next.delete("q"); }
    if (nextType) { next.set("type", nextType); } else { next.delete("type"); }
    if (safeYear) { next.set("year", safeYear); } else { next.delete("year"); }
    if (safeStatus) { next.set("status", safeStatus); } else { next.delete("status"); }
    if (safeProfile) { next.set("profile", safeProfile); } else { next.delete("profile"); }
    setSearchParams(next, { replace: true });
  };

  const copySelectedRecordId = async () => {
    const id = String(selectedRecordId || "").trim();
    if (!id) {
      return;
    }
    setRecordIdCopyFeedback(null);
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(id);
      } else {
        const ta = document.createElement("textarea");
        ta.value = id;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        if (!ok) {
          throw new Error("copy");
        }
      }
      setRecordIdCopyFeedback({ text: "Copiado al portapapeles.", tone: "success" });
    } catch {
      setRecordIdCopyFeedback({ text: "No se pudo copiar.", tone: "error" });
    }
    window.setTimeout(() => setRecordIdCopyFeedback(null), 2500);
  };

  const copyShareUrl = async () => {
    const url = String(shareUrl || "").trim();
    if (!url) {
      return;
    }
    setShareMessage(null);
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
        if (!ok) {
          throw new Error("copy");
        }
      }
      setShareMessage({ text: "Copiado al portapapeles.", tone: "success" });
    } catch {
      setShareMessage({ text: "No se pudo copiar.", tone: "error" });
    }
    window.setTimeout(() => setShareMessage(null), 2500);
  };

  const openOfficialOutput = async (kind: "html" | "pdf") => {
    if (!selectedRecordId) {
      return;
    }
    setOutputFeedback(null);
    setOfficialOutputLoading(kind);
    try {
      const result = await openOfficialDocumentInNewTab(selectedRecordId, kind);
      if (!result.ok) {
        setOutputFeedback({ text: result.message, tone: "error" });
      }
    } finally {
      setOfficialOutputLoading(null);
    }
  };

  const archiveDocumentMutation = useMutation({
    mutationFn: (recordId: string) => archiveDocument(recordId),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["history-invoices"] }),
        queryClient.invalidateQueries({ queryKey: ["trash"] }),
      ]);
      setStatusMessage("Documento archivado.");
      setStatusTone("success");
      selectRecord("");
    },
    onError: (error) => {
      setStatusMessage((error as Error).message || "No se pudo archivar el documento.");
      setStatusTone("error");
    },
  });

  const archiveYearMutation = useMutation({
    mutationFn: () => {
      const safeYear = String(archiveYear || "").trim();
      const safeProfileId = String(effectiveArchiveProfileId || "").trim();
      if (!safeYear) {
        throw new Error("Selecciona ejercicio.");
      }
      if (!safeProfileId) {
        throw new Error("Selecciona emisor.");
      }
      return archiveDocumentYear({ year: safeYear, templateProfileId: safeProfileId });
    },
    onSuccess: async (data) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["history-invoices"] }),
        queryClient.invalidateQueries({ queryKey: ["trash"] }),
      ]);
      const archived = Number(data?.archivedCount) || 0;
      const skipped = Number(data?.skippedRectifiedCount) || 0;
      const parts = [`${archived} documento${archived !== 1 ? "s" : ""} archivado${archived !== 1 ? "s" : ""}`];
      if (skipped > 0) {
        parts.push(`${skipped} factura${skipped !== 1 ? "s" : ""} rectificada${skipped !== 1 ? "s" : ""} conservada${skipped !== 1 ? "s" : ""} en historial`);
      }
      setStatusMessage(parts.join(". ") + ".");
      setStatusTone("success");
    },
    onError: (error) => {
      setStatusMessage((error as Error).message || "No se pudo archivar el ejercicio.");
      setStatusTone("error");
    },
  });

  const shareReportMutation = useMutation({
    mutationFn: () => {
      const pid = String(effectiveShareProfileId || "").trim();
      if (!pid) {
        throw new Error("Elige un emisor para el enlace.");
      }
      return postShareReport({
        templateProfileId: pid,
        year: filterYear || "all",
        quarter: "all",
        scope: "both",
        invoiceStatus: filterStatus || "all",
        client: "all",
        expenseDeductible: "all",
        vendor: "all",
        category: "all",
      });
    },
    onSuccess: (data) => {
      const token = String(data.token || "").trim();
      const reactUrl = token ? buildShareReportViewerUrl(token) : "";
      const legacyUrl = String(data.shareViewUrl || "").trim();
      const url = reactUrl || legacyUrl;
      setShareUrl(url);
      setShareMessage(
        url ? { text: "Enlace generado. Puedes copiarlo o abrirlo.", tone: "success" } : { text: "Respuesta sin URL.", tone: "error" },
      );
    },
    onError: (error) => {
      setShareUrl("");
      setShareMessage({ text: getErrorMessageFromUnknown(error), tone: "error" });
    },
  });

  const deleteTrashMutation = useMutation({
    mutationFn: (path: string) => deleteTrashEntries([path]),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["trash"] });
      setStatusMessage("Elemento borrado definitivamente de papelera.");
      setStatusTone("success");
    },
    onError: (error) => {
      setStatusMessage((error as Error).message || "No se pudo borrar de papelera.");
      setStatusTone("error");
    },
  });

  const restoreTrashMutation = useMutation({
    mutationFn: (path: string) => restoreTrashEntries([path]),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["trash"] });
      await queryClient.invalidateQueries({ queryKey: ["history"] });
      setStatusMessage("Documento restaurado al historial.");
      setStatusTone("success");
    },
    onError: (error) => {
      setStatusMessage((error as Error).message || "No se pudo restaurar.");
      setStatusTone("error");
    },
  });

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-6 py-8">
      <PageHeader
        title="Historial"
        description="Localiza documentos y reábrelos en Facturar para revisarlos o editarlos."
      />
      <p className="text-informative">
        Tenant: <span className="font-medium text-foreground">{sessionScope.tenantId || "-"}</span> · Emisores visibles:{" "}
        <span className="font-medium text-foreground">{sessionScope.visibleTemplateProfileIds.length}</span>
      </p>
      {!sessionScope.hasEmitterScope ? (
        <InfoCallout>Tu sesión no tiene emisores asignados para operar en Historial. Contacta con un administrador.</InfoCallout>
      ) : null}

      {sessionScope.hasEmitterScope ? <section className="grid gap-6 lg:grid-cols-[1.25fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Listado de documentos</CardTitle>
            <CardDescription>Fuente: contrato legacy de `GET /api/history`.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="grid gap-1">
                <span className="text-informative font-medium">Tipo de documento</span>
                <Select
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={filterType}
                  onChange={(event) => {
                    const nextType = event.target.value as "" | "factura" | "presupuesto" | "rectificativa";
                    setFilterType(nextType);
                    syncFiltersToUrl(searchTerm, nextType, filterYear, filterStatus, effectiveFilterProfile);
                  }}
                  aria-label="Filtrar por tipo de documento"
                >
                  <option value="">Todos</option>
                  <option value="factura">Factura</option>
                  <option value="presupuesto">Presupuesto</option>
                  <option value="rectificativa">Factura rectificativa</option>
                </Select>
              </div>
              <div className="grid gap-1">
                <span className="text-informative font-medium">Ejercicio (fecha emisión)</span>
                <Select
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={filterYear}
                  onChange={(event) => {
                    const nextYear = event.target.value;
                    setFilterYear(nextYear);
                    syncFiltersToUrl(searchTerm, filterType, nextYear, filterStatus, effectiveFilterProfile);
                  }}
                  aria-label="Filtrar por año de emisión"
                >
                  <option value="">Todos</option>
                  {years.map((year) => (
                    <option key={year} value={year}>
                      {year}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="grid gap-1">
                <span className="text-informative font-medium">Estado contable</span>
                <Select
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={filterStatus}
                  onChange={(event) => {
                    const nextStatus = event.target.value;
                    setFilterStatus(nextStatus);
                    syncFiltersToUrl(searchTerm, filterType, filterYear, nextStatus, effectiveFilterProfile);
                  }}
                  aria-label="Filtrar por estado contable"
                >
                  <option value="">Todos</option>
                  {ACCOUNTING_STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="grid gap-1">
                <span className="text-informative font-medium">Emisor</span>
                <Select
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={effectiveFilterProfile}
                  onChange={(event) => {
                    const nextProfile = event.target.value;
                    setFilterProfile(nextProfile);
                    if (nextProfile) {
                      setShareProfileId(nextProfile);
                    }
                    syncFiltersToUrl(searchTerm, filterType, filterYear, filterStatus, nextProfile);
                  }}
                  aria-label="Filtrar por emisor"
                >
                  <option value="">Todos</option>
                  {scopedProfileOptions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label || p.id}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <Input
              placeholder="Filtrar por número, cliente, emisor, recordId o tipo"
              value={searchTerm}
              onChange={(event) => {
                const nextSearch = event.target.value;
                setSearchTerm(nextSearch);
                syncFiltersToUrl(nextSearch, filterType, filterYear, filterStatus, effectiveFilterProfile);
              }}
              aria-label="Filtrar listado de historial"
            />
            {hasActiveFilters ? (
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setFilterType("");
                    setFilterYear("");
                    setFilterStatus("");
                    setFilterProfile("");
                    setSearchTerm("");
                    syncFiltersToUrl("", "", "", "", "");
                  }}
                >
                  Limpiar filtros
                </Button>
              </div>
            ) : null}
            <div className="grid gap-2 rounded-md border p-3">
              <p className="text-informative font-medium">Vista compartida (solo lectura)</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <Select
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={effectiveShareProfileId}
                  onChange={(event) => setShareProfileId(event.target.value)}
                  aria-label="Emisor para enlace compartido"
                >
                  <option value="">Elige emisor…</option>
                  {scopedProfileOptions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label || p.id}
                    </option>
                  ))}
                </Select>
                <Button
                  type="button"
                  variant="outline"
                  disabled={shareReportMutation.isPending || !scopedProfileOptions.length}
                  onClick={() => shareReportMutation.mutate()}
                >
                  {shareReportMutation.isPending ? "Generando…" : "Generar enlace"}
                </Button>
              </div>
              {shareUrl ? (
                <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                  <Input readOnly value={shareUrl} aria-label="URL de vista compartida" />
                  <Button type="button" variant="outline" onClick={() => copyShareUrl()}>
                    Copiar URL
                  </Button>
                </div>
              ) : null}
              {shareMessage ? (
                <p
                  className={
                    shareMessage.tone === "error"
                      ? "text-xs text-danger"
                      : shareMessage.tone === "success"
                        ? "text-xs text-success"
                        : "text-informative"
                  }
                >
                  {shareMessage.text}
                </p>
              ) : null}
            </div>
            {historyQuery.isSuccess ? (
              <p className="text-informative">
                Mostrando {filteredItems.length} de {rawHistoryCount} documento{rawHistoryCount === 1 ? "" : "s"}
                {rawHistoryCount === 0 ? " (lista vacía desde el servidor)" : ""}.
              </p>
            ) : null}
            <div className="max-h-[560px] overflow-auto rounded-md border">
              {filteredItems.some((i) => i.type === "factura" || i.type === "rectificativa") ? (
                <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/30 px-3 py-2 text-sm">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={facturaSliceIds.length > 0 && facturaSliceIds.every((id) => selectedRecordIds.has(id))}
                      onChange={toggleSelectAllVisibleFacturas}
                    />
                    <span>Seleccionar todas (facturas visibles)</span>
                  </label>
                  <span className="text-informative">{selectedRecordIds.size} seleccionada(s)</span>
                  {selectedRecordIds.size >= 20 ? (
                    <span className="text-xs text-warning">Máximo 20 facturas.</span>
                  ) : null}
                  {batchProfileConflict && selectedRows.length > 0 ? (
                    <span className="text-xs text-danger">Las facturas seleccionadas deben compartir el mismo emisor.</span>
                  ) : null}
                  {selectedRecordIds.size > 0 ? (
                    <Button type="button" variant="outline" size="sm" onClick={clearSelection}>
                      Limpiar selección
                    </Button>
                  ) : null}
                  {selectedRows.length > 0 &&
                  !batchProfileConflict &&
                  Boolean(gmailBatchProfileId) &&
                  gmailBatchConfigured &&
                  !gmailBatchConnected &&
                  selectedRows.length <= 20 ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={async () => {
                        setOutputFeedback(null);
                        try {
                          const { authUrl } = await fetchGmailOAuthStartUrl(gmailBatchProfileId);
                          await openGmailOAuthPopupAndWait(authUrl);
                          await queryClient.invalidateQueries({ queryKey: ["gmail-status-batch", gmailBatchProfileId] });
                        } catch (err) {
                          setOutputFeedback({ text: getErrorMessageFromUnknown(err), tone: "error" });
                        }
                      }}
                    >
                      Conectar Gmail (lote)
                    </Button>
                  ) : null}
                  {selectedRows.length > 0 &&
                  !batchProfileConflict &&
                  Boolean(gmailBatchProfileId) &&
                  gmailBatchConfigured &&
                  gmailBatchConnected &&
                  selectedRows.length <= 20 ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setGmailBatchTo("");
                        setGmailBatchBody("");
                        setGmailBatchMessage("");
                        setGmailBatchDialog(true);
                      }}
                    >
                      Enviar seleccionadas por Gmail
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {historyQuery.isLoading ? (
                <p className="p-3 text-informative">Cargando historial...</p>
              ) : historyQuery.isError ? (
                <p className="p-3 text-sm text-danger">
                  {(historyQuery.error as Error).message || "No se pudo cargar el historial. Revisa la conexión y vuelve a entrar en la página."}
                </p>
              ) : filteredItems.length ? (
                <ul className="divide-y">
                  {filteredItems.map((item) => {
                    const isActive = item.recordId === selectedRecordId;
                    const atSelectionLimit = selectedRecordIds.size >= 20 && !selectedRecordIds.has(item.recordId);
                    const qNorm = resolveCalendarQuarter("", String(item.issueDate || ""));
                    return (
                      <li
                        key={item.recordId}
                        className={`flex${
                          item.type === "presupuesto"
                            ? " bg-[#FFF176] dark:bg-amber-400/25"
                            : item.type === "factura"
                              ? " bg-[#CFD8DC] dark:bg-slate-400/15"
                              : item.type === "rectificativa"
                                ? " bg-[#F8D7DA] dark:bg-rose-500/20"
                                : ""
                        }`}
                      >
                        {item.type === "factura" || item.type === "rectificativa" ? (
                          <div
                            className={`flex shrink-0 items-start border-r border-border px-2 py-2 ${isActive ? "bg-primary" : ""}`}
                            onClick={(e) => e.stopPropagation()}
                            onKeyDown={(e) => e.stopPropagation()}
                            role="presentation"
                          >
                            <input
                              type="checkbox"
                              className="mt-1 h-4 w-4"
                              checked={selectedRecordIds.has(item.recordId)}
                              disabled={atSelectionLimit}
                              onChange={() => toggleRecordSelection(item.recordId, item.type)}
                              aria-label={getDocLabels(item.type).selectLabel(item.number || item.recordId)}
                            />
                          </div>
                        ) : null}
                        <button
                          type="button"
                          className={`min-w-0 flex-1 px-3 py-2 text-left text-sm transition-colors ${workbookQuarterRowToneClass(qNorm)} ${
                            isActive ? "bg-primary text-primary-foreground" : "hover:bg-accent"
                          }`}
                          onClick={() => selectRecord(item.recordId)}
                        >
                          <p className="flex flex-wrap items-center gap-2 font-medium">
                            <QuarterBadge
                              issueDate={String(item.issueDate || "")}
                              className={
                                isActive
                                  ? "!border-primary-foreground/40 !bg-primary-foreground/15 !text-primary-foreground"
                                  : undefined
                              }
                            />
                            <span>{item.number || "Sin número"}</span>
                          </p>
                          <p className={isActive ? "text-xs text-primary-foreground/85" : "text-informative"}>
                            {item.clientName || "Sin cliente"} · {item.typeLabel || item.type} · {formatDate(item.issueDate)}
                            {item.type === "rectificativa" && item.rectification?.originalNumber
                              ? ` · Rectifica a ${item.rectification.originalNumber}`
                              : ""}
                            {item.type !== "rectificativa" && rectifiedByMap.get(item.recordId)?.number
                              ? (
                                <>
                                  {" · "}
                                  <span className={isActive ? "" : "font-medium text-rose-600 dark:text-rose-400"}>
                                    Rectificada por {rectifiedByMap.get(item.recordId)?.number} — no computable
                                  </span>
                                </>
                              )
                              : ""}
                          </p>
                          <p className={isActive ? "text-xs text-primary-foreground/85" : "text-informative"}>
                            {formatCurrency(Number(item.total || 0))}
                            {item.templateProfileLabel ? (
                              <>
                                {" · "}
                                <ProfileBadge
                                  label={item.templateProfileLabel}
                                  colorKey={colorKeyForTemplateProfile(profileOptions, item.templateProfileId)}
                                />
                              </>
                            ) : null}
                            {item.status ? ` · ${formatAccountingStatusLabel(item.status)}` : ""}
                            {item.gmailLastSend?.sentAt ? (
                              <span title={describeEmailSend(item.gmailLastSend)}>
                                {" · "}Enviado {formatEmailSentAt(item.gmailLastSend.sentAt)}
                              </span>
                            ) : null}
                          </p>
                        </button>
                        <div
                          className={`flex shrink-0 items-center gap-1 border-l border-border px-1 py-1 ${
                            isActive ? "border-primary-foreground/25 bg-primary" : "bg-transparent"
                          }`}
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}
                          role="presentation"
                        >
                          {item.type === "factura" ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setRectifyTarget(item);
                                setRectifyMode("differences");
                                setRectifyReason("R1");
                                setRectifyAnnulment(false);
                              }}
                              title="Crear factura rectificativa de esta factura"
                              className={isActive ? "text-primary-foreground hover:text-primary-foreground/85" : undefined}
                            >
                              Rectificar
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => navigate(`/facturar?duplicateFrom=${item.recordId}`)}
                            title={getDocLabels(item.type).duplicateTitle}
                            className={isActive ? "text-primary-foreground hover:text-primary-foreground/85" : undefined}
                          >
                            Duplicar
                          </Button>
                          <InvoicePreviewListTrigger
                            recordId={item.recordId}
                            label={item.number || item.recordId}
                            docType={item.type}
                            className={isActive ? "text-primary-foreground hover:text-primary-foreground" : undefined}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : rawHistoryCount === 0 ? (
                <EmptyState>No hay documentos en el historial.</EmptyState>
              ) : (
                <div className="grid gap-3 p-3">
                  <p className="text-informative">
                    Ningún documento coincide con los filtros activos (tipo, ejercicio, estado, emisor o búsqueda).
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="w-fit"
                    onClick={() => {
                      setFilterType("");
                      setFilterYear("");
                      setFilterStatus("");
                      setFilterProfile("");
                      setSearchTerm("");
                      syncFiltersToUrl("", "", "", "", "");
                    }}
                  >
                    Limpiar filtros
                  </Button>
                </div>
              )}
            </div>
            <div className="grid gap-2 rounded-md border p-3">
              <p className="text-informative font-medium">Archivar ejercicio (emisor + año)</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <Select
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={archiveYear}
                  onChange={(event) => setArchiveYear(event.target.value)}
                >
                  <option value="">Selecciona ejercicio</option>
                  {years.map((year) => (
                    <option key={year} value={year}>
                      {year}
                    </option>
                  ))}
                </Select>
                <Select
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={effectiveArchiveProfileId}
                  onChange={(event) => setArchiveProfileId(event.target.value)}
                >
                  <option value="">Selecciona emisor</option>
                  {scopedProfileOptions.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.label || profile.id}
                    </option>
                  ))}
                </Select>
              </div>
              <Button
                type="button"
                variant="destructive"
                onClick={() => archiveYearMutation.mutate()}
                disabled={archiveYearMutation.isPending || !isAdmin}
              >
                {archiveYearMutation.isPending ? "Archivando..." : "Archivar ejercicio"}
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Documento abierto</CardTitle>
            <CardDescription>Detalle cargado con `GET /api/documents/detail`.</CardDescription>
            {selectedRecordId ? (
              <div className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 text-informative">
                    Seleccionado: <span className="font-mono break-all">{selectedRecordId}</span>
                  </p>
                  <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={() => void copySelectedRecordId()}>
                    Copiar recordId
                  </Button>
                </div>
                {recordIdCopyFeedback ? (
                  <p
                    className={`text-xs ${recordIdCopyFeedback.tone === "success" ? "text-success" : "text-danger"}`}
                  >
                    {recordIdCopyFeedback.text}
                  </p>
                ) : null}
              </div>
            ) : null}
          </CardHeader>
          <CardContent className="grid gap-3">
            {!selectedRecordId ? (
              <EmptyState>Selecciona un documento del listado para abrirlo.</EmptyState>
            ) : (
              <>
                {selectionHiddenByFilters ? (
                  <p className="text-informative">
                    Este documento no aparece en la lista filtrada; el detalle sigue disponible. Ajusta tipo, ejercicio o búsqueda para verlo en el listado.
                  </p>
                ) : null}
                {detailQuery.isLoading ? (
                  <p className="text-informative">Abriendo documento...</p>
                ) : detailQuery.error ? (
                  <p className="text-sm text-danger">{(detailQuery.error as Error).message || "No se pudo abrir el documento."}</p>
                ) : openedDocument ? (
              <>
                <div className="rounded-md border p-3 text-sm">
                  <p><strong>recordId:</strong> {selectedRecordId}</p>
                  {documentProfileSummary ? (
                    <p><strong>Emisor:</strong> {documentProfileSummary}</p>
                  ) : null}
                  {String(openedDocument.templateLayout || "").trim() ? (
                    <p><strong>Plantilla / layout:</strong> {String(openedDocument.templateLayout).trim()}</p>
                  ) : null}
                  <p><strong>Tipo:</strong> {openedDocument.type}</p>
                  <p><strong>Número:</strong> {openedDocument.number || "-"}</p>
                  <p><strong>Estado contable:</strong> {formatAccountingStatusLabel(openedDocument.accounting.status)}</p>
                  <p><strong>Fecha:</strong> {formatDate(openedDocument.issueDate)}</p>
                  <p><strong>Cliente:</strong> {openedDocument.client.name || "-"}</p>
                  <p><strong>Líneas:</strong> {openedDocument.items.length}</p>
                  <p><strong>Subtotal:</strong> {formatCurrency(openedDocument.computedTotals.subtotal)}</p>
                  <p><strong>Total:</strong> {formatCurrency(openedDocument.computedTotals.total)}</p>
                  {selectedHistoryItem?.gmailLastSend?.sentAt ? (
                    <p><strong>Último envío:</strong> {describeEmailSend(selectedHistoryItem.gmailLastSend)}</p>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    onClick={() => {
                      const profileId = String(openedDocument.templateProfileId || "").trim();
                      const query = profileId
                        ? `recordId=${encodeURIComponent(selectedRecordId)}&templateProfileId=${encodeURIComponent(profileId)}`
                        : `recordId=${encodeURIComponent(selectedRecordId)}`;
                      navigate(`/facturar?${query}`);
                    }}
                  >
                    {getDocLabels(openedDocument.type).editAction}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => openOfficialOutput("html")}
                    disabled={officialOutputLoading !== null}
                  >
                    {officialOutputLoading === "html" ? "Abriendo HTML..." : "Ver HTML oficial"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => openOfficialOutput("pdf")}
                    disabled={officialOutputLoading !== null}
                  >
                    {officialOutputLoading === "pdf" ? "Abriendo PDF..." : "Abrir PDF oficial"}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={() => archiveDocumentMutation.mutate(selectedRecordId)}
                    disabled={archiveDocumentMutation.isPending || !isAdmin}
                  >
                    {archiveDocumentMutation.isPending ? "Archivando..." : "Archivar documento"}
                  </Button>
                  {selectedRecordId && gmailConfigured && !gmailConnected ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={async () => {
                        setOutputFeedback(null);
                        try {
                          const { authUrl } = await fetchGmailOAuthStartUrl(gmailProfileId);
                          await openGmailOAuthPopupAndWait(authUrl);
                          await queryClient.invalidateQueries({ queryKey: ["gmail-status", gmailProfileId] });
                        } catch (err) {
                          setOutputFeedback({ text: getErrorMessageFromUnknown(err), tone: "error" });
                        }
                      }}
                    >
                      Conectar Gmail
                    </Button>
                  ) : null}
                  {selectedRecordId && gmailConfigured && gmailConnected ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setGmailTo(String(openedDocument.client.email || "").trim());
                        setGmailBodyText("");
                        setGmailSentMessage("");
                        setGmailDialog(true);
                      }}
                    >
                      Enviar por Gmail
                    </Button>
                  ) : null}
                </div>
                {outputFeedback ? (
                  <p className="text-sm text-danger">{outputFeedback.text}</p>
                ) : null}
              </>
                ) : (
                  <EmptyState>Sin datos de documento.</EmptyState>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </section> : null}

      {sessionScope.hasEmitterScope ? <Card>
        <CardHeader>
          <CardTitle>Papelera documentos</CardTitle>
          <CardDescription>
            Restaura documentos al historial o bórralos definitivamente. Solo administradores.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {!isAdmin ? (
            <p className="text-informative">Sin permisos: solo los administradores pueden gestionar la papelera.</p>
          ) : null}
          <div className="max-h-[400px] overflow-auto rounded-md border">
            {trashQuery.isLoading ? (
              <p className="p-3 text-informative">Cargando papelera...</p>
            ) : trashDocumentItems.length ? (
              <ul className="divide-y">
                {trashDocumentItems.slice(0, 60).map((item) => {
                  const typeLabel = item.meta?.type
                    ? ({ factura: "Factura", rectificativa: "Rectificativa", presupuesto: "Presupuesto" }[item.meta.type] || item.meta.type)
                    : "";
                  const displayName = item.meta?.number
                    ? `${item.meta.number}`
                    : item.path.split("/").pop()?.replace(/\.json$/u, "") || item.path;
                  const clientName = item.meta?.clientName || "";
                  return (
                  <li key={item.path} className="flex items-center gap-2 px-3 py-2 text-sm">
                    <div className="min-w-0 flex-1">
                      <span className="block truncate font-medium">
                        {typeLabel ? `${typeLabel}: ` : ""}{displayName}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {[clientName, item.meta?.issueDate, item.meta?.total != null ? `${Number(item.meta.total).toFixed(2)} €` : ""].filter(Boolean).join(" · ") || item.path}
                      </span>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-xs"
                        onClick={async () => {
                          try {
                            const result = await openOfficialDocumentInNewTab(item.path, "html");
                            if (!result.ok) {
                              setStatusMessage(result.message);
                              setStatusTone("error");
                            }
                          } catch {
                            setStatusMessage("No se pudo previsualizar.");
                            setStatusTone("error");
                          }
                        }}
                      >
                        Ver
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="text-xs"
                        onClick={() => {
                          if (window.confirm(`¿Restaurar "${displayName}" al historial?`)) {
                            restoreTrashMutation.mutate(item.path);
                          }
                        }}
                        disabled={!isAdmin || restoreTrashMutation.isPending || deleteTrashMutation.isPending}
                      >
                        Restaurar
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        className="text-xs"
                        onClick={() => {
                          if (window.confirm(`¿Borrar "${displayName}" definitivamente?`)) {
                            deleteTrashMutation.mutate(item.path);
                          }
                        }}
                        disabled={!isAdmin || deleteTrashMutation.isPending || restoreTrashMutation.isPending}
                      >
                        Borrar
                      </Button>
                    </div>
                  </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState>No hay documentos en papelera.</EmptyState>
            )}
          </div>
          {statusMessage ? (
            <p
              className={
                statusTone === "error"
                  ? "text-sm text-danger"
                  : statusTone === "success"
                    ? "text-sm text-success"
                    : "text-informative"
              }
            >
              {statusMessage}
            </p>
          ) : null}
        </CardContent>
      </Card> : null}

      <dialog
        ref={rectifyDialogRef}
        onClose={() => setRectifyTarget(null)}
        className="fixed left-1/2 top-1/2 z-[60] max-h-[90vh] -translate-x-1/2 -translate-y-1/2 overflow-auto bg-background text-foreground shadow-lg backdrop:bg-black/50"
        style={{ borderRadius: 8, padding: 24, maxWidth: 520, width: "92vw", border: "1px solid #ccc" }}
      >
        <SectionTitle style={{ margin: "0 0 8px", fontSize: "1rem", fontWeight: 600 }}>
          Nueva factura rectificativa
        </SectionTitle>
        <p className="text-sm text-informative">
          Rectifica a <strong>{rectifyTarget?.number || "sin número"}</strong> ({rectifyTarget?.clientName || "sin cliente"}).
          La factura original se conserva.
        </p>
        <div className="mt-4 grid gap-3">
          <label className="grid gap-1 text-sm">
            Modalidad
            <Select
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              value={rectifyMode}
              onChange={(event) => setRectifyMode(event.target.value as RectificationModeValue)}
            >
              {RECTIFICATION_MODE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </label>
          <label className="grid gap-1 text-sm">
            Motivo
            <Select
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              value={rectifyReason}
              onChange={(event) => setRectifyReason(event.target.value as RectificationReasonValue)}
            >
              {RECTIFICATION_REASON_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={rectifyAnnulment}
              onChange={(event) => setRectifyAnnulment(event.target.checked)}
            />
            <span>Anulación total (importes en negativo)</span>
          </label>
          <p className="text-xs text-informative">
            Se abrirá Facturar con un borrador de rectificativa para revisar importes y guardar.
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setRectifyTarget(null)}>
              {CLOSE}
            </Button>
            <Button type="button" onClick={confirmRectify}>
              Crear borrador
            </Button>
          </div>
        </div>
      </dialog>

      <dialog
        ref={gmailBatchDialogRef}
        onClose={() => setGmailBatchDialog(false)}
        className="fixed left-1/2 top-1/2 z-[60] max-h-[90vh] -translate-x-1/2 -translate-y-1/2 overflow-auto bg-background text-foreground shadow-lg backdrop:bg-black/50"
        style={{ borderRadius: 8, padding: 24, maxWidth: 480, width: "90vw", border: "1px solid #ccc" }}
      >
        <SectionTitle style={{ margin: "0 0 16px", fontSize: "1rem", fontWeight: 600 }}>Enviar facturas por Gmail (lote)</SectionTitle>
        <div style={{ display: "grid", gap: 12 }}>
          <label style={{ display: "grid", gap: 4, fontSize: "0.875rem" }}>
            Para (opcional, uno o varios separados por comas)
            <input
              type="text"
              inputMode="email"
              value={gmailBatchTo}
              onChange={(e) => setGmailBatchTo(e.target.value)}
              placeholder="Vacío = correo de cada cliente. Varios: a@x.com, b@y.com"
              style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ccc", fontSize: "0.875rem" }}
            />
            {gmailBatchTo.trim() && gmailBatchRecipients.error ? (
              <span style={{ color: "#dc2626", fontSize: "0.8125rem" }}>{gmailBatchRecipients.error}</span>
            ) : null}
          </label>
          <label style={{ display: "grid", gap: 4, fontSize: "0.875rem" }}>
            Mensaje (opcional)
            <textarea
              value={gmailBatchBody}
              onChange={(e) => setGmailBatchBody(e.target.value)}
              rows={4}
              placeholder="Texto adicional del correo..."
              style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ccc", fontSize: "0.875rem", resize: "vertical" }}
            />
          </label>
          {gmailBatchMessage ? (
            <p
              style={{
                fontSize: "0.875rem",
                color: gmailBatchSendMutation.isError ? "#dc2626" : "#16a34a",
                margin: 0,
              }}
            >
              {gmailBatchMessage}
            </p>
          ) : null}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <Button type="button" variant="ghost" onClick={() => setGmailBatchDialog(false)}>
              {CLOSE}
            </Button>
            <Button
              type="button"
              disabled={
                (gmailBatchTo.trim() !== "" && !hasSendableRecipients(gmailBatchRecipients)) ||
                gmailBatchSendMutation.isPending
              }
              onClick={() => gmailBatchSendMutation.mutate()}
            >
              {gmailBatchSendMutation.isPending ? "Enviando..." : "Enviar"}
            </Button>
          </div>
        </div>
      </dialog>

      <dialog
        ref={gmailDialogRef}
        onClose={() => setGmailDialog(false)}
        style={{ borderRadius: 8, padding: 24, maxWidth: 480, width: "90vw", border: "1px solid #ccc" }}
      >
        <SectionTitle style={{ margin: "0 0 16px", fontSize: "1rem", fontWeight: 600 }}>{getDocLabels(openedDocument?.type || "").gmailDialogTitle}</SectionTitle>
        <div style={{ display: "grid", gap: 12 }}>
          <label style={{ display: "grid", gap: 4, fontSize: "0.875rem" }}>
            Para (uno o varios, separados por comas)
            <input
              type="text"
              inputMode="email"
              value={gmailTo}
              onChange={(e) => setGmailTo(e.target.value)}
              placeholder="cliente@ejemplo.com, otro@ejemplo.com"
              style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ccc", fontSize: "0.875rem" }}
            />
            {gmailTo.trim() && gmailRecipients.error ? (
              <span style={{ color: "#dc2626", fontSize: "0.8125rem" }}>{gmailRecipients.error}</span>
            ) : null}
          </label>
          <label style={{ display: "grid", gap: 4, fontSize: "0.875rem" }}>
            Mensaje (opcional)
            <textarea
              value={gmailBodyText}
              onChange={(e) => setGmailBodyText(e.target.value)}
              rows={4}
              placeholder="Texto adicional del correo..."
              style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ccc", fontSize: "0.875rem", resize: "vertical" }}
            />
          </label>
          {gmailSentMessage ? (
            <p
              style={{
                fontSize: "0.875rem",
                color: gmailSendMutation.isError ? "#dc2626" : "#16a34a",
                margin: 0,
              }}
            >
              {gmailSentMessage}
            </p>
          ) : null}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <Button type="button" variant="ghost" onClick={() => setGmailDialog(false)}>
              {CLOSE}
            </Button>
            <Button
              type="button"
              disabled={!hasSendableRecipients(gmailRecipients) || gmailSendMutation.isPending}
              onClick={() => gmailSendMutation.mutate()}
            >
              {gmailSendMutation.isPending ? "Enviando..." : "Enviar"}
            </Button>
          </div>
        </div>
      </dialog>
    </main>
  );
}
