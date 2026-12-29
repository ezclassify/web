import { committedState, subscribeCommitted } from './store/committed';
import type { MarkingPlacement } from './scheme-parts';
import type { ContextSchemeEngineAdapter } from '@ezclassify/types';
import type {
    EzClassifyState,
    EzClassifyStore,
} from './store/ezclassify-store';
import { partsOption } from './components/component-base-readonly';

export const REQUIRED_WHEN = 'data-ezclassify-required-when';

/**
 * The host decides when this field is mandatory. Ask the bound marking's engine
 * about all its facts, including those the field itself cannot write.
 */
export function bindRequiredWhen(
    field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
    marking: string,
    store: EzClassifyStore,
    engine: ContextSchemeEngineAdapter,
    sources: {
        parent?: string;
        placement?: () => MarkingPlacement | undefined;
        parts?: () => readonly string[] | undefined;
    } = {},
): () => void {
    const name = field.getAttribute(REQUIRED_WHEN)?.trim();
    const always = field.required;
    let request: AbortController | undefined;
    let ownedMessage = '';

    function report(message: string) {
        // Never clear another validator's message.
        if (
            field.validity.customError &&
            (!ownedMessage ||
                (field.willValidate &&
                    field.validationMessage !== ownedMessage))
        )
            return;
        field.setCustomValidity(message);
        ownedMessage = message;
    }

    async function refresh(state: EzClassifyState) {
        request?.abort();
        const { signal } = (request = new AbortController());
        if (!name) {
            report('Name a scheme condition in data-ezclassify-required-when.');
            return;
        }
        try {
            const placement = partsOption(sources.parts, sources.placement?.());
            const result = engine.process(state.assertions, {
                evaluateConditions: [name],
                ...placement,
                signal,
            });
            if (result instanceof Promise)
                report('Checking whether this field is required.');
            const answer = result instanceof Promise ? await result : result;
            if (signal.aborted) return;
            const outcome = answer.conditionResults?.find(
                (condition) => condition.name === name,
            )?.outcome;
            const required = outcome === 'holds';
            if (!outcome || outcome === 'unsettled') {
                report(
                    'Could not determine whether the condition "' +
                        name +
                        '" holds.',
                );
                return;
            }
            if (field.required !== (always || required))
                field.required = always || required;
            report('');
        } catch (error) {
            if (!signal.aborted)
                report(
                    error instanceof Error
                        ? error.message
                        : 'Cannot evaluate condition "' + name + '".',
                );
        }
    }

    const stop = subscribeCommitted(
        store,
        marking,
        (state) => void refresh(state),
    );
    const reread = () => void refresh(committedState(store, marking));
    const stopParent = sources.parent
        ? subscribeCommitted(store, sources.parent, reread)
        : undefined;
    const stopParts = sources.parts
        ? store.subscribeWholeRollup(marking, (state) => {
              if (state.stale) {
                  request?.abort();
                  report(
                      'Cannot check this condition until the parts are available.',
                  );
              } else reread();
          })
        : undefined;
    reread();
    return () => {
        stop();
        stopParent?.();
        stopParts?.();
        request?.abort();
        field.required = always;
        report('');
    };
}
