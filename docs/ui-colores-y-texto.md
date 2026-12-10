# UI: color de texto y colores del Historial (2026-11-19)

Cambios de estilo de la **app React** (no afectan a la plantilla del documento/PDF).

## Color de texto de la app

En `src/styles/tokens.css` (tema claro) los tokens de **texto** valen `#1e1e1e`
(HSL `0 0% 11.76%`):

- `--foreground` (cuerpo)
- `--card-foreground` (tarjetas)
- `--muted-foreground` (lo que usan `text-informative` / `text-muted-foreground`)
- `--accent-foreground`

Se mantienen, a propósito, para contraste/significado:

- `--primary-foreground` y texto sobre superficies primarias/activas.
- Colores semánticos (`text-danger`, `text-success`, `text-warning`) y el acento `text-primary`.
- **Modo oscuro** intacto (texto oscuro sobre fondo oscuro sería ilegible).

## Colores de las filas del Historial

En `src/features/history/pages/HistoryPage.tsx`, cada fila (`<li>`) se tiñe según el tipo:

| Tipo | Fondo (claro) | Fondo (oscuro) |
| --- | --- | --- |
| Factura | `#CFD8DC` | `#CFD8DC` al 15% |
| Presupuesto | `#FFF176` | `#FFF176` al 15% |

- El bloque de acciones de la fila va **transparente** para que el fondo sea continuo.
- En la fila activa, la columna del checkbox también toma el color primario para que el fondo
  quede uniforme.
- Estos colores son **solo de la UI** del listado; no se aplican al documento (HTML/PDF).

## Paleta unificada con el Panel de José (2026-12-10)

El diseño que manda es el del Panel de José (panel.pearandco.es). Se cambian solo tokens y tipografía:

- **Colores** (`src/styles/tokens.css`): azul océano `#0b3a53` como primario, texto `#0b2230`,
  arena `#f3f0e9` para superficies suaves, líneas `#ddd8cc`, foco coral `#d9472b`. Modo oscuro en la
  misma familia (noche atlántica `#071c28`, ola `#45b4da`). Nuevos tokens `--brand-sea`, `--brand-wave`,
  `--brand-coral`.
- Esto **sustituye** al texto y borde `#1e1e1e` del apartado anterior.
- **Tipografía**: Archivo (Google Fonts) solo en titulares (800) y bloque de marca; el cuerpo, formularios y tablas siguen en Inter para no descuadrar tablas de una línea.
- **Cabecera**: bloque de marca del menú lateral y cabecera móvil en azul océano (`.brand-band`).
- **Marcos**: borde por defecto de 1px (antes 1.5px) en color línea `#ddd8cc`; las tarjetas (`Card`) sin sombra y con borde completo, como en el Panel.
- **Pasos del asistente** (`.step-indicator-custom`): círculos con borde ola de 2px (activo relleno en ola), línea de unión en color línea, como la línea de tiempo del Panel. Mismo tamaño.
- Colores del Historial, trimestres y emisores no cambian.
