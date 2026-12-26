/**
 * A category's default can take the place of a value the author removed. When
 * the marking does not write that default, nothing the author sees says so, and
 * the shorter marking means something else than it seems to. The field says
 * it.
 */
import type {
    Assertion,
    AssertionReference,
    SchemePublicView,
} from '@ezclassify/types';
import { referenceKey } from '../attached-phrases';
import { derivedAssertion } from '../assertion-identity';
import { conceptHintName } from './concept-hint';
import { t } from '../i18n';
import { categoryById, conceptById } from '../scheme-lookup';

/**
 * One line for each category that went from a stated value to an unwritten
 * default.
 *
 * @param before - The facts the field held before the edit
 * @param after - The facts the engine settled on
 * @param omitted - The facts the marking holds without writing them
 */
export function filledDefaultNotes(
    before: readonly Assertion[],
    after: readonly Assertion[],
    omitted: readonly AssertionReference[],
    scheme: Pick<SchemePublicView, 'categories' | 'concepts'>,
): string[] {
    const unwritten = new Set(omitted.map(referenceKey));
    return after.flatMap((fact) => {
        const { categoryId, conceptId } = fact;
        if (
            fact.source !== 'default' ||
            !unwritten.has(referenceKey(fact)) ||
            after.some(
                (a) => a.categoryId === categoryId && !derivedAssertion(a),
            )
        )
            return [];
        const stated = before.filter(
            (a) => a.categoryId === categoryId && !derivedAssertion(a),
        );
        if (
            stated.length === 0 ||
            stated.some((a) => a.conceptId === conceptId)
        )
            return [];
        const category = categoryById(scheme.categories, categoryId);
        const concept = conceptById(scheme.concepts, conceptId);
        return [
            t('field.defaultFilled')
                .replace('{category}', () => category?.label ?? categoryId)
                .replace('{value}', () =>
                    concept ? conceptHintName(concept) : conceptId,
                ),
        ];
    });
}
