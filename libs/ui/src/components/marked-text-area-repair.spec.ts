import { openFieldTools } from '../../test-fixtures/marking-tools';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { schemeOnlyContext } from '../../test-fixtures/context-doubles';
import { MarkedTextArea } from './marked-text-area';
import { mockRenderFormats } from '../render-format-layout-mock';
import type { ScanResult } from '@ezclassify/types';
import { mockScanOutcome } from '../engine-result-mock';

/**
 * MarkedTextArea auto-repair rendering.
 *
 * Deleting part of a marking such as "OC/NF" from "TS//SI-G//OC/NF" can trigger
 * an engine repair. The repaired marking must retain its highlight,
 * parentheses, and applied-fix indicator. applyRepairs() awaits the re-scan so
 * the display uses segment positions from the repaired text.
 */

/** What writing a marking did when it left nothing out. */
const NO_LOSS = {
    emitted: [],
    omitted: [],
    collapsed: [],
    conflicts: [],
    unrepresentable: [],
};

/**
 * A complete scan outcome around markings these cases describe in part. The
 * cases state the members the repair path reads and leave the rest of a scan
 * result out, so the fixtures are cast to the full shape at this one point.
 */
function scanned(results: readonly object[]) {
    return mockScanOutcome(results as ScanResult[]);
}

function createMockEngine(overrides: Record<string, any> = {}): any {
    const concepts = [
        {
            id: 'U',
            name: 'U',
            views: { default: 'U' },
            categories: ['level'],
            parents: [],
            aliases: [],
            position: 1,
        },
        {
            id: 'S',
            name: 'S',
            views: { default: 'S' },
            categories: ['level'],
            parents: [],
            aliases: [],
            position: 2,
        },
        {
            id: 'TS',
            name: 'TS',
            views: { default: 'TS' },
            categories: ['level'],
            parents: [],
            aliases: [],
            position: 3,
        },
    ];
    const categories = [
        {
            id: 'level',
            label: 'Level',
            required: false,
            single: true,
            rollup: 'max',
            position: 1,
        },
    ];
    const scheme = {
        id: 'repair-test',
        version: '1.0.0',
        name: 'Repair Test',
        concepts,
        categories,
        formats: [
            {
                id: 'default',
                categoryOrder: ['level'],
                separator: '/',
                categorySeparator: '//',
                view: 'default',
            },
        ],
        defaultOutputFormat: 'default',
        embeddedMarking: [
            { pattern: '\\(([^)]+)\\)', template: '({marking}) ' },
        ],
        roleFormats: { part: ['default'] },
        ...overrides.scheme,
    };

    return {
        getScheme: () => scheme,
        getSchemeMeta: () => ({
            id: scheme.id,
            version: scheme.version,
            name: scheme.name,
            defaultOutputFormat: scheme.defaultOutputFormat,
            formats: mockRenderFormats(scheme.formats),
            scopes: [],
        }),
        listCategories: () => categories,
        getConceptsInCategory: (catId: string) =>
            concepts.filter((c: any) => c.categories?.includes(catId)),
        process: (input: string, _opts?: any) => ({
            assertions: input
                ? [
                      {
                          conceptId: input.replace(/[^A-Z]/g, ''),
                          categoryId: 'level',
                          confidence: 'certain',
                          source: 'parse',
                      },
                  ]
                : [],
            rendered: input.replace(/[^A-Z/]/g, ''),
            valid: true,
            inputWasValid: true,
            errors: [],
            warnings: [],
            appliedFixes: [],
            proposedFixes: [],
            notices: [],
            assessment: NO_LOSS,
        }),
        scan: (text: string, _opts?: any) => {
            const results: any[] = [];
            const re = /\(([^)]+)\)/g;
            let m;
            while ((m = re.exec(text)) !== null) {
                const marking = m[0];
                const inner = m[1];
                results.push({
                    span: { start: m.index, end: m.index + marking.length },

                    marking,
                    wrapped: true,
                    inner,
                    validation: {
                        assertions: [
                            {
                                conceptId: inner.replace(/[^A-Z]/g, ''),
                                categoryId: 'level',
                                confidence: 'certain',
                                source: 'parse',
                            },
                        ],
                        rendered: inner,
                        valid: true,
                        errors: [],
                        appliedFixes: [],
                        notices: [],
                        assessment: NO_LOSS,
                    },
                });
            }
            return scanned(results);
        },
        suggest: () => ({ suggestions: [] }),
        aggregate: () => ({ rendered: '', assertions: [] }),
        describeConcept: (conceptId: string) => ({ lines: [conceptId] }),
        ...overrides,
    };
}

