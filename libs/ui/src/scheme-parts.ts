import type {
    MarkingDocument,
    ProcessingRole,
    SchemePublicView,
} from '@ezclassify/types';

/** The role and surrounding document sent with a field’s marking. */
export interface MarkingPlacement {
    role?: ProcessingRole;
    document?: MarkingDocument;
}

/** What a scheme view says about parts: its `hasParts`, when it carries one. */
export type SchemePartsView = Partial<Pick<SchemePublicView, 'hasParts'>>;

/**
 * Whether a scheme declares parts, read from its public view. The view says
 * `hasParts: false` for a scheme with no parts, and the ui then offers none of
 * its own part affordances and reads every marking as a whole (see
 * {@link placementUnderScheme}). Until the scheme view arrives, keep the
 * placement the host declared.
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
 * Preserve the host's declared role and document when a scheme supports parts.
 * Otherwise read every marking as a whole and let the caller check coverage.
 */
export function placementUnderScheme<C extends MarkingPlacement>(
    scheme: SchemePartsView | null | undefined,
    declared: C | undefined,
): C | undefined {
    return schemeHasParts(scheme) ? declared : undefined;
}
