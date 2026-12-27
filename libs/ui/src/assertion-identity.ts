import type { Assertion } from '@ezclassify/types';

/** The authored fact identity; provenance is not part of the marking. */
export function assertionFactKey(
    assertion: Pick<Assertion, 'categoryId' | 'conceptId' | 'value'>,
): string {
    return JSON.stringify([
        assertion.categoryId,
        assertion.conceptId,
        assertion.value === undefined ? null : assertion.value,
    ]);
}

/**
 * Compare assertion sets by their authored semantic fields. Ordering is not
 * significant, and engine-added provenance does not make a committed marking a
 * correction. A changed category, concept, or captured value does.
 */
export function assertionSetsEqual(
    left: Assertion[],
    right: Assertion[],
): boolean {
    if (left.length !== right.length) return false;
    const signatures = (assertions: Assertion[]): string[] =>
        assertions.map(assertionFactKey).sort();
    const leftSignatures = signatures(left);
    const rightSignatures = signatures(right);
    return leftSignatures.every(
        (signature, index) => signature === rightSignatures[index],
    );
}

/**
 * Whether the engine took this value from the whole a part is read against.
 *
 * A scheme can let a part write one word for a list it shares with its whole (a
 * concept that declares `stands_for_whole`). Read against that whole, the part
 * holds the whole's values in the list's category with `source: 'whole'`, so
 * every rule judges the real list. The part did not write them: they are
 * context, not part of the mark. A field never shows them as the part's own,
 * never offers them as values to keep or remove, and never passes them back to
 * the engine as stated. Reading the part against its whole again takes them
 * again.
 */
export function takenFromWhole(assertion: Pick<Assertion, 'source'>): boolean {
    return assertion.source === 'whole';
}

/**
 * Whether the engine marks this fact as one it inferred, and so will infer
 * again.
 *
 * A `replacement` never is, whatever its confidence: a rule wrote it in place
 * of a value the author stated. That value is gone, so nothing is left for the
 * rule to act on, and a replacement left out would be lost.
 */
export function inferredFact(
    assertion: Pick<Assertion, 'source' | 'confidence'> | undefined,
): boolean {
    return (
        assertion?.confidence === 'inferred' &&
        assertion.source !== 'replacement'
    );
}

/**
 * Whether the engine derived this fact rather than the author stating it. The
 * contract names the labels: `infer` and `repair` with `sourceRule` or
 * `sourceCode` (a fact a scheme rule adds), `default` (a category's default
 * concept) and `whole` (a value a part took from its whole). The engine derives
 * such a fact again each time it settles a marking, so the author cannot remove
 * it on its own.
 */
export function derivedAssertion(
    assertion: Pick<
        Assertion,
        'source' | 'sourceRule' | 'sourceCode' | 'confidence'
    >,
): boolean {
    return (
        inferredFact(assertion) ||
        assertion.source === 'infer' ||
        assertion.source === 'default' ||
        takenFromWhole(assertion) ||
        (assertion.source === 'repair' &&
            (assertion.sourceRule !== undefined ||
                assertion.sourceCode !== undefined))
    );
}

/**
 * Identity for edits that can change who stated a fact without changing its
 * value.
 */
export function assertionOriginKey(assertion: Assertion): string {
    const origin = takenFromWhole(assertion)
        ? 'whole'
        : derivedAssertion(assertion)
          ? 'derived'
          : 'stated';
    return JSON.stringify([assertionFactKey(assertion), origin]);
}

/**
 * `assertions` without the values taken from a whole. Every call that hands a
 * part's assertions back to the engine sends these: the engine takes the
 * whole's values again from the whole supplied with that call, so a list the
 * whole has since changed is never carried forward.
 */
export function withoutTakenFromWhole<T extends Pick<Assertion, 'source'>>(
    assertions: readonly T[],
): T[] {
    return assertions.filter((one) => !takenFromWhole(one));
}

/**
 * `assertions` without the mark of a refused marking, for a call that is about
 * those facts themselves: judging them again, or writing them as text. A call
 * that makes an answer out of them keeps the mark, so the answer is refused.
 */
export function withoutRefusedMark(
    assertions: readonly Assertion[],
): Assertion[] {
    return assertions.map((one) => {
        if (one.refused === undefined) return one;
        const fact = { ...one };
        delete fact.refused;
        return fact;
    });
}

/**
 * Engine call options with `assertions`, when present, cut down to what the
 * marking states. See {@link withoutTakenFromWhole}.
 */
export function withStatedAssertions<
    T extends { assertions?: readonly Pick<Assertion, 'source'>[] },
>(options: T): T;
export function withStatedAssertions<
    T extends { assertions?: readonly Pick<Assertion, 'source'>[] },
>(options: T | undefined): T | undefined;
export function withStatedAssertions<
    T extends { assertions?: readonly Pick<Assertion, 'source'>[] },
>(options: T | undefined): T | undefined {
    if (!options?.assertions) return options;
    return {
        ...options,
        assertions: withoutTakenFromWhole(options.assertions),
    };
}
