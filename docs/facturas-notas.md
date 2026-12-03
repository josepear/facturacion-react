# Notas en la factura

## Qué es

Campo de texto libre por documento (`invoiceNotes`) que se imprime **bajo los datos
fiscales** en las tres plantillas (editorial, voulita y reference/pear).

## Dónde se edita

En **Facturar** → módulo **Fiscalidad**, después de los totales IGIC/IRPF:

- Etiqueta **«Notas»** con un `Textarea` de 3 líneas.
- Se guarda con el documento y se restaura al recargarlo.

## Cómo se imprime

- Backend `public/modules/document-core.mjs`: helper `renderInvoiceNotes(document, variant)` que
  devuelve un bloque `section.invoice-notes` con título «Notas» (variante `invoice-notes-pear`
  en la plantilla reference).
- Los saltos de línea del texto se convierten en `<br>`.
- Si el campo está vacío, no se imprime nada.
- Estilos en `public/print.css` (`.invoice-notes`, `.invoice-notes-title`,
  `.invoice-notes-body`), con `break-inside: avoid` para que no se corte entre páginas.

Posición por plantilla:

- **editorial**: bajo la tabla de totales (datos fiscales) y antes de la firma.
- **voulita**: al final del documento, bajo el total.
- **reference/pear**: en la columna lateral **encima de «Firma digital»**. Usa la variante
  `.invoice-notes-pear`: **solo línea roja de marca de 3px** (`--user-accent`, por defecto
  `#ec1e63`), sin relleno, con el título «Notas» y el texto **en negrita**.

## Persistencia

- Dominio React: `InvoiceDocument.invoiceNotes` (opcional), `defaults`, Zod y mappers.
- Backend: `normalizeDocument` lo conserva (`.trim()`), y `createEmptyDocument` lo inicializa
  a `""`.

## Limitación

El editor **legacy** (`public/app.js`) no muestra el campo de notas; si se edita y guarda
una factura desde el legacy, el texto de notas no se envía y puede perderse. La edición
habitual es desde React.

## Tests

`tests/document-invoice-notes.test.mjs`: se conserva, se imprime en las tres plantillas
(con saltos de línea) y no se imprime el bloque si está vacío.
