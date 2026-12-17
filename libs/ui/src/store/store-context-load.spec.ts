/**
 * A store built over a remote Context that nothing has loaded yet, the way a
 * framework root builds one (`contextStoreBuckets`) and the way a page builds
 * one over a Context it also hands to `EzClassifyUI`. The store loads the
 * Context itself: what it reads before the load settles, what a publish, a
 * seed, a facet and a requested output do meanwhile, and what happens when the
 * composition moves or a load fails.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextAdapter } from '@ezclassify/types';
import { VanillaEzClassifyStore } from './ezclassify-store';
import { isAggregatePending } from './base-ezclassify-store';
import { EMPTY_EZCLASSIFY_STATE } from './store-shared';
import type { EzClassifyState, FacetState } from './ezclassify-store';
import { contextStoreBuckets } from '../context-binding';
import { EzClassifyUI } from '../ezclassify-ui';
import {
    connectUnloadedDemoContext,
    demoRuntimeSettled,
} from '../../../../test-support/demo-runtime';

const stores: VanillaEzClassifyStore[] = [];
const cleanups: Array<() => void> = [];
/** Rejections nobody handled, which the store must never leave behind. */
const rejections: unknown[] = [];
const hear = (reason: unknown) => rejections.push(reason);

beforeEach(() => {
    rejections.length = 0;
    process.on('unhandledRejection', hear);
});

afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    for (const store of stores.splice(0)) store.destroy();
    process.off('unhandledRejection', hear);
    expect(rejections).toEqual([]);
});

function storeOver(context: ContextAdapter): VanillaEzClassifyStore {
    const store = new VanillaEzClassifyStore({
        buckets: contextStoreBuckets(context),
    });
    stores.push(store);
    return store;
}

/**
 * The Cedar Valley client behind a Context whose `load()` the test controls: it
 * can fail the next load, and `move()` makes the synchronous reads refuse with
 * `NOT_LOADED` again, as a client does once an answer reports that the
 * composition moved.
 */
async function controlled() {
    const client = await connectUnloadedDemoContext({
        contextId: 'cedar-valley',
    });
    let moved = false;
    const failures: Error[] = [];
    const load = vi.fn(async () => {
        const failure = failures.shift();
        if (failure) throw failure;
        await client.load();
        moved = false;
    });
    const refusal = () =>
        Object.assign(new Error('Call load() first.'), { code: 'NOT_LOADED' });
    const scheme = new Proxy(client.scheme, {
        get(target, property) {
            const value = Reflect.get(target, property, target) as unknown;
            if (typeof value !== 'function') return value;
            return (...args: unknown[]) => {
                if (
                    moved &&
                    (property === 'getSchemeMeta' ||
                        property === 'listCategories' ||
                        property === 'getScheme')
                ) {
                    throw refusal();
                }
                return (value as (...a: unknown[]) => unknown).apply(
                    target,
                    args,
                );
            };
        },
    });
    const context = new Proxy(client, {
        get(target, property) {
            if (property === 'load') return load;
            if (property === 'scheme') return scheme;
            const value = Reflect.get(target, property, target) as unknown;
            return typeof value === 'function' ? value.bind(target) : value;
        },
    }) as unknown as ContextAdapter;
    cleanups.push(() => client.destroy());
    return {
        context,
        load,
        move: () => {
            moved = true;
        },
        failNext: (error: Error) => failures.push(error),
    };
}

