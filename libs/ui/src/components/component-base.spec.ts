import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ComponentBase } from './component-base';
import type {
    SchemeEngineAdapter,
    Assertion,
    ConceptSuggestion,
} from '@ezclassify/types';
import type {
    SchemePublicView,
    ConceptView,
    CategoryView,
    Fix,
} from '@ezclassify/types';
import { schemeOnlyContext } from '../../test-fixtures/context-doubles';
import type { EzClassifyState } from '../store/ezclassify-store';
import { mockAssertion, mockProcessResult } from '../engine-result-mock';
import { mockRenderFormats } from '../render-format-layout-mock';

/** Concrete subclass for testing the abstract ComponentBase. */
class TestComponent extends ComponentBase {
    setupCalled = false;
    renderCount = 0;

    protected setup(): void {
        this.setupCalled = true;
    }
    protected render(): void {
        this.renderCount++;
    }
    destroy(): void {
        this.container.innerHTML = '';
    }

    /** Expose protected methods for testing */
    doAddAssertion(
        conceptId: string,
        categoryId: string,
        value?: string,
        insertIndex?: number,
    ): void {
        this.addAssertion(conceptId, categoryId, value, insertIndex);
    }
    doRemoveAssertion(conceptId: string, categoryId: string): void {
        this.removeAssertion(conceptId, categoryId);
    }
    doToggleSuggestion(s: {
        conceptId: string;
        categoryId: string;
        selected?: boolean;
    }): void {
        this.toggleSuggestion(s);
    }
    doReprocess(): void {
        this.reprocess();
    }
    doFacetReport() {
        return this.facetReport();
    }
    doApplyRuleFix(fix: Fix): void {
        this.ruleFixHandler()(fix);
    }
    composerChoices(live?: Assertion[]): Promise<ConceptSuggestion[]> {
        return this.composerSuggestions(live);
    }
    flowChoices(live: Assertion[]) {
        return this.offeredBeside(
            live,
            { outputFormat: 'default' },
            [{ id: 'cat1', single: false }],
            true,
        );
    }
    doFuzzyMatch(q: string, t: string): number {
        return this.fuzzyMatch(q, t);
    }
    doDarken(hex: string, amount: number): string {
        return this.darken(hex, amount);
    }
    doDisambiguateSuggestions(s: ConceptSuggestion[]): ConceptSuggestion[] {
        return this.disambiguateSuggestions(s);
    }
    doNativeHint(el: HTMLElement, id: string, reason?: string): void {
        this.attachConceptTitle(el, id, 'cat1', reason);
    }
    doSimpleDescription(id: string): string | undefined {
        return this.getConceptHint(id, 'cat1')?.title;
    }
    doAttachConceptTooltip(
        el: HTMLElement,
        conceptId: string,
        categoryId: string,
    ): void {
        this.attachConceptTooltip(el, conceptId, categoryId);
    }
}

function createMockProfile(): SchemePublicView {
    const concepts: ConceptView[] = [
        {
            id: 'c1',
            name: 'Concept One',
            views: { default: 'C1' },
            categories: ['cat1'],
            parents: [],
            aliases: [],
            position: 0,
            documentation: { definition: 'Def c1' },
        },
        {
            id: 'c2',
            name: 'Concept Two',
            views: { default: 'C2' },
            categories: ['cat2'],
            parents: ['c1'],
            aliases: [],
            position: 1,
        },
        {
            id: 'c3',
            name: 'Concept Three',
            views: { default: 'C3' },
            categories: ['cat2'],
            parents: [],
            aliases: [],
            position: 2,
        },
    ] as ConceptView[];

    const categories: CategoryView[] = [
        {
            id: 'cat1',
            label: 'Category 1',
            single: true,
            required: false,
        } as CategoryView,
        {
            id: 'cat2',
            label: 'Category 2',
            single: false,
            required: false,
        } as CategoryView,
    ];

    return {
        name: 'Test Scheme',
        categories,
        concepts,
        formats: [
            {
                id: 'default',
                categoryOrder: ['cat1', 'cat2'],
                separator: ' ',
                categorySeparator: '//',
                view: 'default',
            },
        ],
        scopes: [],
        defaultOutputFormat: 'default',
    } as unknown as SchemePublicView;
}

