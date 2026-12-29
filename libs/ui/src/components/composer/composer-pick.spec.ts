/**
 * A pick from the list is a structural edit, the same as a fix: the concept is
 * added to (or, on a checked row, removed from) what the draft reads as, and
 * the draft becomes that marking as the format writes it. The text is never
 * spliced, so a pick gets the format's own separators ("//" between categories,
 * "/" within one), reads as picked, and a second press removes it.
 *
 * Driven through MarkingField and TagInput over a real engine, with a scheme
 * shaped like a classification whole: one level, a multi-choice control system
 * category and a multi-choice dissemination category.
 */
import { asContext } from '../../../test-fixtures/as-context';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openContext } from '../../../test-fixtures/context-doubles';
import type { Assertion } from '@ezclassify/types';
import { EzClassifyUI } from '../../ezclassify-ui';
import {
    openSurface,
    press,
    resultValue,
    rowFor,
    wait,
} from './composer-harness';
import { connectDemoContext } from '../../../../../test-support/demo-runtime';

async function createContext() {
    const concept = (
        id: string,
        label: string,
        category: string,
        position: number,
    ) => ({
        id,
        name: label.charAt(0) + label.slice(1).toLowerCase(),
        views: { default: label },
        categories: [category],
        parents: [],
        aliases: [],
        position,
        rank: position,
    });
    return openContext(
        await connectDemoContext({
            draft: {
                scheme: {
                    scheme: {
                        id: 'composer-pick',
                        version: '1.0.0',
                        name: 'Composer Pick',
                        description: 'Composer Pick test fixture.',
                        data: {
                            concepts: [
                                concept('U', 'UNRESTRICTED', 'level', 1),
                                concept('S', 'SEALED', 'level', 2),
                                concept('SX', 'SX', 'control', 1),
                                concept('TX', 'TX', 'control', 2),
                                concept('NP', 'NOPOST', 'dissem', 1),
                                {
                                    ...concept('USE', 'USE BY', 'dissem', 2),
                                    list: 'rel',
                                },
                                {
                                    ...concept(
                                        'DO',
                                        'DISPLAY ONLY',
                                        'dissem',
                                        3,
                                    ),
                                    list: 'disp',
                                },
                                concept('RED', 'RED', 'rel', 0),
                                // Two countries that belong to both lists.
                                {
                                    ...concept('ASH', 'ASH', 'rel', 1),
                                    categories: ['rel', 'disp'],
                                },
                                {
                                    ...concept('GEM', 'GEM', 'rel', 2),
                                    categories: ['rel', 'disp'],
                                },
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
                                    label: 'Control system',

                                    single: false,
                                    rollup: 'union',
                                    position: 2,
                                },
                                {
                                    id: 'dissem',
                                    label: 'Dissemination',

                                    single: false,
                                    rollup: 'union',
                                    position: 3,
                                },
                                {
                                    id: 'rel',
                                    label: 'Used By',

                                    single: false,
                                    rollup: 'intersection',
                                    position: 4,
                                },
                                {
                                    id: 'disp',
                                    label: 'Display Only To',

                                    single: false,
                                    rollup: 'intersection',
                                    position: 5,
                                },
                            ],
                        },
                        // The two values of one category that cannot go together.
                        rules: [
                            {
                                id: 'np-excludes-do',
                                name: 'NOPOST excludes DISPLAY ONLY',
                                action: 'exclusive',
                                target: ['NP', 'DO'],
                                rank: ['NP', 'DO'],
                                message:
                                    'NOPOST cannot be combined with DISPLAY ONLY.',
                            },
                            // A USE BY list starts with RED: the engine infers it.
                            {
                                id: 'rel-starts-with-red',
                                name: 'USE BY starts with RED',
                                when: 'USE',
                                action: 'add',
                                target: 'RED',
                                category: 'rel',
                            },
                        ],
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
                                        {
                                            category: 'dissem',
                                            separator: '/',
                                            // The country lists are written only
                                            // under their own dissemination value.
                                            phrases: [
                                                {
                                                    head: 'USE',
                                                    separator: ' ',
                                                    fields: [
                                                        {
                                                            category: 'rel',
                                                            separator: ', ',
                                                        },
                                                    ],
                                                },
                                                {
                                                    head: 'DO',
                                                    separator: ' ',
                                                    fields: [
                                                        {
                                                            category: 'disp',
                                                            separator: ', ',
                                                        },
                                                    ],
                                                },
                                            ],
                                        },
                                    ],
                                },
                            ],
                        },
                    },
                },
            },
        }),
    );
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

const START = 'SEALED//SX/TX//NOPOST';

