# `data-ezclassify-*` attribute reference

Every `data-ezclassify-*` attribute the runtime reads or writes, in one table.
This is the source of truth for what an author may put in markup and what the
runtime stamps back. It applies to vanilla `@ezclassify/ui` and, identically, to
the React / Vue / Angular adapters. The adapters only wire lifecycle; the
attributes are the same DOM contract. After initialization, everything is
markup.

Conventions used below:

- **Owner**: the module that reads (or stamps) the attribute.
- **Audience**: `author` (you set it in markup) or `runtime` (the library
  stamps it; do not set it by hand).
- **Scope**: `host` (any element; the binding/behavior seam) or
  `prefixed` (a `data-ezclassify-<controller>-<option>` option harvested for a
  specific controller).

What wholes, parts, collections and views mean, and how a store holds them,
is specified in [`binding-model.md`](./binding-model.md); this file is the flat
attribute index that complements it.

---

## Host-level attributes

These live on any element. Carrying any one of them brings the element into the
scanner; ordinary page text is never read. Exactly one **view** attribute
(`bound-to` / `facet-of` / `source` / `aggregate`) may be present per element;
if more than one is set the scanner keeps the first in that order and warns.

The attributes split into five groups:

- **Markings.** `controller` names what a field holds; `marking` declares a
  marking with no controller.
- **Structure.** `whole`, `part-of`, `collection`, `member-of` and `ignore`
  place each marking in the tree. Most pages need only `whole`.
- **Views.** `bound-to`, `facet-of`, `source`, `aggregate` and `translate` show
  or edit a marking or a level. A view never contributes to a rollup.
- **Selection and presentation.** `context` and `scheme` choose what a marking
  is read against; the rest are presentation and opt-outs.
- **Developer tools.** `powered` marks content your own code fills from
  EzClassify data. The runtime does not read it; the devtools overlay shows it.