function createMockEngine(scheme?: SchemePublicView): SchemeEngineAdapter {
    const p = scheme ?? createMockProfile();
    return {
        getScheme: () => p,
        getSchemeMeta: () => ({
            id: (p as any).id ?? 'test',
            version: (p as any).version ?? '1.0',
            name: p.name ?? 'Test',
            defaultOutputFormat: (p as any).defaultOutputFormat ?? 'default',
            formats: mockRenderFormats(p.formats ?? []),
            scopes: (p as any).scopes ?? [],
        }),
        listCategories: () => p.categories ?? [],
        getConceptsInCategory: (catId: string) =>
            (p.concepts ?? []).filter((c: any) =>
                c.categories?.includes(catId),
            ),
        render: vi.fn((assertions: Assertion[]) =>
            assertions.map((a) => a.conceptId).join(', '),
        ),
        process: vi.fn((_input: string, opts?: any) => {
            const assertions: Assertion[] = opts?.assertions ?? [];
            return {
                assertions,
                rendered: assertions
                    .map((a: Assertion) => a.conceptId)
                    .join(', '),
                valid: true,
            };
        }),
        suggest: vi.fn().mockReturnValue({
            suggestions: [
                {
                    kind: 'concept' as const,
                    conceptId: 'c1',
                    categoryId: 'cat1',
                    label: 'C1',
                    name: 'Concept One',
                    group: 'Category 1',
                    selected: false,
                },
                {
                    kind: 'concept' as const,
                    conceptId: 'c2',
                    categoryId: 'cat2',
                    label: 'C2',
                    name: 'Concept Two',
                    group: 'Category 2',
                    selected: false,
                },
            ],
        }),
        describeConcept: vi.fn().mockReturnValue({
            lines: ['Cat1: Concept One', 'Description: Def c1'],
        }),
    } as unknown as SchemeEngineAdapter;
}

