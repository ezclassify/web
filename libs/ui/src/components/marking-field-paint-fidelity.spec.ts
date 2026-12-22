/**
 * Display-integrity tests for MarkingField's at-rest paint.
 *
 * One invariant, and it is not negotiable for a marking component: the text the
 * display paints, concatenated in order, is the marking the field holds: every
 * separator, every category prefix, every hyphen and space. Color spans may
 * wrap a token's characters; they may never stand in for, reorder, or drop the
 * characters between tokens.
 *
 * The two fixtures exercise a category whose within-category separator comes
 * from the render format while its concepts nest by tier, and a category
 * whose field writes an affix around every value and sorts alphabetically. Both
 * are driven through setAssertions so the ENGINE renders the string and the
 * paint is compared against that, which is exactly the relationship the
 * invariant is about.
 */
import { asContext } from '../../test-fixtures/as-context';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { RemoteContextSchemeEngineAdapter } from '@ezclassify/types';
import { EzClassifyUI } from '../ezclassify-ui';
import { MarkingField } from './marking-field';
import { connectDemoContext } from '../../../../test-support/demo-runtime';

function wait(ms = 60): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
}

/**
 * Tiered example: a `setGroup` category that declares tier separators (so the
 * token tree lays its concepts out as a tiered group) while the concepts in
 * play are plain siblings joined by the format's own "/" concept separator.
 */
async function createTieredEngine(): Promise<RemoteContextSchemeEngineAdapter> {
    return (
        await connectDemoContext({
            draft: {
                scheme: {
                    scheme: {
                        id: 'mf-tiered',
                        version: '1.0.0',
                        name: 'MarkingField tiered-category fixture',
                        description:
                            'MarkingField tiered-category fixture test fixture.',
                        data: {
                            categories: [
                                {
                                    id: 'level',
                                    label: 'Level',

                                    single: true,
                                    rollup: 'max',
                                    position: 0,
                                },
                                {
                                    id: 'setGroup',
                                    label: 'Project Groups',

                                    single: false,
                                    rollup: 'union',
                                    sort: 'position',
                                    position: 1,
                                },
                                {
                                    id: 'dissem',
                                    label: 'Dissemination Control',

                                    single: false,
                                    rollup: 'union',
                                    sort: 'position',
                                    position: 2,
                                },
                            ],
                            concepts: [
                                {
                                    id: 'SEALED',
                                    name: 'Sealed',
                                    views: { default: 'SEALED' },
                                    categories: ['level'],
                                    parents: [],
                                    aliases: [],
                                    position: 0,
                                    rank: 2,
                                },
                                {
                                    id: 'SX',
                                    name: 'Studio X',
                                    views: { default: 'SX' },
                                    categories: ['setGroup'],
                                    parents: [],
                                    aliases: [],
                                    position: 0,
                                    rank: 1,
                                },
                                {
                                    id: 'TX',
                                    name: 'Team X',
                                    views: { default: 'TX' },
                                    categories: ['setGroup'],
                                    parents: [],
                                    aliases: [],
                                    position: 1,
                                    rank: 1,
                                },
                                {
                                    id: 'NOPOST',
                                    name: 'No Posting',
                                    views: { default: 'NOPOST' },
                                    categories: ['dissem'],
                                    parents: [],
                                    aliases: [],
                                    position: 0,
                                    rank: 1,
                                },
                            ],
                        },
                        rules: [],
                        render: {
                            default: 'banner',
                            formats: [
                                {
                                    id: 'banner',
                                    surface: 'marking',
                                    mode: 'inline',
                                    view: 'default',
                                    separator: '//',
                                    fields: [
                                        { category: 'level', separator: '/' },
                                        {
                                            category: 'setGroup',
                                            separator: '/',
                                            tiers: [
                                                {
                                                    tier: 'subcontrol',
                                                    attached_by: '-',
                                                },
                                                {
                                                    tier: 'subcompartment',
                                                    attached_by: ' ',
                                                },
                                            ],
                                        },
                                        { category: 'dissem', separator: '/' },
                                    ],
                                },
                            ],
                        },
                    },
                },
            },
        })
    ).scheme as RemoteContextSchemeEngineAdapter;
}

/**
 * Prefixed example: `specified_category` puts an "ID-" prefix back on render
 * (the prefix is a property of the CATEGORY, not of any concept's view) and
 * `dissem` sorts alphabetically, which puts the multi-word "LAB ONLY" ahead of
 * "NOPOST" even though its concept position is higher.
 */