function wait(ms = 400): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
}

let container: HTMLDivElement;

beforeEach(() => {
    document.body.innerHTML = '';
    container = document.createElement('div');
    document.body.appendChild(container);
});

afterEach(() => {
    document.body.innerHTML = '';
});

const toCtx = (eng: unknown) => schemeOnlyContext(eng as never);

describe('MarkedTextArea repair rendering', () => {
    it.each([
        ['complete', false, false],
        ['partial', false, true],
        ['complete', true, true],
    ] as const)(
        'reports banner mismatch separately from scan completeness (%s, extra rule error: %s)',
        async (status, ruleError, incomplete) => {
            const engine = createMockEngine();
            const read = engine.process('S');
            const mismatch = {
                id: 'exceeds-whole',
                kind: 'exceeds-whole',
                message: 'The banner does not cover S.',
            };
            engine.process = () => ({
                ...read,
                valid: false,
                recognition: { status, unmatched: [] },
                errors: ruleError
                    ? [mismatch, { kind: 'rule', message: 'Missing category.' }]
                    : [mismatch],
            });
            const textarea = document.createElement('textarea');
            textarea.value = '(S) Review the draft.';
            container.appendChild(textarea);
            const mta = new MarkedTextArea();
            const onScanCompleteness = vi.fn();
            try {
                await mta.init(container, toCtx(engine), {
                    resolveMarkingPlacement: () => ({
                        role: 'part',
                        document: { whole: { marking: 'U' } },
                    }),
                    onScanCompleteness,
                });
                const [part] = mta.getSegments();
                expect(part.valid).toBe(false);
                expect(part.errors).toContain(mismatch.message);
                expect(onScanCompleteness.mock.calls).toEqual(
                    incomplete ? [[false]] : [],
                );
                expect(textarea.value).toBe('(S) Review the draft.');
            } finally {
                mta.destroy();
            }
        },
    );

    it('keeps a complete rule failure on the mark without a native scan error', async () => {
        const engine = createMockEngine();
        const recognition = { status: 'complete', unmatched: [] };
        const result = {
            ...engine.process('S'),
            valid: false,
            errors: [
                {
                    id: 'missing',
                    kind: 'rule',
                    ruleId: 'missing',
                    message: 'Select a level.',
                },
            ],
        };
        engine.process = vi.fn(
            (_input: string, opts?: { assertions?: unknown[] }) =>
                opts?.assertions?.length ? result : { ...result, recognition },
        );
        engine.scan = () =>
            scanned([
                {
                    span: { start: 0, end: 3 },

                    marking: '(S)',
                    wrapped: true,
                    inner: 'S',
                    validation: { ...result, recognition },
                },
            ]);
        const textarea = document.createElement('textarea');
        textarea.value = '(S) Review the draft.';
        container.appendChild(textarea);
        const mta = new MarkedTextArea();
        const onScanCompleteness = vi.fn();
        await mta.init(container, toCtx(engine), { onScanCompleteness });
        try {
            expect(mta.getSegments()[0]).toMatchObject({
                valid: false,
                errors: ['Select a level.'],
            });
            expect(onScanCompleteness).toHaveBeenLastCalledWith(false);
            expect(textarea.checkValidity()).toBe(true);
            const chip = container.querySelector<HTMLElement>(
                '.marked-textarea-chip--invalid',
            );
            chip!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
            await wait();
            expect(
                container.querySelector('.inline-editor-input'),
            ).not.toBeNull();
            engine.process.mockClear();
            document.body.dispatchEvent(
                new MouseEvent('mousedown', { bubbles: true }),
            );
            await wait();
            expect(engine.process).not.toHaveBeenCalled();
            expect(container.querySelector('.inline-editor-input')).toBeNull();
            expect(textarea.value).toBe('(S) Review the draft.');
            expect(mta.getSegments()[0].valid).toBe(false);
            expect(textarea.checkValidity()).toBe(true);
        } finally {
            mta.destroy();
        }
    });

    it('maintains chip rendering after syncFromTextarea completes', async () => {
        const engine = createMockEngine();
        const textarea = document.createElement('textarea');
        textarea.value = '(U) Paragraph one.\n\n(S) Paragraph two.';
        container.appendChild(textarea);

        const mta = new MarkedTextArea();
        await mta.init(container, toCtx(engine));
        await wait();

        const segments = mta.getSegments();
        expect(segments.length).toBeGreaterThanOrEqual(2);
    });

    it('keeps a valid loaded marking valid when rendering only normalizes its display order', async () => {
        const engine = createMockEngine({
            process: (input: string) => ({
                assertions: [],
                rendered: input === 'TSX' ? 'TS//OC/NF' : input,
                valid: true,
                inputWasValid: true,
                errors: [],
                warnings: [],
                appliedFixes: [],
                proposedFixes: [],
                notices: [],
                assessment: NO_LOSS,
            }),
            scan: () =>
                scanned([
                    {
                        span: { start: 0, end: 5 },

                        marking: '(TSX)',
                        wrapped: true,
                        inner: 'TSX',
                        validation: {
                            assertions: [],
                            rendered: 'TS//OC/NF',
                            valid: true,
                            errors: [],
                            appliedFixes: [],
                            notices: [],
                            assessment: NO_LOSS,
                        },
                    },
                ]),
        });
        const textarea = document.createElement('textarea');
        textarea.value = '(TSX) Some text.';
        container.appendChild(textarea);

        const mta = new MarkedTextArea();
        await mta.init(container, toCtx(engine));
        await wait();

        expect(textarea.value).toBe('(TSX) Some text.');
        expect(mta.getSegments()[0]?.valid).toBe(true);
        expect(mta.getSegments()[0]?.errors).toEqual([]);
    });

    it('preserves typed source and segment positions on rescan', async () => {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        let repairApplied = false;
        const engine = createMockEngine({
            process: (input: string) => {
                const inner = input.replace(/[^A-Z/]/g, '');
                const repaired = inner === 'TSX' ? 'TS' : inner;
                return {
                    assertions: [
                        {
                            conceptId: repaired,
                            categoryId: 'level',
                            confidence: 'certain',
                            source: 'parse',
                        },
                    ],
                    rendered: repaired,
                    valid: true,
                    inputWasValid: inner === repaired,
                    errors: [],
                    warnings: [],
                    appliedFixes:
                        inner !== repaired
                            ? [
                                  {
                                      ruleId: 'test',
                                      description: 'repaired',
                                      message: 'Removed the invalid suffix',
                                      before: inner,
                                      after: repaired,
                                  },
                              ]
                            : [],
                    proposedFixes: [],
                    notices: [],
                    assessment: NO_LOSS,
                };
            },
            scan: (text: string) => {
                const results: any[] = [];
                const re = /\(([^)]+)\)/g;
                let m;
                while ((m = re.exec(text)) !== null) {
                    const marking = m[0];
                    const inner = m[1];
                    const repaired = inner.trim() === 'TSX' ? 'TS' : inner;
                    if (repaired !== inner) repairApplied = true;
                    results.push({
                        span: { start: m.index, end: m.index + marking.length },

                        marking,
                        wrapped: true,
                        inner,
                        validation: {
                            assertions: [
                                {
                                    conceptId: repaired,
                                    categoryId: 'level',
                                    confidence: 'certain',
                                    source: 'parse',
                                },
                            ],
                            rendered: repaired,
                            valid: true,
                            inputWasValid: inner === repaired,
                            recognition: { status: 'complete', unmatched: [] },
                            errors: [],
                            appliedFixes:
                                inner !== repaired
                                    ? [
                                          {
                                              ruleId: 'test',
                                              description: 'repaired',
                                              message:
                                                  'Removed the invalid suffix',
                                          },
                                      ]
                                    : [],
                            notices: [],
                            assessment: NO_LOSS,
                        },
                    });
                }
                return scanned(results);
            },
        });

        const textarea = document.createElement('textarea');
        textarea.value = '(TSX) Some text.';
        container.appendChild(textarea);

        const mta = new MarkedTextArea();
        await mta.init(container, toCtx(engine));
        await wait();

        expect(textarea.value).toBe('(TSX) Some text.');
        expect(mta.getSegments()[0]?.valid).toBe(true);
        expect(mta.getSegments()[0]?.warnings?.length).toBeGreaterThan(0);
        expect(mta.getSegments()[0]?.errors).toEqual([]);

        textarea.value = '(TSX ) Some text.';
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
        await wait();
        expect(textarea.value).toBe('(TSX ) Some text.');
        const [segment] = mta.getSegments();
        expect(textarea.value.slice(segment.start, segment.end)).toBe('(TSX )');
        expect(segment.valid).toBe(true);
        expect(segment.warnings?.length).toBeGreaterThan(0);
    });

    it.each([true, false])(
        'preserves loaded source even for an engine repair (valid=%s)',
        async (valid) => {
            const fix = {
                kind: 'rule',
                ruleId: 'si-g-requires-orcon',
                action: 'add',
                adds: [{ conceptId: 'ORCON', categoryId: 'dissem' }],
                message: 'Added ORCON',
            };
            const read = (inner: string) => ({
                assertions: [],
                rendered: inner === 'TS//SI-G' ? 'TS//SI-G//OC' : inner,
                valid: inner !== 'TS//SI-G' || valid,
                inputWasValid: inner !== 'TS//SI-G',
                errors: [],
                warnings: [],
                appliedFixes: inner === 'TS//SI-G' ? [fix] : [],
                assessment: NO_LOSS,
                recognition: { status: 'complete', unmatched: [] },
            });
            const engine = createMockEngine({
                process: read,
                scan: (text: string) =>
                    scanned(
                        Array.from(text.matchAll(/\(([^)]+)\)/g), (match) => ({
                            span: {
                                start: match.index,
                                end: match.index! + match[0].length,
                            },

                            marking: match[0],
                            inner: match[1],
                            wrapped: true,
                            validation: read(match[1]),
                        })),
                    ),
            });
            const textarea = document.createElement('textarea');
            textarea.value =
                '(TS//SI-G) Reviewed the case.\n(U) Meeting notes.';
            container.appendChild(textarea);
            const mta = new MarkedTextArea();
            try {
                await mta.init(container, toCtx(engine));
                const expected = '(TS//SI-G)';
                expect(textarea.value).toBe(
                    expected + ' Reviewed the case.\n(U) Meeting notes.',
                );
                expect(
                    mta.getSegments().map((segment) => segment.marking),
                ).toEqual([expected, '(U)']);
            } finally {
                mta.destroy();
            }
        },
    );

    it('leaves a loaded marking untouched when the author only navigates through it', async () => {
        const fix = {
            ruleId: 'repair-tsx',
            description: 'Repair TSX',
            message: 'Removed the invalid suffix',
            before: 'TSX',
            after: 'TS',
        };
        const assertions = [
            {
                conceptId: 'TS',
                categoryId: 'level',
                confidence: 'certain',
                source: 'parse',
            },
        ];
        let sourceNeedsRepair = true;
        const engine = createMockEngine({
            process: (input: string, opts?: any) => ({
                assertions: opts?.assertions ?? assertions,
                rendered: input === 'TSX' || opts?.assertions ? 'TS' : input,
                valid: true,
                inputWasValid: input !== 'TSX',
                errors: [],
                warnings: [],
                appliedFixes:
                    input === 'TSX' || (sourceNeedsRepair && opts?.assertions)
                        ? [fix]
                        : [],
                proposedFixes: [],
                notices: [],
                assessment: NO_LOSS,
            }),
            scan: (text: string) => {
                const repairNeeded = text.startsWith('(TSX)');
                sourceNeedsRepair = repairNeeded;
                return scanned([
                    {
                        span: { start: 0, end: repairNeeded ? 5 : 4 },

                        marking: repairNeeded ? '(TSX)' : '(TS)',
                        inner: repairNeeded ? 'TSX' : 'TS',
                        wrapped: true,
                        validation: {
                            assertions,
                            rendered: 'TS',
                            valid: true,
                            errors: [],
                            appliedFixes: repairNeeded ? [fix] : [],
                            inputWasValid: !repairNeeded,
                            recognition: { status: 'complete', unmatched: [] },
                            notices: [],
                            assessment: NO_LOSS,
                        },
                    },
                ]);
            },
        });
        const textarea = document.createElement('textarea');
        textarea.value = '(TSX) Some text.';
        container.appendChild(textarea);

        const mta = new MarkedTextArea();
        await mta.init(container, toCtx(engine));
        await wait();
        expect(textarea.value).toBe('(TSX) Some text.');

        const chip = container.querySelector<HTMLElement>(
            '.marked-textarea-chip',
        );
        chip!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        await wait();
        expect(container.querySelector('.inline-editor-input')).not.toBeNull();
        document.body.dispatchEvent(
            new MouseEvent('mousedown', { bubbles: true }),
        );
        await wait();

        expect(textarea.value).toBe('(TSX) Some text.');
        expect(mta.getSegments()[0]?.warnings).toContain(fix.message);
    });

    it('preserves paragraph fixes across prose edits and withdraws them for a changed whole', async () => {
        const assertions = [
            {
                conceptId: 'S',
                categoryId: 'level',
                confidence: 'certain',
                source: 'parse',
            },
        ];
        const finding = {
            id: 'whole-review',
            kind: 'rule',
            ruleId: 'whole-review',
            message: 'Update this mark.',
        };
        const invalid = {
            assertions,
            rendered: 'S',
            valid: false,
            recognition: { status: 'complete', unmatched: [] },
            errors: [finding],
            warnings: [],
            appliedFixes: [],
            proposedFixes: [
                {
                    resolves: ['whole-review'],
                    message: 'Replace S with TS.',
                    rendered: 'TS',
                    keeps: [],
                    removes: [{ categoryId: 'level', conceptId: 'S' }],
                    adds: [{ categoryId: 'level', conceptId: 'TS' }],
                },
            ],
            notices: [],
            assessment: NO_LOSS,
        };
        let finishRead: ((result: typeof invalid) => void) | undefined;
        let pending = false;
        const engine = createMockEngine({
            scan: vi.fn(() =>
                scanned([
                    {
                        span: { start: 0, end: 3 },

                        marking: '(S)',
                        inner: 'S',
                        wrapped: true,
                        validation: { ...invalid, valid: true, errors: [] },
                    },
                ]),
            ),
            process: () =>
                pending
                    ? new Promise<typeof invalid>((resolve) => {
                          finishRead = resolve;
                      })
                    : invalid,
        });
        const textarea = document.createElement('textarea');
        textarea.value = '(S) Keep this paragraph.';
        container.appendChild(textarea);
        const field = new MarkedTextArea();
        try {
            await field.init(container, toCtx(engine), {
                resolveMarkingPlacement: () => ({
                    role: 'part',
                    document: { whole: { marking: 'TS' } },
                }),
            });
            textarea.value = '(S) Edited prose.';
            textarea.dispatchEvent(new Event('input', { bubbles: true }));
            await vi.waitFor(() =>
                expect(engine.scan).toHaveBeenCalledTimes(2),
            );
            expect(field.getSegments()[0]?.errors).toEqual([finding.message]);
            const fix = openFieldTools(
                container,
            )!.querySelector<HTMLButtonElement>('.ez-validation-errors__fix')!;
            expect(fix.textContent).toBe('Replace S with TS');

            pending = true;
            field.refreshWhole();
            await vi.waitFor(() => expect(finishRead).toBeDefined());
            fix.click();
            expect(textarea.value).toBe('(S) Edited prose.');
            expect(
                openFieldTools(container)?.querySelector(
                    '.ez-validation-errors__fix',
                ),
            ).toBeNull();
        } finally {
            finishRead?.({ ...invalid, proposedFixes: [] });
            field.destroy();
        }
    });

    it('never commits a proposed fix that requires an explicit author decision', async () => {
        const proposal = {
            resolves: ['explicit-fdr'],
            rendered: 'S//RELIDO',
            keeps: [{ conceptId: 'S', categoryId: 'level' }],
            adds: [{ conceptId: 'RELIDO', categoryId: 'dissem' }],
            removes: [],
            message: 'Choose RELIDO explicitly',
        };
        const authoredAssertions = [
            {
                conceptId: 'S',
                categoryId: 'level',
                confidence: 'certain',
                source: 'parse',
            },
        ];
        const engine = createMockEngine({
            process: (input: string) => ({
                assertions: authoredAssertions,
                rendered: input,
                valid: false,
                inputWasValid: false,
                errors: [
                    {
                        id: 'explicit-fdr',
                        kind: 'rule',
                        ruleId: 'explicit-fdr',
                        message: proposal.message,
                    },
                ],
                warnings: [],
                appliedFixes: [],
                proposedFixes: [proposal],
                notices: [],
                assessment: NO_LOSS,
            }),
            scan: (text: string) => {
                const marking = text.match(/\(([^)]+)\)/)?.[0] ?? '(S)';
                const inner = marking.slice(1, -1);
                return scanned([
                    {
                        span: { start: 0, end: marking.length },

                        marking,
                        wrapped: true,
                        inner,
                        validation: {
                            assertions: authoredAssertions,
                            rendered: marking.slice(1, -1),
                            valid: false,
                            inputWasValid: false,
                            errors: [
                                {
                                    id: 'explicit-fdr',
                                    kind: 'rule',
                                    ruleId: 'explicit-fdr',
                                    message: proposal.message,
                                },
                            ],
                            appliedFixes: [],
                            proposedFixes: [proposal],
                            notices: [],
                            assessment: NO_LOSS,
                        },
                    },
                ]);
            },
        });
        const textarea = document.createElement('textarea');
        textarea.value = '(S) Some text.';
        container.appendChild(textarea);

        const mta = new MarkedTextArea();
        await mta.init(container, toCtx(engine));
        await wait();

        textarea.value = '(S ) Some text.';
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
        await wait();
        expect(textarea.value).toBe('(S ) Some text.');

        const chip = container.querySelector<HTMLElement>(
            '.marked-textarea-chip--invalid',
        );
        chip!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        await wait();
        document.body.dispatchEvent(
            new MouseEvent('mousedown', { bubbles: true }),
        );
        await wait();

        expect(textarea.value).toBe('(S ) Some text.');
        expect(textarea.value).not.toContain('RELIDO');
        expect(mta.getSegments()[0]?.valid).toBe(false);
    });

    it('repairs only the captured text in a nondefault wrapper', async () => {
        const fix = {
            resolves: ['missing'],
            message: 'Insert separator.',
            rendered: 'A/B',
            keeps: [],
            removes: [],
            adds: [{ categoryId: 'type', conceptId: 'B' }],
        };
        const read = (inner: string) => ({
            assertions: [
                {
                    categoryId: 'type',
                    conceptId: 'A',
                    confidence: 'certain',
                    source: 'parse',
                },
            ],
            rendered: 'A',
            valid: false,
            errors: [
                {
                    id: 'missing',
                    kind: 'rule',
                    ruleId: 'missing',
                    message: fix.message,
                },
            ],
            warnings: [],
            appliedFixes: [],
            assessment: NO_LOSS,
            proposedFixes: [fix],
            recognition: { status: 'partial', unmatched: [inner] },
        });
        const engine = createMockEngine({
            process: read,
            scan: (text: string) =>
                scanned(
                    Array.from(text.matchAll(/\[([^\]]+)\]/g), (m) => ({
                        span: { start: m.index, end: m.index! + m[0].length },

                        marking: m[0],
                        wrapped: true,
                        inner: m[1],
                        validation: read(m[1]),
                        proposedFixes: [fix],
                    })),
                ),
        });
        const textarea = document.createElement('textarea');
        textarea.value = '[AB] Body.';
        container.appendChild(textarea);
        const field = new MarkedTextArea();
        try {
            await field.init(container, toCtx(engine));
            const button = openFieldTools(
                container,
            )!.querySelector<HTMLButtonElement>('.ez-validation-errors__fix')!;
            button.click();
            expect(textarea.value).toBe('[A/B] Body.');
        } finally {
            field.destroy();
        }
    });

    it('shows a full shared tooltip for a genuinely invalid marking', async () => {
        const message =
            'Release list cannot include a country excluded by the display-only list';
        const engine = createMockEngine({
            process: (input: string) => ({
                assertions: [],
                rendered: input,
                valid: false,
                inputWasValid: false,
                errors: [{ code: 'conflict', message, severity: 'error' }],
                warnings: [],
                appliedFixes: [],
                proposedFixes: [],
                notices: [],
                assessment: NO_LOSS,
            }),
            scan: () =>
                scanned([
                    {
                        span: { start: 0, end: 5 },

                        marking: '(BAD)',
                        wrapped: true,
                        validation: {
                            assertions: [],
                            rendered: 'BAD',
                            valid: false,
                            errors: [
                                {
                                    code: 'conflict',
                                    message,
                                    severity: 'error',
                                },
                            ],
                            appliedFixes: [],
                            notices: [],
                            assessment: NO_LOSS,
                        },
                    },
                ]),
        });
        const textarea = document.createElement('textarea');
        textarea.value = '(BAD) Some text.';
        container.appendChild(textarea);

        const mta = new MarkedTextArea();
        await mta.init(container, toCtx(engine));
        await wait();

        const chip = container.querySelector<HTMLElement>(
            '.marked-textarea-chip--invalid',
        );
        expect(chip).not.toBeNull();
        chip!.dispatchEvent(new MouseEvent('mouseenter'));
        await wait();

        const tooltip = document.body.querySelector<HTMLElement>('.ez-tooltip');
        expect(tooltip?.hidden).toBe(false);
        expect(tooltip?.textContent).toContain(message);
        expect(chip?.getAttribute('aria-label')).toContain(message);
    });

    describe('a canonical rewrite reaches only the mark the user edited', () => {
        // A part role that writes its markings short, the way Cedar Valley's
        // does: the engine answers "(INTERNAL)" with "I" and applies a fix
        // that adds a concept the short form leaves out. Loading flags
        // nothing (the fix changes no written value), so the long spelling
        // stands until the author edits that mark.
        const hidden = {
            kind: 'rule',
            ruleId: 'nonpublic-is-internal-by-default',
            action: 'add',
            adds: [{ categoryId: 'recipient', conceptId: 'DISTRICT' }],
            message: 'Added DISTRICT',
        };
        const SHORT: Record<string, string> = {
            INTERNAL: 'I',
            PUBLIC: 'P',
            CONFIDENTIAL: 'C',
            I: 'I',
            P: 'P',
            C: 'C',
        };
        const read = (inner: string) => {
            const id = inner.replace(/[^A-Z]/g, '');
            const short = SHORT[id] ?? id;
            const nonpublic = short !== 'P';
            return {
                assertions: [
                    {
                        conceptId: id,
                        categoryId: 'level',
                        confidence: 'certain',
                        source: 'parse',
                    },
                ],
                rendered: short,
                valid: true,
                inputWasValid: true,
                errors: [],
                warnings: [],
                appliedFixes: nonpublic ? [hidden] : [],
                proposedFixes: [],
                notices: [],
                assessment: {
                    ...NO_LOSS,
                    omitted: nonpublic
                        ? [{ categoryId: 'recipient', conceptId: 'DISTRICT' }]
                        : [],
                },
            };
        };
        const shortEngine = () =>
            createMockEngine({
                process: (input: string) => read(input),
                scan: (text: string) => {
                    const results: any[] = [];
                    const re = /\(([^)]+)\)/g;
                    let m;
                    while ((m = re.exec(text)) !== null) {
                        results.push({
                            span: {
                                start: m.index,
                                end: m.index + m[0].length,
                            },

                            marking: m[0],
                            wrapped: true,
                            inner: m[1],
                            validation: read(m[1]),
                        });
                    }
                    return scanned(results);
                },
            });

        async function mount(value: string): Promise<HTMLTextAreaElement> {
            const textarea = document.createElement('textarea');
            textarea.value = value;
            container.appendChild(textarea);
            const mta = new MarkedTextArea();
            await mta.init(container, toCtx(shortEngine()));
            await wait();
            return textarea;
        }

        function edit(textarea: HTMLTextAreaElement, value: string): void {
            textarea.value = value;
            textarea.dispatchEvent(new Event('input', { bubbles: true }));
        }

        it('keeps a loaded long-form mark as written', async () => {
            const textarea = await mount(
                '(INTERNAL) Planning notes.\n(PUBLIC) Published background.',
            );
            expect(textarea.value).toBe(
                '(INTERNAL) Planning notes.\n(PUBLIC) Published background.',
            );
        });

        it('leaves the other paragraphs alone when the user edits one', async () => {
            const textarea = await mount(
                '(INTERNAL) Planning notes.\n(PUBLIC) Published background.',
            );
            edit(
                textarea,
                '(INTERNAL) Planning notes.\n(PUBLIC) Published background, revised.',
            );
            await wait();
            expect(textarea.value).toBe(
                '(INTERNAL) Planning notes.\n(PUBLIC) Published background, revised.',
            );

            edit(
                textarea,
                '(INTERNAL) Planning notes.\n(CONFIDENTIAL) Published background, revised.',
            );
            await wait();
            expect(textarea.value).toBe(
                '(INTERNAL) Planning notes.\n(CONFIDENTIAL) Published background, revised.',
            );
        });

        it('leaves the paragraphs below a new one alone', async () => {
            const textarea = await mount('(INTERNAL) Planning notes.');
            edit(textarea, '(PUBLIC) Summary.\n(INTERNAL) Planning notes.');
            await wait();
            expect(textarea.value).toBe(
                '(PUBLIC) Summary.\n(INTERNAL) Planning notes.',
            );
        });

        it('leaves typed long forms intact', async () => {
            const textarea = await mount(
                '(INTERNAL) Planning notes.\n(PUBLIC) Published background.',
            );
            edit(
                textarea,
                '(INTERNAL ) Planning notes.\n(PUBLIC) Published background.',
            );
            await wait();
            expect(textarea.value).toBe(
                '(INTERNAL ) Planning notes.\n(PUBLIC) Published background.',
            );
        });
    });

    it('does not render with stale segments after applyRepairs patches textarea', async () => {
        const engine = createMockEngine();
        const textarea = document.createElement('textarea');
        textarea.value = '(U) Text.';
        container.appendChild(textarea);

        const mta = new MarkedTextArea();
        await mta.init(container, toCtx(engine));
        await wait();

        // After init and sync, segments should be in sync with textarea
        const segments = mta.getSegments();
        if (segments.length > 0) {
            const seg = segments[0];
            // Segment end position must not exceed textarea length
            expect(seg.end).toBeLessThanOrEqual(textarea.value.length);
        }
    });

    it('correctly destroys without leaving orphaned timers', async () => {
        const engine = createMockEngine();
        const textarea = document.createElement('textarea');
        textarea.value = '(S) Content.';
        container.appendChild(textarea);

        const mta = new MarkedTextArea();
        await mta.init(container, toCtx(engine));
        await wait();

        // Destroy should not throw
        mta.destroy();

        // Container should be cleared
        expect(container.querySelector('.marked-textarea-wrap')).toBeNull();
    });
});
