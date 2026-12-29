import type { Assertion, SchemePublicView } from '@ezclassify/types';
import {
    getPublicFormatLayout,
    type FormatLayoutSource,
} from '../format-layout';
import { attachedPhraseOf } from '../attached-phrases';

/**
 * Remove one assertion together with assertions that depend on it.
 *
 * A user removing a directly associated field header is also removing the
 * adjacent category values. Likewise, removing a hierarchy parent removes its
 * descendants that have lost their last parent. Pruning those dependents before
 * reprocessing preserves the user's removal intent instead of allowing
 * inference to immediately restore the parent.
 *
 * @param assertions - Current assertion set
 * @param conceptId - Concept explicitly removed by the user
 * @param categoryId - Category of the explicitly removed assertion
 * @param scheme - Loaded scheme view carrying the concept hierarchy
 * @param meta - Scheme metadata carrying the projected render-format layouts
 * @returns A new assertion set with the removal cascade applied
 */
export function removeAssertionCascade(
    assertions: readonly Assertion[],
    conceptId: string,
    categoryId: string,
    scheme: Pick<SchemePublicView, 'concepts'>,
    meta: FormatLayoutSource,
): Assertion[] {
    const concepts = new Map(
        scheme.concepts.map((concept) => [concept.id, concept]),
    );
    const headers = getPublicFormatLayout(meta).format.headers ?? [];
    const owned = new Set(
        headers
            .filter(
                (header) =>
                    header.concept === conceptId &&
                    header.headerCategory === categoryId,
            )
            .map((header) => header.category),
    );
    const removed = new Set(
        assertions.filter(
            (a) =>
                (a.conceptId === conceptId && a.categoryId === categoryId) ||
                owned.has(a.categoryId),
        ),
    );

    // The engine counts a parent in any category. Recheck the survivors
    // after each level so that a child's removal can orphan its children.
    while (true) {
        const kept = assertions.filter((a) => !removed.has(a));
        const present = new Set(kept.map((a) => a.conceptId));
        const lost = new Set([...removed].map((a) => a.conceptId));
        const before = removed.size;
        for (const assertion of kept) {
            const concept = concepts.get(assertion.conceptId);
            if (!concept || concept.parents.some((id) => present.has(id)))
                continue;
            // A parent in a different category may just control which
            // choices are offered. Only cascade through the hierarchy or a tier.
            if (
                concept.parents.some(
                    (id) =>
                        lost.has(id) &&
                        (concept.tier !== undefined ||
                            concepts
                                .get(id)
                                ?.categories.includes(assertion.categoryId)),
                )
            ) {
                removed.add(assertion);
            }
        }
        if (removed.size === before) return kept;
    }
}

/**
 * Remove a value the way its author means it. A value the marking writes in one
 * word with others (see attached-phrases.ts) takes them along, each with its
 * own cascade: what stayed would be a different marking. Replacing a value is
 * not a removal; use {@link removeAssertionCascade} there, which keeps the
 * rest.
 *
 * @param held - The facts to judge attachment by, when `assertions` is only
 *   part of the marking
 */
export function removeAttachedAssertions(
    assertions: readonly Assertion[],
    conceptId: string,
    categoryId: string,
    scheme: Pick<SchemePublicView, 'concepts'>,
    meta: FormatLayoutSource,
    held: readonly Assertion[] = assertions,
): Assertion[] {
    const removed = { conceptId, categoryId };
    const phrase = attachedPhraseOf(held, removed, meta);
    return (phrase?.concepts ?? [removed]).reduce(
        (kept, value) =>
            removeAssertionCascade(
                kept,
                value.conceptId,
                value.categoryId,
                scheme,
                meta,
            ),
        [...assertions],
    );
}
