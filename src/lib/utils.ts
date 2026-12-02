import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function toNumber(value: unknown): number {
  if (value === null || value === undefined || value === "") {
    return 0;
  }

  const normalized = String(value).replace(",", ".").replace(/[^\d.-]/g, "");
  const parsed = Number(normalized);

  return Number.isFinite(parsed) ? parsed : 0;
}

export const FORCED_GROUPING = { useGrouping: "always" } as unknown as Intl.NumberFormatOptions;

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat("es-ES", {
    style: "currency",
    currency: "EUR",
    // CLDR español: minimumGroupingDigits=2, así que 1251 no agrupa. Forzamos el punto de miles.
    ...FORCED_GROUPING,
  }).format(amount);
}

/**
 * Número con separador de miles forzado. En es-ES `minimumGroupingDigits` es 2, así que
 * 1251 se mostraría sin punto; aquí se fuerza la agrupación siempre.
 */
export function formatNumber(value: number, options: Intl.NumberFormatOptions = {}): string {
  return new Intl.NumberFormat("es-ES", { ...options, ...FORCED_GROUPING }).format(value);
}
