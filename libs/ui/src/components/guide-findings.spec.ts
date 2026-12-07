/**
 * Tests for the GuideFindings component.
 *
 * The Context is a hand-built double that answers with the audit and decision
 * shapes the runtime returns, so these specs prove what the component does with
 * the runtime's answers: what it shows, what it asks, what it emits, and how it
 * behaves when the runtime is slow, wrong or gone. No marking, guide term or
 * scheme value in this file is the component's: every one is data the double
 * hands it.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type {
    CoverageReport,
    ArtifactReference,
    ContextAdapter,
    ContextOperationResult,
    DocumentAssessmentInput,
    DocumentAuditReport,
    DocumentDecisionInput,
    DocumentDecisionResult,
    GuideCompiledResult,
    GuideFindingDetermination,
    GuideNomination,
    GuideStructuralView,
    GuideSummary,
    GuideUnitEvaluation,
    RuleReference,
    SchemeEngineAdapter,
} from '@ezclassify/types';
import { GuideFindings } from './guide-findings';
import { schemeOnlyContext } from '../../test-fixtures/context-doubles';
import { mockRenderFormat } from '../render-format-layout-mock';
import { setMountHost } from '../mount-host-registry';
import { parseComponentOptions } from '../component-factory';
import { harvestControllerOptions } from '../element-scanner';
import { resetLocale, setLocale } from '../i18n';

afterEach(() => resetLocale());

const GUIDE: ArtifactReference = {
    kind: 'guide',
    id: 'ops-guide',
    version: '2026.1.0',
};

function ruleRef(ruleId: string): RuleReference {
    return { artifact: GUIDE, ruleId, ruleDigest: `sha256:${ruleId}` };
}

const SUMMARY: GuideSummary = {
    kind: 'guide',
    id: GUIDE.id,
    version: GUIDE.version,
    name: 'Operations Guide',
    issuer: 'Program Office',
    issued: '2026-06-02',
    contact: 'Program Office security manager',
    vocabulary: { rule: { singular: 'item', plural: 'items' } },
};

const PREFIX = 'First paragraph.\n\n';
const PASSAGE =
    'The team will stage at the north site on 14 March ahead of the test.';
const DOCUMENT = `${PREFIX}${PASSAGE}`;
const PASSAGE_START = new TextEncoder().encode(PREFIX).length;
const PASSAGE_END = PASSAGE_START + new TextEncoder().encode(PASSAGE).length;

/** An evidence span over the first occurrence of `word` in the document. */
function evidenceOf(
    word: string,
    ruleId = 'dates',
    text = DOCUMENT,
): GuideNomination['evidence'][number] {
    const at = text.indexOf(word);
    const start = new TextEncoder().encode(text.slice(0, at)).length;
    return {
        start,
        end: start + new TextEncoder().encode(word).length,
        offsetEncoding: 'utf-8-bytes',
        rule: ruleRef(ruleId),
        matched: word,
    };
}

function nomination(overrides: Partial<GuideNomination> = {}): GuideNomination {
    return {
        findingId: 'finding-dates',
        origin: 'lexical',
        rule: ruleRef('dates'),
        ruleName: 'Dates or locations of test events',
        reference: '4.2',
        description: 'Dates or locations of test events.',
        rationale: 'General schedule discussion is not covered by this item.',
        duration: { years: 10 },
        passage: {
            start: PASSAGE_START,
            end: PASSAGE_END,
            offsetEncoding: 'utf-8-bytes',
            text: PASSAGE,
        },
        evidence: [evidenceOf('14 March'), evidenceOf('test')],
        proposedAssertions: [],
        proposedRendered: 'MARKING-HIGH',
        ...overrides,
    };
}

function compiled(
    overrides: Partial<GuideCompiledResult> = {},
): GuideCompiledResult {
    return {
        assertions: [],
        rendered: 'MARKING-HIGH',
        valid: true,
        errors: [],
        warnings: [],
        surfaces: [
            {
                scopeId: 'record',
                label: 'Record of authority',
                rendered:
                    'Applied by: J. Rivera\nBasis: Operations Guide, item 4.2',
                valid: true,
                errors: [],
            },
        ],
        basis: [
            {
                citation: 'Operations Guide, item 4.2',
                rule: ruleRef('dates'),
            },
        ],
        directRules: [ruleRef('dates')],
        computedRules: [],
        overriddenRules: [],
        supportIds: [],
        ...overrides,
    };
}

/** The runtime's coverage of an authored marking against a determined one. */
function coverageReport(
    covered: boolean,
    missing: string[] = [],
): CoverageReport {
    return {
        covered,
        missing: missing.map((conceptId) => ({
            conceptId,
            categoryId: 'category',
            confidence: 'certain',
            source: 'guide',
        })),
        missingLabels: missing,
        excess: [],
        excessLabels: [],
        rendered: '',
        refusals: [],
    };
}

/** An audit answer over the nominations, with `accepted` findings decided. */
function auditReport(
    options: {
        nominations?: GuideNomination[];
        decisions?: GuideFindingDetermination[];
        accepted?: GuideCompiledResult | null;
        whole?: string | null;
        parts?: DocumentAuditReport['parts'];
        partRequired?: boolean;
        /** The runtime's coverage of the whole; absent when it reports none. */
        wholeCovered?: boolean;
        /** What the runtime reports the whole is missing, by concept. */
        wholeMissing?: string[];
        /** The runtime's coverage of part-1; absent when it reports none. */
        partCovered?: boolean;
        guides?: GuideSummary[];
        limitations?: DocumentAuditReport['limitations'];
        guideAssessment?: boolean;
        units?: GuideUnitEvaluation[];
    } = {},
): DocumentAuditReport {
    const nominations = options.nominations ?? [nomination()];
    const decisions = options.decisions ?? [];
    const decided = new Set(decisions.map((d) => d.findingId));
    const accepted = decisions.some((d) => d.decision === 'accepted');
    return {
        markingRequirements: {
            whole: false,
            part: options.partRequired ?? false,
        },
        whole: options.whole ?? null,
        wholes: [],
        wholeValidation: null,
        parts: options.parts ?? [],
        wholeCoversParts: null,
        unmarkedSpans: [],
        proceduralFlags: [],
        overallVerdict: 'unmarked',
        vocabulary: { whole: { singular: 'message' } },
        documentDigest: 'sha256:document',
        guideAssessment:
            options.guideAssessment === false
                ? null
                : {
                      status: 'pending-determination',
                      guides: options.guides ?? [SUMMARY],
                      nominationCount: nominations.length,
                      unresolvedCount: nominations.filter(
                          (n) => !decided.has(n.findingId),
                      ).length,
                      acceptedCount: decisions.filter(
                          (d) => d.decision === 'accepted',
                      ).length,
                      rejectedCount: decisions.filter(
                          (d) => d.decision === 'rejected',
                      ).length,
                      evidenceSpanCount: 0,
                      evaluation: {
                          documentDigest: 'sha256:document',
                          nominations,
                          determinations: decisions,
                          manualSelections: [],
                          unresolvedFindingIds: nominations
                              .filter((n) => !decided.has(n.findingId))
                              .map((n) => n.findingId),
                          acceptedFindingIds: decisions
                              .filter((d) => d.decision === 'accepted')
                              .map((d) => d.findingId),
                          rejectedFindingIds: decisions
                              .filter((d) => d.decision === 'rejected')
                              .map((d) => d.findingId),
                          supportCatalog: [],
                          units: options.units ?? [],
                          limitations: [],
                      },
                      unitCoverage:
                          accepted && options.partCovered !== undefined
                              ? [
                                    {
                                        scopeId: 'part-1',
                                        determinedCoverage: coverageReport(
                                            options.partCovered,
                                        ),
                                        projectedCoverage: null,
                                    },
                                ]
                              : [],
                      determinedRequiredWhole: accepted
                          ? (options.accepted ?? compiled())
                          : null,
                      projectedRequiredWhole: null,
                      determinedWholeCoverage:
                          accepted && options.wholeCovered !== undefined
                              ? coverageReport(
                                    options.wholeCovered,
                                    options.wholeMissing,
                                )
                              : null,
                      projectedWholeCoverage: null,
                  },
        limitations: options.limitations ?? [],
    };
}

function envelope<T>(result: T): ContextOperationResult<T> {
    return {
        resolution: {
            contextId: 'ctx',
            resolvedVersion: '1.0.0',
            artifacts: [],
        },
        result,
    };
}

