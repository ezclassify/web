/**
 * A field bound to one scope of a whole, against the demo runtime's own engine.
 *
 * `scoped-whole-field.spec.ts` drives every branch with a stand-in. This file
 * puts the same form over the built-in CAPCO demo Context, whose whole has a
 * classification banner and a classification authority block, a scope of its
 * own: the authority field is judged with the banner and the portions, reports
 * nothing about coverage, which is the banner's to report, and keeps the block
 * its author wrote when the banner commits again or the form opens with stored
 * values. The portion field makes the whole a document even while it is blank,
 * so a classified banner asks for its block at once.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { asContext } from '../../test-fixtures/as-context';
import { openFieldTools } from '../../test-fixtures/marking-tools';
import {
    connectDemoContext,
    demoRuntimeSettled,
} from '../../../../test-support/demo-runtime';
import { EzClassifyUI } from '../ezclassify-ui';

const BLOCK =
    'Classified By: John Smith\nDerived From: Multiple Sources\nDeclassify On: 20501231';

const TITLE = (value = '') =>
    `<input id="title" data-ezclassify-controller="marked-input" data-ezclassify-part-of="doc" value="${value}">`;

const form = (
    values: { doc?: string; title?: string; record?: string } = {},
    parts = true,
) =>
    `<form id="root">
    <div id="doc-wrap"><input id="doc" data-ezclassify-controller="marking" value="${values.doc ?? ''}"></div>
    ${parts ? TITLE(values.title) : ''}
    <div id="record-wrap"><textarea id="record" data-ezclassify-controller="marking" data-ezclassify-scope="authority" data-ezclassify-bound-to="doc">${values.record ?? ''}</textarea></div>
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
    const client = await connectDemoContext({ contextId: 'capco-demo' });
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

/** The concepts the whole holds, banner and authority block together. */
function wholeConcepts(view: EzClassifyUI): string[] {
    return view.store
        .get('doc')
        .assertions.map((a) => a.conceptId)
        .sort();
}

const AUTHORITY = [
    'CLASSIFIED_BY_TEXT',
    'DECLASS_DATE',
    'DERIVATIVE',
    'MULTIPLE_SOURCES',
];

describe('a field holding the authority block of a CAPCO whole, from the demo runtime', () => {
    it('is judged with the banner and its portions and leaves coverage to the banner', async () => {
        const { doc, record, title } = await mount();
        await type(title, '(S) Title');
        await commit(doc, 'SECRET');
        await commit(record, BLOCK);
        expect(record.value).toBe(BLOCK);
        expect(reportOf(record)).toBe('');

        // A banner below its portion is the banner's finding alone.
        await commit(doc, 'CONFIDENTIAL');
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
            await type(title, '(S) Title');
            await commit(doc, 'SECRET');
            await commit(record, BLOCK, 0);
            await commit(doc, 'CONFIDENTIAL');
            await commit(doc, 'SECRET');
            expect(record.value).toBe(BLOCK);
            // The banner's level, the default owner it implies, and the block.
            expect(wholeConcepts(ui)).toEqual(
                ['SECRET', 'USA', ...AUTHORITY].sort(),
            );
        },
    );

    it('keeps a stored value when the form opens with stored values for both fields', async () => {
        const { ui, record } = await mount({
            doc: 'SECRET',
            title: '(S) Title',
            record: BLOCK,
        });
        expect(record.value).toBe(BLOCK);
        expect(reportOf(record)).toBe('');
        // The banner's level, the default owner it implies, and the block.
        expect(wholeConcepts(ui)).toEqual(
            ['SECRET', 'USA', ...AUTHORITY].sort(),
        );
    });

    it('asks for the block a classified banner requires before any portion is marked, and nothing of a blank form', async () => {
        const { doc, record, title } = await mount();
        expect(reportOf(doc)).toBe('');
        expect(reportOf(record)).toBe('');

        await commit(doc, 'SECRET');
        expect(title.value).toBe('');
        expect(reportOf(record)).toContain('Classified By is required.');
        expect(reportOf(doc)).toBe('');
        expect(reportOf(title)).toBe('');

        await commit(record, BLOCK);
        expect(reportOf(record)).toBe('');
        expect(reportOf(doc)).toBe('');
    });

    it('asks for the block of a stored classified banner when the form opens', async () => {
        const { doc, record } = await mount({ doc: 'SECRET' });
        expect(reportOf(record)).toContain('Classified By is required.');
        expect(reportOf(doc)).toBe('');
    });

    it('clears what the banner requires of the block as the block is filled', async () => {
        const { doc, record } = await mount();
        await commit(doc, 'SECRET');
        const before = reportOf(record);
        expect(before).toContain('Classified By is required.');

        await commit(record, 'Classified By: John Smith');
        const partial = reportOf(record);
        expect(partial).not.toContain('Classified By is required.');
        expect(partial).not.toBe('');
        expect(reportOf(doc)).toBe('');

        await commit(record, BLOCK);
        expect(reportOf(record)).toBe('');
        expect(reportOf(doc)).toBe('');
    });

    it('offers one fix that makes a lowered banner cover its portions, under the banner', async () => {
        const { doc, record, title } = await mount();
        await commit(record, BLOCK);
        await type(title, '(S) Title');
        await commit(doc, 'SECRET');
        expect(reportOf(doc)).toBe('');
        expect(reportOf(record)).toBe('');

        await commit(doc, 'CONFIDENTIAL');
        expect(fixesOf(doc)).toEqual(['Replace CONFIDENTIAL with SECRET']);
        expect(fixesOf(record)).toEqual([]);
    });
});

