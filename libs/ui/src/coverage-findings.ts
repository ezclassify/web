/**
 * Findings that compare a whole with its parts.
 *
 * The engine names these by its own rule ids: what a whole fails to cover of a
 * part (`_part-coverage:`), what it carries beyond its parts (`_part-excess:`),
 * and a part that exceeds its whole (`_exceeds_whole`). They say how a marking
 * relates to the rest of its document, not whether the marking reads as one.
 */

/** A finding, as far as telling its rule apart needs. */
interface RuleFinding {
    constraintId: string;
}

/**
 * Whether `finding` compares a whole with its parts.
 *
 * @param finding - An engine finding
 */
export function comparesWithParts(finding: RuleFinding): boolean {
    return (
        finding.constraintId.startsWith('_part-coverage:') ||
        finding.constraintId.startsWith('_part-excess:') ||
        finding.constraintId === '_exceeds_whole'
    );
}
