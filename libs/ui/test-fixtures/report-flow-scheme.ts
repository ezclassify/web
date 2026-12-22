import { TWO_SCOPE_FLOW_SCHEME } from './two-scope-flow-scheme';

/**
 * A newsroom report is a label line, a decision record and marked paragraphs.
 * Extend the two-scope flow with priority, illustrations and delivery channels.
 * A photo needs an exemption. Mixed copy needs a second code for the text.
 */
const base = TWO_SCOPE_FLOW_SCHEME.scheme;
export const ORIGIN_BLOCK =
    'Decided By: Jules\nSource: Many Sources\nRelease: 20501231';
export const DELIVERY_RULE = 'Prioritized reports need a delivery channel.';
const priorities = ['LOW', 'HIGH', 'URGENT'];
const channels = ['MAIL', 'FEED'];
const photo = { category: 'art', has: 'PHOTO' };
const hasPhoto = {
    any: [photo, { target: 'contributors', quantifier: 'any', all: [photo] }],
};

function labelFormat(view: 'default' | 'portion') {
    return {
        id: view,
        surface: 'label',
        mode: 'inline',
        separator: '//',
        view,
        fields: ['level', 'desk', 'alert', 'art', 'delivery'].map(
            (category) => ({
                category,
                separator: '/',
            }),
        ),
    };
}

function tag(category: string, id: string, portion = id) {
    return {
        id,
        name: id,
        categories: [category],
        views: { default: id, portion },
    };
}

/** The delivery variant also requires a choice of channel for a priority report. */
export function reportDraft(variant: 'standard' | 'delivery' = 'standard') {
    const scheme = {
        ...base,
        id: 'report-' + variant,
        name: 'Newsroom report',
        whole: { called: { singular: 'banner', plural: 'banners' } },
        part: {
            embedded: [{ pattern: '\\(([^)]+)\\)', template: '({marking}) ' }],
            governs: 'until-next',
            required: true,
            read_with_whole: true,
        },
        named_conditions: {
            prioritized: { category: 'level', operator: 'min_rank', value: 2 },
        },
        requirements: [
            { id: 'level-required', all_of: ['level'] },
            ...['origin_type', 'decided_by', 'release_type'].map(
                (category) => ({
                    id: category + '-required',
                    applies_to: 'document',
                    when: { named_condition: 'prioritized' },
                    all_of: [category],
                }),
            ),
        ],
        data: {
            categories: [
                ...base.data.categories.filter((c) => c.id === 'level'),
                {
                    id: 'desk',
                    label: 'Desk',
                    single: true,
                    rollup: 'union',
                    default_concept: {
                        concept: 'CITY',
                        when: { category: 'level', is: 'has_content' },
                    },
                },
                { id: 'alert', label: 'Alert', rollup: 'union' },
                { id: 'art', label: 'Illustration', rollup: 'union' },
                { id: 'delivery', label: 'Delivery', rollup: 'union' },
                ...base.data.categories.filter((c) =>
                    c.scopes?.includes('origin'),
                ),
            ],
            concepts: [
                ...['OPEN', ...priorities].map((id, i) => ({
                    ...tag('level', id, id[0]),
                    position: i + 1,
                    rank: i + 1,
                })),
                tag('desk', 'CITY'),
                tag('desk', 'SPORTS'),
                tag('alert', 'PAGE'),
                tag('art', 'SKETCH'),
                tag('art', 'PHOTO'),
                tag('delivery', 'RUSH'),
                tag('delivery', 'MAIL', 'M'),
                tag('delivery', 'FEED'),
                ...base.data.concepts.filter(
                    (c) => !c.categories.includes('level'),
                ),
            ],
        },
        rules: [
            ...base.rules,
            {
                id: 'cite-decision',
                when: 'DECIDED_BY_TEXT',
                action: 'require_any',
                category: 'origin_type',
                target: ['ORIGINAL', 'COPIED'],
                message: 'Give the source or reason for this decision.',
            },
            ...['reason', 'source_type'].map((category) => ({
                id: category + '-implies-decision',
                action: 'inherit_parents',
                category,
                to: 'origin_type',
            })),
            {
                id: 'photo-replaces-sketch',
                action: 'supersede',
                when: 'PHOTO',
                target: 'SKETCH',
            },
            {
                id: 'priority-only',
                action: 'require_any',
                phases: ['validate', 'suggest'],
                when: ['PAGE', 'RUSH'],
                target: priorities,
            },
            {
                id: 'one-channel',
                action: 'forbid',
                when: 'MAIL',
                target: 'FEED',
                message: 'Choose mail or feed.',
            },
            ...(variant === 'delivery'
                ? [
                      {
                          id: 'needs-delivery',
                          action: 'require_any',
                          phases: ['validate', 'suggest'],
                          when: priorities,
                          target: channels,
                          message: DELIVERY_RULE,
                      },
                  ]
                : []),
            {
                id: 'photo-exemption',
                when: hasPhoto,
                action: 'require',
                category: 'release_type',
                target: 'EXEMPT',
            },
            {
                id: 'photo-code',
                when: hasPhoto,
                action: 'require',
                category: 'exempt_code',
                target: 'X1',
            },
            {
                id: 'text-code',
                when: {
                    all: [
                        hasPhoto,
                        {
                            target: 'contributors',
                            quantifier: 'any',
                            none: [photo],
                        },
                    ],
                },
                action: 'require',
                category: 'exempt_code',
                target: 'X2',
            },
            {
                id: 'no-photo',
                when: { none: [hasPhoto] },
                action: 'forbid',
                target: ['EXEMPT', 'X1', 'X2'],
            },
        ],
        filters: [
            { id: 'hide-default-desk', in: ['render'], remove: ['CITY'] },
            {
                id: 'priority-first',
                in: ['suggest'],
                when: { category: 'level', is: 'count_eq 0' },
                remove: [
                    'desk',
                    'alert',
                    'art',
                    'delivery',
                    'origin_type',
                    'release_type',
                ],
            },
            {
                id: 'automatic-release',
                in: ['suggest'],
                when: hasPhoto,
                remove: ['release_type', 'exempt_code'],
            },
            {
                id: 'no-exemption',
                in: ['suggest'],
                when: { none: [hasPhoto] },
                remove: ['EXEMPT', 'X1', 'X2'],
            },
        ],
        render: {
            ...base.render,
            formats: [
                labelFormat('default'),
                labelFormat('portion'),
                ...base.render.formats.filter((f) => f.surface === 'origin'),
            ],
            surfaces: [
                {
                    surface: 'label',
                    default: { whole: 'line', part: 'portion' },
                    views: [
                        { id: 'line', role: 'whole', format: 'default' },
                        { id: 'portion', role: 'part', format: 'portion' },
                    ],
                },
                ...base.render.surfaces.filter((s) => s.surface === 'origin'),
            ],
        },
    };
    return { draft: { scheme: { scheme } } };
}
