export const RECTIFICATION_REASON_OPTIONS = [
  { value: "R1", label: "R1 · Error de importe, base o tipo" },
  { value: "R2", label: "R2 · Error en datos del cliente o emisor" },
  { value: "R3", label: "R3 · Devolución o no prestación del servicio" },
  { value: "R4", label: "R4 · Descuento o bonificación posterior" },
  { value: "R5", label: "R5 · Anulación de la operación" },
  { value: "R6", label: "R6 · Duplicado" },
  { value: "R7", label: "R7 · Impago o concurso de acreedores" },
  { value: "R8", label: "R8 · Modificación de concepto y/o importe" },
  { value: "R9", label: "R9 · Anulación por emisión de factura única a nombre del titular del contrato" },
  { value: "other", label: "Otro (describir)" },
] as const;

export const RECTIFICATION_MODE_OPTIONS = [
  { value: "differences", label: "Por diferencias (abono)" },
  { value: "replacement", label: "Por sustitución (importes completos)" },
] as const;

export type RectificationReasonValue = (typeof RECTIFICATION_REASON_OPTIONS)[number]["value"];
export type RectificationModeValue = (typeof RECTIFICATION_MODE_OPTIONS)[number]["value"];
