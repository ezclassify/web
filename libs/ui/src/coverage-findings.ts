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
