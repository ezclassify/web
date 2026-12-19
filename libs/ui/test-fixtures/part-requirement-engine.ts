/**
 * A stand-in scheme engine for specs about text that no part marking governs.
 *
 * It answers the way the engine does for one small synthetic scheme, under each
 * form a scheme can declare its part requirement in, and records every call so
 * a spec can count what reached the wire. The field under test is never told
 * the form: it only sees the `unmarked` spans each scan returns, which is the
 * point.
 *
 * The scheme has one single-value category, `level` (LOW, HIGH), and one
 * multi-value category, `tag` (TAG-A, TAG-B). A part marking is written in
 * square brackets at the start of a paragraph, `[HIGH/TAG-A] Text.`, and the
 * scheme calls a part a "clause" and a whole a "header". A paragraph is a run
 * of text between blank lines, as the engine reads one for this scheme.
 */

import type {
    Assertion,
    ScanDocumentMarkings,
    ScanOutcome,
    ScanUnmarkedSpan,
} from '@ezclassify/types';
import { mockProcessResult } from '../src/engine-result-mock';
import { mockRenderFormats } from '../src/render-format-layout-mock';

/**
 * How the scheme declares its part requirement:
 *
 * - `none`: the scheme has no parts.
 * - `optional`: parts exist, none is required.
 * - `always`: every paragraph needs one.
 * - `whole-present`: required while the document carries a whole.
 * - `part-present`: required while the document carries any part.
 * - `until-next`: always required, and a mark governs every paragraph up to the
 *   next mark.
 */
export type PartRequirementForm =
    | 'none'
    | 'optional'
    | 'always'
    | 'whole-present'
    | 'part-present'
    | 'until-next';

/** One call the stand-in answered, with the arguments it was given. */
export interface EngineCall {
    method: string;
    args: unknown[];
}

const CATEGORY: Record<string, string> = {
    'LOW': 'level',
    'HIGH': 'level',
    'TAG-A': 'tag',
    'TAG-B': 'tag',
};
const ORDER = ['LOW', 'HIGH', 'TAG-A', 'TAG-B'];
const MARK = /\[([^\]\n]*)\]/g;

function fact(conceptId: string): Assertion {
    return {
        conceptId,
        categoryId: CATEGORY[conceptId],
        confidence: 'certain',
        source: 'parse',
    };
}

/** The facts a marking's text reads to, and whether every token read. */
function parse(text: string): { assertions: Assertion[]; valid: boolean } {
    const tokens = text
        .split('/')
        .map((token) => token.trim())
        .filter(Boolean);
    const known = tokens.filter((token) => token in CATEGORY);
    return {
        assertions: known.map(fact),
        valid: known.length > 0 && known.length === tokens.length,
    };
}

/** The canonical text of a set of facts: the higher level, then the tags. */
function write(assertions: readonly Assertion[]): string {
    const ids = new Set(assertions.map((a) => a.conceptId));
    const level = ids.has('HIGH') ? ['HIGH'] : ids.has('LOW') ? ['LOW'] : [];
    const tags = ORDER.filter((id) => CATEGORY[id] === 'tag' && ids.has(id));
    return [...level, ...tags].join('/');
}

function read(input: string | readonly Assertion[]) {
    const { assertions, valid } =
        typeof input === 'string'
            ? parse(input)
            : { assertions: [...input], valid: input.length > 0 };
    const rendered = write(assertions);
    const settled = parse(rendered).assertions;
    return mockProcessResult({
        assertions: settled,
        rendered,
        valid,
        inputWasValid: valid,
        errors: valid
            ? []
            : [
                  {
                      constraintId: '_unmatched_token',
                      message:
                          'The marking has a value the scheme does not know.',
                      severity: 'error',
                  } as never,
              ],
        recognition: { status: 'complete', unmatched: [], corrections: [] },
        assessment: {
            emitted: settled.map(({ conceptId, categoryId }) => ({
                conceptId,
                categoryId,
            })),
            omitted: [],
            collapsed: [],
            conflicts: [],
            unrepresentable: [],
        },
    });
}

/** The paragraphs of `text`: the runs between blank lines, without their edges. */
function paragraphs(text: string): ScanUnmarkedSpan[] {
    const spans: ScanUnmarkedSpan[] = [];
    const breaks = /\n[ \t]*\n/g;
    let start = 0;
    const push = (from: number, to: number) => {
        const body = text.slice(from, to);
        const lead = body.length - body.trimStart().length;
        const trimmed = body.trim();
        if (trimmed)
            spans.push({
                start: from + lead,
                end: from + lead + trimmed.length,
            });
    };
    let match;
    while ((match = breaks.exec(text)) !== null) {
        push(start, match.index);
        start = match.index + match[0].length;
    }
    push(start, text.length);
    return spans;
}

/**
 * What the engine reports as unmarked for `text` under `form`, with `document`
 * outside it.
 */
