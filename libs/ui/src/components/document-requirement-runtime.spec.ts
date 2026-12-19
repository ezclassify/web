/**
 * A category the document requires, held in a field bound to one scope of the
 * whole, against the demo runtime's own engine.
 *
 * The scheme requires a note of every document whose tier is Top. The note is
 * written in a scope of its own, so a form keeps it in a field of its own bound
 * to the whole. Once the document has parts, the engine judges the whole as
 * that document and reports the missing note as an ordinary required-category
 * finding, which the page shows under the note field and nowhere else. A whole
 * whose part fields are all still blank is already that document, with no parts
 * yet. A whole that has no part fields is judged on its own, so nothing is
 * required of it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { asContext } from '../../test-fixtures/as-context';
import {
    connectDemoContext,
    demoRuntimeSettled,
} from '../../../../test-support/demo-runtime';
import { EzClassifyUI } from '../ezclassify-ui';

const SCHEME = {
    scheme: {
        id: 'document-note',
        version: '1.0.0',
        name: 'Document note',
        description: 'A whole whose document always carries a note.',
        default_scope: 'mark',
        scopes: [
            { id: 'mark', label: 'Mark' },
            { id: 'tag', label: 'Tag' },
        ],
        data: {
            categories: [
                {
                    id: 'tier',
                    label: 'Tier',
                    required: true,
                    single: true,
                    rollup: 'max',
                },
                {
                    id: 'note',
                    label: 'Note',
                    rollup: 'union',
                    scopes: ['tag'],
                },
            ],
            concepts: [
                {
                    id: 'T_LOW',
                    name: 'Low',
                    rank: 0,
                    views: { default: 'LOW' },
                    categories: ['tier'],
                },
                {
                    id: 'T_TOP',
                    name: 'Top',
                    rank: 1,
                    views: { default: 'TOP' },
                    categories: ['tier'],
                },
                {
                    id: 'N_RED',
                    name: 'Red',
                    views: { default: 'RED TAG' },
                    categories: ['note'],
                },
            ],
        },
        render: {
            surface_separator: '\n',
            formats: [
                {
                    id: 'mark_line',
                    surface: 'mark',
                    mode: 'inline',
                    separator: '//',
                    fields: [{ category: 'tier' }],
                },
                {
                    id: 'tag_line',
                    surface: 'tag',
                    mode: 'inline',
                    fields: [{ category: 'note' }],
                },
            ],
            surfaces: [
                {
                    surface: 'mark',
                    default: 'line',
                    views: [{ id: 'line', format: 'mark_line' }],
                },
                {
                    surface: 'tag',
                    default: 'line',
                    views: [{ id: 'line', format: 'tag_line' }],
                },
            ],
        },
        whole: {
            required_categories: [
                {
                    categories: ['note'],
                    when: 'T_TOP',
                    document_only: true,
                },
            ],
        },
        part: {
            required: false,
            embedded: [{ pattern: '\\(([^)]+)\\)', template: '({marking}) ' }],
        },
    },
};

const NOTE_REQUIRED = 'Note is required.';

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

async function mount(html: string) {
    Element.prototype.scrollIntoView = vi.fn();
    const client = await connectDemoContext({ draft: { scheme: SCHEME } });
    document.body.innerHTML = `<form id="root">${html}</form>`;
    const root = document.querySelector<HTMLElement>('#root')!;
    const ready = new Promise<void>((resolve) =>
        root.addEventListener('ezclassify:ready', () => resolve(), {
            once: true,
        }),
    );
    ui = new EzClassifyUI(asContext(client), { root });
    await ready;
    await settle();
    return (id: string) => root.querySelector<HTMLInputElement>(`#${id}`)!;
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

const DOC = '<input id="doc" data-ezclassify-controller="marking">';
const TITLE =
    '<input id="title" data-ezclassify-controller="marked-input" data-ezclassify-part-of="doc">';
const NOTE =
    '<input id="note" data-ezclassify-controller="marking" data-ezclassify-scope="tag" data-ezclassify-bound-to="doc">';

describe('a category the document requires, held in a bound scope field, from the demo runtime', () => {
    it('is reported under the scope field once the document has parts, and cleared when the field holds it', async () => {
        const field = await mount(DOC + TITLE + NOTE);
        await type(field('title'), '(LOW) Title');
        await commit(field('doc'), 'TOP');

        expect(reportOf(field('note'))).toContain(NOTE_REQUIRED);
        expect(reportOf(field('doc'))).not.toContain(NOTE_REQUIRED);
        expect(reportOf(field('title'))).not.toContain(NOTE_REQUIRED);

        await commit(field('note'), 'RED TAG');
        expect(field('note').value).toBe('RED TAG');
        expect(reportOf(field('note'))).toBe('');
        expect(reportOf(field('doc'))).toBe('');
        expect(reportOf(field('title'))).toBe('');
    });

    it('is reported before any part is marked, since part fields make the whole a document', async () => {
        const field = await mount(DOC + TITLE + NOTE);
        await commit(field('doc'), 'TOP');

        expect(field('title').value).toBe('');
        expect(reportOf(field('note'))).toContain(NOTE_REQUIRED);
        expect(reportOf(field('doc'))).not.toContain(NOTE_REQUIRED);

        await commit(field('note'), 'RED TAG');
        expect(reportOf(field('note'))).toBe('');
        expect(reportOf(field('doc'))).toBe('');
    });

    it('requires nothing of a whole with no part fields, which is judged on its own', async () => {
        const field = await mount(DOC + NOTE);
        await commit(field('doc'), 'TOP');
        expect(reportOf(field('doc'))).toBe('');
        expect(reportOf(field('note'))).toBe('');
    });
});
