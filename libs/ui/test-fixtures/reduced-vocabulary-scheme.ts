/**
 * A scheme that keeps a program but not the parts under it, as a deployment
 * that offers less than the marking's author knows does: `KX` reads, and the
 * `R` of `KX-R` is a word this scheme does not have. Other values begin with
 * the same letters elsewhere in the marking, so a field that guessed at the
 * unread word would state one of them.
 *
 * `//RVN SEALED//KX//SHARE TO QRA, RVN/NOPOST` is a full marking: an owner in
 * front, a level, programs, then handling with the parties a share names.
 */
const concept = (
    id: string,
    name: string,
    categories: string[],
    position: number,
    more: Record<string, unknown> = {},
) => ({ id, name, views: { default: id }, categories, position, ...more });

export const REDUCED_VOCABULARY_SCHEME = {
    scheme: {
        id: 'reduced-vocabulary',
        version: '1.0.0',
        name: 'Reduced vocabulary',
        data: {
            categories: [
                { id: 'owner', label: 'Owner', rollup: 'union' },
                { id: 'level', label: 'Level', single: true, rollup: 'max' },
                { id: 'program', label: 'Program', rollup: 'union' },
                { id: 'party', label: 'Shared with', rollup: 'union' },
                { id: 'handling', label: 'Handling', rollup: 'union' },
            ],
            concepts: [
                concept('RVN', 'Raven Harbor', ['owner', 'party'], 1),
                concept('QRA', 'Quarry Bay', ['owner', 'party'], 2),
                concept('OPEN', 'Open', ['level'], 1, { rank: 1 }),
                concept('SEALED', 'Sealed', ['level'], 2, { rank: 2 }),
                concept('KX', 'Kestrel', ['program'], 1),
                concept('TW', 'Towhee', ['program'], 2),
                concept('TW-ALDER', 'Alder', ['program'], 3, {
                    views: { default: 'ALDER' },
                    parents: ['TW'],
                    tier: 'part',
                }),
                concept('SHARE', 'Share', ['handling'], 1, {
                    views: { default: 'SHARE TO' },
                    list: 'party',
                }),
                concept('NOPOST', 'No posting', ['handling'], 2),
                concept('NOCOPY', 'No copies', ['handling'], 3),
                concept('ORBIT', 'Orbit', ['handling'], 4),
            ],
        },
        rules: [],
        part: {
            embedded: [
                {
                    pattern: '\\(([^)]+)\\)',
                    template: '({marking}) ',
                },
            ],
            required: false,
        },
        render: {
            default: 'line',
            formats: [
                {
                    id: 'line',
                    surface: 'default',
                    mode: 'inline',
                    separator: '//',
                    fields: [
                        {
                            name: 'Owner and level',
                            separator: ' ',
                            fields: [
                                {
                                    category: 'owner',
                                    prefix: '//',
                                    separator: ' ',
                                },
                                { category: 'level' },
                            ],
                        },
                        {
                            category: 'program',
                            separator: '/',
                            tiers: [{ tier: 'part', attached_by: '-' }],
                        },
                        {
                            category: 'handling',
                            separator: '/',
                            phrases: [
                                {
                                    head: 'SHARE',
                                    separator: ' ',
                                    fields: [
                                        { category: 'party', separator: ', ' },
                                    ],
                                },
                            ],
                        },
                    ],
                },
            ],
        },
    },
};
