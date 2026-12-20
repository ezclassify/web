import { textOffsets } from '../text-offsets';
/**
 * Unmarked text against the demo runtime's own engine.
 *
 * `marked-text-unmarked.spec.ts` drives the field through every branch with a
 * stand-in that works its answers out the way the engine does. This file asks
 * the engine itself: one small scheme, sent through the draft door under each
 * way a scheme states its part requirement, and a marked text field that must
 * paint exactly the spans the runtime's scan returns. It also holds the offsets
 * to account on text whose characters are not ASCII, and reads whether the
 * whole has category requirements from the runtime's scheme summary.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { EzClassifyClient } from '@ezclassify/rest-client';
import { asContext } from '../../test-fixtures/as-context';
import {
    connectDemoContext,
    demoRuntimeSettled,
} from '../../../../test-support/demo-runtime';
import { EzClassifyUI } from '../ezclassify-ui';

/** How a draft states its part requirement; `none` declares no parts. */
type Requirement = 'none' | 'optional' | 'always' | 'whole' | 'part';

const REQUIRED: Record<Exclude<Requirement, 'none'>, unknown> = {
    optional: false,
    always: true,
    whole: { when: { present: 'whole' } },
    part: { when: { present: 'part' } },
};

/**
 * One level (LOW below HIGH) and one tag category, a part written in square
 * brackets at the start of a paragraph, and the scheme's own words for a whole
 * and a part.
 */
function draftScheme(
    requirement: Requirement,
    options: { tagRequiredWhenHigh?: boolean } = {},
) {
    return {
        scheme: {
            id: `unmarked-${requirement}`,
            version: '1.0.0',
            name: 'Unmarked text',
            description: 'Unmarked text under one part requirement.',
            scopes: [{ id: 'banner', label: 'Banner' }],
            default_scope: 'banner',
            requirements: [
                { id: 'level-required', all_of: ['level'] },
                ...(options.tagRequiredWhenHigh
                    ? [
                          {
                              id: 'high-tag',
                              all_of: ['tag'],
                              when: 'HIGH',
                              applies_to: 'whole',
                          },
                      ]
                    : []),
            ],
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
                        id: 'tag',
                        label: 'Tag',

                        single: false,
                        rollup: 'union',
                        position: 1,
                    },
                ],
                concepts: [
                    {
                        id: 'LOW',
                        name: 'Low',
                        views: { default: 'LOW' },
                        categories: ['level'],
                        rank: 'bottom',
                    },
                    {
                        id: 'HIGH',
                        name: 'High',
                        views: { default: 'HIGH' },
                        categories: ['level'],
                        rank: { above: 'LOW' },
                    },
                    {
                        id: 'TAG-A',
                        name: 'Tag A',
                        views: { default: 'TAG-A' },
                        categories: ['tag'],
                    },
                ],
            },
            render: {
                default: 'default',
                formats: [
                    {
                        id: 'default',
                        surface: 'banner',
                        mode: 'inline',
                        view: 'default',
                        separator: '/',
                        fields: [
                            { category: 'level', separator: '/' },
                            { category: 'tag', separator: '/' },
                        ],
                    },
                ],
            },
            whole: { called: { singular: 'header' } },
            ...(requirement === 'none'
                ? {}
                : {
                      part: {
                          called: { singular: 'clause' },
                          embedded: [
                              {
                                  pattern: '\\[([^\\]]+)\\]',
                                  template: '[{marking}] ',
                              },
                          ],
                          required: REQUIRED[requirement],
                      },
                  }),
        },
    };
}

async function connect(
    requirement: Requirement,
    options?: { tagRequiredWhenHigh?: boolean },
): Promise<EzClassifyClient> {
    return (await connectDemoContext({
        draft: { scheme: draftScheme(requirement, options) },
    })) as unknown as EzClassifyClient;
}

const FORM = `<form id="root">
    <input id="doc" data-ezclassify-controller="marking" value="">
    <textarea id="body" data-ezclassify-controller="marked-textarea" data-ezclassify-part-of="doc"></textarea>
</form>`;

