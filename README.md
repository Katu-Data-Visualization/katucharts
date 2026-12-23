# KatuCharts

D3.js charting library with a declarative configuration interface.

![version](https://img.shields.io/badge/version-0.2.32-blue) ![license](https://img.shields.io/badge/license-KatuCharts_EULA-orange)

---

## Table of Contents

- [Install](#install)
- [Quick Start](#quick-start)
- [Chart Types](#chart-types)
- [KatuCharts API](#katucharts-api)
- [Chart Instance API](#chart-instance-api)
- [Configuration Reference](#configuration-reference)
  - [chart](#chart-options)
  - [title / subtitle](#title--subtitle)
  - [xAxis / yAxis](#xaxis--yaxis)
  - [series](#series-options)
  - [data labels & leader lines](#data-labels--leader-lines)
  - [tooltip](#tooltip)
  - [legend](#legend)
  - [exporting](#exporting)
  - [accessibility](#accessibility)
  - [drilldown](#drilldown)
  - [responsive](#responsive)
- [Modules](#modules)
  - [Finance](#finance-module)
  - [Bio](#bio-module)
  - [DataTable](#datatable-module)
  - [React](#react-wrapper)
- [Streaming & Real-time](#streaming--real-time)
- [Events](#events)
- [Export](#export)
- [Custom Modules](#custom-modules)
- [License](#license)

---

## Install

```bash
npm install katucharts.js
yarn add katucharts.js
pnpm add katucharts.js
bun add katucharts.js
```

Optional peer dependencies:

```bash
# used by PDF export; see "PDF export" below
npm install jspdf
pnpm add jspdf

# required only for React wrapper
npm install react react-dom
pnpm add react react-dom
```

---

## Quick Start

**ESM**

```js
import KatuCharts from 'katucharts.js';

KatuCharts.chart('container', {
  title: { text: 'Monthly Sales' },
  xAxis: { categories: ['Jan', 'Feb', 'Mar', 'Apr', 'May'] },
  series: [{
    type: 'column',
    name: 'Revenue',
    data: [120, 200, 150, 80, 270]
  }]
});
```

**UMD (CDN)**

```html
<script src="https://unpkg.com/katucharts.js/dist/katucharts.umd.js"></script>
<script>
  KatuCharts.chart('container', { series: [{ type: 'line', data: [1, 2, 3] }] });
</script>
```

The global has the whole API of the ESM build, named exports included
(`KatuCharts.setLicenseKey`, `KatuCharts.ExportModule`, …). The modules have their own
files and globals:

| File in `dist/` | Global |
|-----------------|--------|
| `katucharts-bio.umd.js` | `KatuChartsBio` |
| `katucharts-finance.umd.js` | `KatuChartsFinance` |
| `katucharts-datatable.umd.js` | `KatuChartsDataTable` |
| `katucharts-react.umd.js` (needs the `React` and `ReactDOM` globals, React 17 or 18) | `KatuChartsReact` |

**CommonJS**

```js
const KatuCharts = require('katucharts.js');
```

**With modules**

```js
import KatuCharts from 'katucharts.js';
import { BioModule } from 'katucharts.js/bio';
import { FinanceModule } from 'katucharts.js/finance';

KatuCharts.use(BioModule);
KatuCharts.use(FinanceModule);
```

Importing `katucharts.js/bio` or `katucharts.js/finance` already registers its series
types, so `import 'katucharts.js/bio';` alone is enough too.

---

## Chart Types

### Core — Cartesian

| Type | Description |
|------|-------------|
| `line` | Multi-point line series with optional markers |
| `spline` | Smooth interpolated line |
| `area` | Filled line area |
| `areaspline` | Smooth filled area |
| `column` | Vertical bars (stacked, grouped, or range) |
| `bar` | Horizontal bars (inverted column) |
| `columnrange` | Columns spanning a low–high range per category |
| `arearange` | Filled band between low and high values |
| `areasplinerange` | Smooth filled band between low and high values |
| `scatter` | Point cloud |
| `bubble` | Scatter with Z-value as radius |
| `heatmap` | 2D grid with color scale |
| `boxplot` | Box-and-whisker distribution |
| `waterfall` | Cumulative change visualization |
| `pictorial` | Stacked column whose fill is masked to a custom SVG silhouette (proportional gauge) |

### Core — Non-Cartesian

| Type | Description |
|------|-------------|
| `pie` | Pie chart with slicing and drilldown |
| `donut` | Alias for pie with inner radius |
| `gauge` | Speedometer-style gauge |
| `solidgauge` | Solid radial gauge |
| `polar` | Polar coordinate plot |
| `radar` | Alias for polar |
| `item` | Unit chart — one symbol per unit of each point's value (grid or arc) |
| `classroom` | Hemicycle of seats (one per unit), grouped and colored by category |

### Core — Hierarchical

| Type | Description |
|------|-------------|
| `treemap` | Squarified treemap with levels |
| `sunburst` | Radial treemap with drilldown |
| `venn` | 2- or 3-way Venn diagram |
| `funnel` | Funnel/conversion visualization |
| `pyramid` | Pyramid chart |

### Core — Specialized

| Type | Description |
|------|-------------|
| `timeline` | Event timeline |
| `gantt` | Project Gantt chart |
| `map` | Geographic map with regions |
| `barchartrace` | Animated bar chart race |

### Flow & Network

| Type | Description |
|------|-------------|
| `sankey` | Flow/alluvial diagram |
| `networkgraph` | Force-directed network graph |
| `dependencywheel` | Circular dependency diagram |

### Financial (`katucharts.js/finance`)

| Type | Description |
|------|-------------|
| `candlestick` | OHLC candlestick (also in the main bundle) |
| `ohlc` | Open-High-Low-Close bars (also in the main bundle) |
| `heikinashi` | Heikin-Ashi candlestick |
| `hollowcandlestick` | Hollow candlestick |
| `volume` | Trading volume bars |
| `baseline` | Profit/loss from a baseline value |
| `flags` | Event markers on a series |
| `renko` | Fixed-move block chart |
| `kagi` | Price reversal chart |
| `pointandfigure` | Point & figure chart |
| `linebreak` | Line break reversal chart |
| `vbp` | Volume by price |

### Bioinformatics (`katucharts.js/bio`)

| Type | Description |
|------|-------------|
| `volcano` | Volcano plot (p-value vs fold-change) |
| `manhattan` | Manhattan plot (GWAS) |
| `violin` | Violin plot (distribution) |
| `kaplanmeier` | Kaplan-Meier survival curve |
| `forestplot` | Forest plot (meta-analysis) |
| `sequencelogo` | Sequence logo |
| `clusteredheatmap` | Heatmap with dendrograms |
| `phylotree` | Phylogenetic tree |
| `circos` | Circos circular layout |
| `circosHeatmap` | Circos heatmap tracks |
| `circosComparative` | Circos comparative layout |
| `circosSpiral` | Circos spiral layout |
| `pcoa` | PCoA / ordination scatter with confidence ellipses |

---

## KatuCharts API

All methods are on the `KatuCharts` static object, and are also named exports
(`import { chart, setOptions } from 'katucharts.js'`).

### `KatuCharts.chart(container, options)`

Creates and returns a Chart instance.

| Parameter | Type | Description |
|-----------|------|-------------|
| `container` | `string \| HTMLElement` | DOM element ID or element reference |
| `options` | `KatuChartsOptions` | Chart configuration object |

**Returns:** `Chart`

```js
const chart = KatuCharts.chart('my-chart', { series: [{ data: [1, 2, 3] }] });
```

### `KatuCharts.stockChart(container, options)`

Same as `chart`, with the navigator, the range selector, a shared tooltip and a
datetime x-axis enabled by default. Any option you set wins.

```js
KatuCharts.stockChart('container', {
  series: [{ name: 'AAPL', data: [[1704067200000, 185.6], [1704153600000, 184.2], [1704240000000, 181.9]] }]
});
```

### `KatuCharts.setOptions(options)`

Sets global defaults applied to every subsequent chart.

```js
KatuCharts.setOptions({
  chart: { backgroundColor: '#1a1a2e' },
  legend: { enabled: false }
});
```

### `KatuCharts.getOptions()`

Returns the current global options object.

### `KatuCharts.use(module)`

Registers a plugin module.

```js
import { FinanceModule } from 'katucharts.js/finance';
KatuCharts.use(FinanceModule);
```

### `KatuCharts.dateFormat(format, timestamp)`

Formats a timestamp (milliseconds) using `%`-style time format strings.

```js
KatuCharts.dateFormat('%Y-%m-%d', Date.now());
```

### `KatuCharts.numberFormat(value, decimals?)`

Formats a number with thousand separators and optional decimal places.

```js
KatuCharts.numberFormat(1234567.89, 2); // "1,234,567.89"
```

### `KatuCharts.templateFormat(template, context)`

Substitutes `{key}` placeholders in a template string.

```js
KatuCharts.templateFormat('{name}: {value}', { name: 'Revenue', value: 500 });
```

### `KatuCharts.stripHtmlTags(html)`

Removes HTML tags from a string.

### `KatuCharts.color(input)`

Parses a color string (hex, rgb, named) and returns `{ r, g, b, a }` with the helpers
`setOpacity(opacity)`, `brighten(amount)` and `get('rgba')`.

### `KatuCharts.getPalette(name)`

Returns a color array for a named palette. Available palettes are listed in `KatuCharts.palettes`.

### `KatuCharts.setTheme(name)`

Applies a named theme to all subsequent charts. The names are listed in
`KatuCharts.themeNames`, the definitions in `KatuCharts.themes`.

### `KatuCharts.ChartRegistry`

Low-level registry for series type constructors.

| Method | Description |
|--------|-------------|
| `registerType(name, constructor)` | Registers a custom series type |
| `getType(name)` | Returns the constructor for a type |
| `hasType(name)` | Returns `true` if the type is registered |
| `getRegisteredTypes()` | Returns all registered type names |

---

## Chart Instance API

Methods available on the object returned by `KatuCharts.chart()`.

### `chart.update(options, redraw?, oneToOne?, animation?)`

Merges the options into the current ones and optionally redraws. Pass `redraw: false` to batch
multiple updates. A plain axis object changes the first axis; an array changes axes by `id` or
position. A `series` list says which series the chart has, so a shorter one removes the others: pass
`oneToOne: false` to keep them, or `true` to also remove axes left out of the new options.

```js
chart.update({ title: { text: 'New Title' } });
```

### `chart.replaceCallbacks(replacements)`

Swaps functions in the options for others without redrawing, from a `Map` of old to new. Meant for
framework wrappers that receive equal options with new closures.

### `chart.destroy()`

Removes the chart from the DOM and releases all resources.

### `chart.redraw()`

Forces a full redraw.

### `chart.reflow()`

Recalculates layout and responsive breakpoints. Call after the container is resized.

### `chart.container`

The container `HTMLElement`.

### `chart.getSVG()`

Returns the chart as a self-contained SVG string, with computed styles inlined.

### `chart.series`, `chart.xAxis`, `chart.yAxis`

Arrays with the series and axis instances, for example `chart.series[0].addPoint({ x: 3, y: 7 })`
or `chart.yAxis[0].setExtremes(0, 100)`.

### `chart.get(id)`

Returns the series or axis with that `id`, or `undefined`.

### `chart.addSeries(options, redraw?)`

Adds a series and returns its instance.

### `chart.setTitle(title, subtitle?)`

Replaces the title and, optionally, the subtitle.

### `chart.setSize(width, height)`

Resizes the chart.

### `chart.getCSV()`, `chart.getTable()`, `chart.getDataRows()`

Return the chart data as a CSV string, an HTML table string, or an array of rows.

### `chart.showLoading(text?)`

Shows a loading overlay with optional text.

### `chart.hideLoading()`

Hides the loading overlay.

### `chart.print()`

Opens the browser print dialog for the chart.

### `chart.exportChart(exportingOptions?)`

Triggers an export. Merges with chart's `exporting` config.

```js
chart.exportChart({ type: 'image/png', filename: 'my-chart' });
```

---

## Configuration Reference

### chart options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `type` | `string` | `'line'` | Default series type |
| `width` | `number \| null` | `null` | Width in pixels; `null` uses container width |
| `height` | `number \| string \| null` | `null` | Height in pixels, `'50%'`, or `null` |
| `backgroundColor` | `string` | `'#ffffff'` | Outer background color |
| `borderColor` | `string` | `'#335cad'` | Chart border color |
| `borderWidth` | `number` | `0` | Border width in pixels |
| `borderRadius` | `number` | `0` | Rounded corner radius |
| `margin` | `number \| number[]` | auto | `[top, right, bottom, left]` in pixels |
| `marginTop` | `number` | auto | |
| `marginRight` | `number` | auto | |
| `marginBottom` | `number` | auto | |
| `marginLeft` | `number` | auto | |
| `spacing` | `number[]` | `[10,10,15,10]` | Inner spacing `[top,right,bottom,left]` |
| `plotBackgroundColor` | `string` | `null` | Plot area background |
| `plotBorderWidth` | `number` | `0` | Plot area border width |
| `plotShadow` | `boolean` | `false` | Drop shadow on plot area |
| `inverted` | `boolean` | `false` | Swaps X and Y axes |
| `polar` | `boolean` | `false` | Polar coordinate system |
| `reflow` | `boolean` | `true` | Auto-reflow on container resize |
| `animation` | `boolean \| object` | `true` | `{ duration, easing }` |
| `zoomType` | `'x' \| 'y' \| 'xy'` | — | Enable drag-to-zoom |
| `panning` | `boolean \| object` | `false` | Enable panning; `{ enabled, type }` |
| `panKey` | `string` | `'shift'` | Modifier key required to pan |
| `palette` | `string` | `'default'` | Color palette name |
| `colorCount` | `number` | `10` | Number of palette colors to cycle |
| `styledMode` | `boolean` | `false` | Use external CSS instead of inline styles |
| `numberFormatter` | `function` | — | Override global number formatting |
| `events` | `object` | — | Chart-level event callbacks (see [Events](#events)) |

### title / subtitle

```js
{
  title: {
    text: 'Chart Title',
    align: 'center',          // 'left' | 'center' | 'right'
    verticalAlign: 'top',     // 'top' | 'middle' | 'bottom'
    x: 0,
    y: 15,
    floating: false,
    style: { fontSize: '18px', color: '#333333' }
  },
  subtitle: {
    text: 'Optional subtitle',
    align: 'center',
    style: { color: '#666666' }
  },
  caption: {
    text: 'Source: World Bank, 2024',   // source/footnote shown in a band at the bottom
    align: 'left',                       // 'left' | 'center' | 'right'
    style: { fontSize: '11px', color: '#666666' }
  }
}
```

`caption` accepts the same options as `title`/`subtitle` and renders below the
plot. The text may contain inline HTML.

### xAxis / yAxis

Both accept a single object or an array for multiple axes.

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `type` | `'linear' \| 'logarithmic' \| 'datetime' \| 'category'` | `'linear'` | Scale type |
| `title` | `object` | — | `{ text, style }` |
| `labels` | `object` | — | `{ format, formatter, rotation, style }` |
| `min` | `number \| null` | auto | Axis minimum |
| `max` | `number \| null` | auto | Axis maximum |
| `softMin` | `number` | — | Soft minimum (data can exceed it) |
| `softMax` | `number` | — | Soft maximum |
| `tickInterval` | `number` | auto | Interval between ticks, placed at its multiples |
| `tickAmount` | `number` | — | Exact number of ticks |
| `tickLength` | `number` | `10` | Tick mark length |
| `tickWidth` | `number` | `1` | Tick mark width |
| `tickPosition` | `'inside' \| 'outside'` | `'outside'` | |
| `gridLineWidth` | `number` | `0` | Grid line width (set `> 0` to show grid lines) |
| `gridLineColor` | `string` | `'#e6e6e6'` | |
| `gridLineDashStyle` | `string` | `'Solid'` | |
| `lineWidth` | `number` | `1` | Axis line width |
| `opposite` | `boolean` | `false` | Place on opposite side (right/top) |
| `reversed` | `boolean` | `false` | Reverse scale direction. The x axis of `bar` and inverted charts defaults to `true`, so the first category is on top |
| `visible` | `boolean` | `true` | |
| `categories` | `string[]` | — | Category axis values |
| `crosshair` | `boolean \| object` | `false` | `{ width, color, dashStyle, snap }` |
| `plotBands` | `PlotBand[]` | — | Shaded regions: `{ from, to, color, label }` |
| `plotLines` | `PlotLine[]` | — | Reference lines: `{ value, width, color, label }` |
| `startOnTick` | `boolean` | `true` | |
| `endOnTick` | `boolean` | `true` | |
| `alternateGridColor` | `string` | — | Zebra-stripe alternate grid color |
| `dateTimeLabelFormats` | `object` | — | Format strings per time unit |
| `events` | `object` | — | `{ afterSetExtremes, setExtremes }` |

```js
yAxis: {
  type: 'logarithmic',
  title: { text: 'Concentration (μM)' },
  plotLines: [{ value: 0, width: 1, color: '#808080' }],
  plotBands: [{ from: 0, to: 10, color: 'rgba(68,170,213,0.1)', label: { text: 'Normal' } }]
}
```

### series options

Each object in the `series` array accepts these options:

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `type` | `string` | chart default | Overrides chart-level type |
| `name` | `string` | — | Displayed in legend and tooltip |
| `data` | `array` | **required** | See data formats below |
| `color` | `string` | palette | Series color |
| `colorIndex` | `number` | — | Explicit palette index |
| `visible` | `boolean` | `true` | |
| `showInLegend` | `boolean` | `true` | |
| `opacity` | `number` | `1` | |
| `lineWidth` | `number` | `2` | Line thickness |
| `dashStyle` | `string` | `'Solid'` | `'Dash'`, `'Dot'`, `'DashDot'`, etc. |
| `fillColor` | `string` | — | Area fill color |
| `fillOpacity` | `number` | `0.75` | Area fill opacity |
| `borderWidth` | `number` | type-dependent | |
| `borderColor` | `string` | — | |
| `borderRadius` | `number` | `0` | Column corner radius |
| `marker` | `object` | — | `{ enabled, symbol, radius, fillColor, lineWidth, lineColor }` |
| `dataLabels` | `object` | — | `{ enabled, format, formatter, style, position }` |
| `stacking` | `'normal' \| 'percent'` | — | Stack series; positive and negative values diverge to opposite sides of the baseline |
| `stack` | `string \| number` | — | Stack group identifier |
| `linkedTo` | `string \| ':previous' \| ':next'` | — | Bind to another series (id or relative); linked series share one legend entry and hover/highlight as a unit |
| `zIndex` | `number` | `0` | Paint order — higher draws on top |
| `paths` | `{ definition: string }[]` | — | SVG silhouette paths for the `pictorial` type, cycled per point |
| `negativeColor` | `string` | — | Color for values below threshold |
| `threshold` | `number \| null` | `0` | |
| `zones` | `Zone[]` | — | `[{ value, color, fillColor, dashStyle }]` |
| `step` | `'left' \| 'center' \| 'right' \| false` | `false` | Step line type |
| `connectNulls` | `boolean` | `false` | |
| `pointStart` | `number` | — | X value of the first point |
| `pointInterval` | `number` | `1` | Interval between auto-generated X values |
| `xAxis` | `number \| string` | `0` | Axis index or id |
| `yAxis` | `number \| string` | `0` | |
| `enableMouseTracking` | `boolean` | `true` | |
| `allowPointSelect` | `boolean` | `false` | |
| `drilldown` | `string` | — | Drilldown series ID |
| `events` | `object` | — | `{ click, mouseOver, mouseOut, legendItemClick, show, hide, afterAnimate }` |

**Data formats:**

```js
// Simple array of values (auto X)
data: [10, 20, 30]

// [x, y] pairs
data: [[0, 10], [1, 20], [2, 30]]

// [x, y, z] for bubble charts
data: [[0, 10, 5], [1, 20, 8]]

// [category, value]
data: [['Jan', 120], ['Feb', 200]]

// Point objects
data: [
  { x: 0, y: 10, name: 'Alpha', color: '#ff0000', custom: { extra: 'data' } },
  { x: 1, y: null },   // null creates a gap
  { x: 2, y: 30, sliced: true, selected: true }
]
```

### data labels & leader lines

`dataLabels` prints a value beside its own point. On `pie`, `donut`, `funnel`
and `pyramid` the label is placed **outside** the shape by default and joined to
its slice by a leader line drawn in that slice's colour, so a chart reads without
hovering. The sign of `distance` chooses the placement: zero or positive puts the
label outside with a leader, negative tucks it inside the shape (and drops the
leader).

| Option | Type | Default | Notes |
|---|---|---|---|
| `enabled` | `boolean` | `true` for pie/donut/funnel/pyramid, `false` elsewhere | |
| `format` | `string` | point name | Template, e.g. `'{point.name}: {point.percentage:.0f}%'` |
| `formatter` | `function` | — | Called with `{ point, series, x, y, percentage }` |
| `style` | `object` | — | `{ fontSize, fontWeight, fontFamily, color, textOutline }` |
| `color` | `string` | auto | Overrides the automatic contrast colour |
| `distance` | `number` | `30` | Gap from the shape's edge to the label. Negative ⇒ inside |
| `connectorWidth` | `number` | `1` | `0` hides the leader line |
| `connectorColor` | `string` | the slice colour | |
| `connectorPadding` | `number` | `5` | Gap between the shape's edge and where the leader starts |
| `connectorShape` | `string \| function` | `'fixedOffset'` | `'fixedOffset'`, `'straight'`, `'crookedLine'`, or a function returning a path `d` (pie/donut only) |
| `crookDistance` | `string \| number` | `'70%'` | Where the bend sits, for `'crookedLine'` |
| `softConnector` | `boolean` | `false` | Rounds the leader's elbow into a curve |
| `align` | `'left' \| 'right'` | `'right'` | Which side funnel/pyramid labels sit on |
| `alternate` | `boolean` | `false` | Alternate funnel/pyramid labels between sides |
| `allowOverlap` | `boolean` | `false` | By default crowded labels are decluttered, and the lowest-value ones dropped |
| `x` / `y` | `number` | `0` | Pixel nudges |

Labels take their colour from the chart background (or, when inside a slice, from
the slice) so they stay readable on light and dark themes alike; setting `color`
or `style.color` overrides that.

A point can carry **several** label sets — pass an array to show, say, the name
outside the slice and the share inside it:

```js
series: [{
  type: 'pie',
  dataLabels: [
    { format: '{point.name}' },                    // outside, with a leader
    { format: '{point.percentage:.0f}%', distance: -28 },  // inside the slice
  ],
  data: [{ name: 'Organic', y: 42 }, { name: 'Direct', y: 28 }],
}]
```

On narrow containers the built-in `responsive` rules shrink these labels and
their leaders automatically. Setting `distance` (or `connectorWidth`) on the
series itself opts out of that, because series options outrank `plotOptions`.

### map & globe

The `map` series renders a choropleth from geographic topology you supply via
`mapData`. It accepts either a **GeoJSON** `FeatureCollection` (or a bare feature
array) **or a TopoJSON** topology — TopoJSON is converted automatically, so the
same option works for both formats. The projection lives on `mapView`, the
`colorAxis` and `mapNavigation` at the chart level. Set the projection to
`Orthographic` to turn the same data into an interactive 3D globe.

```js
KatuCharts.chart('container', {
  chart: { type: 'map', map: worldGeoJsonOrTopoJson },  // GeoJSON or TopoJSON
  mapView: { projection: { name: 'EqualEarth' } },      // 'Orthographic' for a globe
  colorAxis: { min: 0, max: 100, minColor: '#e6f2ff', maxColor: '#08306b' },
  mapNavigation: { enabled: true },
  series: [{
    name: 'Population',
    joinBy: 'ADM0_A3',          // feature property ↔ data key (or ['featureKey','dataKey'])
    data: [
      { ADM0_A3: 'BRA', value: 80 },
      { ADM0_A3: 'USA', value: 65 },
    ],
  }],
});
```

> `colorAxis`, `mapView.projection`, `mapNavigation` and `chart.map` may also be
> placed directly on the series (`series[].colorAxis`, `series[].projection`,
> `series[].mapNavigation`, `series[].mapData`) — series-level options win.

**Chart-level options**

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `chart.map` | `GeoJSON` \| `TopoJSON` | — | Topology to render (or set `series[].mapData`). |
| `mapView.projection` | `object` | `{ name: 'naturalEarth' }` | `{ name, rotation, center, scale, parallels }`. |
| `colorAxis` | `object` | `{}` | `{ min, max, minColor, maxColor }`, `{ stops: [[0,'#fff'],[1,'#000']] }`, or `{ colorScheme }` (`blues`, `viridis`, `plasma`, `inferno`, `ylOrRd`, `rdYlGn`, …). `enabled: false` hides the legend. |
| `mapNavigation` | `object` | `{ enabled: true }` | Pan/zoom: `enableMouseWheelZoom`, `enableDoubleClickZoom`, `enableDrag`, `enableButtons`, `maxZoom`. Ignored in globe mode. |

**Projection names** — PascalCase `Orthographic`, `WebMercator`, `EqualEarth`,
`LambertConformalConic`, `Miller`; or the d3 set: `naturalEarth`, `mercator`,
`equirectangular`, `albers`, `albersUsa`, `stereographic`, `conicEqualArea`,
`conicEquidistant`, `transverseMercator`, `azimuthalEqualArea`,
`azimuthalEquidistant`, `gnomonic`.

**Series options**

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `mapData` | `GeoJSON` \| `TopoJSON` \| `Feature[]` | — | Topology (overrides `chart.map`). |
| `mapDataObject` | `string` | auto | TopoJSON only — which `objects` key to use (defaults to `countries`, else the first). |
| `joinBy` | `string` \| `[string, string]` | `['hc-key','code']` | Links data rows to features. Single string uses the same key on both sides. |
| `nullColor` | `string` | `'#f0f0f0'` | Fill for features without a matching data row. |
| `allAreas` | `boolean` | `true` | When `false`, only features that have data are drawn. |
| `borderColor` / `borderWidth` | `string` / `number` | `'#cccccc'` / `0.5` | Feature outlines. |
| `dataLabels` | `object` | `{ enabled: false }` | `{ enabled, format, formatter, style }` — labels at feature centroids. |
| `options3d` | `object` | `{ enabled: false }` | Globe tuning: `{ enabled, oceanColor, atmosphereColor, graticule, graticuleColor, autoRotate, rotateSpeed, shadow }`. Drag rotates, wheel zooms. |

**Where to get topology data.** KatuCharts ships no map data — supply your own.
[Natural Earth](https://www.naturalearthdata.com/) is public domain (CC0): the
`ne_110m_admin_0_countries` GeoJSON works directly, and the compact
[`world-atlas`](https://github.com/topojson/world-atlas) TopoJSON
(`countries-110m.json`) can be passed straight into `mapData`.

> **Join-key tip:** Natural Earth's `ISO_A2`/`ISO_A3` are `-99` for a handful of
> entities (France, Norway, …). Use **`ADM0_A3`** as your `joinBy` key to avoid
> gaps. See `dev/map.html` and `dev/globe.html` for runnable examples.

### tooltip

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `enabled` | `boolean` | `true` | |
| `shared` | `boolean` | `false` | Show all series at the hovered X |
| `crosshairs` | `boolean \| [boolean, boolean]` | `false` | Show axis crosshairs at the hovered point; `true` for the x-axis, or `[x, y]` to control each axis |
| `split` | `boolean` | `false` | Separate callout per series |
| `useHTML` | `boolean` | `false` | Render tooltip content as HTML |
| `followPointer` | `boolean` | `false` | Move with cursor |
| `format` | `string` | — | Template using `{point.x}`, `{series.name}`, etc. |
| `headerFormat` | `string` | — | Header template |
| `pointFormat` | `string` | — | Per-point template |
| `formatter` | `function` | — | `function() { return '...'; }` — `this` is the context |
| `positioner` | `function` | — | `(width, height, point) => ({ x, y })` |
| `backgroundColor` | `string` | `'rgba(247,247,247,0.85)'` | |
| `borderColor` | `string` | auto | |
| `borderWidth` | `number` | `1` | |
| `borderRadius` | `number` | `3` | |
| `padding` | `number` | `8` | |
| `shadow` | `boolean` | `true` | |
| `hideDelay` | `number` | `500` | Milliseconds before hiding |
| `distance` | `number` | `16` | Distance from point in pixels |
| `outside` | `boolean` | `false` | Allow tooltip outside chart bounds |
| `stickOnContact` | `boolean` | `false` | Prevent hiding when mouse enters tooltip |

```js
tooltip: {
  shared: true,
  formatter() {
    return this.points.map(p => `<b>${p.series.name}</b>: ${p.y}`).join('<br>');
  },
  useHTML: true
}
```

### legend

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `enabled` | `boolean` | `true` | |
| `layout` | `'horizontal' \| 'vertical' \| 'proximate'` | `'horizontal'` | |
| `align` | `'left' \| 'center' \| 'right'` | `'center'` | |
| `verticalAlign` | `'top' \| 'middle' \| 'bottom'` | `'bottom'` | |
| `floating` | `boolean` | `false` | Overlap chart area |
| `x` | `number` | `0` | Horizontal offset |
| `y` | `number` | `0` | Vertical offset |
| `maxHeight` | `number` | — | Max height before paging (a side legend defaults to the chart height) |
| `itemDistance` | `number` | `20` | Space between items |
| `symbolWidth` | `number` | `16` | Legend symbol width |
| `symbolHeight` | `number` | `12` | Legend symbol height |
| `squareSymbol` | `boolean` | `true` | |
| `backgroundColor` | `string` | — | |
| `borderWidth` | `number` | `0` | |
| `borderRadius` | `number` | `0` | |
| `reversed` | `boolean` | `false` | Reverse item order |
| `rtl` | `boolean` | `false` | Right-to-left |
| `labelFormatter` | `function` | — | `function() { return this.name; }` |
| `labelFormat` | `string` | `'{name}'` | Template for item labels |

### exporting

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `enabled` | `boolean` | `true` | Show export button |
| `type` | `string` | `'image/png'` | Default export format: `'image/png'`, `'image/jpeg'`, `'image/svg+xml'` or `'application/pdf'` |
| `scale` | `number` | `2` | Resolution multiplier |
| `quality` | `number` | `0.95` | JPEG quality (0–1) |
| `filename` | `string` | `'chart'` | Downloaded file name |
| `sourceWidth` | `number` | — | Export width override |
| `sourceHeight` | `number` | — | Export height override |
| `chartOptions` | `object` | — | Overrides applied only during export |
| `csv.dateFormat` | `string` | — | Date format in CSV |
| `csv.decimalPoint` | `string` | `'.'` | |
| `csv.itemDelimiter` | `string` | `','` | |
| `csv.lineDelimiter` | `string` | `'\n'` | |
| `buttons.contextButton.menuItems` | `string[]` | all | Items in export menu |

```js
exporting: {
  filename: 'my-report',
  scale: 3,
  chartOptions: { title: { style: { color: '#000' } } }
}
```

### accessibility

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `enabled` | `boolean` | `true` | ARIA roles and descriptions |
| `description` | `string` | auto | Override auto-generated description |
| `landmarkVerbosity` | `'all' \| 'one' \| 'disabled'` | `'all'` | |
| `keyboardNavigation.enabled` | `boolean` | `true` | |
| `announceNewData.enabled` | `boolean` | `false` | Announce streaming updates |
| `announceNewData.minAnnounceInterval` | `number` | `5000` | Milliseconds between announcements |

### drilldown

```js
drilldown: {
  series: [
    { id: 'Q1', type: 'column', name: 'Q1 Detail', data: [30, 40, 50] }
  ],
  breadcrumbs: {
    enabled: true,
    position: { align: 'right', verticalAlign: 'top' }
  },
  animation: { duration: 300 }
}
```

Each top-level series point references a drilldown series by `drilldown: 'id'`.

### responsive

```js
responsive: {
  rules: [{
    condition: { maxWidth: 600 },
    chartOptions: {
      legend: { enabled: false },
      yAxis: { title: { text: '' } }
    }
  }]
}
```

---

## Modules

### Finance Module

```js
import KatuCharts from 'katucharts.js';
import { FinanceModule } from 'katucharts.js/finance';

KatuCharts.use(FinanceModule);
```

Enables all [financial chart types](#financial-katuchartsjsfinance) plus technical indicators.

**Technical Indicators**

An indicator is a series whose `type` is the indicator name. It is computed from the
series named in `linkedTo` (or the first non-indicator series) and drawn as an overlay.

| Indicator | Series `type` | `params` (defaults) |
|-----------|---------------|---------------------|
| SMA, EMA, WMA, DEMA, TEMA | `sma`, `ema`, `wma`, `dema`, `tema` | `period` (14) |
| RSI | `rsi` | `period` (14) |
| MACD | `macd` | `fastPeriod` (12), `slowPeriod` (26), `signalPeriod` (9) |
| Stochastic | `stochastic` | `kPeriod` (14), `dPeriod` (3), `smoothK` (3) |
| CCI | `cci` | `period` (20) |
| ROC | `roc` | `period` (9) |
| Momentum | `momentum` | `period` (14) |
| Bollinger Bands | `bb` | `period` (20), `stdDev` (2) |
| ATR | `atr` | `period` (14) |
| ADX | `adx` | `period` (14) |
| Parabolic SAR | `psar` | `increment` (0.02), `maximum` (0.2) |
| VWAP | `vwap` | — |
| OBV | `obv` | — |
| Volume by price | `vbp` | `ranges` (12) |
| Ichimoku | `ichimoku` | `tenkanPeriod` (9), `kijunPeriod` (26), `senkouBPeriod` (52), `displacement` (26) |

```js
import KatuCharts from 'katucharts.js';
import 'katucharts.js/finance';

const candles = [
  { x: 1704067200000, open: 187, high: 188, low: 183, close: 185, volume: 82000 },
  { x: 1704153600000, open: 184, high: 186, low: 183, close: 184, volume: 58000 },
  { x: 1704240000000, open: 182, high: 183, low: 180, close: 181, volume: 71000 },
  { x: 1704326400000, open: 182, high: 184, low: 181, close: 183, volume: 62000 }
];

KatuCharts.chart('container', {
  xAxis: { type: 'datetime' },
  series: [
    { id: 'aapl', type: 'candlestick', name: 'AAPL', data: candles },
    { type: 'ema', linkedTo: 'aapl', params: { period: 3 }, lineWidth: 1 }
  ]
});
```

To get the numbers without drawing them, call `calculate(points, params)` on the exported
calculator. The points are objects with `x`, `open`, `high`, `low`, `close` and, for the
volume indicators, `volume`.

```js
import { EMA } from 'katucharts.js/finance';

const { values } = EMA.calculate(candles, { period: 3 });
// [{ x, y: null }, { x, y: null }, { x, y: 183.33 }, { x, y: 183.17 }]
```

`values` holds `{ x, y }` points, with `y: null` while there is not enough history. MACD
and Stochastic also return `signal` (MACD a `histogram` too), and Bollinger Bands and
Ichimoku return `bands`.

### Bio Module

```js
import KatuCharts from 'katucharts.js';
import { BioModule } from 'katucharts.js/bio';

KatuCharts.use(BioModule);
```

Enables all [bioinformatics chart types](#bioinformatics-katuchartsjsbio).

```js
const genes = [
  { symbol: 'TP53', log2fc: 2.4, pvalue: 0.00001 },
  { symbol: 'EGFR', log2fc: -1.8, pvalue: 0.0004 },
  { symbol: 'ACTB', log2fc: 0.1, pvalue: 0.7 }
];

KatuCharts.chart('container', {
  series: [{
    type: 'volcano',
    name: 'DEG Analysis',
    data: genes.map(g => ({ x: g.log2fc, y: -Math.log10(g.pvalue), name: g.symbol }))
  }]
});
```

### DataTable Module

```js
import KatuCharts from 'katucharts.js';
import { DataTableModule, DataTable } from 'katucharts.js/datatable';

KatuCharts.use(DataTableModule);

const data = [{ name: 'Alpha', value: 1.5 }, { name: 'Beta', value: 2.25 }];
KatuCharts.dataTable('container', { data });   // same as new DataTable('container', { data })
```

**`new DataTable(container, options)`**

| Method | Description |
|--------|-------------|
| `setData(data, columns?)` | Replace all data, and the columns when given |
| `getData()` | Return current data array |
| `getSelectedRows()` | Return selected row objects |
| `selectRow(index)` | Select a row, or several when given an array of indices |
| `deselectRow(index)` | Deselect a row, or several |
| `selectRows(indices, triggerEvent?)` / `deselectRows(indices?, triggerEvent?)` | Same for several rows, optionally without firing `selectionChange` |
| `selectAll()` / `deselectAll()` / `clearSelection()` | Select all rows / clear the selection |
| `sort(column, direction?)` | Sort by column |
| `setFilter(column, value)` / `clearFilter(column?)` | Set or remove a column filter |
| `filter([{ column, value }, ...])` | Replace every active column filter |
| `search(query)` | Global text search |
| `exportCSV()` / `exportJSON()` | Download the data |
| `exportData(format, filename?)` | Download as `'csv'`, `'json'` or `'html'`, or copy with `'clipboard'` |
| `destroy()` | Remove and release resources |

**ColumnDefinition**

| Option | Type | Description |
|--------|------|-------------|
| `field` | `string` | **required** — key of the column in each row (`id` and `accessorKey` are accepted too) |
| `title` | `string` | Header label |
| `type` | `'string' \| 'number' \| 'date' \| 'boolean' \| 'custom'` | |
| `width` | `number \| string` | Column width |
| `sortable` | `boolean` | |
| `filterable` | `boolean` | |
| `accessorFn` | `(row) => any` | Computes the cell value instead of reading `field` |
| `formatter` | `(value, row) => string` | Custom cell text; `this` has `value`, `row`, `column` and `rowIndex` |
| `visible` | `boolean` | |
| `align` | `'left' \| 'center' \| 'right'` | |
| `pinned` | `'left' \| 'right' \| false` | Freeze column |
| `cellStyle` | `object \| (value, row) => object` | Inline style; same `this` as `formatter` |

**DataTableOptions (key fields)**

```js
const rows = [{ name: 'Alpha', value: 1.5 }, { name: 'Beta', value: 2.25 }];

const table = new DataTable('container', {
  data: rows,
  columns: [
    { field: 'name', title: 'Name', type: 'string', sortable: true },
    { field: 'value', title: 'Value', type: 'number', formatter: (value) => value.toFixed(2) }
  ],
  selection: { mode: 'multi', checkbox: true },
  pagination: { enabled: true, pageSize: 25, pageSizes: [10, 25, 50] },
  sorting: { enabled: true, multiSort: true },
  filtering: { enabled: true, showFilterRow: true },
  exporting: { enabled: true, formats: ['csv', 'json'], filename: 'export' }
});
```

`selection.mode: 'multiple'`, `pagination.pageSizeOptions` and `export` are accepted as other names
for `'multi'`, `pageSizes` and `exporting`.

### React Wrapper

```js
import KatuCharts from 'katucharts.js';
import { KatuChartsReact } from 'katucharts.js/react';

function SalesChart() {
  return (
    <KatuChartsReact
      katuCharts={KatuCharts}
      options={{
        chart: { type: 'line' },
        title: { text: 'Monthly Sales' },
        series: [{ name: 'Revenue', data: [120, 200, 150, 80, 270] }]
      }}
      callback={(chart) => {
        console.log('chart ready', chart);
      }}
      containerProps={{ style: { height: '400px' } }}
    />
  );
}
```

| Prop | Type | Description |
|------|------|-------------|
| `katuCharts` | `KatuChartsStatic` | **required** — the `KatuCharts` import |
| `options` | `KatuChartsOptions` | **required** — chart configuration |
| `callback` | `(chart) => void` | Called after chart is initialized |
| `containerProps` | `HTMLAttributes<HTMLDivElement>` | Props for the wrapper `<div>` |
| `constructorType` | `string` | Factory to call instead of `chart`, for example `'stockChart'` |
| `immutable` | `boolean` | Recreate the chart on every options change instead of updating it |
| `allowChartUpdate` | `boolean` | `false` ignores later options changes |

---

## Streaming & Real-time

### StreamAdapter

```js
import KatuCharts, { StreamAdapter } from 'katucharts.js';

const chart = KatuCharts.chart('container', {
  series: [{ type: 'line', name: 'Live', data: [] }]
});
const series = chart.series[0];
```

**`StreamAdapter.fromWebSocket(ws, series, parseMessage, options?)`**

```js
const ws = new WebSocket('wss://feed.example.com');
const sub = StreamAdapter.fromWebSocket(
  ws,
  series,
  (message) => ({ x: Date.now(), y: message.value }),   // receives the parsed JSON message
  { shift: true }
);
sub.unsubscribe();
```

**`StreamAdapter.fromEventSource(source, series, eventName, parseMessage, options?)`**

```js
const source = new EventSource('/stream');
const sub = StreamAdapter.fromEventSource(
  source,
  series,
  'price',
  (data) => ({ x: Date.now(), y: parseFloat(data) }),
  { shift: true }
);
```

**`StreamAdapter.fromPolling(fetchFn, series, intervalMs, options?)`**

```js
const sub = StreamAdapter.fromPolling(
  async () => {
    const res = await fetch('/api/latest');
    const json = await res.json();
    return { x: Date.now(), y: json.value };
  },
  series,
  2000,
  { shift: true }
);
```

All three return a `{ unsubscribe() }` handle.

### UpdateScheduler

Collects data operations on several series and applies them in one redraw per frame.

```js
import KatuCharts, { UpdateScheduler } from 'katucharts.js';

const chart = KatuCharts.chart('container', {
  series: [{ name: 'A', data: [1, 2] }, { name: 'B', data: [3, 4] }]
});
const scheduler = new UpdateScheduler({ maxFps: 30 }, () => chart.redraw());

scheduler.schedule(chart.series[0], 'addPoint', { point: { x: 2, y: 10 } });
scheduler.schedule(chart.series[1], 'addPoint', { point: { x: 2, y: 20 } });
```

| Method | Description |
|--------|-------------|
| `schedule(series, type, payload)` | Queue an update for the next frame |
| `flush()` | Apply the queued updates now |
| `destroy()` | Discard queued updates and stop |

Update types and their payloads: `'addPoint'` (`{ point, shift? }`), `'addPoints'`
(`{ points, shift? }`), `'removePoint'` (`{ index }`) and `'setData'` (an array of
`{ x, y }` points).

### CircularBuffer

Fixed-size FIFO buffer for rolling windows.

```js
import { CircularBuffer } from 'katucharts.js';

const buffer = new CircularBuffer(100);
buffer.push({ x: Date.now(), y: 42 });
buffer.toArray(); // last 100 items, oldest first
```

---

## Events

### EventBus API

Charts expose an `events` bus accessible after creation. You can also pass callbacks directly in the options object.

```js
chart.events.on('point:click', (point) => console.log(point));
chart.events.once('chart:render', () => console.log('rendered'));
chart.events.off('point:click');
```

| Method | Description |
|--------|-------------|
| `on(event, callback)` | Subscribe (persistent) |
| `once(event, callback)` | Subscribe (fires once, then removed) |
| `off(event, callback?)` | Unsubscribe; omit callback to remove all listeners for event |
| `emit(event, ...args)` | Fire event manually |
| `removeAllListeners()` | Clear every listener |

### Built-in Events

| Event | Fired when |
|-------|-----------|
| `chart:render` | Chart drawn |
| `chart:redraw` | Chart redrawn |
| `chart:selection` | Drag selection made |
| `chart:beforePrint` / `chart:afterPrint` | Around the print dialog |
| `chart:afterZoom` | Zoom applied or reset |
| `drilldown:drilldown` | Point drilled into |
| `drilldown:drillup` | Drilled back up |
| `point:mouseover` | Mouse enters a point |
| `point:mouseout` | Mouse leaves a point |
| `point:click` | Point clicked |
| `point:select` | Point selected or unselected (`selected` tells which) |
| `series:visibilityChanged` | Series shown or hidden |
| `series:dataChanged` | Series data changed |
| `series:mouseenter` / `series:mouseleave` | Mouse enters / leaves a series |

The chart is drawn before `KatuCharts.chart()` returns, so use the `load` callback in
`chart.events` to run code on the first render.

Callbacks in the `options` object receive `this` as context:

```js
chart: {
  events: {
    click(event) { console.log('clicked at', event.xAxis[0].value); }
  }
},
series: [{
  events: {
    legendItemClick() { return false; }  // return false to prevent default
  }
}]
```

---

## Export

The `ExportModule` functions can be used directly when the built-in export button is insufficient.

```js
import { ExportModule } from 'katucharts.js';

const svg = chart.getSVG();

await ExportModule.exportPNG(svg, 'chart', 2);
await ExportModule.exportJPEG(svg, 'chart', 2, 0.9);
await ExportModule.exportPDF(svg, 'chart', 2);
ExportModule.exportSVG(svg, 'chart');
ExportModule.exportCSV([{ name: 'Sales', data: [{ x: 1, y: 10 }, { x: 2, y: 20 }] }], 'data');
ExportModule.print(svg, 800);
```

| Function | Description |
|----------|-------------|
| `inlineStyles(svgNode)` | Clone an `<svg>` element and inline computed styles; returns SVG string |
| `exportSVG(svgString, filename?)` | Download as `.svg` |
| `exportPNG(svgString, filename?, scale?)` | Render to canvas, download `.png` |
| `exportJPEG(svgString, filename?, scale?, quality?)` | Download `.jpeg` (quality 0–1) |
| `exportPDF(svgString, filename?, scale?)` | Download `.pdf` (see below) |
| `setJsPDF(jsPDF)` | Supply the `jsPDF` constructor used by `exportPDF` |
| `exportCSV(seriesData, filename?, options?)` | Download `.csv` |
| `getCSV(seriesData, options?)` | Return CSV as string |
| `print(svgString, maxWidth?)` | Open print dialog |
| `svgToCanvas(svgString, scale, bgColor?)` | Returns `Promise<HTMLCanvasElement>` |

### PDF export

PDF export uses [jsPDF](https://github.com/parallax/jsPDF), taken from the first of these
that is available:

1. the constructor given to `ExportModule.setJsPDF`;
2. a `jspdf` or `jsPDF` global on the page;
3. the installed `jspdf` package, when the bundler resolves optional imports (Vite, Rollup, esbuild);
4. jsPDF 2.5.2 loaded from `cdn.jsdelivr.net`, pinned with a subresource integrity hash.

With webpack, or when the page must not contact a CDN, pass it in explicitly:

```js
import { jsPDF } from 'jspdf';
import { ExportModule } from 'katucharts.js';

ExportModule.setJsPDF(jsPDF);
```

---

## Custom Modules

Any module must implement `{ name: string, init(katucharts): void }`.

```js
import KatuCharts, { BaseSeries } from 'katucharts.js';

class DotsChart extends BaseSeries {
  render() {
    const { xAxis, yAxis } = this.context;
    this.group.selectAll('circle')
      .data(this.data)
      .join('circle')
      .attr('cx', d => xAxis.getPixelForValue(d.x))
      .attr('cy', d => yAxis.getPixelForValue(d.y))
      .attr('r', 6)
      .attr('fill', this.getColor());
  }
}

const DotsModule = {
  name: 'dots',
  init(KC) {
    KC.ChartRegistry.registerType('dots', DotsChart);
  }
};

KatuCharts.use(DotsModule);

KatuCharts.chart('container', {
  series: [{ type: 'dots', data: [3, 1, 4, 1, 5] }]
});
```

---

## License

Source-available under the [KatuCharts EULA](./LICENSE).  
Free for personal and commercial use with attribution. Paid license removes attribution requirement.

Apply a paid key once, before creating any chart:

```js
KatuCharts.setLicenseKey('YOUR-LICENSE-KEY');
```

The key is checked offline and then confirmed in the background with
`https://charts.katudv.com`, which receives the key, its id and the host name of the page.
`KatuCharts.configureLicensing({ verifyUrl, mode, gracePeriodMs, recheckIntervalMs })`
changes the endpoint and how unconfirmed keys are treated, and `KatuCharts.isLicensed()`
returns the current state.

The bundles include third-party code under its own licenses, listed in
`dist/THIRD-PARTY-NOTICES.txt`.
