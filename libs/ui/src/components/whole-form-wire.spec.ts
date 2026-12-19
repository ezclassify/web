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
        doc: q<HTMLInputElement>('doc'),
        guided: q<HTMLInputElement>('guided'),
        header: q<HTMLInputElement>('header'),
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

for (const remote of [false, true]) {
    const engineKind = remote ? 'a remote runtime' : 'the in-process engine';

    describe(`the wire activity of a report form, from ${engineKind}`, () => {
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
