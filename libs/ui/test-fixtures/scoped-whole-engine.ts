/**
 * A stand-in scheme engine for specs about a whole marking written by more than
 * one field: a header line, the scheme's default scope, and a record block, a
 * scope of its own. Its answers are worked out here the way the engine works
 * them out, so a spec can say exactly which answer a field was given.
 *
 * The header line writes `level` (LOW, HIGH, rolled up by rank) and `tag`
 * (TAG-A). The record block writes `signer` (ALICE, BOB) and `basis` (POLICY),
 * one line each: `Signed: ALICE` and `Basis: POLICY`. A part marking is the
 * header line's text. The rules:
 *
 * - A whole must cover its parts: one whose level ranks below a part's is
 *   reported in `level`, as the engine reports part coverage.
 * - A record that names anything must name its signer.
 * - Under `strict`, a HIGH whole must carry TAG-A; a part need not. The finding
 *   names no category, only the concept it asks for, as a whole rule's finding
 *   does.
 * - Under `requireLevel`, a whole must carry a level, even an empty one, as a
 *   scheme with a required category judges a blank marking.
 * - Under `documentSigner`, a HIGH whole judged as its document (a call that
 *   names its parts, even none) must carry a signer, as a document's classified
 *   banner asks for its authority block.
 *
 * A call restricted to one surface is judged on what it states: a finding about
 * a category of another scope, or about a concept of one, is not made on it. A
 * whole that does not cover a part is offered the fix that raises its level to
 * the part's.
 *
 * The named condition `when-high` holds while the marking's level is HIGH.
 */
import type { Assertion, AssertionReference } from '@ezclassify/types';
import { mockScanOutcome } from '../src/engine-result-mock';
import { mockRenderFormats } from '../src/render-format-layout-mock';
import type { EngineCall } from './part-requirement-engine';

const CATEGORY: Record<string, string> = {
    'LOW': 'level',
    'HIGH': 'level',
    'TAG-A': 'tag',
    'ALICE': 'signer',
    'BOB': 'signer',
    'POLICY': 'basis',
};
const RANK: Record<string, number> = { LOW: 1, HIGH: 2 };
const HEADER = 'header/line';
const RECORD = 'record/block';
const SCOPE_OF: Record<string, string> = {
    level: 'header',
    tag: 'header',
    signer: 'record',
    basis: 'record',
};
const FORMATS = [
    {
        id: HEADER,
        surface: 'header',
        categoryOrder: ['level', 'tag'],
        separator: '/',
        categorySeparator: '/',
        view: 'default',
    },
    {
        id: RECORD,
        surface: 'record',
        mode: 'block' as const,
        categoryOrder: ['signer', 'basis'],
        view: 'default',
    },
];
const CATEGORIES = [
    { id: 'level', label: 'Level', single: true },
    { id: 'tag', label: 'Tag', single: false },
    {
        id: 'signer',
        label: 'Signer',
        single: true,
        scopes: ['record'],
    },
    {
        id: 'basis',
        label: 'Basis',
        single: false,
        scopes: ['record'],
    },
].map((category, position) => ({ required: false, position, ...category }));

const fact = (conceptId: string): Assertion => ({
    conceptId,
    categoryId: CATEGORY[conceptId],
    confidence: 'certain',
    source: 'parse',
});
const ref = (a: Assertion): AssertionReference => ({
    categoryId: a.categoryId,
    conceptId: a.conceptId,
});

/** The facts a text names, and the words it holds that name nothing. */
function read(text: string): { facts: Assertion[]; unread: string[] } {
    const words: readonly string[] = text.match(/[A-Z][A-Z-]+/g) ?? [];
    return {
        facts: words.filter((w) => w in CATEGORY).map(fact),
        unread: words.filter((w) => !(w in CATEGORY)),
    };
}

/** The text a surface writes for `facts`. */
function write(facts: readonly Assertion[], surface: string): string {
    const of = (category: string) =>
        facts.filter((a) => a.categoryId === category).map((a) => a.conceptId);
    if (surface === 'record')
        return [
            ...of('signer').map((id) => `Signed: ${id}`),
            ...of('basis').map((id) => `Basis: ${id}`),
        ].join('\n');
    const level = of('level').sort((a, b) => RANK[b] - RANK[a])[0];
    return [...(level ? [level] : []), ...of('tag')].join('/');
}

interface ProcessOpts {
    assertions?: Assertion[];
    outputFormat?: string;
    outputs?: string[];
    scope?: string;
    document?: { parts?: string[] };
    suggestFor?: string[];
    evaluateConditions?: string[];
    role?: string;
}

