import type { SchemePublicView } from '@ezclassify/types';

/**
 * Whether a scheme declares parts, read from its public view. The view says
 * `hasParts: false` for a scheme with no parts, and the ui then offers none of
 * its own part affordances. A view that does not carry the field, as an older
 * server sends, means the scheme has parts. A part the host declares is asked
 * of the engine either way, and the engine decides.
 *
 * @param scheme - A scheme view, or anything carrying its `hasParts`
 * @returns False only when the scheme says it has no parts
 */
export function schemeHasParts(
    scheme: Partial<Pick<SchemePublicView, 'hasParts'>> | null | undefined,
): boolean {
    return scheme?.hasParts !== false;
}
