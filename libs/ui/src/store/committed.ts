import type {
    EzClassifyState,
    EzClassifyStore,
    PublishSource,
} from './ezclassify-store';
import { displayedOnly } from './store-shared';

/**
 * A marking as committed. `store.get` shows a host the draft a field could not
 * commit; the fields bound to the marking keep working from the commit.
 *
 * @internal
 */
export function committedState(
    store: EzClassifyStore,
    id: string,
): EzClassifyState {
    return store.committedState?.(id) ?? store.get(id);
}

/**
 * Listen for a marking's commits (see {@link committedState}).
 *
 * @internal
 */
export function subscribeCommitted(
    store: EzClassifyStore,
    id: string,
    listener: (state: EzClassifyState) => void,
    source?: PublishSource,
): () => void {
    return store.subscribe(
        id,
        (state) => {
            if (!displayedOnly.has(state)) listener(state);
        },
        source,
    );
}
