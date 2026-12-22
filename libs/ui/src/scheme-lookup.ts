import type { CategoryView, ConceptView } from '@ezclassify/types';

// Fields sharing a scheme share its arrays. A new view supplies new arrays,
// even when the scheme and its entries keep the same ids.
function lookup<T extends { id: string }>() {
    const indexes = new WeakMap<readonly T[], Map<string, T>>();
    return (entries: readonly T[], id: string): T | undefined => {
        let index = indexes.get(entries);
        if (!index) {
            index = new Map<string, T>();
            for (const entry of entries) {
                if (!index.has(entry.id)) index.set(entry.id, entry);
            }
            indexes.set(entries, index);
        }
        return index.get(id);
    };
}

/** Find the first concept with this id across all its categories. */
export const conceptById = lookup<ConceptView>();

/** Find the first category with this id in the scheme view. */
export const categoryById = lookup<CategoryView>();
