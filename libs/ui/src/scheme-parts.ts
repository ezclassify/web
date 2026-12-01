import type { ProcessingContext, SchemePublicView } from '@ezclassify/types';

/** What a scheme view says about parts: its `hasParts`, when it carries one. */
export type SchemePartsView = Partial<Pick<SchemePublicView, 'hasParts'>>;

/**
 * Whether a scheme declares parts, read from its public view. The view says
 * `hasParts: false` for a scheme with no parts, and the ui then offers none of
 * its own part affordances and reads every marking as a whole (see
 * {@link contextUnderScheme}). A view that does not carry the field, as an older
 * server sends, means the scheme has parts.
 *
 * @param scheme - A scheme view, or anything carrying its `hasParts`
 * @returns False only when the scheme says it has no parts
 */
export function schemeHasParts(
    scheme: SchemePartsView | null | undefined,
): boolean {
    return scheme?.hasParts !== false;
}

/**
 * The context a marking is read in under a scheme, given the part context its
 * place on the page declares. A scheme with parts reads it as declared. A
 * scheme with no parts has no part role to read it in, so the marking is read
 * with no context, which the engine reads as a whole. What the page declares
 * still says which marking has to cover it; the callers keep that as a coverage
 * check.
 *
 * @param scheme - The scheme view the marking is read under
 * @param declared - The part context the marking's place declares, if any
 * @returns `declared`, or undefined under a scheme with no parts
 */
export function contextUnderScheme<C extends ProcessingContext>(
    scheme: SchemePartsView | null | undefined,
    declared: C | undefined,
): C | undefined {
    return schemeHasParts(scheme) ? declared : undefined;
}
