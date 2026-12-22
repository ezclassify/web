import { describe, expect, it } from 'vitest';
import type {
    Assertion,
    ConceptView,
    SchemeMetaView,
    SchemePublicView,
} from '@ezclassify/types';
import { removeAssertionCascade } from './assertion-removal';

const assertion = (conceptId: string, categoryId: string): Assertion => ({
    conceptId,
    categoryId,
    confidence: 'certain',
    source: 'user',
});

const concept = (
    id: string,
    category: string,
    parents: string[] = [],
): ConceptView => ({
    id,
    name: id,
    views: { default: id },
    aliases: [],
    categories: [category],
    parents,
    position: 0,
});

const scheme = {
    concepts: [
        concept('USE', 'dissemination'),
        concept('RED', 'rel_countries'),
        concept('SKY', 'rel_countries'),
        concept('PARENT', 'hierarchy'),
        concept('CHILD', 'hierarchy', ['PARENT']),
        concept('GRANDCHILD', 'hierarchy', ['CHILD']),
        concept('OTHER', 'hierarchy'),
    ],
    categories: [
        'classification',
        'dissemination',
        'rel_countries',
        'hierarchy',
        'audit_metadata',
    ].map((id) => ({ id, label: id, required: false })),
} satisfies Pick<SchemePublicView, 'concepts' | 'categories'>;

/**
 * The layout the cascade reads: one heading (USE) introducing the country list
 * it heads. Everything else is order the cascade never consults.
 */
const meta = {
    defaultOutputFormat: 'default',
    formats: [
        {
            id: 'default',
            surface: 'default',
            mode: 'inline',
            separator: '//',
            categoryOrder: [
                'classification',
                'dissemination',
                'rel_countries',
                'hierarchy',
                'audit_metadata',
            ],
            categorySeparators: { rel_countries: ', ' },
            headers: [
                {
                    concept: 'USE',
                    headerCategory: 'dissemination',
                    category: 'rel_countries',
                    position: 'prefix',
                },
            ],
        },
    ],
} satisfies Pick<SchemeMetaView, 'formats' | 'defaultOutputFormat'>;

describe('removeAssertionCascade', () => {
    it('removes the category owned by a removed header assertion', () => {
        const result = removeAssertionCascade(
            [
                assertion('SEALED', 'classification'),
                assertion('USE', 'dissemination'),
                assertion('RED', 'rel_countries'),
                assertion('SKY', 'rel_countries'),
            ],
            'USE',
            'dissemination',
            scheme,
            meta,
        );

        expect(result).toEqual([assertion('SEALED', 'classification')]);
    });

    it('removes asserted descendants transitively with their parent', () => {
        const result = removeAssertionCascade(
            [
                assertion('PARENT', 'hierarchy'),
                assertion('CHILD', 'hierarchy'),
                assertion('GRANDCHILD', 'hierarchy'),
                assertion('OTHER', 'hierarchy'),
            ],
            'PARENT',
            'hierarchy',
            scheme,
            meta,
        );

        expect(result).toEqual([assertion('OTHER', 'hierarchy')]);
    });

    it('keeps a tier and its descendants until the last parent in any category is removed', () => {
        const tier = {
            concepts: [
                { ...concept('ROOT', 'left'), categories: ['left', 'right'] },
                { ...concept('CHILD', 'left', ['ROOT']), tier: 'second' },
                concept('LEAF', 'left', ['CHILD']),
            ],
        };
        const left = assertion('ROOT', 'left');
        const right = assertion('ROOT', 'right');
        const child = assertion('CHILD', 'left');
        const leaf = assertion('LEAF', 'left');
        const kept = removeAssertionCascade(
            [left, right, child, leaf],
            'ROOT',
            'left',
            tier,
            meta,
        );
        expect(kept).toEqual([right, child, leaf]);
        expect(
            removeAssertionCascade(kept, 'ROOT', 'right', tier, meta),
        ).toEqual([]);
    });

    it('keeps the list when an unrelated occurrence of its heading is removed', () => {
        const heading = assertion('USE', 'dissemination');
        const country = assertion('RED', 'rel_countries');
        expect(
            removeAssertionCascade(
                [heading, assertion('USE', 'audit_metadata'), country],
                'USE',
                'audit_metadata',
                scheme,
                meta,
            ),
        ).toEqual([heading, country]);
    });

    it('does not remove a same-id assertion from an unrelated category', () => {
        const result = removeAssertionCascade(
            [
                assertion('USE', 'dissemination'),
                assertion('USE', 'audit_metadata'),
                assertion('RED', 'rel_countries'),
            ],
            'USE',
            'dissemination',
            scheme,
            meta,
        );

        expect(result).toEqual([assertion('USE', 'audit_metadata')]);
    });
});
