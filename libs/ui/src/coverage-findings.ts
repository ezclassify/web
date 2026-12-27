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

/**
 * Whether a marking somebody wrote was refused, so nothing it goes into stands.
 * A blank marking contributes nothing and refuses nothing.
 */
export function refusedContributor(state: {
    rendered: string;
    valid: boolean;
    errors: readonly RuleFinding[];
}): boolean {
    return state.rendered.trim() !== '' && !validApartFromCoverage(state);
}
