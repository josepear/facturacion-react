# Layout responsive de Facturar (líneas y columna derecha)

## Síntoma

En `Facturar`, al añadir un concepto, los campos se comprimían, se deformaban y se
descuadraban hacia la derecha. También el «Resumen antes de guardar» y la vista previa
podían desbordar su caja y verse cortados en anchos intermedios.

## Causa

1. **Filas de concepto**: usaban una rejilla fija de 12 columnas con el breakpoint `sm:`
   (viewport ≥ 640 px), aunque el panel real donde se dibujan puede medir ~470–500 px
   (menú de 260 px + columna de 2fr + raíl de pasos). Resultado: 12 columnas en muy poco
   espacio, con `gap`s que se comían el ancho y campos como «Auto» o «Línea 2» partidos.

2. **Columna derecha**: la rejilla principal era `lg:` (≥ 1024 px). A 1024–1279 px el menú
   (260 px) dejaba la columna derecha en ~255 px, y las filas `sm:grid-cols-[minmax(0,11rem)_1fr]`
   del resumen no cabían y desbordaban.

> Nota: Tailwind v3.4 **no incluye container queries en core**; `@container` / `@[34rem]:`
> no generan CSS salvo que se instale `@tailwindcss/container-queries`. Por eso el arreglo
> usa layout fluido nativo (grid/flex con wrap), sin dependencias nuevas.

## Solución (actual)

- `src/features/invoices/components/InvoiceItemsTable.tsx`
  - Concepto ocupa el ancho completo.
  - Cantidad / Precio / Total línea en una rejilla `grid-cols-3` de 3 columnas iguales,
    cada una `min-w-0`, con etiquetas siempre visibles.
  - Se eliminó la cabecera de 12 columnas (etiquetas ya en cada campo).
- `src/features/invoices/components/FacturarSaveSummary.tsx`
  - Fila label/valor con `flex-wrap`: etiqueta `w-[8rem] shrink-0`, valor
    `min-w-[7rem] flex-1`. En columnas estrechas el valor salta a su propia línea; nunca
    fuerza ancho ni desborda.
- `src/features/invoices/pages/FacturarPage.tsx`
  - Rejilla principal de dos columnas solo desde `xl` (≥ 1280 px).
  - Por debajo, **el formulario va primero** y la vista previa/resumen debajo
    (se eliminó `order-first`, que colocaba la vista previa encima del formulario y
    dejaba los campos por debajo de la zona de visualización).
  - `sticky` y altura máxima de la columna derecha desde `xl`.

## Verificación

Medido contra el DOM real (Playwright headless con token de sesión) a 1024, 1152, 1280,
1440 y 1680 px con el módulo **Conceptos** abierto y una línea añadida:

- `document.documentElement.scrollWidth === window.innerWidth` (sin scroll horizontal).
- Ningún elemento visible con `getBoundingClientRect().right > window.innerWidth`.
- Únicos `scrollWidth > clientWidth` restantes son `sr-only` (esperado) y el ancho
  intrínseco del `<input type="date">` (interno, no visible).
- Orden vertical comprobado a 900/1000/1100 px: el formulario queda por encima de la
  vista previa y el resumen (antes era al contrario por `order-first`).

## Mantener

- No volver a introducir rejillas de 12 columnas dependientes del viewport dentro de
  paneles que pueden ser estrechos.
- Si se quiere 1 sola línea en pantallas muy anchas, valorar instalar
  `@tailwindcss/container-queries` y usar variantes `@[..]:`; mientras tanto, el layout
  de 2 filas (concepto + 3 campos) es el correcto.