/** Mount a field holding START and open its list, browsing. */
async function open(kind: 'marking' | 'tags') {
    const tag = kind === 'tags' ? 'input' : 'textarea';
    root.innerHTML = `<input type="hidden" id="doc" data-ezclassify-marking /><label for="f">Marking</label><${tag} id="f" data-ezclassify-controller="${kind}" data-ezclassify-bound-to="doc"></${tag}>`;
    forms = new EzClassifyUI(asContext((await createContext()) as never), {
        root,
    });
    await wait();
    await forms.store.publishRendered('doc', START);
    await wait();
    const host = document.getElementById('f') as HTMLElement;
    const input =
        kind === 'tags'
            ? root.querySelector<HTMLInputElement>('.tag-input-filter')!
            : (host as HTMLTextAreaElement);
    input.focus();
    press(input, 'ArrowDown');
    await wait(100);
    expect(openSurface()).not.toBeNull();
    const stored = () =>
        forms!.store
            .get('doc')
            .assertions.map((a: Assertion) => a.conceptId)
            .sort();
    return { input, stored };
}

async function pick(label: string): Promise<void> {
    rowFor(label)!.click();
    await wait(100);
}

const checked = (label: string) =>
    rowFor(label)?.getAttribute('aria-selected') === 'true';

const ruleShown = () =>
    openSurface()?.querySelector('.ez-composer__result')?.textContent ?? '';
const fixRows = () =>
    [
        ...(openSurface()?.querySelectorAll<HTMLElement>(
            '[role="option"][data-kind="fix"]',
        ) ?? []),
    ].map((r) => r.textContent?.trim());

describe.each(['marking', 'tags'] as const)('a pick in %s', (kind) => {
    it('adds within a category with its separator, leaves exactly the marking, and a second press removes it', async () => {
        const { input } = await open(kind);
        await pick('USE BY');
        expect(resultValue()).toBe('SEALED//SX/TX//NOPOST/USE BY RED');
        // Exactly the rendering: no trailing separator or space.
        if (kind === 'marking') {
            expect(input.value).toBe('SEALED//SX/TX//NOPOST/USE BY');
        } else {
            expect(input.value).toBe('');
        }
        expect(checked('USE BY')).toBe(true);

        await pick('USE BY');
        expect(resultValue()).toBe(START);
        if (kind === 'marking') expect(input.value).toBe(START);
        // Removed, it stays listed, unchecked, to be added back.
        expect(rowFor('USE BY')).toBeDefined();
        expect(checked('USE BY')).toBe(false);
    });

    it('applies a pick that breaks a rule, shows the rule and its fixes, and reads as picked', async () => {
        const { input, stored } = await open(kind);
        await pick('DISPLAY ONLY');
        // Applied, not refused: the draft holds both, and says what is wrong.
        if (kind === 'marking') {
            expect(input.value).toBe('SEALED//SX/TX//NOPOST/DISPLAY ONLY');
        }
        expect(checked('DISPLAY ONLY')).toBe(true);
        expect(checked('NOPOST')).toBe(true);
        expect(ruleShown()).toContain(
            'NOPOST cannot be combined with DISPLAY ONLY.',
        );
        expect(fixRows()).toEqual(
            expect.arrayContaining(['Remove NOPOST', 'Remove DISPLAY ONLY']),
        );
        // A second press takes it back out.
        await pick('DISPLAY ONLY');
        expect(checked('DISPLAY ONLY')).toBe(false);
        expect(ruleShown()).not.toContain('cannot be combined');
        expect(stored()).toEqual(['NP', 'S', 'SX', 'TX']);
    });

    it('after a removal, adds a new category value with the separator between categories', async () => {
        const { input, stored } = await open(kind);
        await pick('NOPOST');
        expect(resultValue()).toBe('SEALED//SX/TX');
        await pick('USE BY');
        expect(resultValue()).toBe('SEALED//SX/TX//USE BY RED');
        if (kind === 'marking') {
            expect(input.value).toBe('SEALED//SX/TX//USE BY');
        }
        expect(checked('USE BY')).toBe(true);
        // Nothing is stored until the commit.
        expect(stored()).toEqual(['NP', 'S', 'SX', 'TX']);
    });
});

