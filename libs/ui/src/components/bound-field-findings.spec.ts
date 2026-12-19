/**
 * A marking field bound to a whole shows the whole's findings. Another control
 * can change the whole without changing the field's text, by writing a category
 * of another scope, and the field's findings follow the whole all the same: a
 * finding that is resolved goes away and a new one appears. The field reflects
 * the state the store already holds, so it asks the engine nothing more, and
 * the text its author wrote stays as written.
 *
 * Each spec runs against an engine that answers in the same turn, as the
 * in-process engine does, and one that answers with promises, as a remote
 * runtime does: a difference between the two is a defect.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { schemeOnlyContext } from '../../test-fixtures/context-doubles';
import { scopedWholeEngine } from '../../test-fixtures/scoped-whole-engine';
import { EzClassifyUI } from '../ezclassify-ui';
import { publishFacetSelection } from '../facet-binding';

const FORM = `<form id="root">
    <input type="hidden" id="doc" data-ezclassify-marking>
    <input id="header" data-ezclassify-controller="marking" data-ezclassify-bound-to="doc">
</form>`;

/** What the store itself reads for one facet write: the marking, then its level. */
const STORE_READS = ['process', 'aggregateAssertions'];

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

async function mount(
    remote: boolean,
    options: { requireLevel?: boolean; stored?: string } = {},
) {
    Element.prototype.scrollIntoView = vi.fn();
    document.body.innerHTML = options.stored
        ? FORM.replace(
              'id="doc" data-ezclassify-marking',
              `id="doc" data-ezclassify-marking value="${options.stored}"`,
          )
        : FORM;
    const root = document.querySelector<HTMLElement>('#root')!;
    const engine = scopedWholeEngine({
        remote,
        requireLevel: options.requireLevel,
    });
    const ready = new Promise<void>((resolve) =>
        root.addEventListener('ezclassify:ready', () => resolve(), {
            once: true,
        }),
    );
    ui = new EzClassifyUI(schemeOnlyContext(engine), { root });
    await ready;
    await settle();
    return {
        engine,
        ui,
        header: root.querySelector<HTMLInputElement>('#header')!,
    };
}

function editorOf(native: HTMLElement): HTMLTextAreaElement {
    return native
        .closest('.marking-field-wrap')!
        .querySelector<HTMLTextAreaElement>('textarea.marking-field-host')!;
}

/** Write a marking field's value the way an author does, and leave it. */
async function commit(native: HTMLElement, text: string) {
    const editor = editorOf(native);
    editor.focus();
    editor.value = text;
    editor.setSelectionRange(text.length, text.length);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(60);
    editor.blur();
    editor.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await settle();
}

/** What the page says under a field. */
function reportOf(native: HTMLElement): string {
    return [
        ...document.querySelectorAll(`#${native.id} ~ .ez-validation-errors`),
    ]
        .map((el) => el.textContent ?? '')
        .join(' ')
        .trim();
}

for (const remote of [false, true]) {
    const engineKind = remote ? 'a remote runtime' : 'the in-process engine';

    describe(`a marking field bound to a whole, from ${engineKind}`, () => {
        it('shows nothing on a blank form, though the empty whole has findings', async () => {
            const { ui, engine, header } = await mount(remote, {
                requireLevel: true,
            });
            expect(reportOf(header)).toBe('');

            // A control on the form commits the whole without stating
            // anything in it, as a facet left empty does. The whole is judged
            // and has a finding; the form is still blank.
            const asked = engine.calls.length;
            await publishFacetSelection(ui.store, 'doc', 'basis', []);
            await settle();
            expect(ui.store.get('doc').errors.map((e) => e.message)).toEqual([
                'Level is required.',
            ]);
            expect(reportOf(header)).toBe('');
            expect(header.value).toBe('');
            // The store's commit is the only read; a whole with no level has
            // no level to roll up.
            expect(engine.calls.slice(asked).map((c) => c.method)).toEqual([
                'process',
            ]);
        });

        it('shows the whole’s findings when the form opens with a stored marking', async () => {
            const { ui, header } = await mount(remote, {
                stored: 'HIGH Signed: Basis: POLICY',
            });
            expect(header.value).toBe('HIGH');
            expect(ui.store.get('doc').errors.map((e) => e.message)).toEqual([
                'Signer is required.',
            ]);
            expect(reportOf(header)).toContain('Signer is required.');
        });

        it('shows a finding that a category it does not print brings', async () => {
            const { ui, engine, header } = await mount(remote);
            await commit(header, 'HIGH');
            expect(reportOf(header)).toBe('');

            // The record names a basis and no signer.
            const asked = engine.calls.length;
            await publishFacetSelection(ui.store, 'doc', 'basis', ['POLICY']);
            await settle();
            expect(ui.store.get('doc').errors.map((e) => e.message)).toEqual([
                'Signer is required.',
            ]);
            expect(reportOf(header)).toContain('Signer is required.');
            expect(header.value).toBe('HIGH');
            // The store's commit and its rollup are the only reads: the field
            // shows what the store holds and asks nothing.
            expect(engine.calls.slice(asked).map((c) => c.method)).toEqual(
                STORE_READS,
            );
        });

        it('drops a finding once a category it does not print resolves it', async () => {
            const { ui, engine, header } = await mount(remote);
            await commit(header, 'HIGH');
            await publishFacetSelection(ui.store, 'doc', 'basis', ['POLICY']);
            await settle();
            expect(reportOf(header)).toContain('Signer is required.');

            const asked = engine.calls.length;
            await publishFacetSelection(ui.store, 'doc', 'signer', ['ALICE']);
            await settle();
            expect(ui.store.get('doc').valid).toBe(true);
            expect(reportOf(header)).toBe('');
            expect(header.value).toBe('HIGH');
            expect(engine.calls.slice(asked).map((c) => c.method)).toEqual(
                STORE_READS,
            );
        });

        it('keeps the text its author is typing while the whole’s findings change', async () => {
            const { ui, header } = await mount(remote);
            await commit(header, 'HIGH');

            const editor = editorOf(header);
            editor.focus();
            editor.value = 'HIGH/TA';
            editor.setSelectionRange(7, 7);
            editor.dispatchEvent(new Event('input', { bubbles: true }));

            await publishFacetSelection(ui.store, 'doc', 'basis', ['POLICY']);
            await settle();
            expect(editor.value).toBe('HIGH/TA');
            expect(reportOf(header)).toContain('Signer is required.');
        });
    });
}
