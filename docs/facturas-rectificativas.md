# Facturas rectificativas: análisis y propuesta

Estado: **implementado (v1)**. Basado en la normativa española (RD 1619/2012, Ley 37/1992
y normativa canaria de IGIC) y en las capacidades de la app. **Validar los motivos y el criterio
fiscal con la asesora.**

## Qué hay hoy en la app

- Tipos de documento: solo `factura` y `presupuesto`.
- Estado contable: `ENVIADA`, `COBRADA`, `CANCELADA`. `CANCELADA` es interno (excluye de totales),
  **no** es un documento de rectificación.
- No se admiten importes negativos en el flujo normal (se exige una línea con importe positivo).
- Numeración por emisor con un tag de 3–5 letras.

## Modalidades posibles

| Modalidad | Qué hace | Cuándo usarla |
| --- | --- | --- |
| **Por diferencias** (abono) | Emite un documento solo con el ajuste: negativo si se devuelve, positivo si se cobra de menos. La factura original sigue válida. | Error de importe, devolución parcial, descuento posterior, cobro de menos. **Recomendada por defecto.** |
| **Por sustitución** (importes completos) | Reproduce la factura corregida completa y sustituye a la original. | Muchos datos mal (NIF, nombre, líneas) o corrección global. |
| **De anulación** | Caso particular de «por diferencias» con el 100 % en negativo. Debe decir expresamente «anulación». | La operación no existió, se canceló o la factura se emitió por error/duplicado. |

Una factura original puede tener **varias rectificativas parciales**; conviene mostrarlas todas
enlazadas.

## Motivos (código + texto libre)

| Código | Motivo |
| --- | --- |
| R1 | Error de importe, base o tipo impositivo |
| R2 | Error en datos del cliente o del emisor (NIF, nombre, dirección) |
| R3 | Devolución de mercancía o no prestación del servicio |
| R4 | Descuento o bonificación posterior |
| R5 | Anulación de la operación |
| R6 | Duplicado |
| R7 | Impago / concurso de acreedores (modificación de base imponible; requisitos propios) |
| R8 | Modificación de concepto y/o importe |
| R9 | Anulación por emisión de factura única a nombre del titular del contrato |
| — | Otro (texto libre obligatorio) |

Los códigos R1–R5 son los habituales en los sistemas de facturación; para facturas fuera de SII
basta con una descripción clara, pero mantener códigos ayuda a filtrar y a la asesora.

## Contenido obligatorio del documento

1. Mención **«Factura rectificativa»** y serie/numeración **propias** (distinta de la de facturas).
2. Fecha de expedición.
3. Emisor y cliente (los mismos datos que una factura).
4. **Identificación de la factura rectificada**: número, serie si la hay, y fecha.
5. **Motivo** de la rectificación.
6. Base imponible, tipo y cuota (IGIC/IVA), IRPF y total rectificado.
   - Por diferencias: importes con signo.
   - Por sustitución: importes completos corregidos.
7. Si es anulación: indicarlo de forma expresa.

La factura original **no se borra**: se conserva y queda marcada como rectificada.

## Efectos fiscales (a confirmar con la asesora)

- La rectificativa ajusta la cuota repercutida y el ingreso en el periodo en que se emite.
- Devoluciones y descuentos tienen plazos específicos para modificar la base imponible.
- El cliente debe recibir la rectificativa (la app ya puede enviarla por Gmail).
- En Canarias aplica IGIC; los criterios de plazo y declaración pueden diferir del IVA común.

## Diseño propuesto en la app

### Flujo de usuario

1. En **Historial** (y al abrir una factura en Facturar): botón **«Rectificar»**.
2. Diálogo con:
   - Factura original (precargada, solo lectura).
   - Modalidad: **Por diferencias** (defecto) / **Por sustitución**.
   - Motivo: código + texto.
   - Marca **«Anulación total»** (rellena el 100 % en negativo).
   - Importes a rectificar (o líneas completas si es sustitución) con vista previa.
3. Genera un **borrador** en Facturar con el tipo rectificativa, para revisar y guardar.
4. Al guardar: numeración propia, PDF/HTML con el bloque de rectificación y opción de enviar por Gmail.

### Numeración

- Nuevo tag por emisor, por defecto **`REC`** → `REC-2026-001`.
- Serie independiente de las facturas para no romper la secuencia.

### Modelo de datos (nuevo)

```ts
type Rectification = {
  originalRecordId: string;
  originalNumber: string;
  originalIssueDate: string;
  mode: "differences" | "replacement";
  reasonCode: "R1" | "R2" | "R3" | "R4" | "R5" | "R6" | "R7" | "R8" | "R9" | "other";
  reasonText: string;
  annulment: boolean;
};

type InvoiceDocument = {
  // ...
  type: "factura" | "presupuesto" | "rectificativa";
  rectification?: Rectification;
};
```

- Importes negativos permitidos **solo** cuando `type === "rectificativa"`.
- Validaciones: no rectificar presupuestos; no mezclar emisores; la original debe existir.

### Plantillas

- Título: **FACTURA RECTIFICATIVA**.
- Bloque: «Rectifica a: `FACT-2026-001` · 15/03/2026».
- «Motivo: …» y, si aplica, «ANULACIÓN».
- Mismo pipeline (vista previa, HTML, PDF, Gmail).

### Historial y control

- Chip/tipo «Rectificativa» y enlace a la original.
- La original pasa a **«RECTIFICADA»** (estado derivado o nuevo estado contable).
- En el control, las rectificativas restan en su trimestre; la original no se duplica.
- Filtro por tipo incluye rectificativas.

### Límites y casos borde

