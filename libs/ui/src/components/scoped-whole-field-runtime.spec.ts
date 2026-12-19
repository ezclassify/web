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
import {
    connectDemoContext,
    demoRuntimeSettled,
} from '../../../../test-support/demo-runtime';
import { EzClassifyUI } from '../ezclassify-ui';

const BLOCK =
    'Classified By: John Smith\nDerived From: Multiple Sources\nDeclassify On: 20501231';

const form = (values: { doc?: string; title?: string; record?: string } = {}) =>
    `<form id="root">
    <input id="doc" data-ezclassify-controller="marking" value="${values.doc ?? ''}">
    <input id="title" data-ezclassify-controller="marked-input" data-ezclassify-part-of="doc" value="${values.title ?? ''}">
    <textarea id="record" data-ezclassify-controller="marking" data-ezclassify-scope="authority" data-ezclassify-bound-to="doc">${values.record ?? ''}</textarea>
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

async function mount(values?: Parameters<typeof form>[0]) {
    Element.prototype.scrollIntoView = vi.fn();
    const client = await connectDemoContext({ contextId: 'capco-demo' });
    document.body.innerHTML = form(values);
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
        doc: root.querySelector<HTMLInputElement>('#doc')!,
        record: root.querySelector<HTMLTextAreaElement>('#record')!,
        title: root.querySelector<HTMLInputElement>('#title')!,
    };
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

    it('keeps its value when the banner commits right after it', async () => {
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
    });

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
});
