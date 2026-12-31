# @ezclassify/vue

Vue 3 component library for security markings and sensitivity labels: validate, combine part marks into an overall marking, show the banner. Rules come from your EzClassify runtime: IC Classification and Control Markings (CAPCO), Controlled Unclassified Information (CUI), Traffic Light Protocol (TLP) 2.0, Common Vulnerability Scoring System (CVSS), or schemes you write yourself. This package needs a running EzClassify runtime. The free developer runtime includes TLP 2.0, CVSS and demo subsets of CAPCO and CUI. The full CAPCO and CUI schemes are licensed content.

## Install

```bash
npm install @ezclassify/vue @ezclassify/ui @ezclassify/rest-client
```

## Mark One Field

Install the plugin once, with the client:

```ts
createApp(App)
    .use(createEzClassify({ context: client }))
    .mount('#app');
```

Wrap each document in `<EzClassify>` and mark its fields with attributes:

```vue
<EzClassify>
    <form>
        <input name="marking" data-ezclassify-controller="marking" />
    </form>
</EzClassify>
```

Each `<EzClassify>` owns the store for the fields inside it, provides it to its
descendants, and releases it when it unmounts.

## Mark a Document and Its Parts

`data-ezclassify-whole="document"` on the form says the form holds the
`document` marking and its parts. The field with `id="document"` is the whole.
Every other marked field inside the form is a part: the attachment
MarkingField, the summary TagInput, the title MarkedInput and each part in
the body MarkedTextArea. A `source` banner shows the authored whole, and an
`aggregate` banner shows what the parts require. The UI loads the public
vocabulary and UI metadata through the client before it enhances the form.
Rule evaluation stays on the REST deployment.

