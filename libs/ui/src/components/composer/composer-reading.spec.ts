/**
 * How an engine result becomes the composer's reading: completeness from
 * recognition, carry-forward of what the format cannot write, and the additive
 * merge. Isolated from any engine, so the assertions-versus-rendered mismatch
 * class (a rendered string that names a different set than the assertions it
 * travels with) is pinned directly, and so is the number of engine calls one
 * read makes.
 */
import { describe, expect, it, vi } from 'vitest';
import type {
    Assertion,
    ProcessResult,
    ValidateResult,
} from '@ezclassify/types';
import {
    readAdditiveDraft,
    readWholeDraft,
    readingFromResult,
    suggestionForAssertion,
    type ComposerEngineBinding,
    type ComposerProcessRequest,
} from './composer-reading';

function a(
    conceptId: string,
    categoryId: string,
    extra: Partial<Assertion> = {},
): Assertion {
    return {
        conceptId,
        categoryId,
        confidence: 'certain',
        source: 'user',
        ...extra,
    };
}

function result(
    assertions: Assertion[],
    rendered: string,
    status?: 'complete' | 'partial' | 'unrecognized',
    unmatched: { start: number; end: number; text: string }[] = [],
): ProcessResult {
    return {
        assertions,
        rendered,
        valid: true,
        errors: [],
        warnings: [],
        appliedFixes: [],
        proposedFixes: [],
        ...(status
            ? {
                  recognition: {
                      status,
                      unmatched: unmatched.map(({ start, end, text }) => ({
                          span: { start, end },
                          text,
                      })),
                      corrections: [],
                  },
              }
            : {}),
    } as unknown as ProcessResult;
}

/** What validate answers for a text: the facts it states. */
function read(assertions: Assertion[]): ValidateResult {
    return { assertions } as unknown as ValidateResult;
}

type Process = (
    text: string,
    request?: ComposerProcessRequest,
) => Promise<ProcessResult>;

describe('readingFromResult', () => {
    it('is complete only when recognition accounted for every character', () => {
        expect(
            readingFromResult(
                result([a('S', 'level')], 'S', 'complete'),
                'S',
                'default',
            ).complete,
        ).toBe(true);
        const partial = readingFromResult(
            result([a('S', 'level')], 'S zz', 'partial', [
                { start: 2, end: 4, text: 'zz' },
            ]),
            'S zz',
            'default',
        );
        expect(partial.complete).toBe(false);
        expect(partial.unmatched).toEqual([{ start: 2, end: 4, text: 'zz' }]);
    });

    it('is not complete without recognition, however many assertions came back', () => {
        expect(
            readingFromResult(result([a('S', 'level')], 'S'), 'S zz', 'default')
                .complete,
        ).toBe(false);
    });

    it('keeps the draft in place of a refused write and says why', () => {
        const refused = {
            ...result([a('S', 'level')], '[unrepresentable:lossy]', 'complete'),
            assessment: {
                emitted: [],
                omitted: [],
                collapsed: [],
                conflicts: [],
                unrepresentable: [{ output: 'default', reason: 'lossy' }],
            },
        } as unknown as ProcessResult;

        const reading = readingFromResult(refused, 'S', 'default');

        expect(reading.rendered).toBe('S');
        expect(reading.refusal).toEqual([
            'Cannot display format "default": output "default" was refused (lossy).',
        ]);
        expect(reading.assertions).toEqual([a('S', 'level')]);
    });

    it('treats an empty draft as complete: it clears the value', () => {
        expect(
            readingFromResult(result([], '', 'unrecognized'), '  ', 'default')
                .complete,
        ).toBe(true);
    });
});

describe('readWholeDraft', () => {
    it('sends an invisible committed assertion beside the text in one call', async () => {
        const process = vi.fn<Process>(async (_text, request) =>
            result(
                [a('S', 'level'), ...(request?.chosen ?? [])],
                'S (with MAIN)',
                'complete',
            ),
        );
        const binding: ComposerEngineBinding = {
            process,
            coveredCategories: () => new Set(['level']),
        };
        const reading = await readWholeDraft(
            binding,
            'S',
            [a('S', 'level'), a('MAIN', 'branch')],
            'default',
        );
        expect(reading.assertions.map((x) => x.conceptId).sort()).toEqual([
            'MAIN',
            'S',
        ]);
        // The rendered string describes the set actually returned.
        expect(reading.rendered).toBe('S (with MAIN)');
        // Recognition still comes from the text as typed.
        expect(reading.complete).toBe(true);
        expect(process).toHaveBeenCalledTimes(1);
        expect(process).toHaveBeenCalledWith('S', {
            chosen: [a('MAIN', 'branch')],
        });
    });

    it('sends the text alone when nothing needs carrying', async () => {
        const process = vi.fn<Process>(async () =>
            result([a('S', 'level')], 'S', 'complete'),
        );
        await readWholeDraft(
            { process, coveredCategories: () => new Set(['level']) },
            'S',
            [a('S', 'level')],
            'default',
        );
        expect(process).toHaveBeenCalledTimes(1);
        expect(process).toHaveBeenCalledWith('S', {});
    });

    it('carries nothing when the adapter cannot say what its format writes', async () => {
        const process = vi.fn<Process>(async () => result([], '', 'complete'));
        const reading = await readWholeDraft(
            { process },
            '',
            [a('MAIN', 'branch')],
            'default',
        );
        expect(reading.assertions).toEqual([]);
        expect(process).toHaveBeenCalledWith('', {});
    });
});

