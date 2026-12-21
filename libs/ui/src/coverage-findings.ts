/** Errors that compare a whole with its parts. */
interface RuleFinding {
    kind: string;
}

/**
 * Whether `finding` compares a whole with its parts.
 *
 * @param finding - An engine finding
 */
export function comparesWithParts(finding: RuleFinding): boolean {
    return (
        finding.kind === 'part-coverage' ||
        finding.kind === 'part-excess' ||
        finding.kind === 'exceeds-whole'
    );
}

/** A coverage error does not change the facts a part reads from its whole. */
export function validApartFromCoverage(state: {
    valid: boolean;
    errors: readonly RuleFinding[];
}): boolean {
    return (
        state.valid ||
        (state.errors.length > 0 && state.errors.every(comparesWithParts))
    );
}
