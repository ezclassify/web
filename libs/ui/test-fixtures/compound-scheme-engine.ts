/**
 * An in-process stand-in for a scheme that writes two values as one word.
 *
 * The scheme is made up. A mark names a region and a level, `N 2`, and may name
 * the regions it is shared with, `N 2//N, E`. The home region is filled in by
 * default beside a level and never written, so `2` alone is a valid mark of its
 * own. Two pairs have a word instead: north with level one is `N1`, and north
 * with level three is `MAX` in the short format and `MAX NORTH THREE` in the
 * long one.
 *
 * Its results are shaped the way the contract describes the runtime's. It says
 * nothing about how the runtime reads or writes a phrase, which only the
 * runtime's own tests can.
 */
import type {
    Assertion,
    AssertionReference,
    ConceptSuggestion,
    ConceptView,
    ContextAdapter,
    ProcessResult,
    RenderAssessment,
    RenderFormatLayout,
    SchemePublicView,
} from '@ezclassify/types';
import { mockScanOutcome } from '../src/engine-result-mock';
import { schemeOnlyContext } from './context-doubles';

export const REGION = 'region';
export const LEVEL = 'level';
export const SHARE = 'share';

/** What a spec changes about the scheme. */
export interface CompoundSchemeOptions {
    /** Values the scheme's rules rule out beside what a mark already holds. */
    forbids?: (
        held: readonly AssertionReference[],
        choice: AssertionReference,
    ) => boolean;
    /** Let a mark name several regions. */
    manyRegions?: boolean;
    /** Leave the phrases out, as a scheme without any does. */
    withoutPhrases?: boolean;
    /** Give the scheme a code for all regions a mark is shared with. */
    groups?: boolean;
    /** Give the regions one an author names in words. */
    typedRegion?: boolean;
    /** Require level three and a share with W of every mark east issues. */
    eastNeeds?: boolean;
    /** The format with no phrases of its own. */
    silentFormat?: string;
}

const concept = (
    id: string,
    name: string,
    categories: string[],
    position: number,
    extra: Partial<ConceptView> = {},
): ConceptView =>
    ({
        id,
        name,
        definition: `${name} as the scheme defines it.`,
        views: { default: id, long: name.toUpperCase() },
        aliases: [],
        categories,
        parents: [],
        position,
        ...extra,
    }) as ConceptView;

const CONCEPTS: ConceptView[] = [
    concept('H', 'Home', [REGION, SHARE], 1),
    concept('N', 'North', [REGION, SHARE], 2),
    concept('E', 'East', [REGION, SHARE], 3),
    concept('W', 'West', [SHARE], 4),
    concept('1', 'One', [LEVEL], 1, {
        rank: 1,
        color: { background: '#1f6f43', text: '#ffffff' },
    }),
    concept('2', 'Two', [LEVEL], 2, {
        rank: 2,
        color: { background: '#1d4f91', text: '#ffffff' },
    }),
    concept('3', 'Three', [LEVEL], 3, {
        rank: 3,
        color: { background: '#9b1c1c', text: '#ffffff' },
    }),
];

/** Stands for its members, which are compared as if they were stated. */
const ALL = concept('ALL', 'All Regions', [SHARE], 5, { members: ['N', 'E'] });
const TYPED = concept('X', 'Other Region', [REGION], 6, {
    textInput: { label: 'Region Name' },
} as Partial<ConceptView>);

const at = (categoryId: string, conceptId: string) => ({
    categoryId,
    conceptId,
});

/** The scheme's phrases, by format. */
const PHRASES = [
    {
        concepts: [at(REGION, 'N'), at(LEVEL, '1')],
        texts: { short: 'N1', long: 'NORTH ONE' },
        name: 'North One',
        definition: 'A mark the north region issues at level one.',
    },
    {
        concepts: [at(REGION, 'N'), at(LEVEL, '3')],
        texts: { short: 'MAX', long: 'MAX NORTH THREE' },
        name: '(X) MAX NORTH THREE',
        definition: 'The highest mark the north region issues.',
    },
] as const;

type FormatId = 'short' | 'long';

const CATEGORY_ORDER = [REGION, LEVEL, SHARE];

