import type { InvoiceDocument } from "@/domain/document/types";

export function getToday() {
  return new Date().toISOString().slice(0, 10);
}

export function createEmptyDocument(): InvoiceDocument {
  return {
    type: "",
    templateProfileId: "",
    tenantId: "default",
    number: "",
    numberEnd: "",
    series: "",
    issueDate: getToday(),
    dueDate: "",
    reference: "",
    projectName: "",
    invoiceNotes: "",
    rectification: {
      originalRecordId: "",
      originalNumber: "",
      originalIssueDate: "",
      mode: "differences",
      reasonCode: "R1",
      reasonText: "",
      annulment: false,
    },
    templateLayout: "",
    design: {
      layout: "",
    },
    paymentMethod: "Transferencia",
    bankAccount: "",
    hideBankAccount: false,
    accounting: {
      status: "",
      paymentDate: "",
      quarter: "",
      invoiceId: "",
      netCollected: 0,
      taxes: "",
    },
    client: {
      name: "",
      taxId: "",
      taxIdType: "",
      taxCountryCode: "ES",
      address: "",
      city: "",
      province: "",
      email: "",
      contactPerson: "",
    },
    items: [
      {
        concept: "",
        description: "",
        quantity: 1,
        unitPrice: 0,
        unitLabel: "",
        hidePerPersonSubtotalInBudget: false,
      },
    ],
    taxRate: 7, // IGIC Canarias (tipo general)
    withholdingRate: 0,
    totalsBasis: "items",
    manualGrossSubtotal: 0,
    subtotal: 0,
    taxAmount: 0,
    withholdingAmount: 0,
    total: 0,
  };
}
