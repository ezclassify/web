/**
 * Which categories a field's composer port reports as the ones the field edits.
 * Isolated from any engine: the port reads the scheme's categories and the
 * field's format from what the field hands it.
 */
import { describe, expect, it } from 'vitest';
import type { SchemePublicView } from '@ezclassify/types';
import { createComposerPort, type ComposerPortField } from './composer-port';
import type { FormatLayoutSource } from '../../format-layout';

const categories = [
    { id: 'level', label: 'Level', required: true },
    { id: 'sharing', label: 'Sharing' },
    {
        id: 'handling',
        label: 'Handling',

        scopes: ['sensitivity'],
    },
    {
        id: 'keep',
        label: 'Keep for',
        required: true,

        scopes: ['retention'],
    },
] as SchemePublicView['categories'];

/** Two surfaces; a request that names no output writes `sensitivity`. */
const meta = {
    formats: [
        { id: 'sensitivity/full', surface: 'sensitivity' },
        { id: 'retention/block', surface: 'retention' },
    ],
    defaultOutputFormat: 'sensitivity/full',
} as unknown as FormatLayoutSource;

function categoryIds(
    formatId: string,
    declared: { categoryId?: string; scope?: string } = {},
    source: FormatLayoutSource = meta,
): string[] {
    const field = {
        shape: 'whole',
        binding: { process: async () => ({}) },
        scheme: () => ({ categories, concepts: [] }),
        meta: () => source,
        formatId: () => formatId,
        scope: () => declared.scope,
        categoryId: () => declared.categoryId,
    } as unknown as ComposerPortField;
    return createComposerPort(field)
        .categories()
        .map((c) => c.id);
}

it('reads aliases and names without rescanning the scheme for every suggestion', () => {
    let visits = 0;
    const first = {
        id: 'shared',
        name: 'Shared',
        categories: ['level', 'sharing'],
        aliases: ['both'],
        views: {},
        parents: [],
        position: 0,
    };
    const view = {
        categories,
        concepts: [
            {
                ...first,
                get id() {
                    visits++;
                    return 'other';
                },
            },
            first,
            { ...first, name: 'Secondary' },
        ],
    };
    const port = createComposerPort({
        shape: 'whole',
        binding: {},
        scheme: () => view,
        formatId: () => 'default',
    } as unknown as ComposerPortField);
    const fact = {
        categoryId: 'sharing',
        conceptId: first.id,
        source: 'user',
        confidence: 'certain',
    } as const;

    expect(port.aliases?.(first.id)).toEqual(['both']);
    const initialVisits = visits;
    expect(port.conceptName?.(first.id)).toBe('Shared');
    expect(port.suggestionFor?.(fact)?.group).toBe('Sharing');
    expect(port.aliases?.('unknown')).toEqual([]);
    expect(visits).toBe(initialVisits);

    view.concepts = [{ ...first, name: 'Updated', aliases: ['new'] }];
    view.categories = categories.map((c) => ({ ...c, label: 'Updated label' }));
    expect(port.conceptName?.(first.id)).toBe('Updated');
    expect(port.aliases?.(first.id)).toEqual(['new']);
    expect(port.suggestionFor?.(fact)?.group).toBe('Updated label');
});

describe('the categories a composer port reports', () => {
    it("are those of the default surface's field and the marking's own", () => {
        expect(categoryIds('sensitivity/full')).toEqual([
            'level',
            'sharing',
            'handling',
        ]);
    });

    it("are only the scoped ones of another surface's field", () => {
        expect(categoryIds('retention/block')).toEqual(['keep']);
    });

    it('follow the surface a field declares over its format', () => {
        expect(categoryIds('sensitivity/full', { scope: 'retention' })).toEqual(
            ['keep'],
        );
    });

    it('are every category when the format names no surface the metadata lists', () => {
        expect(categoryIds('sensitivity/short')).toEqual([
            'level',
            'sharing',
            'handling',
            'keep',
        ]);
    });

    it('are only the bound category for a field bound to one', () => {
        expect(
            categoryIds('sensitivity/full', { categoryId: 'level' }),
        ).toEqual(['level']);
        expect(categoryIds('sensitivity/full', { categoryId: 'keep' })).toEqual(
            [],
        );
    });
});

it('orders categories by the active format before stable scheme-order fallbacks', () => {
    const source = {
        ...meta,
        formats: [
            {
                id: 'sensitivity/full',
                surface: 'sensitivity',
                categoryOrder: ['handling', 'level'],
            },
            {
                id: 'sensitivity/short',
                surface: 'sensitivity',
                categoryOrder: ['sharing', 'handling'],
            },
        ],
    } as FormatLayoutSource;
    expect(categoryIds('sensitivity/full', {}, source)).toEqual([
        'handling',
        'level',
        'sharing',
    ]);
    expect(categoryIds('sensitivity/short', {}, source)).toEqual([
        'sharing',
        'handling',
        'level',
    ]);
    expect(source.formats?.[0].categoryOrder).toEqual(['handling', 'level']);
});

describe('a composer port for a field that lists several scopes', () => {
    const scoped = {
        ...meta,
        scopes: [
            { id: 'sensitivity', label: 'Sensitivity' },
            { id: 'retention', label: 'Retention' },
        ],
        defaultScope: 'sensitivity',
    };
    const port = (scopes: string[]) =>
        createComposerPort({
            shape: 'whole',
            binding: { process: async () => ({}) },
            scheme: () => ({ categories, concepts: [] }),
            meta: () => scoped,
            formatId: () => 'sensitivity/full',
            scopes: () => scopes,
        } as unknown as ComposerPortField);

    it("reports every listed scope's categories, scope by scope, each with its scope's label", () => {
        // Listed out of order on purpose: the scheme declares sensitivity first.
        expect(
            port(['retention', 'sensitivity'])
                .categories()
                .map((c) => [c.scope, c.id]),
        ).toEqual([
            ['Sensitivity', 'level'],
            ['Sensitivity', 'sharing'],
            ['Sensitivity', 'handling'],
            ['Retention', 'keep'],
        ]);
    });

    it('names no scope for a field that lists one', () => {
        expect(
            port(['sensitivity'])
                .categories()
                .map((c) => [c.scope, c.id]),
        ).toEqual([
            [undefined, 'level'],
            [undefined, 'sharing'],
            [undefined, 'handling'],
        ]);
    });
});
