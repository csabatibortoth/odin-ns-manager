# Plugins

A plugin is a folder in the plugins folder of the server (`plugins` by default,
`ODIN_PLUGINS_FOLDER`). It runs when its name is in the setting *Plugins that
run* (`ODIN_PLUGINS_ENABLED`); a change needs a restart.

> A plugin is code that runs with the rights of the server, in its process.
> There is no sandbox. Enable only plugins whose code you have read.

```
plugins/my-plugin/
    plugin.json     the description
    index.js        exports activate(api), and optionally deactivate()
    public/ui.js    optional: the page of the plugin in the menu
    (data/          only for a plugin that had one before 2.6.1, see below)
```

## plugin.json

```json
{
    "name": "my-plugin",
    "version": "1.0.0",
    "description": "What it does",
    "main": "index.js",
    "roles": ["admin"],
    "ui": { "label": "My plugin", "script": "ui.js", "group": "Plugins" }
}
```

| Field | |
| --- | --- |
| `name` | Has to be the name of the folder: letters, digits, `_` and `-` |
| `main` | The script, inside the folder. Default `index.js` |
| `roles` | Who may use the routes and the page: `admin`, `editor`, `reader` (`user` of older plugins is read as `reader`). Default `["admin"]` |
| `ui` | Optional. A menu entry; `script` is a file of `public/` |

## index.js

```js
exports.activate = async (api) => {
    api.router.get('/hello', (req, res) => res.json({ hello: req.user.username }));
    api.on('dnsChange', () => api.log.info('The DNS data changed'));
    api.every(60, () => { /* every minute */ });
};

exports.deactivate = async () => { /* optional: the server stops */ };
```

If `activate` throws, the plugin is marked failed (see the Plugins page) and the
others keep running. An error in a handler or a job is logged and does not stop
the server.

### The api

| | |
| --- | --- |
| `api.name`, `api.version` | From `plugin.json` |
| `api.server` | `{ name, company, version }` of the server |
| `api.folder`, `api.dataFolder` | The folder of the plugin (read-only on an installation), and one to keep files in: `plugin-data/<name>` next to `settings.json`, that is `/var/lib/odin-ns-manager/plugin-data/<name>` on an installation. Created for the plugin, readable by the service only |
| `api.log.info(...)`, `api.log.error(...)` | Write to the log of the server, with the name of the plugin |
| `api.router` | An express router, at `/api/plugins/<name>`. Signed in users of the `roles` only; `req.user` is `{ id, username, role, allZones, zones }`. JSON bodies are read |
| `api.can(req.user, action, zoneId)` | What the user may do with the zones: `zone.read`, `zone.edit` (a zone and its records), `zone.manage` (create, delete), `global.read`, `global.edit` (the standalone records, the blocking). A plugin that shows or changes zones checks it |
| `api.on(event, handler)` | `dnsChange`: a zone, record or the blocking was changed through the API. `sync`: a synchronization imported something (gets its report) |
| `api.every(seconds, handler)` | A job, stopped when the server stops |
| `api.mail.configured()` | Is e-mail set up? |
| `api.mail.send({ to, subject, text })` | Sends a mail; rejects when it can not be sent |
| `api.mail.notify(subject, text)` | Mails the addresses of *Notify these addresses*. Never rejects |

## The page

The files of `public/` are served at `/plugins/<name>/`, without a sign in, so
keep nothing secret in them; the data comes from the routes of the plugin.

```js
// public/ui.js
export async function render(root, { api, session, ui }) {
    const data = await api('GET', '/plugins/my-plugin/hello');
    ui.append(root, ui.head('My plugin'), ui.card('Hello', [['User', data.hello]]));
}
```

`root` is the element of the page, a plain DOM element. `api(method, path, { query, body })` calls `/api/<path>` with the
token of the user (a `File` or `Blob` as `body` is sent as `application/octet-stream`: read it on the route with `express.raw`). `ui` holds the building blocks of the interface: `el`,
`append`, `fill` (like `append`, in place of what is there), `attr`, `on`, `button`, `table`, `card`, `head`, `badge`, `notice`, `formDialog`, `confirmDialog`,
`formatDate` and the others exported by `ui/js/ui.js`. What they return are DOM elements. `ui.append` takes elements, texts and lists and leaves out
`null` and `false` (the DOM's own `append` would write them as words). `ui.el` refuses `on*` and `style` attributes and unsafe addresses
(`javascript:`, `data:`, `blob:`).

### Moving a plugin from Odin 2.x

Odin 3.0 has no jQuery. `render` gets an element instead of a jQuery object: `$page.append(...)` becomes `ui.append(root, ...)`,
`$page.empty().append(...)` becomes `ui.fill(root, ...)`, and the helpers no longer return jQuery objects (`.on()`, `.attr()`, `.val()`
become `ui.on()`, `ui.attr()`, `.value`).

## Example

`plugins/example` uses all of the above. Add `example` to the plugins that run.
