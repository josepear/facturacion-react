import { z } from "zod";

const spanishTaxIdPattern = /^[A-Za-z0-9][0-9]{7}[A-Za-z0-9]$/;
const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/;

/** Acepta NIF/CIF con separadores habituales (G-76371350, 54065220-V, B 12345678). */
function isValidSpanishTaxId(value: string) {
  const normalized = String(value || "").replace(/[\s.-]/g, "");
  return spanishTaxIdPattern.test(normalized);
}

export const invoiceItemSchema = z.object({
  concept: z.string().trim(),
  description: z.string().trim(),
  quantity: z.number().nonnegative("La cantidad no puede ser negativa."),
  unitPrice: z.number(),
  lineTotal: z.number().optional(),
  unitLabel: z.string().trim().optional(),
  hidePerPersonSubtotalInBudget: z.boolean().optional(),
});

export const invoiceClientSchema = z.object({
  name: z.string().trim().min(1, "El cliente es obligatorio."),
  taxId: z
    .string()
    .trim()
    .min(1, "El NIF/CIF es obligatorio.")
    .refine(isValidSpanishTaxId, "Formato de NIF/CIF no válido."),
  taxIdType: z.string().trim(),
  taxCountryCode: z.string().trim(),
  address: z.string().trim(),
  city: z.string().trim(),
  province: z.string().trim(),
  email: z.string().trim().email("Formato de email no válido.").or(z.literal("")),
  contactPerson: z.string().trim(),
});

export const invoiceAccountingSchema = z.object({
  status: z.union([z.literal(""), z.enum(["ENVIADA", "COBRADA", "CANCELADA"])]),
  paymentDate: z.string().trim(),
  quarter: z.string().trim(),
  invoiceId: z.string().trim(),
  netCollected: z.number(),
  taxes: z.string().trim(),
});

export const documentRectificationSchema = z.object({
  originalRecordId: z.string().trim(),
  originalNumber: z.string().trim(),
  originalIssueDate: z.string().trim(),
  mode: z.enum(["differences", "replacement"]),
  reasonCode: z.enum(["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "R9", "other"]),
  reasonText: z.string().trim(),
  annulment: z.boolean(),
});

export const invoiceDocumentSchema = z.object({
  type: z.union([z.literal(""), z.literal("factura"), z.literal("presupuesto"), z.literal("rectificativa")]),
  templateProfileId: z.string().trim().min(1, "Falta el emisor (plantilla)."),
  tenantId: z.string().trim(),
  number: z.string().trim(),
  numberEnd: z.string().trim(),
  series: z.string().trim(),
  issueDate: z.string().trim().min(1, "La fecha de emisión es obligatoria.").regex(isoDatePattern, "Formato de fecha no válido (YYYY-MM-DD)."),
  dueDate: z.string().trim(),
  reference: z.string().trim(),
  projectName: z.string().trim(),
  invoiceNotes: z.string().trim().optional(),
  rectification: documentRectificationSchema,
  templateLayout: z.string().trim(),
  design: z.record(z.string(), z.unknown()),
  paymentMethod: z.string().trim(),
  bankAccount: z.string().trim(),
  hideBankAccount: z.boolean().optional(),
  accounting: invoiceAccountingSchema,
  client: invoiceClientSchema,
  items: z
    .array(invoiceItemSchema)
    .min(1, "Se necesita al menos una línea.")
    .refine((items) => items.some((item) => item.concept || item.description), {
      message: "Añade al menos un concepto o descripción.",
    }),
  taxRate: z.number().finite().nonnegative().max(100, "El tipo impositivo no puede superar el 100%."),
  withholdingRate: z.union([z.literal(0), z.literal(7), z.literal(15), z.literal(19), z.literal(21)]),
  totalsBasis: z.enum(["items", "gross"]),
  manualGrossSubtotal: z.number().nonnegative(),
  subtotal: z.number(),
  taxAmount: z.number(),
  withholdingAmount: z.number(),
  total: z.number(),
})
  .superRefine((data, ctx) => {
    if (data.type !== "factura" && data.type !== "presupuesto" && data.type !== "rectificativa") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Elige factura, presupuesto o rectificativa.",
        path: ["type"],
      });
    }

    if (data.type === "rectificativa") {
      if (!data.rectification.originalNumber.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Indica el número de la factura original.",
          path: ["rectification", "originalNumber"],
        });
      }
      if (!data.rectification.originalIssueDate.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Indica la fecha de la factura original.",
          path: ["rectification", "originalIssueDate"],
        });
      }
      if (data.rectification.reasonCode === "other" && !data.rectification.reasonText.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Describe el motivo de la rectificación.",
          path: ["rectification", "reasonText"],
        });
      }
      if (data.rectification.annulment && data.rectification.mode === "replacement") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "La anulación total usa la modalidad por diferencias.",
          path: ["rectification", "mode"],
        });
      }
    } else {
      data.items.forEach((item, index) => {
        if (item.unitPrice < 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "Los importes negativos solo se permiten en facturas rectificativas.",
            path: ["items", index, "unitPrice"],
          });
        }
        if (item.lineTotal !== undefined && item.lineTotal < 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "Los importes negativos solo se permiten en facturas rectificativas.",
            path: ["items", index, "lineTotal"],
          });
        }
      });
    }
    if (!data.accounting.status) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Elige un estado contable.",
        path: ["accounting", "status"],
      });
    }
    if (data.totalsBasis === "gross" && !(Number(data.manualGrossSubtotal) > 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Indica el importe bruto sobre el que aplicar IGIC e IRPF.",
        path: ["manualGrossSubtotal"],
      });
    }
  });

export type InvoiceDocumentInput = z.infer<typeof invoiceDocumentSchema>;
