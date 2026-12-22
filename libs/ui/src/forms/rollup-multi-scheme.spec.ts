/**
 * @vitest-environment jsdom
 *
 * Rollup outputs on a page with several buckets: several Contexts, or one
 * Context holding several schemes. Buckets never merge, and an output holds
 * exactly one of them.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { CheckCoverageResult, ProcessResult } from '@ezclassify/types';
import { updateRollup, type RollupEventDetail } from './rollup';
import type { BucketAggregate, BucketScheme, FormsContext } from './types';
import { bucketKey, bucketParts, type BucketKey } from '../store/store-shared';

vi.mock('./dom', () => ({ showCopiedIndicator: vi.fn() }));

const ATLAS = bucketKey('atlas', '');
const BAY = bucketKey('bay', '');
const TIER_PRIMARY = bucketKey('corporate', '');
const TIER_SECOND = bucketKey('corporate', 'tier');

function state(rendered: string): BucketAggregate {
    return { rendered, assertions: [] };
}

/** One answering engine per bucket, so a test can see which one was asked. */
function engineFor(bucket: BucketKey) {
    return {
        bucket,
        process: vi.fn(
            (input: string, _options?: unknown) =>
                ({
                    valid: true,
                    rendered: input,
                    assertions: [],
                    errors: [],
                    warnings: [],
                }) as unknown as ProcessResult,
        ),
        checkCoverage: vi.fn(
            (_whole: string, _parts: string[]) =>
                ({
                    covered: true,
                    missing: [],
                    missingLabels: [],
                    excess: [],
                    excessLabels: [],
                    rendered: '',
                }) as unknown as CheckCoverageResult,
        ),
    };
}

/** The selector a Context's primary scheme is named by in markup. */
const PRIMARY_NAMES: Record<string, string> = { corporate: 'policy' };

function createCtx(
    space: BucketKey[],
    page: Map<BucketKey, BucketAggregate>,
    overrides: Partial<FormsContext> = {},
): FormsContext & { engines: Map<BucketKey, ReturnType<typeof engineFor>> } {
    const engines = new Map(space.map((b) => [b, engineFor(b)]));
    // A field reads in the bucket its nearest context/scheme attributes name.
    const schemeOf = (el: HTMLElement): BucketScheme => {
        const contextKey =
            el
                .closest('[data-ezclassify-context]')
                ?.getAttribute('data-ezclassify-context') ?? '';
        const selector =
            el
                .closest('[data-ezclassify-scheme]')
                ?.getAttribute('data-ezclassify-scheme') ?? '';
        const bucket = bucketKey(contextKey, selector);
        const engine = engines.get(bucket);
        if (!engine) throw new Error(`no bucket ${contextKey}/${selector}`);
        return {
            bucket,
            adapter: engine,
            process: (input, options) => engine.process(input, options),
            validate: (input) => engine.process(input) as never,
            checkCoverage: (whole, parts) => engine.checkCoverage(whole, parts),
            getSchemeMeta: () =>
                ({ id: 's', version: '1', name: 's' }) as never,
        };
    };
    return {
        engines,
        engine: {} as FormsContext['engine'],
        schemeOf,
        bucketsNamed: (contextKey: string | null, scheme: string | null) =>
            space.filter((key) => {
                const parts = bucketParts(key);
                const named =
                    scheme === PRIMARY_NAMES[parts.contextKey] ? '' : scheme;
                return (
                    (contextKey === null || parts.contextKey === contextKey) &&
                    (named === null || parts.schemeSelector === named)
                );
            }),
        aggregateOf: (id: string | null) => (id === null ? page : new Map()),
        destroyed: false,
        root: document.body,
        fields: [],
        defaultFormat: 'default',
        defaultPartFormat: 'default',
        domObserver: null,
        autocompleters: new Map(),
        lastValidated: new Map(),
        fieldAssertions: new Map(),
        tooltipEl: null,
        settingValue: false,
        colorMap: {},
        initializing: false,
        mountInstanceId: 'instance',
        mounted: new Map(),
        partOfMap: new Map(),
        aggregates: new Map(),
        ...overrides,
    } as FormsContext & {
        engines: Map<BucketKey, ReturnType<typeof engineFor>>;
    };
}

function sink(
    attrs: Record<string, string> = {},
    parent: HTMLElement = document.body,
): HTMLInputElement {
    const el = document.createElement('input');
    el.type = 'hidden';
    el.setAttribute('data-ezclassify-aggregate', '');
    for (const [name, value] of Object.entries(attrs))
        el.setAttribute(`data-ezclassify-${name}`, value);
    parent.appendChild(el);
    return el;
}

