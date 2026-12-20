/**
 * Tests for the Guidebook component.
 *
 * Covers basic rendering against a Context-bound guide and the
 * reference-surface vocabulary resolver: a guide with no `vocabulary` block
 * renders today's generic chrome byte-identically, while a guide that renames
 * its Guidebook is reflected in the panel's accessible name.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { openContext } from '../../test-fixtures/context-doubles';
import type {
    GuideEngineAdapter,
    GuideStructuralView,
    RemoteGuideEngineAdapter,
} from '@ezclassify/types';
import { Guidebook } from './guidebook';
import { resetLocale, setLocale } from '../i18n';
import {
    connectDemoContext,
    demoRuntimeSettled,
} from '../../../../test-support/demo-runtime';

describe('Guidebook', () => {
    let container: HTMLDivElement;
    let guidebook: Guidebook;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
        guidebook = new Guidebook();
    });

    it('renders a region with rule entries from the loaded guide', async () => {
        const ctx = openContext(
            await connectDemoContext({ contextId: 'cedar-valley' }),
        );
        await guidebook.init(container, ctx);
        await demoRuntimeSettled();

        const region = container.querySelector('[role="region"]');
        expect(region).toBeTruthy();
        const entries = container.querySelectorAll('.ez-guidebook__entry');
        expect(entries.length).toBeGreaterThan(0);
    });

    it("announces a search result with the locale's noun for rules", async () => {
        setLocale({
            'noun.rule.one': 'règle',
            'noun.rule.other': 'règles',
            'search.matchCount.other': '{count} {items} trouvées',
        });
        try {
            const ctx = openContext(
                await connectDemoContext({ contextId: 'cedar-valley' }),
            );
            await guidebook.init(container, ctx);
            await demoRuntimeSettled();
            const search = container.querySelector<HTMLInputElement>(
                '.ez-guidebook__search-input',
            )!;
            search.value = 'a';
            search.dispatchEvent(new Event('input', { bubbles: true }));
            await vi.waitFor(() =>
                expect(
                    [...document.querySelectorAll('[aria-live]')].some((el) =>
                        /^\d+ règles trouvées$/.test(el.textContent ?? ''),
                    ),
                ).toBe(true),
            );
        } finally {
            resetLocale();
        }
    });

    it('tags a rule with its matcher labels and finds it by one', async () => {
        const ctx = openContext(
            await connectDemoContext({ contextId: 'cedar-valley' }),
        );
        const local = ctx.guide!;
        const views = (await Promise.resolve(
            local.buildGuideViews(),
        )) as GuideStructuralView[];
        const [first] = views[0].categories[0].items;
        const labelled = views.map((view) => ({
            ...view,
            categories: view.categories.map((category) => ({
                ...category,
                items: category.items.map((item) =>
                    item.rule.ruleId === first.rule.ruleId
                        ? { ...item, matcherLabels: ['Grid reference'] }
                        : item,
                ),
            })),
        }));
        const guide = Object.create(local) as typeof ctx.guide &
            GuideEngineAdapter;
        guide.buildGuideViews = () => labelled;
        ctx.guide = guide;
        await guidebook.init(container, ctx);
        await demoRuntimeSettled();

        const entry = container.querySelector<HTMLElement>(
            `.ez-guidebook__entry[data-item-id="${first.rule.ruleId}"]`,
        )!;
        expect(
            [...entry.querySelectorAll('.ez-guidebook__matcher')].map(
                (tag) => tag.textContent,
            ),
        ).toEqual(['Grid reference']);

        const search = container.querySelector<HTMLInputElement>(
            '.ez-guidebook__search-input',
        )!;
        search.value = 'grid ref';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        await vi.waitFor(() =>
            expect(
                [
                    ...container.querySelectorAll<HTMLElement>(
                        '.ez-guidebook__entry',
                    ),
                ]
                    .filter(
                        (el) =>
                            !el.classList.contains(
                                'ez-guidebook__entry--hidden',
                            ),
                    )
                    .map((el) => el.dataset.itemId),
            ).toEqual([first.rule.ruleId]),
        );
    });

    describe('reference-surface vocabulary', () => {
        it('keeps the generic aria-label when the guide declares no vocabulary (byte-identical default)', async () => {
            const ctx = openContext(
                await connectDemoContext({ contextId: 'cedar-valley' }),
            );
            await guidebook.init(container, ctx);
            await demoRuntimeSettled();

            const region = container.querySelector('[role="region"]');
            expect(region!.getAttribute('aria-label')).toBe('guide reference');
            const search = container.querySelector(
                '.ez-guidebook__search-input',
            );
            expect(search!.getAttribute('aria-label')).toBe(
                'Search guides rules',
            );
        });

        it('uses the generic Guidebook noun when the guide declares no reference vocabulary', async () => {
            const ctx = openContext(
                await connectDemoContext({
                    contextId: 'cedar-valley-protection',
                }),
            );
            await guidebook.init(container, ctx);
            await demoRuntimeSettled();

            const region = container.querySelector('[role="region"]');
            expect(region!.getAttribute('aria-label')).toBe('guide reference');
            // Regression: the search input must use the same resolved noun as
            // the region, not the generic "guides rules" chrome. Both surfaces
            // are read by a screen-reader user in the same pass; the renamed
            // artifact's word has to hold across the whole component.
            const search = container.querySelector(
                '.ez-guidebook__search-input',
            );
            expect(search!.getAttribute('aria-label')).toBe(
                'Search guides rules',
            );
        });

        it("prefers the guide engine's own getGuideMeta().referenceSurfaceLabel over re-deriving from the view's raw vocabulary map", async () => {
            const ctx = openContext(
                await connectDemoContext({ contextId: 'cedar-valley' }),
            );
            const guideEngine = ctx.guide!;
            // Stub getGuideMeta to report a renamed surface even though the
            // underlying vocabulary the structural view carries declares none.
            // If Guidebook re-derives the label from the view instead of
            // consulting the engine's canonical field, this override is
            // silently ignored and the test fails.
            const originalGetGuideMeta =
                guideEngine.getGuideMeta.bind(guideEngine);
            guideEngine.getGuideMeta = ((guideId?: string) => {
                const meta = originalGetGuideMeta(guideId);
                return meta
                    ? {
                          ...meta,
                          referenceSurfaceLabel: {
                              singular: 'Stubbed Guide Meta',
                              plural: 'Stubbed Guide Metas',
                          },
                      }
                    : meta;
            }) as typeof guideEngine.getGuideMeta;

            await guidebook.init(container, ctx);
            await demoRuntimeSettled();

            const region = container.querySelector('[role="region"]');
            expect(region!.getAttribute('aria-label')).toBe(
                'Stubbed Guide Meta',
            );
        });
    });

    describe('against a guide engine that answers asynchronously', () => {
        /**
         * Wrap a real guide engine in the remote narrowing of the adapter
         * contract: `RemoteGuideEngineAdapter.buildGuideViews()` returns a
         * promise. Every other guide mock in this file is the local narrowing,
         * which never exercises a second turn of the loop.
         *
         * `release` hands the test the resolution moment, so it can assert what
         * the panel looks like before the views arrive as well as after.
         */
        function remoteGuide(local: GuideEngineAdapter): {
            guide: RemoteGuideEngineAdapter;
            release: () => void;
            fail: (error: Error) => void;
        } {
            let release!: () => void;
            let fail!: (error: Error) => void;
            const views = new Promise<GuideStructuralView[]>(
                (resolve, reject) => {
                    release = () =>
                        resolve(
                            local.buildGuideViews() as GuideStructuralView[],
                        );
                    fail = reject;
                },
            );
            const guide = Object.create(local) as RemoteGuideEngineAdapter;
            guide.buildGuideViews = () => views;
            return { guide, release, fail };
        }

        it('renders the rule entries once the views resolve', async () => {
            const ctx = openContext(
                await connectDemoContext({ contextId: 'cedar-valley' }),
            );
            const { guide, release } = remoteGuide(ctx.guide!);
            ctx.guide = guide as unknown as typeof ctx.guide;

            await guidebook.init(container, ctx);
            await demoRuntimeSettled();
            expect(container.querySelector('.ez-guidebook__entry')).toBeNull();

            release();
            await vi.waitFor(() =>
                expect(
                    container.querySelectorAll('.ez-guidebook__entry').length,
                ).toBeGreaterThan(0),
            );
            expect(
                container
                    .querySelector('[role="region"]')!
                    .getAttribute('aria-label'),
            ).toBe('guide reference');
        });

        it('paints an unavailable state when the views cannot be read', async () => {
            const consoleError = vi
                .spyOn(console, 'error')
                .mockImplementation(() => {});
            const ctx = openContext(
                await connectDemoContext({ contextId: 'cedar-valley' }),
            );
            const { guide, fail } = remoteGuide(ctx.guide!);
            ctx.guide = guide as unknown as typeof ctx.guide;

            await guidebook.init(container, ctx);
            await demoRuntimeSettled();
            fail(new Error('guide fetch failed'));

            const failed = await vi.waitFor(() => {
                const el = container.querySelector<HTMLElement>(
                    '.ez-guidebook__error',
                );
                expect(el).not.toBeNull();
                return el!;
            });
            // A reference panel that renders blank on a failed fetch reads as
            // "this guide has no rules", which is the opposite of what is
            // known. Same distinction AccessHandbook draws.
            expect(failed.getAttribute('role')).toBe('alert');
            expect(failed.textContent).toContain('unavailable');
            expect(consoleError).toHaveBeenCalled();
            consoleError.mockRestore();
        });

        it('does not resurrect a panel destroyed while the views were in flight', async () => {
            const ctx = openContext(
                await connectDemoContext({ contextId: 'cedar-valley' }),
            );
            const { guide, release } = remoteGuide(ctx.guide!);
            ctx.guide = guide as unknown as typeof ctx.guide;

            await guidebook.init(container, ctx);
            await demoRuntimeSettled();
            guidebook.destroy();
            release();
            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(container.innerHTML).toBe('');
        });
    });

    describe('overall marking', () => {
        function view(id: string, marking?: string): GuideStructuralView {
            return {
                id,
                name: `Guide ${id}`,
                description: '',
                categories: [],
                uncategorized: [],
                ...(marking ? { marking } : {}),
            };
        }

        function shownMarking(guideId: string): Element | null {
            return container.querySelector(
                `[data-guide-id="${guideId}"] .ez-guidebook__guide-marking`,
            );
        }

        it('leads a lone guide with its document marking', async () => {
            await guidebook.init(
                container,
                openContext(
                    await connectDemoContext({ contextId: 'cedar-valley' }),
                ),
                {
                    guides: view('a', '(U) NOTIONAL//TEST'),
                },
            );
            await demoRuntimeSettled();

            const section = container.querySelector('[data-guide-id="a"]')!;
            expect(section.firstElementChild).toBe(shownMarking('a'));
            expect(shownMarking('a')!.textContent).toBe(
                'Overall marking: (U) NOTIONAL//TEST',
            );
        });

        it("names the document marking in the page's locale", async () => {
            setLocale({ 'aria.overallMarkingPrefix': 'Marquage global : ' });
            try {
                await guidebook.init(
                    container,
                    openContext(
                        await connectDemoContext({ contextId: 'cedar-valley' }),
                    ),
                    { guides: view('a', '(U) NOTIONAL//TEST') },
                );
                await demoRuntimeSettled();
                expect(shownMarking('a')!.textContent).toBe(
                    'Marquage global : (U) NOTIONAL//TEST',
                );
            } finally {
                resetLocale();
            }
        });

        it('keeps each guide marking visible while its guide is collapsed', async () => {
            await guidebook.init(
                container,
                openContext(
                    await connectDemoContext({ contextId: 'cedar-valley' }),
                ),
                {
                    guides: [view('a'), view('b', '(U) NOTIONAL//B')],
                },
            );
            await demoRuntimeSettled();

            const body = container.querySelector(
                '[data-guide-id="b"] .ez-guidebook__guide-body',
            )!;
            expect(
                body.classList.contains('ez-guidebook__guide-body--collapsed'),
            ).toBe(true);
            expect(body.contains(shownMarking('b'))).toBe(false);
            expect(shownMarking('b')!.textContent).toBe(
                'Overall marking: (U) NOTIONAL//B',
            );
            expect(shownMarking('a')).toBeNull();
        });
    });
});