describe('a store over a Context nothing has loaded', () => {
    it('loads it, then publishes its real state once', async () => {
        const client = await connectUnloadedDemoContext({
            contextId: 'cedar-valley',
        });
        cleanups.push(() => client.destroy());
        const store = storeOver(client);
        const states: EzClassifyState[] = [];
        store.subscribe('document', (state) => states.push(state));
        const facets: FacetState[] = [];
        store.subscribeFacet('document', 'level', (facet) =>
            facets.push(facet),
        );

        expect(store.get('document')).toBe(EMPTY_EZCLASSIFY_STATE);
        expect(store.getFacet('document', 'level').allowableOptions).toBeNull();

        const published = store.publishRendered('document', 'INTERNAL');
        // Reading, not absent: the page rollup holds rather than reads empty.
        expect(isAggregatePending(store.getAggregate())).toBe(true);
        await published;
        await demoRuntimeSettled();

        expect(states).toHaveLength(1);
        expect(states[0]!.rendered).toBe('INTERNAL');
        expect(states[0]!.valid).toBe(true);
        expect(
            store.getFacet('document', 'level').allowableOptions?.length,
        ).toBeGreaterThan(0);
        expect(facets.at(-1)?.selectedAssertions).toEqual(
            states[0]!.assertions.filter((a) => a.categoryId === 'level'),
        );
        expect(isAggregatePending(store.getAggregate())).toBe(false);
        expect([...store.getAggregate().byBucket.values()][0]?.rendered).toBe(
            'INTERNAL',
        );
    });

    it('runs seeds and publishes made during the load in the order they were made', async () => {
        const client = await connectUnloadedDemoContext({
            contextId: 'cedar-valley',
        });
        cleanups.push(() => client.destroy());
        const store = storeOver(client);
        const seeded = store.seedRendered('document', 'PUBLIC');
        const picked = store.publishRendered('document', 'CONFIDENTIAL');
        await Promise.all([seeded, picked]);

        expect(store.get('document').rendered).toBe('CONFIDENTIAL');
    });

    it('rejects a publish carrying an output requested before the load that the scheme does not declare', async () => {
        const client = await connectUnloadedDemoContext({
            contextId: 'cedar-valley',
        });
        cleanups.push(() => client.destroy());
        const store = storeOver(client);
        // Answered before the load: the scheme that declares outputs is not
        // read yet, so the request is held unchecked.
        const release = store.requestOutput('document', 'no-such-output');

        await expect(
            store.publishRendered('document', 'INTERNAL'),
        ).rejects.toThrow(/names an output the scheme does not declare/);
        release();
        await store.publishRendered('document', 'INTERNAL');
        expect(store.get('document').rendered).toBe('INTERNAL');
    });

    it('waits for the load EzClassifyUI starts when it is built over the same Context', async () => {
        const client = await connectUnloadedDemoContext({
            contextId: 'cedar-valley',
        });
        cleanups.push(() => client.destroy());
        const root = document.createElement('div');
        const field = document.createElement('input');
        field.id = 'document';
        field.value = 'PUBLIC';
        field.setAttribute('data-ezclassify-controller', 'marking');
        root.appendChild(field);
        document.body.appendChild(root);
        // A host's own store over the Context's scheme, as the vanilla guide
        // builds it.
        const store = new VanillaEzClassifyStore(client.scheme);
        stores.push(store);
        const ui = new EzClassifyUI(client, { root, store });
        cleanups.push(() => {
            ui.destroy();
            root.remove();
        });

        await store.publishRendered('document', 'CONFIDENTIAL');
        await demoRuntimeSettled();

        expect(store.get('document').rendered).toBe('CONFIDENTIAL');
    });
});

describe('a store over a Context that moves or fails to load', () => {
    it('keeps an incomplete aggregate stale when a replacement cannot load', async () => {
        const source = await controlled();
        const store = storeOver(source.context);
        await store.publishRendered('document', 'INTERNAL');
        const facts = store.get('document').assertions;
        await store.publishAggregate('document', [facts]);
        expect(store.get('document').valid).toBe(true);
        store.setIncompleteContributor('body', 'document', true);
        source.move();
        const failure = new Error('runtime unavailable');
        source.failNext(failure);
        const replacement = store.publishAggregate('document', [facts, facts]);
        store.setIncompleteContributor('body', 'document', false);
        await expect(replacement).rejects.toBe(failure);
        store.setIncompleteContributor('sibling', 'document', true);
        store.setIncompleteContributor('sibling', 'document', false);
        expect(store.get('document')).toMatchObject({
            stale: true,
            valid: false,
        });
    });

    it('loads it again once after a move, and publishes from the new load', async () => {
        const source = await controlled();
        const store = storeOver(source.context);
        await store.publishRendered('document', 'INTERNAL');
        expect(source.load).toHaveBeenCalledTimes(1);

        source.move();
        await store.publishRendered('document', 'CONFIDENTIAL');
        await demoRuntimeSettled();

        expect(source.load).toHaveBeenCalledTimes(2);
        expect(store.get('document').rendered).toBe('CONFIDENTIAL');
    });

    it('reports a failed load to every publish made during it, holds no rollup, and loads again on the next one', async () => {
        const source = await controlled();
        const failure = new Error('runtime unavailable');
        source.failNext(failure);
        const store = storeOver(source.context);
        const facets: FacetState[] = [];
        store.subscribeFacet('document', 'level', (facet) =>
            facets.push(facet),
        );

        const first = store.publishRendered('document', 'INTERNAL');
        const second = store.publishRendered('document', 'PUBLIC');
        await expect(first).rejects.toBe(failure);
        await expect(second).rejects.toBe(failure);
        await demoRuntimeSettled();

        // One load for everything that waited on it, and none started by
        // itself afterwards.
        expect(source.load).toHaveBeenCalledTimes(1);
        expect(facets).toEqual([]);
        expect(store.get('document')).toBe(EMPTY_EZCLASSIFY_STATE);
        const page = store.getAggregate();
        // Settled without the marking, and saying so rather than reading as
        // a page with no marking.
        expect(isAggregatePending(page)).toBe(false);
        expect([...page.byBucket.values()].map((s) => s.stale)).toEqual([true]);

        await store.publishRendered('document', 'INTERNAL');
        await demoRuntimeSettled();

        expect(source.load).toHaveBeenCalledTimes(2);
        expect(store.get('document').rendered).toBe('INTERNAL');
        expect(facets.at(-1)?.allowableOptions?.length).toBeGreaterThan(0);
    });

    it('runs nothing and resolves when destroyed during the load', async () => {
        const source = await controlled();
        const store = storeOver(source.context);
        const states: EzClassifyState[] = [];
        store.subscribe('document', (state) => states.push(state));
        const published = store.publishRendered('document', 'INTERNAL');
        store.destroy();

        await expect(published).resolves.toBeUndefined();
        expect(states).toEqual([]);
    });
});