describe('forms/rollup: outputs on a page with several buckets', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
    });

    it("fills each sink that names its Context with that Context's rollup", async () => {
        const atlas = sink({ context: 'atlas' });
        const bay = sink({ context: 'bay' });
        const ctx = createCtx(
            [ATLAS, BAY],
            new Map([
                [ATLAS, state('SEALED')],
                [BAY, state('BAY')],
            ]),
        );

        await updateRollup(ctx);

        expect(atlas.value).toBe('SEALED');
        expect(bay.value).toBe('BAY');
    });

    it('refuses a bare sink when several Contexts could fill it', async () => {
        const bare = sink();
        bare.value = 'SEALED';
        const reportHostError = vi.fn();
        const ctx = createCtx(
            [ATLAS, BAY],
            new Map([
                [ATLAS, state('SEALED')],
                [BAY, state('BAY')],
            ]),
            { reportHostError },
        );

        await updateRollup(ctx);

        expect(bare.value).toBe('');
        expect(bare.getAttribute('aria-invalid')).toBe('true');
        expect(reportHostError).toHaveBeenCalledWith(
            expect.objectContaining({
                code: 'aggregate-bucket-ambiguous',
                element: bare,
            }),
        );
    });

    it("reads only the sink's own Context attribute, never an inherited default", async () => {
        const section = document.createElement('section');
        section.setAttribute('data-ezclassify-context', 'atlas');
        document.body.appendChild(section);
        const inside = sink({}, section);
        const reportHostError = vi.fn();
        const ctx = createCtx(
            [ATLAS, BAY],
            new Map([
                [ATLAS, state('SEALED')],
                [BAY, state('BAY')],
            ]),
            { reportHostError },
        );

        await updateRollup(ctx);

        expect(inside.value).toBe('');
        expect(reportHostError.mock.calls[0][0].code).toBe(
            'aggregate-bucket-ambiguous',
        );
    });

    it('needs the scheme selector too when the named Context holds several schemes', async () => {
        const contextOnly = sink({ context: 'corporate' });
        const primary = sink({ context: 'corporate', scheme: 'policy' });
        const second = sink({ context: 'corporate', scheme: 'tier' });
        const schemeOnly = sink({ scheme: 'tier' });
        const ctx = createCtx(
            [TIER_PRIMARY, TIER_SECOND],
            new Map([
                [TIER_PRIMARY, state('INTERNAL')],
                [TIER_SECOND, state('TIER 2')],
            ]),
        );

        await updateRollup(ctx);

        expect(contextOnly.value).toBe('');
        expect(contextOnly.getAttribute('aria-invalid')).toBe('true');
        expect(primary.value).toBe('INTERNAL');
        expect(second.value).toBe('TIER 2');
        expect(schemeOnly.value).toBe('TIER 2');
    });

    it('refuses a sink naming a Context the page does not hold', async () => {
        const unknown = sink({ context: 'unknown' });
        const reportHostError = vi.fn();
        const ctx = createCtx(
            [ATLAS, BAY],
            new Map([[ATLAS, state('SEALED')]]),
            { reportHostError },
        );

        await updateRollup(ctx);

        expect(unknown.value).toBe('');
        expect(reportHostError.mock.calls[0][0].code).toBe(
            'aggregate-bucket-unknown',
        );
    });

    it('fills a sink once its markup names its bucket', async () => {
        const out = sink();
        const reportHostError = vi.fn();
        const ctx = createCtx(
            [ATLAS, BAY],
            new Map([
                [ATLAS, state('SEALED')],
                [BAY, state('BAY')],
            ]),
            { reportHostError },
        );
        await updateRollup(ctx);
        expect(out.getAttribute('aria-invalid')).toBe('true');

        out.setAttribute('data-ezclassify-context', 'bay');
        await updateRollup(ctx);

        expect(out.value).toBe('BAY');
        expect(out.hasAttribute('aria-invalid')).toBe(false);
        expect(reportHostError).toHaveBeenCalledTimes(1);
    });

    it('announces every bucket of a level, keeping one scheme under two Contexts apart', async () => {
        const atlasA = bucketKey('agency', '');
        const atlasB = bucketKey('program', '');
        const ctx = createCtx(
            [atlasA, atlasB],
            new Map([
                [atlasA, state('SEALED')],
                [atlasB, state('SEALED//NOPOST')],
            ]),
        );
        const events: RollupEventDetail[] = [];
        document.body.addEventListener('ezclassify:rollup', (e) =>
            events.push((e as CustomEvent<RollupEventDetail>).detail),
        );

        await updateRollup(ctx);

        expect(
            events[0].buckets.map(({ context, scheme, rendered }) => ({
                context,
                scheme,
                rendered,
            })),
        ).toEqual([
            { context: 'agency', scheme: null, rendered: 'SEALED' },
            { context: 'program', scheme: null, rendered: 'SEALED//NOPOST' },
        ]);
    });
});

describe('forms/rollup: a whole and its parts read in one bucket', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
    });

    it('checks a whole only against parts read in its bucket, by its own Context', async () => {
        const atlasSection = document.createElement('section');
        atlasSection.setAttribute('data-ezclassify-context', 'atlas');
        const baySection = document.createElement('section');
        baySection.setAttribute('data-ezclassify-context', 'bay');
        document.body.append(atlasSection, baySection);

        const whole = document.createElement('input');
        whole.id = 'memo';
        whole.value = 'SEALED';
        atlasSection.appendChild(whole);
        const samePart = document.createElement('input');
        samePart.value = 'CONFIDENTIAL';
        atlasSection.appendChild(samePart);
        const otherPart = document.createElement('input');
        otherPart.value = 'BAY';
        baySection.appendChild(otherPart);

        const ctx = createCtx([ATLAS, BAY], new Map(), {
            fields: [whole, samePart, otherPart],
            partOfMap: new Map([
                [samePart, 'memo'],
                [otherPart, 'memo'],
            ]),
        });

        await updateRollup(ctx);

        const atlas = ctx.engines.get(ATLAS)!;
        const bay = ctx.engines.get(BAY)!;
        expect(atlas.checkCoverage).toHaveBeenCalledWith('SEALED', [
            'CONFIDENTIAL',
        ]);
        expect(atlas.process).not.toHaveBeenCalledWith(
            'BAY',
            expect.anything(),
        );
        expect(bay.process).not.toHaveBeenCalled();
        expect(bay.checkCoverage).not.toHaveBeenCalled();
    });
});
