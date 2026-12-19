/**
 * Verifies that facet pickers (SingleSelect, CategorySelector,
 * CategoryChecklist, DecisionFlow) hide currently-unallowable concepts based on
 * the store's facet subscription, which runs engine.suggest() once per marking
 * change and pushes per-category results to subscribed components.
 *
 * The first three pickers (SingleSelect, CategorySelector, CategoryChecklist)
 * do not call suggest themselves; they receive allowable options via
 * applyAllowableOptions() called by the store's facet subscription.
 * DecisionFlow requests its own options when the author enters a step.
 *
 * Uses the multi-scope fixture engine, whose rules ask for an audience level
 * once a school is chosen. A requirement never hides a choice: the schools are
 * offered without a level. A picker of one category is asked beside the marking
 * with the scheme's default school, which already owes a level, so its schools
 * carry no note; the flow's own question, asked with no facts, notes on each
 * school that it would also need one.
 */

/** A school's name, as the fixture spells the ones the tests look for. */
const SCHOOL = /OAKWOOD|RIVERSIDE|LINCOLN/;

/** What a school would also need without a level, as its note reads. */
const NEEDS_LEVEL = /^Also needs /;

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { loadMultiScopeRegression } from '../../test-fixtures/load-multi-scope-regression';
import { SingleSelect } from './single-select';
import { CategorySelector } from './category-selector';
import { CategoryChecklist } from './category-checklist';
import { DecisionFlow } from './decision-flow';
import { schemeOnlyContext } from '../../test-fixtures/context-doubles';

const toCtx = (eng: unknown) => schemeOnlyContext(eng as never);
import {
    VanillaEzClassifyStore,
    type EzClassifyStoreEngine,
    type FacetState,
} from '../store/ezclassify-store';
import type { RemoteContextSchemeEngineAdapter } from '@ezclassify/types';
import { demoRuntimeSettled } from '../../../../test-support/demo-runtime';

/**
 * Flush enough microtasks for the store's refreshFacets chain to settle.
 * publishAssertions awaits render + process (~2 ticks), then commit fires
 * refreshFacets (await suggest, ~1 tick). Four rounds covers all paths.
 */
async function flushFacets(): Promise<void> {
    await demoRuntimeSettled();
}

