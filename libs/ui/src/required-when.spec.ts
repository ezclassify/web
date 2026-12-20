import { describe, it, expect, vi } from 'vitest';
import type { ContextSchemeEngineAdapter } from '@ezclassify/types';
import { bindRequiredWhen, REQUIRED_WHEN } from './required-when';
import type { EzClassifyStore } from './store/ezclassify-store';
import { EMPTY_EZCLASSIFY_STATE } from './store/store-shared';

function setup(process: ReturnType<typeof vi.fn>, required = false) {
    const field = document.createElement('textarea');
    field.required = required;
    field.setAttribute(REQUIRED_WHEN, 'when-restricted');
    let update = () => {};
    const unsubscribe = vi.fn();
    const store = {
        get: () => EMPTY_EZCLASSIFY_STATE,
        subscribe: (
            _: string,
            listener: (state: typeof EMPTY_EZCLASSIFY_STATE) => void,
        ) => {
            update = () => listener(EMPTY_EZCLASSIFY_STATE);
            return unsubscribe;
        },
    } as unknown as EzClassifyStore;
    const stop = bindRequiredWhen(field, 'doc', store, {
        process,
    } as unknown as ContextSchemeEngineAdapter);
    return { field, update, stop, unsubscribe };
}

describe('conditional native requirement', () => {
    it.each([
        ['a whole with no part fields', undefined, undefined],
        ['a document whose parts are all blank', ['', '  '], []],
        ['a document with marked parts', ['', 'R'], ['R']],
    ])(
        'asks about %s with the parts its document holds',
        (_name, resolved, expected) => {
            const process = vi.fn(() => ({
                conditionResults: [
                    { name: 'when-restricted', outcome: 'fails' },
                ],
            }));
            const field = document.createElement('textarea');
            field.setAttribute(REQUIRED_WHEN, 'when-restricted');
            const store = {
                get: () => EMPTY_EZCLASSIFY_STATE,
                subscribe: () => () => {},
                subscribeWholeRollup: () => () => {},
            } as unknown as EzClassifyStore;
            const stop = bindRequiredWhen(
                field,
                'doc',
                store,
                { process } as unknown as ContextSchemeEngineAdapter,
                { parts: () => resolved },
            );
            const options = (process.mock.calls[0] as unknown[])[1] as {
                document?: { parts?: string[] };
            };
            expect('document' in options).toBe(expected !== undefined);
            expect(options.document?.parts).toEqual(expected);
            stop();
        },
    );
    it('tracks the bound marking without changing the field value', () => {
        const process = vi
            .fn()
            .mockReturnValueOnce({
                conditionResults: [
                    { name: 'when-restricted', outcome: 'holds' },
                ],
            })
            .mockReturnValue({
                conditionResults: [
                    { name: 'when-restricted', outcome: 'fails' },
                ],
            });
        const { field, update, stop, unsubscribe } = setup(process);
        expect(process).toHaveBeenCalledWith(
            EMPTY_EZCLASSIFY_STATE.assertions,
            expect.objectContaining({
                evaluateConditions: ['when-restricted'],
            }),
        );
        expect(field.validity.valueMissing).toBe(true);
        update();
        expect(field.checkValidity()).toBe(true);
        expect(field.value).toBe('');
        stop();
        expect(unsubscribe).toHaveBeenCalledOnce();
    });
    it('preserves an unconditional native requirement', () => {
        const { field, stop } = setup(
            vi.fn(() => ({
                conditionResults: [
                    { name: 'when-restricted', outcome: 'fails' },
                ],
            })),
            true,
        );
        expect(field.required).toBe(true);
        stop();
        expect(field.required).toBe(true);
    });
    it('blocks unresolved conditions', () => {
        const { field, stop } = setup(
            vi.fn(() => ({
                conditionResults: [
                    { name: 'when-restricted', outcome: 'unsettled' },
                ],
            })),
        );
        expect(field.validity.customError).toBe(true);
        stop();
        expect(field.checkValidity()).toBe(true);
    });
    it('ignores a stale reply and clears pending validity while disabled', async () => {
        let finish!: (result: {
            conditionResults: { name: string; outcome: string }[];
        }) => void;
        const slow = new Promise<{
            conditionResults: { name: string; outcome: string }[];
        }>((resolve) => {
            finish = resolve;
        });
        const process = vi
            .fn()
            .mockReturnValueOnce(slow)
            .mockResolvedValue({
                conditionResults: [
                    { name: 'when-restricted', outcome: 'fails' },
                ],
            });
        const { field, update, stop } = setup(process);
        expect(field.checkValidity()).toBe(false);
        field.disabled = true;
        update();
        await Promise.resolve();
        finish({
            conditionResults: [{ name: 'when-restricted', outcome: 'holds' }],
        });
        await slow;
        field.disabled = false;
        expect(field.required).toBe(false);
        expect(field.checkValidity()).toBe(true);
        stop();
    });
});