- Una original puede tener varias rectificativas parciales.
- No se rectifica una rectificativa: se referencia siempre la factura original.
- Si la original ya está rectificada por sustitución, avisar antes de otra.
- Permisos: mismos que facturar (emisor/tenant); admin puede cualquiera.

## Decisiones aplicadas en la v1

1. Se implementan **ambas modalidades** (diferencias por defecto + sustitución) y la **anulación
total** (casilla que pone los importes en negativo y marca «Anulación» en el documento).
2. Numeración **propia** por emisor: prefijo `REC` + tag del perfil → `REC_<TAG>_1-2026`,
con secuencia separada de las facturas.
3. La factura original **no se modifica**; en Historial se muestra «Rectificada por …» de forma
derivada al existir una rectificativa que la referencia.
4. Las rectificativas se guardan en la carpeta de facturas y su tipo va en el JSON.
5. Motivos R1–R9 + «Otro» con texto obligatorio (R8: «Modificación de concepto y/o importe»; R9: «Anulación por emisión de factura única a nombre del titular del contrato»).

## Cómo se usa

1. **Historial** → en una factura, botón **«Rectificar»**.
2. Elige modalidad, motivo y, si procede, **Anulación total** → **Crear borrador**.
3. Se abre **Facturar** con un borrador de rectificativa (copia de la original; en anulación, con
los importes en negativo). El **número `REC` se sugiere solo**. En «por diferencias» los importes
empiezan a **0**: escribe el ajuste en las líneas (puede ser negativo). Cuando Emisor, Documento,
Cliente, Conceptos y Fiscalidad están en verde, se habilita **Guardar documento**; después puedes
enviarla por Gmail.
4. También se puede crear desde Facturar eligiendo el tipo **«Factura rectificativa»** y rellenando
la tarjeta de rectificación (número y fecha originales, modalidad, motivo).

## Ficheros principales

- Backend: `public/modules/document-core.mjs` (tipo, normalización, aviso, totales con negativos),
  `public/print.css` (`.rectification-notice`), `server.mjs` (numeración `REC`, tipo, historial,
  archivo por ejercicio y libro del asesor).
- React: `domain/document/{types,schemas,defaults}.ts`, `documentMapper.ts`,
  `useFacturarForm.ts` (borrador de rectificación), `FacturarPage.tsx` (tipo y tarjeta),
  `HistoryPage.tsx` (botón y diálogo), `rectificationOptions.ts`, `docTypeLabels.ts`,
  `historyApi`/DTO/mapper.
- Tests: `tests/document-rectificativa.test.mjs`, `tests/rectificativa-numbering.test.mjs`
  (backend) y `src/domain/document/rectificativa.test.ts` (React).

## Pendiente / a validar

- Criterio fiscal de IGIC y plazos con la asesora.
- Posible código de motivo adicional si la asesora usa otros.
- Envío masivo de rectificativas por Gmail (hoy, una a una).

## Auditoría (2026-12-02)

Revisado: dominio/Zod, numeración, guardado, plantillas, historial, export, permisos y casos borde.

Corregido durante la auditoría:

- El **informe/enlace del asesor** y el libro incluyen las rectificativas (antes solo facturas).
- El selector **«Cargar documento»** de Facturar incluye rectificativas (se pueden editar).
- Las **estadísticas del emisor** (conteo, total y última fecha) cuentan rectificativas.
- Gmail: asunto y cuerpo dicen «Factura rectificativa»; el **envío por lotes** permite seleccionarlas.
- **Anulación total** fuerza la modalidad por diferencias (esquema + UI).
- El backend **impide convertir una rectificativa en factura** (por ejemplo, al guardarla desde el
  legacy) con un error claro: hay que editarla desde React.
- La fecha de la factura original se imprime formateada (`15 de noviembre de 2026`).

Limitaciones conocidas:

- La **UI legacy** no edita rectificativas (el backend bloquea el guardado que las corrompería).
- El literal «TOTAL A COBRAR» sigue igual aunque el total sea negativo (es una devolución).
- Se permiten **varias rectificativas** sobre la misma original (parciales); no hay aviso de
  «ya rectificada» al crear otra.

## IRPF y cuenta bancaria (2026-12-02)

### IRPF sin doble negativo

En una rectificativa con importes negativos, `withholdingAmount` también es negativo
(p. ej. base -1000, IRPF 15 % → -150). Las plantillas anteponían un `-` manual al importe
ya negativo, mostrando `--150,00 €`.

Ahora se calcula el valor con signo:

```js
// antes: `-${formatCurrency(summary.withholdingAmount)}`
// ahora:
formatCurrency(-summary.withholdingAmount)
```

Resultado:

- Factura normal (retención 150): `-150,00 €`.
- Rectificativa negativa (retención -150): `150,00 €` (la retención se devuelve).

Aplicado en `public/modules/document-core.mjs` (plantillas editorial y reference, resumen y
finance strip) y en `src/features/invoices/adapters/renderLegacyPreview.ts` (vista React).

### Ocultar la cuenta bancaria en rectificativas

Campo nuevo opcional `hideBankAccount` en `InvoiceDocument` (por defecto `false`).

- UI: en `Emisor`, si el tipo es **rectificativa**, aparece la casilla
  «No mostrar la cuenta bancaria (a ingresar)».
- Plantillas: solo se aplica cuando `type === "rectificativa"`:
  - **editorial**: se omite el bloque completo «Datos bancarios».
  - **reference/pear**: se omite la fila de cuenta (`payment-bank-row`); se mantiene
    «FORMA DE PAGO» con el método.
- Si se marca y luego se cambia el tipo a factura/presupuesto, no afecta: la condición exige
  rectificativa.
- Se persiste en el JSON del documento (`normalizeDocument` lo conserva) y se restaura al
  recargar (`documentMapper`).

Tests de regresión: `tests/document-rectificativa.test.mjs` (backend).