describe('a CAPCO whole edited through its banner and a category selector', () => {
    it.each(['field', 'selector'])(
        'preserves the authority block when applying a shared fix from the %s',
        async (control) => {
            const authority = [
                'Classified By: Jane Analyst, Program Security Officer',
                'Reason: 1.4(a)',
                'Declassify On: 20400101',
            ].join('\n');
            const client = await connectDemoContext({
                contextId: 'capco-demo',
            });
            Element.prototype.scrollIntoView = vi.fn();
            document.body.innerHTML = `<form id="root">
            <input id="doc" type="hidden" data-ezclassify-marking>
            <div id="field"><input data-ezclassify-controller="marking" data-ezclassify-bound-to="doc"></div>
            <div id="selector"><fieldset data-ezclassify-controller="selector" data-ezclassify-facet-of="doc" data-ezclassify-category="dissemination"></fieldset></div>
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
            const seed = await client.scheme.process(
                `SECRET//NOFORN\n${authority}`,
            );
            await store.seedAssertions('doc', seed.assertions);
            await settle();
            const field = root.querySelector<HTMLInputElement>(
                '#field input[data-ezclassify-controller="marking"]',
            )!;
            expect(field.value).toBe('SECRET//NOFORN');
            const categories = new Set(
                client.scheme
                    .listCategories()
                    .filter(({ scopes }) => scopes?.includes('authority'))
                    .map(({ id }) => id),
            );
            const heldAuthority = () =>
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
            const before = heldAuthority();
            expect(before.map(({ value }) => value)).toContain(
                'Jane Analyst, Program Security Officer',
            );
            await commit(field, 'SECRET//NOFORN/REL TO USA, CAN');
            const conflict = store.get('doc');
            expect(conflict.errors.map(({ message }) => message)).toContain(
                'NOFORN cannot be combined with REL TO.',
            );
            expect(conflict.proposedFixes).toHaveLength(2);
            expect(conflict.rendered).toEqual(field.value);
            expect(heldAuthority()).toEqual(before);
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
            expect(field.value).toMatch(/^SECRET(?:$|\/\/)/);
            expect(field.value).not.toContain('Classified By');
            expect(heldAuthority()).toEqual(before);
        },
    );
});

describe('a CAPCO banner with portion fields, from the demo runtime', () => {
    it('is judged as its document, with its blank portions, when it commits', async () => {
        const { doc, process } = await mount();
        await commit(doc, 'SECRET');
        expect(documentJudgments(process)).toContainEqual([]);
    });

    it('is judged again once when a portion field mounts after it committed', async () => {
        const { root, doc, record, process } = await mount({}, false);
        await commit(doc, 'SECRET');
        // On its own, the banner requires nothing of the block.
        expect(documentJudgments(process)).toEqual([]);
        expect(reportOf(record)).toBe('');

        root.insertAdjacentHTML('beforeend', TITLE());
        await settle();
        expect(documentJudgments(process)).toEqual([[]]);
        expect(reportOf(record)).toContain('Classified By is required.');
    });
});