/** One judgment of a marking, as the engine gives it. */
function judge(
    input: string | readonly Assertion[],
    opts: ProcessOpts | undefined,
    strict: boolean,
    requireLevel = false,
    documentSigner = false,
) {
    const surface =
        opts?.outputFormat === RECORD
            ? 'record'
            : opts?.outputFormat === HEADER
              ? 'header'
              : (opts?.scope ?? 'header');
    const reading =
        typeof input === 'string' ? read(input) : { facts: [], unread: [] };
    const stated = [
        ...(typeof input === 'string' ? [] : input),
        ...(opts?.assertions ?? []),
        ...reading.facts,
    ];
    const facts = [
        ...new Map(stated.map((a) => [a.conceptId, fact(a.conceptId)])),
    ].map(([, a]) => a);
    const has = (id: string) => facts.some((a) => a.conceptId === id);
    const errors: import('@ezclassify/types').ValidationError[] =
        reading.unread.map((word) => ({
            id: 'unmatched-token',
            kind: 'unmatched-token',
            message: `"${word}" was not recognized.`,
        }));
    const level = Math.max(
        0,
        ...facts
            .filter((a) => a.categoryId === 'level')
            .map((a) => RANK[a.conceptId]),
    );
    for (const part of opts?.document?.parts ?? []) {
        const { facts: partFacts, unread } = read(part);
        if (unread.length || partFacts.length === 0) {
            errors.push({
                id: 'invalid-part',
                kind: 'invalid-part',
                message: 'A clause does not read as a valid clause marking.',
            });
            continue;
        }
        for (const p of partFacts.filter((a) => a.categoryId === 'level'))
            if (RANK[p.conceptId] > level)
                errors.push({
                    id: 'coverage-' + p.conceptId,
                    kind: 'part-coverage',
                    message: `The header does not cover ${p.conceptId}, which a clause carries.`,
                    categoryId: 'level',
                    affectedConcepts: [p],
                });
    }
    const highest = (opts?.document?.parts ?? [])
        .flatMap((part) => read(part).facts)
        .filter((a) => a.categoryId === 'level')
        .sort((a, b) => RANK[b.conceptId] - RANK[a.conceptId])[0];
    const held = facts.filter((a) => a.categoryId === 'level');
    const fixes =
        highest && RANK[highest.conceptId] > level
            ? [
                  {
                      resolves: errors
                          .filter((e) => e.kind === 'part-coverage')
                          .map((e) => e.id),
                      message: `Replace ${held.map((a) => a.conceptId).join(', ') || 'nothing'} with ${highest.conceptId}`,
                      rendered: write(
                          [
                              ...facts.filter((a) => a.categoryId !== 'level'),
                              fact(highest.conceptId),
                          ],
                          'header',
                      ),
                      keeps: facts
                          .filter((a) => a.categoryId !== 'level')
                          .map(ref),
                      adds: [ref(fact(highest.conceptId))],
                      removes: held.map(ref),
                  },
              ]
            : [];
    if (
        facts.some((a) => SCOPE_OF[a.categoryId] === 'record') &&
        !facts.some((a) => a.categoryId === 'signer')
    )
        errors.push({
            id: 'required-category',
            kind: 'required-category',
            message: 'Signer is required.',
            categoryId: 'signer',
        });
    if (
        requireLevel &&
        opts?.role !== 'part' &&
        !facts.some((a) => a.categoryId === 'level')
    )
        errors.push({
            id: 'required-category',
            kind: 'required-category',
            message: 'Level is required.',
            categoryId: 'level',
        });
    if (strict && opts?.role !== 'part' && has('HIGH') && !has('TAG-A'))
        errors.push({
            id: 'high-needs-tag',
            kind: 'rule',
            ruleId: 'high-needs-tag',
            message: 'A HIGH header must carry TAG-A.',
            affectedConcepts: [{ categoryId: 'tag', conceptId: 'TAG-A' }],
        });
    if (
        documentSigner &&
        opts?.document?.parts !== undefined &&
        opts?.role !== 'part' &&
        has('HIGH') &&
        !facts.some((a) => a.categoryId === 'signer') &&
        !errors.some(
            (e) => e.kind === 'required-category' && e.categoryId === 'signer',
        )
    )
        errors.push({
            id: 'required-category',
            kind: 'required-category',
            message: 'Signer is required.',
            categoryId: 'signer',
        });
    // A call restricted to a surface is judged on what it states.
    const restricted = opts?.scope;
    const findings = restricted
        ? errors.filter((error) =>
              error.categoryId !== undefined
                  ? SCOPE_OF[error.categoryId] === restricted
                  : !error.affectedConcepts?.some(
                        ({ categoryId }) => SCOPE_OF[categoryId] !== restricted,
                    ),
          )
        : errors;
    const render = (scope: string) => {
        const onSurface = facts.filter((a) => SCOPE_OF[a.categoryId] === scope);
        return {
            rendered: write(facts, scope),
            assessment: {
                emitted: onSurface.map(ref),
                omitted: facts.filter((a) => !onSurface.includes(a)).map(ref),
                collapsed: [],
                conflicts: [],
                unrepresentable: [],
            },
        };
    };
    return {
        assertions: facts,
        ...render(surface),
        valid: findings.length === 0,
        inputWasValid: findings.length === 0,
        errors: findings,
        warnings: [],
        appliedFixes: [],
        proposedFixes: findings.some((e) => e.kind === 'part-coverage')
            ? fixes
            : [],
        notices: [],
        ...(opts?.suggestFor && {
            suggestionsFor: Object.fromEntries(
                opts.suggestFor.map((id) => [
                    id,
                    { suggestions: [], warnings: [] },
                ]),
            ),
        }),
        renders: Object.fromEntries(
            (opts?.outputs ?? []).map((output) => [
                output,
                render(output === RECORD ? 'record' : 'header'),
            ]),
        ),
        recognition: {
            status: reading.unread.length ? 'partial' : 'complete',
            unmatched: [],
            corrections: [],
        },
        ...(opts?.evaluateConditions && {
            conditionResults: opts.evaluateConditions.map((name) => ({
                name,
                outcome:
                    name === 'when-high' && has('HIGH') ? 'holds' : 'fails',
            })),
        }),
    };
}