const toCtx = (eng: unknown) => schemeOnlyContext(eng as never);
describe('ComponentBase', () => {
    let container: HTMLDivElement;
    let engine: SchemeEngineAdapter;
    let component: TestComponent;

    beforeEach(async () => {
        container = document.createElement('div');
        document.body.appendChild(container);
        engine = createMockEngine();
        component = new TestComponent();
        await component.init(container, toCtx(engine));
    });

    afterEach(() => {
        component.destroy();
        container.remove();
    });

    it.each(['closed', 'open', 'partial', 'mixed'])(
        'checks rejected selections before hiding a multiple-choice step (%s)',
        async (mode) => {
            const chosen = mockAssertion({
                categoryId: 'cat1',
                conceptId: 'c1',
            });
            const echo = {
                kind: 'concept' as const,
                conceptId: chosen.conceptId,
                categoryId: chosen.categoryId,
                description: '',
                views: { default: 'C1' },
                order: 0,
                label: 'C1',
                name: 'One',
                group: 'Test',
                selected: true,
            };
            const other = {
                ...echo,
                conceptId: 'c2',
                label: 'C2',
                name: 'Two',
                selected: false,
            };
            const suggestions = mode === 'mixed' ? [echo, other] : [echo];
            vi.mocked(engine.suggest).mockReturnValue({
                suggestions,
                warnings: [],
            });
            vi.mocked(engine.process)
                .mockReturnValueOnce(
                    mockProcessResult({
                        assertions: [chosen],
                        valid: false,
                        errors: [
                            {
                                id: 'rule',
                                kind: 'rule',
                                ruleId: 'rule',
                                message: 'Unavailable',
                                affectedConcepts: [
                                    { categoryId: 'cat1', conceptId: 'c1' },
                                ],
                            },
                        ],
                    }),
                )
                .mockReturnValueOnce(
                    mockProcessResult({
                        suggestionsFor:
                            mode === 'partial'
                                ? {}
                                : {
                                      cat1: {
                                          warnings: [],
                                          suggestions:
                                              mode === 'open' ? [other] : [],
                                      },
                                  },
                    }),
                );
            const choices = component.flowChoices([chosen]);
            if (mode === 'partial')
                await expect(choices).rejects.toThrow(
                    'Incomplete category suggestions',
                );
            else
                await expect(choices).resolves.toEqual(
                    mode === 'closed' ? [] : suggestions,
                );
            expect(engine.process).toHaveBeenCalledTimes(
                mode === 'mixed' ? 1 : 2,
            );
        },
    );

    it('shows whole-marking feedback in a facet affected by the runtime remedy', async () => {
        const fix: Fix = {
            resolves: ['e2'],
            message: 'Remove the incompatible value.',
            rendered: 'C1',
            keeps: [{ categoryId: 'cat1', conceptId: 'c1' }],
            adds: [],
            removes: [{ categoryId: 'cat2', conceptId: 'c2' }],
        };
        const state: EzClassifyState = {
            valid: false,
            rendered: 'C1/C2',
            assertions: [],
            renders: {},
            errors: [
                {
                    id: 'e1',
                    kind: 'rule',
                    ruleId: 'requires',
                    categoryId: 'cat1',
                    message: 'Another choice is missing.',
                },
                {
                    id: 'e2',
                    kind: 'rule',
                    ruleId: 'requires',
                    categoryId: 'cat1',
                    message: 'These values do not go together.',
                },
            ],
            proposedFixes: [fix],
        };
        await component.init(container, toCtx(engine), {
            facetOf: 'whole',
            categoryId: 'cat2',
            resolveFacetJudgment: () => state,
        });
        expect(component.doFacetReport()).toMatchObject({
            messages: ['These values do not go together.'],
            fixes: [{ fix }],
        });
        state.proposedFixes = [];
        expect(component.doFacetReport().messages).toEqual([]);
    });

    it('addAssertion creates a new assertion and reprocesses', () => {
        component.doAddAssertion('c1', 'cat1');
        expect(engine.process).toHaveBeenCalled();
        expect(
            component.getAssertions().some((a) => a.conceptId === 'c1'),
        ).toBe(true);
    });

    it('addAssertion does not add duplicates', () => {
        component.doAddAssertion('c2', 'cat2');
        const countBefore = component.getAssertions().length;
        component.doAddAssertion('c2', 'cat2');
        expect(component.getAssertions().length).toBe(countBefore);
    });

    it('addAssertion for single-select replaces existing concept in that category', () => {
        component.doAddAssertion('c1', 'cat1');
        // cat1 is single:true, adding another concept should replace
        const engineFn = engine.process as ReturnType<typeof vi.fn>;
        engineFn.mockImplementation((_input: string, opts?: any) => {
            const assertions: Assertion[] = opts?.assertions ?? [];
            return {
                assertions,
                rendered: assertions
                    .map((a: Assertion) => a.conceptId)
                    .join(', '),
                valid: true,
            };
        });
        component.doAddAssertion('c3', 'cat1');
        // The last process call should not include c1 in assertions
        const lastCall = engineFn.mock.calls[engineFn.mock.calls.length - 1];
        const passedAssertions = lastCall[1]?.assertions ?? [];
        const hasC1 = passedAssertions.some(
            (a: Assertion) => a.conceptId === 'c1',
        );
        expect(hasC1).toBe(false);
    });

    it('addAssertion upgrades inferred to explicit', () => {
        component.setAssertions([
            {
                conceptId: 'c2',
                categoryId: 'cat2',
                confidence: 'inferred',
                source: 'engine',
            },
        ]);
        component.doAddAssertion('c2', 'cat2');
        // Should reprocess (upgrade triggers reprocess)
        expect(engine.process).toHaveBeenCalled();
    });

    it('addAssertion supports insertIndex', () => {
        component.doAddAssertion('c2', 'cat2');
        component.doAddAssertion('c3', 'cat2');
        // Insert at index 0
        component.doAddAssertion('c1', 'cat1', undefined, 0);
        // We can't easily verify internal order, but the call should not throw
        expect(engine.process).toHaveBeenCalled();
    });

    it('removeAssertion removes by concept+category', () => {
        component.doAddAssertion('c2', 'cat2');
        component.doRemoveAssertion('c2', 'cat2');
        expect(engine.process).toHaveBeenCalled();
    });

    it('toggleSuggestion adds when not selected', () => {
        component.doToggleSuggestion({
            conceptId: 'c2',
            categoryId: 'cat2',
            selected: false,
        });
        expect(engine.process).toHaveBeenCalled();
    });

    it('toggleSuggestion removes explicit when selected', () => {
        component.doAddAssertion('c2', 'cat2');
        component.doToggleSuggestion({
            conceptId: 'c2',
            categoryId: 'cat2',
            selected: true,
        });
        expect(engine.process).toHaveBeenCalled();
    });

    it('reprocesses an alternate-scope field through the scoped engine pipeline', async () => {
        const scopedEngine = createMockEngine();
        (scopedEngine.process as ReturnType<typeof vi.fn>).mockImplementation(
            (_input: string, opts?: { assertions?: Assertion[] }) => ({
                assertions: opts?.assertions ?? [],
                rendered: 'ALTERNATE-DISPLAY',
                valid: false,
                errors: [
                    {
                        id: 'scope-rule',
                        kind: 'rule',
                        ruleId: 'scope-rule',
                        message: 'Selected concept is barred',
                    },
                ],
            }),
        );
        const scopedComponent = new TestComponent();
        const scopedContainer = document.createElement('div');
        document.body.appendChild(scopedContainer);
        await scopedComponent.init(scopedContainer, toCtx(scopedEngine), {
            scope: 'test-scope',
        });

        scopedComponent.doAddAssertion('c1', 'cat1');
        expect(scopedEngine.process).toHaveBeenCalledWith(
            '',
            expect.objectContaining({ scope: 'test-scope' }),
        );
        await vi.waitFor(() =>
            expect(scopedComponent.getRendered()).toBe('ALTERNATE-DISPLAY'),
        );
        expect(scopedContainer.parentNode?.textContent).toContain(
            'Selected concept is barred',
        );

        scopedComponent.destroy();
        scopedContainer.remove();
    });

    it('judges a facet with its parent marking and retains only its own category', async () => {
        const scopedEngine = createMockEngine();
        (scopedEngine.process as ReturnType<typeof vi.fn>).mockImplementation(
            (_input: string, opts?: { assertions?: Assertion[] }) => ({
                assertions: opts?.assertions ?? [],
                rendered: 'PARENT-RENDER',
                valid: true,
            }),
        );
        const sibling: Assertion = {
            conceptId: 'c2',
            categoryId: 'cat2',
            confidence: 'certain',
            source: 'user',
        };
        const facet = new TestComponent();
        const target = document.createElement('div');
        document.body.appendChild(target);
        await facet.init(target, toCtx(scopedEngine), {
            scope: 'alternate',
            categoryId: 'cat1',
            resolveFacetSiblings: () => [sibling],
        });
        facet.doAddAssertion('c1', 'cat1');
        await vi.waitFor(() => expect(facet.getAssertions()).toHaveLength(1));
        expect(scopedEngine.process).toHaveBeenCalledWith(
            '',
            expect.objectContaining({
                scope: 'alternate',
                assertions: expect.arrayContaining([
                    sibling,
                    expect.objectContaining({
                        conceptId: 'c1',
                        categoryId: 'cat1',
                    }),
                ]),
            }),
        );
        expect(facet.getAssertions()[0].categoryId).toBe('cat1');
        facet.destroy();
        target.remove();
    });

    it('drops the mark of a refused reading once the corrected marking stands', async () => {
        const held: Assertion = {
            conceptId: 'c1',
            categoryId: 'cat1',
            source: 'user',
            confidence: 'certain',
        };
        // An access check refuses any fact that still carries the mark.
        const accessAnswers = (facts: readonly Assertion[]) =>
            !facts.some((fact) => fact.refused);
        const engine = createMockEngine();
        vi.mocked(engine.process).mockReturnValue(
            mockProcessResult({
                assertions: [{ ...held, refused: true }],
                valid: false,
            }),
        );
        const target = document.createElement('div');
        document.body.append(target);
        const component = new TestComponent();
        await component.init(target, toCtx(engine));
        component.setAssertions([held]);
        expect(component.getAssertions()[0].refused).toBe(true);
        expect(accessAnswers(component.getAssertions())).toBe(false);

        vi.mocked(engine.process).mockReturnValue(
            mockProcessResult({ assertions: [held], valid: true }),
        );
        component.doReprocess();
        expect(component.getAssertions()).toEqual([held]);
        expect(accessAnswers(component.getAssertions())).toBe(true);
        component.destroy();
        target.remove();
    });

    it('preserves chosen parse provenance after settlement and on the next pass', async () => {
        const chosen: Assertion = {
            conceptId: 'c1',
            categoryId: 'cat1',
            source: 'parse',
            confidence: 'certain',
        };
        const chosenEngine = createMockEngine();
        vi.mocked(chosenEngine.process).mockImplementation(() => ({
            assertions: [
                {
                    ...chosen,
                    source: 'rule',
                    sourceRule: 'settlement',
                    metadata: { settled: true },
                },
            ],
            rendered: 'C1',
            valid: true,
            inputWasValid: true,
            errors: [],
            warnings: [],
            appliedFixes: [],
            proposedFixes: [],
            renders: {},
            notices: [],
            assessment: {
                emitted: [],
                omitted: [],
                collapsed: [],
                conflicts: [],
                unrepresentable: [],
            },
        }));
        const target = document.createElement('div');
        document.body.append(target);
        const chosenComponent = new TestComponent();
        await chosenComponent.init(target, toCtx(chosenEngine));
        chosenComponent.setAssertions([chosen]);
        const expected = { ...chosen, metadata: { settled: true } };
        expect(chosenComponent.getAssertions()[0]).toEqual(expected);
        chosenComponent.doReprocess();
        expect(chosenEngine.process).toHaveBeenLastCalledWith(
            '',
            expect.objectContaining({
                assertions: [expected],
            }),
        );
        chosenComponent.destroy();
        target.remove();
    });

    it.each(['user', 'parse'])(
        'keeps canonical %s values chosen on the next pass',
        async (source) => {
            const chosen: Assertion = {
                conceptId: 'c2',
                categoryId: 'cat2',
                value: 'compact',
                source,
                confidence: 'certain',
            };
            const canonical: Assertion = {
                ...chosen,
                value: 'canonical',
            };
            const chosenEngine = createMockEngine();
            vi.mocked(chosenEngine.process).mockReturnValue(
                mockProcessResult({
                    assertions: [canonical],
                    rendered: 'canonical',
                }),
            );
            const target = document.createElement('div');
            document.body.append(target);
            const valued = new TestComponent();
            await valued.init(target, toCtx(chosenEngine));
            valued.setAssertions([chosen]);
            expect(valued.getAssertions()).toEqual([canonical]);
            valued.doReprocess();
            expect(chosenEngine.process).toHaveBeenLastCalledWith(
                '',
                expect.objectContaining({ assertions: [canonical] }),
            );
            valued.destroy();
            target.remove();
        },
    );

    it.each(['infer', 'repair', 'default', 'context'])(
        'does not promote unmatched %s output to a user choice',
        async (source) => {
            const chosen: Assertion = {
                conceptId: 'c2',
                categoryId: 'cat2',
                value: 'alpha',
                source: 'user',
                confidence: 'certain',
            };
            const derived: Assertion = {
                ...chosen,
                value: 'beta',
                source,
                sourceRule: 'derived-value',
            };
            const derivedEngine = createMockEngine();
            vi.mocked(derivedEngine.process).mockReturnValue(
                mockProcessResult({
                    assertions: [chosen, derived],
                    rendered: 'alpha beta',
                }),
            );
            const target = document.createElement('div');
            document.body.append(target);
            const valued = new TestComponent();
            await valued.init(target, toCtx(derivedEngine));
            valued.setAssertions([chosen]);
            expect(valued.getAssertions()[1]).toEqual({
                ...derived,
                confidence:
                    source === 'default' || source === 'whole'
                        ? 'certain'
                        : 'inferred',
            });
            valued.doReprocess();
            expect(derivedEngine.process).toHaveBeenLastCalledWith(
                '',
                expect.objectContaining({ assertions: [chosen] }),
            );
            valued.destroy();
            target.remove();
        },
    );

    it('does not claim an inferred value was authored because another value was', async () => {
        const valuedEngine = createMockEngine();
        (valuedEngine.process as ReturnType<typeof vi.fn>).mockImplementation(
            (_input: string, opts?: { assertions?: Assertion[] }) => {
                const author = opts?.assertions?.[0];
                return {
                    assertions: [
                        author,
                        {
                            ...author,
                            value: 'beta',
                            source: 'rule',
                            sourceRule: 'infer-beta',
                        },
                    ],
                    rendered: 'C2 alpha/C2 beta',
                    valid: true,
                };
            },
        );
        const valued = new TestComponent();
        const target = document.createElement('div');
        document.body.appendChild(target);
        await valued.init(target, toCtx(valuedEngine));
        valued.setAssertions([
            {
                conceptId: 'c2',
                categoryId: 'cat2',
                value: 'alpha',
                source: 'user',
                confidence: 'certain',
            },
        ]);
        expect(
            valued.getAssertions().map(({ value, source }) => [value, source]),
        ).toEqual([
            ['alpha', 'user'],
            ['beta', 'rule'],
        ]);
        valued.destroy();
        target.remove();
    });

    it('reprocess pinned to the scheme DEFAULT scope renders through the engine, not the conceptId join', async () => {
        // A component pinned to the scheme's default (whole-marking) scope IS the
        // whole marking, not an alternate-scope capture facet, so it must render
        // through the engine. Taking the alternate-scope shortcut here wrote the
        // conceptId join ("c1, c2") as both the committed value and the chip
        // position-search haystack, so the self-tag sidebar badge read that raw
        // join while chips whose whole-format label was absent from it were
        // suppressed (the post-Tab missing-chip repaint). Only genuine alternate
        // scopes (scope !== defaultScope) need that same engine call with their
        // own surface so the engine applies the scope's rules.
        const wholeEngine = createMockEngine();
        (wholeEngine as any).getSchemeMeta = () => ({
            id: 'test',
            version: '1.0',
            name: 'Test',
            defaultOutputFormat: 'default',
            defaultScope: 'whole',
            formats: [],
            scopes: [],
        });
        (wholeEngine as any).process = vi.fn((_input: string, opts?: any) => ({
            assertions: opts?.assertions ?? [],
            // A whole distinct from the conceptId join, so a shortcut and a real
            // engine render are unambiguously distinguishable.
            rendered: 'WHOLE//BANNER',
            valid: true,
        }));

        const wholeComponent = new TestComponent();
        const wholeContainer = document.createElement('div');
        document.body.appendChild(wholeContainer);
        await wholeComponent.init(wholeContainer, toCtx(wholeEngine), {
            scope: 'whole',
        });

        wholeComponent.doAddAssertion('c1', 'cat1');
        expect((wholeEngine as any).process).toHaveBeenCalled();
        expect(wholeComponent.getRendered()).toBe('WHOLE//BANNER');

        wholeComponent.destroy();
        wholeContainer.remove();
    });

    it('reprocess with empty assertions clears rendered', () => {
        component.setAssertions([]);
        expect(component.getRendered()).toBe('');
    });

    it('retains fixes for the corrected value but clears them when it is replaced', async () => {
        const fix = {
            kind: 'rule',
            ruleId: 'typed-rule',
            action: 'add',
            adds: [{ conceptId: 'x', categoryId: 'cat2' }],
            message: 'Added X',
        };
        const engineFn = engine.process as ReturnType<typeof vi.fn>;
        engineFn.mockReturnValue({
            assertions: [],
            rendered: 'corrected',
            valid: true,
            recognition: { status: 'complete' },
            appliedFixes: [fix],
            notices: [],
        });
        await component.setValue('typed');
        expect(component.getAppliedFixes()).toEqual([fix]);
        engineFn.mockReturnValue({
            assertions: [],
            rendered: 'corrected',
            valid: true,
            recognition: { status: 'complete' },
            appliedFixes: [],
            notices: [],
        });
        await component.setValue('corrected');
        expect(component.getAppliedFixes()).toEqual([fix]);
        engineFn.mockReturnValue({
            assertions: [],
            rendered: 'different marking',
            valid: true,
            recognition: { status: 'complete' },
            appliedFixes: [],
            notices: [],
        });
        await component.setValue('different marking');
        expect(component.getAppliedFixes()).toEqual([]);
        await component.setValue('');
        expect(component.getAppliedFixes()).toEqual([]);
    });

    describe('an edit that drops a stated concept', () => {
        const fixA = {
            kind: 'rule',
            ruleId: 'rule-a',
            action: 'add' as const,
            adds: [{ conceptId: 'x', categoryId: 'cat2' }],
            message: 'Added X',
        };
        const fixB = {
            kind: 'rule',
            ruleId: 'rule-b',
            action: 'add' as const,
            adds: [{ conceptId: 'y', categoryId: 'cat2' }],
            message: 'Added Y',
        };

        /** The engine applies these fixes to whatever it is asked to read. */
        function applying(...fixes: (typeof fixA)[]): void {
            (engine.process as ReturnType<typeof vi.fn>).mockImplementation(
                (_input: string, opts?: any) => ({
                    assertions: opts?.assertions ?? [],
                    rendered: 'test',
                    valid: true,
                    appliedFixes: fixes,
                    notices: [],
                }),
            );
        }

        beforeEach(() => {
            applying(fixA, fixB);
            component.doAddAssertion('c1', 'cat1');
            component.doAddAssertion('c2', 'cat2');
            expect(component.getAppliedFixes()).toEqual([fixA, fixB]);
        });

        it('a removal starts the fix record over, and the re-check records what still applies', () => {
            applying(fixB);
            component.doRemoveAssertion('c2', 'cat2');
            expect(component.getAppliedFixes()).toEqual([fixB]);
        });

        it('removing a concept the field does not state keeps the record', () => {
            applying();
            component.doRemoveAssertion('c3', 'cat2');
            expect(component.getAppliedFixes()).toEqual([fixA, fixB]);
        });

        it('a pressed fix that drops a stated concept starts the record over', () => {
            applying(fixB);
            component.doApplyRuleFix({
                resolves: ['remove-c2'],
                message: 'Remove C2',
                rendered: 'C1',
                keeps: [{ conceptId: 'c1', categoryId: 'cat1' }],
                adds: [],
                removes: [{ conceptId: 'c2', categoryId: 'cat2' }],
            });
            expect(component.getAppliedFixes()).toEqual([fixB]);
        });

        it('a pressed fix that only adds keeps the record', () => {
            applying();
            component.doApplyRuleFix({
                resolves: ['need-c3'],
                message: 'Add C3',
                rendered: 'C1/C2/C3',
                keeps: [
                    { conceptId: 'c1', categoryId: 'cat1' },
                    { conceptId: 'c2', categoryId: 'cat2' },
                ],
                adds: [{ conceptId: 'c3', categoryId: 'cat2' }],
                removes: [],
            });
            expect(component.getAppliedFixes()).toEqual([fixA, fixB]);
        });
    });

    it('a full-marking rule fix retains values on every kept assertion', () => {
        component.setAssertions([
            {
                conceptId: 'c1',
                categoryId: 'cat1',
                confidence: 'certain',
                source: 'user',
            },
            {
                conceptId: 'c2',
                categoryId: 'cat2',
                value: 'Analyst One',
                confidence: 'certain',
                source: 'user',
            },
            {
                conceptId: 'c2',
                categoryId: 'cat2',
                value: 'Analyst Two',
                confidence: 'certain',
                source: 'user',
            },
        ]);
        component.doApplyRuleFix({
            resolves: ['replace-c1'],
            message: 'Replace C1 with C3.',
            rendered: 'C3/C2',
            keeps: ['Analyst One', 'Analyst Two'].map((value) => ({
                conceptId: 'c2',
                categoryId: 'cat2',
                value,
            })),
            adds: [{ conceptId: 'c3', categoryId: 'cat2' }],
            removes: [{ conceptId: 'c1', categoryId: 'cat1' }],
        });
        expect(
            component
                .getAssertions()
                .filter((assertion) => assertion.conceptId === 'c2')
                .map((assertion) => assertion.value),
        ).toEqual(['Analyst One', 'Analyst Two']);
        expect(
            component
                .getAssertions()
                .some((assertion) => assertion.conceptId === 'c1'),
        ).toBe(false);
    });

    it('getAppliedFixes returns empty array when the engine applied nothing', () => {
        expect(component.getAppliedFixes()).toEqual([]);
    });

    it('getAppliedFixes records each change the engine applied, once', () => {
        const engineFn = engine.process as ReturnType<typeof vi.fn>;
        const added = (conceptId: string) => ({
            kind: 'rule',
            ruleId: 'rule-1',
            action: 'add',
            adds: [{ conceptId, categoryId: 'cat2' }],
            message: `Added ${conceptId} because of rule 1`,
        });
        engineFn.mockImplementation((_input: string, opts?: any) => ({
            assertions: opts?.assertions ?? [],
            rendered: 'test',
            valid: true,
            appliedFixes: [added('x'), added('y'), added('x')],
            notices: [],
        }));
        component.doAddAssertion('c1', 'cat1');
        // One rule that added two concepts made two changes; the same change
        // reported again is still one.
        expect(component.getAppliedFixes().map((f) => f.message)).toEqual([
            'Added x because of rule 1',
            'Added y because of rule 1',
        ]);
    });

    it('applied fixes persist across a later no-fix reprocess and clear when emptied', () => {
        const engineFn = engine.process as ReturnType<typeof vi.fn>;
        engineFn.mockImplementation((_input: string, opts?: any) => ({
            assertions: opts?.assertions ?? [],
            rendered: 'test',
            valid: true,
            appliedFixes: [
                {
                    kind: 'rule',
                    ruleId: 'rule-1',
                    action: 'add',
                    adds: [{ conceptId: 'x', categoryId: 'cat2' }],
                    message: 'Added X',
                },
            ],
            notices: [],
        }));
        component.doAddAssertion('c1', 'cat1');
        expect(component.getAppliedFixes()).toHaveLength(1);

        // Later reprocess with no fixes: the state persists (the mark
        // communicates state, not last-call activity).
        engineFn.mockImplementation((_input: string, opts?: any) => ({
            assertions: opts?.assertions ?? [],
            rendered: 'test2',
            valid: true,
            appliedFixes: [],
            notices: [],
        }));
        component.doAddAssertion('c2', 'cat1');
        expect(component.getAppliedFixes()).toHaveLength(1);

        // Emptying the field returns it to the starless enhanced state.
        component.setAssertions([]);
        expect(component.getAppliedFixes()).toEqual([]);
    });

    it('asks for the opening choices without a draft', async () => {
        const suggestions = await component.composerChoices();
        expect(engine.suggest).toHaveBeenCalledWith([], expect.any(Object));
        expect(suggestions.map((s) => s.conceptId)).toEqual(['c1', 'c2']);
    });

    it('asks for replacements with the live facts and offers additive choices beside settled inferences', async () => {
        const chosen = mockAssertion({ categoryId: 'cat2', conceptId: 'c2' });
        const inferred = mockAssertion({
            categoryId: 'cat1',
            conceptId: 'c1',
            confidence: 'inferred',
        });
        vi.mocked(engine.process).mockReturnValueOnce(
            mockProcessResult({
                assertions: [chosen, inferred],
                suggestionsFor: { cat1: { suggestions: [], warnings: [] } },
            }),
        );
        const suggestions = await component.composerChoices([chosen]);
        expect(engine.process).toHaveBeenCalledWith(
            '',
            expect.objectContaining({
                assertions: [chosen],
                suggestFor: ['cat1'],
            }),
        );
        expect(engine.suggest).toHaveBeenCalledWith(
            [chosen, inferred],
            expect.any(Object),
        );
        expect(suggestions.map((s) => s.conceptId)).toEqual(['c2']);
    });

    it('fuzzyMatch returns 100 for exact match', () => {
        expect(component.doFuzzyMatch('hello', 'hello')).toBe(100);
    });

    it('fuzzyMatch returns 90 for prefix match', () => {
        expect(component.doFuzzyMatch('hel', 'hello')).toBe(90);
    });

    it('fuzzyMatch returns 70 for substring match', () => {
        expect(component.doFuzzyMatch('llo', 'hello')).toBe(70);
    });

    it('fuzzyMatch returns 0 for no match', () => {
        expect(component.doFuzzyMatch('xyz', 'hello')).toBe(0);
    });

    it('fuzzyMatch returns 1 for empty query', () => {
        expect(component.doFuzzyMatch('', 'hello')).toBe(1);
    });

    it('fuzzyMatch accepts a tight subsequence below the substring level', () => {
        // "schl" -> "SCHOOL": dropped letters, but the matched run stays close to
        // the query length, so it is a real abbreviation match.
        const score = component.doFuzzyMatch('schl', 'SCHOOL');
        expect(score).toBeGreaterThan(0);
        expect(score).toBeLessThan(70);
    });

    it('fuzzyMatch rejects a scattered subsequence spread across a long label', () => {
        // The confirmed defect: "arch" matched "Makeup Day Reschedule" by scattering
        // its letters, flooding the list with noise. The span bound drops it.
        expect(component.doFuzzyMatch('arch', 'Makeup Day Reschedule')).toBe(0);
    });

    it('fuzzyMatch ranks a substring hit above a subsequence hit', () => {
        const substring = component.doFuzzyMatch('read', 'READING');
        const subsequence = component.doFuzzyMatch('schl', 'SCHOOL');
        expect(substring).toBeGreaterThan(subsequence);
    });

    it('darken reduces color brightness', () => {
        const result = component.doDarken('#ffffff', 0.5);
        expect(result).toBe('#808080');
    });

    it('disambiguateSuggestions appends parent label for duplicates', () => {
        const suggestions: ConceptSuggestion[] = [
            {
                kind: 'concept' as const,
                conceptId: 'c2',
                categoryId: 'cat2',
                label: 'Same',
                name: 'C2',
                group: 'Group',
                selected: false,
            },
            {
                kind: 'concept' as const,
                conceptId: 'c3',
                categoryId: 'cat2',
                label: 'Same',
                name: 'C3',
                group: 'Group',
                selected: false,
            },
        ] as ConceptSuggestion[];

        const result = component.doDisambiguateSuggestions(suggestions);
        // c2 has parent c1, so it should get disambiguated
        expect(result[0].label).toBe('Same (C1)');
        // c3 has no parents, so it keeps original label
        expect(result[1].label).toBe('Same');
    });

    it('looks up duplicate suggestion parents in one concept pass', () => {
        const concepts = engine.getScheme().concepts;
        const find = vi.spyOn(concepts, 'find');
        const suggestions = Array.from({ length: 128 }, (_, index) => ({
            kind: 'concept' as const,
            conceptId: index % 2 === 0 ? 'c2' : 'c3',
            categoryId: 'cat2',
            label: 'Same',
            name: 'Same',
            group: 'Group',
            selected: false,
        })) as ConceptSuggestion[];

        const result = component.doDisambiguateSuggestions(suggestions);

        expect(result).toHaveLength(128);
        expect(result[0].label).toBe('Same (C1)');
        expect(result[1].label).toBe('Same');
        expect(find.mock.calls.length).toBeLessThan(4);
    });

    it('keeps distinct group and label pairs separate when they contain delimiters', () => {
        const suggestions = [
            {
                kind: 'concept' as const,
                conceptId: 'c2',
                categoryId: 'cat2',
                group: 'A::B',
                label: 'C',
                name: 'C2',
                selected: false,
            },
            {
                kind: 'concept' as const,
                conceptId: 'c3',
                categoryId: 'cat2',
                group: 'A',
                label: 'B::C',
                name: 'C3',
                selected: false,
            },
        ] as ConceptSuggestion[];

        expect(
            component
                .doDisambiguateSuggestions(suggestions)
                .map((s) => s.label),
        ).toEqual(['C', 'B::C']);
    });

    it.each([
        ['tooltip', 'Configured label'],
        ['missing', 'Concept One'],
    ])(
        'honors native hint view %s with name fallback and accessible definitions',
        async (view, name) => {
            component.destroy();
            const concept = engine.getScheme().concepts[0]!;
            concept.views.tooltip = 'Configured label';
            concept.definition = 'Canonical definition';
            component = new TestComponent();
            await component.init(container, toCtx(engine), {
                tooltipConceptProperty: view,
            });
            const element = document.createElement('span');
            component.doNativeHint(element, 'c1', 'Included by parent');
            expect(element.title).toBe(
                `Category 1: ${name}\nCanonical definition\nIncluded by parent`,
            );
            expect(element.getAttribute('aria-description')).toBe(
                `Category 1: ${name}. Canonical definition. Included by parent.`,
            );
            expect(component.doSimpleDescription('c1')).toBe(
                `Category 1: ${name}\nCanonical definition`,
            );
            concept.textInput = { label: 'Value', required: false };
            concept.views.tooltip = 'For {value}';
            expect(component.doSimpleDescription('c1')).toBe(
                'Category 1: Concept One\nCanonical definition',
            );
        },
    );

    it('keeps native concept hints disabled by the existing tooltip opt-out', async () => {
        component.destroy();
        component = new TestComponent();
        await component.init(container, toCtx(engine), {
            tooltips: false,
            tooltipConceptProperty: 'default',
        });
        const element = document.createElement('span');
        component.doNativeHint(element, 'c1');
        expect(element.title).toBe('');
        expect(element.hasAttribute('aria-description')).toBe(false);
    });

    it('attachConceptTooltip does not throw', () => {
        const el = document.createElement('span');
        container.appendChild(el);
        expect(() =>
            component.doAttachConceptTooltip(el, 'c1', 'cat1'),
        ).not.toThrow();
    });

    it('setAssertions calls reprocess instead of render', () => {
        component.renderCount = 0;
        component.setAssertions([
            {
                conceptId: 'c1',
                categoryId: 'cat1',
                confidence: 'certain',
                source: 'user',
            },
        ]);
        expect(engine.process).toHaveBeenCalled();
    });
});
