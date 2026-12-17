/**
 * Under a scheme whose view says `hasParts: false`, the marked fields offer
 * none of the ui's own part affordances: no add-marking footer and no
 * Ctrl/Cmd+Enter composer. A field the host declares as a part still mounts and
 * is read as a whole, since the scheme has no part role to read it in. Under a
 * scheme with parts the same fields work as before.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { asContext } from '../../test-fixtures/as-context';
import {
    connectDemoContext,
    demoRuntimeSettled,
} from '../../../../test-support/demo-runtime';
import { EzClassifyUI } from '../ezclassify-ui';
import { t } from '../i18n';

function wait(ms = 60): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
}

const PART = {
    embedded: [{ pattern: '\\(([^)]+)\\)', template: '({marking}) ' }],
    required: true,
};

async function createContext(withParts: boolean) {
    return await connectDemoContext({
        draft: {
            scheme: {
                scheme: {
                    id: withParts ? 'parts-scheme' : 'no-parts-scheme',
                    version: '1.0.0',
                    name: 'Parts fixture',
                    description: 'Parts fixture.',
                    data: {
                        concepts: ['U', 'S'].map((id, i) => ({
                            id,
                            name: id,
                            views: { default: id },
                            categories: ['level'],
                            parents: [],
                            aliases: [],
                            position: i + 1,
                            rank: i + 1,
                        })),
                        categories: [
                            {
                                id: 'level',
                                label: 'Level',
                                required: false,
                                single: true,
                                rollup: 'max',
                                position: 1,
                            },
                        ],
                    },
                    rules: [],
                    ...(withParts ? { part: PART } : {}),
                    render: {
                        default: 'portion',
                        formats: [
                            {
                                id: 'portion',
                                surface: 'marking',
                                mode: 'inline',
                                separator: '//',
                                fields: [{ category: 'level', separator: '/' }],
                            },
                        ],
                    },
                },
            },
        },
    });
}

let root: HTMLDivElement;
const mounted: EzClassifyUI[] = [];

beforeEach(() => {
    document.body.innerHTML = '';
    root = document.createElement('div');
    document.body.append(root);
});

afterEach(() => {
    while (mounted.length > 0) mounted.pop()!.destroy();
    document.body.innerHTML = '';
});

function ctrlEnter(el: HTMLElement): void {
    el.dispatchEvent(
        new KeyboardEvent('keydown', {
            key: 'Enter',
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
        }),
    );
}

/** Field markup, the wrap the ui puts round it, and the element it edits in. */
const FIELDS: ReadonlyArray<readonly [string, string, string, string]> = [
    [
        'marked-input',
        '<input type="text" id="f" data-ezclassify-controller="marked-input">',
        '.marked-input-wrap',
        '.marked-input-native',
    ],
    [
        'marked-textarea',
        '<textarea id="f" data-ezclassify-controller="marked-textarea"></textarea>',
        '.marked-textarea-wrap',
        '.marked-textarea-input',
    ],
];

function shownComposer(): Element | null {
    return document.querySelector('.ez-composer:not([hidden])');
}

describe.each(FIELDS)(
    '%s footer and shortcut',
    (_name, markup, wrap, editing) => {
        it('offers the add-marking footer and the Ctrl+Enter composer when the scheme has parts', async () => {
            const context = await createContext(true);
            root.innerHTML = markup;
            mounted.push(
                new EzClassifyUI(asContext(context as never), { root }),
            );
            await wait();
            expect(root.querySelector(wrap)).not.toBeNull();
            expect(
                root.querySelector('.ez-marked-field-footer'),
            ).not.toBeNull();
            const field = root.querySelector<HTMLElement>(editing);
            expect(field).not.toBeNull();
            ctrlEnter(field!);
            await wait();
            expect(shownComposer()).not.toBeNull();
        });

        it('mounts the field with no footer and leaves Ctrl+Enter alone when the scheme has no parts', async () => {
            const context = await createContext(false);
            root.innerHTML = markup;
            mounted.push(
                new EzClassifyUI(asContext(context as never), { root }),
            );
            await wait();
            expect(root.querySelector(wrap)).not.toBeNull();
            expect(root.querySelector('.ez-marked-field-footer')).toBeNull();
            const field = root.querySelector<HTMLElement>(editing);
            expect(field).not.toBeNull();
            const key = new KeyboardEvent('keydown', {
                key: 'Enter',
                ctrlKey: true,
                bubbles: true,
                cancelable: true,
            });
            field!.dispatchEvent(key);
            await wait();
            expect(shownComposer()).toBeNull();
            if (_name === 'marked-textarea')
                expect(key.defaultPrevented).toBe(false);
        });
    },
);

/**
 * Marking hosts that declare a part: one read in the part role with no whole on
 * the page, and one placed in a whole from outside its container.
 */
const DECLARED_PARTS: ReadonlyArray<readonly [string, string]> = [
    [
        'data-ezclassify-role="part"',
        '<input type="text" id="p" value="U" data-ezclassify-role="part" data-ezclassify-controller="marking">',
    ],
    [
        'data-ezclassify-part-of',
        '<input type="text" id="doc" value="U" data-ezclassify-controller="marking">' +
            '<input type="text" id="p" value="U" data-ezclassify-part-of="doc" data-ezclassify-controller="marking">',
    ],
];

/** The part field's host, once the ui has mounted it. */
function partField(): HTMLElement | null {
    return root.querySelector<HTMLElement>('.marking-field-wrap #p');
}

async function mountPart(markup: string, hasParts: boolean) {
    const context = await createContext(hasParts);
    root.innerHTML = markup;
    const ready = new Promise((resolve) =>
        root.addEventListener('ezclassify:ready', resolve, { once: true }),
    );
    const ui = new EzClassifyUI(asContext(context as never), { root });
    mounted.push(ui);
    await ready;
    await demoRuntimeSettled();
    await ui.recalculate();
    await demoRuntimeSettled();
}

describe.each(DECLARED_PARTS)('a part declared with %s', (_name, markup) => {
    it('mounts and reads as a whole when the scheme has no parts', async () => {
        await mountPart(markup, false);
        expect(partField()).not.toBeNull();
        expect(
            partField()!.closest('.marking-field-wrap')!.textContent,
        ).not.toContain(t('composer.unverified'));
    });

    it('mounts and reads as a part when the scheme has parts', async () => {
        await mountPart(markup, true);
        expect(partField()).not.toBeNull();
        expect(
            partField()!.closest('.marking-field-wrap')!.textContent,
        ).not.toContain(t('composer.unverified'));
    });
});
