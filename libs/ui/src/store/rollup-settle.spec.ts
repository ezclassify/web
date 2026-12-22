/**
 * Rollups combine settled contributors only, so the requests a rollup sends
 * depend on the markings and not on the order the engine answered their reads
 * in.
 */
import { describe, it, expect } from 'vitest';
import {
    BaseEzClassifyStore,
    type ReactiveCell,
} from './base-ezclassify-store';
import { createLatencyEngineHarness } from './latency-engine-harness';
import { levelState, onLevelState } from './page-rollup-harness';

class TestStore extends BaseEzClassifyStore {
    protected createCell<T>(initial: T): ReactiveCell<T> {
        let value = initial;
        return {
            get: () => value,
            set: (next) => {
                value = next;
            },
        };
    }
    protected storeLabel(): string {
        return '[ezclassify/test] TestStore';
    }
}

const PARTS = [
    ['part-b', 'cat:b'],
    ['part-a', 'cat:a'],
    ['part-c', 'cat:c'],
] as const;

/**
 * Seed three parts of one whole, answer their reads in `order`, and return
 * every rollup request the store sent.
 */
async function rollupRequestsAnswering(order: number[]): Promise<string[]> {
    const harness = createLatencyEngineHarness();
    const store = new TestStore(harness.engine);
    for (const [id] of PARTS) store.setPartOf(id, 'whole');
    for (const [id, rendered] of PARTS) void store.seedRendered(id, rendered);
    await harness.flush();
    const reads = harness.pending('process');
    expect(reads).toHaveLength(PARTS.length);
    for (const index of order) {
        reads[index]!.resolve();
        await harness.flush();
    }
    const requests: string[] = [];
    for (;;) {
        const rollups = harness.pending('aggregateAssertions');
        if (rollups.length === 0) break;
        for (const call of rollups) {
            requests.push(JSON.stringify(call.args[0]));
            call.resolve();
        }
        await harness.flush();
    }
    store.destroy();
    return requests;
}

describe('removing rows from a list', () => {
    async function list(collection?: string) {
        const harness = createLatencyEngineHarness();
        const store = new TestStore(harness.engine);
        if (collection) store.registerCollection(collection, null);
        for (const id of ['a', 'b', 'c']) {
            if (collection) store.setMembership(id, collection);
            void store.seedRendered(id, `cat:${id}`);
        }
        await harness.settleAll();
        return { harness, store };
    }

    it('rolls up only the remaining rows after filtering', async () => {
        const { harness, store } = await list();
        const seen: string[] = [];
        onLevelState(store, (state) => {
            if (!state.stale) seen.push(state.rendered);
        });
        store.releaseSeed('a');
        store.releaseSeed('c');
        expect(store.get('c').rendered).toBe('');
        expect(levelState(store).stale).toBe(true);
        await harness.flush();

        expect(harness.pending('aggregateAssertions')).toHaveLength(1);
        await harness.settleAll();
        expect(seen).toEqual(['cat:b']);
        store.destroy();
    });

    it('sends no intermediate list when every row leaves together', async () => {
        const { harness, store } = await list();
        for (const id of ['a', 'b', 'c']) store.releaseSeed(id);
        await harness.flush();
        expect(harness.pending('aggregateAssertions')).toHaveLength(0);
        expect(store.getAggregate().byBucket.size).toBe(0);
        store.destroy();
    });

    it('includes removals made by a collection listener before updating its parent', async () => {
        const { harness, store } = await list('folder');
        const before = harness.issued('aggregateAssertions');
        onLevelState(
            store,
            (state) => {
                if (state.stale) store.releaseSeed('b');
            },
            'folder',
        );
        store.releaseSeed('a');
        expect(levelState(store).stale).toBe(true);
        await harness.settleAll();

        expect(harness.issued('aggregateAssertions') - before).toBe(2);
        expect(levelState(store, 'folder').rendered).toBe('cat:c');
        expect(levelState(store).rendered).toBe('cat:c');
        store.destroy();
    });

    it('waits for a replacement row under the same id', async () => {
        const { harness, store } = await list();
        store.releaseSeed('a');
        void store.seedRendered('a', 'cat:z');
        await harness.flush();
        expect(harness.pending('aggregateAssertions')).toHaveLength(0);
        await harness.settleAll();
        expect(levelState(store).rendered).toBe('cat:z cat:b cat:c');
        store.destroy();
    });

    it('keeps the aggregate stale after a failed replacement read', async () => {
        const { harness, store } = await list();
        store.releaseSeed('a');
        const replacement = store.seedRendered('a', 'cat:z').catch(() => {});
        await harness.flush();
        harness.pending('process')[0]!.reject(new Error('connection dropped'));
        await replacement;
        await harness.settleAll();
        expect(levelState(store).stale).toBe(true);
        store.destroy();
    });

    it('drops an unsent rollup when the store is destroyed', async () => {
        const { harness, store } = await list();
        store.releaseSeed('a');
        store.destroy();
        await harness.flush();
        expect(harness.pending('aggregateAssertions')).toHaveLength(0);
    });
});