/**
 * A stand-in engine for the two-scope scheme.
 *
 * @param options.remote - Answer every call with a promise, as a remote adapter
 *   does, instead of in the same turn, as the in-process engine does
 * @param options.strict - Apply the whole rule that asks a HIGH whole for TAG-A
 * @param options.requireLevel - Report a whole that carries no level
 * @param options.documentSigner - Ask a HIGH document for a signer
 */
export function scopedWholeEngine(
    options: {
        remote?: boolean;
        strict?: boolean;
        requireLevel?: boolean;
        documentSigner?: boolean;
    } = {},
) {
    const calls: EngineCall[] = [];
    const answer = <T>(method: string, args: unknown[], value: () => T) => {
        calls.push({ method, args });
        const result = value();
        return options.remote ? Promise.resolve(result) : result;
    };
    const strict = !!options.strict;
    const requireLevel = !!options.requireLevel;
    const documentSigner = !!options.documentSigner;
    const concepts = Object.keys(CATEGORY).map((id, position) => ({
        id,
        name: id,
        views: { default: id },
        categories: [CATEGORY[id]],
        parents: [],
        aliases: [],
        position,
        rank: RANK[id] ?? 0,
    }));
    const scopes = [
        { id: 'header', label: 'Header' },
        { id: 'record', label: 'Record' },
    ];
    const scheme = {
        id: 'scoped-whole',
        version: '1.0.0',
        name: 'Scoped whole',
        concepts,
        categories: CATEGORIES,
        formats: FORMATS,
        defaultOutputFormat: HEADER,
        defaultWholeOutputFormat: HEADER,
        defaultPartOutputFormat: HEADER,
        scopes,
        defaultScope: 'header',
        hasParts: true,
        hasWholeCategoryRequirements: false,
        vocabulary: {
            whole: { singular: 'header' },
            part: { singular: 'clause' },
        },
        labelPresets: [],
        embeddedMarking: [
            { pattern: '\\[([^\\]]+)\\]', template: '[{marking}] ' },
        ],
        roleFormats: { part: [HEADER], whole: [HEADER] },
    };
    return {
        calls,
        getScheme: () => scheme,
        getSchemeMeta: () => ({
            id: scheme.id,
            version: scheme.version,
            name: scheme.name,
            defaultOutputFormat: HEADER,
            defaultWholeOutputFormat: HEADER,
            defaultPartOutputFormat: HEADER,
            formats: mockRenderFormats(FORMATS),
            scopes,
            defaultScope: 'header',
        }),
        listCategories: () => CATEGORIES,
        getConceptsInCategory: (categoryId: string) =>
            concepts.filter((c) => c.categories.includes(categoryId)),
        process: (input: string | Assertion[], opts?: ProcessOpts) =>
            answer('process', [input, opts], () =>
                judge(input, opts, strict, requireLevel, documentSigner),
            ),
        validate: (input: string, opts?: ProcessOpts) =>
            answer('validate', [input, opts], () =>
                judge(input, opts, strict, requireLevel, documentSigner),
            ),
        render: (
            assertions: Assertion[],
            format?: string | { format?: string; outputFormat?: string },
        ) => {
            const id =
                typeof format === 'string'
                    ? format
                    : (format?.format ?? format?.outputFormat ?? HEADER);
            return answer('render', [assertions, format], () => ({
                ...judge(assertions, { outputFormat: id }, strict),
            }));
        },
        scan: (text: string) =>
            answer('scan', [text], () => {
                const results = [...text.matchAll(/\[([^\]\n]*)\]/g)].map(
                    (m) => ({
                        span: { start: m.index, end: m.index + m[0].length },

                        marking: m[0],
                        wrapped: true,
                        inner: m[1],
                        validation: judge(m[1], undefined, false),
                    }),
                );
                return {
                    ...mockScanOutcome(results as never),
                };
            }),
        suggest: (...args: unknown[]) =>
            answer('suggest', args, () => ({ suggestions: [] })),
        aggregate: (inputs: string[]) =>
            answer('aggregate', [inputs], () =>
                judge(
                    inputs.flatMap((input) => read(input).facts),
                    undefined,
                    false,
                ),
            ),
        aggregateAssertions: (sets: Assertion[][]) =>
            answer('aggregateAssertions', [sets], () =>
                judge(sets.flat(), undefined, false),
            ),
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
}
