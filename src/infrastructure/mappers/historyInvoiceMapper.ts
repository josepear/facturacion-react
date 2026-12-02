import type { HistoryInvoice } from "@/domain/history/types";
import type { HistoryInvoiceDto } from "@/infrastructure/api/historyInvoiceDto";

export function mapHistoryInvoiceDtoToDomain(dto: HistoryInvoiceDto): HistoryInvoice {
  return {
    recordId: dto.recordId,
    type: dto.type,
    typeLabel: dto.typeLabel,
    number: dto.number,
    clientName: dto.clientName,
    issueDate: dto.issueDate,
    total: dto.total,
    savedAt: dto.savedAt,
    status: dto.status,
    templateProfileId: dto.templateProfileId,
    templateProfileLabel: dto.templateProfileLabel,
    gmailLastSend: dto.gmailLastSend ?? null,
    rectification: dto.rectification
      ? {
          originalRecordId: String(dto.rectification.originalRecordId || ""),
          originalNumber: String(dto.rectification.originalNumber || ""),
          originalIssueDate: String(dto.rectification.originalIssueDate || ""),
          mode: String(dto.rectification.mode || "differences"),
          reasonCode: String(dto.rectification.reasonCode || "R1"),
          reasonText: String(dto.rectification.reasonText || ""),
          annulment: Boolean(dto.rectification.annulment),
        }
      : null,
  };
}

export function mapHistoryInvoiceDtosToDomain(dtos: HistoryInvoiceDto[]): HistoryInvoice[] {
  return dtos.map(mapHistoryInvoiceDtoToDomain);
}
