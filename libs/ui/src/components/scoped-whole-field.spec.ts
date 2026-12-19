/**
 * A whole marking can be written by more than one field: one for the scheme's
 * default scope and one for each other scope it declares. A field that holds
 * one scope of the whole is judged with the rest of the marking, reports only
 * what is about its own scope, and keeps the value its author wrote when
 * another field commits the whole.
 *
 * Each spec runs against an engine that answers in the same turn, as the
 * in-process engine does, and one that answers with promises, as a remote
 * runtime does: a difference between the two is a defect.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { schemeOnlyContext } from '../../test-fixtures/context-doubles';
import { scopedWholeEngine } from '../../test-fixtures/scoped-whole-engine';
import { EzClassifyUI } from '../ezclassify-ui';

const BLOCK = 'Signed: ALICE\nBasis: POLICY';

const form = (values: { doc?: string; title?: string; record?: string } = {}) =>
    `<form id="root">
    <input id="doc" data-ezclassify-controller="marking" value="${values.doc ?? ''}">
    <input id="title" data-ezclassify-controller="marked-input" data-ezclassify-part-of="doc" value="${values.title ?? ''}">
    <textarea id="record" data-ezclassify-controller="marking" data-ezclassify-scope="record" data-ezclassify-required-when="when-high" data-ezclassify-bound-to="doc">${values.record ?? ''}</textarea>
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

async function mount(
    remote: boolean,
    options: { strict?: boolean; values?: Parameters<typeof form>[0] } = {},
) {
    Element.prototype.scrollIntoView = vi.fn();
    document.body.innerHTML = form(options.values);
    const root = document.querySelector<HTMLElement>('#root')!;
    const engine = scopedWholeEngine({ remote, strict: options.strict });
    const ready = new Promise<void>((resolve) =>
        root.addEventListener('ezclassify:ready', () => resolve(), {
            once: true,
        }),
    );
    ui = new EzClassifyUI(schemeOnlyContext(engine), { root });
    await ready;
    await settle();
    return {
        root,
        engine,
        ui,
        doc: root.querySelector<HTMLInputElement>('#doc')!,
        record: root.querySelector<HTMLTextAreaElement>('#record')!,
        title: root.querySelector<HTMLInputElement>('#title')!,
    };
}

/** The editor a marking field puts in front of its native control. */
function editorOf(native: HTMLElement): HTMLTextAreaElement {
    return native
        .closest('.marking-field-wrap')!
        .querySelector<HTMLTextAreaElement>('textarea.marking-field-host')!;
}

/** Write a marking field's value the way an author does, and leave it. */
async function commit(native: HTMLElement, text: string, pause = 60) {
    const editor = editorOf(native);
    editor.focus();
    editor.value = text;
    editor.setSelectionRange(text.length, text.length);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(pause);
    editor.blur();
    editor.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await settle();
}

/** Type into a marked input and wait out its debounce. */
async function type(field: HTMLInputElement, text: string) {
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(400);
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

    describe(`a field holding one scope of a whole, from ${engineKind}`, () => {
        it('is judged with the rest of the marking and reports only its own scope', async () => {
            const { doc, record, title } = await mount(remote);
            await type(title, '[HIGH] Title');
            await commit(doc, 'HIGH');
            await commit(record, BLOCK);
            expect(record.value).toBe(BLOCK);
            expect(reportOf(record)).not.toContain('does not cover');
            expect(reportOf(record)).toBe('');

            // A whole below its parts is the header field's finding alone.
            await commit(doc, 'LOW');
            expect(reportOf(doc)).toContain(
                'The header does not cover HIGH, which a clause carries.',
            );
            expect(reportOf(record)).not.toContain('does not cover');
            expect(record.value).toBe(BLOCK);
        });

        it('reports a finding about its own scope', async () => {
            const { doc, record, title } = await mount(remote);
            await type(title, '[HIGH] Title');
            await commit(doc, 'HIGH');
            await commit(record, 'Basis: POLICY');
            expect(reportOf(record)).toContain('Signer is required.');
            expect(reportOf(record)).not.toContain('does not cover');
        });

        it('keeps its own value, and none of the whole’s findings, while the whole is invalid', async () => {
            const { doc, record, title } = await mount(remote, {
                strict: true,
            });
            await type(title, '[HIGH] Title');
            await commit(record, BLOCK);
            await commit(doc, 'HIGH');
            expect(reportOf(doc)).toContain('A HIGH header must carry TAG-A.');
            expect(record.value).toBe(BLOCK);
            expect(reportOf(record)).not.toContain('TAG-A');
            // Nor does an empty one take the whole's text.
            await commit(record, '');
            await commit(doc, 'HIGH/TAG-A');
            await commit(doc, 'HIGH');
            expect(record.value).toBe('');
            expect(reportOf(record)).not.toContain('TAG-A');
        });

        it('keeps its value when the whole commits right after it', async () => {
            const { ui, doc, record, title } = await mount(remote);
            await type(title, '[HIGH] Title');
            await commit(doc, 'HIGH');
            // The author leaves the record and changes the whole before the
            // record's own judgment has come back.
            await commit(record, BLOCK, 0);
            await commit(doc, 'LOW');
            await commit(doc, 'HIGH');
            expect(record.value).toBe(BLOCK);
            expect(
                ui.store
                    .get('doc')
                    .assertions.map((a) => a.conceptId)
                    .sort(),
            ).toEqual(['ALICE', 'HIGH', 'POLICY']);
        });

        it('keeps its value when the whole changes so the scope is no longer required', async () => {
            const { doc, record, title } = await mount(remote);
            await type(title, '[LOW] Title');
            await commit(doc, 'HIGH');
            await commit(record, BLOCK);
            expect(record.required).toBe(true);
            await commit(doc, 'LOW');
            expect(record.required).toBe(false);
            expect(record.value).toBe(BLOCK);
        });

        it('keeps a stored value when the form opens with stored values for both fields', async () => {
            const { ui, record } = await mount(remote, {
                values: { doc: 'HIGH', title: '[HIGH] Title', record: BLOCK },
            });
            expect(record.value).toBe(BLOCK);
            expect(reportOf(record)).toBe('');
            expect(
                ui.store
                    .get('doc')
                    .assertions.map((a) => a.conceptId)
                    .sort(),
            ).toEqual(['ALICE', 'HIGH', 'POLICY']);
        });
    });
}