function deferred<T>(): {
    promise: Promise<T>;
    resolve: (value: T) => void;
    reject: (reason: unknown) => void;
} {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function createMockEngine(): SchemeEngineAdapter {
    return {
        getScheme: vi.fn(() => ({
            id: 'test',
            name: 'Test',
            version: '1.0',
            defaultRenderFormat: 'default',
            categories: [],
            concepts: [],
            formats: [
                {
                    id: 'default',
                    categoryOrder: [],
                    separator: '',
                    categorySeparator: '',
                },
            ],
            scopes: [],
            conceptGroups: [],
            parseRules: [],
            wizardQuestions: [],
        })),
        getSchemeMeta: vi.fn(() => ({
            id: 'test',
            version: '1.0',
            name: 'Test',
            defaultRenderFormat: 'default',
            formats: [
                mockRenderFormat({
                    id: 'default',
                    view: 'default',
                    separator: '',
                    categorySeparator: '',
                    categoryOrder: [],
                }),
            ],
            scopes: [],
        })),
        listCategories: vi.fn(() => []),
        getConceptsInCategory: vi.fn(() => []),
        process: vi.fn(() => ({ assertions: [], rendered: '', valid: true })),
        suggest: vi.fn(() => ({ suggestions: [] })),
        render: vi.fn(() => ''),
    } as unknown as SchemeEngineAdapter;
}

type AuditFn = (
    input: DocumentAssessmentInput,
) => Promise<ContextOperationResult<DocumentAuditReport>>;
type DecideFn = (
    input: DocumentDecisionInput,
) => Promise<ContextOperationResult<DocumentDecisionResult>>;

/** A runtime that answers from the decisions in each request. */
function runtime(
    nominations: GuideNomination[] = [nomination()],
    report: Parameters<typeof auditReport>[0] = {},
) {
    const audit = vi.fn<AuditFn>(async (input) =>
        envelope(
            auditReport({
                ...report,
                nominations,
                decisions: input.guideDeterminations?.findings ?? [],
            }),
        ),
    );
    const decide = vi.fn<DecideFn>(async (input) => {
        const decisions = [
            ...(input.guideDeterminations?.findings ?? []),
            input.determination,
        ];
        return envelope({
            recorded: true,
            record: {
                decisionDigest: 'sha256:record',
                decidedAt: '2026-12-05T16:02:11.402Z',
                actor: input.actor,
                findingId: input.determination.findingId,
                decision: input.determination.decision,
                guide: SUMMARY,
                rule: ruleRef('dates'),
                ruleName: 'Dates or locations of test events',
                passageText: PASSAGE,
                passageTruncated: false,
                evidence: [],
                documentDigest: 'sha256:document',
                result: null,
            },
            report: auditReport({ ...report, nominations, decisions }),
        });
    });
    return { audit, decide };
}

/** Let promises and zero-delay timers settle. */
async function settle(): Promise<void> {
    for (let i = 0; i < 6; i++) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('GuideFindings', () => {
    let container: HTMLDivElement;
    let source: HTMLTextAreaElement;
    let findings: GuideFindings;
    let engine: SchemeEngineAdapter;
    let errorLog: ReturnType<typeof vi.spyOn>;

    /** Assert and consume the diagnostics a failure path is meant to log. */
    function expectLogged(pattern: RegExp): void {
        expect(
            errorLog.mock.calls.some((call: unknown[]) =>
                pattern.test(String(call[0])),
            ),
        ).toBe(true);
        errorLog.mockClear();
    }

    beforeEach(() => {
        errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
        source = document.createElement('textarea');
        source.id = 'body';
        source.value = DOCUMENT;
        document.body.appendChild(source);
        container = document.createElement('div');
        document.body.appendChild(container);
        findings = new GuideFindings();
        engine = createMockEngine();
    });

    afterEach(() => {
        findings.destroy();
        container.remove();
        source.remove();
        vi.useRealTimers();
        const unexpected = errorLog.mock.calls.map((call: unknown[]) =>
            String(call[0]),
        );
        errorLog.mockRestore();
        expect(unexpected).toEqual([]);
    });

    function contextOf(
        members: {
            audit?: unknown;
            decide?: unknown;
            guide?: unknown;
        } = {},
    ): ContextAdapter {
        return {
            ...schemeOnlyContext(engine),
            ...members,
        } as unknown as ContextAdapter;
    }

    async function mount(
        members: Parameters<typeof contextOf>[0],
        options: Record<string, unknown> = {},
    ): Promise<void> {
        await findings.init(container, contextOf(members), {
            text: 'body',
            actorId: 'jrivera@agency.example',
            actorName: 'J. Rivera, Program Analyst',
            documentDate: '2026-12-05',
            ...options,
        });
        await settle();
    }

    const card = (): HTMLElement =>
        container.querySelector<HTMLElement>('.ez-guide-findings__card')!;
    const button = (focus: string): HTMLButtonElement =>
        container.querySelector<HTMLButtonElement>(`[data-focus="${focus}"]`)!;
    const text = (selector: string): string =>
        container.querySelector(selector)?.textContent ?? '';

    describe('the card', () => {
        it('heads the card with the guide, the guide\'s word for a rule, its reference and "may apply"', async () => {
            await mount(runtime());
            expect(text('.ez-guide-findings__heading')).toBe(
                'Operations Guide, item 4.2 may apply',
            );
        });

        it('names the rule when it has no reference, and says "rule" when the guide names no word', async () => {
            const plain: GuideSummary = { ...SUMMARY, vocabulary: undefined };
            await mount(
                runtime([nomination({ reference: undefined })], {
                    guides: [plain],
                }),
            );
            expect(text('.ez-guide-findings__heading')).toBe(
                'Operations Guide, Dates or locations of test events may apply',
            );
        });

        it('uses the page locale for the heading', async () => {
            setLocale({
                'findings.heading': '{rule} ({guide}) peut s’appliquer',
            });
            await mount(runtime());
            expect(text('.ez-guide-findings__heading')).toBe(
                'item 4.2 (Operations Guide) peut s’appliquer',
            );
        });

        it('shows the passage with the matched words emphasized', async () => {
            await mount(runtime());
            const marks = [
                ...container.querySelectorAll(
                    '.ez-guide-findings__passage mark',
                ),
            ].map((mark) => mark.textContent);
            expect(marks).toEqual(['14 March', 'test']);
            expect(text('.ez-guide-findings__passage')).toBe(PASSAGE);
        });

        it('places emphasis by UTF-8 byte offsets when the passage has wider characters', async () => {
            const wide = 'Café — stage at the north site';
            source.value = wide;
            await mount(
                runtime([
                    nomination({
                        passage: {
                            start: 0,
                            end: new TextEncoder().encode(wide).length,
                            offsetEncoding: 'utf-8-bytes',
                            text: wide,
                        },
                        evidence: [evidenceOf('stage', 'dates', wide)],
                    }),
                ]),
            );
            const marks = container.querySelectorAll(
                '.ez-guide-findings__passage mark',
            );
            expect(marks).toHaveLength(1);
            expect(marks[0].textContent).toBe('stage');
        });

        it('shows the rule text, what it marks, how long it lasts, the remarks and the contact', async () => {
            await mount(runtime());
            expect(text('.ez-guide-findings__rule-text')).toBe(
                'Dates or locations of test events.',
            );
            expect(text('.ez-guide-findings__marks-as')).toBe(
                'The guide marks this: MARKING-HIGH',
            );
            const held = container.querySelector<HTMLElement>(
                '.ez-guide-findings__marks-as .ez-guide-findings__marking > span',
            )!;
            expect([held.textContent, held.style.whiteSpace]).toEqual([
                'MARKING-HIGH',
                'nowrap',
            ]);
            expect(text('.ez-guide-findings__duration')).toBe(
                'Lasts 10 years from the document date',
            );
            expect(text('.ez-guide-findings__remarks')).toContain(
                'General schedule discussion is not covered by this item.',
            );
            expect(text('.ez-guide-findings__contact')).toBe(
                'Questions about this guide: Program Office security manager',
            );
        });

        it.each([
            [{ years: 1 }, 'Lasts 1 year from the document date'],
            [{ until: '2036-12-05' }, 'Lasts until 2036-12-05'],
            [
                { event: 'the end of the program' },
                'Lasts until the end of the program',
            ],
        ] as const)(
            'states a duration of %j in words',
            async (duration, words) => {
                await mount(runtime([nomination({ duration })]));
                expect(text('.ez-guide-findings__duration')).toBe(words);
            },
        );

        it('leaves the remarks out when showRationale is false', async () => {
            await mount(runtime(), { showRationale: false });
            expect(
                container.querySelector('.ez-guide-findings__remarks'),
            ).toBeNull();
        });

        it('shows only what the runtime sent: no duration, remarks or contact lines when none came', async () => {
            await mount(
                runtime(
                    [
                        nomination({
                            duration: undefined,
                            rationale: undefined,
                            proposedRendered: '',
                        }),
                    ],
                    { guides: [{ ...SUMMARY, contact: undefined }] },
                ),
            );
            for (const name of ['duration', 'remarks', 'contact', 'marks-as'])
                expect(
                    container.querySelector(`.ez-guide-findings__${name}`),
                ).toBeNull();
        });

        it('renders every guide and rule field as text, never as markup', async () => {
            const hostile = '<img src=x onerror="window.__pwned=1"><b>bold</b>';
            const doc = `${hostile} stage`;
            source.value = doc;
            await mount(
                runtime(
                    [
                        nomination({
                            ruleName: hostile,
                            reference: hostile,
                            description: hostile,
                            rationale: hostile,
                            proposedRendered: hostile,
                            duration: { event: hostile },
                            passage: {
                                start: 0,
                                end: new TextEncoder().encode(doc).length,
                                offsetEncoding: 'utf-8-bytes',
                                text: doc,
                            },
                            evidence: [evidenceOf('stage', 'dates', doc)],
                        }),
                    ],
                    {
                        guides: [
                            {
                                ...SUMMARY,
                                name: hostile,
                                contact: hostile,
                                issued: hostile,
                                vocabulary: { rule: { singular: hostile } },
                            },
                        ],
                    },
                ),
            );
            expect(container.querySelectorAll('img, b, script')).toHaveLength(
                0,
            );
            expect(container.textContent).toContain(hostile);
            expect(
                (window as unknown as Record<string, unknown>).__pwned,
            ).toBeUndefined();
        });
    });

    describe('the two answers', () => {
        it('offers "It applies" and "It does not apply" as equal buttons with neither chosen', async () => {
            await mount(runtime());
            const applies = button('applies');
            const doesNot = button('does-not-apply');
            expect(applies.textContent).toBe('It applies');
            expect(doesNot.textContent).toBe('It does not apply');
            expect(applies.tagName).toBe('BUTTON');
            expect(doesNot.tagName).toBe('BUTTON');
            expect(applies.className).toBe(doesNot.className);
            for (const b of [applies, doesNot]) {
                expect(b.hasAttribute('aria-pressed')).toBe(false);
                expect(b.hasAttribute('aria-checked')).toBe(false);
                expect(b.hasAttribute('autofocus')).toBe(false);
                expect(b.getAttribute('aria-disabled')).toBeNull();
            }
            expect(container.contains(document.activeElement)).toBe(false);
            expect(text('.ez-guide-findings__question')).toBe(
                'Does it apply to this text?',
            );
        });

        it('keeps a decision the host handed in and shows that card answered', async () => {
            const rt = runtime();
            await mount(rt, {
                decisions: JSON.stringify([
                    { findingId: 'finding-dates', decision: 'rejected' },
                ]),
            });
            expect(card().dataset.state).toBe('answered');
            expect(text('.ez-guide-findings__status')).toBe(
                'You answered that it does not apply.',
            );
            expect(
                rt.audit.mock.calls[0][0].guideDeterminations?.findings,
            ).toEqual([{ findingId: 'finding-dates', decision: 'rejected' }]);
            expect(
                container.querySelector('.ez-guide-findings__record'),
            ).toBeNull();
        });
    });

    describe('the record outcome an answer carries', () => {
        it.each([
            [true, 'Recorded'],
            [false, 'Not recorded'],
            [null, 'Not confirmed'],
        ])(
            'shows the line for recorded %s when the host hands the answer back',
            async (recorded, line) => {
                await mount(runtime(), {
                    decisions: JSON.stringify([
                        {
                            findingId: 'finding-dates',
                            decision: 'accepted',
                            recorded,
                        },
                    ]),
                });
                expect(card().dataset.state).toBe('answered');
                expect(
                    text('.ez-guide-findings__record')
                        .replace(/\.$/, '')
                        .toLowerCase(),
                ).toContain(line.toLowerCase());
            },
        );

        it('draws no line for an answer that carries none', async () => {
            await mount(runtime(), {
                decisions: [
                    { findingId: 'finding-dates', decision: 'accepted' },
                ],
            });
            expect(
                container.querySelector('.ez-guide-findings__record'),
            ).toBeNull();
        });

        it('stores the outcome with the answer, reports it, and replaces it on a later answer', async () => {
            const rt = runtime();
            rt.decide.mockRejectedValueOnce(new Error('offline'));
            const lists: unknown[] = [];
            const plain: unknown[] = [];
            container.addEventListener('ezclassify:guide-decisions', (e) => {
                lists.push((e as CustomEvent).detail.stored);
                plain.push((e as CustomEvent).detail.decisions);
            });
            await mount(rt);
            button('does-not-apply').click();
            await settle();
            expect(plain.at(-1)).toEqual([
                { findingId: 'finding-dates', decision: 'rejected' },
            ]);
            expect(findings.getDecisions()).toEqual([
                { findingId: 'finding-dates', decision: 'rejected' },
            ]);
            expect(findings.getStoredDecisions()).toEqual([
                {
                    findingId: 'finding-dates',
                    decision: 'rejected',
                    recorded: null,
                },
            ]);
            expect(lists.at(-1)).toEqual([
                expect.objectContaining({
                    findingId: 'finding-dates',
                    decision: 'rejected',
                    recorded: null,
                }),
            ]);
            errorLog.mockClear();
            container
                .querySelector<HTMLButtonElement>('[data-focus="change"]')!
                .click();
            await settle();
            button('does-not-apply').click();
            await settle();
            expect(lists.at(-1)).toEqual([
                expect.objectContaining({
                    findingId: 'finding-dates',
                    recorded: true,
                }),
            ]);
            errorLog.mockClear();
        });

        it('keeps the outcome out of what the runtime is given', async () => {
            const rt = runtime();
            await mount(rt, {
                decisions: [
                    {
                        findingId: 'finding-dates',
                        decision: 'rejected',
                        recorded: false,
                    },
                ],
            });
            expect(
                rt.audit.mock.calls[0][0].guideDeterminations?.findings,
            ).toEqual([{ findingId: 'finding-dates', decision: 'rejected' }]);
        });

        it('reopens from the stored answers with the line, and reports plain determinations', async () => {
            const stored = [
                {
                    findingId: 'finding-dates',
                    decision: 'rejected',
                    recorded: false,
                },
            ] as const;
            await mount(runtime(), { decisions: stored });
            expect(text('.ez-guide-findings__record')).toContain(
                'Not recorded',
            );
            expect(findings.getStoredDecisions()).toEqual(stored);
            expect(findings.getDecisions()).toEqual([
                { findingId: 'finding-dates', decision: 'rejected' },
            ]);
        });
    });

    describe('"It applies"', () => {
        const part = (marking: string): DocumentAuditReport['parts'] => [
            {
                marking,
                start: PASSAGE_START,
                end: PASSAGE_END,
                offsetEncoding: 'utf-8-bytes',
                scopeId: 'part-1',
                validation: {
                    assertions: [],
                    recognition: {} as never,
                    valid: true,
                    inputWasValid: true,
                    errors: [],
                    proposedFixes: [],
                    appliedFixes: [],
                    rendered: marking,
                },
            },
        ];

        /** The runtime's own determined marking for the part above. */
        const partUnit = (rendered: string): GuideUnitEvaluation => ({
            scopeId: 'part-1',
            start: PASSAGE_START,
            end: PASSAGE_END,
            offsetEncoding: 'utf-8-bytes',
            findingIds: ['finding-dates'],
            determined: compiled({ rendered }),
            projected: null,
        });

        it('previews what would change before anything is written, and takes no decision yet', async () => {
            const rt = runtime([nomination()], {
                whole: 'MARKING-LOW',
                parts: part('(L)'),
                accepted: compiled({ rendered: 'MARKING-HIGH' }),
                units: [partUnit('MARKING-HIGH')],
                wholeCovered: false,
                partCovered: false,
            });
            await mount(rt);
            button('applies').click();
            await settle();

            const previewInput = rt.audit.mock.calls.at(-1)![0];
            expect(previewInput.guideDeterminations?.findings).toEqual([
                { findingId: 'finding-dates', decision: 'accepted' },
            ]);
            expect(previewInput.actor).toEqual({
                id: 'jrivera@agency.example',
                name: 'J. Rivera, Program Analyst',
            });
            expect(previewInput.documentDate).toBe('2026-12-05');
            expect(rt.decide).not.toHaveBeenCalled();

            const lines = [
                ...container.querySelectorAll('.ez-guide-findings__change'),
            ].map((line) => line.textContent);
            expect(lines).toContain(
                'This partmust cover MARKING-HIGHYour marking does not cover it yet: (L)',
            );
            expect(lines).toContain(
                'The messagemust cover MARKING-HIGHYour marking does not cover it yet: MARKING-LOW',
            );
            expect(lines).toContain(
                'Added: Record of authorityApplied by: J. Rivera\nBasis: Operations Guide, item 4.2',
            );
            const held = [
                ...container.querySelectorAll<HTMLElement>(
                    '.ez-guide-findings__change .ez-guide-findings__marking > span',
                ),
            ];
            expect(held.length).toBeGreaterThan(0);
            expect(held.every((r) => r.style.whiteSpace === 'nowrap')).toBe(
                true,
            );
            expect(button('confirm').textContent).toBe('Confirm');
            expect(button('cancel').textContent).toBe('Cancel');
            expect(card().dataset.state).toBe('preview');
        });

        describe('what the guidance requires of the whole and the part', () => {
            const preview = async (
                report: Parameters<typeof auditReport>[0],
            ): Promise<{ whole: string; part: string; all: string }> => {
                await mount(runtime([nomination()], report));
                button('applies').click();
                await settle();
                const lines = [
                    ...container.querySelectorAll('.ez-guide-findings__change'),
                ].map((line) => line.textContent ?? '');
                return {
                    whole: lines.find((l) => l.startsWith('The message'))!,
                    part: lines.find((l) => l.startsWith('This part'))!,
                    all: container.querySelector('.ez-guide-findings__preview')!
                        .textContent!,
                };
            };

            it('says a stricter whole already covers the requirement and never says it becomes it', async () => {
                const shown = await preview({
                    whole: 'MARKING-HIGH//EXTRA//MORE',
                    accepted: compiled({ rendered: 'MARKING-HIGH' }),
                    wholeCovered: true,
                });
                expect(shown.whole).toBe(
                    'The messagemust cover MARKING-HIGHYour marking already covers it: MARKING-HIGH//EXTRA//MORE',
                );
                expect(shown.all).not.toContain('becomes');
            });

            it('says a lower whole does not cover the requirement yet', async () => {
                const shown = await preview({
                    whole: 'MARKING-LOW',
                    wholeCovered: false,
                });
                expect(shown.whole).toBe(
                    'The messagemust cover MARKING-HIGHYour marking does not cover it yet: MARKING-LOW',
                );
            });

            it('says no marking is set yet when the document has no whole', async () => {
                const shown = await preview({
                    whole: null,
                    wholeCovered: false,
                });
                expect(shown.whole).toBe(
                    'The messagemust cover MARKING-HIGHNo marking is set yet.',
                );
                expect(shown.all).not.toContain('nothing yet');
            });

            it('states only the requirement when the runtime reports no coverage', async () => {
                const shown = await preview({ whole: 'MARKING-LOW' });
                expect(shown.whole).toBe('The messagemust cover MARKING-HIGH');
            });

            it('judges the part by its own coverage', async () => {
                const shown = await preview({
                    whole: 'MARKING-HIGH',
                    parts: part('(H)'),
                    units: [partUnit('MARKING-HIGH')],
                    wholeCovered: true,
                    partCovered: true,
                });
                expect(shown.part).toBe(
                    'This partmust cover MARKING-HIGHYour marking already covers it: (H)',
                );
            });

            describe('when the guidance requires nothing of the marking', () => {
                it('says so for the whole, without a blank requirement or a coverage line, and still lists the surfaces', async () => {
                    const shown = await preview({
                        whole: 'MARKING-LOW',
                        accepted: compiled({ rendered: '' }),
                        wholeCovered: true,
                    });
                    expect(shown.whole).toBe(
                        'The messageThis guidance requires nothing of the message marking.',
                    );
                    expect(shown.all).not.toContain('must cover');
                    expect(shown.all).not.toContain('Your marking');
                    expect(shown.all).toContain(
                        'Added: Record of authorityApplied by: J. Rivera',
                    );
                });

                it('says so for the whole when the document has no marking yet', async () => {
                    const shown = await preview({
                        whole: null,
                        accepted: compiled({ rendered: '' }),
                    });
                    expect(shown.whole).toBe(
                        'The messageThis guidance requires nothing of the message marking.',
                    );
                    expect(shown.all).not.toContain('No marking is set yet.');
                });

                it('says so for the part with and without a current marking', async () => {
                    for (const marked of ['(L)', '']) {
                        container.replaceChildren();
                        const shown = await preview({
                            whole: 'MARKING-HIGH',
                            accepted: compiled({ rendered: 'MARKING-HIGH' }),
                            parts: part(marked),
                            units: [partUnit('')],
                            wholeCovered: true,
                            partCovered: true,
                        });
                        expect(shown.part).toBe(
                            'This partThis guidance requires nothing of this part marking.',
                        );
                        expect(shown.whole).toBe(
                            'The messagemust cover MARKING-HIGHYour marking already covers it: MARKING-HIGH',
                        );
                    }
                });

                it('announces the confirmed answer without claiming anything about the marking', async () => {
                    await mount(
                        runtime([nomination()], {
                            whole: 'MARKING-LOW',
                            accepted: compiled({ rendered: '' }),
                            wholeCovered: true,
                        }),
                    );
                    button('applies').click();
                    await settle();
                    button('confirm').click();
                    await settle();
                    const live = container.querySelector(
                        '[aria-live="polite"]',
                    )!;
                    await new Promise((resolve) => setTimeout(resolve, 30));
                    expect(live.textContent).toBe(
                        'Operations Guide, item 4.2: You confirmed that it applies.',
                    );
                });
            });

            it('announces the answer over a stricter whole without claiming a change to it', async () => {
                await mount(
                    runtime([nomination()], {
                        whole: 'MARKING-HIGH//EXTRA',
                        wholeCovered: true,
                    }),
                );
                button('applies').click();
                await settle();
                button('confirm').click();
                await settle();
                const live = container.querySelector('[aria-live="polite"]')!;
                await new Promise((resolve) => setTimeout(resolve, 30));
                expect(live.textContent).toBe(
                    'Operations Guide, item 4.2: You confirmed that it applies.',
                );
            });
        });

        it('moves focus to Confirm when the preview opens', async () => {
            await mount(runtime());
            button('applies').click();
            await settle();
            expect(document.activeElement).toBe(button('confirm'));
        });

        it('states the basis once: surfaces carry it, and only a citation no surface carries is listed', async () => {
            await mount(
                runtime([nomination()], {
                    accepted: compiled({
                        surfaces: [
                            {
                                scopeId: 'record',
                                label: 'Record of authority',
                                rendered: 'Applied by: J. Rivera',
                                valid: true,
                                errors: [],
                            },
                        ],
                    }),
                }),
            );
            button('applies').click();
            await settle();
            expect(text('.ez-guide-findings__basis')).toBe(
                'Operations Guide, item 4.2',
            );
        });

        it('does not list a citation a rendered surface already states', async () => {
            await mount(runtime());
            button('applies').click();
            await settle();
            expect(
                container.querySelector('.ez-guide-findings__basis'),
            ).toBeNull();
            expect(text('.ez-guide-findings__preview')).toContain(
                'Basis: Operations Guide, item 4.2',
            );
        });

        it("says no marking was computed for a part the runtime did not compute, and never shows a rule's proposed marking in its place", async () => {
            await mount(
                runtime([nomination()], {
                    whole: 'MARKING-LOW',
                    parts: part('(L)'),
                }),
            );
            button('applies').click();
            await settle();
            const lines = [
                ...container.querySelectorAll('.ez-guide-findings__change'),
            ].map((line) => line.textContent);
            expect(lines[0]).toBe('This partNo marking was computed.');
        });

        it('says no marking was computed when the document requires part markings and none governs the passage', async () => {
            await mount(runtime([nomination()], { partRequired: true }));
            button('applies').click();
            await settle();
            const lines = [
                ...container.querySelectorAll('.ez-guide-findings__change'),
            ].map((line) => line.textContent);
            expect(lines[0]).toBe('This partNo marking was computed.');
        });

        it('shows no part, surface or basis line when the scheme returns none', async () => {
            await mount(
                runtime([nomination()], {
                    accepted: compiled({ surfaces: [], basis: [] }),
                }),
            );
            button('applies').click();
            await settle();
            const labels = [
                ...container.querySelectorAll('.ez-guide-findings__change dt'),
            ].map((dt) => dt.textContent);
            expect(labels).toEqual(['The message']);
            expect(
                container.querySelector('.ez-guide-findings__basis'),
            ).toBeNull();
        });

        it('says what the runtime could not complete, and what does not stand', async () => {
            await mount(
                runtime([nomination()], {
                    limitations: [
                        {
                            code: 'duration-not-resolved',
                            scope: 'guide',
                            reason: 'No document date was given, so no duration was recorded.',
                        },
                    ],
                    accepted: compiled({
                        surfaces: [
                            {
                                scopeId: 'record',
                                label: 'Record of authority',
                                rendered: 'Applied by: nobody',
                                valid: false,
                                errors: [
                                    {
                                        constraintId: 'needs-date',
                                        message: 'A date is required.',
                                    },
                                ],
                            },
                        ],
                    }),
                }),
            );
            button('applies').click();
            await settle();
            expect(text('.ez-guide-findings__limits')).toBe(
                'No document date was given, so no duration was recorded.',
            );
            expect(
                container.querySelectorAll('.ez-guide-findings__limits'),
            ).toHaveLength(1);
            const review = container.querySelector<HTMLElement>(
                '.ez-guide-findings__change--review',
            )!;
            expect(review.textContent).toContain('A date is required.');
        });

        it('Confirm records the decision with the person, then reports it to the host', async () => {
            const rt = runtime([nomination()], { accepted: compiled() });
            const onDecision = vi.fn();
            const onDecisions = vi.fn();
            container.addEventListener('ezclassify:guide-decision', (e) =>
                onDecision((e as CustomEvent).detail),
            );
            container.addEventListener('ezclassify:guide-decisions', (e) =>
                onDecisions((e as CustomEvent).detail),
            );
            await mount(rt);
            button('applies').click();
            await settle();
            button('confirm').click();
            await settle();

            expect(rt.decide).toHaveBeenCalledTimes(1);
            const sent = rt.decide.mock.calls[0][0];
            expect(sent.determination).toEqual({
                findingId: 'finding-dates',
                decision: 'accepted',
            });
            expect(sent.actor.name).toBe('J. Rivera, Program Analyst');
            expect(sent.text).toBe(DOCUMENT);

            expect(onDecision).toHaveBeenCalledTimes(1);
            const detail = onDecision.mock.calls[0][0];
            expect(detail.determination.decision).toBe('accepted');
            expect(detail.recorded).toBe(true);
            expect(detail.record.decisionDigest).toBe('sha256:record');
            expect(
                detail.report.guideAssessment.determinedRequiredWhole.rendered,
            ).toBe('MARKING-HIGH');
            expect(onDecisions.mock.calls[0][0]).toEqual({
                decisions: [
                    { findingId: 'finding-dates', decision: 'accepted' },
                ],
                stored: [
                    {
                        findingId: 'finding-dates',
                        decision: 'accepted',
                        recorded: true,
                    },
                ],
            });
            expect(card().dataset.state).toBe('answered');
            expect(text('.ez-guide-findings__status')).toBe(
                'You confirmed that it applies.',
            );
            expect(text('.ez-guide-findings__record')).toBe('Recorded');
        });

        it('includes the note when one was written, and none when not', async () => {
            const rt = runtime();
            await mount(rt);
            button('note-toggle').click();
            const field = container.querySelector<HTMLTextAreaElement>(
                '[data-focus="note"]',
            )!;
            expect(document.activeElement).toBe(field);
            field.value = '  The north site is a public address.  ';
            field.dispatchEvent(new Event('input'));
            button('applies').click();
            await settle();
            button('confirm').click();
            await settle();
            expect(rt.decide.mock.calls[0][0].determination.reason).toBe(
                'The north site is a public address.',
            );
        });

        it('Cancel closes the preview, returns focus to "It applies" and sends nothing', async () => {
            const rt = runtime();
            await mount(rt);
            button('applies').click();
            await settle();
            button('cancel').click();
            expect(card().dataset.state).toBe('question');
            expect(document.activeElement).toBe(button('applies'));
            expect(rt.decide).not.toHaveBeenCalled();
        });

        it('Escape closes the preview', async () => {
            await mount(runtime());
            button('applies').click();
            await settle();
            button('confirm').dispatchEvent(
                new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
            );
            expect(card().dataset.state).toBe('question');
        });

        it('refuses to confirm a preview made of text that has since changed', async () => {
            const rt = runtime();
            await mount(rt);
            button('applies').click();
            await settle();
            source.value = `${DOCUMENT} More.`;
            button('confirm').click();
            await settle();
            expect(rt.decide).not.toHaveBeenCalled();
            expect(card().dataset.state).toBe('question');
            expect(text('.ez-guide-findings__notice')).toBe(
                'The text changed, so this match was checked again and nothing was kept. Answer again.',
            );
        });

        it('keeps working when the preview cannot be read: the buttons stay and the text is untouched', async () => {
            const rt = runtime();
            await mount(rt);
            rt.audit.mockRejectedValueOnce(new Error('offline'));
            button('applies').click();
            await settle();
            expectLogged(/the preview was not answered/);
            expect(card().dataset.state).toBe('question');
            expect(text('.ez-guide-findings__notice')).toContain('Not checked');
            expect(button('applies').getAttribute('aria-disabled')).toBeNull();
            expect(source.value).toBe(DOCUMENT);
        });
    });

    describe('"It does not apply"', () => {
        it('records the answer in one click, with no preview, and no note needed', async () => {
            const rt = runtime();
            const onDecision = vi.fn();
            container.addEventListener('ezclassify:guide-decision', (e) =>
                onDecision((e as CustomEvent).detail),
            );
            await mount(rt);
            const auditsBefore = rt.audit.mock.calls.length;
            button('does-not-apply').click();
            await settle();
            expect(rt.decide).toHaveBeenCalledTimes(1);
            expect(rt.decide.mock.calls[0][0].determination).toEqual({
                findingId: 'finding-dates',
                decision: 'rejected',
            });
            expect(rt.audit.mock.calls.length).toBe(auditsBefore);
            expect(onDecision.mock.calls[0][0].determination.decision).toBe(
                'rejected',
            );
            expect(card().dataset.state).toBe('answered');
            expect(card().dataset.decision).toBe('rejected');
            expect(text('.ez-guide-findings__status')).toBe(
                'You answered that it does not apply.',
            );
        });

        it('includes an optional note', async () => {
            const rt = runtime();
            await mount(rt);
            button('note-toggle').click();
            const field = container.querySelector<HTMLTextAreaElement>(
                '[data-focus="note"]',
            )!;
            field.value = 'Public information.';
            field.dispatchEvent(new Event('input'));
            button('does-not-apply').click();
            await settle();
            expect(rt.decide.mock.calls[0][0].determination.reason).toBe(
                'Public information.',
            );
            expect(text('.ez-guide-findings__answered-note')).toBe(
                'Note: Public information.',
            );
        });

        it('lets the author change an answer, with neither answer chosen', async () => {
            await mount(runtime());
            button('does-not-apply').click();
            await settle();
            button('change').click();
            expect(card().dataset.state).toBe('question');
            expect(document.activeElement).toBe(button('applies'));
            expect(button('applies').hasAttribute('aria-pressed')).toBe(false);
        });
    });

    describe("what is known of an answer's record", () => {
        /**
         * A failure that carries the runtime's own refusal, as the client
         * reports one.
         */
        const refusal = (status: number, detail?: string): Error =>
            Object.assign(new Error('refused'), { status, detail });

        it('says "Not recorded" when the runtime answered that it kept no record, and the answer still stands', async () => {
            const rt = runtime();
            rt.decide.mockImplementationOnce(async (input) => {
                const answer = await runtime().decide(input);
                return envelope({ ...answer.result, recorded: false });
            });
            const onDecision = vi.fn();
            container.addEventListener('ezclassify:guide-decision', (e) =>
                onDecision((e as CustomEvent).detail),
            );
            await mount(rt);
            button('does-not-apply').click();
            await settle();
            expect(text('.ez-guide-findings__record')).toContain(
                'Not recorded',
            );
            expect(card().dataset.state).toBe('answered');
            expect(onDecision.mock.calls[0][0].recorded).toBe(false);
        });

        it('announces an answer and what is known of its record as one sentence each', async () => {
            const rt = runtime();
            rt.decide.mockImplementationOnce(async (input) => {
                const answer = await runtime().decide(input);
                return envelope({ ...answer.result, recorded: false });
            });
            await mount(rt);
            button('does-not-apply').click();
            await settle();
            const live = container.querySelector('[aria-live="polite"]')!;
            await new Promise((resolve) => setTimeout(resolve, 30));
            expect(live.textContent).toBe(
                'Operations Guide, item 4.2: You answered that it does not apply. Not recorded',
            );
        });

        it('says "Not recorded" when the runtime refused the answer', async () => {
            const rt = runtime();
            rt.decide.mockRejectedValueOnce(refusal(400, 'invalid-reason'));
            const onDecision = vi.fn();
            container.addEventListener('ezclassify:guide-decision', (e) =>
                onDecision((e as CustomEvent).detail),
            );
            await mount(rt);
            button('does-not-apply').click();
            await settle();
            expectLogged(/the answer was not recorded/);
            expect(text('.ez-guide-findings__record')).toContain(
                'Not recorded',
            );
            expect(onDecision.mock.calls[0][0].recorded).toBe(false);
        });

        it('says "Not confirmed" when the call fails with no answer, keeps the answer and tells the host with no report', async () => {
            const rt = runtime();
            rt.decide.mockRejectedValueOnce(new Error('connection reset'));
            const onDecisions = vi.fn();
            const onDecision = vi.fn();
            container.addEventListener('ezclassify:guide-decisions', (e) =>
                onDecisions((e as CustomEvent).detail),
            );
            container.addEventListener('ezclassify:guide-decision', (e) =>
                onDecision((e as CustomEvent).detail),
            );
            await mount(rt);
            button('does-not-apply').click();
            await settle();
            expectLogged(/the answer was not recorded/);
            const record = text('.ez-guide-findings__record');
            expect(record).toContain('Not confirmed');
            expect(record).toContain('may or may not have been recorded');
            expect(record).not.toContain('Not recorded');
            expect(onDecisions).toHaveBeenCalledTimes(1);
            expect(onDecisions.mock.calls[0][0].decisions).toHaveLength(1);
            expect(onDecision).toHaveBeenCalledTimes(1);
            const detail = onDecision.mock.calls[0][0];
            expect(detail.recorded).toBeNull();
            expect(detail.report).toBeNull();
            expect(detail.determination.decision).toBe('rejected');
        });

        it("reports a confirmed answer with the preview's audit when the runtime did not answer", async () => {
            const rt = runtime();
            const onDecision = vi.fn();
            container.addEventListener('ezclassify:guide-decision', (e) =>
                onDecision((e as CustomEvent).detail),
            );
            await mount(rt);
            button('applies').click();
            await settle();
            rt.decide.mockRejectedValueOnce(new Error('no log'));
            button('confirm').click();
            await settle();
            expectLogged(/the answer was not recorded/);
            expect(onDecision).toHaveBeenCalledTimes(1);
            const detail = onDecision.mock.calls[0][0];
            expect(detail.recorded).toBeNull();
            expect(detail.record).toBeUndefined();
            expect(
                detail.report.guideAssessment.determinedRequiredWhole,
            ).not.toBeNull();
            expect(text('.ez-guide-findings__record')).toContain(
                'Not confirmed',
            );
        });

        it('treats a Context with no decide operation as not recorded, because the request never left', async () => {
            const rt = runtime();
            await mount({ audit: rt.audit, decide: undefined });
            button('does-not-apply').click();
            await settle();
            expect(text('.ez-guide-findings__record')).toContain(
                'Not recorded',
            );
            expect(card().dataset.state).toBe('answered');
        });

        it('says "Recorded" when the runtime kept the record', async () => {
            await mount(runtime());
            button('does-not-apply').click();
            await settle();
            expect(text('.ez-guide-findings__record')).toBe('Recorded');
        });

        it('reopens the match as changed text and stores nothing when the runtime does not hold the finding', async () => {
            const rt = runtime();
            const onDecision = vi.fn();
            const onDecisions = vi.fn();
            container.addEventListener('ezclassify:guide-decision', (e) =>
                onDecision((e as CustomEvent).detail),
            );
            container.addEventListener('ezclassify:guide-decisions', (e) =>
                onDecisions((e as CustomEvent).detail),
            );
            await mount(rt);
            rt.decide.mockRejectedValueOnce(refusal(400, 'unknown-finding'));
            const audits = rt.audit.mock.calls.length;
            button('does-not-apply').click();
            await settle();
            expectLogged(/the answer was not recorded/);
            expect(rt.audit.mock.calls.length).toBe(audits + 1);
            expect(card().dataset.state).toBe('question');
            expect(text('.ez-guide-findings__notice')).toContain(
                'The text changed',
            );
            expect(
                container.querySelector('.ez-guide-findings__record'),
            ).toBeNull();
            expect(findings.getDecisions()).toEqual([]);
            expect(findings.getStoredDecisions()).toEqual([]);
            expect(onDecision).not.toHaveBeenCalled();
            expect(onDecisions).not.toHaveBeenCalled();
        });

        it('carries the changed-text notice to the match the next audit finds for the same rule', async () => {
            let audits = 0;
            const first = nomination();
            const second = nomination({ findingId: 'finding-dates-2' });
            const rt = runtime();
            rt.audit.mockImplementation(async (input) => {
                audits += 1;
                return envelope(
                    auditReport({
                        nominations: audits === 1 ? [first] : [second],
                        decisions: input.guideDeterminations?.findings ?? [],
                    }),
                );
            });
            await mount(rt);
            rt.decide.mockRejectedValueOnce(refusal(400, 'unknown-finding'));
            button('does-not-apply').click();
            await settle();
            expectLogged(/the answer was not recorded/);
            expect(card().dataset.findingId).toBe('finding-dates-2');
            expect(card().dataset.state).toBe('question');
            expect(text('.ez-guide-findings__notice')).toContain(
                'The text changed',
            );
        });
    });

    describe('Not checked', () => {
        it('says so when the audit fails, shows no card, and keeps the standing note', async () => {
            const audit = vi.fn().mockRejectedValue(new Error('down'));
            await mount({ audit });
            expectLogged(/the audit was not answered/);
            expect(text('.ez-guide-findings__summary-lead')).toBe(
                'Not checked',
            );
            expect(
                container.querySelector('.ez-guide-findings__card'),
            ).toBeNull();
            expect(text('.ez-guide-findings__standing-note')).toContain(
                'You remain the one making the marking.',
            );
        });

        it('keeps the last report on screen marked as not current, and offers Check again', async () => {
            const rt = runtime();
            await mount(rt);
            button('does-not-apply').click();
            await settle();
            rt.audit.mockRejectedValueOnce(new Error('down'));
            source.dispatchEvent(new Event('input'));
            await new Promise((resolve) => setTimeout(resolve, 450));
            await settle();
            expectLogged(/the audit was not answered/);
            expect(text('.ez-guide-findings__summary-lead')).toBe(
                'Not checked',
            );
            expect(text('.ez-guide-findings__summary-detail')).toContain(
                'from the last check',
            );
            expect(card().dataset.state).toBe('answered');
            expect(
                container.querySelector<HTMLElement>(
                    '.ez-guide-findings__list',
                )!.dataset.stale,
            ).toBe('true');
            expect(button('check-again').textContent).toBe('Check again');
        });

        it('checks again on request and shows the answer as current', async () => {
            const rt = runtime();
            rt.audit.mockRejectedValueOnce(new Error('down'));
            await mount(rt);
            expectLogged(/the audit was not answered/);
            button('check-again').click();
            await settle();
            expect(
                container.querySelector('.ez-guide-findings__card'),
            ).not.toBeNull();
            expect(text('.ez-guide-findings__summary-lead')).not.toBe(
                'Not checked',
            );
            expect(
                container.querySelector('[data-focus="check-again"]'),
            ).toBeNull();
        });

        it('recovers on the next audit without a reload', async () => {
            const rt = runtime();
            rt.audit.mockRejectedValueOnce(new Error('down'));
            await mount(rt);
            expectLogged(/the audit was not answered/);
            expect(text('.ez-guide-findings__summary-lead')).toBe(
                'Not checked',
            );
            source.dispatchEvent(new Event('input'));
            await new Promise((resolve) => setTimeout(resolve, 450));
            await settle();
            expect(
                container.querySelector('.ez-guide-findings__card'),
            ).not.toBeNull();
            expect(text('.ez-guide-findings__summary-lead')).not.toBe(
                'Not checked',
            );
        });
    });

    describe('waits', () => {
        beforeEach(() => vi.useFakeTimers());

        it('gives up on an audit after 10 seconds and says Not checked', async () => {
            const audit = vi.fn(() => new Promise(() => {}));
            await findings.init(container, contextOf({ audit }), {
                text: 'body',
                actorId: 'a',
                actorName: 'A',
            });
            await vi.advanceTimersByTimeAsync(9_000);
            expect(text('.ez-guide-findings__summary-lead')).toBe(
                'Checking the guides…',
            );
            await vi.advanceTimersByTimeAsync(1_100);
            expectLogged(/the audit was not answered/);
            expect(text('.ez-guide-findings__summary-lead')).toBe(
                'Not checked',
            );
        });

        it('gives up on a preview after 10 seconds and leaves both answers usable', async () => {
            const rt = runtime();
            await findings.init(container, contextOf(rt), {
                text: 'body',
                actorId: 'a',
                actorName: 'A',
            });
            await vi.advanceTimersByTimeAsync(0);
            rt.audit.mockImplementationOnce(() => new Promise(() => {}));
            button('applies').click();
            await vi.advanceTimersByTimeAsync(0);
            expect(
                container
                    .querySelector('.ez-guide-findings__preview')
                    ?.getAttribute('aria-busy'),
            ).toBe('true');
            await vi.advanceTimersByTimeAsync(10_100);
            expectLogged(/the preview was not answered/);
            expect(card().dataset.state).toBe('question');
            expect(text('.ez-guide-findings__notice')).toContain('Not checked');
            expect(button('applies').getAttribute('aria-disabled')).toBeNull();
        });

        it('gives up on a decision after 10 seconds, keeps the answer and says Not confirmed', async () => {
            const rt = runtime();
            await findings.init(container, contextOf(rt), {
                text: 'body',
                actorId: 'a',
                actorName: 'A',
            });
            await vi.advanceTimersByTimeAsync(0);
            rt.decide.mockImplementationOnce(() => new Promise(() => {}));
            button('does-not-apply').click();
            await vi.advanceTimersByTimeAsync(0);
            expect(button('applies').getAttribute('aria-disabled')).toBe(
                'true',
            );
            await vi.advanceTimersByTimeAsync(10_100);
            expectLogged(/the answer was not recorded/);
            expect(card().dataset.state).toBe('answered');
            expect(text('.ez-guide-findings__record')).toContain(
                'Not confirmed',
            );
        });

        it('drops an audit answer that arrives after a newer one', async () => {
            const slow =
                deferred<ContextOperationResult<DocumentAuditReport>>();
            const fast =
                deferred<ContextOperationResult<DocumentAuditReport>>();
            const audit = vi
                .fn<AuditFn>()
                .mockReturnValueOnce(slow.promise)
                .mockReturnValueOnce(fast.promise);
            await findings.init(container, contextOf({ audit }), {
                text: 'body',
                actorId: 'a',
                actorName: 'A',
            });
            source.value = `${DOCUMENT} Edited.`;
            source.dispatchEvent(new Event('input'));
            await vi.advanceTimersByTimeAsync(450);
            expect(audit).toHaveBeenCalledTimes(2);

            fast.resolve(
                envelope(
                    auditReport({
                        nominations: [
                            nomination({
                                ruleName: 'Newest',
                                reference: undefined,
                            }),
                        ],
                    }),
                ),
            );
            await vi.advanceTimersByTimeAsync(0);
            slow.resolve(
                envelope(
                    auditReport({
                        nominations: [
                            nomination({
                                ruleName: 'Oldest',
                                reference: undefined,
                            }),
                        ],
                    }),
                ),
            );
            await vi.advanceTimersByTimeAsync(0);
            expect(text('.ez-guide-findings__heading')).toContain('Newest');
            expect(container.textContent).not.toContain('Oldest');
        });

        it("audits once after typing pauses, reading the element's current text", async () => {
            const rt = runtime();
            await findings.init(container, contextOf(rt), {
                text: 'body',
                actorId: 'a',
                actorName: 'A',
            });
            await vi.advanceTimersByTimeAsync(0);
            expect(rt.audit).toHaveBeenCalledTimes(1);
            for (const extra of ['a', 'ab', 'abc']) {
                source.value = `${DOCUMENT} ${extra}`;
                source.dispatchEvent(new Event('input'));
                await vi.advanceTimersByTimeAsync(100);
            }
            expect(rt.audit).toHaveBeenCalledTimes(1);
            await vi.advanceTimersByTimeAsync(400);
            expect(rt.audit).toHaveBeenCalledTimes(2);
            expect(rt.audit.mock.calls[1][0].text).toBe(`${DOCUMENT} abc`);
        });

        it('ignores an answer that lands after destroy', async () => {
            const late =
                deferred<ContextOperationResult<DocumentAuditReport>>();
            const audit = vi.fn<AuditFn>().mockReturnValue(late.promise);
            await findings.init(container, contextOf({ audit }), {
                text: 'body',
                actorId: 'a',
                actorName: 'A',
            });
            findings.destroy();
            late.resolve(envelope(auditReport()));
            await vi.advanceTimersByTimeAsync(0);
            expect(container.innerHTML).toBe('');
        });
    });

    describe('the panel', () => {
        it('counts what is not answered, in neutral words, and updates as answers come', async () => {
            const second = nomination({
                findingId: 'finding-site',
                reference: '2.3',
                ruleName: 'Operating location',
                description: 'The operating location, alone.',
            });
            await mount(runtime([nomination(), second]));
            expect(text('.ez-guide-findings__summary-lead')).toBe(
                '2 matches not answered yet',
            );
            container
                .querySelector<HTMLButtonElement>(
                    '[data-finding-id="finding-dates"] [data-focus="does-not-apply"]',
                )!
                .click();
            await settle();
            expect(text('.ez-guide-findings__summary-lead')).toBe(
                '1 match not answered yet',
            );
            container
                .querySelector<HTMLButtonElement>(
                    '[data-finding-id="finding-site"] [data-focus="does-not-apply"]',
                )!
                .click();
            await settle();
            expect(text('.ez-guide-findings__summary-lead')).toBe(
                'Every match is answered',
            );
            expect(container.textContent).not.toMatch(
                /fail|missed|forgot|blame|overdue/i,
            );
        });

        it('counts an answer reopened with Change answer as not answered until it is answered again', async () => {
            await mount(runtime([nomination()]));
            container
                .querySelector<HTMLButtonElement>(
                    '[data-finding-id="finding-dates"] [data-focus="does-not-apply"]',
                )!
                .click();
            await settle();
            expect(text('.ez-guide-findings__summary-lead')).toBe(
                'Every match is answered',
            );
            container
                .querySelector<HTMLButtonElement>(
                    '[data-finding-id="finding-dates"] [data-focus="change"]',
                )!
                .click();
            await settle();
            expect(text('.ez-guide-findings__summary-lead')).toBe(
                '1 match not answered yet',
            );
            container
                .querySelector<HTMLButtonElement>(
                    '[data-finding-id="finding-dates"] [data-focus="does-not-apply"]',
                )!
                .click();
            await settle();
            expect(text('.ez-guide-findings__summary-lead')).toBe(
                'Every match is answered',
            );
        });

        it('lists the guides searched with their issue dates, and the standing note', async () => {
            await mount(
                runtime([nomination()], {
                    guides: [
                        SUMMARY,
                        {
                            ...SUMMARY,
                            id: 'other',
                            name: 'Other Guide',
                            issued: undefined,
                        },
                    ],
                }),
            );
            expect(text('.ez-guide-findings__guides')).toBe(
                'Guides searched: Operations Guide (2026-06-02), Other Guide',
            );
            expect(text('.ez-guide-findings__standing-note')).toBe(
                'A match is a prompt to look, not a decision. No match does not mean nothing needs marking. You remain the one making the marking.',
            );
        });

        it('says no item matched when there are no nominations, with the standing note', async () => {
            await mount(runtime([]));
            expect(text('.ez-guide-findings__summary-lead')).toBe(
                'No guide match was found in this text.',
            );
            expect(
                container.querySelector('.ez-guide-findings__card'),
            ).toBeNull();
            expect(
                container.querySelector('.ez-guide-findings__standing-note'),
            ).not.toBeNull();
        });

        it('says no item matched, and asks nothing of the runtime, when there is no text', async () => {
            source.value = '   ';
            const rt = runtime();
            await mount(rt);
            expect(rt.audit).not.toHaveBeenCalled();
            expect(text('.ez-guide-findings__summary-lead')).toBe(
                'No guide match was found in this text.',
            );
        });

        it('shows no guide line when the audit names no guide assessment', async () => {
            await mount(runtime([], { guideAssessment: false }));
            expect(
                container.querySelector('.ez-guide-findings__guides'),
            ).toBeNull();
        });
    });

    describe('what the host writes from', () => {
        const first = (): GuideNomination =>
            nomination({ findingId: 'f-1', reference: '1.1' });
        const second = (): GuideNomination =>
            nomination({ findingId: 'f-2', reference: '1.2' });

        /**
         * A runtime whose determined whole names the accepted findings, so a
         * change of answers changes the result the host should write.
         */
        function byAnswers(nominations: GuideNomination[]) {
            const rt = runtime(nominations);
            const reportFor = (
                answers: readonly GuideFindingDetermination[],
            ): DocumentAuditReport => {
                const accepted = answers
                    .filter((d) => d.decision === 'accepted')
                    .map((d) => d.findingId)
                    .sort();
                return auditReport({
                    nominations,
                    decisions: [...answers],
                    accepted: compiled({
                        rendered: accepted.join('+'),
                        surfaces: [],
                    }),
                });
            };
            rt.audit.mockImplementation(async (input) =>
                envelope(reportFor(input.guideDeterminations?.findings ?? [])),
            );
            rt.decide.mockImplementation(async (input) => {
                const answers = [
                    ...(input.guideDeterminations?.findings ?? []),
                    input.determination,
                ];
                return envelope({
                    recorded: true,
                    record: undefined,
                    report: reportFor(answers),
                } as unknown as Awaited<ReturnType<DecideFn>>['result']);
            });
            return rt;
        }

        const onFinding = (id: string, focus: string): void =>
            container
                .querySelector<HTMLButtonElement>(
                    `[data-finding-id="${id}"] [data-focus="${focus}"]`,
                )!
                .click();

        async function answer(
            id: string,
            decision: 'applies' | 'does-not-apply',
        ): Promise<void> {
            onFinding(id, decision);
            await settle();
            if (decision === 'applies') {
                onFinding(id, 'confirm');
                await settle();
            }
        }

        function listen(): {
            compilations: Array<{
                computedRules: unknown[];
                report: DocumentAuditReport | null;
            }>;
            decisions: Array<{ report: DocumentAuditReport | null }>;
        } {
            const seen = {
                compilations: [] as Array<{
                    computedRules: unknown[];
                    report: DocumentAuditReport | null;
                }>,
                decisions: [] as Array<{ report: DocumentAuditReport | null }>,
            };
            container.addEventListener('ezclassify:guide-compilation', (e) =>
                seen.compilations.push((e as CustomEvent).detail),
            );
            container.addEventListener('ezclassify:guide-decision', (e) =>
                seen.decisions.push((e as CustomEvent).detail),
            );
            return seen;
        }

        const rendered = (report: DocumentAuditReport | null) =>
            report?.guideAssessment?.determinedRequiredWhole?.rendered;

        it('reports the determined result when an answer is confirmed, though no rule is computed', async () => {
            const seen = listen();
            await mount(byAnswers([first()]));
            expect(seen.compilations).toEqual([]);
            await answer('f-1', 'applies');
            expect(seen.compilations).toHaveLength(1);
            expect(seen.compilations[0].computedRules).toEqual([]);
            expect(rendered(seen.compilations[0].report)).toBe('f-1');
        });

        it('tells the host to take back what it wrote when the accepted answer is withdrawn', async () => {
            const seen = listen();
            await mount(byAnswers([first()]));
            await answer('f-1', 'applies');
            onFinding('f-1', 'change');
            await settle();
            await answer('f-1', 'does-not-apply');
            expect(seen.compilations).toHaveLength(2);
            expect(seen.compilations[1]).toEqual({
                computedRules: [],
                report: null,
            });
        });

        it('reports the reduced result when one of two accepted answers is withdrawn', async () => {
            const seen = listen();
            await mount(byAnswers([first(), second()]));
            await answer('f-1', 'applies');
            await answer('f-2', 'applies');
            onFinding('f-2', 'change');
            await settle();
            await answer('f-2', 'does-not-apply');
            expect(seen.compilations.map((c) => rendered(c.report))).toEqual([
                'f-1',
                'f-1+f-2',
                'f-1',
            ]);
        });

        it('reports nothing determined when the answered passage is edited away', async () => {
            const seen = listen();
            const rt = byAnswers([first()]);
            await mount(rt);
            await answer('f-1', 'applies');
            rt.audit.mockResolvedValueOnce(
                envelope(auditReport({ nominations: [] })),
            );
            source.dispatchEvent(new Event('input'));
            await new Promise((resolve) => setTimeout(resolve, 450));
            await settle();
            expect(seen.compilations).toHaveLength(2);
            expect(seen.compilations[1]).toEqual({
                computedRules: [],
                report: null,
            });
        });

        it('does not repeat a result that did not change', async () => {
            const seen = listen();
            const rt = byAnswers([first()]);
            await mount(rt);
            await answer('f-1', 'applies');
            source.value = `${DOCUMENT} More.`;
            source.dispatchEvent(new Event('input'));
            await new Promise((resolve) => setTimeout(resolve, 450));
            await settle();
            expect(rt.audit.mock.calls.length).toBeGreaterThan(2);
            expect(seen.compilations).toHaveLength(1);
        });

        it('hands the host no report for a decision whose text changed in flight', async () => {
            const seen = listen();
            const rt = byAnswers([first()]);
            const inFlight = deferred<Awaited<ReturnType<DecideFn>>>();
            const decide = rt.decide.getMockImplementation()!;
            rt.decide.mockImplementationOnce(async (input) => {
                const answered = await decide(input);
                await inFlight.promise;
                return answered;
            });
            await mount(rt);
            onFinding('f-1', 'applies');
            await settle();
            onFinding('f-1', 'confirm');
            await settle();
            source.value = `${DOCUMENT} Edited.`;
            inFlight.resolve(undefined as never);
            await settle();
            await new Promise((resolve) => setTimeout(resolve, 20));
            expect(seen.decisions).toHaveLength(1);
            expect(seen.decisions[0].report).toBeNull();
        });
    });

    describe('a result the runtime could not settle', () => {
        const unsettled = (
            label = 'Record of authority',
            message = 'Two durations cannot be combined.',
        ) => ({
            scopeId: 'record',
            label,
            rendered: 'Applied by: nobody\nEnds: [unsettled]',
            valid: false,
            errors: [{ constraintId: 'one-end', message }],
        });
        const standing = (
            scopeId: string,
            label: string,
            rendered: string,
        ) => ({
            scopeId,
            label,
            rendered,
            valid: true,
            errors: [],
        });
        const accepted = [
            { findingId: 'finding-dates', decision: 'accepted' as const },
        ];

        const previewRows = (): string[] =>
            [...container.querySelectorAll('.ez-guide-findings__change')].map(
                (row) => row.textContent ?? '',
            );

        async function openPreview(
            report: Parameters<typeof runtime>[1],
            nominations = [nomination()],
        ): Promise<void> {
            await mount(runtime(nominations, report));
            button('applies').click();
            await settle();
        }

        const listedBasis = (): (string | null)[] =>
            [...container.querySelectorAll('.ez-guide-findings__basis li')].map(
                (item) => item.textContent,
            );

        it('shows a surface the runtime could not settle as needing review, with its reasons and none of its text', async () => {
            await openPreview({
                accepted: compiled({ surfaces: [unsettled()] }),
            });
            const rows = previewRows();
            const review = rows.find((row) =>
                row.startsWith('Needs your review: Record of authority'),
            )!;
            expect(review).toContain('Not added until it is settled.');
            expect(review).toContain(
                'Your answers did not settle this. Set it yourself.',
            );
            expect(review).toContain('Two durations cannot be combined.');
            expect(rows.some((row) => row.startsWith('Added: Record'))).toBe(
                false,
            );
            expect(text('.ez-guide-findings__preview')).not.toContain(
                'Applied by: nobody',
            );
            expect(
                container.querySelector('.ez-guide-findings__marking--surface'),
            ).toBeNull();
        });

        it('says the surface needs review even when the runtime gave no reason', async () => {
            await openPreview({
                accepted: compiled({
                    surfaces: [{ ...unsettled(), errors: [] }],
                }),
            });
            const review = previewRows().find((row) =>
                row.startsWith('Needs your review:'),
            )!;
            expect(review).toContain('Not added until it is settled.');
            expect(review).toContain(
                'Your answers did not settle this. Set it yourself.',
            );
            expect(
                container.querySelector('.ez-guide-findings__reported'),
            ).toBeNull();
        });

        it('keeps the runtime messages verbatim inside one collapsed disclosure under the plain sentence', async () => {
            const messages = [
                'Category "one" holds one concept; `rule/block` conflicts over `X`.',
                'Second message, with "quotes" and `ids`.',
            ];
            await openPreview({
                accepted: compiled({
                    surfaces: [
                        {
                            ...unsettled(),
                            errors: messages.map((message, index) => ({
                                constraintId: `c${index}`,
                                message,
                            })),
                        },
                    ],
                }),
            });
            const reasons = container.querySelector<HTMLElement>(
                '.ez-guide-findings__reasons',
            )!;
            const reported = reasons.querySelector('details')!;
            expect(reported.open).toBe(false);
            expect(reported.querySelector('summary')!.textContent).toBe(
                'What the check reported',
            );
            expect(
                [...reported.querySelectorAll('li')].map(
                    (item) => item.textContent,
                ),
            ).toEqual(messages);
            const outside = [...reasons.children]
                .filter((child) => child !== reported)
                .map((child) => child.textContent);
            expect(outside).toEqual([
                'Not added until it is settled.',
                'Your answers did not settle this. Set it yourself.',
            ]);
        });

        it('states a problem with the answers as a whole in a plain sentence with the messages in a collapsed disclosure', async () => {
            await openPreview({
                accepted: compiled({
                    valid: false,
                    errors: [
                        { constraintId: 'one-value', message: 'Only one.' },
                        { constraintId: 'one-end', message: 'No two ends.' },
                    ],
                }),
            });
            const rows = previewRows();
            const review = rows[rows.length - 1];
            expect(review).toBe(
                'Needs your reviewThe check found a problem with these answers taken together. Review them yourself.What the check reportedOnly one.No two ends.',
            );
            const reported = container.querySelector<HTMLDetailsElement>(
                '.ez-guide-findings__preview details',
            )!;
            expect(reported.open).toBe(false);
            expect(text('.ez-guide-findings__preview')).not.toContain(
                'Does not stand',
            );
        });

        it('prints a runtime message once per card, whichever surface or the whole it comes from', async () => {
            const shared = {
                constraintId: 'one-end',
                message: 'Two durations cannot be combined.',
            };
            await openPreview({
                accepted: compiled({
                    valid: false,
                    errors: [shared, { constraintId: 'x', message: 'Extra.' }],
                    surfaces: [
                        { ...unsettled('Sources'), errors: [shared] },
                        { ...unsettled('Lineage'), errors: [shared] },
                    ],
                }),
            });
            const reported = [
                ...container.querySelectorAll('.ez-guide-findings__preview li'),
            ].map((item) => item.textContent);
            expect(reported.filter((m) => m === shared.message)).toHaveLength(
                1,
            );
            expect(reported).toContain('Extra.');
            expect(
                previewRows().filter((r) => r.startsWith('Needs')).length,
            ).toBe(3);
        });

        it('shows no second report when the whole reports only what a surface already holds', async () => {
            const shared = { constraintId: 'one-end', message: 'Same.' };
            await openPreview({
                accepted: compiled({
                    valid: false,
                    errors: [shared],
                    surfaces: [{ ...unsettled(), errors: [shared] }],
                }),
            });
            expect(
                previewRows().filter((row) => row.startsWith('Needs')),
            ).toHaveLength(1);
        });

        it('reads what is written, then what needs review, then the basis', async () => {
            await openPreview({
                accepted: compiled({
                    surfaces: [
                        unsettled('Sources'),
                        standing('lineage', 'Lineage', 'From: B'),
                    ],
                }),
            });
            const rows = previewRows().slice(1);
            expect(rows).toHaveLength(3);
            expect(rows[0]).toMatch(/^Added: Lineage/);
            expect(rows[1]).toMatch(/^Needs your review: Sources/);
            expect(rows[2]).toMatch(/^Basis/);
        });

        it("lists every surface in the runtime's order with its own label, whatever their number", async () => {
            await openPreview({
                accepted: compiled({
                    surfaces: [
                        standing(
                            'record',
                            'Record of authority',
                            'Applied by: A',
                        ),
                        standing('lineage', 'Lineage', 'From: B'),
                        unsettled('Sources'),
                    ],
                    basis: [],
                }),
            });
            expect(previewRows().slice(1)).toEqual([
                'Added: Record of authorityApplied by: A',
                'Added: LineageFrom: B',
                'Needs your review: SourcesNot added until it is settled.Your answers did not settle this. Set it yourself.What the check reportedTwo durations cannot be combined.',
            ]);
        });

        it('lists a citation when the shown surface states only a longer reference of its guide', async () => {
            await openPreview(
                {
                    accepted: compiled({
                        surfaces: [
                            standing(
                                'record',
                                'Record of authority',
                                'Derived from: Operations Guide, item 1.10',
                            ),
                        ],
                        basis: [
                            {
                                citation: 'Operations Guide, item 1.1',
                                rule: ruleRef('dates'),
                            },
                        ],
                    }),
                },
                [nomination({ reference: '1.1' })],
            );
            expect(listedBasis()).toEqual(['Operations Guide, item 1.1']);
        });

        describe('the basis when a surface groups the items of one guide', () => {
            const items = (): GuideNomination[] => [
                nomination({
                    findingId: 'f-1',
                    reference: '1.1',
                    rule: ruleRef('first'),
                }),
                nomination({
                    findingId: 'f-2',
                    reference: '4.2',
                    rule: ruleRef('second'),
                }),
            ];
            const basis = [
                {
                    citation: 'Operations Guide, item 1.1',
                    rule: ruleRef('first'),
                },
                {
                    citation: 'Operations Guide, item 4.2',
                    rule: ruleRef('second'),
                },
            ];

            it('states the basis once when the surface cites the guide with both items', async () => {
                await openPreview(
                    {
                        accepted: compiled({
                            surfaces: [
                                standing(
                                    'record',
                                    'Record of authority',
                                    'Derived from: Operations Guide, items 1.1, 4.2\nEnds: 2036',
                                ),
                            ],
                            basis,
                        }),
                    },
                    items(),
                );
                expect(
                    container.querySelector('.ez-guide-findings__basis'),
                ).toBeNull();
            });

            it('lists the item-level citations when the surface that groups them needs review', async () => {
                await openPreview(
                    {
                        accepted: compiled({
                            surfaces: [
                                {
                                    ...unsettled(),
                                    rendered:
                                        'Derived from: Operations Guide, items 1.1, 4.2',
                                },
                            ],
                            basis,
                        }),
                    },
                    items(),
                );
                expect(listedBasis()).toEqual([
                    'Operations Guide, item 1.1',
                    'Operations Guide, item 4.2',
                ]);
            });

            it('lists only the item the surface leaves out', async () => {
                await openPreview(
                    {
                        accepted: compiled({
                            surfaces: [
                                standing(
                                    'record',
                                    'Record of authority',
                                    'Derived from: Operations Guide, item 1.1.',
                                ),
                            ],
                            basis,
                        }),
                    },
                    items(),
                );
                expect(listedBasis()).toEqual(['Operations Guide, item 4.2']);
            });
        });

        describe('after the answer is confirmed', () => {
            const confirm = async (
                report: Parameters<typeof runtime>[1],
            ): Promise<void> => {
                await mount(runtime([nomination()], report));
                button('applies').click();
                await settle();
                button('confirm').click();
                await settle();
            };
            const panel = (): HTMLElement | null =>
                container.querySelector<HTMLElement>(
                    '.ez-guide-findings__review-panel',
                );

            it("keeps saying the surface needs review, with the runtime's reasons and none of its text", async () => {
                await confirm({
                    accepted: compiled({
                        surfaces: [
                            standing('lineage', 'Lineage', 'From: B'),
                            unsettled('Sources'),
                        ],
                    }),
                });
                const shown = panel()!;
                expect(shown.querySelector('h3')!.textContent).toBe(
                    'Needs your review',
                );
                const entries = [
                    ...shown.querySelectorAll(
                        '.ez-guide-findings__review-item',
                    ),
                ];
                expect(entries.map((entry) => entry.textContent)).toEqual([
                    'SourcesNot added until it is settled.Your answers did not settle this. Set it yourself.What the check reportedTwo durations cannot be combined.',
                ]);
                expect(shown.textContent).not.toContain('Applied by: nobody');
            });

            it('says the whole needs review when the runtime could not settle it', async () => {
                await confirm({
                    accepted: compiled({
                        valid: false,
                        errors: [
                            {
                                constraintId: 'one-value',
                                message: 'Only one value is allowed.',
                            },
                        ],
                        surfaces: [],
                    }),
                });
                expect(panel()!.textContent).toContain('The message');
                expect(panel()!.textContent).toContain(
                    'Only one value is allowed.',
                );
            });

            it('shows no review panel when every surface stands', async () => {
                await confirm({ accepted: compiled() });
                expect(panel()).toBeNull();
            });
        });

        describe('what the host is told', () => {
            const listen = () => {
                const seen: Array<{ report: DocumentAuditReport | null }> = [];
                container.addEventListener(
                    'ezclassify:guide-compilation',
                    (e) => seen.push((e as CustomEvent).detail),
                );
                return seen;
            };
            const surfacesOf = (report: DocumentAuditReport | null) =>
                report!.guideAssessment!.determinedRequiredWhole!.surfaces;

            it('carries each surface with its own validity and reasons, so a host writes only the ones that stand', async () => {
                const seen = listen();
                await mount(
                    runtime([nomination()], {
                        accepted: compiled({
                            surfaces: [
                                standing('lineage', 'Lineage', 'From: B'),
                                unsettled('Sources'),
                            ],
                        }),
                    }),
                );
                button('applies').click();
                await settle();
                button('confirm').click();
                await settle();
                expect(seen).toHaveLength(1);
                expect(
                    surfacesOf(seen[0].report).map((surface) => [
                        surface.scopeId,
                        surface.valid,
                        surface.errors.length,
                    ]),
                ).toEqual([
                    ['lineage', true, 0],
                    ['record', false, 1],
                ]);
                expect(surfacesOf(seen[0].report)[1].errors).toEqual([
                    {
                        constraintId: 'one-end',
                        message: 'Two durations cannot be combined.',
                    },
                ]);
            });

            it('reports again when a surface that stood no longer does, so the host takes back what it wrote', async () => {
                const seen = listen();
                const rt = runtime([nomination()], {
                    accepted: compiled({
                        surfaces: [
                            standing('record', 'Record', 'Applied by: A'),
                        ],
                    }),
                });
                await mount(rt);
                button('applies').click();
                await settle();
                button('confirm').click();
                await settle();
                expect(seen).toHaveLength(1);
                rt.audit.mockResolvedValueOnce(
                    envelope(
                        auditReport({
                            nominations: [nomination()],
                            decisions: accepted,
                            accepted: compiled({
                                surfaces: [
                                    {
                                        ...unsettled('Record'),
                                        rendered: 'Applied by: A',
                                    },
                                ],
                            }),
                        }),
                    ),
                );
                source.value = `${DOCUMENT} Edited.`;
                source.dispatchEvent(new Event('input'));
                await new Promise((resolve) => setTimeout(resolve, 450));
                await settle();
                expect(seen).toHaveLength(2);
                expect(surfacesOf(seen[1].report)[0].valid).toBe(false);
            });
        });
    });

    describe('what a short marking is told', () => {
        it('says a part below the guidance does not cover it while the whole does', async () => {
            await mount(
                runtime([nomination()], {
                    whole: 'MARKING-HIGH',
                    parts: [
                        {
                            marking: '(L)',
                            start: PASSAGE_START,
                            end: PASSAGE_END,
                            offsetEncoding: 'utf-8-bytes',
                            scopeId: 'part-1',
                            validation: {
                                assertions: [],
                                recognition: {} as never,
                                valid: true,
                                inputWasValid: true,
                                errors: [],
                                proposedFixes: [],
                                appliedFixes: [],
                                rendered: 'L',
                            },
                        },
                    ],
                    units: [
                        {
                            scopeId: 'part-1',
                            determined: { rendered: 'MARKING-HIGH' },
                        } as unknown as GuideUnitEvaluation,
                    ],
                    wholeCovered: true,
                    partCovered: false,
                }),
            );
            button('applies').click();
            await settle();
            const lines = [
                ...container.querySelectorAll('.ez-guide-findings__change'),
            ].map((line) => line.textContent);
            expect(lines).toContain(
                'This partmust cover MARKING-HIGHYour marking does not cover it yet: (L)',
            );
            expect(lines).toContain(
                'The messagemust cover MARKING-HIGHYour marking already covers it: MARKING-HIGH',
            );
        });

        it('says no marking is set for an unmarked document, whatever the runtime lists as missing', async () => {
            await mount(
                runtime([nomination()], {
                    whole: null,
                    wholeCovered: false,
                    wholeMissing: ['FIRST', 'SECOND'],
                }),
            );
            button('applies').click();
            await settle();
            const whole = [
                ...container.querySelectorAll('.ez-guide-findings__change'),
            ]
                .map((line) => line.textContent ?? '')
                .find((line) => line.startsWith('The message'))!;
            expect(whole).toBe(
                'The messagemust cover MARKING-HIGHNo marking is set yet.',
            );
            expect(text('.ez-guide-findings__preview')).not.toContain('FIRST');
        });
    });

    describe('compilation', () => {
        function withComputed(
            rendered = 'MARKING-HIGH',
        ): ReturnType<typeof runtime> {
            const first = nomination({
                findingId: 'f-1',
                reference: '2.1',
                ruleName: 'Mission',
                description: 'The mission, alone.',
            });
            const second = nomination({
                findingId: 'f-2',
                reference: '2.3',
                ruleName: 'Location',
                description: 'The location, alone.',
                rule: ruleRef('location'),
            });
            first.rule = ruleRef('mission');
            const view: GuideStructuralView = {
                id: GUIDE.id,
                name: 'Operations Guide',
                description: '',
                categories: [],
                uncategorized: [
                    {
                        id: 'both',
                        name: 'Mission and location together',
                        reference: '2.7',
                        description: 'Mission and location in one document.',
                        outcomeText: 'MARKING-HIGH',
                        isComputed: true,
                        keywords: [],
                        matcherLabels: [],
                        dependsOn: [],
                        dependsOnNames: [],
                        overrides: [],
                        overrideNames: [],
                    },
                ],
                vocabulary: { rule: { singular: 'item' } },
            } as unknown as GuideStructuralView;
            const rt = runtime([first, second], {
                accepted: compiled({
                    rendered,
                    computedRules: [
                        {
                            rule: ruleRef('both'),
                            activatedBy: [
                                ruleRef('mission'),
                                ruleRef('location'),
                            ],
                        },
                    ],
                    basis: [
                        {
                            citation: 'Operations Guide, item 2.1',
                            rule: ruleRef('mission'),
                        },
                        {
                            citation: 'Operations Guide, item 2.7',
                            rule: ruleRef('both'),
                        },
                    ],
                }),
            });
            (rt as unknown as { guide: unknown }).guide = {
                buildGuideViews: vi.fn(async () => [view]),
            };
            return rt;
        }

        async function answerBoth(rt: ReturnType<typeof withComputed>) {
            await mount({
                ...rt,
                guide: (rt as unknown as { guide: unknown }).guide,
            });
            for (const id of ['f-1', 'f-2']) {
                const answer = container.querySelector<HTMLButtonElement>(
                    `[data-finding-id="${id}"] [data-focus="applies"]`,
                )!;
                answer.click();
                await settle();
                container
                    .querySelector<HTMLButtonElement>(
                        `[data-finding-id="${id}"] [data-focus="confirm"]`,
                    )!
                    .click();
                await settle();
            }
        }

        it('applies a computed rule without asking, naming what was confirmed and what it adds', async () => {
            await answerBoth(withComputed());
            const compilation = container.querySelector<HTMLElement>(
                '.ez-guide-findings__card--compilation',
            )!;
            expect(compilation).not.toBeNull();
            expect(compilation.querySelector('h3')!.textContent).toBe(
                'Because you confirmed item 2.1 and item 2.3, item 2.7 applies.',
            );
            expect(compilation.textContent).toContain(
                'Mission and location in one document.',
            );
            // What the rule itself adds: its own outcome and its own basis,
            // not the determined result with the other rules' basis in it.
            expect(
                compilation.querySelector('.ez-guide-findings__marks-as')!
                    .textContent,
            ).toBe('The guide marks this: MARKING-HIGH');
            expect(
                compilation.querySelector(
                    '.ez-guide-findings__marks-as .ez-guide-findings__marking',
                )!.textContent,
            ).toBe('MARKING-HIGH');
            expect(
                compilation.querySelector('.ez-guide-findings__basis-line')!
                    .textContent,
            ).toBe('Basis: Operations Guide, item 2.7');
            expect(compilation.textContent).not.toContain('item 2.1,');
            expect(compilation.textContent).not.toContain(
                'Record of authority',
            );
            expect(compilation.querySelector('button')).toBeNull();
            expect(compilation.textContent).toContain(
                'There is nothing to answer.',
            );
        });

        it('does not say a marking is added when the guidance requires nothing of it', async () => {
            await answerBoth(withComputed(''));
            const compilation = container.querySelector<HTMLElement>(
                '.ez-guide-findings__card--compilation',
            )!;
            expect(
                compilation.querySelector('.ez-guide-findings__label')!
                    .textContent,
            ).toBe('Added by the guidance');
        });

        it('reports the computed rules and the audit to the host once, without a confirmation', async () => {
            const onCompilation = vi.fn();
            container.addEventListener('ezclassify:guide-compilation', (e) =>
                onCompilation((e as CustomEvent).detail),
            );
            await answerBoth(withComputed());
            expect(onCompilation).toHaveBeenCalledTimes(1);
            const detail = onCompilation.mock.calls[0][0];
            expect(detail.computedRules[0].rule.ruleId).toBe('both');
            expect(
                detail.report.guideAssessment.determinedRequiredWhole.rendered,
            ).toBe('MARKING-HIGH');
        });

        it('tells the host when computed rules stop applying, so it removes what it wrote', async () => {
            const onCompilation = vi.fn();
            container.addEventListener('ezclassify:guide-compilation', (e) =>
                onCompilation((e as CustomEvent).detail),
            );
            const rt = withComputed();
            await answerBoth(rt);
            expect(onCompilation).toHaveBeenCalledTimes(1);
            // The author empties the document: nothing computed applies.
            source.value = '';
            source.dispatchEvent(new Event('input'));
            await new Promise((resolve) => setTimeout(resolve, 450));
            await settle();
            expect(onCompilation).toHaveBeenCalledTimes(2);
            const detail = onCompilation.mock.calls[1][0];
            expect(detail.computedRules).toEqual([]);
            expect(detail.report).toBeNull();
        });

        it('states a limit of the audit plainly in the panel, with no value filled in', async () => {
            await mount(
                runtime([nomination()], {
                    limitations: [
                        {
                            code: 'duration-not-resolved',
                            scope: 'guide',
                            reason: 'No document date was given, so no duration was recorded.',
                        },
                    ],
                }),
            );
            const panel = container.querySelector<HTMLElement>(
                '.ez-guide-findings__limits-panel',
            )!;
            expect(panel.querySelector('h3')!.textContent).toBe(
                'Not completed',
            );
            expect(panel.textContent).toContain(
                'No document date was given, so no duration was recorded.',
            );
        });
    });

    describe('answers and redraws', () => {
        it('asks for the standard response profile: no profile is named', async () => {
            const rt = runtime();
            await mount(rt);
            expect(rt.audit.mock.calls[0][0].responseProfile).toBeUndefined();
        });

        it('drops an answer for a finding the document no longer holds, and tells the host', async () => {
            const onDecisions = vi.fn();
            container.addEventListener('ezclassify:guide-decisions', (e) =>
                onDecisions((e as CustomEvent).detail),
            );
            const rt = runtime();
            await mount(rt, {
                decisions: JSON.stringify([
                    { findingId: 'finding-gone', decision: 'rejected' },
                    { findingId: 'finding-dates', decision: 'rejected' },
                ]),
            });
            expect(findings.getDecisions().map((d) => d.findingId)).toEqual([
                'finding-dates',
            ]);
            expect(onDecisions).toHaveBeenCalledTimes(1);
            expect(onDecisions.mock.calls[0][0].decisions).toHaveLength(1);
            source.dispatchEvent(new Event('input'));
            await new Promise((resolve) => setTimeout(resolve, 450));
            await settle();
            const sent = rt.audit.mock.calls.at(-1)![0];
            expect(
                sent.guideDeterminations?.findings.map((d) => d.findingId),
            ).toEqual(['finding-dates']);
        });

        it('shows an answered card without "may apply"', async () => {
            await mount(runtime());
            button('does-not-apply').click();
            await settle();
            expect(text('.ez-guide-findings__heading')).toBe(
                'Operations Guide, item 4.2',
            );
        });

        it('leaves the note field in place, with its caret and selection, when an audit lands while the author types', async () => {
            const rt = runtime();
            await mount(rt);
            button('note-toggle').click();
            const field = container.querySelector<HTMLTextAreaElement>(
                '[data-focus="note"]',
            )!;
            field.focus();
            field.value = 'checked with the office';
            field.dispatchEvent(new Event('input'));
            field.setSelectionRange(8, 12);
            rt.audit.mockImplementationOnce(async (input) =>
                envelope(
                    auditReport({
                        nominations: [nomination()],
                        decisions: input.guideDeterminations?.findings ?? [],
                        limitations: [
                            {
                                code: 'duration-not-resolved',
                                scope: 'guide',
                                reason: 'No document date was given.',
                            },
                        ],
                    }),
                ),
            );
            source.dispatchEvent(new Event('input'));
            await new Promise((resolve) => setTimeout(resolve, 450));
            await settle();

            expect(
                container.querySelector('.ez-guide-findings__limits-panel'),
            ).not.toBeNull();
            const after = container.querySelector<HTMLTextAreaElement>(
                '[data-focus="note"]',
            )!;
            expect(after).toBe(field);
            expect(document.activeElement).toBe(field);
            expect([field.selectionStart, field.selectionEnd]).toEqual([8, 12]);
            expect(field.value).toBe('checked with the office');
        });

        it('closes a preview with Escape from anywhere in the card', async () => {
            await mount(runtime());
            button('applies').click();
            await settle();
            button('cancel').dispatchEvent(
                new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
            );
            expect(card().dataset.state).toBe('question');
        });
    });

    describe('markup it refuses', () => {
        async function refused(
            options: Record<string, unknown>,
            members: Parameters<typeof contextOf>[0] = runtime(),
        ) {
            const errors: { code: string; message: string }[] = [];
            const host = document.createElement('div');
            container.before(host);
            setMountHost(container, host);
            host.addEventListener('ezclassify:host-error', (e) =>
                errors.push((e as CustomEvent).detail),
            );
            const rt = members as ReturnType<typeof runtime>;
            await mount(members, options);
            host.remove();
            return { errors, rt };
        }

        it.each([
            [
                'a text element that is not on the page',
                { text: 'nowhere' },
                'guide-target-missing',
            ],
            ['no actor id', { actorId: '' }, 'guide-actor-refused'],
            ['a blank actor id', { actorId: '  \t' }, 'guide-actor-refused'],
            ['no actor name', { actorName: undefined }, 'guide-actor-refused'],
            ['a blank actor name', { actorName: '   ' }, 'guide-actor-refused'],
            [
                'an actor id with a control character',
                { actorId: 'jrivera\u0000' },
                'guide-actor-refused',
            ],
            [
                'an actor name with a control character',
                { actorName: 'J.\nRivera' },
                'guide-actor-refused',
            ],
            [
                'a date that is not a date',
                { documentDate: '2026-02-30' },
                'guide-date-refused',
            ],
            [
                'decisions that are not JSON',
                { decisions: '[{' },
                'guide-decisions-refused',
            ],
            [
                'a decision with an unknown answer',
                { decisions: '[{"findingId":"x","decision":"maybe"}]' },
                'guide-decisions-refused',
            ],
            [
                'a decision whose recorded is not true, false or null',
                {
                    decisions:
                        '[{"findingId":"x","decision":"accepted","recorded":"yes"}]',
                },
                'guide-decisions-refused',
            ],
            [
                'a finding answered twice',
                {
                    decisions:
                        '[{"findingId":"x","decision":"accepted"},{"findingId":"x","decision":"rejected"}]',
                },
                'guide-decisions-refused',
            ],
        ])(
            'refuses %s, says so, and asks nothing of the runtime',
            async (_what, options, code) => {
                const { errors, rt } = await refused(options);
                expectLogged(/\[GuideFindings\]/);
                expect(errors.map((e) => e.code)).toEqual([code]);
                expect(
                    container.querySelector('[role="alert"]'),
                ).not.toBeNull();
                expect(
                    container.querySelector('.ez-guide-findings__card'),
                ).toBeNull();
                expect(rt.audit).not.toHaveBeenCalled();
            },
        );

        it('sets no length limit on the actor', async () => {
            const { errors } = await refused({
                actorId: 'x'.repeat(5000),
                actorName: 'N'.repeat(5000),
            });
            expect(errors).toEqual([]);
        });

        it('refuses a mount with no Context that audits', async () => {
            const errors: { code: string }[] = [];
            const host = document.createElement('div');
            container.before(host);
            setMountHost(container, host);
            host.addEventListener('ezclassify:host-error', (e) =>
                errors.push((e as CustomEvent).detail),
            );
            await findings.init(container, engine as never, {
                text: 'body',
                actorId: 'a',
                actorName: 'A',
            });
            host.remove();
            expectLogged(/audits documents/);
            expect(errors.map((e) => e.code)).toEqual([
                'guide-context-missing',
            ]);
        });
    });

    describe('declared in markup', () => {
        it('reads each option from its data-ezclassify-guide-findings attribute', async () => {
            const host = document.createElement('div');
            host.setAttribute('data-ezclassify-controller', 'guide-findings');
            const attributes = {
                'text': 'body',
                'actor-id': 'jrivera@agency.example',
                'actor-name': 'J. Rivera, Program Analyst',
                'document-date': '2026-12-05',
                'decisions': '[]',
                'show-rationale': 'false',
            };
            for (const [name, value] of Object.entries(attributes))
                host.setAttribute(
                    `data-ezclassify-guide-findings-${name}`,
                    value,
                );
            const options = parseComponentOptions(
                host,
                harvestControllerOptions(host, 'guide-findings'),
            );
            expect(options).toMatchObject({
                text: 'body',
                actorId: 'jrivera@agency.example',
                actorName: 'J. Rivera, Program Analyst',
                documentDate: '2026-12-05',
                decisions: '[]',
                showRationale: false,
            });
            const rt = runtime();
            await findings.init(container, contextOf(rt), options);
            await settle();
            expect(rt.audit.mock.calls[0][0].documentDate).toBe('2026-12-05');
            expect(
                container.querySelector('.ez-guide-findings__remarks'),
            ).toBeNull();
        });

        it('keeps the remarks unless showRationale is "false"', () => {
            const host = document.createElement('div');
            host.setAttribute('data-ezclassify-controller', 'guide-findings');
            expect(
                parseComponentOptions(host, { 'show-rationale': '' }),
            ).toMatchObject({ showRationale: true });
        });
    });

    describe('accessibility', () => {
        it('labels each card as a group by its heading and the panel as a region', async () => {
            await mount(runtime());
            const group = card();
            expect(group.getAttribute('role')).toBe('group');
            const heading = container.querySelector(
                `#${group.getAttribute('aria-labelledby')}`,
            )!;
            expect(heading.textContent).toBe(
                'Operations Guide, item 4.2 may apply',
            );
            const region = container.querySelector('[role="region"]')!;
            expect(region.getAttribute('aria-label')).toBe('Guide matches');
        });

        it('announces through one polite live region', async () => {
            await mount(runtime());
            const live = container.querySelector('[aria-live="polite"]')!;
            expect(live.getAttribute('role')).toBe('status');
            await new Promise((resolve) => setTimeout(resolve, 30));
            expect(live.textContent).toBe('1 match not answered yet');
        });

        it('gives the note field a label and toggles it with aria-expanded', async () => {
            await mount(runtime());
            const toggle = button('note-toggle');
            expect(toggle.getAttribute('aria-expanded')).toBe('false');
            toggle.click();
            const open = button('note-toggle');
            expect(open.getAttribute('aria-expanded')).toBe('true');
            const field = container.querySelector<HTMLTextAreaElement>(
                '[data-focus="note"]',
            )!;
            expect(
                container.querySelector(`label[for="${field.id}"]`)
                    ?.textContent,
            ).toBe('Note (optional)');
            expect(field.maxLength).toBe(1000);
        });

        it('disables the answers while one is on the wire without dropping focus', async () => {
            const rt = runtime();
            await mount(rt);
            const pending =
                deferred<ContextOperationResult<DocumentDecisionResult>>();
            rt.decide.mockReturnValueOnce(pending.promise);
            const doesNot = button('does-not-apply');
            doesNot.focus();
            doesNot.click();
            expect(button('applies').getAttribute('aria-disabled')).toBe(
                'true',
            );
            expect(button('does-not-apply').getAttribute('aria-disabled')).toBe(
                'true',
            );
            button('applies').click();
            expect(rt.audit.mock.calls.length).toBe(1);
            pending.resolve(
                await runtime().decide({
                    text: DOCUMENT,
                    actor: { id: 'a', name: 'A' },
                    determination: {
                        findingId: 'finding-dates',
                        decision: 'rejected',
                    },
                }),
            );
            await settle();
            expect(document.activeElement).toBe(
                container.querySelector('.ez-guide-findings__heading'),
            );
        });
    });
});