function unmarkedIn(
    form: PartRequirementForm,
    text: string,
    document: ScanDocumentMarkings | undefined,
): ScanUnmarkedSpan[] {
    const marked = (span: ScanUnmarkedSpan) =>
        text.slice(span.start, span.end).startsWith('[');
    const anyPart =
        paragraphs(text).some(marked) || (document?.parts?.length ?? 0) > 0;
    const required =
        form === 'always' ||
        form === 'until-next' ||
        (form === 'whole-present' && document?.whole !== undefined) ||
        (form === 'part-present' && anyPart);
    if (!required) return [];
    let governed = false;
    return paragraphs(text).filter((span) => {
        if (marked(span)) {
            governed = true;
            return false;
        }
        return !(form === 'until-next' && governed);
    });
}

/**
 * A stand-in engine for the synthetic scheme under `form`.
 *
 * @param form - How the scheme declares its part requirement
 * @param options.remote - Answer every call with a promise, as a remote adapter
 *   does, instead of in the same turn, as the in-process engine does
 * @param options.embedded - Whether the scheme declares how a part marking is
 *   written into text (default true)
 */
export function partRequirementEngine(
    form: PartRequirementForm,
    options: { remote?: boolean; embedded?: boolean } = {},
) {
    const calls: EngineCall[] = [];
    const answer = <T>(method: string, args: unknown[], value: () => T) => {
        calls.push({ method, args });
        const result = value();
        return options.remote ? Promise.resolve(result) : result;
    };
    const hasParts = form !== 'none';
    const concepts = ORDER.map((id, position) => ({
        id,
        name: id,
        views: { default: id },
        categories: [CATEGORY[id]],
        parents: [],
        aliases: [],
        position,
        rank: position,
    }));
    const categories = [
        { id: 'level', label: 'Level', single: true, rollup: 'max' },
        { id: 'tag', label: 'Tag', single: false, rollup: 'union' },
    ].map((category, position) => ({ required: false, position, ...category }));
    const formats = [
        {
            id: 'default',
            categoryOrder: ['level', 'tag'],
            separator: '/',
            categorySeparator: '/',
            view: 'default',
        },
    ];
    const scheme = {
        id: 'part-requirement',
        version: '1.0.0',
        name: 'Part requirement',
        concepts,
        categories,
        formats,
        defaultRenderFormat: 'default',
        hasParts,
        hasWholeCategoryRequirements: false,
        vocabulary: {
            whole: { singular: 'header' },
            part: { singular: 'clause' },
        },
        labelPresets: [],
        ...(hasParts && options.embedded !== false
            ? {
                  embeddedMarking: [
                      { pattern: '\\[([^\\]]+)\\]', template: '[{marking}] ' },
                  ],
              }
            : {}),
        ...(hasParts ? { contextFormats: { part: ['default'] } } : {}),
    };
    const engine = {
        calls,
        getScheme: () => scheme,
        getSchemeMeta: () => ({
            id: scheme.id,
            version: scheme.version,
            name: scheme.name,
            defaultRenderFormat: scheme.defaultRenderFormat,
            formats: mockRenderFormats(formats),
        }),
        listCategories: () => categories,
        getConceptsInCategory: (categoryId: string) =>
            concepts.filter((c) => c.categories.includes(categoryId)),
        process: (
            input: string | Assertion[],
            opts?: { assertions?: Assertion[] },
        ) =>
            answer('process', [input, opts], () =>
                read(
                    opts?.assertions?.length
                        ? [
                              ...opts.assertions,
                              ...(typeof input === 'string'
                                  ? parse(input).assertions
                                  : input),
                          ]
                        : input,
                ),
            ),
        validate: (input: string, opts?: unknown) =>
            answer('validate', [input, opts], () => read(input)),
        render: (assertions: Assertion[], opts?: unknown) =>
            answer('render', [assertions, opts], () => ({
                rendered: write(assertions),
                assessment: read(assertions).assessment,
            })),
        scan: (
            text: string,
            opts?: { outputFormat?: string; document?: ScanDocumentMarkings },
        ) =>
            answer('scan', [text, opts], (): ScanOutcome => {
                const results = hasParts
                    ? [...text.matchAll(MARK)].map((m) => ({
                          start: m.index,
                          end: m.index + m[0].length,
                          marking: m[0],
                          wrapped: true,
                          inner: m[1],
                          result: read(m[1]),
                      }))
                    : [];
                return {
                    results: results as never,
                    unread: [],
                    unmarked: hasParts
                        ? unmarkedIn(form, text, opts?.document)
                        : [],
                    limits: {
                        status: 'complete',
                        regionsFound: results.length,
                    },
                };
            }),
        suggest: (...args: unknown[]) =>
            answer('suggest', args, () => ({ suggestions: [] })),
        aggregate: (inputs: string[]) =>
            answer('aggregate', [inputs], () =>
                read(inputs.flatMap((input) => parse(input).assertions)),
            ),
        aggregateAssertions: (sets: Assertion[][]) =>
            answer('aggregateAssertions', [sets], () => read(sets.flat())),
        checkCoverage: (...args: unknown[]) =>
            answer('checkCoverage', args, () => ({
                covered: true,
                missing: [],
                missingLabels: [],
                excess: [],
                excessLabels: [],
                rendered: '',
            })),
        describeConcept: (conceptId: string) => ({ lines: [conceptId] }),
    };
    return engine;
}
