# Formato de importes: puntos de miles

## Problema

En español (CLDR, locale `es-ES`) `minimumGroupingDigits` es **2**. Eso significa que
`Intl.NumberFormat` **no agrupa** los números de 4 dígitos:

- `1251` → `1251,00 €` (incorrecto para el usuario)
- `18096,4` → `18.096,40 €` (correcto)

Afectaba a importes como `1251,00 €`, `1000,00 €`, etc.

## Solución

Forzar la agrupación siempre con `useGrouping: "always"` (soportado por los motores V8
actuales, aunque los tipos antiguos de TypeScript no lo reflejen).

- **React** (`src/lib/utils.ts`):
  - `formatCurrency` usa `useGrouping: "always"`.
  - Nuevo helper `formatNumber(value, options)` que fuerza la agrupación para importes y
    cantidades mostrados con `toLocaleString`.
  - Se usa `formatNumber` en Facturar (líneas/comensales), biblioteca de conceptos, historial
    de importación de datos y etiquetas de totales.
- **Backend** (`public/modules/document-core.mjs`):
  - `EURO_FORMAT` con `useGrouping: "always"`.
  - `formatBillingQuantity` (cantidades de líneas) con `useGrouping: "always"`.
- **Legacy** (`public/app.js`): cantidades y desglose de comensales con `useGrouping: "always"`.

## Verificación

- `formatCurrency(1251)` → `1.251,00 €`; `formatCurrency(1000)` → `1.000,00 €`;
  `formatCurrency(-1251)` → `-1.251,00 €`.
- Test de regresión en `tests/document-rectificativa.test.mjs`.
- Vista previa por API (`/api/documents/preview-html`) con un importe de 1251: contiene
  `1.251,00` y no `1251,00`.

## Nota para el futuro

Si se actualiza el `lib` de TypeScript, se puede tipar `useGrouping: "always"` directamente y
retirar el cast de `FORCED_GROUPING` en `src/lib/utils.ts`.