describe('readAdditiveDraft', () => {
    const replacing = (
        list: readonly Assertion[],
        ref: { conceptId: string; categoryId: string },
    ) => [
        ...list.filter((x) => x.categoryId !== ref.categoryId),
        a(ref.conceptId, ref.categoryId),
    ];

    it('sends the text with what is left of the base after the add rule, reading completeness from the text', async () => {
        const validate = vi.fn(async () => read([a('U', 'level')]));
        const process = vi.fn<Process>(async (_text, request) =>
            result(
                [...(request?.chosen ?? []), a('U', 'level')],
                'NP/U//zz',
                'partial',
                [{ start: 2, end: 4, text: 'zz' }],
            ),
        );
        const write = vi.fn(async () => ({ rendered: 'NP/U' }));
        const reading = await readAdditiveDraft(
            { process, validate, write },
            'U zz',
            [a('S', 'level'), a('NP', 'caveat')],
            replacing,
            'default',
        );
        // The typed level replaces the base's; the caveat goes beside the text.
        expect(process).toHaveBeenCalledTimes(1);
        expect(process).toHaveBeenCalledWith('U zz', {
            chosen: [a('NP', 'caveat')],
        });
        expect(reading.assertions.map((x) => x.conceptId)).toEqual(['NP', 'U']);
        expect(reading.complete).toBe(false);
        expect(reading.unmatched[0].text).toBe('zz');
        expect(write).toHaveBeenCalledExactlyOnceWith(reading.assertions);
        expect(reading.rendered).toBe('NP/U//zz');
        expect(reading.renderedFacts).toBe('NP/U');
    });

    it('does not render the facts again for text alone or assertions alone', async () => {
        const write = vi.fn(async () => ({ rendered: 'S' }));
        const level = a('S', 'level');
        const binding = {
            process: async (text: string) =>
                text
                    ? result([level], 'S//zz', 'partial', [
                          { start: 2, end: 4, text: 'zz' },
                      ])
                    : result([level], 'S'),
            validate: async () => read([level]),
            write,
        };
        const draft = await readAdditiveDraft(
            binding,
            'S zz',
            [],
            replacing,
            'default',
        );
        const held = await readAdditiveDraft(
            binding,
            '',
            [level],
            replacing,
            'default',
        );
        expect(draft.unmatched).toEqual([{ start: 2, end: 4, text: 'zz' }]);
        expect(held.rendered).toBe('S');
        expect(write).not.toHaveBeenCalled();
    });

    it('reports the combined marking as the engine judged it, offering exactly the fixes it proved', async () => {
        const proven = {
            resolves: ['one-level'],
            message: 'Keep SEALED.',
            rendered: 'NP/S',
            keeps: [
                { conceptId: 'NP', categoryId: 'caveat' },
                { conceptId: 'S', categoryId: 'level' },
            ],
            adds: [],
            removes: [{ conceptId: 'U', categoryId: 'level' }],
        };
        const validate = vi.fn(async () =>
            read([a('U', 'level'), a('S', 'level')]),
        );
        const process = vi.fn<Process>(
            async () =>
                ({
                    ...result([a('NP', 'caveat'), a('S', 'level')], 'NP/S'),
                    valid: false,
                    errors: [
                        {
                            id: 'one-level',
                            kind: 'rule',
                            ruleId: 'one-level',
                            message: 'Choose one level.',
                        },
                    ],
                    proposedFixes: [proven],
                }) as unknown as ProcessResult,
        );
        const reading = await readAdditiveDraft(
            { process, validate },
            'U//S',
            [a('C', 'level'), a('NP', 'caveat')],
            replacing,
            'default',
        );
        expect(reading.valid).toBe(false);
        expect(reading.errors.map((e) => e.ruleId ?? e.kind)).toEqual([
            'one-level',
        ]);
        expect(reading.proposedFixes).toEqual([proven]);
        // One read of the text, one process of the marking: no fix proved again.
        expect(validate).toHaveBeenCalledTimes(1);
        expect(process).toHaveBeenCalledTimes(1);
    });

    it('reads an empty text as the base alone, without reading any text', async () => {
        const validate = vi.fn(async () => read([]));
        const process = vi.fn<Process>(async (_text, request) =>
            result([...(request?.chosen ?? [])], 'S'),
        );
        const reading = await readAdditiveDraft(
            { process, validate },
            '',
            [a('S', 'level'), a('I', 'x', { confidence: 'inferred' })],
            (l) => [...l],
            'default',
        );
        // Only what the user stated goes back to the engine.
        expect(process).toHaveBeenCalledWith('', { chosen: [a('S', 'level')] });
        expect(validate).not.toHaveBeenCalled();
        expect(reading.complete).toBe(true);
    });

    it('refuses a text it cannot read for the add rule', async () => {
        const process = vi.fn<Process>(async () => result([], ''));
        await expect(
            readAdditiveDraft({ process }, 'U', [], replacing, 'default'),
        ).rejects.toThrow(/validate/);
        expect(process).not.toHaveBeenCalled();
    });
});

describe('suggestionForAssertion', () => {
    it('labels a fact the way the field format writes it, grouped by its category', () => {
        const s = suggestionForAssertion(
            a('MAIN', 'branch'),
            {
                concepts: [
                    {
                        id: 'MAIN',
                        name: 'Our School',
                        views: { default: 'OUR SCHOOL', short: 'OS' },
                    },
                ] as never,
                categories: [{ id: 'branch', label: 'Branch' }] as never,
            },
            'short',
        );
        expect(s?.label).toBe('OS');
        expect(s?.group).toBe('Branch');
        expect(s?.selected).toBe(true);
    });
});