async function createPrefixedEngine(): Promise<RemoteContextSchemeEngineAdapter> {
    return (
        await connectDemoContext({
            draft: {
                scheme: {
                    scheme: {
                        id: 'mf-prefixed',
                        version: '1.0.0',
                        name: 'MarkingField prefixed-category fixture',
                        description:
                            'MarkingField prefixed-category fixture test fixture.',
                        data: {
                            categories: [
                                {
                                    id: 'bay_designator',
                                    label: 'BAY Designator',

                                    single: true,
                                    rollup: 'union',
                                    position: 0,
                                },
                                {
                                    id: 'specified_category',
                                    label: 'BAY Specified Category',

                                    single: false,
                                    rollup: 'union',
                                    sort: 'alphabetical',
                                    position: 1,
                                },
                                {
                                    id: 'basic_category',
                                    label: 'BAY Basic Category',

                                    single: false,
                                    rollup: 'union',
                                    sort: 'alphabetical',
                                    position: 2,
                                },
                                {
                                    id: 'dissem',
                                    label: 'Limited Dissemination Control',

                                    single: false,
                                    rollup: 'union',
                                    sort: 'alphabetical',
                                    position: 3,
                                },
                            ],
                            concepts: [
                                {
                                    id: 'BAY',
                                    name: 'Controlled Unrestricted Information',
                                    views: { default: 'BAY' },
                                    categories: ['bay_designator'],
                                    parents: [],
                                    aliases: [],
                                    position: 0,
                                    rank: 1,
                                },
                                {
                                    id: 'DESIGN',
                                    name: 'Design Notes',
                                    views: { default: 'DESIGN' },
                                    categories: ['basic_category'],
                                    parents: [],
                                    aliases: [],
                                    position: 2,
                                    rank: 1,
                                },
                                {
                                    id: 'PLAN',
                                    name: 'Project Plan',
                                    views: { default: 'PLAN' },
                                    categories: [
                                        'basic_category',
                                        'specified_category',
                                    ],
                                    parents: [],
                                    aliases: [],
                                    position: 4,
                                    rank: 1,
                                },
                                {
                                    id: 'NOPOST',
                                    name: 'No Posting',
                                    views: { default: 'NOPOST' },
                                    categories: ['dissem'],
                                    parents: [],
                                    aliases: [],
                                    position: 0,
                                    rank: 1,
                                },
                                {
                                    id: 'LAB-ONLY',
                                    name: 'Lab Staff Only',
                                    views: { default: 'LAB ONLY' },
                                    categories: ['dissem'],
                                    parents: [],
                                    aliases: [],
                                    position: 1,
                                    rank: 1,
                                },
                                // Deliberately a two-letter label that also occurs
                                // INSIDE two other labels rendered next to it
                                // ("NOPOST", "LAB ONLY"): the paint must underline
                                // this concept's own occurrence and nothing else.
                                {
                                    id: 'ONSITE',
                                    name: 'On-Site Access Only',
                                    views: { default: 'ON' },
                                    categories: ['dissem'],
                                    parents: [],
                                    aliases: [],
                                    position: 2,
                                    rank: 1,
                                },
                            ],
                        },
                        rules: [],
                        render: {
                            default: 'banner',
                            formats: [
                                {
                                    id: 'banner',
                                    surface: 'marking',
                                    mode: 'inline',
                                    view: 'default',
                                    separator: '//',
                                    joins: [
                                        {
                                            between: [
                                                'specified_category',
                                                'basic_category',
                                            ],
                                            separator: '/',
                                        },
                                    ],
                                    fields: [
                                        {
                                            category: 'bay_designator',
                                            separator: '/',
                                        },
                                        {
                                            category: 'specified_category',
                                            separator: '/',
                                            each: { prefix: 'ID-' },
                                        },
                                        {
                                            category: 'basic_category',
                                            separator: '/',
                                        },
                                        { category: 'dissem', separator: '/' },
                                    ],
                                },
                            ],
                        },
                    },
                },
            },
        })
    ).scheme as RemoteContextSchemeEngineAdapter;
}

let root: HTMLDivElement;
let forms: EzClassifyUI | null = null;

async function mount(
    engine: RemoteContextSchemeEngineAdapter,
): Promise<{ input: HTMLTextAreaElement; field: MarkingField }> {
    root.innerHTML =
        '<textarea id="mf" data-ezclassify-controller="marking"></textarea>';
    forms = new EzClassifyUI(asContext(engine as never), { root });
    await wait();
    const input = document.getElementById('mf') as HTMLTextAreaElement;
    const field = forms.components.get(input) as MarkingField;
    expect(field).toBeInstanceOf(MarkingField);
    return { input, field };
}

/** Assert the assertions, then blur so the display paints its at-rest form. */
async function rest(
    input: HTMLTextAreaElement,
    field: MarkingField,
    assertions: { conceptId: string; categoryId: string }[],
): Promise<HTMLDivElement> {
    field.setAssertions(
        assertions.map((a) => ({
            ...a,
            confidence: 'certain' as const,
            source: 'test',
        })),
    );
    await wait();
    input.dispatchEvent(new FocusEvent('blur'));
    await wait(200);
    return root.querySelector('.marking-field-display') as HTMLDivElement;
}

beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
    Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
    forms?.destroy();
    forms = null;
    root.remove();
    vi.restoreAllMocks();
});

describe('MarkingField at-rest paint fidelity', () => {
    it('paints unrecognized text even when the reading has no assertions', async () => {
        const { input, field } = await mount(await createPrefixedEngine());
        await field.setValue('UNKNOWN-MARKING');
        input.dispatchEvent(new FocusEvent('blur'));
        await wait(200);
        expect(field.getAssertions()).toEqual([]);
        expect(input.value).toBe('UNKNOWN-MARKING');
        expect(root.querySelector('.marking-field-display')?.textContent).toBe(
            input.value,
        );
        expect(root.querySelector('[data-ezclassify-invalid]')).not.toBeNull();
    });
    it('paints the single "/" between two concepts of the same category, not a space', async () => {
        const { input, field } = await mount(await createTieredEngine());
        const display = await rest(input, field, [
            { conceptId: 'SEALED', categoryId: 'level' },
            { conceptId: 'SX', categoryId: 'setGroup' },
            { conceptId: 'TX', categoryId: 'setGroup' },
            { conceptId: 'NOPOST', categoryId: 'dissem' },
        ]);

        expect(input.value).toBe('SEALED//SX/TX//NOPOST');
        expect(display.textContent).toBe('SEALED//SX/TX//NOPOST');
    });

    it("keeps a category's concept prefix and its alphabetical order in the paint", async () => {
        const { input, field } = await mount(await createPrefixedEngine());
        const display = await rest(input, field, [
            { conceptId: 'BAY', categoryId: 'bay_designator' },
            { conceptId: 'PLAN', categoryId: 'specified_category' },
            { conceptId: 'DESIGN', categoryId: 'basic_category' },
            { conceptId: 'NOPOST', categoryId: 'dissem' },
            { conceptId: 'LAB-ONLY', categoryId: 'dissem' },
        ]);

        expect(input.value).toBe('BAY//ID-PLAN/DESIGN//LAB ONLY/NOPOST');
        expect(display.textContent).toBe(
            'BAY//ID-PLAN/DESIGN//LAB ONLY/NOPOST',
        );
    });

    it("colors a value's own framing with it, and leaves separators plain text", async () => {
        const { input, field } = await mount(await createPrefixedEngine());
        const display = await rest(input, field, [
            { conceptId: 'BAY', categoryId: 'bay_designator' },
            { conceptId: 'PLAN', categoryId: 'specified_category' },
            { conceptId: 'DESIGN', categoryId: 'basic_category' },
            { conceptId: 'NOPOST', categoryId: 'dissem' },
            { conceptId: 'LAB-ONLY', categoryId: 'dissem' },
        ]);

        // Every painted run is a real token run in reading order. "ID-" is the
        // category's per-value prefix, carried by the token tree as the value's
        // `each` affix, so it is painted with the value it frames.
        const runs = Array.from(
            display.querySelectorAll('.marking-field-token-run'),
        ).map((r) => r.textContent);
        expect(runs).toEqual([
            'BAY',
            'ID-PLAN',
            'DESIGN',
            'LAB',
            'ONLY',
            'NOPOST',
        ]);
        // Multi-word labels split into per-word runs and leave spaces undecorated.
        for (const run of runs) expect(run).not.toMatch(/^\s*$/);
        // Text outside token spans consists only of separators.
        const outside = Array.from(display.childNodes)
            .filter((n) => n.nodeType === Node.TEXT_NODE)
            .map((n) => n.textContent);
        expect(outside).toEqual(['//', '/', '//', '/']);
        expect(input.value).toBe('BAY//ID-PLAN/DESIGN//LAB ONLY/NOPOST');
    });

    it('never paints a short token label where it only occurs inside a longer word', async () => {
        const { input, field } = await mount(await createPrefixedEngine());
        const display = await rest(input, field, [
            { conceptId: 'BAY', categoryId: 'bay_designator' },
            { conceptId: 'NOPOST', categoryId: 'dissem' },
            { conceptId: 'LAB-ONLY', categoryId: 'dissem' },
            { conceptId: 'ONSITE', categoryId: 'dissem' },
        ]);

        expect(input.value).toBe('BAY//LAB ONLY/NOPOST/ON');
        expect(display.textContent).toBe('BAY//LAB ONLY/NOPOST/ON');
        // "ON" underlines its own token at the end, never the "ON" inside
        // "ONLY" or the one inside "NOPOST".
        const runs = Array.from(
            display.querySelectorAll('.marking-field-token-run'),
        ).map((r) => r.textContent);
        expect(runs).toEqual(['BAY', 'LAB', 'ONLY', 'NOPOST', 'ON']);
    });
});
