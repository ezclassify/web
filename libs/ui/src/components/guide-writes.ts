/**
 * Apply a guide write set to the text it was computed from.
 *
 * A host whose document is one plain string applies the runtime's edits with
 * this instead of splicing them by hand. It does what the write set asks and
 * nothing else: it never reads, builds or adjusts a marking.
 */

import type {
    DocumentHeldScope,
    GuideEdit,
    GuideWriteSet,
} from '@ezclassify/types';

/**
 * What {@link applyGuideWrites} did.
 *
 * - `applied`: every edit with a target was applied. `text` is the new document.
 *   `elsewhere` holds the edits whose `target` is null: the edits for the
 *   scopes the host submitted as `held`. The host writes each `text` to the
 *   place it holds that scope, or fills that place from its `assertions`.
 * - `stale`: the text no longer holds what an edit replaces at its target, a
 *   target does not fit the text, or, when `held` is given, the host no longer
 *   holds what an edit with no target replaces. Nothing was applied: audit
 *   again and apply the new set.
 * - `not-writable`: the set is not writable. Nothing was applied; show its
 *   `refused` scopes.
 */
export type GuideWriteApplication =
    | { status: 'applied'; text: string; elsewhere: GuideEdit[] }
    | { status: 'stale' }
    | { status: 'not-writable' };

/** Whether a byte begins a UTF-8 character (is not a continuation byte). */
function startsCharacter(bytes: Uint8Array, at: number): boolean {
    return at === bytes.length || (bytes[at] & 0xc0) !== 0x80;
}

/**
 * Apply every edit of a writable set to `text`, all or none.
 *
 * Targets are UTF-8 byte offsets into the text the runtime audited. Each edit
 * is checked against the text before anything is written: its target must lie
 * inside the text on character boundaries, must not overlap another edit's, and
 * must hold exactly `replaces`. The edits are then applied from the end of the
 * text toward its start, so no edit moves another's offsets. Inserts at the
 * same point keep the order the set lists them in.
 *
 * With `held`, each edit with no target is checked too: the host must still
 * hold a scope with that id whose text is exactly the edit's `replaces`.
 *
 * @param text - The document exactly as it was submitted for the audit the set
 *   came from, or as it stands now when the host has not changed it since
 * @param writes - The audit's `guideAssessment.writes`
 * @param held - The scopes the host holds now, as it submits them
 * @returns See {@link GuideWriteApplication}
 */
export function applyGuideWrites(
    text: string,
    writes: GuideWriteSet,
    held?: readonly DocumentHeldScope[],
): GuideWriteApplication {
    if (!writes.writable) return { status: 'not-writable' };
    const encoder = new TextEncoder();
    const bytes = encoder.encode(text);
    const placed: { edit: GuideEdit; index: number }[] = [];
    const elsewhere: GuideEdit[] = [];
    writes.edits.forEach((edit, index) => {
        if (edit.target === null) elsewhere.push(edit);
        else placed.push({ edit, index });
    });

    if (held) {
        for (const edit of elsewhere) {
            const scope = held.find((h) => h.scopeId === edit.scopeId);
            if (!scope || scope.text !== edit.replaces)
                return { status: 'stale' };
        }
    }

    for (const { edit } of placed) {
        const { start, end } = edit.target!;
        if (
            !Number.isInteger(start) ||
            !Number.isInteger(end) ||
            start < 0 ||
            end < start ||
            end > bytes.length ||
            !startsCharacter(bytes, start) ||
            !startsCharacter(bytes, end)
        )
            return { status: 'stale' };
        const expected = encoder.encode(edit.replaces);
        if (expected.length !== end - start) return { status: 'stale' };
        for (let i = 0; i < expected.length; i++)
            if (bytes[start + i] !== expected[i]) return { status: 'stale' };
    }

    // From the end toward the start; at one insert point, the later listed
    // edit first, so the earlier one ends up before it.
    placed.sort(
        (a, b) =>
            b.edit.target!.start - a.edit.target!.start ||
            b.edit.target!.end - a.edit.target!.end ||
            b.index - a.index,
    );
    for (let i = 1; i < placed.length; i++) {
        const later = placed[i - 1].edit.target!;
        const earlier = placed[i].edit.target!;
        // Two ranges may touch but never share a byte, and an insert may not
        // fall inside a replaced range.
        if (earlier.end > later.start) return { status: 'stale' };
    }

    const pieces: Uint8Array[] = [];
    let cursor = bytes.length;
    for (const { edit } of placed) {
        const { start, end } = edit.target!;
        pieces.push(bytes.subarray(end, cursor));
        pieces.push(encoder.encode(edit.text));
        cursor = start;
    }
    pieces.push(bytes.subarray(0, cursor));
    pieces.reverse();
    const length = pieces.reduce((sum, piece) => sum + piece.length, 0);
    const out = new Uint8Array(length);
    let at = 0;
    for (const piece of pieces) {
        out.set(piece, at);
        at += piece.length;
    }
    return {
        status: 'applied',
        text: new TextDecoder().decode(out),
        elsewhere,
    };
}
