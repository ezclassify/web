/**
 * What the list offers only because of what the draft holds. A scheme can offer
 * a concept only once something in the marking calls for it, such as a
 * sub-control under the control it belongs to. The catalog, asked with nothing
 * chosen, lists the category but not that concept, so the list asks again with
 * the draft's own facts whenever they change.
 *
 * Driven through MarkingField over a real engine.
 */
import { asContext } from '../../../test-fixtures/as-context';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EzClassifyUI } from '../../ezclassify-ui';
import { openSurface, press, rowLabels, wait } from './composer-harness';
import { connectDemoContext } from '../../../../../test-support/demo-runtime';

const concept = (
    id: string,
    label: string,
    category: string,
    position: number,
    parents: string[] = [],
) => ({
    id,
    name: label,
    views: { default: label },
    categories: [category],
    parents,
    aliases: [],
    position,
    rank: position,
});

/** A level, and controls of which SX-G belongs to SX. */
async function createContext() {
    return await connectDemoContext({
        draft: {
            scheme: {
                scheme: {
                    id: 'composer-contextual',
                    version: '1.0.0',
                    name: 'Composer Contextual',
                    description: 'Composer Contextual test fixture.',
                    data: {
                        concepts: [
                            concept('U', 'UNRESTRICTED', 'level', 1),
                            concept('S', 'SEALED', 'level', 2),
                            concept('SX', 'SX', 'control', 1),
                            concept('SIG', 'SX-G', 'control', 2, ['SX']),
                            concept('TX', 'TX', 'control', 3),
                        ],
                        categories: [
                            {
                                id: 'level',
                                label: 'Level',

                                single: true,
                                rollup: 'max',
                                position: 1,
                            },
                            {
                                id: 'control',
                                label: 'Control',

                                single: false,
                                rollup: 'union',
                                position: 2,
                            },
                        ],
                    },
                    rules: [],
                    render: {
                        default: 'default',
                        formats: [
                            {
                                id: 'default',
                                surface: 'marking',
                                mode: 'inline',
                                separator: '//',
                                fields: [
                                    { category: 'level', separator: '/' },
                                    { category: 'control', separator: '/' },
                                ],
                            },
                        ],
                    },
                },
            },
        },
    });
}

let root: HTMLDivElement;
let forms: EzClassifyUI | null = null;

beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
    Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
    forms?.destroy();
    forms = null;
    root.remove();
});

it('lists a concept its parent calls for once the parent is in the draft, in a category the catalog already lists', async () => {
    root.innerHTML =
        '<input type="hidden" id="doc" data-ezclassify-marking /><label for="f">Marking</label><textarea id="f" data-ezclassify-controller="marking" data-ezclassify-bound-to="doc"></textarea>';
    forms = new EzClassifyUI(asContext((await createContext()) as never), {
        root,
    });
    await wait();
    await forms.store.publishRendered('doc', 'SEALED//SX');
    await wait();
    const input = document.getElementById('f') as HTMLTextAreaElement;
    input.focus();
    press(input, 'ArrowDown');
    await wait(200);

    expect(openSurface()).not.toBeNull();
    expect(rowLabels()).toContain('SX-G');
});
