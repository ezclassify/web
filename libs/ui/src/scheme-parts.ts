/**
 * Whether a scheme declares parts, read from its public view. The view says
 * `hasParts: false` for a scheme with no parts: nothing in it is read as a part,
 * so the ui offers no part field and no part-of control. A view that does not
 * say (an adapter built before the field existed, a test double) leaves parts
 * available; the engine's own refusal is what rejects a part read under a
 * scheme with none.
 *
 * @param scheme - A scheme view, or anything carrying its `hasParts`
 * @returns False only when the scheme says it has no parts
 */
export function schemeHasParts(
    scheme: { readonly hasParts?: boolean } | null | undefined,
): boolean {
    return scheme?.hasParts !== false;
}
