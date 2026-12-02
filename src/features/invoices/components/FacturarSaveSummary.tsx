import type { ReactNode } from "react";

import type { CalculatedTotals, InvoiceDocument } from "@/domain/document/types";
import { formatCurrency } from "@/lib/utils";

type FacturarSaveSummaryProps = {
  document: InvoiceDocument;
  profileLabel: string;
  lineTotals: CalculatedTotals["items"];
};

function typeLabel(type: InvoiceDocument["type"]): string {
  if (type === "factura") return "Factura";
  if (type === "presupuesto") return "Presupuesto";
  if (type === "rectificativa") return "Factura rectificativa";
  return "Sin elegir";
}

function accountingStatusLabel(status: string): string {
  const u = String(status || "").toUpperCase();
  if (u === "ENVIADA") return "Enviada";
  if (u === "COBRADA") return "Cobrada";
  if (u === "CANCELADA") return "Cancelada";
  return "Sin elegir";
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-0.5">
      <span className="w-[8rem] shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-[7rem] flex-1 font-medium text-foreground">{children}</span>
    </div>
  );
}

export function FacturarSaveSummary({ document, profileLabel, lineTotals }: FacturarSaveSummaryProps) {
  const w = document.withholdingRate;
  const irpfPct = Number(w || 0);

  return (
    <section className="rounded-2xl border border-sky-200 bg-sky-50 p-4 shadow-sm dark:border-sky-900 dark:bg-sky-950/20">
      <h3 className="mb-3 text-sm font-semibold text-foreground">Resumen antes de guardar</h3>
      <div className="grid gap-3 text-sm">
        <div className="space-y-2 border-b border-border pb-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Emisor</p>
          <Row label="Emisor">{profileLabel.trim() || "—"}</Row>
          <Row label="Plantilla">{String(document.templateLayout || "").trim() || "—"}</Row>
          <Row label="Pago">{String(document.paymentMethod || "").trim() || "—"}</Row>
          <Row label="Cuenta">
            {document.type === "rectificativa" && document.hideBankAccount
              ? "Oculta en la factura"
              : String(document.bankAccount || "").trim() || "—"}
          </Row>
        </div>

        <div className="space-y-2 border-b border-border pb-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Documento</p>
          <Row label="Tipo">{typeLabel(document.type)}</Row>
          <Row label="Estado contable">{accountingStatusLabel(document.accounting.status)}</Row>
          <Row label="Número">{String(document.number || "").trim() || "—"}</Row>
          <Row label="Serie">{String(document.series || "").trim() || "—"}</Row>
          <Row label="Emisión">{String(document.issueDate || "").trim() || "—"}</Row>
          <Row label="Vencimiento">{String(document.dueDate || "").trim() || "—"}</Row>
          <Row label="Referencia">{String(document.reference || "").trim() || "—"}</Row>
          <Row label="Cálculo conceptos">
            {document.totalsBasis === "gross" ? "Por bruto (importe manual)" : "Por líneas"}
          </Row>
          {document.totalsBasis === "gross" ? (
            <Row label="Importe bruto">{formatCurrency(Number(document.manualGrossSubtotal || 0))}</Row>
          ) : null}
        </div>

        <div className="space-y-2 border-b border-border pb-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Cliente</p>
          <Row label="Nombre">{String(document.client?.name || "").trim() || "—"}</Row>
          <Row label="CIF/NIF">{String(document.client?.taxId || "").trim() || "—"}</Row>
          <Row label="Ciudad">{String(document.client?.city || "").trim() || "—"}</Row>
          <Row label="Email">{String(document.client?.email || "").trim() || "—"}</Row>
        </div>

        <div className="space-y-2 border-b border-border pb-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Fiscal</p>
          <Row label="IGIC">{`${Number(document.taxRate ?? 0).toFixed(2)} %`}</Row>
          <Row label="IRPF">{irpfPct > 0 ? `${irpfPct} %` : "Sin retención"}</Row>
        </div>

        <div className="space-y-2 border-b border-border pb-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Importes</p>
          <Row label="Bruto">{formatCurrency(document.subtotal)}</Row>
          <Row label="IGIC">{formatCurrency(document.taxAmount)}</Row>
          <Row label="IRPF">{formatCurrency(document.withholdingAmount)}</Row>
          <Row label="Total">{formatCurrency(document.total)}</Row>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Líneas</p>
          {lineTotals.length ? (
            <ul className="grid list-none gap-1.5 pl-0">
              {lineTotals.map((line, index) => {
                const title = String(line.concept || "").trim() || String(line.description || "").trim() || `Línea ${index + 1}`;
                return (
                  <li key={`${title}-${index}`} className="flex flex-wrap justify-between gap-2 text-sm">
                    <span className="min-w-0 flex-1 break-words">{title}</span>
                    <span className="shrink-0 tabular-nums">
                      {document.totalsBasis === "gross" ? "—" : formatCurrency(line.total)}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-muted-foreground">Sin líneas.</p>
          )}
        </div>
      </div>
    </section>
  );
}
