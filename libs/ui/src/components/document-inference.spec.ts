import { afterEach, describe, expect, it, vi } from 'vitest';
import { schemeOnlyContext } from '../../test-fixtures/context-doubles';
import { scopedWholeEngine } from '../../test-fixtures/scoped-whole-engine';
import { EzClassifyUI } from '../ezclassify-ui';

const fields = `
    <input id="header" value="LOW" data-ezclassify-controller="decisionflow" data-ezclassify-decisionflow-combine
        data-ezclassify-scope="header" data-ezclassify-bound-to="doc">
    <textarea id="block" data-ezclassify-controller="decisionflow" data-ezclassify-decisionflow-combine
        data-ezclassify-scope="record" data-ezclassify-bound-to="doc">Signed: ALICE</textarea>`;

let ui: EzClassifyUI | undefined;
afterEach(() => {
    ui?.destroy();
    ui = undefined;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
});

/** A HIGH part supplies a signer even before the author raises the header. */
async function mount(controls: string) {
    Element.prototype.scrollIntoView = vi.fn();
    document.body.innerHTML = `<form>
        <input type="hidden" id="doc" value="LOW" data-ezclassify-marking>
        <input type="hidden" id="section" value="HIGH" data-ezclassify-marking data-ezclassify-part-of="doc">
        ${controls}
    </form>`;
    const form = document.querySelector('form')!;
    const engine = scopedWholeEngine();
    const process = engine.process;
    let probes = 0;
    engine.process = async (input, options) => {
        if (
            Array.isArray(input) &&
            options?.document?.parts?.length &&
            options.suggestFor?.length === 1 &&
            options.suggestFor[0] === 'signer' &&
            !options.outputs
        )
            probes++;
        const result = await process(input, options);
        if (
            options?.document?.parts?.includes('HIGH') &&
            !result.assertions.some((a) => a.categoryId === 'signer')
        )
            result.assertions.push({
                categoryId: 'signer',
                conceptId: 'ALICE',
                source: 'infer',
                confidence: 'inferred',
            });
        return result;
    };
    const ready = new Promise<void>((resolve) =>
        form.addEventListener('ezclassify:ready', () => resolve(), {
            once: true,
        }),
    );
    ui = new EzClassifyUI(schemeOnlyContext(engine), { root: form });
    await ready;
    const store = ui.store;
    const signer = () =>
        store.get('doc').assertions.find((a) => a.categoryId === 'signer');
    return { form, signer, store, probes: () => probes };
}

describe('A document-derived value in another scope', () => {
    it('keeps the inferred signer in a native facet while the whole falls short of a part', async () => {
        const { form, signer } = await mount(
            `<select data-ezclassify-controller="select" data-ezclassify-facet-of="doc" data-ezclassify-category="signer"><option value="">Choose</option></select>`,
        );
        await vi.waitFor(() => {
            expect(signer()?.source).toBe('infer');
            const picker = form.querySelector('select')!;
            expect(picker.options[0].textContent).toContain('ALICE');
            expect(picker.options).toHaveLength(1);
            expect(picker.disabled).toBe(true);
        });
        const native = form.querySelector('select')!;
        ui?.destroy();
        ui = undefined;
        expect(native.disabled).toBe(false);
    });

    it('restores the saved signer on reset and keeps typed text explicit', async () => {
        const { form, store, probes } = await mount(fields);
        const publish = vi.spyOn(store, 'publishAssertions');
        const input = form.querySelector<HTMLTextAreaElement>('#block')!;
        const before = probes();
        expect(before).toBeGreaterThan(0);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await vi.waitFor(() => expect(publish).toHaveBeenCalled());
        expect(publish.mock.calls.at(-1)?.[1]).toContainEqual(
            expect.objectContaining({ conceptId: 'ALICE', source: 'parse' }),
        );
        expect(probes()).toBe(before);
        publish.mockClear();
        form.reset();
        await vi.waitFor(() => expect(publish).toHaveBeenCalled());
        expect(publish.mock.calls.at(-1)?.[1]).toContainEqual(
            expect.objectContaining({ conceptId: 'ALICE', source: 'infer' }),
        );
    });

    it('reads the saved signer against the document when a flow mounts later', async () => {
        const { form, store } = await mount('');
        const publish = vi.spyOn(store, 'publishAssertions');
        form.insertAdjacentHTML('beforeend', fields);
        await vi.waitFor(() => expect(publish).toHaveBeenCalled());
        expect(publish.mock.calls.at(-1)?.[1]).toContainEqual(
            expect.objectContaining({ conceptId: 'ALICE', source: 'infer' }),
        );
    });
});
