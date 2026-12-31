# @ezclassify/ui

UI component library for security markings and sensitivity labels: marking and label fields, pickers and document banners for any web page, driven by HTML attributes. Validate a security marking or sensitivity label as people type, combine part marks into an overall marking, and show the banner. Rules come from your EzClassify runtime: IC Classification and Control Markings (CAPCO), Controlled Unclassified Information (CUI), Traffic Light Protocol (TLP) 2.0, Common Vulnerability Scoring System (CVSS), or schemes you write yourself. This package needs a running EzClassify runtime. The free developer runtime includes TLP 2.0, CVSS and demo subsets of CAPCO and CUI. The full CAPCO and CUI schemes are licensed content.

It is the shared UI layer under the React, Vue and Angular integrations, and it mounts over plain markup with no framework at all. You initialize it once. Everything after that is HTML attributes.

## Architecture

The marking store holds structured assertions, rendered values and validity
for each marking. Controls publish edits to that store and subscribe to its
updates, so editors and previews share one state. Native form controls retain
their text values; marked-text controls retain both their inline markings and
prose. Persist structured assertions when your document needs categories or
capture values that its display format does not show. See
[ARCHITECTURE.md](https://github.com/ezclassify/web/blob/main/libs/ui/ARCHITECTURE.md) for the binding and engine API contracts.

Every `data-ezclassify-*` attribute the runtime reads or stamps is tabled in [docs/attributes.md](https://github.com/ezclassify/web/blob/main/libs/ui/docs/attributes.md); wholes, parts, collections and views are defined in [docs/binding-model.md](https://github.com/ezclassify/web/blob/main/libs/ui/docs/binding-model.md). Teams keeping Angular Material, MUI, React Select, Vue libraries, jQuery/Select2, or other preferred controls should use the framework-neutral [third-party control contract](https://github.com/ezclassify/web/blob/main/libs/ui/docs/third-party-controls.md).

## Boundary

This package ships components, not policy. There is no classification engine
in the tarball and no EzClassify-maintained scheme content. `EzClassifyUI`
takes a Context adapter and calls it; whatever you hand it decides what a
marking means. Opening, modifying, or redistributing this UI code grants no
right to use the engine or EzClassify-maintained content.

The adapter you use is `@ezclassify/rest-client`, the thin REST client. The
document form below runs it against the free developer runtime. In
production the same client points at your EzClassify runtime.

## Install

```bash
npm install @ezclassify/ui @ezclassify/rest-client
```

`@ezclassify/rest-client` ships from
[ezclassify/sdk-js](https://github.com/ezclassify/sdk-js). It is a
separate install, not a dependency of this package, so an application that
brings its own adapter does not pull it in.

## Mark one field

One attribute and one line of code:

```html
<input name="marking" data-ezclassify-controller="marking" />
```

```ts
import { connectContext } from '@ezclassify/rest-client';
import { EzClassifyUI } from '@ezclassify/ui';

const client = await connectContext({
    baseUrl: 'https://api.example.com',
    contextId: 'cedar-valley',
    contextVersion: '1.0.0',
});
new EzClassifyUI(client);
```

The instance enhances every marked field under `document.body` and creates
the store they share. Pass `{ root }` to enhance one part of the page instead.

## Mark a document and its parts

You can see the controls working before you have a runtime of your own. The
free developer runtime serves the public demo Contexts, Cedar Valley (a
fictional school district's teaching policy) among them, over real HTTP. Your
page talks to it through the same client and components it will use in
production.

Start the runtime. A browser app on a different origin from the runtime needs
`EZCLASSIFY_ALLOWED_ORIGINS` set to that exact origin (no wildcard). `5173` is the Vite
default, so use your dev server's own origin if it differs.

```bash
docker run --rm -p 127.0.0.1:3000:8080 \
  -e EZCLASSIFY_ALLOWED_ORIGINS=http://localhost:5173 \
  ghcr.io/ezclassify/dev:1.0.0-rc.0
```

`data-ezclassify-whole="document"` on the form says the form holds the
`document` marking and its parts. The field with `id="document"` is the whole.
Every other marked field inside the form is a part: the attachment
MarkingField, the summary TagInput, the title MarkedInput and each part in
the body MarkedTextArea. A `source` banner shows the authored whole, and an
`aggregate` banner shows what the parts require. The complete app is in
[`examples/vanilla-example`](https://github.com/ezclassify/web/tree/main/examples/vanilla-example).

```html
<!-- index.html -->
<!doctype html>
<html lang="en">
    <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>Mark a document and its parts</title>
        <link rel="stylesheet" href="/src/styles.css" />
    </head>
    <body>
        <form data-ezclassify-whole="document">
            <label for="document">Document marking</label>
            <input
                id="document"
                type="text"
                name="documentMarking"
                value="INTERNAL"
                data-ezclassify-controller="marking" />

            <label for="attachment">Attachment marking (MarkingField)</label>
            <input
                id="attachment"
                name="attachmentMarking"
                type="text"
                value="PUBLIC"
                data-ezclassify-controller="marking" />
            <label for="summary">Summary marking (TagInput)</label>
            <input
                id="summary"
                name="summaryMarking"
                value="CONFIDENTIAL"
                data-ezclassify-controller="tags" />
            <label for="title">Title (MarkedInput)</label>
            <input
                id="title"
                name="title"
                type="text"
                value="(PUBLIC) District report"
                data-ezclassify-controller="marked-input" />
            <label for="body">Body (MarkedTextArea)</label>
            <textarea
                id="body"
                name="body"
                data-ezclassify-controller="marked-textarea">
(INTERNAL) Planning notes.
(PUBLIC) Published background.</textarea>

            <p>Document preview</p>
            <div
                data-ezclassify-controller="banner"
                data-ezclassify-source="document"></div>
            <p>Computed parts</p>
            <div
                data-ezclassify-controller="banner"
                data-ezclassify-aggregate="document"></div>

            <button id="set-document" type="button">
                Set document to CONFIDENTIAL
            </button>
            <output id="save-status" aria-live="polite"></output>
        </form>
        <script type="module" src="/src/main.ts"></script>
    </body>
</html>
```

```ts
// src/main.ts
import { connectContext } from '@ezclassify/rest-client';
import { EzClassifyUI } from '@ezclassify/ui';
import { showDocumentState } from './document-state';
import { createVisitFavorites } from './favorites';

const client = await connectContext({
    baseUrl: import.meta.env.VITE_EZCLASSIFY_URL ?? 'http://localhost:3000',
    contextId: 'cedar-valley',
    contextVersion: '1.0.0',
});
const forms = new EzClassifyUI(client, { favorites: createVisitFavorites() });
showDocumentState(forms);
```

The example adds a small page stylesheet, [`src/styles.css`](https://github.com/ezclassify/web/blob/main/examples/vanilla-example/src/styles.css), for layout and a plain style for the page's inputs and its button. The controls take their edge, padding and font from the input or textarea they enhance, so they match the rest of your form.
`VITE_EZCLASSIFY_URL` names the server when you start Vite; without it, the page
connects to the developer runtime above.

The authored whole starts at INTERNAL. The CONFIDENTIAL summary part changes
what that whole must cover; it does not silently replace the whole. The whole
MarkingField shows its contextual errors and fixes. The store's `valid` and
`errors` describe each marking itself; they do not include the whole's
coverage of its parts. `aggregate="document"` shows only the parts. A bare
`data-ezclassify-aggregate` shows the page: every whole on it.

### Compare the document marking with its parts

Use the same Cedar Valley Context on the developer runtime. The parts are
`CONFIDENTIAL`, `INTERNAL` and `PUBLIC`. The aggregate banner shows
`CONFIDENTIAL`, matching the author's document marking. Change the first
part to `PUBLIC` to see the aggregate change to `INTERNAL`.

```html
<form data-ezclassify-whole="document">
    <input
        id="document"
        name="document"
        value="CONFIDENTIAL"
        data-ezclassify-controller="marking" />
    <input
        name="part1"
        value="CONFIDENTIAL"
        data-ezclassify-controller="marking" />
    <input name="part2" value="INTERNAL" data-ezclassify-controller="marking" />
    <input name="part3" value="PUBLIC" data-ezclassify-controller="marking" />
    <div
        data-ezclassify-controller="banner"
        data-ezclassify-source="document"></div>
    <div
        data-ezclassify-controller="banner"
        data-ezclassify-aggregate="document"></div>
</form>
```

```ts
const client = await connectContext({
    baseUrl: 'http://localhost:3000',
    contextId: 'cedar-valley',
    contextVersion: '1.0.0',
});
new EzClassifyUI(client);
```

### Read and write the state in code

The form needs no code beyond `new EzClassifyUI(client)`. The button and the
status line show how code reads and writes the same store the controls use,
through `forms.store`:

```ts
// src/document-state.ts
import type { EzClassifyUI } from '@ezclassify/ui';

/** Writes the document marking from code and reports what the store holds. */
export function showDocumentState(forms: EzClassifyUI): void {
    const { store } = forms;
    const status = document.querySelector<HTMLOutputElement>('#save-status')!;
    document
        .querySelector<HTMLButtonElement>('#set-document')!
        .addEventListener('click', () => {
            void store.publishRendered('document', 'CONFIDENTIAL').then(
                () => {
                    status.value = `Document marking: ${store.get('document').rendered}`;
                },
                (error: unknown) => {
                    status.value = String(error);
                },
            );
        });
}
```

The button publishes a real store edit, which updates the whole editor and its
preview.

Try this form as written: focus each control, browse each
picker, open the marking popup in the title and body (Ctrl+Enter, or Cmd+Enter
on macOS), select **Set document to CONFIDENTIAL**, then change the title to
`(PUBLIC) District report card` and the body's first line to
`(CONFIDENTIAL) Planning notes.` The whole ends at CONFIDENTIAL and covers its
parts. The runtime applies the Context's real rules, so other values work too.

### Switch to your runtime

When the integration works, change the connection and nothing else. Point
`baseUrl` at your runtime (or set `VITE_EZCLASSIFY_URL`), name your provisioned
Context, and supply real credentials. `getAccessToken` and `getContextToken` are
your application's session helpers; a deployment that does not use Context
tokens leaves `contextToken` out.

```ts
const client = await connectContext({
    baseUrl: 'https://api.example.com',
    contextId: 'cedar-valley',
    contextVersion: '1.0.0',
    contextToken: await getContextToken(),
    auth: { token: getAccessToken },
});
```

The markup and the rest of `main.ts` stay as they are.

## Guide findings

`guide-findings` lists where a guide's rules may apply in a document and asks
the author about each one. Point it at the element holding the text and name the
person answering:

```html
<textarea id="notes"></textarea>
<div
    data-ezclassify-controller="guide-findings"
    data-ezclassify-guide-findings-text="notes"
    data-ezclassify-guide-findings-actor-id="jsmith"
    data-ezclassify-guide-findings-actor-name="J. Smith"></div>
```

Each answer is recorded in one click and reported in
`ezclassify:guide-decision`. Keep the `stored` answers from
`ezclassify:guide-decisions` to reopen the same answers, and send its
`decisions` to the runtime. The options and events
are in [docs/attributes.md](https://github.com/ezclassify/web/blob/main/libs/ui/docs/attributes.md#declaring-guide-findings).

The panel is a check, not an editor. Only the matches the author's marking does
not already cover are asked. A covered match is listed as covered, with one
optional action to cite the guide as a source. Once the author says a rule
applies, the card states what the accepted guidance calls for on that part or on
the whole and whether the marking there meets it. The author changes the
marking; the next audit reports on it as changed. Every marking and label it
shows is the runtime's.

`ezclassify:guide-decision` reports each answer with the `unitId` of the unit
the match is about and the audit with the answer applied.
`ezclassify:guide-compilation` fires whenever what the accepted guidance calls
for, or whether the markings meet it, changes. Its `report` holds the
guidance's requirement in `guideAssessment.determinedRequiredWhole` and
`evaluation.units[].determined`, with the comparisons in
`determinedWholeCoverage` and `unitCoverage`, and is null when the guidance calls
for nothing.

To answer from your own control, call
`ui.answerFinding(panel, findingId, decision, note?)`. It follows the same path
as the card's buttons and resolves to `done`, `unknown-finding`, `refused`,
`busy`, `unavailable` or `not-mounted`.

## Favorites

Editable marking controls put Favorites in the EzClassify branding button's
popover, beside Auto-fixes. Enhanced native marking inputs and a
GuideChecklist bound to a marking use the same tools. The checklist's computed
result still belongs to its selected guide rules. The Favorites tab appears when the host supplies
`favorites.load` or the scheme declares a preset for the field's scope. Without
a provider, the tab offers scheme presets only.

The host owns storage. `load`, `save`, and `remove` receive the same scheme,
scope, and format context. Key stored lists by scheme and scope; a Favorite
is read through the field's own format when applied. Selecting one replaces
the whole marking. It never enters the token suggestion list.

The example keeps Favorites in memory for the page visit:

```ts
// src/favorites.ts
import type {
    FavoriteEntry,
    FavoritesConfig,
    FavoritesContext,
} from '@ezclassify/ui';

/** Keep Favorites for this page visit, independently for each scheme and scope. */
export function createVisitFavorites(): FavoritesConfig {
    const entries = new Map<string, FavoriteEntry[]>();
    const key = (context: FavoritesContext) =>
        JSON.stringify([context.schemeId, context.scope ?? null]);
    return {
        load: (context) =>
            (entries.get(key(context)) ?? []).map((entry) => ({ ...entry })),
        save: (marking, context) => {
            const id = key(context);
            const current = entries.get(id) ?? [];
            if (!current.some((entry) => entry.marking === marking))
                entries.set(id, [...current, { marking }]);
        },
        remove: (marking, context) => {
            const id = key(context);
            entries.set(
                id,
                (entries.get(id) ?? []).filter(
                    (entry) => entry.marking !== marking,
                ),
            );
        },
    };
}
```

A host can back these hooks with its own authenticated service or browser
storage. Browser persistence requires the host's consent and retention policy;
the library never writes storage itself. A provider may supply
`browserStorage.enabled()` and `browserStorage.setEnabled(enabled)` to offer a
one-time Remember choice inside Favorites. Return `undefined` before the
visitor chooses. The prompt appears after the first Favorite is saved. Once
chosen, it is replaced by Manage Favorites.
The optional `clear(context)` hook clears that list without changing presets.

Click the branding button or press Ctrl+Shift+Enter (Cmd+Shift+Enter on Mac)
while editing a control to open its tools. Hover shows the shortcut hint.
Opening tools focuses the first available Quick fix for an error, or the
selected tab when there is no fix to focus. Returning to the editor closes
tools.
With the popover open, Left/Right switches tabs from content controls. In the
header, the arrows cycle through the available tabs and Close. Down from the
selected tab enters its section; Up closes tools and returns to the branding
button. Each tab shows its current entry count.
When a marked textarea offers several Favorites targets, the popup first focuses
the selector above the tabs. It defaults to the marking on the paragraph where
the caret last rested and previews
each marking with as much of its paragraph as fits on one line. Open the choices
with Enter or Space. Down from the closed selector moves to the active
tab, and Up from any tab or Close returns to the selector. Choosing a target
leaves the textarea value alone until a Favorite is applied. Needs attention
and Auto-fixes show the selected marking's results. The logo still counts
unresolved errors and unseen automatic changes across the entire textarea.
The selector lists existing markings. Use the field's Add marking action to create
another one.

On a saved marking, Right moves to its Remove button and Left enters Auto-fixes'
first action. Left on Remove returns to the marking. Up/Down moves through its actions, including Save, saved markings,
and presets. Enter or Space activates a focused action. Delete removes a
focused saved Favorite when the host provides `remove`. The adjacent Remove
button offers the same action by pointer or Tab; neither action applies the
marking or deletes a scheme preset. Escape closes the popover and returns
focus to its branding button. Tab and Shift+Tab retain ordinary focus navigation.

Every editable marking control opens these tools from its branding button.
Favorites save the full marking value in the associated store entry. Applying
one replaces that entry, so a Favorite selected from a category picker also
updates the other controls bound to the marking. In MarkedTextArea, Favorites
identifies the entry at the caret. Saving and applying use that entry and
preserve the other paragraphs. In body
text, applying inserts a marking at the paragraph start, or starts a new marked
paragraph after an already marked line. Delete removes the focused saved Favorite
without applying it.

## Larger pages

Each case below adds attributes only where the page's structure cannot say it.
They assume a Context of your own, served by your runtime.

### Several independent fields and a page marking

A marked field outside any `whole` container is a whole of its own. A bare
`aggregate` view shows the page, which is every whole on it:

```html
<input name="a" data-ezclassify-controller="marking" />
<input name="b" data-ezclassify-controller="marking" />
<div data-ezclassify-controller="banner" data-ezclassify-aggregate></div>
<input type="hidden" name="pageMarking" data-ezclassify-aggregate />
```

The library adds no input of its own to your form. If the page marking has to
be submitted, place a hidden input with `data-ezclassify-aggregate` where you
want it, and it holds the rendered value. Any other element with no controller
shows the value as text. A view never feeds back into a rollup.

Give each banner an accessible name prefix with
`data-ezclassify-banner-label="Page markings"`. The banner includes its current
marking after that label. Add `data-ezclassify-banner-no-live` to silence its
announcements while keeping the banner available to assistive technology. Use
`bannerLabel` and `bannerNoLive: true` with `ui.add(element, 'banner', …)`.
React and Vue expose `label` and `noLive` on `EzClassifyBanner`. Angular
exposes the same inputs on `EzClassifyBannerComponent` (`<ez-classify-banner>`).
Place these components inside their framework's marking root. Each shows the
page rollup by default. Set `aggregate` to a rollup ID or `source` to a marking ID.

Use `data-ezclassify-banner-affix="top"` or `"bottom"` to pin the banner to
the viewport. Reserve enough space in the page layout for the fixed banner.
Use `data-ezclassify-banner-boundary` or `data-ezclassify-banner-show-current-data`
to opt into the structured boundary display.

### A part outside its whole's container

When a part cannot sit inside its whole's container, name the whole on it:

```html
<input
    data-ezclassify-controller="marking"
    data-ezclassify-part-of="document" />
```

`part-of` only ever names a whole. A field that carries it always reads as a
part.

### Folders

`data-ezclassify-collection="<id>"` declares a collection. The wholes and child
collections nested inside it are its members, and `aggregate="<id>"` shows
their rollup:

```html
<main>
    <div data-ezclassify-controller="banner" data-ezclassify-aggregate></div>
    <section data-ezclassify-collection="folderA">
        <div
            data-ezclassify-controller="banner"
            data-ezclassify-aggregate="folderA"></div>
        <article data-ezclassify-whole="memo1">
            <input id="memo1" data-ezclassify-controller="marking" />
            <textarea data-ezclassify-controller="marked-textarea"></textarea>
        </article>
        <input id="memo2" data-ezclassify-controller="marking" />
    </section>
</main>
```

| Where a marked field sits                | It reads as                               |
| ---------------------------------------- | ----------------------------------------- |
| Inside a `whole` container               | a part of that whole                      |
| Inside a collection, outside any `whole` | a whole, member of the nearest collection |
| In neither                               | a whole, member of the page               |

A whole or collection that cannot nest inside its collection names it with
`data-ezclassify-member-of="<id>"`. One instance holds the whole tree.

### Several Contexts on one page

Pass every Context at initialization, each under a key you choose, and mark
each section with the key it uses:

```ts
new EzClassifyUI({ contexts: { district, records } });
```

```html
<body data-ezclassify-context="district">
    <!-- district fields -->
    <section data-ezclassify-context="records">
        <!-- records fields -->
    </section>
    <div data-ezclassify-controller="banner" data-ezclassify-aggregate></div>
</body>
```

A field takes its Context from the nearest ancestor that names one. There is no
implicit default: with several Contexts, a marked field that resolves none
stays unenhanced and reports a host error. Markings from different Contexts
never merge. The page banner shows one labeled marking per Context, and a
hidden input that holds a rollup names the one it holds with its own
`data-ezclassify-context`.

### A Context with two schemes

A crosswalk Context holds a second scheme. Fields mark in the Context's
primary scheme unless `data-ezclassify-scheme` selects another one by the
Context's own selector, on the field or an ancestor:

```html
<input id="doc-level" data-ezclassify-controller="marking" />
<div data-ezclassify-scheme="tier">
    <input id="doc-tier" data-ezclassify-controller="marking" />
</div>
<div data-ezclassify-controller="banner" data-ezclassify-aggregate></div>
```

Each scheme rolls up on its own and the two never merge. The page banner shows
both markings, each labeled with its scheme's name. A selector the Context does
not hold is a host error on that field, which stays unenhanced; it is never
marked in the primary instead.

To show a marking translated through the crosswalk, add
`data-ezclassify-translate` to a view. It takes the crosswalk id, and needs no
value when the Context holds exactly one crosswalk from its primary scheme:

```html
<div
    data-ezclassify-controller="banner"
    data-ezclassify-source="document"
    data-ezclassify-translate></div>
```

### Text that quotes other markings

The library reads only elements that carry `data-ezclassify-*` attributes, so
ordinary page text is never read as a marking. Inside an enhanced area, fence a
region with `data-ezclassify-ignore`:

```html
<ul data-ezclassify-ignore>
    <li>Source: Report 12, marked CONFIDENTIAL</li>
</ul>
```

A marked field inside an ignored region is a host error, not a silent skip.

### Guides, access policies and crosswalks

The `handbook`, `guidebook`, `access-handbook`, `crosswalk-handbook` and
`context-reference` controllers need only the controller attribute. They read
the guides, access policy and crosswalks the Context holds. A Context with
several crosswalks needs the one to show named:

```html
<div
    data-ezclassify-controller="crosswalk-handbook"
    data-ezclassify-crosswalk-handbook-crosswalk-id="cvss-31-to-40"></div>
```

The `context-reference` drawer shows every Context the page loaded, each with
its own handbook tabs, so it never needs `data-ezclassify-context`.

### Pages you can't edit

On a page whose HTML you don't control, such as a SharePoint or Jira page, a
script marks up the elements it finds. `ui.add(element, controller,
attributes)` writes the attributes the markup would have carried and reads the
element right away. `ui.remove(element)` takes them off again and tears the
field down:

```ts
const ui = new EzClassifyUI(context);

const summary = document.querySelector<HTMLInputElement>('#summary');
const details = document.querySelector<HTMLInputElement>('#details');
if (summary && details) {
    ui.add(summary, 'marking');
    ui.add(details, 'marking', { partOf: 'summary' });
}
```

The controller is the `data-ezclassify-controller` value. Attribute keys are
the names after `data-ezclassify-` in camelCase, so `{ partOf: 'summary' }`
writes `data-ezclassify-part-of="summary"`, and `true` writes a presence-only
attribute such as `{ noRollup: true }`. The element then reads exactly as the
markup would: inside a `whole` container it is a part, and inside an ignored
region it is a host error. `remove` leaves the page's own attributes alone.

Attributes a script sets directly after initialization are read the same way,
so a script can also declare a container with
`form.setAttribute('data-ezclassify-whole', 'issue')`. When the host page
replaces an element, as single-page apps do, call `add` on the new one.

In the framework integrations the runtime is `useEzClassifyUI()` in React,
`useEzClassifyUI()` (a ref) in Vue and `injectEzClassifyUI()` (a signal) in
Angular.

SharePoint Online doesn't run script pasted into a page. Package yours as your
own SharePoint Framework (SPFx) extension and deploy it through your tenant's
app catalog.

## Load, read and save the form's state

Save two things for each marking: its text, `store.get(id).rendered`, and its
facts, `store.get(id).assertions`. When you open the form, load them back in
that order:

```ts
const { rendered, assertions } = forms.store.get('document');
const saved = JSON.stringify({ rendered, assertions });

// On opening the document again:
const marking = JSON.parse(saved);
await forms.store.seedRendered('document', marking.rendered);
await forms.store.seedAssertions('document', marking.assertions);
```

Restore the native marked text values too, so the body and title retain their
prose and inline markings. User and application edits then use
`publishRendered` or `publishAssertions`; later seeding keeps those edits on top
of the baseline. A marking that code seeds or saves needs an `id` on its field.

A marking that is not valid when you save it is not valid when you load it
again. Its text brings back the words nobody could read, with the reason. Each
of its facts carries `refused: true`; keep that property. If you load the facts
without the text, the marking stays not valid until the author corrects it or
enters it again. While a field shows text it could not accept, `store.get(id)`
returns that text and is not valid, so you never save the earlier marking in its
place.

Use `store.get(id)` for a snapshot and `store.subscribe(id, listener)` for
committed changes. Subscriptions return unsubscribe functions. Render `stale`
rollups with an unresolved treatment; the built-in banner says such a rollup
may be incomplete. Persist structured `state.assertions` alongside the host
document, rather than expecting every category/capture value in a rendered
string. Keep the marked textarea/input prose in their native form values.

You can seed and publish as soon as the store exists. Every store loads its
Context itself: `forms.store`, the store a React, Vue or Angular root builds,
one you build over a Context with
`new VanillaEzClassifyStore({ buckets: contextStoreBuckets(client) })`, and one
you build over `client.scheme` and hand to `new EzClassifyUI(client, { store })`.
Until the load settles, `get(id)` returns the empty state, rollups read as
pending, and seeds and publishes wait, then run in the order you made them. If
the load fails, those seeds and publishes reject with its error. An output you
pass to `requestOutput` before the load can't be checked yet, so the next
publish of that marking checks it and rejects if the scheme doesn't declare it.
A store over `client.scheme` that nothing else on the page shares the client
with has no Context to load; call `await client.load()` before you use it.

At document close, unsubscribe host listeners, then call `forms.destroy()` and
`forms.store.destroy()`. Destroy the application-owned client once at
application or session teardown.

See the [React document-form example](https://github.com/ezclassify/web/blob/main/integrations/react/README.md) for
the same controls in React. The
[binding model](https://github.com/ezclassify/web/blob/main/libs/ui/docs/binding-model.md) defines the full graph and lifecycle.

## Browser support

Every stylesheet this library applies at runtime goes through a constructable
`CSSStyleSheet` and the target root's `adoptedStyleSheets`. Nothing is injected
as a `<style>` element, so a host page can serve `style-src 'self'` in its
Content Security Policy and does not need `'unsafe-inline'`.

That sets the floor at Chrome 73+, Edge 79+, Firefox 101+, and Safari 16.4+.
There is no fallback to inline styles on an older browser. A fallback would put
the `'unsafe-inline'` requirement back without anyone noticing, so the library
throws on first use instead.

## There is no local-engine path

`@ezclassify/ui` accepts any Context adapter, and the one you can get is
`@ezclassify/rest-client`. The engine itself is not distributed as a library. It
runs inside an EzClassify deployment, which is what the client connects to, so
there is no package to install and no in-process alternative to write.

That is a product boundary, not a packaging accident. Scheme content in the
browser puts the rules in the client, where they can be read and edited. The
REST path keeps them on the server and sends back answers.

## Highlight components while you build

`@ezclassify/ui/devtools` outlines every region of a page EzClassify reads or
drives: components, bound markings, wholes and collections, views and
handbooks, ignored regions, and anything you tag `data-ezclassify-powered`
because your own code fills it from EzClassify data. Hidden inputs have no box,
so its legend lists them instead. It is a separate entry, so a production
bundle never carries it unless you import it.

```ts
import { createComponentLocator } from '@ezclassify/ui/devtools';

const locator = createComponentLocator();
document.body.append(locator.element);
// later: locator.destroy();
```

On a page with no build step, load the entry as a module and type
`ezclassify.devtools()` in the browser console. `ezclassify.devtools(false)`
turns it off.

## Key exports

| Export                                              | Purpose                                          |
| --------------------------------------------------- | ------------------------------------------------ |
| `EzClassifyUI`                                      | Main class; mounts all components on a container |
| `getDefaultStyles()` / `injectDefaultStyles()`      | CSS string / adopt a stylesheet                  |
| `EZ_CSS_VARIABLES`                                  | Raw CSS tokens for custom theming                |
| `THEMES` / `applyTheme`                             | Built-in visual themes                           |
| `defaultLocale` / `setLocale` / `resetLocale` / `t` | i18n support                                     |
| `buildCategoryColorMap`                             | Map each scheme category id to its color         |
| `StatusMark`                                        | Draw the status mark in your own chrome          |
| `ui.openHelper` / `closeHelper` / `focusControl`    | Act on a marking control from your own UI        |
| `ui.answerFinding`                                  | Answer a guide finding from your own UI          |

## Show the status mark in your own chrome

Every enhanced field carries the EzClassify status mark. `StatusMark` draws the
same glyph anywhere else on the page, such as an add-in pane header. It needs no
Context and no marking:

```ts
import { StatusMark } from '@ezclassify/ui';

const mark = new StatusMark();
mark.init(document.querySelector('#pane-header')!, { state: 'live' });

mark.update({ state: 'error', label: 'Checking stopped' });
```

`state` is `neutral` (muted), `live` (strong: the text color on a light theme,
gold on a dark one) or `error`. `count` shows a number beside the glyph and
`label` is the accessible name. The mark follows your light and dark themes and
forced colors the way a field's mark does. See
[`docs/attributes.md`](https://github.com/ezclassify/web/blob/main/libs/ui/docs/attributes.md#status-mark-outside-a-field-programmatic-no-attribute).

## Open a field's helper from your own UI

Each marking control has a helper: the tabbed panel that lists what EzClassify
fixed and what needs attention. A person opens it with the mark or
Ctrl+Shift+Enter (Cmd+Shift+Enter on Mac). A host can open it from its own UI
too, such as a button in a notice that names a field:

```ts
const ui = new EzClassifyUI(context);

openHelper.addEventListener('click', () => {
    ui.openHelper(titleInput, { returnFocus: openHelper });
});
```

Opening moves focus into the helper. Closing, by `ui.closeHelper(titleInput)`
or Escape, returns focus to `returnFocus`; without one it returns to the
element that was focused when the helper opened, or to the field's mark.
`ui.focusControl(titleInput)` puts focus in the field itself.

Each call returns a `ControlActionResult` and never throws or waits: `done`,
`not-mounted` (nothing is mounted on that element, or the runtime is
destroyed), `disabled`, or `unavailable` (the control is still loading or has
no helper). The React, Vue and Angular roots hand you the same runtime, so the
same calls work there.

## Whole-marking fields

Use `data-ezclassify-controller="marking"` on an `<input type="text">` whose
value is the whole marking. The controller registers its DOM `id` in the store;
standalone `tags` and `marked-input` controls register the same way. An input keeps its original
`id`, `name`, value, form submission and native events; EzClassify hides it and
owns an unnamed wrapping textarea. Current draft text remains available through
the original input even when invalid. On load, a fully recognized value that resolves to a valid result may normalize;
otherwise its exact text stays available with validation feedback. The visible editor is
`.marking-field-host` inside the original control's `.marking-field-wrap`.
Labels and `input.focus()` reach that editor. Destroying the enhancement restores
the original control with its current value.

A MarkedTextArea exposes each part through a stable store entry ID. Edit an
entry to update only its marking token; add/remove IDs through the store's
optional ordered-entry capability. Body prose stays with its source span, and
ambiguous parent updates preserve the text. See
[variable entries in a marked body](https://github.com/ezclassify/web/blob/main/libs/ui/docs/binding-model.md#variable-entries-in-a-marked-body)
for membership, removal, concurrency and custom-store behavior.

## Browse marking categories

The shared picker used by `marking`, `tags`, `marked-input` and `marked-textarea`
lists categories in the active format's declared order. Categories omitted from
that order follow in scheme order. Required choices appear in the Needs strip
without changing the browse order.

Categories with more than 12 choices show a **Browse** row with a count.
Checked choices remain visible. Select **Browse** or press Enter on that row
to open the category. Press Escape or choose **Show all** to return to the
overview. Typing in the overview searches across categories, including those
you haven't opened.

Use the small up/down arrows on each pinned category heading to jump to the
previous or next available category. Category names and eligibility come from the scheme.
The same controls are available in the phone sheet.

With suggestions open, **Option+Up/Down (⌥↑↓) on macOS**, or **Alt+Up/Down** on
Windows and Linux, jumps between categories. Focus stays in the marking field.
These shortcuts and the heading arrows leave the marking unchanged.

In Decision Flow, steps with more than 12 choices have a search field above
a scrollable list. Filter by name or label. Selected choices stay visible as
you type. Press Escape to clear the search.

## Rule errors

Editable controls summarize rule errors below the field and show them in the
branding button's **Needs attention** tab. The button turns red when there are
unresolved errors. **Quick fixes** in that tab lists any alternatives the
engine proposed in `ProcessResult.proposedFixes`. Each names the marking it
would write and the concepts it would keep, add, or remove. The action uses
the engine's own message, and alternatives with the same rendered marking
appear once. Each fix clears the errors it names in `resolves`. Other errors
can remain. Activating a fix submits its marking to the engine for judgment.

An error about something another control writes links there, such as "Go to
Reviewed By": a guided flow moves to that step, and a form of fields focuses
the field that writes it. An error the control showing it can answer itself
has no link.

**Auto-fixes** lists changes the engine already applied. The branding button
counts unresolved errors plus unseen automatic changes. Viewing Auto-fixes
acknowledges those changes. Unresolved errors stay in the count until the
marking passes the rule that raised them.

A whole with parts, the fields inside its `data-ezclassify-whole` container or
naming it with `data-ezclassify-part-of`, is judged against those parts. The
runtime sends the
parts' current markings to the engine as `parts` on every `process` call the
field makes, so a whole below its parts gets an error for what it is missing,
and every fix it is offered lands no lower than the parts need. When a part
changes, the field reads its value again. A whole with no marked parts sends no
`parts` at all. That field is the only place the coverage finding shows: the
runtime adds no notice or correction action of its own beside it. Nothing extra
goes in the markup: the structure that already feeds the whole's rollup is what
the runtime reads.

Engine warnings for the value (`ProcessResult.warnings`) follow the errors in
the warning color. A warning never makes the field invalid and never offers a
fix. A part whose whole is not a valid marking, for example, reads and commits
as usual and carries a warning that it could not be compared with the whole;
the warning clears once the whole is valid. If the engine raises instead of
answering, the field still mounts and shows the message where its errors go.

The marked fields report on each mark. MarkedInput lists its leading mark's
report under the field. In a MarkedTextArea each part reports on itself: a
part that breaks a rule or carries a warning is marked in the text and is a
button, whose tooltip gives the reason. Opening it shows the same report in the
editor's list: the broken rules, the warnings, then the ways to fix, and a fix
rewrites that part's mark and no other.

Read-only views report state and do not judge it. `banner` shows the marking,
or its empty state when there is nothing to render, and never a rule error.

## When a result is unverified

A field reads the text typed into it through your runtime. If that read cannot
be completed (the runtime is unreachable, times out, or answers with an error or
a body the client cannot read), the result the field shows has not been
verified for the current text. The field keeps the last result it has and does
not blank it. It also says so in its own message area: "This text could not be
checked. The result shown may be out of date." The note is announced politely
to screen readers, once per failure, and the result stays dimmed as not
current. It goes away when a check of the current text lands. There is nothing
to configure, and an unverified result is never shown as a checked one.
MarkingField, TagInput, MarkedInput and MarkedTextArea all behave this way and
use these words for any failed check, never the client's own error string.

A field bound to a page marking is also unverified while its value has not
reached the rest of the page: the field keeps what was entered, while the
banner, rollups and hidden fields still show the value from before. It says
"Your entry is kept, but it has not reached the rest of the page yet." The note
goes away when the page holds the field's value, or, for a MarkedTextArea with
several parts, when its own next send lands. MarkingField, TagInput,
CategorySelector, SingleSelect, CategoryChecklist and DecisionFlow send the
value again when the user leaves them, and changing it sends it too. MarkedInput
and MarkedTextArea send it again when a marking is confirmed in their editor.

Your page can follow it too. The field's host element carries the
presence-only attribute `data-ezclassify-unverified` while its result is
unverified, and dispatches a bubbling `ezclassify:unverified-change` event on
each change, with `detail.unverified` set to the new state. Destroying a field
that is unverified fires the event once more with `unverified: false`. Each
field reports on its own host, so two fields never share a state.

```ts
import type { UnverifiedChangeDetail } from '@ezclassify/ui';

const field = document.getElementById('summary')!;
field.addEventListener('ezclassify:unverified-change', (event) => {
    const { unverified } = (event as CustomEvent<UnverifiedChangeDetail>)
        .detail;
    submit.disabled = unverified;
});
```

`watchUnverified(id, listener)` follows one field by its DOM id, calling the
listener with the current state at once and then on each change, even for a
field enhanced later. It returns a function that stops following.
`isUnverified(id)` reads the state once.

## Native choice controls

Use `data-ezclassify-controller="select"` on an existing single-value
`<select>` to keep the element, its label, and its form identity. The runtime
populates its choices while mounted. The original options return when the
controller is destroyed. Existing text-input hosts and the cards mode remain
supported.

For an independent Category Selector or Category Checklist, put native
checkboxes with a shared `name` inside the controller's `<fieldset>` and set
`data-ezclassify-category` on the fieldset. Give each checkbox its concept ID
as its `value`. Checking a box changes the form value with or without
EzClassify. During enhancement the library uses the Runtime's choices and
reflects the selection in that same named group. Read the selected concept IDs
with `FormData.getAll(name)`. An existing fieldset can also use a named hidden
input for its rendered marking value. To let several category pickers edit
one marking, use `data-ezclassify-facet-of` and point them at that marking.
When a hidden marking is empty, enhancement starts from the native picker
selections. For a populated marking, native edits replace only their own
category. Use concept IDs as the values of native select options and checkboxes.

Put `data-ezclassify-controller="decisionflow"` on a text input or textarea
to guide the author through one scope. The original control keeps its name
and submitted value.

Add `data-ezclassify-decisionflow-combine` to each native field that should
share one flow. The fields must be in the same form, use the same marking
as their `data-ezclassify-bound-to` target, and each name a different
`data-ezclassify-scope`. The flow appears at the first field. The native
values initialize their scopes, and the runtime writes subsequent changes
back to both native fields and the hidden whole.

```html
<input id="whole" type="hidden" name="marking" data-ezclassify-marking />

<label for="sensitivity">Sensitivity level</label>
<input
    id="sensitivity"
    name="sensitivity"
    data-ezclassify-controller="decisionflow"
    data-ezclassify-decisionflow-combine
    data-ezclassify-scope="sensitivity"
    data-ezclassify-bound-to="whole" />

<label for="handling">Handling instructions</label>
<textarea
    id="handling"
    name="handling"
    data-ezclassify-controller="decisionflow"
    data-ezclassify-decisionflow-combine
    data-ezclassify-scope="handling"
    data-ezclassify-required-when="when-restricted"
    data-ezclassify-bound-to="whole"></textarea>
```

Use `data-ezclassify-required-when` to name a condition defined by the
scheme. Each name has one definition across the scheme. A scope selects
which facts a field edits. The condition reads the entire bound marking.

For example, suppose `when-restricted` checks whether the sensitivity level
is `RESTRICTED`. Selecting that level makes the handling textarea required.
Switching to `PUBLIC` makes it optional. Only the textarea gains the native
`required` attribute.

Omit `data-ezclassify-required-when` for ordinary marking validation. Use
HTML `required` for a field that is always mandatory. Pending, unknown and
unresolved conditions block native form validation.

Use the scope IDs from your marking language. A named hidden input can also
host a standalone flow when the form only needs the rendered marking.

## Theming

`applyTheme` returns a CSS rule scoped to `[data-theme="<name>"]`. Adopt it as a
stylesheet and set the attribute on the subtree it should style:

```ts
import { applyTheme, THEMES } from '@ezclassify/ui';

const sheet = new CSSStyleSheet();
sheet.replaceSync(applyTheme(THEMES.dark));
document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
document.body.dataset.theme = 'dark';
```

## CSS custom properties

Theme tokens and component layout properties are configurable via CSS variables. Inject the defaults and override what you need:

```ts
import { injectDefaultStyles } from '@ezclassify/ui';

injectDefaultStyles();
```

```css
.ez-root,
[data-ezclassify] {
    font-size: 0.875rem;
    --ez-border-radius: 0.25rem;
    --ez-color-success: #2e7d32;
    --ez-color-error: #c62828;
}
```

### Fit fields to a host form

Set ordinary typography on the form, and use theme variables for colors,
spacing, and borders. Style an original native control to adjust a single
field. Enhanced editors mirror that control's typography, padding, and border.

```css
.case-form {
    font-family: Georgia, serif;
    font-size: 1rem;
    --ez-color-background: #f6f7ff;
    --ez-color-primary: #41368a;
    --ez-color-primary-contrast: #fff;
    --ez-color-border-focus: #41368a;
    --ez-border-radius: 0.5rem;
}
```

Use `--ez-focus-ring-width` and `--ez-focus-ring-offset` to adjust the field
outline. Set `--ez-banner-background` and `--ez-banner-foreground` together to
override a standard marking banner's scheme colors. Over-boundary alerts
have their own `--ez-banner-over-boundary-bg` and
`--ez-banner-over-boundary-text` tokens.

### Category colors

MarkingField tokens and TagInput chips expose `data-category-id`,
`data-category-name`, and `data-concept-id` for styling. Match the category ID
when the display name might change. A selector on your form wrapper limits the
override to that form.

```css
.case-form [data-category-id='classification'] {
    --ez-category-accent: #5144a1;
    --ez-category-background: #eeeaff;
    --ez-category-text: #342775;
}
```

`--ez-category-accent` sets the MarkingField underline and the accent for
category choice buttons.
`--ez-category-background` and `--ez-category-text` set the TagInput chip
colors. Specify the chip colors together for readable contrast. Categories
with no override use their scheme colors when available. Other categories
derive a shared palette from `--ez-color-primary`, `--ez-color-text`, and
`--ez-color-background`. The same category uses a related underline and chip
fill, and both update when those theme tokens change. Browsers without relative
CSS colors use the stock palette. Category CSS affects display only. Runtime still supplies the marking, its rules, and whether
a concept was inferred.

### Fonts

Enhanced text uses the native field's typography. Pickers, buttons, and error
messages use the surrounding form's font. Secondary labels and actions scale
with the form's text size. The built-in themes leave font family and size to
the application.

Set `font-family` and `font-size` with ordinary CSS on the form or a native
field. A form size expressed in `rem` follows the user's browser font setting.
TagInput uses the same font and size for its chips and search text. Use
`--ez-tag-input-font-size` to adjust both. Touch devices keep a minimum of
16px for those labels to avoid zooming when the search field receives focus.

For an inline banner, set `data-ezclassify-banner-size="compact"` on the
banner host. Use `--ez-banner-font-size` to adjust its marking label.

## Adapter capabilities used by the UI

| UI behavior                            | Adapter capability                                                  |
| -------------------------------------- | ------------------------------------------------------------------- |
| Parse, validate, and fix marking edits | `process`, `validate`                                               |
| Store page/whole rollups               | `aggregateAssertions`                                               |
| Interactive choices                    | `suggest`, with optional `suggestForCategories` batching for facets |
| Output views                           | `render` and scheme format metadata                                 |
| Inline markings in MarkedTextArea      | `scan`                                                              |
| Guide controls and reference views     | Context guide adapter                                               |
| Access policy reference                | Context access adapter (`AccessHandbook`)                           |

The REST client supplies the remote Context adapter. Its complete API includes
operations beyond those the UI calls; see the
[REST client guide](https://github.com/ezclassify/sdk-js).
