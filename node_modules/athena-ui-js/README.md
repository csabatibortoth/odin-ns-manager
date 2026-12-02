# Athena UI

A small, dependency-free UI framework written as ES modules. It ships the building blocks of a multipurpose application: forms, tables,
charts, dialogs, menus, a router and themes, a dashboard of widgets, a Kanban board, a code editor and more. Use single components from their own
entry points, or let one `init()` call generate the page layout (header, menu, content wrapper, footer) with its theme.

Current version: **2.14.0**

[Quick start](#usage) · [API](#api) · [Components](#charts) · [Themes](#themes) · [Tests](#tests) · [Release notes](#releases)

## Status

The exported API of `src/athena-ui.js` follows [semantic versioning](https://semver.org/): breaking changes only come with a new major version.
**Coming from 1.x? Read [docs/migration-2.0.md](docs/migration-2.0.md)** (no jQuery, no globals, no hashing in the browser, native dialogs, CSS layer).
Known limits are listed below, so you can judge whether it fits your project:

- Rich text uses the deprecated `document.execCommand`. Content is sanitized in the browser, but sanitize it on the server too.
- The session cookie is readable from JavaScript. It is a UI state, not a security boundary: authenticate on the server.
- Virtual table rows have a fixed height (set it with `virtual.rowHeight`; the CSS variable `--row-height` follows); with `wrap: true` the text wraps at `--athena-table-wrap-line-height` and is clipped to that row.
- Translations: English and Hungarian.
- Athena UI has **no dependencies**: no jQuery, no bundled library, nothing is loaded at run time, and nothing is put on `window` unless you opt in with
  `athena-ui-js/classic`. The older generators (`generateLoginForm`, the layout and the header / footer menu built from `menuItems`) are plain DOM too.
- The default theme follows the system's dark mode. Put `data-mode="light"` on `<html>` (or use `createThemeManager`) to choose.
- Dialogs, the accordion, the dropdown menu and tooltips use the native `<dialog>`, `<details>` and popover elements, so they need a browser that supports cascade layers and `<dialog>` (2022 or later). The dropdown menu and the tooltips are native popovers (the `popover` attribute) in browsers that have them (Chrome / Edge 114, Safari 17, Firefox 125), and a plain fallback in older ones.

## Features

**Data and layout**
- Tables: sorting, filtering, pagination, row selection, inline editing, resizable and changeable columns, expanding rows, a stacked layout for narrow tables, virtual scrolling for thousands of rows, rows from a server and CSV export
- SVG charts (bar, line, area, sparkline, pie, donut): time axis, tooltips, zoom, clickable legend, table of values, streaming, animated updates
- Dashboard of widgets (`createWidgetGrid`): move, resize, add from a gallery, lock, undo and redo, a layout per width, saved as JSON; mouse, touch and keyboard
- Kanban board (`createBoard`), JSON tree, cards, grid, badges, avatars, KPI tiles, facts, page header, empty and loading states

**Forms and input**
- Form builder with validation and server errors, form dialogs, sign in / sign up / password forms that password managers understand
- Autocomplete, multi select, file upload, drag-and-drop area, stepper, date and time ranges, rich text and WYSIWYG editor

**Code**
- Syntax highlighting (including `<script>` and `<style>` in HTML and nested template strings), a code editor on a real `<textarea>` (with optional folding, a minimap and multiple cursors), a diff view

**Navigation and feedback**
- Menu with groups, badges and a user menu, as a bar or a vertical rail, bottom tabs on a phone; tabs, accordion, dropdown, sidebar, breadcrumbs, pagination, hash / history router
- Dialogs and confirmations, toasts, alerts, spinner, progress bar, tooltips, animations that respect reduced motion

**Foundation**
- Themes and modes (light / dark / like the system) with a theme manager, a picker and a no-flash boot script; tokens for colours, shape and type; translations (English, Hungarian)
- Safe DOM building (`el`, `createSafeBuilder`): text stays text, no event attributes, no inline style
- Written as ES modules, no build step, no dependencies, TypeScript definitions, one entry point per component, and a cascade layer so your CSS always wins
- Content-Security-Policy friendly: no inline script, no inline style, text from data is only ever inserted as text (the browser tests run under a strict policy)
- Keyboard and ARIA support

## Requirements

- A current browser: ES modules, the native `<dialog>` and `<details>` elements and cascade layers (`@layer`, `@import ... layer()`): Chrome / Edge 99, Safari 15.4, Firefox 97 or later
- The page has to be served over HTTP(S). Modules do not load from `file://`.
- Nothing else: Athena UI has no runtime dependencies. (TypeScript is a dev dependency, used to write the type definitions.)

## Installation

```sh
npm install athena-ui-js
```

```js
import { init, generateTable } from "athena-ui-js";        // everything
import { generateTable } from "athena-ui-js/table";        // or only what you use, so the rest is never downloaded
```

The entry points are `table`, `chart`, `dialog`, `menu`, `navigation`, `forms`, `feedback`, `components`, `inputs`, `router`, `session`, `theme`, `i18n`, `format`,
`validation`, `motion`, `widgets`, `board`, `code`, `json-tree`, `sanitize`, `csv`, `dom` and `controls`; besides them `app` (the page layout without the components),
`classic` (everything on `window`), `testing` (for your tests) and `theme-boot.js`. TypeScript definitions are included (`types/`, generated from the JSDoc with `npm run types`).
The package has `"sideEffects"` for `classic.js`, `theme-boot.js` and CSS only, so a bundler drops everything you do not import.

Without npm, serve the `src` folder with any static web server and open `index.html` to see the example.

### The demo application

**Try it live: https://athena-ui-js-demo-duc7dncrfhg5fxfs.northeurope-01.azurewebsites.net** (sign in with `demo` / `demo-pass`, or `admin` / `admin-pass`; the app sleeps when nobody visits, so the first request can take a few seconds).

`demo/` is a demo and test application: tables with 100,000 rows from a server, a streaming chart, the widget dashboard and its gallery, the board, the code editor (also with folding, a minimap and several cursors), the JSON tree, motion, a theme inspired by LCARS (Bridge), every field type, native dialogs, a menu with groups inside groups, themes
and modes, and a real sign in, served by a small Node server (no dependencies) under a strict Content-Security-Policy. The footer shows the version and, on a deployed site, the commit it was built from.

```sh
npm run demo          # http://localhost:3000
npm run test:demo     # the server, the API and every page in a real browser
```

GitHub Actions tests it and deploys it to an Azure App Service: [demo/README.md](demo/README.md) has the one-time set up.

## Usage

```html
<!-- jQuery is not needed -->
<script type="module">
    import { init, clearWrapper, generateLoginForm } from "./athena-ui.js";

    init({
        theme: { id: 0 },
        config: { header_title_text: "My App", login_enabled: true },
        menuItems: {
            headerMenu: [
                { id: "menu-home", class: "menu-item", text: "", inner_text: "Home" },
                { id: "menu-login", class: "menu-item", text: "", inner_text: "Login" }
            ],
            footerMenu: []
        },
        nav: page => {
            if (page === "Login") {
                clearWrapper();
                generateLoginForm();
            }
        },
        login: ({ username, password }) => console.log(`${username} logged in`)
    });
</script>
```

`init()` returns a Promise that resolves with the effective configuration once
the theme is loaded and the layout is generated.

### Inside a page: createApp

`init()` builds the page layout into the body. `createApp` builds it into an element of your own page, so Athena UI can be one part of a larger one:

```js
const app = await createApp({ root: "#my-section", config: { generateHeader: false, generateFooter: false } });
generateTable({ parent: "wrapper", /* ... */ });      // the wrapper of the app is the default parent
app.destroy();
```

It takes the options of `init()`. The header and footer follow the settings `generateHeader` and `generateFooter`. The parts have fixed ids, so use one app per page.

`init`, `createApp`, `setTheme`, `config` and `loadScript` are also in a small entry of their own: `import { init } from "athena-ui-js/app"` loads the layout and the theme and none of the components
(the root file `athena-ui-js` loads every module), so a page that picks its components from the other entry points downloads only those.

### init options

| Option | Description |
| --- | --- |
| `theme` | `{ id }` of a theme registered in `res/themes/themes.js`, or `{ href }` of a custom stylesheet. Defaults to the default theme. |
| `config` | Settings overriding the defaults, see [Configuration](#configuration). |
| `menuItems` | `{ headerMenu, footerMenu }`, arrays of `{ id, class, text, inner_text }`. Placeholder items are generated without it. |
| `nav` | Called without arguments when the wrapper is generated, and with the `inner_text` of the item on menu clicks. |
| `login` | Called with `{ username, password }` when the login button is clicked and `login_enabled` is set. |
| `register` | Called with `{ username, email, password }` when a valid registration form is submitted and `registration_enabled` is set. |
| `lostPassword` | Called with `{ email }` when a valid lost password form is submitted and `lost_password_enabled` is set. |
| `changePassword` | Called with `{ currentPassword, newPassword }` when a valid change password form is submitted and `change_password_enabled` is set. |

### Configuration

| Setting | Default | Description |
| --- | --- | --- |
| `header_title_text` | `"Athena UI"` | Title in the header |
| `header_img_url` | | Header logo URL |
| `copyright` | placeholder text | Footer text, the version is appended |
| `version` | the version of the package | Version shown in the footer |
| `bordered` | `true` | Draw a border around the layout blocks |
| `generateHeader`, `generateFooter` | `true` | Generate the header / footer block |
| `generateHeadercontent`, `generateFooterContent`, `generateWrappercontent` | `true` | Generate the content of the block |
| `login_enabled` | `false` | Call the `login` callback from the login form |
| `registration_enabled` | `false` | Call the `register` callback from the registration form |
| `lost_password_enabled` | `false` | Call the `lostPassword` callback from the lost password form |
| `change_password_enabled` | `false` | Call the `changePassword` callback from the change password form |
| `login_remember_me` | `false` | Show a "Remember me" checkbox in the login form, passed to `login` as `remember` |
| `locale` | `"en"` | Language of the generated texts (`en`, `hu`, or your own, see [Translations](#translations)) |
| `session_cookie` | `"athena_session"` | Name of the session cookie |
| `session_days` | `7` | Lifetime of a remembered session in days |
| `customLoader` | | URL of an extra classic script, loaded before the layout is generated |
| `container_class`, `header_class`, `header_menu_class`, `wrapper_class`, `footer_class`, `footer_menu_class`, `loginForm_class`, `registrationForm_class`, `lostPasswordForm_class`, `changePasswordForm_class` | | CSS classes of the generated blocks |

### API

Everything is exported from `athena-ui.js`:

| Export | Description |
| --- | --- |
| `init(options)` | Loads everything and generates the layout |
| `config` | The live configuration object |
| `generateBasicLayout()`, `generateHeader()`, `generateWrapper()`, `generateFooter()` | Layout generation |
| `clearHeader()`, `clearWrapper()`, `clearFooter()`, `clearHeaderMenu()`, `clearFooterMenu()` | Empty a block |
| `generateBasicMenu(options)` | Generate a menu into any parent |
| `generateLoginForm()`, `getLoginFormData()` | Login form into the wrapper, and its current values |
| `generateRegistrationForm(parent)`, `getRegistrationFormData()`, `validateRegistrationForm()` | Registration form (username, email, password, confirmation) into `parent` (default `wrapper`). Validated before the callback is called. |
| `generateLostPasswordForm(parent)`, `getLostPasswordFormData()` | Lost password form (email) |
| `generateChart(options)` | Draw a chart, see [Charts](#charts) |
| `generateTable(options)` | Draw a table, see [Tables](#tables) |
| `generateChangePasswordForm(parent)`, `getChangePasswordFormData()`, `validateChangePasswordForm()` | Change password form |
| `generateForm`, `generateField`, `generateButton` | Form builder, see [Forms](#forms) |
| `showToast`, `generateAlert`, `generateSpinner`, `generateProgress` | See [Feedback](#feedback) |
| `showDialog`, `alertDialog`, `confirmDialog`, `promptDialog` | See [Dialogs](#dialogs) |
| `generateTabs`, `generateBreadcrumbs`, `generatePagination`, `generateAccordion`, `generateDropdown`, `generateSidebar` | See [Navigation](#navigation) |
| `createRouter(options)` | See [Router](#router) |
| `generateMenu(options)`, `generateHeaderMenu({ items })` | See [Menu component](#menu-component) |
| `generateSignInForm`, `generateSignUpForm`, `generatePasswordResetForm`, `generatePasswordChangeForm`, `createAuthState` | See [Signing in](#signing-in-recommended) |
| `showFormDialog`, `showConfirm` | See [Dialogs](#dialogs) |
| `createThemeManager`, `generateThemePicker` | See [Themes and modes](#themes-and-modes-light--dark--like-the-system) |
| `generateDateTimeRange`, `toLocalInput`, `fromLocalInput` | See [Date and time range](#date-and-time-range) |
| `generatePageHeader`, `generateFacts`, `generateEmptyState`, `generateLoading`, `copyToClipboard` | See [Page parts and formatting](#page-parts-and-formatting) |
| `formatBytes`, `formatNumber`, `formatDuration`, `formatRelativeTime`, `formatDate` | Format helpers on top of `Intl`, in the current language |
| `el`, `setContent`, `resolveElement`, `asHandle`, `createSafeBuilder` | See [Safe DOM building](#safe-dom-building) |
| `animate`, `flip`, `stagger`, `spring`, `tween`, `transition`, `viewTransition`, `setMotion`, `prefersReducedMotion`, `easings`, `generateSkeleton` | See [Motion](#motion-animations-and-transitions) |
| `registerWidget`, `unregisterWidget`, `createWidgetGrid`, `createWidgetGallery`, `getWidgetTypes`, `getWidgetType`, `placeItem`, `compact`, `findFreeSpot`, `normalize` | See [Widgets](#widgets-a-dashboard-that-can-be-built) |
| `createBoard`, `columnAt`, `indexAt`, `stepOf`, `focusStep`, `scrollSpeed` | See [Board](#board-columns-of-cards-that-are-moved) |
| `highlightCode`, `generateCodeBlock`, `createCodeEditor`, `createDiffView`, `registerLanguage`, `tokenize`, `diffLines` | See [Code](#code-highlighting-an-editor-and-a-diff) |
| `generateJsonTree`, `parseJson`, `pathOf`, `valueText` | See [JSON tree](#json-tree) |
| `generateCard`, `generateSection`, `generateGrid`, `generateBadge`, `generateAvatar`, `generateStat`, `generateLink`, `generateTooltip` | See [Components](#components) |
| `generateAutocomplete`, `generateMultiSelect`, `generateFileUpload`, `generateDropZone`, `generateStepper`, `generateDateRange`, `generateRichText`, `generateWysiwyg` | See [Inputs](#inputs) |
| `sanitizeHtml(html)`, `htmlToText(html)`, `isSafeUrl(url)` | The allow-list sanitizer behind the rich text editor |
| `setSession`, `getSession`, `isLoggedIn`, `logout`, `onSessionChange` | See [Session](#session) |
| `translate`, `setLocale`, `getLocale`, `addMessages` | See [Translations](#translations) |
| `validateValue`, `validateAll` | The validator behind the form builder |
| `toCsv(columns, rows)`, `downloadFile(name, text)` | CSV helpers |
| `setTheme({ id })` | Switch the theme at runtime |
| `openModal(id)`, `closeModal(id)` | Show / hide a `.modal` element (default id: `myModal`). Elements with the `close` class close their modal. |
| `loadScript(src)` | Load a classic script once, returns a Promise |
| `Cookies` | `get(name)`, `set(name, value, { expires, path, domain, sameSite, secure })`, `remove(name)`: a small cookie helper (`expires` is days or a Date) |
| `createApp(options)` | `init` into any element, see [Inside a page](#inside-a-page-createapp) |
| `HTMLElementGenerator(options)` | Generates a div, span, p, heading or img and appends it to the element with the id `parent` |
| `HTMLControlGenerator(options)`, `HTMLControlGenerator.create(options)`, `HTMLControlGenerator.register(type, factory)` | Generates inputs, selects and lists from an options object. `create` builds without appending and returns the element. `registerHungarianInputControls()` adds the types `hunPIN`, `hunCRID` and `hunTID` |

HTMLElementGenerator and HTMLControlGenerator used to be projects of their own. They are part of Athena UI now (the calls and options are the
same, and HTMLControlGenerator has no jQuery in it); the old repositories are no longer developed.

### Charts

```js
const chart = generateChart({
    type: "line",                // "bar" | "line" | "area" | "sparkline" | "pie" | "donut"
    parent: "wrapper",           // element, id or selector (default "wrapper")
    title: "Revenue",
    labels: ["Q1", "Q2", "Q3"],
    series: [
        { name: "2025", data: [12, 19, 8] },
        { name: "2026", data: [14, 17, 12], color: "#e15759" }
    ],
    table: true                  // adds "Show as table" with the values
});
```

Charts are inline SVG, nothing is styled inline (a strict Content-Security-Policy works), negative values are supported. `pie` and `donut` use the
first series, one slice per label. `sparkline` is a small line without axes (120 x 32 by default) for a table cell or a tile.
Other options: `id`, `width` (600), `height` (360), `legend`, `zero: false` (a line chart's value axis may start near the smallest value).

- **Colours** come from the theme: `--series-1` ... `--series-8` (see `appearance.css`), so every chart follows light / dark. `color` overrides one series.
- **Tooltips** show on hover and on keyboard focus (every point and bar is focusable and named). In a long line chart the tooltip follows the pointer.
- **Legend**: click (or Enter / Space) on an entry hides and shows that series.
- **Time axis**: `times: [Date | ms | "2026-11-19T10:00"]` (line and area). Ticks fall on round times, points sit at their real distance.
  `timeFormat` writes the time in the tooltips and in the table of values: a function of the time in ms, or the options of `Intl.DateTimeFormat`
  (`{ hour: "2-digit", minute: "2-digit" }`; the default is the long form, "Nov 19, 2026, 6:15:09 PM", which wraps in a narrow table).
- **Dots**: `points: false` never draws the dots, however few the points are (a half-filled window of 12 minutes then looks like a full one of 15); the tooltip still follows the pointer
  and the keyboard. A point on its own after a gap (`gaps: true`) has a tooltip of its own.
- **Reading with the keyboard**: focus the plot (Tab); Left and Right move the tooltip from point to point, Home and End go to the first and the last point, Esc hides it.
  With `zoom: true` the arrows pan, so Alt + arrow reads.
- **Zoom** (`zoom: true`, line and area): drag over the plot, double click or the reset button zoom out. On the plot, + and - zoom, the arrow keys pan,
  0 resets. `chart.zoom(from, to)`, `chart.resetZoom()`, `chart.getZoom()`, `onZoom(range)` and `zoomRange` (ms with `times`, otherwise the point index).
- **Long series** are thinned to the width of the plot (the lowest and the highest value of every slice stay, so peaks are not lost), and dots are only drawn up to 80 points in view.
- **Streaming**: `chart.push({ x: Date.now(), values: [12, 3] }, { maxPoints: 500 })` adds a point to every series, drops the oldest ones and redraws at most once per frame.
- `chart.update({ series })` redraws with changes, `chart.destroy()` removes the chart and its table. `generateChart` returns the `<svg>` element that carries these
  methods, or `null` when the options are invalid.
- **Morph:** when `update({ series })` keeps the number of points, bars, lines and points move from the old values to the new ones. Not on zoom, resize or `push`, not for very long series, not under reduced motion; `animate: false` switches it off.

### Tables

```js
const { setRows } = generateTable({
    parent: "wrapper",
    caption: "Users",
    columns: [{ key: "name", label: "Name" }, { key: "age", label: "Age", format: v => `${v} y` }],
    rows: [{ name: "Anna", age: 31 }, { name: "Béla", age: 27 }],
    filter: true,                // text filter box
    pageSize: 10,                // 0 = no pagination
    onRowClick: row => console.log(row)
});
```

Click a header to sort (disable with `sortable: false`, or per column). Other options: `id`, `class`,
`emptyText`. Returns `{ element, setRows(rows), getSelected(), clearSelection(), toCsv(), exportCsv(filename) }`.

- `selectable: true` adds a checkbox column (the header checkbox selects every filtered row), `onSelectionChange(rows)` reports changes.
- A column with `editable: true` can be edited with a double click, or Enter / F2 on the focused cell. `onEdit(row, key, value, oldValue)` is called after the edit; return `false` to reject it. Numeric cells stay numbers.
- `resizableColumns: true` puts a drag handle on every header edge. The handle is focusable too: Left / Right resize by 10 px, Shift by 50 px, double click resets the column to its configured `width`. Columns take `width`, `minWidth` and `maxWidth`; `onColumnResize(key, width)` and `getColumnWidths()` let you persist the layout.
- `virtual: { height: 400, rowHeight: 36, overscan: 5 }` (or `virtual: true`) renders only the rows in view and keeps the scroll bar the size of the whole list, so 10 000+ rows stay fast. Rows have a fixed height (the theme enforces it), the table scrolls inside `height` and its header stays visible. It replaces pagination; filtering, sorting, selection, editing and CSV export work as usual.
- With a virtual table, `wrap: true` wraps the text at its own line box, `--athena-table-wrap-line-height` (default `1.4`), instead of at the row height. Text beyond the fixed row is clipped. Set that variable on the table or an ancestor to tune it; an application that already has its own `line-height` rule for wrapped cells should set the variable instead, because Athena's selector is more specific. The row height never changes.
- **Expanding rows**: `expandRow(row)` adds a toggle column; its result (text or a Node you build) becomes a detail row directly below the row, also in a virtual table. The toggle has `aria-expanded` and keeps focus across the redraw; the virtual window and its spacers follow the added height, so scrolling past open details still shows the expected rows. Open details are measured once after insertion; a detail that changes size later is not re-measured.
- **Columns at runtime**: `getColumns()` returns the visible keys in order; `setColumns(keysOrObjects)` hides, adds back or reorders columns without making a new table, so rows, selection and focus stay. `getColumnWidths()` and `getSelected()` keep working.
- Hooks and looks: `cellClass(row, column)` and `rowClass(row)` return a class name (or a list) for a cell or a row. `focusableRows: true` makes rows reachable with Tab (`rowLabel(row)` is their aria-label); together with `onRowClick` they open with Enter and Space. `density: "compact"`, and `wrap: true | false` (long text wraps, or stays on one line with an ellipsis). The pager is hidden when there is only one page.
- Column extras: `render(row, value)` returns text or a Node (built by you, so it is safe by construction), `align: "left" | "center" | "right"`. Text longer than 24 characters gets its full text as a tooltip (`title: false` switches it off).
- **Narrow screens**: `stack: true` (or a number: the width in px) shows every row as a block, with the label of the column (`data-label`) next to each value, while the table is narrower
  than 600 px. It follows the width of the table, not of the screen (a table in a narrow sidebar stacks on a wide screen), and the table gets the class `is-stacked`. Not for virtual tables.
- A virtual table that starts empty draws a full window as soon as it gets rows, and measures again when the scroll area changes size.
- **Rows from a server**: `dataSource: async ({ page, pageSize, cursor, sort, filter }) => ({ rows, total })`. Sorting, the (debounced) filter box and the pager ask it again,
  a slow request shows a loading state, a failed one an error with a Retry button, and an answer that comes too late is ignored. Answer with `total` for numbered pages
  (`page` is 0-based), or with `nextCursor` for a "Load more" button (`cursor` is what the last answer gave). `table.reload()` asks again.
- **Rows from a server and virtual scrolling**: `dataSource` together with `virtual` (every answer needs `total`) scrolls through `total` rows. The rows in view are asked for in chunks of
  `chunkSize` (default 50, `page` is the chunk number), chunks you scroll past are skipped, rows that have not arrived yet show a placeholder, and a failed chunk can be retried.
  The select-all checkbox only selects the rows that have arrived.
- `rowActions: [{ label: "Delete", danger: true, onclick: row => remove(row), hidden: row => row.locked, ariaLabel: row => "Delete " + row.name }]` adds a column of buttons.
- `exportCsv()` downloads the filtered and sorted rows. Cells that start with `=`, `+`, `-` or `@` are prefixed with `'` so a spreadsheet does not run them as formulas.

### Forms

```js
const form = generateForm({
    parent: "wrapper",
    submitText: "Save",
    fields: [
        { name: "name", label: "Name", required: true, minLength: 2, help: "At least 2 characters" },
        { name: "email", label: "Email", type: "email", required: true },
        { name: "password", label: "Password", type: "password", required: true },
        { name: "password2", label: "Repeat", type: "password", match: "password" },
        { name: "country", label: "Country", type: "select", placeholder: "Choose...", options: ["Hungary", "Italy"] },
        { name: "plan", type: "radio", label: "Plan", options: ["Free", "Pro"], value: "Free" },
        { name: "news", type: "switch", label: "Newsletter" }
    ],
    onSubmit: async values => { await save(values); }   // called when every field is valid
});
```

Field types: `text`, `password`, `email`, `number`, `date`, `datetime-local`, `time`, `month`, `week`, `url`, `tel`,
`search`, `color`, `range`, `file`, `hidden`, `textarea`, `select` (`multiple`), `checkbox`, `switch`, `radio`,
`checkboxes`, `autocomplete`, `multiselect`, `daterange` (value `{ from, to }`), `richtext` and `wysiwyg` (value: safe HTML).
The date, time and color types use the native pickers of the browser.

Rules (`required`, `email`, `minLength`, `maxLength`, `pattern`, `min`, `max`, `match`, `validate(value, values)`) can be
given on the field or in `rules`. A field is validated when it loses focus, then on every change. A rejected
`onSubmit` promise is shown as form message and the submit button shows a spinner while it runs.

A field can have `label: values => text` (the caption follows the other fields, and exists even when the function answers nothing at first). With `nested: true` a field called `soa.host` is
`values.soa.host`, and `setValues({ soa: { host: "ns1" } })` fills it (so does `setValues({ "soa.host": "ns1" })`).

The returned form has `getValues()`, `setValues()`, `setErrors({ name: "Taken" })` (server side errors),
`validate()`, `reset()`, `setMessage(text)`, `fields` and `submitButton`. `generateField(options)` builds a single field.

`generateButton({ text, variant, loading, disabled, onclick })` has the variants `primary`, `secondary`, `danger` and
`link`, and returns `{ element, setLoading, setDisabled, setText }`.

### Feedback

```js
showToast({ title: "Saved", message: "All good", type: "success", duration: 4000 });   // info | success | warning | error
showToast({ message: "Zone added", position: "bottom-right", offset: { y: 24 } });      // top-right (default), top-left, top-center, bottom-right, bottom-left, bottom-center
generateAlert({ parent: "wrapper", type: "error", message: "Failed", dismissible: true });
generateSpinner({ parent: "wrapper", size: "large" });
const progress = generateProgress({ parent: "wrapper", label: "Upload", value: 20 });   // no value: indeterminate
progress.setValue(60);
```

### Dialogs

```js
await alertDialog("Saved");
if (await confirmDialog("Delete the item?", { title: "Delete", confirmText: "Delete", danger: true })) { /* ... */ }
const name = await promptDialog("Your name", { validate: v => v ? "" : "Required" });   // null when cancelled
const choice = await showDialog({ title: "Custom", content: "Pick one", buttons: [{ text: "A", value: "a" }, { text: "B", value: "b" }] });
```

Options: `size` ("small" 360 px, "medium" 480 px, "large" 720 px, "full") and `class` (extra class on the dialog).
`showDialog` returns a promise that also carries the open dialog: `const dialog = showDialog({ size: "large", ... }); dialog.element; dialog.close(value);`.
The dialog is shown by a CSS class, not by an inline style, so a strict Content-Security-Policy works.

**Form dialog** and **confirmation** (with `danger: true` Cancel has the first focus, so Enter cancels; with `typeToConfirm` the text field has it):

```js
const saved = await showFormDialog({
    title: "Add host", intro: "The agent connects with this name.", size: "small", submitText: "Add",
    fields: [{ name: "name", label: "Name", required: true }],
    onSubmit: async (values, form) => {
        const answer = await api.addHost(values);                   // when this throws, the message shows in the dialog and it stays open
        if (answer.errors) throw Object.assign(new Error("Check the fields"), { fields: answer.errors });   // or form.setErrors({ name: "Already taken" })
    }
});                                                                    // true when saved, false when dismissed

if (await showConfirm({ title: "Delete host", message: "This cannot be undone.", confirmText: "Delete", danger: true, typeToConfirm: host.name })) { /* ... */ }
```

A dialog is the native `<dialog>` element opened with `showModal()`: the browser puts it above everything (the top layer), makes the page behind it inert, draws the backdrop
(`dialog.dialog::backdrop`), and gives the focus back. Style `dialog.dialog` and `.dialog-inner`. In tests under jsdom use `installDom` from `athena-ui-js/testing`
(it adds `showModal()`), and close a dialog with the `cancel` event, as the browser does for Esc.

Dialogs trap the focus, close with Esc (resolving `null` / `false`) and restore the focus. Text content is
never parsed as HTML. `openModal` / `closeModal` got the same focus handling.

### Navigation

The **dropdown** menu and the **tooltip** are native popovers: they are drawn in the top layer, so no parent with `overflow: hidden` can cut them off and no `z-index` fight is possible;
a click outside and Esc close the dropdown, and the focus goes back to its button. They are placed next to their button by a small helper (it sets two CSS variables, which a strict
Content-Security-Policy allows): below, or above when there is no room below, and always kept inside the window. A tooltip shows on hover and on focus and goes on Esc; a touch does not show it.
Without the popover API the dropdown is a plain menu that is shown and hidden with `hidden`, and the tooltip a CSS one.

```js
generateTabs({ parent: "wrapper", tabs: [{ id: "a", label: "A", content: "First" }, { id: "b", label: "B", content: () => lazyNode() }] });
generateAccordion({ parent: "wrapper", items: [{ title: "Q", content: "A", open: true }], multiple: false });
generateDropdown({ parent: "wrapper", label: "Actions", items: [{ label: "Edit", onclick }, { divider: true }, { label: "Delete", onclick }] });
generateDropdown({ parent: "wrapper", icon: "⋮", ariaLabel: "More actions", items: [{ label: "Edit", onclick }] });   // icon only; also caret: true, toggleClass
generatePagination({ parent: "wrapper", total: 200, pageSize: 10, onChange: page => load(page) });
generateBreadcrumbs({ parent: "wrapper", items: [{ label: "Home", href: "#/" }, { label: "Users" }] });
generateSidebar({ parent: "wrapper", active: "home", onSelect: item => go(item.id),
    items: [{ id: "home", label: "Home" }, { id: "reports", label: "Reports", children: [{ id: "daily", label: "Daily" }] }] });
```

Tabs, dropdown and the combobox inputs follow the WAI-ARIA keyboard patterns (arrow keys, Home / End, Esc).
The sidebar collapses behind a toggle button on small screens.

### Menus with submenus

```js
init({
    menuItems: {
        headerMenu: [
            { id: "menu-home", class: "menu-item", text: "", inner_text: "Home" },
            { id: "menu-more", class: "menu-item", text: "", inner_text: "More", children: [{ inner_text: "Reports" }, { inner_text: "Archive", disabled: true }] }
        ],
        footerMenu: []
    },
    nav: name => router.navigate(`/${name.toLowerCase()}`)   // called with the entry's inner_text
});
```

A submenu opens with a click, Enter, Space or the Down arrow, closes with Esc, a click outside or by choosing an entry,
and supports the arrow keys, Home and End. On the top level the arrow keys, Home and End move along the bar or rail (Home: first item, End: last). The same works in the footer menu.

### Menu component

`generateMenu` is a navigation menu that does not use globals. Items are real links (`href`) or buttons, so Tab, Enter and Space work, and screen readers hear what they are.

```js
const menu = generateMenu({
    parent: "header",                              // an element, an id or a selector
    layout: "responsive",                          // "bar" | "vertical" | "bottom-tabs" | "responsive" (tabs at the bottom under 700px, groups open as sheets)
    followHash: true,                              // the item whose href equals location.hash is the active one
    onNavigate: (item, event) => console.log(item.id),   // only when a person uses an item, never from select() or while building
    items: [
        { id: "home", label: "Home", icon: "⌂", href: "#/" },
        { id: "inbox", label: "Inbox", href: "#/inbox", badge: 3, badgeLabel: "3 unread" },
        { id: "tools", label: "Tools", children: [
            { id: "export", label: "Export" },
            { id: "more", label: "More", children: [{ id: "csv", label: "CSV" }, { id: "json", label: "JSON" }] }
        ] },
        { id: "user", label: "Anna Kiss", avatar: { name: "Anna Kiss" }, align: "end", children: [{ id: "out", label: "Sign out" }] }
    ]
});
menu.select("inbox");                  // marks the current page (class is-active, aria-current="page", has-active on the groups around it)
menu.setBadge("inbox", { text: 12, tone: "bad" });   // a count, text, or { text, tone: "info" | "ok" | "warn" | "bad" }; 0 / null removes it
```

Groups nest to any depth: ArrowDown / ArrowUp open the first level, ArrowRight opens a deeper group and ArrowLeft closes it, Esc closes the innermost group
first, Home / End jump, a click outside closes everything. A badge above 99 shows "99+". `generateHeaderMenu({ items, onNavigate })` puts the same menu into the header.

On a coloured header set `--athena-menu-bg`, `--athena-menu-fg`, `--athena-menu-hover` and `--athena-menu-active` (the line under the active item) on the menu or a parent; without them the bar is
transparent as before.

**A vertical rail:** `layout: "vertical"`, or `layout: "responsive"` with `orientation: "vertical"` (a rail on wide screens, bottom tabs on narrow ones; `menu.update({ orientation })` switches it). Up / Down
move along the rail, Right opens a group beside it, Left or Esc closes it. When there are more bottom tabs than fit, the bar scrolls sideways (the page does not) and keeps the current one in view. `layout: "responsive"` switches to tabs at the bottom up to `breakpoint` px (default 700), and gives the menu the class `is-tabs` while they show.

### Router

```js
const router = createRouter({
    routes: {
        "/": () => renderHome(),
        "/users/:id": ({ params, query }) => renderUser(params.id),
        "/admin": { handler: renderAdmin, title: "Admin" }
    },
    outlet: "wrapper",                                     // emptied before every page
    beforeEach: ({ path }) => path === "/admin" && !isLoggedIn() ? "/login" : undefined,   // false cancels, a path redirects
    notFound: () => renderNotFound()
});
router.start();
router.navigate("/users/5?tab=info");
```

Routes can carry the sign-in rules, so a page does not check them itself:

```js
const router = createRouter({
    auth: auth.routerRules({ loginPath: "/login", homePath: "/", forbiddenPath: "/denied" }),   // { isSignedIn, hasRole, ... }
    focusContent: true, scrollTop: true,                    // after a page is shown: focus the outlet, scroll to the top
    onShown: ctx => menu.select(ctx.path),                  // also onRender (before the page function) and router.onChange(listener)
    routes: {
        "/login": { handler: renderLogin, guestOnly: true },                    // a signed-in person goes home
        "/account": { handler: renderAccount, auth: true },                     // not signed in: /login?next=%2Faccount
        "/admin": { handler: renderAdmin, auth: true, roles: ["admin"] },
        "/report": { handler: renderReport, guard: ctx => ctx.query.id ? undefined : "/reports" }   // false stays, a path redirects
    }
});
```

`mode: "history"` uses real paths instead of the hash, the server then has to answer every path with the page.
Pass `router.navigate` from your `nav` callback to route the menu clicks.

### Components

```js
const grid = generateGrid({ parent: "wrapper", columns: 3 });         // one column on small screens
generateStat({ parent: grid, label: "Revenue", value: "$12k", delta: 8.2 });
generateCard({ parent: grid, title: "Title", content: "Text or a Node", footer: "Footer", image: "a.jpg" });
generateBadge({ parent: "wrapper", text: "new", variant: "success", pill: true });
generateBadge({ parent: "wrapper", text: "doing", tone: 4 });          // tone 1..8: colour pairs for words an application names itself (see "Tones")
generateAvatar({ parent: "wrapper", name: "Ada Lovelace", src: "ada.png" });   // initials without a working image
generateTooltip(buttonElement, "Saves the form");
generateLink({ parent: "wrapper", text: "Docs", href: "https://example.com", external: true });
generateSection({ parent: "wrapper", title: "Section", level: 2, content: "..." });
```

`parent` is the id of an element or the element itself. String content is always inserted as text.

### Inputs

```js
generateAutocomplete({ parent: "wrapper", label: "Country", options: ["Hungary", "Italy"] });
generateAutocomplete({ parent: "wrapper", options: async query => fetchSuggestions(query), minChars: 2 });   // remote data
generateMultiSelect({ parent: "wrapper", options: [{ value: "h", text: "Hungary" }], value: ["h"] });         // getValue(): array
```

`generateAutocomplete` / `generateMultiSelect` take `minChars`, `strict`, `onSelect` and `onChange`.
With `allowFreeText: true`, Enter accepts the typed text instead of a suggestion (no suggestion is
pre-highlighted, so typing a name that matches one no longer traps Enter); `onEnter(text)` is called
with that text, and `getValue()` returns it. Arrow keys still choose a highlighted suggestion, and
the suggestion list is an absolutely positioned overlay, so opening or closing it never moves the
content below the field.

```js
generateFileUpload({ parent: "wrapper", accept: ".png,.pdf", maxSize: 2 * 1024 * 1024, url: "/upload",
    onProgress: (file, percent) => {}, onComplete: (file, response) => {}, onError: (file, error) => {} });
generateStepper({ parent: "wrapper", onFinish: () => {}, steps: [
    { title: "Account", content: () => buildStep1(), validate: () => valid || "Fix the errors" },
    { title: "Done", content: "Finished" }
] });
```

```js
generateDateRange({ parent: "wrapper", label: "Stay", from: "2026-06-01", min: "2026-01-01", onChange: ({ from, to }) => {} });
const editor = generateRichText({ parent: "wrapper", label: "Description", placeholder: "Write...", value: "<p>Hello</p>",
    toolbar: ["bold", "italic", "|", "ul", "ol", "link"], onChange: html => {} });
editor.getValue();   // safe HTML, "" when empty
```

The date range uses the native date pickers; the end picker starts at the chosen start date and a reversed range typed by
hand is reported. The rich text editor produces a restricted set of HTML (paragraphs, headings, bold / italic / underline /
strike, lists, quotes, code, links). Everything else (scripts, styles, iframes, images, event attributes, `javascript:` and
`data:` links) is removed when the content is set, pasted, dropped and read; links get `rel="noopener noreferrer"`. This
is a layer of defense in the browser, not a guarantee for what you store: see [Sanitizing HTML](#sanitizing-html). Toolbar buttons: `bold`, `italic`, `underline`, `strike`, `h2`, `h3`,
`quote`, `ul`, `ol`, `link`, `unlink`, `clear`, `undo`, `redo`. The editor is built on `contenteditable` and
`document.execCommand`, which every browser still supports; sanitize on the server as well, as with any HTML you accept.

##### Sanitizing HTML

The sanitizer (`sanitizeHtml`, `isSafeUrl`) is an allow-list that rebuilds the markup: the input is parsed in an inert
document, only the listed elements are copied (`p`, `br`, `strong`, `em`, `u`, `s`, lists, headings `h1` to `h4`,
`blockquote`, `code`, `pre`, `a`, `hr`, `sub`, `sup`), every attribute is dropped except a checked `href`, and scripts,
styles, frames, SVG, MathML, forms and the like are removed with their content. A link may point to `http(s):`, `mailto:`,
`tel:`, `#...` or a path (`/path`, `./a`, `../a`); a path that a browser would read as another site (`//host`, and `/\host`,
because browsers treat a backslash in an http(s) URL as a slash) is refused.

**Treat it as defense in depth.** It runs in the page of the person who is typing, which an attacker controls: a request that
bypasses the page, or a stored value from another source, was never sanitized. So **sanitize again on the server before you
store or render content that came from users**, with a maintained server-side sanitizer, and keep a Content-Security-Policy
without `'unsafe-inline'` (Athena UI needs none). The sanitizer relies on the parser of the browser it runs in.
`htmlToText` returns text only. The regression tests (`tests/browser`) feed it malformed markup, SVG and MathML, DOM-clobbering
names and dangerous URL schemes.

```js
generateDropZone({ parent: "wrapper", accept: "image/*", maxSize: 2 * 1024 * 1024, maxFiles: 3,
    onDrop: files => {}, onReject: rejected => rejected.forEach(({ file, reason }) => {}) });
const wysiwyg = generateWysiwyg({ parent: "wrapper", label: "Body", value: "<p>Hello</p>" });   // rich text + HTML source view
```

`generateDropZone` is a bare drag-and-drop area (also reachable with Enter / Space and the file dialog). Dropped files are
checked against `accept`, `maxSize` and `maxFiles`; valid ones go to `onDrop`, the others to `onReject` with a reason. It
reads and sends nothing, and `setDisabled(true)` turns it off. `generateWysiwyg` is the rich text editor plus a `source`
toolbar button that shows the sanitized HTML; what is typed there is sanitized again when you switch back.

Files are sent as a multipart POST (`fieldName`, `headers` are configurable). Without `url` the files are only collected,
read them with `getFiles()`.

### Session

```js
login: async ({ username, password, remember }) => {
    const user = await api.login(username, password);
    setSession({ user, token: user.token, remember });   // a session cookie, or `session_days` days when remembered
    router.navigate("/");
}
isLoggedIn(); getSession(); logout();
onSessionChange(session => updateMenu(session));
```

The session lives in a cookie written from script, so any script of the page can read it. Keep only what the UI needs in it
and let the server enforce authorization; a server set `HttpOnly` cookie is the safer place for real credentials.

### Translations

```js
init({ config: { locale: "hu" } });       // English and Hungarian are included
setLocale("en");                          // switch at runtime, texts of new components follow
addMessages("de", { login: "Anmelden", "validation.required": "Pflichtfeld" });
translate("login");
```

Missing texts fall back to English. See `src/libs/core/i18n.js` for all keys.

### Usage from classic scripts

The ES module has no side effects. For a page that uses inline handlers or classic scripts there is an opt-in build that puts the whole API on `window`
(and as `AthenaUI`):

```html
<script type="module" src="node_modules/athena-ui-js/src/classic.js"></script>
<script type="module">
    init({ theme: { id: 0 } });      // globals: init, generateTable, AthenaUI, HTMLControlGenerator, ...
</script>
```

The global `appConfig`, `menuItems`, `nav`, `login`, `register` and `lostPassword` are used when the matching `init` option is not given.

### Signing in (recommended)

`generateSignInForm`, `generateSignUpForm`, `generatePasswordResetForm` and `generatePasswordChangeForm` are real `<form>` elements with the autocomplete tokens
that password managers look for (`username`, `current-password`, `new-password`, `email`), so Enter submits and the browser can save and fill passwords.

```js
const auth = createAuthState({ restore: () => fetch("/api/me", { credentials: "same-origin" }).then(r => (r.ok ? r.json() : null)) });
await auth.restore();                                   // after a reload: ask the server who is signed in

generateSignInForm({
    parent: "wrapper", remember: true,
    onSubmit: async ({ username, password, remember }) => {
        const response = await fetch("/api/login", { method: "POST", body: JSON.stringify({ username, password, remember }), credentials: "same-origin" });
        if (!response.ok) throw new Error("Wrong user name or password");        // shown in the form, which stays usable
        auth.signIn(await response.json());                                      // { name, roles: [...] }
    }
});
```

An error with a `fields` object (`{ username: "Already taken" }`) marks those fields as well. The password is sent as typed, over HTTPS: hash it on the server.
Hashing it in the browser only turns the hash into the password, so Athena UI 2.0 does not do it any more (the setting `enable_encrypt_password` and crypto-js are gone; the old login, registration and change password forms return the password as typed).
`createAuthState` keeps who is signed in **in memory only**: nothing readable is written to a cookie or the storage, the session itself is a server set `HttpOnly` cookie,
and the server decides what a person may do. `auth.hasRole(role)`, `auth.onChange(listener)` and `auth.routerRules()` connect it to menus and the router.

## Themes

A theme is a single stylesheet. Register it in `src/res/themes/themes.js` and select it with
`theme: { id }`, or pass any stylesheet directly with `theme: { href: "css/my-theme.css" }`.
The default theme is in `src/res/themes/default/style.css`; `{ id: 1 }` is a dark theme. All colors are CSS variables
(`--athena-bg`, `--athena-fg`, `--athena-accent`, ...), so a custom theme can import the default one and override them:

```css
@import url("/node_modules/athena-ui-js/src/res/themes/default/style.css");   /* the path your server gives the package */
:root { --athena-accent: #8e44ad; }
```

Switch themes at runtime with `setTheme({ id: 1 })`.

### Styling: the cascade layer, tokens and dark mode

All rules of the default theme are in the cascade layer `athena`. CSS that is not in a layer (the normal CSS of your application) beats it **whatever the specificity**, so
`.my-table td { padding: 2px }` or even `td { padding: 2px }` is enough, with no `!important`. The design tokens are in `src/res/themes/tokens.css` and are the way to
restyle everything at once:

```css
:root { --athena-accent: #8e44ad; --athena-radius: 2px; --athena-space-2: 6px; --athena-dialog-medium: 560px; }
```

The colours come in a light and a dark set. Without the attribute `data-mode` on `<html>` the page follows the system (`prefers-color-scheme`); `data-mode="dark"` or
`"light"` chooses. [docs/styling.md](docs/styling.md) lists every token and, for every group of rules, the classes and variables it uses (it is generated from the CSS by `npm run docs`).

**Shape and type tokens** (none set by default): `--athena-radius-control` (buttons, badges, pager, menu items: a large value makes pills), `--athena-font` (chart text), `--athena-font-heading` and
`--athena-heading-transform` (page, card, widget and dialog titles). Text on a status colour is `--athena-info-fg`, `-success-fg`, `-warning-fg`, `-danger-fg`: set them in a theme of your own that changes the
status colours.

#### Generic class names Athena styles

Some components use plain class names that an application may also use: `.chip` / `.chip-remove`, `.facts` / `.fact`, `.widget` / `.widget-body` / `.widget-header` / `.widget-title`,
`.stat`, `.toast`, `.dialog`, `.empty-state`, `.loading-state`, `.page-header` / `.page-title` / `.page-actions`, `.card`, `.badge`, `.alert`, `.tab`, `.field` / `.field-label`, `.menu`,
`.dropdown`, `.sidebar`, `.stepper`, `.avatar`, `.spinner`, `.pagination`, `.choice`, `.switch`, `.combobox`, `.chart-legend`, `.theme-picker` / `.theme-preview`, `.form-actions` / `.form-message`.
The complete list is in [docs/styling.md](docs/styling.md) and in [the 2.x migration guide](docs/migration-2.0.md#9-what-heimdall-needed-when-it-moved-a-second-real-application-26-to-27).

If your own `.chip` (or another name) is styled by Athena, its colours come from Athena's tokens and can be unreadable in a dark theme. Prefix your own classes, or override the class with an unlayered rule of your application (unlayered CSS beats the `athena` layer). An `athena-` prefix on Athena's classes is an idea for a future major version: it is a breaking change for every consumer and needs its own decision and migration note.

##### Migration path to prefixed classes (planned, not released)

Nothing changes in 2.x: the plain names stay. No date is set for a prefix; if it is decided, the transition would be:

1. Give your own classes an application prefix now, so Athena's rules cannot pick them up. Check the list above and `docs/styling.md` for the names that are taken.
2. Restyle with the `--athena-*` tokens instead of hard-coded colours, so a selector change does not change the look. Keep your overrides unlayered: they then win before and after the rename.
3. A transition release would carry both the plain and the `athena-`-prefixed class on Athena's own elements; applications that build markup with an Athena class can add the prefixed class next to it and run both selectors for one release.
4. The next major version drops the plain names. Run your browser tests against the new package before and after that step, and update the selectors in your own stylesheet and markup.

New Athena components already use prefixed classes (for example `athena-jt-*` of the JSON tree), so they add no new collisions while this is being decided.

### Themes and modes (light / dark / like the system)

A second system lets people choose a theme **and** a mode. It is just two attributes on `<html>` that `src/res/themes/appearance.css` reads:

```html
<link rel="stylesheet" href="node_modules/athena-ui-js/src/res/themes/default/style.css">
<link rel="stylesheet" href="node_modules/athena-ui-js/src/res/themes/appearance.css">
<script src="node_modules/athena-ui-js/src/theme-boot.js" data-key="myapp.appearance" data-theme="athena"></script>   <!-- before the page is drawn: no flash of the wrong colours -->
```

```js
const manager = createThemeManager({ themes: [{ id: "athena", name: "Athena" }, { id: "contrast", name: "High contrast" }], storageKey: "myapp.appearance",
    themeColorVariable: "--athena-bg" });                  // a theme { id, name, defaultMode: "dark" } is dark until the person chooses a mode (tell theme-boot.js: data-dark-themes / data-light-themes)                  // <meta name="theme-color"> follows this variable
manager.setTheme("contrast"); manager.setMode("dark");    // "system" | "light" | "dark"; saved in localStorage, other tabs follow
manager.onChange(({ theme, mode, dark }) => redrawChartsOrWhatever());
generateThemePicker({ parent: "account-page", manager });  // radio groups with a small preview of every theme
generateThemePicker({ parent: "account-page", manager, previewModes: "both" });   // the light and the dark picture of every theme side by side
```

**The contract of a theme** (also at the top of `appearance.css`): a theme is a pair of CSS blocks that set the tokens
`--athena-bg`, `-fg`, `-muted`, `-line`, `-border`, `-surface`, `-surface-alt`, `-hover`, `-overlay`, `-accent`, `-accent-fg`, `-focus`, `-danger`, `-success`, `-warning`, `-info`, the text on those four (`-danger-fg`, `-success-fg`, `-warning-fg`, `-info-fg`), `-shadow` and `--series-1` ... `--series-8`:

```css
[data-theme="ocean"][data-mode="light"] { --athena-bg: #f4f9fb; /* ... */ }
[data-theme="ocean"][data-mode="dark"]  { --athena-bg: #0b1c24; /* ... */ }
```

The selectors match any element with the two attributes, so a preview or a dark panel on a light page is just an element with `data-theme` and `data-mode`.
Athena and High contrast (light and dark) are included; without the script the page follows the system.

### Date and time range

```js
const range = generateDateTimeRange({ parent: "wrapper", label: "Time", preset: "24h", onChange: ({ from, to, preset }) => reload() });
range.getRange();     // { from: Date, to: Date }. A preset ("15m", "1h", "24h", "7d", "30d") is measured from NOW when this is called
range.getValue();     // { from: "2026-11-19T08:00", to: "...", preset: "24h" }, the values of the inputs
```

Two `datetime-local` inputs and a list of presets (your own with `presets: [{ id, label, minutes }]`). Typing in an input makes it a custom range.
`toLocalInput(date)` and `fromLocalInput(value)` convert between a Date and the value of such an input.

### Tones, chips, toolbar, split, copy (2.14)

```js
generateBadge({ parent: "wrapper", text: "critical", tone: 6 });         // --athena-tone-1 ... -8 and -fg: 4.5:1 in light and dark; the text says the meaning, not the colour
generateChip({ parent: "bar", text: "doing", count: 4, pressed: false, onclick: (event, on) => filter(on) });   // a toggle (aria-pressed, a tick when on)
generateChip({ parent: "bar", text: "owner: anna", onRemove: () => clear() });                                    // a remove button (44 px on touch)
generateToolbar({ parent: "wrapper", label: "Filters", content: [search, status], actions: [apply] });             // a labelled group that wraps
const split = generateSplit({ parent: "wrapper", list: table, detail: "Select a row", listLabel: "Projects", detailLabel: "Project", stackAt: 720 });
split.setDetail(card);                                                   // the detail is a live region; the panels stack when the split is narrower than stackAt
generateCopyButton({ parent: "wrapper", getText: () => token, ariaLabel: "Copy the token" });                      // uses copyToClipboard and says "Copied"
generateSecretRow({ parent: "wrapper", label: "API key", value: key, masked: true });                              // a box that selects with one click, Show / Hide, Copy
generateStat({ parent: "wrapper", label: "Waiting", value: 3, href: "#/inbox" });                                  // the tile is a link (or onclick: an action)
generateSidebar({ parent: "nav", items, collapsible: true, storageKey: "app.menu" });                              // wide screens: a button narrows it to icons; remembered
generateTable({ parent: "wrapper", columns, rows, scroll: true, caption: "Zones" });                               // a wide table scrolls in its own focusable frame with an edge shadow
generateChart({ parent: "wrapper", type: "line", series, legend: "html" });                                        // the legend is a list of buttons beside the drawing
```

A tone (1 to 8) is for words the application names itself (a status, a priority, a kind). Another number is ignored. In a collapsed sidebar the text of a link stays in the page for screen readers and is its tooltip; a link without an `icon` shows the first letter of its label; items with `children` are not offered while it is narrow; below 769 px the menu button is used instead.

### Page parts and formatting

```js
generatePageHeader({ parent: "wrapper", title: "Hosts", description: "All monitored machines", breadcrumbs: [{ label: "Home", href: "#/" }, { label: "Hosts" }], actions: [addButton] });
generateFacts({ parent: "wrapper", items: [{ term: "System", description: "Linux" }, { term: "Seen", description: formatRelativeTime(host.lastSeen) }] });
generateField({ parent: "toolbar", type: "select", name: "org", label: "Organization", hideLabel: true, options });   // the label stays for screen readers, it is not drawn
generateEmptyState({ parent: "wrapper", title: "No hosts yet", message: "Install the agent.", action: { text: "Add host", onclick: add } });
generateLoading({ parent: "wrapper" });                                    // spinner + text, a live region
generateStat({ parent: "wrapper", label: "CPU", value: "91 %", tone: "bad", note: "of 4 cores" });   // tone: "ok" | "warn" | "bad" (colour + a word for screen readers)
await copyToClipboard(token);                                              // and says "Copied" in a toast
formatBytes(1536); formatNumber(1234567.891); formatDuration(7500000); formatRelativeTime(date); formatDate(date, { time: true });   // Intl, in the current language
```

### Motion: animations and transitions

Motion is an enhancement. Every transition and animation of Athena UI reads the tokens `--athena-duration-fast` (120 ms), `--athena-duration-base` (200 ms) and `--athena-duration-slow` (360 ms),
and `--athena-ease-standard`, `-in`, `-out` and `-spring`, so one variable slows down or switches off all of it. They are **0 under reduced motion**: when the system asks for it
(`prefers-reduced-motion`), or the person does (`data-motion="reduce"` on `<html>`, which `setMotion("reduce")` sets; `"full"` keeps the motion although the system asks for less).
Nothing waits for a transition before it works, and nothing needs an inline style (a strict Content-Security-Policy is fine: CSS classes, custom properties and the Web Animations API).

What the components do by themselves:
- a **dialog** fades and rises in and fades out; the **dropdown menu** and the **tooltip** fade; a **toast** slides in and out; an **accordion** opens smoothly;
  a **progress bar** moves smoothly; a **skeleton** (`generateSkeleton`) shimmers;
- a **chart** draws itself the first time (bars grow, the line is drawn, slices pop in; `animate: false` turns it off, and it never replays while streaming or zooming);
- the **theme manager** cross-fades colours when the theme or the mode changes (`createThemeManager({ transition: false })` turns it off);
- a **table** with `animateRows: true` slides its rows to their new place when sorted, filtered or paged (at most 60 rows, not in a virtual table);
- the **router** with `transition: true` makes a page change a view transition (`document.startViewTransition`): the old page cross-fades into the new one, and elements with a
  `view-transition-name` move from one page to the next. The old page stays until the page function of the new one has finished, so a page that needs long should draw something first.

`athena-ui-js/motion` has the same tools for your own code; all of them resolve at once under reduced motion:

```js
import { animate, flip, stagger, spring, tween, easings, transition, viewTransition, setMotion, prefersReducedMotion } from "athena-ui-js/motion";

await animate(card, [{ opacity: 0, translate: "0 16px" }, { opacity: 1, translate: "0 0" }]);   // the Web Animations API, with the tokens as defaults; resolves at the end
await flip(list, () => list.append(...sorted));                    // rows slide from where they were to where they are; new ones fade in
await stagger(items, (item, index, delay) => animate(item, frames, { delay }), { step: 40 });   // one after the other
const { easing, duration } = spring({ stiffness: 220, damping: 12 });                           // a spring as a CSS easing (linear()), it overshoots
await animate(ball, [{ translate: "0 0" }, { translate: "240px 0" }], { easing, duration });
tween({ from: 0, to: 100, duration: 600, easing: easings.easeOutCubic, onUpdate: value => counter.textContent = Math.round(value) });   // numbers over time (games, counters)
await transition(panel, () => panel.classList.add("open"));        // a change made with CSS: resolves when its transition is over
await viewTransition(() => swapContent());                         // cross-fades the change where the browser can
setMotion("reduce");                                                // "system" | "reduce" | "full"
```

In a page that is not drawn (a hidden tab) there are no frames: `animate` and `tween` finish by a timer, so nothing hangs. Dialogs and toasts stay in the page for the length of their
exit transition (none under reduced motion); in your tests call `setMotion("reduce")` first, so they are gone at once.

### Widgets: a dashboard that can be built

`athena-ui-js/widgets`: a grid of widgets that can be added, configured, moved, resized, locked, saved and loaded. No dependency, no drag library, no inline style.

```js
import { registerWidget, createWidgetGrid } from "athena-ui-js/widgets";

// a type of widget: a function that draws into the body it is given, and cleans up after itself
registerWidget("clock", {
    title: "Clock", defaultSize: { w: 3, h: 2 }, minSize: { w: 2, h: 1 }, defaultConfig: { seconds: true },
    configForm: [{ name: "seconds", label: "Show seconds", type: "checkbox" }],     // the settings dialog (showFormDialog)
    render(context) {                                                              // called when the widget is first seen (IntersectionObserver)
        const time = el("p");
        context.element.append(time);
        const show = () => time.textContent = new Date().toLocaleTimeString();
        const timer = setInterval(show, 1000);
        return { update: show, destroy: () => clearInterval(timer) };              // update(): config or title changed (throttled), destroy(): removed
    }
});

const grid = createWidgetGrid({
    element: "dashboard", columns: 12, rowHeight: 80, gap: 12, editable: true,
    breakpoints: { wide: { minWidth: 900, columns: 12 }, narrow: { minWidth: 0, columns: 6 } },   // optional: a layout per width
    widgets: [{ type: "clock", x: 0, y: 0 }],
    onChange: (layout, reason) => localStorage.setItem("dashboard", JSON.stringify(layout))      // "move", "resize", "add", "remove", "settings", "undo", ...
});
grid.setLayout(JSON.parse(localStorage.getItem("dashboard")));     // plain, versioned JSON ({ version: 1, widgets: [...] })
const id = await grid.addWidgetWithSettings("clock");           // adds a widget and opens its settings: saved = one step "add", dismissed = nothing happened (null)
```

- **Layout** is CSS grid. The columns, the row height, the gap and the place of every widget are CSS classes written into a constructed style sheet, so a strict
  Content-Security-Policy (no `style` attribute) is fine. Widgets fall upwards (`compact: false` keeps the gaps) and slide to their new places (not under reduced motion).
- **Edit mode** (`setEditable(true)`): drag by the handle, resize by any edge or corner, snap to cells, push other widgets out of the way. Settings, duplicate and remove buttons.
  A **locked** widget (`lockWidget(id)`) is not moved, not resized, not pushed, and nothing can be put on it.
- **Keyboard**: focus the handle, Space or Enter picks the widget up, arrow keys move it, Shift with arrow keys resizes it, Enter drops it, Escape cancels. Every step is announced
  in a live region ("Column 2, row 1, 3 wide, 2 high"). Pointer Events: mouse, pen and touch work the same.
- **Moving**: the widget follows the pointer and a placeholder shows where it will land. `collision: "swap"` makes a widget moved onto another exchange places with it
  (under a pointer once half of it is covered, with the keyboard at once; when that is a clean exchange; otherwise, and for a resize, widgets are pushed as by default).
- **Touch**: on a coarse pointer the handle and the buttons are 44 x 44 px (the header wraps in a narrow widget) and the bottom right corner is the one resize grip.
- **Gallery**: `createWidgetGallery({ element, grid, types, withSettings, onAdd })` lists the registered types (`title`, `description`). A click, Enter or Space adds one; a mouse or
  pen drags it onto the grid, a finger drags it by the grip. It adds whether or not edit mode is on: show it when your application wants it.
- **Drag from your own toolbox**: `const drop = grid.beginDrop(type)`, then `drop.move(clientX, clientY)`, `drop.drop()` or `drop.cancel()`.
- **Undo and redo** of every change (`undo()`, `redo()`, `canUndo()`); `updateWidget(id, { config })` is for data from code and is not an undo step.
- **Layouts** (`getLayout()` / `setLayout(json)`) are plain JSON and the application decides where they are stored. Loading is checked: a bad entry is skipped (reported in the result),
  duplicate ids are replaced, places are clamped and made free of overlaps, `__proto__`-style keys are dropped, and a type that is not registered is shown as a placeholder (its data is kept, nothing is executed).
- **Performance**: a widget is rendered only when it is first seen, `resize(context, size)` is called throttled when its body changes size, and nothing re-renders while it is out of view.
- **Sizes**: `context.size` is the box of the body as it is NOW (also in `resize`), `context.contentSize` is what is left inside its padding: give a chart that.
- **Saving**: `changeDelay: 600` turns the many steps of a drag into one call of `onChange` (with the reason of the last step); `grid.flush()` calls it now (a button "save", leaving the page) and `destroy()` does it for you.
  An application with ONE layout (no breakpoints) asks `getLayout({ breakpoint: "default" })` and gets `x`, `y`, `w`, `h` on every widget.
- The grid maths (`placeItem`, `compact`, `findFreeSpot`, `normalize`, `collides`) is exported as well, for your own layouts.
  `findFreeSpot` searches row-first: the first row where the widget fits, leftmost in that row. Only a widget wider than half
  the grid is fixed to column 0, so it keeps room to move right instead of landing flush against the edge.

### Board: columns of cards that are moved

`athena-ui-js/board`: a Kanban board. Columns of cards that a person moves with the mouse, with a finger or with the keyboard. No dependency, no drag library; the board owns its container, shows what it is given and tells the application what the person did. It is not a dashboard (that is [Widgets](#widgets-a-dashboard-that-can-be-built), on fixed cells): cards have the height of their content and a column can hold hundreds.

```js
import { createBoard } from "athena-ui-js/board";

const board = createBoard({
    element: "board",
    label: "Work",
    columns: [{ id: "todo", title: "To do" }, { id: "doing", title: "Doing" }, { id: "done", title: "Done" }],
    cards: [{ id: "T-1", column: "todo", title: "Write the docs", owner: "anna" }],   // the order of the array is the order in a column; other fields are kept
    renderCard: (card, container) => { container.append(el("strong", { text: card.title })); },   // optional: build the inside (text nodes: the board adds nothing else)
    onMove: async ({ id, card, from, to }) => {                // after a card was moved; the board shows it in its new place at once
        const ok = await save(id, to.column, to.index);       // return false, throw or reject: the card goes back and a message is announced
        return ok;
    },
    onMoveError: (error, move) => showToast({ type: "error", message: String(error.message) }),
    onOpen: card => openPage(card.id),                         // a click on the card (not on a link or a button in it) or Enter
    onCollapse: (columnId, folded) => remember(columnId, folded),   // a person folded or showed a column
});
board.update({ cards: freshFromTheServer });                  // the cards that stay keep their element and the focus
```

- **Mouse**: press a card and move; a ghost follows, a dashed placeholder shows where it lands (and slides there, unless the person wants reduced motion), the board scrolls near its edges and the column under the pointer stays marked while it does, Escape cancels. A press that does not travel 5 pixels is a click. Links, buttons and other controls inside a card are theirs.
- **Touch**: the little handle on the left of a card drags (a finger on the card itself scrolls the page).
- **Keyboard**: arrows move the focus between cards (one tab stop for the board); Space picks a card up, the arrows move it (Home and End to the ends of a column), Space or Enter drops it, Escape cancels, Enter on a card that is not picked up opens it. Every step is announced to screen readers (`translate("board.*")`, English and Hungarian are built in).
- **Columns** fold with their button (`collapsible: false` removes it) and still take cards when folded; `collapsed: ["done"]` starts folded.
- The data stays with the application: `update({ columns, cards })`, `moveCard(id, column, index)` (no `onMove`), `collapse(id, state)`, `getCards()`, `getColumns()`, `focusCard(id)`, `destroy()`. Ids are short names of letters, digits and `. _ : -`; wrong data (an unknown column, a repeated id) is a `TypeError` and the board stays as it was.
- Look: tokens only (`--athena-surface`, `--athena-accent`, ...), classes `athena-board`, `board-column`, `board-card`, ... in the [styling guide](docs/styling.md); no inline style attribute, no HTML parsing.
- The maths (`columnAt`, `indexAt`, `stepOf`, `focusStep`, `scrollSpeed`) is exported for your own boards.

### Code: highlighting, an editor and a diff

`athena-ui-js/code`: no dependency, no inline style, and nothing is parsed as markup (the code is built with `el()`, so a `<img onerror>` in a comment stays text).

```js
import { highlightCode, generateCodeBlock, createCodeEditor, createDiffView, registerLanguage } from "athena-ui-js/code";

// read only
document.body.append(highlightCode("const a = 1;", "js", { lineNumbers: true, highlightLines: [1] }));      // a <pre><code> with token spans
generateCodeBlock({ parent: "docs", code: sql, language: "sql", lineNumbers: true });                         // + the language label and a copy button

// an editor
const editor = createCodeEditor({
    element: "editor", value: source, language: "ts", onChange: value => save(value),
    markers: [{ line: 3, message: "Unexpected token", level: "error" }],                                   // lint markers, shown in the status line
    readOnlyRanges: [{ from: 1, to: 2 }, { text: "// do not edit" }],                                        // lines, or a piece of text, that cannot be changed
    provideCompletions: ({ prefix }) => words.filter(word => word.startsWith(prefix)).map(label => ({ label }))
});

// what changed
createDiffView({ parent: "review", original: before, modified: after, language: "json", mode: "split", context: 3 });
```

- **Languages**: `javascript` (`js`), `typescript` (`ts`), `json`, `html` (`xml`, `svg`), `css` (`scss`, `less`), `sql`, `shell` (`sh`, `bash`), `yaml`, `csharp` (`c#`, `cs`), `python` (`py`), `log`. The `log` language comes from Heimdall's log display: times, IPv4 / IPv6, UUIDs, URLs, e-mail, paths, stack frames, sizes, `key=`, quoted request lines, HTTP methods, status codes and level words. Its patterns are bounded so a hostile line stays cheap; tokenizing always gives the input text back. A three-digit number in 100..599 gets the status colour even without context (a pid, for example).
  A language is a plain object (`registerLanguage({ name, aliases, rules: [{ type, pattern }], lineComment, blockComment, pairs, indentAfter })`), so your own are one call.
  The tokenizer is a set of regular expressions, not a parser: it is fast and tolerant (unfinished code still gets colours). It knows nested `${}` of a template string and the `<script>` and `<style>` inside HTML, but not, for example, CSS inside a template string. Bracket matching ignores brackets in strings and comments.
- **Folding, minimap, several cursors** (all off unless asked for): `folding: true` folds blocks by indentation (the arrow beside the line number, Ctrl+Shift+[ and ], `fold(line)`, `unfold(line)`,
  `foldAll()`, `unfoldAll()`). `getValue()` and `onChange` always give the whole text; an edit that would delete or split folded lines only opens them; find, `setSelection` and `insertText` open
  everything first; there is no folding while there are `readOnlyRanges`, or without line numbers. `minimap: true` draws the text small beside the editor (hidden under 480 px of editor width).
  `multipleCursors: true`: Ctrl+D selects the next occurrence, Ctrl+Alt+Up / Down or Alt+click adds a cursor; typing, Enter, Backspace, Delete, paste and Left / Right act at all of them, one undo
  step; Escape, a click or another command goes back to one. Not with IME composition (predictive typing on a phone goes back to one cursor).
- **Colours** are the tokens `--athena-tok-comment`, `-string`, `-keyword` ... (light and dark); a test keeps every one at 4.5:1 contrast or more.
- **The editor is a real `<textarea>`** with the highlighted text behind it, so native input, selection, spell-check off, mobile keyboards, IME and screen readers all work.
  Tab and Shift+Tab indent and outdent (also several lines), Enter keeps the indentation (and goes one level deeper after `{`, `(`, `:`), brackets and quotes are closed, stepped over, wrapped around a selection and
  deleted together, Ctrl+/ comments, Alt+Up / Alt+Down move lines, Ctrl+Z / Ctrl+Y undo and redo (typing is grouped), Ctrl+F finds and Ctrl+H replaces (case, regular expression, all matches
  highlighted, replace all is one undo step), Ctrl+Space suggests. The matching bracket is highlighted (CSS Custom Highlight API where the browser has it).
  **Escape, then Tab, leaves the editor** (so the keyboard is never trapped); the way out is read to screen readers.
- **Size**: only the lines around a change are tokenized again (with the neighbouring lines, because a `/` or a function name depends on them), and tests check that this gives what tokenizing everything gives. In rare, tangled text a redrawn line can still be coloured differently until it is changed again. On the (slow) development machine the work of the editor per key press is
  about 13 ms in a 5,000 line file; the browser's own layout of two large text blocks is the larger part (about 90 ms per key at 5,000 lines; smaller files were not measured separately). Texts longer than 300,000 characters
  (`maxHighlightLength`) are shown without highlighting.

### JSON tree

`generateJsonTree(value, { parent, class, open = 2, term = "", maxDepth, maxChildren, maxText })` shows an object or an array as a
collapsible tree of native `<details>` / `<summary>` (keyboard and screen readers work without script). Types are told apart
by shape as well as colour: strings stand in quotes, `null` is italic, and the colours come from the editor tokens. Every key
and value is inserted as text, never markup. Each value has "copy value" and "copy path" buttons (`req.id`, `items[2].name`,
`headers["x-request-id"]`); a truncated string is copied in full. The handle has `expandAll()`, `collapseAll()` and
`update(value, options)`.

```js
import { generateJsonTree, parseJson } from "athena-ui-js/json-tree";
const tree = generateJsonTree(parseJson('{"req":{"id":"7"}}'), { parent: "wrapper" });
tree.expandAll();
```

The limits are exported as `MAX_DEPTH` (12), `MAX_CHILDREN` (200), `MAX_TEXT` (1000) and `MAX_NODES` (5000). These are **hard caps**: `maxDepth` cannot exceed `MAX_DEPTH`, `open` cannot exceed `maxDepth`, `maxChildren` and `maxText` cannot exceed their `MAX_*` values, and the total number of value nodes cannot exceed `maxNodes` (itself capped at `MAX_NODES`). A larger option is silently clamped; beyond a limit a note takes the place of the entries or the rest of the text, so a hostile or huge message cannot make the page heavy. `update(value, options)` keeps the original limits; only options passed to it override them, and those overrides are clamped too. With
`term`, matching text inside string values is wrapped in `<mark class="athena-jt-hit">` (case-insensitive, at most 200 marks, a needle of at most 100 characters; numbers, booleans and null are never marked). A string
kept the same text content, also when truncated by `maxText`). `findTerm(text, term)` and `markedText(text, term)` are exported for
applications that build their own rows. `parseJson(text)`
takes an object or an array, also with spaces around it, and returns `null` for anything else. `pathOf(parts)` and
`valueText(value)` are exported too, for consumers that build their own rows.

### Safe DOM building

`el(tag, { class, id, text, attrs, on, prop }, ...children)` is the way Athena builds its own pages, and it is exported. Strings are only ever inserted as **text**, children can be
nested lists, listeners have to be functions, and `on*` attributes, `style` and `srcdoc`, unsafe addresses (`javascript:`, `data:`) in `href` / `src` / `action`, and properties that
parse HTML (`innerHTML`) are refused. `createSafeBuilder({ tags: [...], attributes: [...] })` returns an `el` that only allows what is on your lists, for pages built from data you
do not control (a plugin API).

### Moved into Athena: HTMLElementGenerator and HTMLControlGenerator

Both used to be projects of their own and are part of Athena UI since 1.3.0 (same calls and options, MIT, same author). `HTMLElementGenerator(options)` is in
`src/libs/core/elementGenerator.js`, `HTMLControlGenerator(options)` / `.create()` / `.register()` in `src/libs/core/controls.js`; both are exported and global as before.
`HTMLControlGenerator` has no jQuery in it: `create` returns the element (wrap it yourself with `$(...)` if you still need a jQuery object).
`registerHungarianInputControls()` adds the `hunPIN`, `hunCRID` and `hunTID` input types of its old addon. The old repositories are no longer developed.

### Parents and handles

Every `parent` option takes an element, an id or a CSS selector (`"wrapper"`, `"#list"`, `".panel > ul"`; an id wins over a selector).
The components return the same kind of handle: `{ element, update(), destroy() }`, plus their own methods. `destroy()` removes the
component. `update()` redraws it where that makes sense (`table.update({ rows })`, `chart.update({ series })`, `stat.update({ value })`,
`progress.update({ value })`) and otherwise just returns the handle. `generateChart` still returns the SVG element, which also carries
`element`, `update(options)` and `destroy()`.

### Testing your application

```js
import { JSDOM } from "jsdom";
import { installDom, until, tick } from "athena-ui-js/testing";

const dom = installDom(JSDOM);                       // window, document, Node, Event, ... become global
generateDropdown({ parent: "#wrapper", icon: "x", ariaLabel: "More", items: [] });
await until(() => document.querySelector(".dropdown"), { message: "the dropdown" });
dom.uninstall();
```

`installDom` takes your own `JSDOM` class, so Athena UI has no dependency on jsdom. Athena creates its events from the element's own
window, so they work in jsdom without a global `Event`. It also adds a no-op `Element.prototype.scrollIntoView` stand-in (jsdom has no
layout) and returns focus to the body when a focused element is removed by `remove()`, `removeChild()` or `replaceChildren()` (not by `replaceWith`, `textContent` or `innerHTML`). `installScrollIntoView(window)`, `installFocusFixup(window)`
(returns a function that restores the methods) and `fixActiveElement(document)` are exported for an application that sets up its own jsdom.

## Tests

```sh
npm test              # unit tests of the pure modules, run in Node
npm run test:browser  # the components in headless Chrome
npm run test:demo     # the demo: server, API and every page in a real browser
npm run size          # the gzip size of every entry point against scripts/size-budget.json
npm run check:package # the npm package holds everything the entry points import
npm run smoke:package # the packed package installs in an empty folder and every entry point imports
```

The unit tests cover validation, translations, router matching, CSV, pagination, formatting, virtual scrolling math, date ranges, the URL check, the grid and board maths, the code tokenizer, diff, folding and cursor maths, the JSON tree and the contents of the package.
The browser tests start a small static server, open `tests/browser/index.html` in headless Chrome, Chromium or Edge and run every
component: forms, dialogs, navigation, submenus, inputs, rich text (sanitizing, toolbar, paste), tables (resizing, virtual scrolling), router,
session, themes, charts, widgets, board, code editor, JSON tree and motion. Set `CHROME_PATH` if the browser is not found. `DEBUG=1` prints the browser log when the page does not report results.

- **The page runs under a strict Content-Security-Policy** (`default-src 'none'; script-src 'self'; style-src 'self'`, set by `run.mjs`), and a `securitypolicyviolation` fails the test
  that caused it. That is the guarantee that Athena UI needs no `'unsafe-inline'`. (Four tests that hand the sanitizer hostile markup are let through for the reports Chrome
  makes while it parses an inline handler, a style attribute or a `<style>` element in an inert document.)
- One test feeds markup to about 40 components and checks that text from data stays text.
- `WITH_JQUERY=1 npm run test:browser` loads jQuery from its CDN, to check that an application that still has it works too (`JQUERY_URL` for another address).
- The unit tests also check that `docs/styling.md` is up to date, and that a TypeScript file using the library compiles against `types/` (needs `npm install` for TypeScript).

## Project structure

```
src/
  athena-ui.js              the whole API as ES module exports (no side effects)
  app.js                    init, createApp, setTheme: the start of a page without the components
  classic.js                opt-in: the whole API on window, for classic scripts
  table.js, dialog.js, ...  one entry point per component (athena-ui-js/table, athena-ui-js/dialog, ...)
  theme-boot.js             classic script that sets the saved theme and mode before the page is drawn
  testing.js                installDom, until, tick for the tests of an application
  index.html, example.js    example page
  libs/
    config/                 default configuration, application hooks
    core/                   DOM / focus helpers, el, validation, translations, CSV, formatting, sanitizer, cookies, theme manager,
                            HTMLElementGenerator, HTMLControlGenerator, the maths of tables, grid and board, code tokenizers, diff and folding, motion
    hephaestus/             theme loader, generators (layout, menus, forms, charts, tables, feedback, dialogs, navigation,
                            components, inputs, widgets, board, code), router, session, auth state
  res/themes/               tokens.css, default and dark theme, appearance.css (themes and modes)
types/                      TypeScript definitions (npm run types)
docs/                       styling.md (generated), migration-2.0.md
demo/                       the demo and test application (server, API, pages, end to end tests), deployed to Azure by GitHub Actions
.github/workflows/          ci.yml (tests) and demo-deploy.yml
scripts/                    docs, package checks, size budget
tests/                      unit tests (Node) and browser tests (headless Chrome, strict CSP)
```

## Authors

* **Csaba Tóth** - *Initial work* - [csabatibortoth](https://github.com/csabatibortoth)

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details

## Releases

 ### 2.14.0

  - **Badge tones** (ATH-60): `generateBadge({tone: 1..8})` and the tokens `--athena-tone-1` to `-8` with `-fg`: colour pairs for words an application names itself (a status, a priority, a kind), 4.5:1 in light and dark (a test checks every pair in every theme block). The text says the meaning, not the colour.
  - **New small parts**: `generateChip` (a toggle, a button, a count, a remove button; ATH-65), `generateToolbar` (ATH-63), `generateSplit` (list and detail, stacks when narrow; ATH-64), `generateCopyButton` and `generateSecretRow` (masked value, Show / Hide, Copy; ATH-61).
  - **Options on existing parts**: `generateSidebar({collapsible, storageKey, collapsed})` and `collapse()` (a wide screen narrows the menu to its icons; ATH-66), `generateTable({scroll})` (a wide table scrolls in its own focusable frame; a named region only with a caption or `label`; ATH-67), `generateChart({legend: "html"})` (the legend as a list of buttons beside the drawing; ATH-68), `generateStat({href | onclick})` (the tile is a link or an action; an unsafe address leaves a plain tile; ATH-69).
  - New translations (English, Hungarian) for Copy, Remove, Show, Hide, Collapse and Expand the menu, Series.
  - Size budgets: `./menu` 38,000 and `./components` 33,500 bytes gzip (were 34,000 and 30,000), raised by the user's decision; the main bundle is at about 165,475 of 167,500.
  - Not in this release: the apps (Samverk, Heimdall, Odin) do not use the new parts yet; no sticky header for the scrolling table; a collapsed sidebar does not offer items with children.
  - No breaking change.

 ### 2.13.2

  - **Menu**: Home and End on the top level go to the first and the last item (ATH-56).
  - **Board**: the placeholder of a dragged card slides to its new place (not under reduced motion); the cards around it still jump. The drop-target highlight while the board scrolls under a still pointer is now covered by a test (ATH-57).
  - No API change.

 ### 2.13.1

  - **Fixed (security hardening): Enter no longer confirms a dangerous action.** `showConfirm` and `confirmDialog` with `danger: true` now give the first focus to **Cancel**, so a stray Enter cancels instead of deleting. With `typeToConfirm` the text field keeps the first focus, a mismatch leaves the dialog open, and the exact text confirms. Dialogs without `danger` are unchanged (the confirm button has the first focus). Escape and Cancel resolve `false` and return the focus to the opener. No API change. **Check this if your tests press Enter on a danger dialog:** Enter now cancels. A confirmation is a UX safeguard only: the server must still authorize the action. (ATH-58)

 ### 2.13.0

  - **Fixed: unreadable badges in the dark theme** (white on the status colours, 2.0:1 to 3.0:1). The text on a status colour is now a token (`--athena-info-fg`, `-success-fg`, `-warning-fg`, `-danger-fg`) that every shipped theme sets.
    **Check this if you have a theme of your own:** status colours of yours that are dark (made for white text) get near-black text in dark mode until you set these four tokens.
  - **Menu**: `layout: "vertical"` (a rail), and `orientation: "vertical"` for the responsive layout, with `menu.update({ orientation })`.
  - **Themes**: a theme can set `defaultMode` ("dark" or "light"), used while no mode has been chosen; give `theme-boot.js` the same with `data-dark-themes` / `data-light-themes`. A "system" that 2.12 or older saved along with a theme counts as not chosen (it matters only for a theme with a `defaultMode`).
  - **Tokens** for shape and type, unset by default: `--athena-radius-control`, `--athena-font`, `--athena-font-heading`, `--athena-heading-transform`.
  - **Demo**: a theme inspired by LCARS, "Bridge": swept frames, a rail of pill buttons, dark by default, with motion that follows the reduced-motion setting.

 ### 2.12.0

  - **Fixed: caret off by one character** in the code editor from 100 lines (two from 1,000): the caret, the selection and clicks did not match the text shown. This was in every version with the editor up to 2.11.2.
  - **Code editor, new and off unless asked for**: `folding: true` (blocks by indentation; `getValue()` always gives the whole text), `minimap: true`, `multipleCursors: true`. Without the options the editor behaves as before. The `./code` entry grew from about 36 KB to 45 KB (gzip, unminified).
  - **Code editor**: a function name is recognised when its `(` is further down than the redrawn lines.
  - **Touch screens**: the expand arrow of a table row and the buttons of the JSON tree are at least 44 x 44 px; in a stacked table the arrow stands in the corner of its block.

 ### 2.11.2

  - **Code editor**: a redrawn line takes its neighbouring lines into account, so a division is not coloured as a regular expression (and the other way round), a function name is recognised when its `(` follows on the next line, and a comment that reaches an empty line goes on.
  - **Demo**: shows the commit it was built from, and has examples for chart gaps and time formats, expanding and changing table columns, toast position, a coloured menu, the JSON tree and free-text suggestions.

 ### 2.11.1

  - **No sideways scrolling**: the layout containers are `box-sizing: border-box` (a `.container` with padding now has that much less room for its content, unless your CSS already sets border-box), hidden labels stay inside a table's scroll area, and a bottom tab bar with many tabs scrolls inside itself.
  - **Widgets on touch screens**: the handle and the buttons are 44 x 44 px, and one large corner resizes.
  - **Code editor**: an open comment is drawn right on the empty last line; "Replace all" works when something is locked and leaves the locked parts alone.
  - **README**: brought up to date.

 ### 2.11.0

  - **Widgets**: `createWidgetGallery` (add a widget by click, keyboard or drag), `grid.beginDrop()` for a toolbox of your own, `collision: "swap"`, and a placeholder that shows where a dragged widget will land. A widget added onto a locked one no longer overlaps it.
  - **Code**: `<script>` and `<style>` inside HTML and nested `${}` of template strings are highlighted (code inside `${}` is no longer coloured as a string); bracket matching ignores strings and comments; `readOnlyRanges` also takes `{ text }`.
  - **Charts**: `update({ series })` moves bars, lines and points to their new values (`animate: false` switches it off; never under reduced motion).
  - **Development**: `npm run size` checks the gzip size of every entry point against a budget.

 ### 2.10.0

  - **New: `log` language in `athena-ui-js/code`** (`highlightCode(text, "log")`): times (including the nginx / Apache `[25/Nov/2026:10:11:12 +0000]` form), IPv4 / IPv6, UUIDs, URLs, e-mail, paths, stack frames, sizes, `key=`, quoted request lines, HTTP methods, status codes and level words. Patterns are bounded and invalid addresses stay plain; tokenizing always gives the input back.
  - **Tables**: `expandRow(row)` puts a detail row directly below its own row, also in a virtual table — the virtual window and spacers follow the real measured height, and keyboard focus stays on the toggle. `getColumns()` / `setColumns(keysOrObjects)` hide, re-add and reorder columns without making a new table, keeping rows and selection.
  - **JSON tree**: the `term` option marks matching text inside string values with `<mark>` (case-insensitive and literal; numbers, booleans and null keep their shape).
  - **Testing**: `athena-ui-js/testing` adds a `scrollIntoView` stand-in and a focus fix-up after element removal; `installScrollIntoView`, `installFocusFixup` and `fixActiveElement` are exported for applications that set up their own jsdom.

 ### 2.9.0

  - **New: `athena-ui-js/json-tree`** (`generateJsonTree(value, options)`): a JSON value as native `<details>` / `<summary>`, types told apart by shape and colour, copy value / copy path, expand / collapse all, and the usual handle with `update()`. Keys and values are text nodes only. `parseJson`, `pathOf`, `valueText` and the `MAX_*` limits (`MAX_DEPTH` 12, `MAX_CHILDREN` 200, `MAX_TEXT` 1000, `MAX_NODES` 5000) are exported; all options are hard caps, including the global node budget. A search-text option is a separate task: applications that need it keep their own tree until then.
  - **Autocomplete / multi select**: `allowFreeText` and `onEnter(text)` let Enter accept the typed text instead of a suggestion (no option is pre-highlighted when free text is allowed; arrow keys still choose). Enter during IME composition is ignored.
  - **Widget placement**: `findFreeSpot` fills the first row that fits, leftmost in that row; only a widget wider than half the grid starts at column 0, so it keeps room to move right.
  - **Documentation**: the README lists the generic class names Athena styles, with a migration path to prefixed classes; no class names changed in 2.x.

 ### 2.8.2

  - **Fix: wrapped text in a virtual table** (`wrap: true`): a cell inherited the row height as its line box, so a long message in a 72 px row made three 72 px lines (216 px) while the scroll window still assumed a 72 px row. Wrapped cells now use their own line box, `--athena-table-wrap-line-height` (default `1.4`); set that variable on the table or an ancestor to tune it. The fixed row height, clipping and the window maths are unchanged. An application that already has its own `line-height` rule for wrapped cells should set the variable instead, because Athena's selector is more specific (Heimdall used `1.35`).
  - README and the generated styling reference document the variable and the clipping; a real-browser test covers the computed line box, the knob and the fixed row.

 ### 2.8.1

  - **Demo:** a Board page (`#/board`) for `createBoard`: a pretend server that takes half a second and refuses a card that needs a review (the board puts it back), custom cards, folding, adding a card and reloading without losing the focus; with a real-input end-to-end test (mouse drag, keyboard move, refused move, fold, focus kept). The library itself is unchanged.

 ### 2.8.0

  - **New: the board** (`athena-ui-js/board`, `createBoard`): a Kanban board of columns and cards that are moved with the mouse, a finger (the handle) or the keyboard (Space, arrows, Enter, Escape). The board shows a move at once and tells the application (`onMove`); false, an error or a rejected promise puts the card back. Folding columns, `update()` that keeps the elements and the focus, announcements for screen readers in English and Hungarian, text only (no HTML parsing), tokens only (no colours of its own). The maths (`columnAt`, `indexAt`, `stepOf`, `focusStep`, `scrollSpeed`) is exported.

 ### 2.7.1

  - **Security fix in `isSafeUrl` / the sanitizer:** a link such as `/\evil.com` was accepted as a path of the same site, but browsers read a backslash in an http(s) URL as a slash, so it led to `evil.com` (a phishing or redirect link; no script ran). It is refused now, like `//host`.
  - README: the section *Sanitizing HTML* says what the sanitizer does and that it is defense in depth: sanitize again on the server.
  - New sanitizer regression cases (hostile markup, SVG/MathML, DOM clobbering, URL schemes) in the browser suite.

 ### 2.7.0
  (what moving Heimdall onto Athena UI 2.x showed was missing; each item removed a workaround of that application)
  #### Added:
   1. `hideLabel` for `generateField` / form fields: the label stays for screen readers and the browser (also the legend of a group, the words of a switch) and is not drawn
   2. Widget grid: `addWidgetWithSettings(type, options)` (add and configure in one step: dismissed leaves no trace, no undo step and no call of `onChange`), `contentSize` next to `size` in the context of a widget, `changeDelay` and `flush()`
      for the layout (one call after a drag), `getLayout({ breakpoint })` with flat `x`, `y`, `w`, `h`
   3. `generateThemePicker({ previewModes: "both" })`: the light and the dark picture of every theme
   4. `docs/migration-2.0.md` section 9: the generic class names that collide, the variable mapping for the pictures of a theme, tests
  #### Fixed:
   1. A chart with a legend gets at least 48 px at the bottom, so the legend no longer overlaps the time labels (also when a smaller margin was asked for)
   2. `.athena-chart` does not leave a gap of a few pixels under the inline SVG (a widget scrolled by one pixel)
   3. A `resize` of a widget is told the size it has now (it was the size of the last render or update)
   4. The page header keeps its actions on the row of the title when the description is long (the description has a line length), and the actions stand on the bottom line of their row

 ### 2.6.1
  #### Fixed:
   1. **A form reported one keystroke in an autocomplete twice**: the combobox announces every change of its value itself (as a `change` event), and the form listened to `input` as well, so `onChange` of the field and of the form ran twice for each typed character. They run once now, and typing in a multiselect (a search, not a change of the value) reports nothing; choosing and removing a chip still report once. The page of an application that asked a server on every change asked it twice (found by the metrics page of Heimdall)

 ### 2.6.0
  (what moving Odin NS Manager onto Athena UI 2.x showed was missing)
  #### Added:
   1. Forms: a field whose `label` is a function always gets its caption (it was missing when the function answered nothing for the empty form); `setValues()` takes the nested shape (`{ soa: { host } }`) with `nested`, and arranges the fields that follow the values
   2. Charts: `timeFormat` (a function or the options of `Intl.DateTimeFormat`) for the time in tooltips and in the table of values; `points: false`; a tooltip for a point on its own after a gap; the arrow keys, Home, End and Esc read a line chart point by point (Alt + arrow with `zoom`)
   3. Tables: `stack` shows a narrow table as blocks with the label of the column next to every value
   4. Menu: the tokens `--athena-menu-bg`, `-fg`, `-hover` and `-active` for a menu on a coloured header, and the `breakpoint` option of the responsive layout (the layout is switched by the class `is-tabs` now, not by a media query of the stylesheet)
   5. Toasts: `position` (six places) and `offset`; the stack of toasts lets clicks through to the page under it
   6. `athena-ui-js/app`: `init`, `createApp`, `setTheme`, `config` and `loadScript` without the components (23 files are loaded instead of 59)
   7. `docs/migration-2.0.md` has the lessons of Odin (section 8)

 ### 2.5.1
  #### Changed:
   1. The `files` list of package.json is `src` (with `example.js` and `index.html` left out) instead of a list of folders: a new folder under `src` can no longer be forgotten, which is what broke 2.3.0 and 2.4.0. The package holds exactly the same files as 2.5.0
  #### Added:
   1. `npm run smoke:package` (`scripts/smoke-package.mjs`): packs the library, installs the tarball in an empty folder and imports all 26 entry points of the `exports` map the way an application does; it runs in CI after `check:package`

 ### 2.5.0
  (what the user interface of Odin NS Manager asked for when it moved onto Athena UI 2.x)
  #### Added:
   1. Charts: `gaps` (a missing value breaks the line, a lone point is a dot), `timeRange` (the range of the time axis when it is not the one the data covers), `format` (how a value is written on the axis, in the tooltips and in the table of values), `tickFormat` (the axis only), `margin` (room around the plot) and `responsive` (as wide as the parent, following it)
   2. Tables: the `render` of a column (an element in a cell) is documented, and every cell has `data-label` with the label of its column, so a stylesheet can show a row as a block on a narrow screen
   3. Forms: a field can have `show: (values) => boolean` (a field that is not shown is not validated and not in the values), `label: (values) => string`, `send: false`, `trim` and `empty: "omit" | "null" | "empty"`; the form has `nested` (a field called `soa.host` is `values.soa.host`), `getRawValues()` and `arrange()`; a rejection of `onSubmit` with `details` ({ field: message }) puts the messages at their fields; `field.setLabel(text)`
   4. `showFormDialog` focuses the first field that is shown

 ### 2.4.1
  #### Fixed:
   1. **2.3.0 and 2.4.0 were published without two folders** (`src/libs/hephaestus/widgetGrid` and `.../codeGenerator`): `import "athena-ui-js"`, `athena-ui-js/widgets` and `athena-ui-js/code` failed with "module not found". Both folders are in the package now. **Use 2.4.1 or later**; 2.3.0 and 2.4.0 should be deprecated.
  #### Added:
   1. `npm run check:package` (`scripts/check-package.mjs`): reads what `npm pack --dry-run` would publish and follows the imports of every entry point through that list; it runs in CI and in `npm test`, so a folder that is not on the `files` list fails the build instead of the users

 ### 2.4.0
  #### Added:
   1. `athena-ui-js/code`: `highlightCode`, `generateCodeBlock` (language label, copy button), `createDiffView`, `createCodeEditor` (a textarea over highlighted lines: indentation, closing brackets, comments, find and replace, completions, markers, read-only lines, own undo), ten languages and `registerLanguage`; token colours are theme tokens with a contrast test
   2. The Code page of the demo

 ### 2.3.0
  #### Added:
   1. `athena-ui-js/widgets`: `registerWidget` and `createWidgetGrid`: a dashboard of widgets that can be added, configured, moved and resized with the pointer or the keyboard, locked, undone, saved and loaded as validated JSON, with a layout per breakpoint
   2. The grid maths (`placeItem`, `compact`, `findFreeSpot`, `normalize`) as exports, and the Widgets page of the demo

 ### 2.2.0
  #### Added:
   1. Motion: the tokens `--athena-duration-*` and `--athena-ease-*` (0 under reduced motion), `athena-ui-js/motion` (`animate`, `flip`, `stagger`, `spring`, `tween`, `viewTransition`, `setMotion`), transitions of dialogs, toasts, popovers, the accordion and the menu, the first drawing of charts, a cross-fade of theme changes, `createRouter({ transition: true })`, `generateTable({ animateRows: true })` and `generateSkeleton`
  #### Changed:
   1. The blanket `transition: none` under reduced motion is gone: the durations are 0 instead; a closed dialog or toast stays in the page for the length of its exit transition (none under reduced motion)

 ### 2.1.0
  #### Changed:
   1. The dropdown menu is a native popover (`popover="auto"`, opened by its button through `popovertarget`): it is drawn in the top layer, so no parent with `overflow: hidden` cuts it off; a click outside and Esc close it and the focus goes back to the button; `aria-expanded` follows every way of opening and closing it. Markup: the menu has the attribute `popover` and no `hidden` any more (use `:popover-open`)
   2. The tooltip is a native popover (`popover="manual"`): shown on hover and on keyboard focus, hidden on leave, blur and Esc, never shown by a touch, and never cut off by a parent
   3. Both are placed next to their button by a small helper that sets two CSS variables (`--athena-popover-left`, `--athena-popover-top`; allowed by a strict Content-Security-Policy): below, or above when there is no room below, centred or aligned to an edge, and always kept inside the window; they follow the button when the page scrolls or resizes
   4. Browsers without the popover API keep the previous behaviour (a plain menu shown with `hidden` and closed by a click outside, a CSS tooltip)
  #### Added:
   1. `src/libs/core/popover.js` (placement helpers) and the CSS class `.athena-popover`
   2. The address of the live demo in the READMEs
   3. Section 3 ("Make it lighter") of the to-do list is complete: the native elements are `<dialog>`, `<details>` and the popover

 ### 2.0.1
  #### Added:
   1. `demo/`: a demo and test application of Athena UI (tables with 100,000 rows from a server, streaming charts, forms, dialogs, menus, themes, sign in) with a dependency free Node server, and end to end tests that drive a real browser (DevTools protocol) under a strict Content-Security-Policy
   2. GitHub Actions: `ci.yml` (unit, browser and demo tests on every push and pull request) and `demo-deploy.yml` (tests, builds `demo/dist`, deploys to an Azure App Service, checks the site)
  #### Fixed (found by the end to end tests of the demo):
   1. A chart that redraws (streaming `push`, zoom) no longer loses the keyboard focus: it moves to the same place in the new SVG
   2. The series a person hid with the legend stay hidden when the chart redraws (`hiddenSeries` option)
  #### Changed:
   1. `package-lock.json` is part of the repository (CI uses `npm ci`)

 ### 2.0.0
  #### Breaking (see [docs/migration-2.0.md](docs/migration-2.0.md)):
   1. No default export, and nothing on `window` unless you import `athena-ui-js/classic`; `athena-ui.js` has no side effects
   2. No jQuery anywhere (not a peer dependency any more); `HTMLControlGenerator.create` returns the element
   3. crypto-js and js-cookie are removed (own `Cookies` helper), and so are `enable_encrypt_password` and the hashing of passwords in the browser
   4. Nothing is loaded at run time (`libs.js` and `loadLibs` are gone); `customLoader` still loads your own script
   5. `showDialog` and the other dialogs use a native `<dialog>` (`showModal`), the accordion uses `<details>`: the markup and CSS classes changed
   6. All default rules are in the cascade layer `athena`, and the default theme follows the system's dark mode
   7. `package.json` has an `exports` map: deep imports of `src/libs/...` are not possible
  #### Added:
   1. One entry point per component (`athena-ui-js/table`, `/dialog`, `/menu`, ...), `"sideEffects"` for tree shaking
   2. TypeScript definitions (`types/`, generated from the JSDoc)
   3. `createApp({ root })`: the layout into any element
   4. `tokens.css` (radius, spacing, border, focus ring, dialog widths, row height, colours), a built-in dark mode, `docs/styling.md`
   5. Plural forms in messages (`Intl.PluralRules`), `{name:number}` and `{name:date}` in `translate`
   6. The browser tests run under a strict Content-Security-Policy and fail on any violation; one test checks that every component inserts text as text
   7. `docs/migration-2.0.md`

 ### 1.3.0
  #### Added:
   1. Dialogs: `showFormDialog` (async save, errors stay in the dialog, `form.setErrors`) and `showConfirm` (`danger`, `typeToConfirm`)
   2. Themes: `createThemeManager`, `generateThemePicker`, `theme-boot.js` and `appearance.css` (the contract: `data-theme` + `data-mode`, the tokens, Athena and High contrast in light and dark)
   3. `generateMenu`: real links and buttons, groups of any depth, badges, avatar user menu, active item, bar / bottom tabs / responsive; `generateHeaderMenu({ items })`
   4. Tables: `dataSource` (pages, cursor "Load more", loading / empty / error with Retry), `dataSource` together with `virtual`, `rowActions`, `reload()`
   5. Charts: `area` and `sparkline`, time axis, tooltips, clickable legend, table of values, theme colours, zoom, long series thinning, `push()` for streaming
   6. Router: `auth`, `guestOnly`, `roles`, `guard`, `onRender` / `onShown`, `focusContent`, `scrollTop`, `router.onChange`
   7. `generateSignInForm`, `generateSignUpForm`, `generatePasswordResetForm`, `generatePasswordChangeForm`, `createAuthState`
   8. `generateDateTimeRange` with presets, `generatePageHeader`, `generateFacts`, `generateEmptyState`, `generateLoading`, stat `tone` and `note`, `copyToClipboard`, format helpers
   9. `el`, `setContent`, `resolveElement`, `asHandle` and `createSafeBuilder` are exported
   10. HTMLElementGenerator and HTMLControlGenerator (and the Hungarian input addon) are part of Athena UI; no more submodules for them
  #### Changed:
   1. jQuery is optional: init() does not need it, the layout, modal, forms and menus use plain DOM, the browser tests run without it
   2. Only crypto-js can still be loaded as a classic script, and only with `enable_encrypt_password`
   3. `el()` refuses code attributes and unsafe addresses
  #### Deprecated:
   1. `enable_encrypt_password` and the hashing of the old login forms (removed in 2.0): send the password over HTTPS and hash it on the server

 ### 1.2.0
  #### Added:
   1. Dialogs: `size` and `class` options, and the open dialog (`element`, `backdrop`, `close()`) on the returned promise
   2. Tables: `cellClass`, `rowClass`, `focusableRows` / `rowLabel`, `density`, `wrap`, column `render` (text or Node), `align`, tooltip for cut text
   3. Dropdown: `icon`, `ariaLabel`, `caret`, `toggleClass`; the label is optional
   4. Every `parent` option takes an element, an id or a CSS selector; the components share the handle `{ element, update(), destroy() }`
   5. `athena-ui-js/testing`: `installDom`, `until`, `tick`
  #### Changed:
   1. The dialog backdrop is shown by a CSS class, not by an inline style (works with a strict Content-Security-Policy)
   2. Virtual tables: a list that starts empty draws a full window, the window is measured again when the scroll area changes size, and the cell padding no longer loses against the application's `td` padding
   3. The combobox creates its events from the element's own window (no more jsdom errors)
   4. The pager of a table with one page is hidden

 ### 1.1.0
  #### Added:
   1. `generateDropZone` / `createDropZone`: drag-and-drop area with file type, size and count checks
   2. `generateWysiwyg` / `createWysiwyg` and the `wysiwyg` form field: rich text editor with a sanitized HTML source view
  #### Changed:
   1. `generateFileUpload` is built on the drop zone; dragging over child elements no longer flickers

 ### 1.0.0
  #### Added:
   1. Stable public API (semantic versioning from this release on)
   2. README: status, known limits and quick links
  #### Changed:
   1. Version bumped to 1.0.0, no breaking changes since 0.7.0

 ### 0.7.0
  #### Added:
   1. Menus with submenus: `children` on a menu item, with keyboard support
   2. Tables: resizable columns (mouse and keyboard) and virtual scrolling (`virtual`) for thousands of rows
   3. `generateDateRange` and the `daterange` form field
   4. `generateRichText` / `createRichText` and the `richtext` form field, with an allow-list sanitizer (`sanitizeHtml`, `isSafeUrl`)
   5. Browser tests in headless Chrome (`npm run test:browser`), more unit tests
  #### Changed:
   1. English and Hungarian texts for the new components

 ### 0.6.0
  #### Added:
   1. Form builder (`generateForm`, `generateField`, `generateButton`) with validation, textarea, select, radio / checkbox groups, switch, autocomplete and multi select
   2. Feedback: `showToast`, `generateAlert`, `generateSpinner`, `generateProgress`; dialogs: `alertDialog`, `confirmDialog`, `promptDialog`, `showDialog`
   3. Navigation: tabs, accordion, dropdown, sidebar, breadcrumbs, pagination; `createRouter`
   4. Components: card, grid, section, badge, avatar, stat, tooltip, link
   5. `generateFileUpload` with progress, `generateStepper`
   6. Tables: row selection, inline editing, CSV export
   7. Session handling, change password form, "Remember me" in the login form
   8. Dark theme, `setTheme`, CSS variables, responsive styles
   9. Translations (English, Hungarian), `translate`, `setLocale`, `addMessages`
   10. Unit tests (`npm test`)
  #### Changed:
   1. Modals trap the focus, close with Esc and restore the focus
   2. The texts of the forms and of the table go through `translate`; the registration form checks its fields with the shared validator
   3. `init` accepts the `changePassword` callback

 ### 0.5.0
  #### Added:
   1. `generateChart`: bar, line, pie and donut charts as inline SVG
   2. `generateTable`: sortable, filterable, paginated tables
   3. `generateRegistrationForm` and `generateLostPasswordForm`, with the `register` / `lostPassword` callbacks and the `registration_enabled` / `lost_password_enabled` settings
   4. Example page shows all of them

 ### 0.4.1
  #### Changed:
   1. HTMLControlGenerator v0.4.0, HTMLElementGenerator v0.3.0, js-cookie updated to the latest master
   2. HTMLElementGenerator is imported as an ES module instead of being loaded as a classic script
   3. crypto-js follows the `master` branch, which holds the built release files
  #### Added:
   1. `HTMLElementGenerator` is exported from `athena-ui.js` (and stays available as a global)
  #### Bugfix:
   1. The label of a menu item without an `id` is not appended to the page body

 ### 0.4.0
  #### Changed:
   1. Rewritten as ES modules (no more chained `$.getScript` loading, no implicit globals)
   2. JQuery v4.0.0, js-cookie v3.0.8, crypto-js v4.2.0
   3. Libraries and theme load in parallel, the layout is generated when all of them are ready
   4. Theme CSS merged into a single file
   5. `init()` returns a Promise and accepts `config`, `nav`, `login`, `menuItems`
  #### Bugfix:
   1. Theme option (`theme` / `themes`) is respected, unknown theme falls back to the default
   2. Menu class does not start with "undefined"
   3. Modal script does not fail when the page has no modal
   4. Login data is not written to the console

 ### 0.3.6
  #### Added
   1. submodule update

 ### 0.3.4
  #### Added:
   1. support for custom JS loading
  #### Bugfix:
   1. Theme name fix

 ### 0.3.3
  #### Added:
   1. Modal support

 ### 0.3.2
  #### Added:
  1. title change
  2. copyright text change

 ### 0.3.1
  #### Added:
  1. Header element container added

 ### 0.3.0
  #### Added:
   1. Navigation Function call for menu

 ### 0.2.9
  #### Bugfix:
   1. Login form generation bugfix 2

 ### 0.2.8
  #### Bugfix:
   1. Login form generation bugfix

 ### 0.2.7
 #### Added:
  1. Basic layout div clear functions

 ### 0.2.6
 #### Added:
  1. Header Logo
  2. Updated Submodules

 ### 0.2.5
 #### Added
  1. JS-Cookie

 ### 0.2.4
 #### Added
  1. Crypto-JS
  2. Password encryption support

 #### Bugfixes
  1. Login form generation

 ### 0.2.3
 #### Bugfixes
  1. Bugfixes on login form generation

 ### 0.2.2
 #### Added:
  1. Login Form generation

 #### Bugfix:
  1. Config loading error fixed

 ### 0.2.1
 #### Bugfix:
  1. Some bugfixes on element generation

 ### 0.2.0
 #### Added:
  1. Element generation from external configuration

 ### 0.1.1
 #### Added:
  1. Fixes

 ### 0.1.0
 #### Added:
  1. basic html layout generation
  2. header generation
  3. footer generation
 
