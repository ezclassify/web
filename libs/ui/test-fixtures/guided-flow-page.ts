/**
 * A guided flow over a small two-category scheme, mounted on the page it is
 * imported into, for browser checks of the flow's own pointer and focus
 * behavior. The scheme answers in the page, so the flow sends nothing over the
 * wire.
 */

import { DecisionFlow } from '../src/components/decision-flow';
import { schemeOnlyContext } from './context-doubles';
import { mockRenderFormats } from '../src/render-format-layout-mock';

interface Concept {
    id: string;
    name: string;
    views: { default: string };
    categories: string[];
    parents: string[];
    aliases: string[];
    position: number;
}

const concepts: Concept[] = [
    ['SCOPE_NONE', 'None', 'S:N', 'scope', 1],
    ['SCOPE_PARTIAL', 'Partial', 'S:P', 'scope', 2],
    ['SCOPE_FULL', 'Full', 'S:F', 'scope', 3],
    ['IMPACT_LOW', 'Low', 'I:L', 'impact', 1],
    ['IMPACT_HIGH', 'High', 'I:H', 'impact', 2],
].map(([id, name, view, category, position]) => ({
    id: id as string,
    name: name as string,
    views: { default: view as string },
    categories: [category as string],
    parents: [],
    aliases: [],
    position: position as number,
}));

const formats = [
    {
        id: 'default',
        categoryOrder: ['scope', 'impact'],
        separator: '/',
        categorySeparator: '/',
        view: 'default',
    },
];

const scheme = {
    name: 'Steps',
    categories: [
        { id: 'scope', label: 'Scope', single: true, required: false },
        { id: 'impact', label: 'Impact', single: true, required: false },
    ],
    concepts,
    formats,
    scopes: [],
    defaultOutputFormat: 'default',
};

interface Held {
    conceptId: string;
    categoryId: string;
}

const written = (held: readonly Held[]) =>
    held
        .map(
            (a) =>
                concepts.find((c) => c.id === a.conceptId)?.views.default ??
                a.conceptId,
        )
        .join('/');

const suggestions = () =>
    concepts.map((c) => ({
        kind: 'concept' as const,
        conceptId: c.id,
        categoryId: c.categories[0],
        label: c.views.default,
        name: c.name,
        group: c.categories[0],
    }));

const engine = {
    getScheme: () => scheme,
    getSchemeMeta: () => ({
        id: 'steps',
        version: '1.0',
        name: scheme.name,
        defaultOutputFormat: 'default',
        formats: mockRenderFormats(formats as never),
        scopes: [],
    }),
    listCategories: () => scheme.categories,
    getConceptsInCategory: (categoryId: string) =>
        concepts.filter((c) => c.categories.includes(categoryId)),
    render: (held: Held[]) => ({
        rendered: written(held),
        assessment: {
            emitted: [],
            omitted: [],
            collapsed: [],
            conflicts: [],
            unrepresentable: [],
        },
    }),
    process: (
        input: string,
        options?: { assertions?: Held[]; suggestFor?: string[] },
    ) => {
        const held =
            options?.assertions ??
            input
                .split('/')
                .map((token) =>
                    concepts.find((c) => c.views.default === token.trim()),
                )
                .filter((c): c is Concept => !!c)
                .map((c) => ({
                    conceptId: c.id,
                    categoryId: c.categories[0],
                    confidence: 'certain',
                    source: 'parse',
                }));
        const result = {
            assertions: [...held],
            rendered: options?.assertions ? written(held) : input,
            valid: true,
        };
        const named = options?.suggestFor;
        if (!named) return result;
        return {
            ...result,
            suggestionsFor: Object.fromEntries(
                named.map((categoryId) => [
                    categoryId,
                    {
                        suggestions: suggestions().filter(
                            (s) => s.categoryId === categoryId,
                        ),
                        warnings: [],
                    },
                ]),
            ),
        };
    },
    suggest: () => ({ suggestions: suggestions() }),
    describeConcept: (conceptId: string) => ({ lines: [conceptId] }),
};

/**
 * Mount the flow at rest at the top of the page, docked to the bottom of a
 * panel, and return its container. Docked that way the flow grows upward as it
 * opens, so everything in it moves when its step appears.
 */
export async function mountGuidedFlow(): Promise<HTMLElement> {
    const panel = document.createElement('div');
    panel.style.cssText =
        'display: flex; flex-direction: column; justify-content: flex-end; height: 320px;';
    const container = document.createElement('div');
    container.id = 'guided-flow-check';
    container.setAttribute(
        'data-ezclassify-decisionflow-categories',
        '["scope","impact"]',
    );
    panel.appendChild(container);
    document.body.prepend(panel);
    await new DecisionFlow().init(
        container as HTMLDivElement,
        schemeOnlyContext(engine),
    );
    return container;
}
