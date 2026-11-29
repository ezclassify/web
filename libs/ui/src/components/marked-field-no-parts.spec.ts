/**
 * Under a scheme whose view says `hasParts: false`, the marked fields offer no
 * part editing: no add-marking footer, no Ctrl/Cmd+Enter picker, no part role.
 * Under a scheme with parts the same field offers all three.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { asContext } from '../../test-fixtures/as-context';
import { connectDemoContext } from '../../../../test-support/demo-runtime';
import { EzClassifyUI } from '../ezclassify-ui';
import { ComponentBase } from './component-base';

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

/** Exposes the part role helper of the field it extends. */
class RoleProbe extends ComponentBase {
    protected setup(): void {}
    protected render(): void {}
    destroy(): void {}
    role(): boolean {
        return this.holdsPartRole();
    }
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

const FIELDS: ReadonlyArray<readonly [string, string, string]> = [
    [
        'marked-input',
        '<input type="text" id="f" data-ezclassify-controller="marked-input">',
        '.marked-input-wrap',
    ],
    [
        'marked-textarea',
        '<textarea id="f" data-ezclassify-controller="marked-textarea"></textarea>',
        '.marked-textarea-wrap',
    ],
];

describe.each(FIELDS)('%s footer and shortcut', (_name, markup, wrap) => {
    it('offers the add-marking footer and shortcut when the scheme has parts', async () => {
        const context = await createContext(true);
        root.innerHTML = markup;
        mounted.push(new EzClassifyUI(asContext(context as never), { root }));
        await wait();
        expect(root.querySelector('.ez-marked-field-footer')).not.toBeNull();
        expect(root.querySelector(wrap)).not.toBeNull();
    });

    it('mounts no footer and ignores Ctrl+Enter when the scheme has no parts', async () => {
        const context = await createContext(false);
        root.innerHTML = markup;
        mounted.push(new EzClassifyUI(asContext(context as never), { root }));
        await wait();
        expect(root.querySelector('.ez-marked-field-footer')).toBeNull();
        const editing = root.querySelector<HTMLElement>(
            'textarea.marked-input-native, textarea.marked-textarea-native, textarea',
        );
        expect(editing).not.toBeNull();
        ctrlEnter(editing!);
        await wait();
        expect(document.querySelector('.ez-composer:not([hidden])')).toBeNull();
    });
});

describe('part role helper', () => {
    async function probe(withParts: boolean, holdsPart: boolean) {
        const context = await createContext(withParts);
        const container = document.createElement('div');
        const input = document.createElement('input');
        container.append(input);
        root.append(container);
        const field = new RoleProbe();
        await field.init(container, asContext(context as never), {
            holdsPart,
        });
        return field;
    }

    it('holds the part role when the host says so and the scheme has parts', async () => {
        expect((await probe(true, true)).role()).toBe(true);
    });

    it('never holds the part role under a scheme with no parts', async () => {
        expect((await probe(false, true)).role()).toBe(false);
    });

    it('does not hold the part role unless the host says so', async () => {
        expect((await probe(true, false)).role()).toBe(false);
    });
});

describe('part fields under a scheme with no parts', () => {
    it('does not mount a field declared as a part', async () => {
        const context = await createContext(false);
        root.innerHTML =
            '<input type="text" id="p" data-ezclassify-role="part" data-ezclassify-controller="marked-input">';
        mounted.push(new EzClassifyUI(asContext(context as never), { root }));
        await wait();
        expect(root.querySelector('.marked-input-wrap')).toBeNull();
    });
});
