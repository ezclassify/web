/**
 * @vitest-environment jsdom
 *
 * A crosswalk handbook over crosswalks the demo runtime describes: its own
 * Cedar Valley crosswalk, and a draft one with a cross-field selection, since
 * no built-in crosswalk has one. The runtime writes every fact and every
 * selection trigger as handbook text, and the handbook prints that text as it
 * arrives: each mapping's source, each target, and each candidate's trigger, in
 * the order the runtime lists them.
 * `crosswalk-handbook.spec.ts` covers the layout over a fixture Context.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
    ContextAdapter,
    ContextCrosswalkDescriptor,
} from '@ezclassify/types';
import { asContext } from '../../test-fixtures/as-context';
import {
    connectDemoContext,
    type DemoContextTarget,
} from '../../../../test-support/demo-runtime';
import { CrosswalkHandbook } from './crosswalk-handbook';

// `?inline` CSS imports are empty under vitest; give the shared sheet its text.
vi.mock('./component-utils.css?inline', () => ({
    default: '.ez-sr-only { position: absolute; }',
}));

afterEach(() => {
    document.body.replaceChildren();
});

function text(el: Element | null | undefined): string {
    return (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** A scheme of one or two categories, each concept written as its own id. */
function scheme(id: string, categories: Record<string, string[]>) {
    return {
        scheme: {
            id,
            version: '1.0.0',
            name: id,
            description: `The ${id} scheme.`,
            data: {
                categories: Object.keys(categories).map((category, i) => ({
                    id: category,
                    label: category[0].toUpperCase() + category.slice(1),
                    required: false,
                    single: category === 'level',
                    rollup: category === 'level' ? 'max' : 'union',
                    position: i,
                })),
                concepts: Object.entries(categories).flatMap(
                    ([category, ids]) =>
                        ids.map((concept, i) => ({
                            id: concept,
                            name: concept[0] + concept.slice(1).toLowerCase(),
                            views: { default: concept },
                            categories: [category],
                            ...(category === 'level'
                                ? {
                                      rank:
                                          i === 0
                                              ? 'bottom'
                                              : { above: ids[i - 1] },
                                  }
                                : {}),
                        })),
                ),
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
                        fields: Object.keys(categories).map((category) => ({
                            category,
                            separator: '/',
                        })),
                    },
                ],
            },
        },
    };
}

const fact = (category: string, concept: string) => ({ category, concept });

/** Two schemes and a crosswalk with one first-match selection between them. */
const SELECTING: DemoContextTarget = {
    draft: {
        schemes: [
            {
                key: 'source',
                scheme: scheme('source', {
                    level: ['OPEN', 'SENSITIVE'],
                    handling: ['EXPORT'],
                }),
            },
            {
                key: 'target',
                scheme: scheme('target', { level: ['OPEN', 'SENSITIVE'] }),
            },
        ],
        primaryScheme: 'source',
        crosswalks: [
            {
                crosswalk: {
                    id: 'source-to-target',
                    version: '1.0.0',
                    name: 'Source to target',
                    source_scheme: { id: 'source', version: '1.0.0' },
                    target_scheme: { id: 'target', version: '1.0.0' },
                    mappings: [
                        {
                            id: 'open',
                            source: fact('level', 'OPEN'),
                            targets: [fact('level', 'OPEN')],
                            disposition: 'carry',
                            reason: 'Open material is open in both schemes.',
                        },
                    ],
                    selections: [
                        {
                            id: 'handling',
                            strategy: 'first-match',
                            candidates: [
                                {
                                    id: 'open-export',
                                    when: { all: [fact('level', 'OPEN')] },
                                    sources: [fact('handling', 'EXPORT')],
                                    targets: [fact('level', 'OPEN')],
                                    disposition: 'carry',
                                    reason: 'Export handling on open material stays open.',
                                },
                                {
                                    id: 'otherwise',
                                    reason: 'Anything else carries its level alone.',
                                    mappings: [
                                        {
                                            id: 'sensitive',
                                            source: fact('level', 'SENSITIVE'),
                                            targets: [
                                                fact('level', 'SENSITIVE'),
                                            ],
                                            disposition: 'carry',
                                            reason: 'Sensitive is sensitive in both schemes.',
                                        },
                                    ],
                                },
                            ],
                        },
                    ],
                },
            },
        ],
    },
};

/**
 * Mount a handbook over `target`'s only crosswalk and check that it prints the
 * runtime's text for every mapping and selection candidate.
 *
 * @returns The crosswalk the runtime described
 */
async function expectEngineText(
    target: DemoContextTarget,
): Promise<ContextCrosswalkDescriptor> {
    const client = await connectDemoContext(target);
    try {
        const context: ContextAdapter = asContext(client);
        const [crosswalk] = (await context.describeCrosswalks()) as [
            ContextCrosswalkDescriptor,
        ];

        const host = document.createElement('div');
        document.body.appendChild(host);
        await new CrosswalkHandbook().init(host, context, {
            injectStyles: false,
        });
        const root = host.querySelector('.ez-crosswalk-handbook')!;

        // Each side of a mapping reads `Category: Concept` in the schemes'
        // own names, and the handbook adds nothing to it.
        const sources = [
            ...root.querySelectorAll(
                '.ez-crosswalk-handbook__list:not(.ez-crosswalk-handbook__list--nested) > .ez-crosswalk-handbook__mapping .ez-crosswalk-handbook__source',
            ),
        ].map(text);
        expect(sources).toEqual(crosswalk.mappings.map((m) => m.source));
        for (const source of sources) expect(source).toMatch(/^[^:]+: .+/);

        const mappings = [
            ...crosswalk.mappings,
            ...crosswalk.selections.flatMap((selection) =>
                selection.candidates.flatMap((c) => c.mappings ?? []),
            ),
        ];
        for (const mapping of mappings) {
            const row = root.querySelector(
                `.ez-crosswalk-handbook__mapping[data-mapping-id="${mapping.id}"]`,
            )!;
            expect(
                text(row.querySelector('.ez-crosswalk-handbook__source')),
            ).toBe(mapping.source);
            for (const target of mapping.targets ?? []) {
                expect(text(row)).toContain(target);
            }
        }

        const triggers = [
            ...root.querySelectorAll('.ez-crosswalk-handbook__trigger'),
        ].map(text);
        expect(triggers).toEqual(
            crosswalk.selections.flatMap((selection) =>
                selection.candidates.map((candidate) => candidate.trigger),
            ),
        );
        for (const candidate of crosswalk.selections.flatMap(
            (selection) => selection.candidates,
        )) {
            const row = root.querySelector(
                `.ez-crosswalk-handbook__candidate[data-candidate-id="${candidate.id}"]`,
            )!;
            for (const target of candidate.targets ?? []) {
                expect(text(row)).toContain(target);
            }
        }
        return crosswalk;
    } finally {
        client.destroy();
    }
}

describe('the crosswalk handbook over the demo runtime', () => {
    it('prints the engine’s own text for every mapping of a built-in crosswalk', async () => {
        const crosswalk = await expectEngineText({
            contextId: 'cedar-valley-handling-to-protection',
        });
        expect(crosswalk.mappings.length).toBeGreaterThan(0);
    });

    it('prints the engine’s own trigger sentence for every selection candidate', async () => {
        const crosswalk = await expectEngineText(SELECTING);
        const candidates = crosswalk.selections.flatMap((s) => s.candidates);
        expect(candidates.map((c) => c.id)).toEqual([
            'open-export',
            'otherwise',
        ]);
        for (const candidate of candidates) {
            expect(candidate.trigger.length).toBeGreaterThan(0);
        }
    });
});