describe('store-driven suggest filtering (facet subscription)', () => {
    let engine: RemoteContextSchemeEngineAdapter;
    let store: VanillaEzClassifyStore;
    let container: HTMLDivElement;

    beforeEach(async () => {
        engine = await loadMultiScopeRegression();
        store = new VanillaEzClassifyStore(
            engine as unknown as EzClassifyStoreEngine,
        );
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        store.destroy();
        container.remove();
    });

    function noLevelAssertions() {
        return [];
    }

    function stateAssessmentStaffAssertions() {
        return [
            {
                conceptId: 'STATE_ASSESSMENT_STAFF',
                categoryId: 'level',
                confidence: 'certain' as const,
                source: 'user' as const,
            },
        ];
    }

    describe('SingleSelect (from_school)', () => {
        it('offers school choices before a level is chosen', async () => {
            const component = new SingleSelect();
            await component.init(container, toCtx(engine), {
                categoryId: 'from_school',
                mode: 'cards',
            });

            const unsub = store.subscribeFacet(
                'doc',
                'from_school',
                (state) => {
                    component.applyAllowableOptions(state.allowableOptions);
                },
            );

            await store.publishAssertions('doc', noLevelAssertions());
            await flushFacets();

            const schools = Array.from(
                container.querySelectorAll('.select-card'),
            ).filter((card) =>
                SCHOOL.test(
                    card.querySelector('.select-card-label')?.textContent ?? '',
                ),
            );
            expect(schools.length).toBeGreaterThan(0);

            unsub();
        });

        it('shows school choices after level becomes STATE_ASSESSMENT_STAFF', async () => {
            const component = new SingleSelect();
            await component.init(container, toCtx(engine), {
                categoryId: 'from_school',
                mode: 'cards',
            });

            const unsub = store.subscribeFacet(
                'doc',
                'from_school',
                (state) => {
                    component.applyAllowableOptions(state.allowableOptions);
                },
            );

            await store.publishAssertions('doc', noLevelAssertions());
            await flushFacets();

            await store.publishAssertions(
                'doc',
                stateAssessmentStaffAssertions(),
            );
            await flushFacets();

            const cardLabels = Array.from(
                container.querySelectorAll('.select-card .select-card-label'),
            ).map((el) => el.textContent);
            expect(
                cardLabels.some(
                    (l) =>
                        l?.includes('OAKWOOD') ||
                        l?.includes('RIVERSIDE') ||
                        l?.includes('LINCOLN'),
                ),
            ).toBe(true);

            unsub();
        });
    });

    describe('CategorySelector (from_school)', () => {
        it('offers school choices before a level is chosen', async () => {
            const component = new CategorySelector();
            await component.init(container, toCtx(engine), {
                categoryId: 'from_school',
            });

            const unsub = store.subscribeFacet(
                'doc',
                'from_school',
                (state) => {
                    component.applyAllowableOptions(state.allowableOptions);
                },
            );

            await store.publishAssertions('doc', noLevelAssertions());
            await flushFacets();

            const schools = Array.from(
                container.querySelectorAll<HTMLElement>(
                    '.category-selector-btn',
                ),
            ).filter((button) =>
                SCHOOL.test(button.firstElementChild?.textContent ?? ''),
            );
            expect(schools.length).toBeGreaterThan(0);
            for (const button of schools)
                expect(button.getAttribute('aria-disabled')).toBeNull();

            unsub();
        });

        it('shows school choices after level becomes STATE_ASSESSMENT_STAFF', async () => {
            const component = new CategorySelector();
            await component.init(container, toCtx(engine), {
                categoryId: 'from_school',
            });

            const unsub = store.subscribeFacet(
                'doc',
                'from_school',
                (state) => {
                    component.applyAllowableOptions(state.allowableOptions);
                },
            );

            await store.publishAssertions(
                'doc',
                stateAssessmentStaffAssertions(),
            );
            await flushFacets();

            const btnLabels = Array.from(
                container.querySelectorAll('.category-selector-btn span'),
            ).map((el) => el.textContent);
            expect(
                btnLabels.some(
                    (l) =>
                        l?.includes('OAKWOOD') ||
                        l?.includes('RIVERSIDE') ||
                        l?.includes('LINCOLN'),
                ),
            ).toBe(true);

            unsub();
        });
    });

    describe('CategoryChecklist (from_school)', () => {
        it('offers school choices before a level is chosen', async () => {
            const component = new CategoryChecklist();
            await component.init(container, toCtx(engine), {
                categoryId: 'from_school',
            } as any);

            const unsub = store.subscribeFacet(
                'doc',
                'from_school',
                (state) => {
                    component.applyAllowableOptions(state.allowableOptions);
                },
            );

            await store.publishAssertions('doc', noLevelAssertions());
            await flushFacets();

            const schools = Array.from(
                container.querySelectorAll('.category-checklist-item'),
            ).filter((item) =>
                SCHOOL.test(
                    item.querySelector('.category-checklist-label')
                        ?.textContent ?? '',
                ),
            );
            expect(schools.length).toBeGreaterThan(0);

            unsub();
        });

        it('shows school choices after level becomes STATE_ASSESSMENT_STAFF', async () => {
            const component = new CategoryChecklist();
            await component.init(container, toCtx(engine), {
                categoryId: 'from_school',
            } as any);

            const unsub = store.subscribeFacet(
                'doc',
                'from_school',
                (state) => {
                    component.applyAllowableOptions(state.allowableOptions);
                },
            );

            await store.publishAssertions(
                'doc',
                stateAssessmentStaffAssertions(),
            );
            await flushFacets();

            const labels = Array.from(
                container.querySelectorAll('.category-checklist-label'),
            ).map((el) => el.textContent);
            expect(
                labels.some(
                    (l) =>
                        l?.includes('OAKWOOD') ||
                        l?.includes('RIVERSIDE') ||
                        l?.includes('LINCOLN'),
                ),
            ).toBe(true);

            unsub();
        });
    });

    describe('single-select facet switchability: own-category exclusion', () => {
        it('from_school with RIVERSIDE selected still offers all other branches', async () => {
            // Regression: the old refreshFacets ran ONE suggest call with the full assertions.
            // For from_school (single-select), passing RIVERSIDE as context would tell the
            // engine the category was "done", so suggest would return only RIVERSIDE and make
            // it impossible to switch. The per-category suggest call excludes that category's
            // own assertions.
            let lastState: FacetState | null = null;
            const unsub = store.subscribeFacet(
                'doc',
                'from_school',
                (state) => {
                    lastState = state;
                },
            );

            await store.publishAssertions('doc', [
                {
                    conceptId: 'STUDENTS',
                    categoryId: 'level',
                    confidence: 'certain' as const,
                    source: 'user' as const,
                },
                {
                    conceptId: 'RIVERSIDE',
                    categoryId: 'from_school',
                    confidence: 'certain' as const,
                    source: 'user' as const,
                },
            ]);
            await flushFacets();

            expect(lastState).not.toBeNull();
            const optionIds =
                lastState!.allowableOptions?.map((s) => s.conceptId) ?? [];
            // Must include the selected branch AND the others (user can switch)
            expect(optionIds).toContain('RIVERSIDE');
            expect(optionIds).toContain('OAKWOOD');
            expect(optionIds).toContain('OUR_SCHOOL');
            expect(optionIds.length).toBeGreaterThan(1);

            unsub();
        });

        it('level with STATE_ASSESSMENT_STAFF selected still offers the other tiers', async () => {
            let lastState: FacetState | null = null;
            const unsub = store.subscribeFacet('doc', 'level', (state) => {
                lastState = state;
            });

            await store.publishAssertions('doc', [
                {
                    conceptId: 'STATE_ASSESSMENT_STAFF',
                    categoryId: 'level',
                    confidence: 'certain' as const,
                    source: 'user' as const,
                },
            ]);
            await flushFacets();

            expect(lastState).not.toBeNull();
            const optionIds =
                lastState!.allowableOptions?.map((s) => s.conceptId) ?? [];
            expect(optionIds).toContain('STATE_ASSESSMENT_STAFF');
            expect(optionIds).toContain('STUDENTS');
            expect(optionIds).toContain('SCHOOL_STAFF');
            expect(optionIds.length).toBeGreaterThan(1);

            unsub();
        });

        it('cross-category requirement hides nothing: from_school offered without a level', async () => {
            // The per-category exclusion keeps what another category owes:
            // from_school is asked without its own facts, and each school
            // still says it would need a level.
            let sectionState: FacetState | null = null;
            const unsub = store.subscribeFacet(
                'doc',
                'from_school',
                (state) => {
                    sectionState = state;
                },
            );

            await store.publishAssertions('doc', noLevelAssertions());
            await flushFacets();

            expect(sectionState).not.toBeNull();
            const schools = (sectionState!.allowableOptions ?? []).filter((s) =>
                ['OAKWOOD', 'HILLTOP', 'LINCOLN'].includes(s.conceptId),
            );
            expect(schools.length).toBeGreaterThan(0);
            for (const school of schools) expect(school.gated).toBeUndefined();

            unsub();
        });
    });

    // DecisionFlow requests its own options when the author enters a step.
    describe('DecisionFlow (from_school step): self-suggest path', () => {
        /**
         * Whether the school step offers a school: an option that can be
         * chosen, read by its name, not one shown only as unavailable.
         */
        const offersSchool = () =>
            Array.from(
                container.querySelectorAll(
                    '.ez-decision-flow__option:not([aria-disabled="true"])',
                ),
            ).some((el) => SCHOOL.test(el.textContent?.toUpperCase() ?? ''));

        it('offers school choices on the school step without a level, each noting it needs one', async () => {
            const component = new DecisionFlow();
            await component.init(container, toCtx(engine), {
                categoryOrder: ['from_school'],
            } as any);
            component.setAssertions(noLevelAssertions());
            container
                .querySelector<HTMLButtonElement>('.ez-decision-flow__option')
                ?.focus();
            await demoRuntimeSettled();

            expect(offersSchool()).toBe(true);
            const notes = Array.from(
                container.querySelectorAll('.ez-decision-flow__option'),
            )
                .filter((el) =>
                    SCHOOL.test(el.textContent?.toUpperCase() ?? ''),
                )
                .map(
                    (el) =>
                        el.querySelector('.ez-choice-button__hint')
                            ?.textContent,
                );
            expect(notes.length).toBeGreaterThan(0);
            for (const note of notes) expect(note).toMatch(NEEDS_LEVEL);
        });

        it('shows school choices on the school step after level becomes STATE_ASSESSMENT_STAFF', async () => {
            const component = new DecisionFlow();
            await component.init(container, toCtx(engine), {
                categoryOrder: ['from_school'],
            } as any);
            component.setAssertions(stateAssessmentStaffAssertions());
            container
                .querySelector<HTMLButtonElement>('.ez-decision-flow__option')
                ?.focus();
            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(offersSchool()).toBe(true);
        });
    });
});
