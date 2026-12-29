import type { Assertion, ContextAdapter } from '@ezclassify/types';
import { describe, expect, it, vi } from 'vitest';
import { recoveringContext } from './context-recovery';

const fact: Assertion = {
    categoryId: 'grade',
    conceptId: 'HIGH',
    source: 'parse',
    confidence: 'certain',
};
const refused: Assertion = { ...fact, refused: true };

/** A remote Context that records what each surface is asked. */
function remote() {
    const process = vi.fn((..._args: unknown[]) => Promise.resolve({}));
    const second = vi.fn((..._args: unknown[]) => Promise.resolve({}));
    const aggregateAssertions = vi.fn((..._args: unknown[]) =>
        Promise.resolve({}),
    );
    const check = vi.fn((..._args: unknown[]) => Promise.resolve({}));
    const view = { process: second };
    const host = {
        load: () => Promise.resolve(),
        scheme: { process, aggregateAssertions, getSchemeMeta: () => ({}) },
        schemes: { get: () => view },
        access: { check },
    };
    const { context } = recoveringContext(host as unknown as ContextAdapter);
    return { context, process, second, aggregateAssertions, check };
}

describe('facts of a refused marking sent back to a remote Context', () => {
    it('ask a scheme without the mark, wherever the facts sit', async () => {
        const { context, process, second } = remote();
        const signal = new AbortController().signal;
        const options = {
            assertions: [refused],
            document: { whole: { marking: 'HIGH', assertions: [refused] } },
            signal,
        };

        await context.scheme.process([refused], options);
        await context.schemes.get('other')!.process([refused]);

        expect(process.mock.calls[0]).toEqual([
            [fact],
            {
                assertions: [fact],
                document: { whole: { marking: 'HIGH', assertions: [fact] } },
                signal,
            },
        ]);
        expect((process.mock.calls[0]![1] as typeof options).signal).toBe(
            signal,
        );
        expect(second.mock.calls[0]).toEqual([[fact]]);
        // The caller's own facts keep the mark.
        expect(options.assertions).toEqual([refused]);
    });

    it('are rolled up with the mark, and compared with a whole without it', async () => {
        const { context, aggregateAssertions } = remote();
        const document = { whole: { marking: 'HIGH', assertions: [refused] } };
        await context.scheme.aggregateAssertions([[fact], [refused]], {
            document,
        });
        expect(aggregateAssertions.mock.calls[0]).toEqual([
            [[fact], [refused]],
            { document: { whole: { marking: 'HIGH', assertions: [fact] } } },
        ]);
    });

    it('ask the access policy with the mark, so it can refuse them', async () => {
        const { context, check } = remote();
        await context.access!.check([refused], {});
        expect(check.mock.calls[0]).toEqual([[refused], {}]);
    });

    it('pass on facts with no mark as the caller holds them', async () => {
        const { context, process } = remote();
        const facts = [fact];
        await context.scheme.process(facts);
        expect(process.mock.calls[0]![0]).toBe(facts);
    });
});
