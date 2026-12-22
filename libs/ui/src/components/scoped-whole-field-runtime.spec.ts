/**
 * Drive the scoped whole form against a two-scope report draft in the runtime.
 * Only the label reports paragraph coverage. The origin field keeps its value
 * through edits and reloads, and becomes required for a priority report even
 * while its paragraphs are blank.
 */
import {
    reportDraft,
    ORIGIN_BLOCK as BLOCK,
} from '../../test-fixtures/report-flow-scheme';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { asContext } from '../../test-fixtures/as-context';
import { openFieldTools } from '../../test-fixtures/marking-tools';
import {
    connectDemoContext,
    demoRuntimeSettled,
} from '../../../../test-support/demo-runtime';
import { EzClassifyUI } from '../ezclassify-ui';

const TITLE = (value = '') =>
    `<input id="title" data-ezclassify-controller="marked-input" data-ezclassify-part-of="doc" value="${value}">`;

const form = (
    values: { doc?: string; title?: string; record?: string } = {},
    parts = true,
) =>
    `<form id="root">
    <div id="doc-wrap"><input id="doc" data-ezclassify-controller="marking" value="${values.doc ?? ''}"></div>
    ${parts ? TITLE(values.title) : ''}
    <div id="record-wrap"><textarea id="record" data-ezclassify-controller="marking" data-ezclassify-scope="origin" data-ezclassify-bound-to="doc">${values.record ?? ''}</textarea></div>
</form>`;

