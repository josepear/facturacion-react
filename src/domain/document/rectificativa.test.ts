import { describe, expect, it } from "vitest";

import { createEmptyDocument } from "@/domain/document/defaults";
import { invoiceDocumentSchema } from "@/domain/document/schemas";
import type { InvoiceDocument } from "@/domain/document/types";
import { mapFormToLegacyDocument, mapLegacyDocumentToForm } from "@/infrastructure/mappers/documentMapper";

function buildDocument(patch: Partial<InvoiceDocument> = {}): InvoiceDocument {
  const base = createEmptyDocument();
  return {
    ...base,
    templateProfileId: "perfil-test",
    type: "factura",
    number: "FACT_TST_1-2026",
    issueDate: "2026-12-02",
    client: { ...base.client, name: "Cliente", taxId: "B12345678" },
    items: [{ concept: "Servicio", description: "", quantity: 1, unitPrice: 100, unitLabel: "" }],
    accounting: { ...base.accounting, status: "ENVIADA" },
    ...patch,
  };
}

const rectification = {
  originalRecordId: "documentos/2026/facturas/fact-1.json",
  originalNumber: "FACT_TST_1-2026",
  originalIssueDate: "2026-11-15",
  mode: "differences" as const,
  reasonCode: "R1" as const,
  reasonText: "Error de importe",
  annulment: false,
};

describe("facturas rectificativas (dominio)", () => {
  it("rechaza importes negativos en una factura normal", () => {
    const result = invoiceDocumentSchema.safeParse(
      buildDocument({ items: [{ concept: "Abono", description: "", quantity: 1, unitPrice: -100, unitLabel: "" }] }),
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => /negativos solo se permiten/i.test(issue.message))).toBe(true);
    }
  });

  it("acepta importes negativos en una rectificativa por diferencias", () => {
    const result = invoiceDocumentSchema.safeParse(
      buildDocument({
        type: "rectificativa",
        rectification,
        items: [{ concept: "Abono", description: "", quantity: 1, unitPrice: -100, unitLabel: "" }],
      }),
    );
    expect(result.success).toBe(true);
  });

  it("exige la referencia a la factura original", () => {
    const result = invoiceDocumentSchema.safeParse(
      buildDocument({
        type: "rectificativa",
        rectification: { ...rectification, originalNumber: "", originalIssueDate: "" },
      }),
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      const paths = result.error.issues.map((issue) => issue.path.join("."));
      expect(paths).toContain("rectification.originalNumber");
      expect(paths).toContain("rectification.originalIssueDate");
    }
  });

  it("exige describir el motivo cuando es «otro»", () => {
    const result = invoiceDocumentSchema.safeParse(
      buildDocument({
        type: "rectificativa",
        rectification: { ...rectification, reasonCode: "other", reasonText: "" },
      }),
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.path.join(".") === "rectification.reasonText")).toBe(true);
    }
  });

  it("acepta el motivo R8 (modificación de concepto y/o importe)", () => {
    const result = invoiceDocumentSchema.safeParse(
      buildDocument({
        type: "rectificativa",
        rectification: { ...rectification, reasonCode: "R8" },
      }),
    );
    expect(result.success).toBe(true);
  });

  it("rechaza anulación total con modalidad por sustitución", () => {
    const result = invoiceDocumentSchema.safeParse(
      buildDocument({
        type: "rectificativa",
        rectification: { ...rectification, annulment: true, mode: "replacement" },
      }),
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.path.join(".") === "rectification.mode")).toBe(true);
    }
  });

  it("acepta NIF/CIF con guion o espacios", () => {
    for (const taxId of ["G-76371350", "54065220-V", "B 12345678", "G55431746"]) {
      const result = invoiceDocumentSchema.safeParse(
        buildDocument({ client: { ...buildDocument().client, taxId } }),
      );
      expect(result.success, taxId).toBe(true);
    }
  });

  it("rechaza un NIF/CIF con formato inválido", () => {
    const result = invoiceDocumentSchema.safeParse(
      buildDocument({ client: { ...buildDocument().client, taxId: "1234" } }),
    );
    expect(result.success).toBe(false);
  });

  it("el mapper conserva tipo y datos de rectificación", () => {
    const legacy = mapFormToLegacyDocument(
      buildDocument({ type: "rectificativa", rectification }),
    );
    expect(legacy.type).toBe("rectificativa");
    expect(legacy.rectification.originalNumber).toBe("FACT_TST_1-2026");

    const back = mapLegacyDocumentToForm(legacy);
    expect(back.type).toBe("rectificativa");
    expect(back.rectification.reasonCode).toBe("R1");
    expect(back.rectification.mode).toBe("differences");
  });
});