Start the free developer runtime first. It serves the public demo Contexts,
Cedar Valley (a fictional school district's teaching policy) among them, over
real HTTP, so the form works before you have a runtime of your own.
`EZCLASSIFY_ALLOWED_ORIGINS` is your dev server's exact origin; `http://localhost:5173` is the Vite default.

```bash
docker run --rm -p 127.0.0.1:3000:8080 \
  -e EZCLASSIFY_ALLOWED_ORIGINS=http://localhost:5173 \
  ghcr.io/ezclassify/dev:1.0.0-rc.0
```

The complete app is in [`examples/vue-example`](https://github.com/ezclassify/web/tree/main/examples/vue-example).
It uses the full `cedar-valley@1.0.0` Context, which declares parenthesized
inline markings for its title and body fields.

```ts
// src/main.ts
import { createApp } from 'vue';
import { connectContext } from '@ezclassify/rest-client';
import { createEzClassify } from '@ezclassify/vue';
import DocumentForm from './DocumentForm.vue';

const client = await connectContext({
    baseUrl: import.meta.env.VITE_EZCLASSIFY_URL ?? 'http://localhost:3000',
    contextId: 'cedar-valley',
    contextVersion: '1.0.0',
});
createApp(DocumentForm)
    .use(createEzClassify({ context: client }))
    .mount('#app');
```

The page contains `<div id="app"></div>`. Show startup failures through your
application's error UI. At application/session teardown, unmount the app and
then destroy the shared client. `VITE_EZCLASSIFY_URL` names the server when you
start Vite; without it, the app connects to the developer runtime above.

```vue
<!-- src/DocumentForm.vue -->
<script setup lang="ts">
import { EzClassify } from '@ezclassify/vue';
import DocumentState from './DocumentState.vue';
</script>
<template>
    <EzClassify>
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
            <DocumentState />
        </form>
    </EzClassify>
</template>
```

The initial whole is INTERNAL while the summary part is CONFIDENTIAL. The
whole field shows the engine's coverage error and proposed fix. Editing a
part changes what the whole must cover without silently replacing its authored
value. MarkedInput enhances a text input for one logical line; MarkedTextArea
registers its individual parts beneath the whole.

### Compare the document marking with its parts

Use the same Cedar Valley Context on the developer runtime. The parts are
`CONFIDENTIAL`, `INTERNAL` and `PUBLIC`. The aggregate banner shows
`CONFIDENTIAL`, matching the author's document marking. Change the first
part to `PUBLIC` to see the aggregate change to `INTERNAL`.

```ts
const client = await connectContext({
    baseUrl: 'http://localhost:3000',
    contextId: 'cedar-valley',
    contextVersion: '1.0.0',
});
createApp(App).use(createEzClassify({ context: client }));
```

```vue
<EzClassify>
    <form data-ezclassify-whole="document">
        <input id="document" name="document" value="CONFIDENTIAL"
            data-ezclassify-controller="marking" />
        <input name="part1" value="CONFIDENTIAL" data-ezclassify-controller="marking" />
        <input name="part2" value="INTERNAL" data-ezclassify-controller="marking" />
        <input name="part3" value="PUBLIC" data-ezclassify-controller="marking" />
        <div data-ezclassify-controller="banner" data-ezclassify-source="document"></div>
        <div data-ezclassify-controller="banner" data-ezclassify-aggregate="document"></div>
    </form>
</EzClassify>
```

### Read and Write the State in Code

The form needs no code. `DocumentState` shows how a component inside
`<EzClassify>` reads and writes the same store the controls use.
`useEzClassify(id)` returns a writable ref of the marking's rendered text:

```vue
<!-- src/DocumentState.vue -->
<script setup lang="ts">
import { inject } from 'vue';
import { useEzClassify, VueRefStoreKey } from '@ezclassify/vue';
const whole = useEzClassify('document');
const store = inject(VueRefStoreKey);
if (!store) throw new Error('DocumentState belongs inside <EzClassify>');
const parts = store.wholeRollupRef('document');
</script>
<template>
    <aside aria-label="Document marking state">
        <p>Authored document: {{ whole || 'Not marked' }}</p>
        <p>
            Computed parts: {{ parts.rendered || 'No marked parts'
            }}{{ parts.stale ? ' (refresh failed)' : '' }}
        </p>
        <button type="button" @click="whole = 'CONFIDENTIAL'">
            Set document to CONFIDENTIAL
        </button>
    </aside>
</template>
```

The button writes the same store as the whole field and preview.

Try this form as written: focus each control, browse each
picker, open the marking popup in the title and body (Ctrl+Enter, or Cmd+Enter
on macOS), select **Set document to CONFIDENTIAL**, then change the title to
`(PUBLIC) District report card` and the body's first line to
`(CONFIDENTIAL) Planning notes.` The whole ends at CONFIDENTIAL and covers its
parts. The runtime applies the Context's real rules, so other values work too.

### Switch to Your Runtime

When the form works, change the connection and nothing else. Point the client at
your runtime (`baseUrl`, or `VITE_EZCLASSIFY_URL`), name your provisioned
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

## Larger Pages

Folders, several Contexts, a crosswalk's second scheme, a part outside its
whole's container and a submitted page marking are all attributes. The
[`@ezclassify/ui` README](https://github.com/ezclassify/web/blob/main/libs/ui/README.md#larger-pages)
shows each one; the markup is the same in Vue.

For several Contexts, pass them all to the plugin under keys you choose, and
name the key on each section with `data-ezclassify-context`:

```ts
app.use(createEzClassify({ contexts: { district, records } }));
```

On a page whose markup you can't edit, a component inside `<EzClassify>` marks
up the elements it finds through the runtime, as the
[pages you can't edit](https://github.com/ezclassify/web/blob/main/libs/ui/README.md#pages-you-cant-edit) section shows. `useEzClassifyUI()` returns a ref that holds it once
the root has mounted:

```ts
const ui = useEzClassifyUI();
watchEffect(() => {
    const summary = document.getElementById('summary');
    if (ui.value && summary) ui.value.add(summary, 'marking');
});
```

## Load, Read, Write, and Save Markings

`store.seedAssertions(id, savedAssertions)` loads a document's marking baseline;
`publishRendered` and `publishAssertions` apply user/application edits on top.
`useEzClassify(id)` and `useEzClassifyState(id)` read a marking reactively
inside `<EzClassify>`. On the store, use `get(id)` for a snapshot and
`subscribe(id, listener)` for committed changes; subscriptions return an
unsubscribe function. `wholeRollupRef(wholeId)` reads the parts only. Show a
rolled-up state's `stale` flag as unresolved after a failed refresh.

Save a marking's text and its facts with your document: `rendered` and
`assertions` from `store.get('document')`. The facts hold the alternate-scope
categories and captured values a display format may omit, and the text holds any
words nobody could read. To open the document again, call
`await store.seedRendered(id, rendered)`, then
`await store.seedAssertions(id, assertions)`. A marking that was not valid when
you saved it opens as not valid until the author corrects it. Save native title/body values
too, preserving their prose and inline markings. A marking that code seeds or
saves needs an `id` on its field. The store's `valid` and `errors` describe the
marking itself, not whole-versus-parts coverage. The whole MarkingField owns
that contextual comparison and displays its errors and proposed fixes.

## When a Result Is Unverified

A field that cannot complete the check of the text typed into it (the runtime is
unreachable, times out, or answers badly) keeps its last result, marks it as
unverified and says so itself, in its own message area. A field is unverified
too while the value entered in it has not reached the rest of the page. To react beside it,
`useEzClassifyUnverified(id)` returns a ref that is true while the field with that DOM id is unverified. The id may be a ref or getter. Each field reports for itself, and a field that is
not enhanced yet reads false until it is.

```vue
<script setup lang="ts">
const unverified = useEzClassifyUnverified('summary');
</script>

<template>
    <button :disabled="unverified">Save</button>
</template>
```

## Presentation

Presentation defaults go under `options`:

```ts
app.use(createEzClassify({ context: client, options: { colorMap } }));
```

Omit `format` to use the Context's whole and part defaults. A control may use
another Context-defined format through `data-ezclassify-format`. Options also
choose colors, tooltips and favorites. See the
[attribute reference](https://github.com/ezclassify/web/blob/main/libs/ui/docs/attributes.md) and
[binding model](https://github.com/ezclassify/web/blob/main/libs/ui/docs/binding-model.md) for the complete contracts.

## License

Apache-2.0.