| Attribute                              | Owner                                             | Audience | Values                                                                                                                                                                                                                                                                                              | Default                       |
| -------------------------------------- | ------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `data-ezclassify-controller`           | `element-scanner`                                 | author   | one of: `tags`, `select`, `checklist`, `selector`, `banner`, `handbook`, `guidebook`, `access-handbook`, `crosswalk-handbook`, `guide-checklist`, `guide-findings`, `decisionflow`, `hidden`, `marked-textarea`, `marked-input`, `marking`, `text`, `equivalency`, `context-reference`              | (none)                        |
| `data-ezclassify-marking`              | `binding-model` / `ezclassify-ui`                 | author   | presence-only; a marking with no controller, whose DOM `id` is the marking id. A visible text input gets the validation helper, a hidden input holds the value as data, and any other element shows the rendered text. A native `<select>` with `facet-of` and `category` binds in place without it | (none)                        |
| `data-ezclassify-whole`                | `binding-model`                                   | author   | on a container: the marking id of the whole it holds. The host with that DOM id is the whole; every other marking host inside is a part of it                                                                                                                                                       | (none)                        |
| `data-ezclassify-part-of`              | `binding-model`                                   | author   | whole marking id, on a part that does not sit inside its whole's container. It always names a whole and the host always reads as a part                                                                                                                                                             | (none)                        |
| `data-ezclassify-collection`           | `binding-model` / `store`                         | author   | on a container: the collection id. The wholes and collections nested inside it are its members                                                                                                                                                                                                      | (none)                        |
| `data-ezclassify-member-of`            | `binding-model`                                   | author   | collection id, on a whole or collection that does not sit inside the collection it belongs to                                                                                                                                                                                                       | nearest enclosing collection  |
| `data-ezclassify-ignore`               | `binding-model` / `element-scanner`               | author   | presence-only; nothing inside the subtree is read. A marking host inside it is a host error                                                                                                                                                                                                         | (none)                        |
| `data-ezclassify-bound-to`             | `element-scanner`                                 | author   | marking id (view: two-way full-marking editor)                                                                                                                                                                                                                                                      | (none)                        |
| `data-ezclassify-facet-of`             | `element-scanner`                                 | author   | marking id (view: two-way category-scoped editor; use with `data-ezclassify-category`)                                                                                                                                                                                                              | (none)                        |
| `data-ezclassify-category`             | `element-scanner` / `component-factory`           | author   | category id                                                                                                                                                                                                                                                                                         | (none)                        |
| `data-ezclassify-source`               | `element-scanner`                                 | author   | marking id (view: one-way read)                                                                                                                                                                                                                                                                     | (none)                        |
| `data-ezclassify-aggregate`            | `element-scanner` / `forms/rollup`                | author   | empty (or `"true"`) for the page; a whole id for its parts; a collection id for its members. With no controller, a hidden input holds the value and any other element shows it as text                                                                                                              | (none)                        |
| `data-ezclassify-translate`            | `components/translated-view`                      | author   | crosswalk id; on a view, shows its value translated through that crosswalk. Empty when the Context holds exactly one crosswalk from its primary scheme                                                                                                                                              | (none)                        |
| `data-ezclassify-context`              | `context-binding`                                 | author   | Context key from the `contexts` map given at initialization. Needed only with several Contexts. A marking host inherits it from the nearest ancestor that sets one; a level view filters by its own attribute only                                                                                  | the only Context              |
| `data-ezclassify-scheme`               | `context-binding` / `component-factory`           | author   | the Context-local scheme selector: a marking host marks in that scheme of its Context, in its own bucket. Inherited from the nearest ancestor that sets it. A selector the Context does not hold is a host error                                                                                    | the Context's primary scheme  |
| `data-ezclassify-format`               | `format-resolver` / `component-factory`           | author   | render-format id; honored on a plain enhanced input and on any controller host. Read from the element itself, never inherited from an ancestor                                                                                                                                                      | context default render format |
| `data-ezclassify-role`                 | `binding-model`                                   | author   | `part`, on any marking host that holds a part with no whole on the page. The host reads in the part role and feeds no level; views read it like any other marking. Every other role comes from structure                                                                                            | (none)                        |
| `data-ezclassify-scope`                | `element-scanner` / `component-factory`           | author   | space-separated scope ids, like `class` (no keyword for every scope). See [Listing scopes](#listing-scopes) for what each kind of component does with the list. A facet takes its scope from its category's declared scope instead. It never removes a field from a rollup                          | the scheme's default scope    |
| `data-ezclassify-show-when-parent-has` | `forms/rollup`                                    | author   | `parentId:CONCEPT1,CONCEPT2`; element is shown only when the parent holds one of the listed concepts                                                                                                                                                                                                | (none)                        |
| `data-ezclassify-hide-when-parent-has` | `forms/rollup`                                    | author   | `parentId:CONCEPT1,CONCEPT2`; element is hidden when the parent holds one of the listed concepts                                                                                                                                                                                                    | (none)                        |
| `data-ezclassify-error-target`         | `components/ezclassify-text`                      | author   | id of the element that should display this field's error                                                                                                                                                                                                                                            | (none)                        |
| `data-ezclassify-no-rollup`            | `store` / `forms/rollup`                          | author   | presence-only; a live control that is not content, such as a filter picker. It is processed and validated but feeds no rollup. A host error on a part or on a whole with parts                                                                                                                      | (none)                        |
| `data-ezclassify-no-tooltips`          | `component-factory` / `components/component-base` | author   | presence-only; disables concept/detail hover tooltips for the host and its subtree (closest-ancestor semantics)                                                                                                                                                                                     | tooltips enabled              |
| `data-ezclassify-powered`              | `devtools/component-locator`                      | author   | presence-only; content your own code fills from EzClassify data, so the devtools overlay can show it. On a container it covers the subtree with one outline. The library never sets it                                                                                                              | (none)                        |

Presence attributes read `"true"` as present and `"false"` as absent, so a
framework that writes booleans as strings works unchanged.

### Listing scopes

`data-ezclassify-scope` holds a list of scope ids, separated by spaces the way
`class` holds class names. A host lists the scopes it means; there is no
keyword for all of them. The scheme decides the order: listed scopes are taken
in the order the scheme declares them, and each scope's categories in category
order, whatever order the attribute lists them in.

A component writes and shows the facts of its scopes only. With no scope listed
that is the scheme's default scope, with one it is that scope, and with several
it is all of them together. A field never writes another scope's facts: a
TagInput draws no chip for them, and removing a value or clearing a field leaves
them in the shared marking for the controls that write them.

| Component                                                                             | With one scope                 | With several                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pickers (`selector`, `select`, `checklist`, `tags`)                                   | offers that scope's categories | offers the categories of every listed scope, scope by scope. When they fall in more than one scope, `selector` groups them under each scope's label and the `tags` list names the scope beside each category. `select` takes the first single-choice category, and a `checklist` keeps the one category it names                                                                             |
| Text fields (`marking`)                                                               | writes that scope              | writes every listed scope as one string, in the format the host names or else the first scope's default output, when that format writes the categories of every listed scope. When it does not, the field is refused at init with an error naming the scopes and the format, and is left unenhanced                                                                                          |
| Embedded marks (`marked-input`, `marked-textarea`, and the inline editor behind them) | writes that scope              | writes every listed scope as one mark, under the same rule as a text field: the format the host names, or the first scope's default part output, has to write every listed scope, or the field is refused at init and left unenhanced                                                                                                                                                        |
| `decisionflow`                                                                        | walks that scope               | walks every listed scope, labels each step with its scope, groups the summary by scope and ends with each scope in its own output                                                                                                                                                                                                                                                            |
| `banner`, `text`                                                                      | shows what that scope writes   | shows what the listed scopes write as one string, under the same rule as a text field: the format the host names, or the first scope's default output, has to write every listed scope, or the view is refused at init. A banner showing several buckets writes each bucket that way, and says its value may be incomplete when a bucket holds facts its scheme cannot write in those scopes |

A field that lists several scopes is judged as the whole marking. Every
component that publishes a marking whose facts reach past the scheme's default
scope, or that lists a scope other than the default, publishes the facts
themselves, so a fact its text does not write is never lost from the store. A
field that reads its text back keeps the store's facts of every scope it does
not list.

A field writes only the scopes it lists, so a format the host names that writes
the surface of another scope, or a category of no listed scope, is refused at
init. A text field on a one-line `<input>` is refused at init as well when its
format can write a marking on more than one line; mount it on a `<textarea>`.

Whether one format writes several scopes is the scheme's to say, through the
coverage it reports for that format. A format writes the categories of its own
surface, so a scheme that writes two scopes on one line declares the categories
that line carries in both scopes. A scheme that writes two scopes in separate
places, such as a label line and a block beneath it, keeps them in two fields.

A `marked-input` holds one line. When the format it writes in puts a marking on
more than one line, such as a block of labeled fields, the input keeps the text
it has and reports that it cannot hold the marking, rather than running the
lines together into text that would read back as a different marking.

### Seeing them on a page

The "Highlight components" overlay outlines everything on a page these
attributes describe, one color per group, and lists hidden inputs it cannot
outline. It ships from its own entry so it never reaches a production bundle
unless you import it:

```ts
import { createComponentLocator } from '@ezclassify/ui/devtools';

document.body.append(createComponentLocator().element);
```

Loading that entry also defines `ezclassify.devtools()`, so on a page with no
build step you can turn the highlights on from the browser console and off
again with `ezclassify.devtools(false)`.

### Where a marking sits

| Where the marking host sits                            | It reads as                               |
| ------------------------------------------------------ | ----------------------------------------- |
| Inside a `whole` container, other than the named whole | a part of that whole                      |
| Anywhere, with `part-of`                               | a part of the named whole                 |
| Inside a collection, outside any `whole` container     | a whole, member of the nearest collection |
| In neither                                             | a whole, member of the page               |

The instance root is the page. A nested library instance (a framework island)
is a member of the nearest collection around it.

A field that names no `data-ezclassify-format` and lists no scope writes the
context default, except a field that shows a part: a part itself, or a view
bound to a part or a facet of one. That field writes the scheme's part default,
the format the store writes the part in. A field that lists scopes writes the
default output of the first of them for its role instead (see "Listing
scopes" above).

### Host errors

Where markup contradicts itself, the runtime refuses it instead of guessing.
The element stays unenhanced, an `ezclassify:host-error` event bubbles from it
with a `code` and a `message`, and every level above it is flagged incomplete,
from the collection it sits in and the whole that encloses it up to the page:
an unread marking is never treated as an absent one. Markup refused for what it
names elsewhere (a missing whole or collection, a whole of another Context, an
id another host holds) is read again when that element arrives, leaves or is
renamed. The cases:

- a marking host or a view inside an `ignore` subtree;
- a `whole` container with no value, naming no host, or inside another `whole`
  container;
- a collection with no value, inside a `whole` container, or on a marking host;
- a `part-of` that names no element, names something other than a whole,
  disagrees with its
  enclosing `whole` container, crosses Contexts or schemes, or sits on an
  element that holds no marking;
- a `member-of` that names no collection, sits on a part, or names its own
  collection or one inside it;
- `no-rollup` on a part or on a whole with parts;
- `data-ezclassify-marking` together with a view attribute;
- a nested library instance inside a `whole` container;
- `role="part"` on the whole its container names, on a member of a collection,
  or on a `marked-textarea`, whose parts are parts;
- a marking host that resolves no Context, or selects a scheme its Context
  does not hold, and one marking id on two marking hosts;
- a `translate` view on a form control or a controller host, or with no
  crosswalk to translate through;
- a controller-less `aggregate` output that does not name its bucket when its
  level has several (see below);
- a `guide-checklist` with a `selected` that is not a list of selectable rules
  in its guides (`guide-selection-refused`), or an `editor` or `result` naming
  no such element (`guide-target-missing`). See
  [Declaring a guide checklist](#declaring-a-guide-checklist);
- a `guide-findings` with no resolvable Context (`guide-context-missing`), a
  `text` naming no element (`guide-target-missing`), an `actor-id` or
  `actor-name` that is missing or too long (`guide-actor-refused`), a
  `document-date` that is not a calendar date (`guide-date-refused`),
  `decisions` that are not a list of answers (`guide-decisions-refused`), or a
  `held` that is not a list of scopes (`guide-held-refused`). See
  [Declaring guide findings](#declaring-guide-findings).

### Rollup outputs and buckets

A rollup is kept per bucket: one Context key and one scheme selector. Buckets
never merge. A `banner` on a level needs no Context around it. It shows every
non-empty bucket, and every
bucket missing a marking as not read, each labeled whenever the level can hold
more than one, unless its own `context` or `scheme` attribute picks one. A controller-less
output holds one value, so when the instance has several Contexts, or the
Context several schemes, the output names its bucket with its own `context` and
`scheme` attributes.

Each change to a level fires `ezclassify:rollup` on the level's element (the
instance root for the page, a collection's container, a whole's host).
`detail.level` names the level, `null` for the page, and `detail.buckets` lists
each bucket that holds a marking or misses one as
`{ context, scheme, rendered, assertions, stale }`. `context` and `scheme` are
`null` for the only Context and for a Context's primary scheme.

## Runtime-stamped attributes (do not author)

The runtime writes these onto the DOM as it mounts components. Authors read them
in tests and CSS but must not set them by hand.

| Attribute                    | Owner                               | Audience | Values                                                                                                                                                                           | Status   |
| ---------------------------- | ----------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `data-ezclassify-mount`      | `component-factory`                 | runtime  | the controller name on a sibling mount. Pickers render inside it; text editors use their own wrappers. In-place views have no sibling mount (see binding model §3.2).            | internal |
| `data-ezclassify-mount-root` | `ezclassify-ui` / `element-scanner` | runtime  | the instance id stamped on each `EzClassifyUI` root; the cross-instance ownership boundary.                                                                                      | internal |
| `data-ezclassify-error`      | `forms/rollup` / `forms/styles`     | runtime  | presence-only; stamped on a field without a component that failed the rollup's check, styled by the default stylesheet. A component shows the failure in its own errors instead. | internal |
| `data-ezclassify-invalid`    | `ezclassify-ui`                     | runtime  | presence-only; stamped on a mount container whose value is invalid, and on a hidden marking host whose marking could not be written.                                             | internal |
| `data-ezclassify-for`        | `coverage-action`                   | runtime  | the id of the whole a `.ez-coverage-action` control acts on; stamped on that control, which sits beside the whole's field.                                                       | internal |

### Reading a field's state from the page (public)

The runtime stamps this on a field's host element for the page to read. Unlike
the attributes above it is part of the supported surface: read it in CSS or
script, never set it by hand.

| Attribute                    | Audience | Values                                                                                                                                                                                                                                                                                                                               |
| ---------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `data-ezclassify-unverified` | page     | presence-only; stamped on a field's host element while what it shows cannot be trusted as the page's value: the last check of its text could not be completed (the runtime was unreachable, timed out or answered badly), or the page does not hold the value it holds. Cleared when neither holds, and when the field is destroyed. |

Each change fires `ezclassify:unverified-change` on the host, bubbling, with
`detail: { unverified: boolean }`; destroying an unverified field fires it once
with `unverified: false`. Each field reports it on its own host, for two
reasons. MarkingField, TagInput, MarkedInput and MarkedTextArea carry it while
the check of their text could not be completed. Every field bound to a page
marking carries it while the page does not hold the value it holds: those four
and CategorySelector, SingleSelect, CategoryChecklist and DecisionFlow. It
clears when neither holds.

### Enhancement status mark (runtime element, not an attribute)

Each enhanced input and textarea carries one `.ez-status-mark` element inside
its wrapper. MarkingField, TagInput, MarkedInput and MarkedTextArea place it in
their `.ez-field-chrome` row inside the field's trailing edge, ahead of the
clear button. Click the branding button or press Ctrl+Shift+Enter
(Cmd+Shift+Enter on Mac) to open Corrections and Favorites. Hover shows the
shortcut hint. The row stays put at
rest and while the field is focused; a text area pins it to its first line.
The field's text keeps clear of it: the row publishes how far it reaches into
the field as `--ez-field-chrome-inline-size` on the field's wrapper, and the
text layers reserve that much trailing padding. The mark is the
3-bar-plus-sparkle brand glyph, always drawn in one color like the logo, and
cycles through three
states as fixes arrive and get noticed: `.ez-status-mark--quiet` (the
default: nothing applied yet, whole glyph muted), `.ez-status-mark--unseen`
(a marking rule changed the marking and the user hasn't been shown what yet:
the whole mark turns strong and the number
of changes stands before the icon in `.ez-status-mark__count`, so the icon
keeps its place when it goes), and
`.ez-status-mark--seen` (the changes have actually been presented: the number
goes but the strong mark stays). Editable controls present them in Corrections;
passive marks can preview them by hover or focus. A fourth state,
`.ez-status-mark--error`, overrides the other three while the field could not
check all of its text, as when a MarkedTextArea's scan stops before the end of
the body: the whole mark takes the error color and the popover and label lead with
the reason. Click an editable control's mark, press Enter or Space on it, or use
the field shortcut to open its tools. Hover shows the shortcut title; Down
never opens the menu. On a passive non-quiet mark, hover or focus previews the
changes. The change list shows each change EzClassify made once,
however many rules made it: "Added ... to
...", "Removed ... from ..." or "Replaced ... with ... in ...", naming the value
and its category by their labels, with the rule that made it under it. A change
that adds or removes nothing keeps the engine's own words for it. While the
marking can go back to what it was before the author's last edit, the list ends
with an "Undo last edit" button. A MarkedTextArea's list puts each marking's
changes under the marking as its text writes it, when more than one has
changes. It lists only what the field's scopes write or
what it changed, and only changes to what the marking writes: a fact a rule
derived that the marking does not write, such as a member collapsed into its
group's written name or a default no output prints, is not a change, so a
result whose only changes are such facts leaves the mark quiet. A value a rule
added that the marking writes is listed, whether or not the author wrote it. The tools align with the field's leading edge and choose above or below when
opened; their side stays fixed as content changes. Style hooks:
`--ez-status-mark-color` for the quiet, muted glyph,
`--ez-status-mark-strong-color` for the glyph of a mark with a message (any
state but quiet; the field's text color on a light palette, gold on a dark
one), `--ez-color-primary` for focus and active-tab indicators, and
`--ez-color-error` for the entire error glyph. The sparkle always shares the
glyph's color. `data-ezclassify-no-tooltips` silences passive explanations;
editable marking tools and error reports remain available. The mark itself is
state display and cannot be disabled.

### Status mark outside a field (programmatic, no attribute)

A host that shows the mark in its own chrome, such as an add-in pane header,
draws it with `StatusMark`. It needs no Context and no marking, and it takes no
`data-ezclassify-*` attribute. The mark is the same glyph and stylesheet a field
carries, so it follows the same light and dark themes, the same
`--ez-status-mark-color`, `--ez-status-mark-strong-color` and `--ez-color-error`
tokens, and the system palette under forced colors.

```ts
import { StatusMark } from '@ezclassify/ui';

const mark = new StatusMark();
mark.init(header, { state: 'live', count: 2, label: 'Findings' });
mark.update({ state: 'error', label: 'Checking stopped' });
mark.destroy();
```

| Property | Values                        | Shows                                                                       |
| -------- | ----------------------------- | --------------------------------------------------------------------------- |
| `state`  | `neutral` (default)           | The muted glyph, nothing to report                                          |
|          | `live`                        | The strong glyph: the theme's text color on a light palette, gold on a dark |
|          | `error`                       | The whole glyph in the error color                                          |
| `count`  | positive integer              | The number beside the glyph, in any state                                   |
| `label`  | string (default `EzClassify`) | The accessible name; a count is read after it                               |

`update` replaces the description whole, so a property left out returns to its
default. The glyph is one cap height tall, so it scales with the font size of
its host. The mark is an image, not a control: it takes no focus and opens
nothing. `init` and `update` throw on a state that is not listed or a count that
is not a non-negative integer.

### Opening a field's helper from the page (programmatic, no attribute)

The helper the mark opens, which holds the auto-fixes, favorites and what needs
attention, can be opened by a host's own button. There is no attribute for it:
the host holds the `EzClassifyUI` runtime and names the field's element.

```ts
openHelper.addEventListener('click', () => {
    ui.openHelper(titleInput, { returnFocus: openHelper });
});
```

| Call                             | Does                                     |
| -------------------------------- | ---------------------------------------- |
| `ui.openHelper(field, options?)` | Opens the helper and moves focus into it |
| `ui.closeHelper(field)`          | Closes it and returns focus              |
| `ui.focusControl(field)`         | Puts focus in the field's editable part  |

`options.returnFocus` is where focus goes when the helper closes. Without it,
focus returns to the element that was focused outside the field when the helper
opened, or to the field's mark. The mark's press and the keyboard shortcut run
the same open and close, so every way in behaves alike. Escape closes the
helper and returns focus the same way.

Each call returns `done`, `not-mounted`, `disabled` or `unavailable`, and never
throws or waits. `done` also answers a call that finds the helper already in the
state asked for. Accepting a fix and clearing stay inside the helper and the
field, where the person decides them; a host opens the helper and the person
chooses.

### Incomplete readings (runtime elements, not attributes)

When a MarkedTextArea's scan stops before the end of its text, or fails, the
field says so in words as well as on its status mark. A
`.marked-textarea-scan-notice` element in the field's mount container shows
`⚠` (`.marked-textarea-scan-notice__icon`, hidden from assistive technology)
and the `mark.scanIncomplete` message (`.marked-textarea-scan-notice__text`).
The textarea is described by it (`aria-describedby`) while it shows, and a
polite live region announces the message once when it appears. The notice is
`hidden` otherwise.

A banner showing a rollup the store flags `stale`, or a marking bound to a
first part no scan has read, gains `.status-banner--incomplete` and a
`.status-banner-incomplete` line with `⚠`
(`.status-banner-incomplete__icon`) and the `rollup.incomplete` message, which
its accessible name also carries. An `aggregate` output the host placed
carries the same message as its custom validity, with `aria-invalid="true"`,
while its level's rollup may be incomplete. A hidden input is barred from
constraint validation, so it does not block a submit; the textarea's own
validity does. Both messages are locale keys and follow `setLocale`.

## Prefixed controller options

Each controller harvests `data-ezclassify-<controller>-<option>` attributes off
its host into an options bag (see `element-scanner.harvestControllerOptions` and
`component-factory.parseComponentOptions`). Parsed `show-*` flags are enabled by their presence, including a value of
`"false"`. Other flags and options follow their table entries. JSON options must be valid JSON. Unknown suffixes pass through
verbatim and have no effect unless the controller reads them.

| Attribute                                         | Controller           | Audience | Values                                                                                                                            | Default                            |
| ------------------------------------------------- | -------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `data-ezclassify-tags-color-coding`               | `tags`               | author   | `"false"` opts out; any other value (or absence) keeps color coding on                                                            | on                                 |
| `data-ezclassify-tags-show-preview`               | `tags`               | author   | presence-only; render a live rendered-string preview                                                                              | off                                |
| `data-ezclassify-select-mode`                     | `select`             | author   | `"dropdown"` or `"cards"`                                                                                                         | `dropdown`                         |
| `data-ezclassify-select-color-map`                | `select`             | author   | JSON color map                                                                                                                    | (none)                             |
| `data-ezclassify-checklist-parent-concept`        | `checklist`          | author   | concept id; list only the category's concepts under this parent                                                                   | every concept in the category      |
| `data-ezclassify-checklist-show-preview`          | `checklist`          | author   | presence-only; render a live preview                                                                                              | off                                |
| `data-ezclassify-selector-category-groups`        | `selector`           | author   | JSON array of category groups                                                                                                     | (none)                             |
| `data-ezclassify-selector-show-codes`             | `selector`           | author   | presence-only; show concept codes alongside labels                                                                                | off                                |
| `data-ezclassify-banner-affix`                    | `banner`             | author   | `top` or `bottom`; fixed viewport edge                                                                                            | (none)                             |
| `data-ezclassify-banner-boundary`                 | `banner`             | author   | boundary the current marking is measured against; the banner reads the marking it shows as a whole against this one boundary only | (none)                             |
| `data-ezclassify-banner-show-current-data`        | `banner`             | author   | presence-only; show the current-data line                                                                                         | on when boundary or affix is set   |
| `data-ezclassify-banner-current-label`            | `banner`             | author   | label for the current-data line                                                                                                   | scheme vocabulary                  |
| `data-ezclassify-banner-boundary-label`           | `banner`             | author   | label for the boundary line                                                                                                       | scheme vocabulary                  |
| `data-ezclassify-decisionflow-categories`         | `decisionflow`       | author   | JSON array, or comma or space list, of category ids to walk, on the flow's host                                                   | every category of the named scopes |
| `data-ezclassify-decisionflow-combine`            | `decisionflow`       | author   | presence-only; combine native fields in the same form that bind to one marking and declare different scopes                       | off                                |
| `data-ezclassify-equivalency-equivalencies`       | `equivalency`        | author   | JSON array of `{ source, target }` equivalency entries                                                                            | (none)                             |
| `data-ezclassify-equivalency-source-label`        | `equivalency`        | author   | header label for the source column                                                                                                | (none)                             |
| `data-ezclassify-equivalency-target-label`        | `equivalency`        | author   | header label for the target column                                                                                                | (none)                             |
| `data-ezclassify-crosswalk-handbook-crosswalk-id` | `crosswalk-handbook` | author   | crosswalk id; which of the Context's crosswalks to show. Needed only when the Context holds several                               | the Context's only crosswalk       |
| `data-ezclassify-guide-checklist-selected`        | `guide-checklist`    | author   | JSON array of `{ guideId, ruleId }`; the rules selected when the checklist opens                                                  | none selected                      |
| `data-ezclassify-guide-checklist-editor`          | `guide-checklist`    | author   | empty or `"true"` for a built-in textarea; else the id of a `<textarea>` on the page; `"false"` for none                          | no text analysis                   |
| `data-ezclassify-guide-checklist-result`          | `guide-checklist`    | author   | id of the element that shows the computed marking and its breakdown                                                               | the checklist panel                |
| `data-ezclassify-guide-checklist-show-rationale`  | `guide-checklist`    | author   | empty or `"true"` shows each rule's remarks under it; `"false"` hides them                                                        | hidden                             |
| `data-ezclassify-guide-findings-text`             | `guide-findings`     | author   | id of the element holding the document; a form control's value or any other element's text. Audited again after typing pauses     | (required)                         |
| `data-ezclassify-guide-findings-actor-id`         | `guide-findings`     | author   | the identifier your application knows the person applying guidance by; recorded with each answer                                  | (required)                         |
| `data-ezclassify-guide-findings-actor-name`       | `guide-findings`     | author   | the person's name, and position where you have it; recorded with each answer                                                      | (required)                         |
| `data-ezclassify-guide-findings-document-date`    | `guide-findings`     | author   | the document's date, `YYYY-MM-DD`, which a duration in years counts from                                                          | none sent                          |
| `data-ezclassify-guide-findings-decisions`        | `guide-findings`     | author   | JSON array of the answers to open with: the `stored` answers reported by `ezclassify:guide-decisions`                             | none answered                      |
| `data-ezclassify-guide-findings-held`             | `guide-findings`     | author   | JSON array of `{ scopeId, text }`, the scopes you keep outside the text, each once; sent with every audit and decision            | none held                          |
| `data-ezclassify-guide-findings-show-rationale`   | `guide-findings`     | author   | `"false"` hides each rule's remarks on its card                                                                                   | shown                              |

> Shared options harvested off the host (not under the controller prefix):
> `data-ezclassify-format`, `data-ezclassify-scope`, `data-ezclassify-scheme`
> and `data-ezclassify-category` are read once on the host, and no controller
> has a prefixed copy of them; see `component-factory.parseComponentOptions`.

### Declaring a guide checklist

A guide checklist can open on a selection and show its parts anywhere on the
page, with no code:

```html
<label for="notes">Text to analyze</label>
<textarea id="notes">The server at 10.42.0.1 is in Building 7.</textarea>

<div
    data-ezclassify-controller="guide-checklist"
    data-ezclassify-guide-checklist-editor="notes"
    data-ezclassify-guide-checklist-result="marking"
    data-ezclassify-guide-checklist-selected='[{"guideId":"data-guide","ruleId":"ip-address"}]'></div>

<div id="marking"></div>
```

`editor` names your own `<textarea>`. Its text, label and styling stay yours, so
the starting text is whatever you wrote in it, and the checklist adds an Analyze
Text button right after it. `result` fills the named element with the computed
marking, the rules behind it, and the notice that appears when the marking
cannot be computed. Both elements have to exist when the checklist opens.

Every selection names its guide, and has to be a rule a reviewer could check.
When the checklist opens on a selection it fires `ezclassify:guide-change` with
the evaluation, so a page showing the marking elsewhere starts out correct.

These options are read once. Anything the checklist cannot honor refuses the
whole checklist: it shows that it is unavailable, evaluates nothing, and fires
`ezclassify:host-error`.

### Declaring guide findings

Guide findings shows each place in a document where a guide's rule may apply,
with the guide's own text and the rule's words, and asks the author whether it
applies. It reads the text, asks the Context's runtime for the matches, and
never changes your document.

```html
<textarea id="notes">The server at 10.42.0.1 is in Building 7.</textarea>

<div
    data-ezclassify-controller="guide-findings"
    data-ezclassify-guide-findings-text="notes"
    data-ezclassify-guide-findings-actor-id="jsmith"
    data-ezclassify-guide-findings-actor-name="J. Smith"></div>
```

Each match is a card with two equal answers, "It applies" and "It does not apply".
Neither is chosen for the author. "It applies" shows a preview from the audit
with the answer applied, and nothing is kept until the author confirms it. The
preview states what the guidance requires of the part the match is in and of
the whole, as "Requires at least" a marking. When the guidance states nothing on
a marking's own text, the preview says it requires nothing of that marking.
Then it says what the runtime's write set does, scope by scope:

- When the set is writable and has edits, each scope it writes is listed with
  its label and "Will read" the edit's text, shown exactly as the runtime gave
  it.
- When the set is writable and has no edits, the preview says nothing changes.
- When every edit writes a record surface the audit lists, the preview says the
  source is added to the record and no marking changes, then lists those
  surfaces. This is what citing a covered match does.
- When the set is not writable, the preview says nothing is written and lists
  each refused scope with the runtime's reasons, shown as it gives them, such
  as a scope the document has no place for. A message already shown for one
  scope is not printed again.

A scope is labeled from the scope ids the audit gives: the whole, the part the
match is in, another part, a record surface by its own label, or elsewhere in
the document. The card answered last says the same of the current audit's
write set once the answer is given. When a set is not writable and no answered
card says so, the panel lists the refused scopes under "Needs your review". An
optional note travels with the answer. When the guide computes a rule from the
answers the author confirmed, the rule is applied for them and shown with what
it adds. It asks nothing.

The component says what was checked. It reports how many matches are
unanswered and states plainly what it does not know:

- When the runtime cannot be reached, the panel says "Not checked", keeps the
  last matches on screen marked as not current, and offers "Check again".
- When the runtime answers that it kept no record of an answer, the card says
  "Not recorded".
- When the runtime does not answer a decision at all (a timeout, a dropped
  connection or an unreadable reply), the card says "Not confirmed": the answer
  stands in the panel and may or may not have been recorded.
- When the runtime reports that the text changed under an answer, nothing is
  kept, the match is checked again and asked as changed text.

Every request to the runtime is abandoned after 10 seconds and a late reply is
dropped. An unreachable runtime never blocks the author's work. Answers for
matches the document no longer holds are dropped after each completed check and
reported in `ezclassify:guide-decisions`.

`ezclassify:guide-decisions` reports every answer twice. `decisions` holds the
determinations, exactly what the runtime accepts: send these to the runtime,
for example as the `guideDeterminations` of a document audit. `stored` holds the
same answers with `recorded`: `true` when the runtime recorded it, `false` when
the runtime answered that it kept no record, and `null` when the runtime did
not answer. Keep `stored` and hand it back in the `decisions` option, so a
reopened panel shows the same "Not recorded" or "Not confirmed" line under the
answer. Never send `stored` to the runtime, which rejects the unknown field.
`getDecisions()` and `getStoredDecisions()` return the same two lists. A
`recorded` that is not `true`, `false` or `null` refuses the `decisions`
option; an answer without one shows no line.

`held` names the scopes you keep outside the text, such as a field holding the
whole or a record kept as fields: `scopeId` is the scope (`document` for the
whole, or a surface's scope id) and `text` is what it holds now, empty when it
holds nothing. The panel sends them as `held` with every audit and decision, and
the runtime reads each as it would in the text. Set the attribute again whenever
one changes: the panel audits again after the same pause as typing, and a
preview made before the change is not confirmed. A value it cannot read is
reported as `guide-held-refused`, and the panel says "Not checked" and sends
nothing until the attribute holds one it can read.

`actor-id` and `actor-name` may not be blank or hold control characters; the
component refuses them with `guide-actor-refused`. A note holds at most 1000
characters, a limit of this component.

Unlike the checklist, which is a reference list, this panel asks a question, so
each card shows the rule's remarks unless you set `show-rationale` to `"false"`.
The guide checklist shows them only when you set `show-rationale`.

Guide text, rule text and the passage are rendered as text, never as markup.

Only the matches the runtime reports as not covered are asked, and only those
count as unanswered. A match the author's marking already covers is shown in its
own collapsed list, with one action, "Cite as source", that sends an accepted
answer. The panel's status line follows what the runtime reports: no guide
applies, the guidance could not be compared, not every match is shown, no match
was found, or the count of matches still to answer.

Events, on the host, bubbling and composed:

| Event                          | `detail`                                                                                                      |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `ezclassify:guide-decision`    | `{ determination, recorded, record?, scopeId, writes, report }` for every answer given                        |
| `ezclassify:guide-decisions`   | `{ decisions, stored }`, every answer so far; send `decisions` to the runtime, keep `stored` and pass it back |
| `ezclassify:guide-compilation` | `{ computedRules, writes, report }` whenever what to write changes                                            |

`recorded` is true when the runtime wrote and synced its record of the answer,
false when it answered that it kept none, and null when it did not answer and
the record may or may not exist. `report` on `ezclassify:guide-decision` is
null when the runtime gave no audit for the answer and no preview had produced
one, and when the text changed while the answer was in flight. `writes` is then
null as well.

### What to write

The runtime decides what can be written safely and the host applies it. The
component writes nothing into the document, and nothing here asks the host to
read, combine, compare or judge a marking.

`writes` is `report.guideAssessment.writes`, the write set for every accepted
answer together. It is null when no finding is accepted.

- When `writes.writable` is true, apply every edit in `writes.edits`. An edit
  names the `scopeId` it writes, the `target` byte range of the submitted text
  it replaces (UTF-8 bytes; `start` equal to `end` inserts), the `replaces` text
  found there, and the `text` to put in its place exactly as given. A `target`
  of null writes a scope you submitted in `held`: its `replaces` is the text
  you held, and its `assertions` are the facts `text` states, for a host that
  keeps the scope as fields. A writable set with no edits needs nothing written.
- When `writes.writable` is false, apply no edit. `writes.refused` lists each
  scope that could not be written safely with the runtime's `errors`.
- Before applying, check that the document still holds each edit's `replaces`
  at its `target`. If it does not, the set is stale: write nothing and apply the
  next set instead. `applyGuideWrites(text, writes, held?)`, exported from
  `@ezclassify/ui`, does this for a document held as one string: it returns the
  new text and, in `elsewhere`, the edits for held scopes, or says the set is
  `stale` or `not-writable`. Given the scopes you hold now as `held`, it also
  reports `stale` when you no longer hold a held edit's scope or hold other
  text there than its `replaces`.
- Keep a record of each edit you applied against your own handle for the place
  you wrote, such as the paragraph or field, never against a scope id or an
  offset: what it held before and what you wrote. When a later set no longer
  writes a place you wrote, restore what it held before, and only where it
  still holds exactly what you wrote. Never touch the author's own edits.

`ezclassify:guide-compilation` fires once for each audit whose write set or
computed rules differ from the last ones reported, or that was taken of a
different document, whatever changed it: an answer confirmed, changed or
dropped because its passage was edited away, computed rules changing, or the
text changing. Apply each one it delivers; a set is tied to the document it was
computed for. It does not fire on mount when nothing is determined. `writes` and
`report` are null, with an empty `computedRules`, when nothing is determined any
more. `ezclassify:guide-decision` carries the write set of the audit the answer
led to, with the `scopeId` of the unit the match is in.

`determinedRequiredWhole.rendered` is the minimum the guidance requires, which
the panel shows as "Requires at least". It is not the text to write.

### Answering from your own control

`ui.answerFinding(panel, findingId, decision, note?)` gives an answer from
outside the panel mounted on `panel`, for example from an inline control beside
the text a match was found in. It takes the same path as the card's buttons: the
runtime records the answer, the panel shows it, and the three events report it.
It has no attribute, waits as long as any other request to the runtime and never
throws. It resolves to:

| Result            | Meaning                                                                         |
| ----------------- | ------------------------------------------------------------------------------- |
| `done`            | the answer was given and is held here, whether or not the runtime recorded it   |
| `unknown-finding` | the finding is not among the current matches, or the runtime no longer holds it |
| `refused`         | the answer is not accepted, such as a note over 1000 characters                 |
| `busy`            | another answer is on the wire; try again once it lands                          |
| `unavailable`     | the panel has no current audit to answer against, or was destroyed              |
| `not-mounted`     | the element is not a guide panel this runtime mounted                           |

```ts
const result = await ui.answerFinding(panel, finding.findingId, 'accepted');
```

Type each `detail` with `GuideDecisionEventDetail`, `GuideDecisionsEventDetail`
and `GuideCompilationEventDetail`, and the result of `answer()` with
`GuideAnswerResult`, all exported from `@ezclassify/ui`:

```ts
import type { GuideDecisionsEventDetail } from '@ezclassify/ui';

host.addEventListener('ezclassify:guide-decisions', (event) => {
    const { decisions, stored } = (
        event as CustomEvent<GuideDecisionsEventDetail>
    ).detail;
    save(stored); // reopen with these as the `decisions` option
    // `decisions` is what the runtime takes as guideDeterminations.findings
    sendToRuntime(decisions);
});
```

## Context reference drawer

The `context-reference` controller mounts in place and reads these presentation
options from `data-ezclassify-context-reference-<option>`:

| Option           | Values                                                                                | Default               |
| ---------------- | ------------------------------------------------------------------------------------- | --------------------- |
| `placement`      | `left`, `right`, `top`, `bottom`                                                      | `right`               |
| `size`           | CSS length                                                                            | controller stylesheet |
| `open`           | presence opens; `"false"` closes                                                      | closed                |
| `tabs`           | comma-separated tab ids; built-ins are `handbook`, `guidebook`, `access`, `crosswalk` | available built-ins   |
| `theme`          | preset theme slug                                                                     | inherited theme       |
| `tab-label-<id>` | tab label override                                                                    | built-in label        |
| `tab-icon-<id>`  | short text or emoji                                                                   | built-in icon         |

The drawer shows every Context the EzClassifyUI instance holds, so it takes no
`data-ezclassify-context`. Each Context gets a handbook tab, a guidebook tab when
it holds a guide, an access tab when it holds an access policy, and a crosswalk
tab listing every crosswalk it holds. With several Contexts the tabs are grouped
by Context in the order the host gave them, each labeled with the Context's key,
and each built-in id carries the key as a prefix: `records-handbook`,
`county-crosswalk`.

Direct children declaring `data-ezclassify-tab` supply custom tabs. They accept
`data-ezclassify-tab-id`, `data-ezclassify-tab-label` (defaults to the tab id),
`data-ezclassify-tab-icon`, and numeric `data-ezclassify-tab-order`.

## Initialization (not attributes)

The constructor is the only code a page writes. It takes one Context, or
several by key:

```ts
new EzClassifyUI(context, options?);
new EzClassifyUI({ contexts: { district, records } }, options?);
```

With several Contexts, markup chooses one with `data-ezclassify-context`. No key
is the default by position; a marking host with no Context on an ancestor is a
host error. `options.root` defaults to `document.body`, and `options.store`
supplies a store the host already owns.

## Instance-level options (not attributes)

A `data-ezclassify-*` value is always a string on an element, so it can only
carry serializable config. A few options are functions instead, and those have
no data-attribute form at all: a declarative host sets them once, on the
`EzClassifyUI` constructor, and every scanner-mounted field in that instance
picks them up through its `ComponentOptions`.

| Option      | Constructor option                         | Shape                                                                                    | Threaded into                                                  | Default                                               |
| ----------- | ------------------------------------------ | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------- |
| `favorites` | `new EzClassifyUI(context, { favorites })` | `FavoritesConfig` (`load`/optional `save`/`remove`, see `components/favorites-panel.ts`) | `ComponentOptions.favorites` on every editable marking control | unset (Favorites shows only available scheme presets) |

`favorites.load` is called with `{ schemeId, scope, formatId }` every time a
field's marking tools open; the component never caches the result across opens.
The library stores nothing itself: a host owns persistence entirely and
observes an applied favorite the same way it observes any other edit, through
the field's native `input`/`change` events (Host Form Contract). Framework
integrations that construct `EzClassifyUI` internally (React/Vue/Angular)
accept and forward the same option; see their own docs for the prop/attribute
name.

A host supplies one `FavoritesConfig` with its own persistence, such as
`localStorage` for one browser or a server for shared favorites. The same three
hooks support either choice; no field component code changes.