function layouts(options: CompoundSchemeOptions): RenderFormatLayout[] {
    return (['short', 'long'] as const).map((id) => ({
        id,
        surface: 'marking',
        mode: 'inline',
        view: id === 'short' ? 'default' : 'long',
        separator: '//',
        categoryOrder: CATEGORY_ORDER,
        separatorBefore: { [LEVEL]: ' ', [SHARE]: '//' },
        categorySeparators: { [SHARE]: ', ' },
        ...(options.withoutPhrases || options.silentFormat === id
            ? {}
            : {
                  phrases: PHRASES.map(({ texts, ...row }) => ({
                      ...row,
                      concepts: [...row.concepts],
                      text: texts[id],
                  })),
              }),
    }));
}

const same = (
    a: AssertionReference | Assertion,
    b: AssertionReference | Assertion,
) => a.categoryId === b.categoryId && a.conceptId === b.conceptId;

/**
 * The scheme's in-process engine.
 *
 * @param options - What the spec changes about the scheme
 */
export function compoundSchemeEngine(options: CompoundSchemeOptions = {}) {
    const formats = layouts(options);
    const concepts = [
        ...CONCEPTS,
        ...(options.groups ? [ALL] : []),
        ...(options.typedRegion ? [TYPED] : []),
    ];
    const categories = [
        { id: REGION, label: 'Issuing Region', single: !options.manyRegions },
        { id: LEVEL, label: 'Level', single: true, required: true },
        { id: SHARE, label: 'Shared With', single: false },
    ].map((category, position) => ({
        required: false,
        position,
        scopes: ['marking'],
        ...category,
    }));
    const scheme = {
        id: 'compound',
        version: '1.0.0',
        name: 'Compound',
        colorFrom: LEVEL,
        defaultScope: 'marking',
        hasParts: false,
        scopes: [{ id: 'marking', label: 'Marking' }],
        concepts,
        categories,
        formats,
        defaultOutputFormat: 'short',
        embeddedMarking: [
            { pattern: '\\(([^)]+)\\)', template: '({marking}) ' },
        ],
        labelPresets: [],
        conceptGroups: [],
        parseRules: [],
        referenceSurfaceLabel: 'Reference',
    } as unknown as SchemePublicView;
    const meta = {
        ...scheme,
        defaultWholeOutputFormat: 'short',
    };
    const spelled = (id: string, format: FormatId) =>
        concepts.find((c) => c.id === id)!.views[
            format === 'short' ? 'default' : 'long'
        ];

    const phraseOf = (held: readonly Assertion[]) =>
        PHRASES.find(({ concepts }) => {
            const inPhrase = held.filter((a) =>
                concepts.some((ref) => ref.categoryId === a.categoryId),
            );
            return (
                !options.withoutPhrases &&
                inPhrase.length === concepts.length &&
                concepts.every((ref) => inPhrase.some((a) => same(a, ref)))
            );
        });

    function write(held: readonly Assertion[], format: FormatId) {
        const of = (categoryId: string) =>
            held.filter((a) => a.categoryId === categoryId);
        const region = of(REGION).filter((a) => a.conceptId !== 'H');
        const phrase = phraseOf(held);
        const head = phrase
            ? phrase.texts[format]
            : [...region, ...of(LEVEL)]
                  .map((a) => spelled(a.conceptId, format))
                  .join(' ');
        const share = of(SHARE)
            .filter((a) => a.confidence !== 'inferred')
            .map((a) => spelled(a.conceptId, format))
            .join(', ');
        const omitted = of(REGION).filter((a) => a.conceptId === 'H');
        const implied = of(SHARE).filter((a) => a.confidence === 'inferred');
        const ref = ({ categoryId, conceptId }: Assertion) =>
            at(categoryId, conceptId);
        return {
            rendered: [head, share].filter(Boolean).join('//'),
            assessment: {
                emitted: held
                    .filter((a) => !omitted.includes(a) && !implied.includes(a))
                    .map(ref),
                omitted: omitted.map(ref),
                collapsed: implied.map((a) => [ref(a), at(SHARE, 'ALL')]),
                conflicts: [],
                unrepresentable: [],
            } as unknown as RenderAssessment,
        };
    }

    /** What the scheme makes of the facts: its default region, its rules. */
    function settle(stated: readonly Assertion[]) {
        const held = stated.filter(
            (a, i) => stated.findIndex((b) => same(a, b)) === i,
        );
        const names = (categoryId: string) =>
            held.some((a) => a.categoryId === categoryId);
        if (names(LEVEL) && !names(REGION))
            held.push({
                ...at(REGION, 'H'),
                confidence: 'certain',
                source: 'default',
            });
        if (held.some((a) => a.conceptId === 'ALL'))
            for (const id of ALL.members!)
                if (!held.some((a) => same(a, at(SHARE, id))))
                    held.push({
                        ...at(SHARE, id),
                        confidence: 'inferred',
                        source: 'infer',
                    });
        const errors: ProcessResult['errors'] = [];
        const regions = held.filter((a) => a.categoryId === REGION);
        if (regions.length > 1)
            errors.push({
                id: 'one-region',
                kind: 'cardinality',
                message: 'Name one issuing region.',
                categoryId: REGION,
                affectedConcepts: regions.map((a) =>
                    at(a.categoryId, a.conceptId),
                ),
            });
        if (held.length > 0 && !names(LEVEL))
            errors.push({
                id: 'level-required',
                kind: 'requirement',
                message: 'A mark needs a level.',
                categoryId: LEVEL,
            });
        const missing = [at(LEVEL, '3'), at(SHARE, 'W')].filter(
            (ref) => !held.some((a) => same(a, ref)),
        );
        if (
            options.eastNeeds &&
            missing.length > 0 &&
            held.some((a) => same(a, at(REGION, 'E')))
        )
            // Its targets are in two categories, so it names neither.
            errors.push({
                id: 'east-needs',
                kind: 'rule',
                ruleId: 'east-needs',
                message: 'East needs Three and West.',
                affectedConcepts: missing,
            });
        return { held, errors };
    }

    /** Read a mark in either format, words before single values. */
    function read(text: string) {
        const found: Assertion[] = [];
        const unmatched: { start: number; end: number }[] = [];
        const add = (categoryId: string, conceptId: string) =>
            found.push({
                ...at(categoryId, conceptId),
                confidence: 'certain',
                source: 'parse',
            });
        const named = (word: string, categoryId: string) =>
            concepts.find(
                (c) =>
                    c.categories.includes(categoryId) &&
                    Object.values(c.views).some(
                        (view) => view.toUpperCase() === word.toUpperCase(),
                    ),
            );
        let offset = 0;
        text.split('//').forEach((part, index) => {
            const start = offset;
            offset += part.length + 2;
            const whole = part.trim().toUpperCase();
            const phrase =
                index === 0 && !options.withoutPhrases
                    ? PHRASES.find(({ texts }) =>
                          Object.values(texts).some((t) => t === whole),
                      )
                    : undefined;
            if (phrase) {
                for (const ref of phrase.concepts)
                    add(ref.categoryId, ref.conceptId);
                return;
            }
            for (const match of part.matchAll(/[^\s,]+/g)) {
                const word = match[0];
                const region = index === 0 ? named(word, REGION) : undefined;
                const level = index === 0 ? named(word, LEVEL) : undefined;
                const shared = index === 1 ? named(word, SHARE) : undefined;
                if (region) add(REGION, region.id);
                else if (level) add(LEVEL, level.id);
                else if (shared) add(SHARE, shared.id);
                else
                    unmatched.push({
                        start: start + match.index,
                        end: start + match.index + word.length,
                    });
            }
        });
        return { found, unmatched };
    }

    /** What the scheme offers beside some facts; only levels on an empty mark. */
    function offers(
        held: readonly AssertionReference[],
        format: string = 'short',
    ): ConceptSuggestion[] {
        return categories
            .filter((category) => category.id === LEVEL || held.length > 0)
            .flatMap((category) =>
                concepts
                    .filter(
                        (c) =>
                            c.categories.includes(category.id) &&
                            !options.forbids?.(held, at(category.id, c.id)),
                    )
                    .map((c) => ({
                        kind: 'concept' as const,
                        conceptId: c.id,
                        categoryId: category.id,
                        label: spelled(c.id, format as FormatId),
                        name: c.name,
                        description: c.name,
                        views: c.views,
                        group: category.label,
                        selected: held.some((ref) =>
                            same(ref, at(category.id, c.id)),
                        ),
                        order: c.position ?? 0,
                    })),
            );
    }

    function process(
        input: string | Assertion[],
        call: {
            assertions?: Assertion[];
            outputFormat?: string;
            suggestFor?: string[];
        } = {},
    ): ProcessResult {
        const text = typeof input === 'string' ? input : '';
        const { found, unmatched } = read(text);
        const { held, errors } = settle([
            ...found,
            ...(typeof input === 'string' ? [] : input),
            ...(call.assertions ?? []),
        ]);
        const written = write(held, (call.outputFormat ?? 'short') as FormatId);
        for (const span of unmatched)
            errors.push({
                id: `unread-${span.start}`,
                kind: 'unmatched-token',
                message: `"${text.slice(span.start, span.end)}" is not recognized.`,
            });
        const color = held.find((a) => a.categoryId === LEVEL)?.conceptId;
        return {
            assertions: held,
            ...written,
            ...(unmatched.length > 0 ? { rendered: text } : {}),
            renders: Object.fromEntries(
                (['short', 'long'] as const).map((id) => [id, write(held, id)]),
            ),
            valid: errors.length === 0,
            inputWasValid: errors.length === 0,
            errors,
            warnings: [],
            appliedFixes: [],
            proposedFixes: [],
            notices: [],
            displayColor: concepts.find((c) => c.id === color)?.color,
            recognition: {
                status: unmatched.length > 0 ? 'partial' : 'complete',
                unmatched: unmatched.map((span) => ({
                    span,
                    text: text.slice(span.start, span.end),
                })),
                corrections: [],
            },
            ...(call.suggestFor
                ? {
                      suggestionsFor: Object.fromEntries(
                          call.suggestFor.map((id) => [
                              id,
                              {
                                  suggestions: offers(
                                      held.filter((a) => a.categoryId !== id),
                                      call.outputFormat,
                                  ).filter((row) => row.categoryId === id),
                              },
                          ]),
                      ),
                  }
                : {}),
        } as unknown as ProcessResult;
    }

    return {
        connected: true,
        getScheme: () => scheme,
        getSchemeMeta: () => meta,
        listCategories: () => categories,
        getConceptsInCategory: (id: string) =>
            concepts.filter((c) => c.categories.includes(id)),
        process,
        validate: (text: string, call: { outputFormat?: string } = {}) =>
            process(text, call),
        normalize: (text: string) => process(text).rendered,
        render: (held: Assertion[], call?: string | { format?: string }) =>
            write(
                held,
                ((typeof call === 'string' ? call : call?.format) ??
                    'short') as FormatId,
            ),
        suggest: (held: Assertion[], call: { outputFormat?: string } = {}) => ({
            suggestions: offers(held, call.outputFormat),
        }),
        suggestForCategories: (
            held: Assertion[],
            ids: string[],
            call: { outputFormat?: string } = {},
        ) =>
            Object.fromEntries(
                ids.map((id) => [
                    id,
                    {
                        suggestions: offers(
                            held.filter((a) => a.categoryId !== id),
                            call.outputFormat,
                        ).filter((row) => row.categoryId === id),
                    },
                ]),
            ),
        aggregate: (texts: string[]) =>
            process([...new Set(texts.flatMap((text) => read(text).found))]),
        aggregateAssertions: (sets: Assertion[][]) => process(sets.flat()),
        describeConcept: (id: string) => ({
            name: id,
            lines: [concepts.find((c) => c.id === id)?.definition ?? id],
        }),
        checkCoverage: () => ({ errors: [], proposedFixes: [] }),
        notices: () => [],
        scan: () => mockScanOutcome(),
    };
}

/** A Context holding the scheme, for the page runtime. */
export function compoundContext(
    options?: CompoundSchemeOptions,
): ContextAdapter {
    return schemeOnlyContext(compoundSchemeEngine(options));
}
