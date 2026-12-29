/**
 * A scheme in which a closed marking writes one value as two. `JOINED` is a
 * note of its own in an open marking; a closed one holds `SEALED` and `NOTED`
 * in its place. A marking holds one level, so `OPEN/CLOSED//JOINED` is an error
 * whose fixes each leave one, and the fix that leaves `CLOSED` keeps two values
 * the author typed as one.
 */
const concept = (
    id: string,
    category: string,
    more: Record<string, unknown> = {},
) => ({
    id,
    name: id,
    views: { default: id },
    categories: [category],
    ...more,
});

export const SPLIT_VALUE_SCHEME = {
    scheme: {
        id: 'split-value',
        version: '1.0.0',
        name: 'Split value',
        data: {
            categories: [
                { id: 'level', label: 'Level', single: true, rollup: 'max' },
                { id: 'control', label: 'Control', rollup: 'union' },
                { id: 'note', label: 'Note', rollup: 'union' },
            ],
            concepts: [
                concept('OPEN', 'level', { rank: 1 }),
                concept('CLOSED', 'level', { rank: 2 }),
                concept('SEALED', 'control'),
                concept('JOINED', 'note'),
                concept('NOTED', 'note'),
            ],
        },
        rules: [
            {
                id: 'closed-splits-joined',
                when: ['CLOSED'],
                action: 'supersede',
                target: ['JOINED'],
                with: {
                    JOINED: [
                        { concept: 'SEALED', category: 'control' },
                        { concept: 'NOTED', category: 'note' },
                    ],
                },
            },
        ],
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
                    fields: ['level', 'control', 'note'].map((category) => ({
                        category,
                        separator: '/',
                    })),
                },
            ],
        },
    },
};
