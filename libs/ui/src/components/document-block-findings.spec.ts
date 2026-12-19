/**
 * A document whose classified whole requires a block another field writes. The
 * form holds the whole in a hidden input, a field for its default scope, a
 * field for the block's scope and a part field. The engine judges a request
 * restricted to one scope on what it states, so what the document requires of
 * the block comes from the store's judgment of the whole, which the store makes
 * with the document's parts on every commit, and shows under the field that
 * writes the block. The field for the default scope judges its own text with
 * the parts and offers the fix that makes it cover them.
 *
 * Each spec runs against an engine that answers in the same turn, as the
 * in-process engine does, and one that answers with promises, as a remote
 * runtime does: a difference between the two is a defect.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { schemeOnlyContext } from '../../test-fixtures/context-doubles';
import { openFieldTools } from '../../test-fixtures/marking-tools';
import { scopedWholeEngine } from '../../test-fixtures/scoped-whole-engine';
import { EzClassifyUI } from '../ezclassify-ui';

const SIGNER_REQUIRED = 'Signer is required.';

const form = (stored = '') => `<form id="root">
    <input type="hidden" id="doc" data-ezclassify-marking value="${stored}">
    <div id="header-wrap"><input id="header" data-ezclassify-controller="marking" data-ezclassify-scope="header" data-ezclassify-bound-to="doc"></div>
    <div id="block-wrap"><textarea id="block" data-ezclassify-controller="marking" data-ezclassify-scope="record"
        data-ezclassify-format="record/block" data-ezclassify-bound-to="doc"></textarea></div>
    <input id="title" data-ezclassify-controller="marked-input" data-ezclassify-part-of="doc">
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
    for (let i = 0; i < 12; i++) await wait(25);
}

async function mount(remote: boolean, stored?: string) {
    Element.prototype.scrollIntoView = vi.fn();
    document.body.innerHTML = form(stored);
    const root = document.querySelector<HTMLElement>('#root')!;
    const engine = scopedWholeEngine({ remote, documentSigner: true });
    const ready = new Promise<void>((resolve) =>
        root.addEventListener('ezclassify:ready', () => resolve(), {
            once: true,
        }),
    );
    ui = new EzClassifyUI(schemeOnlyContext(engine), { root });
    await ready;
    await settle();
    const q = <T extends HTMLElement>(id: string) =>
        root.querySelector<T>(`#${id}`)!;
    return {
        engine,
        ui,
        header: q<HTMLInputElement>('header'),
        block: q<HTMLTextAreaElement>('block'),
        title: q<HTMLInputElement>('title'),
    };
}

/** Write a marking field's value the way an author does, and leave it. */
async function commit(native: HTMLElement, text: string) {
    const editor = native
        .closest('.marking-field-wrap')!
        .querySelector<HTMLTextAreaElement>('textarea.marking-field-host')!;
    editor.focus();
    editor.value = text;
    editor.setSelectionRange(text.length, text.length);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(60);
    editor.blur();
    editor.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await settle();
}

async function type(field: HTMLInputElement, text: string) {
    field.focus();
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(600);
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

/** The ways to fix a field's marking that its tools offer. */
function fixesOf(native: HTMLElement): string[] {
    const wrap = document.getElementById(`${native.id}-wrap`)!;
    return [
        ...(openFieldTools(wrap)?.querySelectorAll(
            '.ez-validation-errors__fix',
        ) ?? []),
    ].map((el) => el.textContent ?? '');
}

for (const remote of [false, true]) {
    const engineKind = remote ? 'a remote runtime' : 'the in-process engine';

    describe(`a document block a classified whole requires, from ${engineKind}`, () => {
        it('shows nothing on a blank form', async () => {
            const { header, block } = await mount(remote);
            expect(reportOf(header)).toBe('');
            expect(reportOf(block)).toBe('');
        });

        it('asks for the block under the field that writes it once the whole is classified, before any part is marked, and clears as it is filled', async () => {
            const { ui, header, block, title } = await mount(remote);
            await commit(header, 'HIGH');

            expect(title.value).toBe('');
            expect(ui.store.get('doc').errors.map((e) => e.message)).toEqual([
                SIGNER_REQUIRED,
            ]);
            expect(reportOf(block)).toContain(SIGNER_REQUIRED);
            expect(reportOf(header)).not.toContain(SIGNER_REQUIRED);

            await commit(block, 'Signed: ALICE');
            expect(block.value).toBe('Signed: ALICE');
            expect(ui.store.get('doc').valid).toBe(true);
            expect(reportOf(block)).toBe('');
            expect(reportOf(header)).toBe('');
        });

        it('keeps asking for the block while a part is marked', async () => {
            const { header, block, title } = await mount(remote);
            await commit(header, 'HIGH');
            await type(title, '[LOW] Title');
            expect(reportOf(block)).toContain(SIGNER_REQUIRED);
            expect(reportOf(header)).not.toContain(SIGNER_REQUIRED);
        });

        it('asks for the block of a stored classified whole when the form opens', async () => {
            const { header, block } = await mount(remote, 'HIGH');
            expect(header.value).toBe('HIGH');
            expect(reportOf(block)).toContain(SIGNER_REQUIRED);
            expect(reportOf(header)).not.toContain(SIGNER_REQUIRED);
        });

        it('offers the fix that makes a lowered whole cover its parts once, under the field that writes it', async () => {
            const { header, block, title } = await mount(remote);
            await commit(block, 'Signed: ALICE');
            await type(title, '[HIGH] Title');
            await commit(header, 'HIGH');
            expect(reportOf(header)).toBe('');
            expect(reportOf(block)).toBe('');

            await commit(header, 'LOW');
            expect(reportOf(header)).toContain(
                'The header does not cover HIGH',
            );
            expect(fixesOf(header)).toEqual(['Replace LOW with HIGH']);
            expect(fixesOf(block)).toEqual([]);
        });
    });
}
