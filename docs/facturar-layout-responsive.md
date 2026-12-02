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

3. **Contenido recortado contra el borde del panel** (el caso de la captura): el wrapper
   de contenido del módulo Conceptos era `grid gap-4` sin columnas explícitas. El título del
   concepto en la tarjeta usaba `truncate` (que es `white-space: nowrap`) **sin `min-w-0`**,
   así que un concepto largo fijaba un `min-content` enorme (~1000 px). La pista implícita
   `auto` del grid crecía hasta ese ancho, y todos los hijos (incluido el texto de ayuda)
   recibían ese ancho: no hacían salto y quedaban **recortados por `overflow-hidden`** del
   panel, aparentemente «por debajo» de la vista previa.

> Nota: Tailwind v3.4 **no incluye container queries en core**; `@container` / `@[34rem]:`
> no generan CSS salvo que se instale `@tailwindcss/container-queries`. Por eso el arreglo
> usa layout fluido nativo (grid/flex con wrap), sin dependencias nuevas.

## Solución (actual)

- `src/features/invoices/pages/FacturarPage.tsx`
  - Los wrappers de contenido de módulos (`Emisor`, `Conceptos`, `Cliente`, etc.) usan
    `grid min-w-0 grid-cols-1` para que la pista sea `minmax(0,1fr)` y no crezca al
    `min-content` de un texto largo. Así el texto de ayuda **hace salto** dentro del panel.
  - Rejilla principal de dos columnas solo desde `xl` (≥ 1280 px).
  - Por debajo, **el formulario va primero** y la vista previa/resumen debajo
    (se eliminó `order-first`).
- `src/features/invoices/components/InvoiceItemsTable.tsx`
  - Concepto ocupa el ancho completo; Cantidad / Precio / Total línea en `grid-cols-3`.
  - `section` y tarjeta de línea con `grid min-w-0 grid-cols-1`.
  - El título del concepto en la cabecera de la tarjeta lleva `min-w-0` junto a `truncate`
    para que recorte con elipsis sin empujar el ancho del panel.
- `src/features/invoices/components/FacturarSaveSummary.tsx`
  - Fila label/valor con `flex-wrap` (el valor salta a su línea en columnas estrechas).

## Verificación

Medido contra el DOM real (Playwright headless con token de sesión) a 1024, 1152, 1280,
1440 y 1680 px con el módulo **Conceptos** abierto y una línea añadida:

- `document.documentElement.scrollWidth === window.innerWidth` (sin scroll horizontal).
- Ningún elemento visible con `getBoundingClientRect().right > window.innerWidth`.
- Únicos `scrollWidth > clientWidth` restantes son `sr-only` (esperado) y el ancho
  intrínseco del `<input type="date">` (interno, no visible).
- Orden vertical comprobado a 900/1000/1100 px: el formulario queda por encima de la
  vista previa y el resumen (antes era al contrario por `order-first`).
- Reproducido con un concepto largo (~120 caracteres) a 1100 px (2 columnas forzadas,
  panel de 419 px): antes el texto de ayuda medía 1012 px y se recortaba; ahora mide el
  ancho del panel (387 px), hace salto a 3 líneas y no hay ningún elemento que cruce el
  borde derecho del panel (`offendersRight = 0`).

## Mantener

- Nunca usar un `grid` con pista implícita (`grid` sin `grid-cols-*`) como wrapper de
  contenido que pueda tener textos largos: añadir `grid-cols-1` (= `minmax(0,1fr)`) y
  `min-w-0`.
- Al usar `truncate`, acompañarlo de `min-w-0` para que el elemento pueda encogerse y
  recorte con elipsis en lugar de propagar su `min-content`.
- No volver a introducir rejillas de 12 columnas dependientes del viewport dentro de
  paneles que pueden ser estrechos.
- Si se quiere 1 sola línea en pantallas muy anchas, valorar instalar
  `@tailwindcss/container-queries` y usar variantes `@[..]:`; mientras tanto, el layout
  de 2 filas (concepto + 3 campos) es el correcto.