describe('rollups over settled contributors', () => {
    it('marks a collection and its parent incomplete through a sole contributor read and rollup', async () => {
        const harness = createLatencyEngineHarness();
        const store = new TestStore(harness.engine);
        store.registerCollection('folder', null);
        store.setMembership('memo', 'folder');
        await harness.settleAll();

        const seed = store.seedRendered('memo', 'cat:a');
        for (const level of ['folder', undefined]) {
            expect(levelState(store, level).rendered).toBe('');
            expect(levelState(store, level).stale).toBe(true);
        }
        expect(harness.pending('aggregateAssertions')).toHaveLength(0);
        harness.pending('process')[0]!.resolve();
        await harness.flush();
        expect(harness.pending('aggregateAssertions')).toHaveLength(1);
        for (const level of ['folder', undefined])
            expect(levelState(store, level).stale).toBe(true);
        await harness.settleAll();
        await seed;

        const edit = store.publishRendered('memo', 'cat:b');
        for (const level of ['folder', undefined]) {
            expect(levelState(store, level).rendered).toBe('cat:a');
            expect(levelState(store, level).stale).toBe(true);
        }
        expect(harness.pending('aggregateAssertions')).toHaveLength(0);
        await harness.settleAll();
        await edit;
        for (const level of ['folder', undefined]) {
            expect(levelState(store, level).rendered).toBe('cat:b');
            expect(levelState(store, level).stale).toBeUndefined();
        }
        store.destroy();
    });

    it('sends no rollup of an incomplete part set and the same rollups in any answer order', async () => {
        const inOrder = await rollupRequestsAnswering([0, 1, 2]);
        const complete = JSON.stringify([
            [{ categoryId: 'cat', conceptId: 'a' }],
            [{ categoryId: 'cat', conceptId: 'b' }],
            [{ categoryId: 'cat', conceptId: 'c' }],
        ]);
        const wholeFacts = JSON.stringify([
            [
                { categoryId: 'cat', conceptId: 'a' },
                { categoryId: 'cat', conceptId: 'b' },
                { categoryId: 'cat', conceptId: 'c' },
            ],
        ]);
        // One whole rollup over all three parts, then the page over that
        // rollup's facts: parts never reach the page directly.
        expect(inOrder).toEqual([complete, wholeFacts]);
        expect(await rollupRequestsAnswering([2, 1, 0])).toEqual(inOrder);
        expect(await rollupRequestsAnswering([1, 2, 0])).toEqual(inOrder);
    });

    it('recomputes from settled values after a later edit', async () => {
        const harness = createLatencyEngineHarness();
        const store = new TestStore(harness.engine);
        for (const [id] of PARTS) store.setPartOf(id, 'whole');
        for (const [id, rendered] of PARTS)
            void store.seedRendered(id, rendered);
        await harness.settleAll();
        expect(store.getWholeRollup('whole').rendered).toBe(
            'cat:a cat:b cat:c',
        );
        void store.publishRendered('part-a', 'cat:z');
        await harness.flush();
        // The edit is on the wire: nothing rolls up the part it replaces.
        expect(harness.pending('aggregateAssertions')).toHaveLength(0);
        await harness.settleAll();
        // Contributors combine in marking-id order: part-a's new value first.
        expect(store.getWholeRollup('whole').rendered).toBe(
            'cat:z cat:b cat:c',
        );
        store.destroy();
    });

    it('rolls up without a part whose first read failed, and says the rollup is held', async () => {
        const harness = createLatencyEngineHarness();
        const store = new TestStore(harness.engine);
        for (const [id] of PARTS) store.setPartOf(id, 'whole');
        const seeds = PARTS.map(([id, rendered]) =>
            store.seedRendered(id, rendered).catch(() => {}),
        );
        await harness.flush();
        const reads = harness.pending('process');
        reads[0]!.reject(new Error('connection dropped'));
        reads[1]!.resolve();
        reads[2]!.resolve();
        await Promise.all(seeds);
        await harness.settleAll();
        const rollup = store.getWholeRollup('whole');
        expect(rollup.rendered).toBe('cat:a cat:c');
        expect(rollup.stale).toBe(true);
        expect(levelState(store).stale).toBe(true);
        store.destroy();
    });

    it('flags the rollups of a contributor that read only part of its source until it reads all of it', async () => {
        const harness = createLatencyEngineHarness();
        const store = new TestStore(harness.engine);
        for (const [id] of PARTS) store.setPartOf(id, 'whole');
        store.setPartOf('elsewhere', 'other');
        for (const [id, rendered] of PARTS)
            void store.seedRendered(id, rendered);
        void store.seedRendered('elsewhere', 'cat:z');
        await harness.flush();
        // Recorded while the parts are still reading: the rollups wait for
        // them, as they do for any contributor on the wire, and nothing is
        // sent over an unsettled set.
        store.setIncompleteContributor('body', 'whole', true);
        await harness.flush();
        expect(harness.pending('aggregateAssertions')).toHaveLength(0);
        await harness.settleAll();
        const rollup = store.getWholeRollup('whole');
        expect(rollup.rendered).toBe('cat:a cat:b cat:c');
        expect(rollup.stale).toBe(true);
        expect(levelState(store).stale).toBe(true);
        // A whole it does not feed is current.
        expect(store.getWholeRollup('other').stale).toBeUndefined();

        store.setIncompleteContributor('body', 'whole', false);
        await harness.settleAll();
        expect(store.getWholeRollup('whole').rendered).toBe(
            'cat:a cat:b cat:c',
        );
        expect(store.getWholeRollup('whole').stale).toBeUndefined();
        expect(levelState(store).stale).toBeUndefined();
        store.destroy();
    });

    it('computes a rollup held for a part edit whose read then fails', async () => {
        const harness = createLatencyEngineHarness();
        const store = new TestStore(harness.engine);
        store.setPartOf('part-a', 'whole');
        store.setPartOf('part-b', 'whole');
        void store.seedRendered('part-a', 'cat:x');
        void store.seedRendered('part-b', 'cat:y');
        await harness.settleAll();
        const failing = store
            .publishRendered('part-a', 'cat:w')
            .catch(() => {});
        await harness.flush();
        void store.publishRendered('part-b', 'cat:z');
        await harness.flush();
        const [aRead, bRead] = harness.pending('process');
        bRead!.resolve();
        await harness.flush();
        aRead!.reject(new Error('connection dropped'));
        await failing;
        await harness.settleAll();
        // part-a keeps its committed value; part-b's raise reaches the rollup.
        expect(store.getWholeRollup('whole').rendered).toBe('cat:x cat:z');
        expect(levelState(store).rendered).toBe('cat:x cat:z');
        store.destroy();
    });

    it('computes a rollup held while its whole was read again with the same value', async () => {
        const harness = createLatencyEngineHarness();
        const store = new TestStore(harness.engine);
        store.setPartOf('part-a', 'whole');
        void store.seedRendered('whole', 'cat:w');
        void store.seedRendered('part-a', 'cat:x');
        await harness.settleAll();
        void store.publishRendered('whole', 'cat:w');
        await harness.flush();
        void store.publishRendered('part-a', 'cat:y');
        await harness.flush();
        const [wholeRead, partRead] = harness.pending('process');
        partRead!.resolve();
        await harness.flush();
        wholeRead!.resolve();
        await harness.settleAll();
        expect(store.getWholeRollup('whole').rendered).toBe('cat:y');
        store.destroy();
    });

    it('rolls up without a registered part nobody has seeded or published', async () => {
        const harness = createLatencyEngineHarness();
        const store = new TestStore(harness.engine);
        store.setPartOf('part-a', 'whole');
        store.setPartOf('part-b', 'whole');
        void store.seedRendered('part-b', 'cat:y');
        await harness.settleAll();
        // part-a was registered and never asked for: nothing is coming for
        // it, so it holds neither rollup.
        expect(store.getWholeRollup('whole').rendered).toBe('cat:y');
        expect(levelState(store).rendered).toBe('cat:y');
        expect(store.getWholeRollup('whole').stale).toBeUndefined();
        void store.seedRendered('part-a', 'cat:x');
        await harness.flush();
        // Once asked, it is a contributor like any other.
        expect(harness.pending('aggregateAssertions')).toHaveLength(0);
        await harness.settleAll();
        expect(store.getWholeRollup('whole').rendered).toBe('cat:x cat:y');
        expect(levelState(store).rendered).toBe('cat:x cat:y');
        void store.publishRendered('part-a', 'cat:z');
        await harness.settleAll();
        expect(store.getWholeRollup('whole').rendered).toBe('cat:z cat:y');
        store.destroy();
    });

    it('tells no one about a rollup that registering parts leaves empty', async () => {
        const harness = createLatencyEngineHarness();
        const store = new TestStore(harness.engine);
        const wholeRollups: string[] = [];
        const aggregates: string[] = [];
        store.subscribeWholeRollup('whole', (state) =>
            wholeRollups.push(state.rendered),
        );
        onLevelState(store, (state) => aggregates.push(state.rendered));
        store.setPartOf('part-a', 'whole');
        store.setPartOf('part-b', 'whole');
        await harness.settleAll();
        expect(wholeRollups).toEqual([]);
        expect(aggregates).toEqual([]);
        void store.seedRendered('part-a', 'cat:x');
        void store.seedRendered('part-b', 'cat:y');
        await harness.settleAll();
        expect(wholeRollups).toEqual(['cat:x cat:y']);
        expect(aggregates).toEqual(['', 'cat:x cat:y']);
        store.destroy();
    });
});