describe.each(['marking', 'tags'] as const)(
    'a list the draft calls for, in %s',
    (kind) => {
        it('lists every concept of a category offered once the draft calls for it, a concept in two categories under each', async () => {
            await open(kind);
            await pick('NOPOST');
            await pick('USE BY');
            await wait(100);
            // The Used By list is offered now, all of it: not only a
            // country the draft already holds.
            const inGroup = (group: string) =>
                [
                    ...(openSurface()?.querySelectorAll<HTMLElement>(
                        '[role="group"]',
                    ) ?? []),
                ]
                    .find((g) =>
                        g
                            .querySelector('.ez-composer__group-label')
                            ?.textContent?.includes(group),
                    )
                    ?.querySelectorAll('.ez-composer__short');
            const rel = [...(inGroup('Used By') ?? [])].map(
                (e) => e.textContent,
            );
            // Exactly one row per concept, though the draft and the list
            // offered for it both hold RED.
            expect([...rel].sort()).toEqual(['ASH', 'GEM', 'RED']);
            const ids = [
                ...(openSurface()?.querySelectorAll<HTMLElement>(
                    '[role="option"]',
                ) ?? []),
            ].map((r) => r.id);
            expect(new Set(ids).size).toBe(ids.length);
            // RED is there because the engine infers it. The draft states
            // what the user picked; "Saves as" shows the RED, and its row is
            // marked inferred.
            expect(resultValue()).toBe('SEALED//SX/TX//USE BY RED');
            if (kind === 'marking') {
                expect(
                    document.querySelector<HTMLTextAreaElement>('#f')!.value,
                ).toBe('SEALED//SX/TX//USE BY');
            }
            const red = rowFor('RED')!;
            expect(red.classList).toContain('ez-composer__row--inferred');
            expect(red.textContent).toContain('inferred');

            await pick('ASH');
            expect(resultValue()).toBe('SEALED//SX/TX//USE BY RED, ASH');
            expect(checked('ASH')).toBe(true);
        });
    },
);

describe('the engine calls one keystroke makes', () => {
    /** Type `text` into the draft the way a keystroke does. */
    async function type(
        input: HTMLInputElement | HTMLTextAreaElement,
        text: string,
    ) {
        input.value = text;
        input.setSelectionRange(text.length, text.length);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(100);
    }

    it('reads a whole draft with one process call, and asks once more of each kind what its new facts offer', async () => {
        const { input } = await open('marking');
        const engine = forms!.engine;
        const process = vi.spyOn(engine, 'process');
        const validate = vi.spyOn(engine, 'validate');
        const suggest = vi.spyOn(engine, 'suggest');

        // A separator ends the word, so nothing is being searched for.
        await type(input, 'SEALED//SX/TX//USE BY/');

        const reads = process.mock.calls.filter(
            ([, options]) => !(options as { suggestFor?: string[] }).suggestFor,
        );
        expect(reads).toHaveLength(1);
        expect(reads[0][0]).toBe('SEALED//SX/TX//USE BY/');
        expect(validate).not.toHaveBeenCalled();
        // USE BY is new, so the list asks what the draft offers now: each
        // single-choice category without its own facts, in one process
        // call, and the other categories beside every fact.
        expect(
            process.mock.calls.filter(
                ([, options]) =>
                    (options as { suggestFor?: string[] }).suggestFor,
            ),
        ).toHaveLength(1);
        expect(suggest).toHaveBeenCalledTimes(1);
        expect(suggest.mock.calls[0][0] as Assertion[]).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ conceptId: 'USE' }),
            ]),
        );
    });

    it('asks nothing beyond the read when a keystroke changes no fact, and the read carries no picker options', async () => {
        const { input } = await open('marking');
        const engine = forms!.engine;
        const process = vi.spyOn(engine, 'process');
        const suggest = vi.spyOn(engine, 'suggest');

        await type(input, `${START}/`);

        expect(process).toHaveBeenCalledTimes(1);
        expect(process.mock.calls[0][1]).not.toHaveProperty('suggestFor');
        expect(await process.mock.results[0].value).not.toHaveProperty(
            'suggestionsFor',
        );
        expect(suggest).not.toHaveBeenCalled();
    });

    it('reads an additive draft with one read of the text and one process call', async () => {
        const { input } = await open('tags');
        const engine = forms!.engine;
        const process = vi.spyOn(engine, 'process');
        const validate = vi.spyOn(engine, 'validate');

        await type(input, 'UNRESTRICTED ');

        expect(validate).toHaveBeenCalledTimes(1);
        const reads = process.mock.calls.filter(
            ([, asked]) => !(asked as { suggestFor?: string[] }).suggestFor,
        );
        expect(reads).toHaveLength(1);
        // The typed level replaces the held one; the rest of the value goes
        // beside the text as facts already chosen.
        const [text, options] = reads[0];
        expect(text).toBe('UNRESTRICTED ');
        expect(
            (options as { assertions?: Assertion[] }).assertions
                ?.map((a) => a.conceptId)
                .sort(),
        ).toEqual(['NP', 'SX', 'TX']);
        expect(options).not.toHaveProperty('suggestFor');
        expect(resultValue()).toBe('UNRESTRICTED//SX/TX//NOPOST');
    });
});