let ui: EzClassifyUI | undefined;
afterEach(() => {
    ui?.destroy();
    ui = undefined;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Let debounces run out, then wait for the runtime to stop being asked. */
async function settle() {
    await wait(450);
    await demoRuntimeSettled();
    await wait(60);
    await demoRuntimeSettled();
}

async function mount(values?: Parameters<typeof form>[0], parts = true) {
    Element.prototype.scrollIntoView = vi.fn();
    const client = await connectDemoContext(reportDraft());
    const process = vi.spyOn(client.scheme, 'process');
    document.body.innerHTML = form(values, parts);
    const root = document.querySelector<HTMLElement>('#root')!;
    const ready = new Promise<void>((resolve) =>
        root.addEventListener('ezclassify:ready', () => resolve(), {
            once: true,
        }),
    );
    ui = new EzClassifyUI(asContext(client), { root });
    await ready;
    await settle();
    return {
        ui,
        root,
        process,
        doc: root.querySelector<HTMLInputElement>('#doc')!,
        record: root.querySelector<HTMLTextAreaElement>('#record')!,
        title: root.querySelector<HTMLInputElement>('#title')!,
    };
}

/** The `parts` each call judging the whole as a document handed in. */
function documentJudgments(process: {
    mock: { calls: readonly (readonly unknown[])[] };
}): unknown[] {
    return process.mock.calls
        .map(
            ([, options]) =>
                (options as { document?: { parts?: string[] } } | undefined)
                    ?.document?.parts,
        )
        .filter((parts) => parts !== undefined);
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

/** Write a marking field's value the way an author does, and leave it. */
async function commit(native: HTMLElement, text: string, pause = 60) {
    const editor = native
        .closest('.marking-field-wrap')!
        .querySelector<HTMLTextAreaElement>('textarea.marking-field-host')!;
    editor.focus();
    editor.value = text;
    editor.setSelectionRange(text.length, text.length);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(pause);
    editor.blur();
    editor.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await settle();
}

async function type(field: HTMLInputElement, text: string) {
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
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

/** The concepts the whole holds, banner and origin block together. */
function wholeConcepts(view: EzClassifyUI): string[] {
    return view.store
        .get('doc')
        .assertions.map((a) => a.conceptId)
        .sort();
}

const ORIGIN = ['DECIDED_BY_TEXT', 'ON_DATE', 'COPIED', 'MANY_SOURCES'];

describe('a field holding the origin block of a report whole, from the demo runtime', () => {
    it('is judged with the banner and its portions and leaves coverage to the banner', async () => {
        const { doc, record, title } = await mount();
        await type(title, '(H) Title');
        await commit(doc, 'HIGH');
        await commit(record, BLOCK);
        expect(record.value).toBe(BLOCK);
        expect(reportOf(record)).toBe('');

        // A banner below its portion is the banner's finding alone.
        await commit(doc, 'LOW');
        expect(reportOf(doc)).not.toBe('');
        expect(reportOf(record)).toBe('');
        expect(record.value).toBe(BLOCK);
    });

    // Mounting and five edits each wait out the field debounces.
    it(
        'keeps its value when the banner commits right after it',
        { timeout: 15_000 },
        async () => {
            const { ui, doc, record, title } = await mount();
            await type(title, '(H) Title');
            await commit(doc, 'HIGH');
            await commit(record, BLOCK, 0);
            await commit(doc, 'LOW');
            await commit(doc, 'HIGH');
            expect(record.value).toBe(BLOCK);
            // The banner's level, the default desk it implies, and the block.
            expect(wholeConcepts(ui)).toEqual(
                ['HIGH', 'CITY', ...ORIGIN].sort(),
            );
        },
    );

    it('keeps a stored value when the form opens with stored values for both fields', async () => {
        const { ui, record } = await mount({
            doc: 'HIGH',
            title: '(H) Title',
            record: BLOCK,
        });
        expect(record.value).toBe(BLOCK);
        expect(reportOf(record)).toBe('');
        // The banner's level, the default desk it implies, and the block.
        expect(wholeConcepts(ui)).toEqual(['HIGH', 'CITY', ...ORIGIN].sort());
    });

    it('asks for the block a priority banner requires before any portion is marked, and nothing of a blank form', async () => {
        const { doc, record, title } = await mount();
        expect(reportOf(doc)).toBe('');
        expect(reportOf(record)).toBe('');

        await commit(doc, 'HIGH');
        expect(title.value).toBe('');
        expect(reportOf(record)).toContain('Decided By is required.');
        expect(reportOf(doc)).toBe('');
        expect(reportOf(title)).toBe('');

        await commit(record, BLOCK);
        expect(reportOf(record)).toBe('');
        expect(reportOf(doc)).toBe('');
    });

    it('asks for the block of a stored priority banner when the form opens', async () => {
        const { doc, record } = await mount({ doc: 'HIGH' });
        expect(reportOf(record)).toContain('Decided By is required.');
        expect(reportOf(doc)).toBe('');
    });

    it('clears what the banner requires of the block as the block is filled', async () => {
        const { doc, record } = await mount();
        await commit(doc, 'HIGH');
        const before = reportOf(record);
        expect(before).toContain('Decided By is required.');

        await commit(record, 'Decided By: Jules');
        const partial = reportOf(record);
        expect(partial).not.toContain('Decided By is required.');
        expect(partial).toContain(
            'Give the source or reason for this decision.',
        );
        expect(reportOf(doc)).toBe('');

        await commit(record, BLOCK);
        expect(reportOf(record)).toBe('');
        expect(reportOf(doc)).toBe('');
    });

    it('offers one fix that makes a lowered banner cover its portions, under the banner', async () => {
        const { doc, record, title } = await mount();
        await commit(record, BLOCK);
        await type(title, '(H) Title');
        await commit(doc, 'HIGH');
        expect(reportOf(doc)).toBe('');
        expect(reportOf(record)).toBe('');

        await commit(doc, 'LOW');
        expect(fixesOf(doc)).toEqual(['Replace LOW with HIGH']);
        expect(fixesOf(record)).toEqual([]);
    });
});

describe('a report whole edited through its banner and a category selector', () => {
    it.each(['field', 'selector'])(
        'preserves the origin block when applying a shared fix from the %s',
        async (control) => {
            const origin = [
                'Decided By: River, News Editor',
                'Reason: A',
                'Release: 20400101',
            ].join('\n');
            const client = await connectDemoContext(reportDraft());
            Element.prototype.scrollIntoView = vi.fn();
            document.body.innerHTML = `<form id="root">
            <input id="doc" type="hidden" data-ezclassify-marking>
            <div id="field"><input data-ezclassify-controller="marking" data-ezclassify-bound-to="doc"></div>
            <div id="selector"><fieldset data-ezclassify-controller="selector" data-ezclassify-facet-of="doc" data-ezclassify-category="delivery"></fieldset></div>
        </form>`;
            const root = document.querySelector<HTMLElement>('#root')!;
            const ready = new Promise<void>((resolve) =>
                root.addEventListener('ezclassify:ready', () => resolve(), {
                    once: true,
                }),
            );
            ui = new EzClassifyUI(asContext(client), { root });
            await ready;
            const { store } = ui;
            const seed = await client.scheme.process(`HIGH//MAIL\n${origin}`);
            await store.seedAssertions('doc', seed.assertions);
            await settle();
            const field = root.querySelector<HTMLInputElement>(
                '#field input[data-ezclassify-controller="marking"]',
            )!;
            expect(field.value).toBe('HIGH//MAIL');
            const categories = new Set(
                client.scheme
                    .listCategories()
                    .filter(({ scopes }) => scopes?.includes('origin'))
                    .map(({ id }) => id),
            );
            const heldOrigin = () =>
                store
                    .get('doc')
                    .assertions.filter(({ categoryId }) =>
                        categories.has(categoryId),
                    )
                    .map(({ categoryId, conceptId, value }) => ({
                        categoryId,
                        conceptId,
                        value,
                    }));
            const before = heldOrigin();
            expect(before.map(({ value }) => value)).toContain(
                'River, News Editor',
            );
            await commit(field, 'HIGH//MAIL/FEED');
            const conflict = store.get('doc');
            expect(conflict.errors.map(({ message }) => message)).toContain(
                'Choose mail or feed.',
            );
            expect(conflict.proposedFixes).toHaveLength(2);
            expect(conflict.rendered).toEqual(field.value);
            expect(heldOrigin()).toEqual(before);
            const actions = (id: string) => [
                ...openFieldTools(
                    root.querySelector('#' + id)!,
                )!.querySelectorAll<HTMLButtonElement>(
                    '.ez-validation-errors__fix',
                ),
            ];
            const labels = (id: string) =>
                actions(id).map((button) => button.textContent);
            const expected = labels('field');
            expect(expected).toHaveLength(2);
            expect(labels('selector')).toEqual(expected);
            actions(control)[0].click();
            await settle();
            expect(store.get('doc').valid).toBe(true);
            expect(field.value).toEqual(store.get('doc').rendered);
            expect(field.value).toMatch(/^HIGH(?:$|\/\/)/);
            expect(field.value).not.toContain('Decided By');
            expect(heldOrigin()).toEqual(before);
        },
    );
});

describe('a report banner with portion fields, from the demo runtime', () => {
    it('is judged as its document, with its blank portions, when it commits', async () => {
        const { doc, process } = await mount();
        await commit(doc, 'HIGH');
        expect(documentJudgments(process)).toContainEqual([]);
    });

    it('is judged again once when a portion field mounts after it committed', async () => {
        const { root, doc, record, process } = await mount({}, false);
        await commit(doc, 'HIGH');
        // On its own, the banner requires nothing of the block.
        expect(documentJudgments(process)).toEqual([]);
        expect(reportOf(record)).toBe('');

        root.insertAdjacentHTML('beforeend', TITLE());
        await settle();
        expect(documentJudgments(process)).toEqual([[]]);
        expect(reportOf(record)).toContain('Decided By is required.');
    });
});