let ui: EzClassifyUI | undefined;
afterEach(() => {
    ui?.destroy();
    ui = undefined;
    document.body.innerHTML = '';
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Let debounces run out, then wait for the runtime to stop being asked. */
async function settle() {
    await wait(450);
    await demoRuntimeSettled();
    await wait(60);
    await demoRuntimeSettled();
}

async function mount(client: EzClassifyClient) {
    document.body.innerHTML = FORM;
    const root = document.querySelector<HTMLElement>('#root')!;
    const ready = new Promise<void>((resolve) =>
        root.addEventListener('ezclassify:ready', () => resolve(), {
            once: true,
        }),
    );
    ui = new EzClassifyUI(asContext(client), { root });
    await ready;
    await settle();
    return { root, body: root.querySelector<HTMLTextAreaElement>('#body')! };
}

async function type(field: HTMLTextAreaElement, text: string) {
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
}

/** Type a whole into the marking field and commit it with Enter. */
async function commitWhole(root: HTMLElement, text: string) {
    const editor = root
        .querySelector('#doc')!
        .closest('.marking-field-wrap')!
        .querySelector<HTMLTextAreaElement>('textarea.marking-field-host')!;
    editor.focus();
    editor.value = text;
    editor.setSelectionRange(text.length, text.length);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    editor.dispatchEvent(
        new KeyboardEvent('keydown', {
            key: 'Enter',
            bubbles: true,
            cancelable: true,
        }),
    );
    await settle();
}

/** The text the field paints as unmarked, one entry per painted run. */
function painted(root: HTMLElement): string[] {
    return [...root.querySelectorAll('.marked-textarea-unmarked')].map(
        (el) => el.textContent ?? '',
    );
}

/** The text of every span the runtime itself reports as unmarked. */
async function engineUnmarked(
    client: EzClassifyClient,
    text: string,
    document?: { whole?: string },
): Promise<string[]> {
    const outcome = await client.scheme.scan(text, {
        ...(document?.whole && {
            document: { whole: { marking: document.whole } },
        }),
    });
    return outcome.unmarked
        .map(textOffsets(text))
        .map((span) => text.slice(span.start, span.end));
}

const TEXT = 'First paragraph.\n\n[LOW] Second paragraph.\n\nThird paragraph.';

describe('unmarked text, as the demo runtime reports it', () => {
    it.each<[Requirement, string[]]>([
        ['none', []],
        ['optional', []],
        ['always', ['First paragraph.', 'Third paragraph.']],
        // The document carries no whole yet, so nothing is required.
        ['whole', []],
        // The second paragraph's marking is a part.
        ['part', ['First paragraph.', 'Third paragraph.']],
    ])(
        'paints exactly what the runtime reports when parts are required: %s',
        async (requirement, expected) => {
            const client = await connect(requirement);
            const { root, body } = await mount(client);
            await type(body, TEXT);
            expect(await engineUnmarked(client, TEXT)).toEqual(expected);
            expect(painted(root)).toEqual(expected);
            expect(body.validity.valid).toBe(expected.length === 0);
        },
    );

    it('flags text once a whole is present when parts are required with a whole', async () => {
        const client = await connect('whole');
        const { root, body } = await mount(client);
        await type(body, TEXT);
        expect(painted(root)).toEqual([]);

        await commitWhole(root, 'HIGH');
        const expected = ['First paragraph.', 'Third paragraph.'];
        expect(await engineUnmarked(client, TEXT, { whole: 'HIGH' })).toEqual(
            expected,
        );
        expect(painted(root)).toEqual(expected);
        expect(body.validity.valid).toBe(false);
    });

    it('paints the right characters in text that is not ASCII', async () => {
        const text =
            'Café — naïve 😀 résumé.\n\n[LOW] 日本語の段落。\n\nÜber 𝒳 ends here.';
        const client = await connect('always');
        const { root, body } = await mount(client);
        await type(body, text);
        const expected = ['Café — naïve 😀 résumé.', 'Über 𝒳 ends here.'];
        expect(await engineUnmarked(client, text)).toEqual(expected);
        expect(painted(root)).toEqual(expected);
    });
});

describe('whole category requirements, as the runtime summary states them', () => {
    it('says the whole has category requirements when the scheme names some', async () => {
        const client = await connect('always', { tagRequiredWhenHigh: true });
        expect(client.scheme.getScheme().hasWholeCategoryRequirements).toBe(
            true,
        );
    });

    it('says it has none when the scheme names none', async () => {
        const client = await connect('always');
        expect(client.scheme.getScheme().hasWholeCategoryRequirements).toBe(
            false,
        );
    });
});
