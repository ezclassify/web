/**
 * The engine traffic of a report form: a hidden whole marking, a marking field
 * for its default scope, a decision flow over two scopes bound to it, a banner
 * of its record block, a banner of the marking, a computed banner of its parts,
 * two facets and two marked text fields as its parts. The rule is minimal wire
 * activity: a change asks only the questions it raises, and a question the
 * store's commit has answered is not asked again by a view.
 *
 * The counts are of distinct calls: a REST client answers an identical call
 * from its cache, or shares it while it is in flight, so only a distinct call
 * reaches the runtime.
 *
 * Each spec runs against an engine that answers in the same turn, as the
 * in-process engine does, and one that answers with promises, as a remote
 * runtime does.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { schemeOnlyContext } from '../../test-fixtures/context-doubles';
import { scopedWholeEngine } from '../../test-fixtures/scoped-whole-engine';
import { EzClassifyUI } from '../ezclassify-ui';
import { publishFacetSelection } from '../facet-binding';

const FORM = `<form id="root" data-ezclassify-whole="doc">
    <input id="title" data-ezclassify-controller="marked-input">
    <textarea id="body" data-ezclassify-controller="marked-textarea"></textarea>
    <input type="hidden" id="doc" data-ezclassify-marking>
    <input id="header" data-ezclassify-controller="marking" data-ezclassify-scope="header" data-ezclassify-bound-to="doc">
    <div hidden>
        <input id="guided" data-ezclassify-controller="decisionflow" data-ezclassify-decisionflow-combine
            data-ezclassify-scope="header" data-ezclassify-bound-to="doc">
        <textarea id="block" data-ezclassify-controller="decisionflow" data-ezclassify-decisionflow-combine
            data-ezclassify-scope="record" data-ezclassify-format="record/block"
            data-ezclassify-required-when="when-high" data-ezclassify-bound-to="doc"></textarea>
    </div>
    <div id="printed" data-ezclassify-controller="banner" data-ezclassify-source="doc"
        data-ezclassify-scope="record" data-ezclassify-format="record/block"></div>
    <div id="declared" data-ezclassify-controller="banner" data-ezclassify-source="doc"></div>
    <div id="computed" data-ezclassify-controller="banner" data-ezclassify-aggregate="doc"></div>
</form>`;

let ui: EzClassifyUI | undefined;
let releaseFacets: (() => void)[] = [];
afterEach(() => {
    releaseFacets.forEach((release) => release());
    releaseFacets = [];
    ui?.destroy();
    ui = undefined;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function settle() {
    for (let i = 0; i < 12; i++) await wait(25);
}

type Engine = ReturnType<typeof scopedWholeEngine>;

async function mount(remote: boolean, wrap?: (engine: Engine) => void) {
    Element.prototype.scrollIntoView = vi.fn();
    document.body.innerHTML = FORM;
    const root = document.querySelector<HTMLElement>('#root')!;
    // Under `strict`, a HIGH whole without TAG-A is refused: the form's
    // marking is invalid under its Context, as a bare level is under a
    // Context that asks for a release marking.
    const engine = scopedWholeEngine({
        remote,
        strict: true,
        requireLevel: true,
    });
    wrap?.(engine);
    const ready = new Promise<void>((resolve) =>
        root.addEventListener('ezclassify:ready', () => resolve(), {
            once: true,
        }),
    );
    ui = new EzClassifyUI(schemeOnlyContext(engine), { root });
    await ready;
    await settle();
    // Two facets of the record block, as an app's facet controls hold them.
    releaseFacets = ['signer', 'basis'].map((category) =>
        ui!.store.subscribeFacet('doc', category, () => {}),
    );
    await settle();
    const q = <T extends HTMLElement>(id: string) =>
        root.querySelector<T>(`#${id}`)!;
    return {
        engine,
        ui,
        doc: q<HTMLInputElement>('doc'),
        guided: q<HTMLInputElement>('guided'),
        header: q<HTMLInputElement>('header'),
        body: q<HTMLTextAreaElement>('body'),
    };
}

/** Type a marking into a marking field and press Enter. */
async function enter(native: HTMLElement, text: string) {
    const editor = native
        .closest('.marking-field-wrap')!
        .querySelector<HTMLTextAreaElement>('textarea.marking-field-host')!;
    editor.focus();
    editor.value = text;
    editor.setSelectionRange(text.length, text.length);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(60);
    editor.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    return editor;
}

/** The distinct calls made since `from`. */
function distinct(engine: Engine, from: number) {
    return new Set(
        engine.calls
            .slice(from)
            .map((call) => `${call.method} ${JSON.stringify(call.args)}`),
    );
}

for (const remote of [false, true]) {
    const engineKind = remote ? 'a remote runtime' : 'the in-process engine';

    describe(`the wire activity of a report form, from ${engineKind}`, () => {
        it('asks only what each change raises', async () => {
            const { engine, ui, header, body } = await mount(remote);

            let from = engine.calls.length;
            const editor = await enter(header, 'HIGH');
            editor.blur();
            editor.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
            await settle();
            // The field reads its text, offers its options and judges what it
            // holds (6); the store commits the whole and evaluates its named
            // condition (2); the decision flow judges the record scope (the
            // header scope's judgment is the field's own) and the whole,
            // offers each scope's options and writes its step (5); the store
            // rolls up the level and reads the part fields against the new
            // whole (2); the facets refresh (1) and the computed banner reads
            // its empty part against the whole (1). Nothing judges a view's
            // text again, and nothing writes what the commit already wrote.
            expect(distinct(engine, from).size).toBe(17);

            from = engine.calls.length;
            await publishFacetSelection(ui.store, 'doc', 'signer', ['ALICE']);
            await settle();
            // The store commits the whole and evaluates its condition (2), the
            // marking is written in the two scopes' formats (2), the decision
            // flow judges both scopes and the whole and offers each scope's
            // options (5), the store rolls up the level and reads the parts
            // against the whole (2), and the facets refresh (2).
            expect(distinct(engine, from).size).toBe(13);

            from = engine.calls.length;
            body.focus();
            body.value = '[LOW] some text';
            body.dispatchEvent(new Event('input', { bubbles: true }));
            await wait(600);
            await settle();
            const typed = engine.calls.slice(from);
            expect(typed.filter((call) => call.method === 'scan')).toHaveLength(
                1,
            );
            expect(typed.filter((call) => call.method === 'validate')).toEqual(
                [],
            );
        });

        it('shows a committed marking in the whole and its sibling host without waiting for a write', async () => {
            // Every write is held: a view that waits for one never paints.
            const { doc, guided, header } = await mount(remote, (engine) => {
                engine.render = () => new Promise(() => {});
            });
            await enter(header, 'HIGH');
            await vi.waitFor(() => {
                expect(doc.value).toBe('HIGH');
                expect(guided.value).toBe('HIGH');
            });
        });
    });
}
