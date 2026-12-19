/**
 * A view of a marking (a banner, a text) that names it as its source shows what
 * the store already holds: the marking's text, or one scope of it written in
 * the view's format, with the store's judgment of the whole marking. It asks
 * the engine nothing to judge it again. Read on its own, one scope of a marking
 * would be judged as if it were the whole marking, and found to lack what the
 * rest of the marking holds.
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

const FORM = `<form id="root">
    <input type="hidden" id="doc" data-ezclassify-marking>
    <div id="declared" data-ezclassify-controller="banner" data-ezclassify-source="doc"></div>
    <div id="record" data-ezclassify-controller="banner" data-ezclassify-source="doc"
        data-ezclassify-scope="record" data-ezclassify-format="record/block"></div>
    <code id="text" data-ezclassify-controller="text" data-ezclassify-source="doc"></code>
</form>`;

let ui: EzClassifyUI | undefined;
afterEach(() => {
    ui?.destroy();
    ui = undefined;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function settle() {
    for (let i = 0; i < 8; i++) await wait(20);
}

async function mount(remote: boolean) {
    document.body.innerHTML = FORM;
    const root = document.querySelector<HTMLElement>('#root')!;
    const engine = scopedWholeEngine({ remote, requireLevel: true });
    const ready = new Promise<void>((resolve) =>
        root.addEventListener('ezclassify:ready', () => resolve(), {
            once: true,
        }),
    );
    ui = new EzClassifyUI(schemeOnlyContext(engine), { root });
    await ready;
    await settle();
    return { engine, ui, root };
}

for (const remote of [false, true]) {
    const engineKind = remote ? 'a remote runtime' : 'the in-process engine';

    describe(`a view of a marking, from ${engineKind}`, () => {
        it('shows one scope of a valid marking without judging that scope alone', async () => {
            const { engine, ui, root } = await mount(remote);
            await publishFacetSelection(ui.store, 'doc', 'level', ['HIGH']);
            await publishFacetSelection(ui.store, 'doc', 'signer', ['ALICE']);
            await settle();
            expect(ui.store.get('doc').valid).toBe(true);
            expect(root.querySelector('#record')!.textContent).toContain(
                'Signed: ALICE',
            );
            expect(root.querySelector('#text')!.textContent).toBe('HIGH');
            expect(
                root
                    .querySelector('#text')!
                    .classList.contains('ez-text--valid'),
            ).toBe(true);
            // Nothing judged a view's text again: neither the record block,
            // which alone carries no level, nor the marking's own text.
            expect(
                engine.calls.filter((call) => call.method === 'validate'),
            ).toEqual([]);
        });

        it('shows the whole marking’s findings on a view of it', async () => {
            const { ui, root } = await mount(remote);
            await publishFacetSelection(ui.store, 'doc', 'signer', ['ALICE']);
            await settle();
            expect(ui.store.get('doc').errors.map((e) => e.message)).toEqual([
                'Level is required.',
            ]);
            const text = root.querySelector('#text')!;
            // The marking's default scope holds nothing, so the text is empty
            // and flags nothing; the record block shows what the marking holds.
            expect(text.textContent).toBe('');
            expect(root.querySelector('#record')!.textContent).toContain(
                'Signed: ALICE',
            );
            await publishFacetSelection(ui.store, 'doc', 'level', ['LOW']);
            await publishFacetSelection(ui.store, 'doc', 'signer', []);
            await publishFacetSelection(ui.store, 'doc', 'basis', ['POLICY']);
            await settle();
            expect(ui.store.get('doc').errors.map((e) => e.message)).toEqual([
                'Signer is required.',
            ]);
            expect(text.textContent).toBe('LOW');
            expect(text.getAttribute('aria-invalid')).toBe('true');
        });
    });
}
