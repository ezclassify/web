/**
 * Tests for applyGuideWrites: a write set applied to the text it came from, all
 * or none, by UTF-8 byte offsets. The texts and edits here are data; the helper
 * reads none of them as a marking.
 */

import { describe, it, expect } from 'vitest';
import type { GuideEdit, GuideWriteSet } from '@ezclassify/types';
import { applyGuideWrites } from './guide-writes';

/** The UTF-8 byte offset of `part` in `text`. */
function byteAt(text: string, part: string, from = 0): number {
    const at = text.indexOf(part, from);
    if (at < 0) throw new Error(`${part} is not in the text`);
    return new TextEncoder().encode(text.slice(0, at)).length;
}

/** An edit replacing the first `replaces` at or after `from` with `text`. */
function replace(
    source: string,
    replaces: string,
    text: string,
    scopeId = 'scope',
    from = 0,
): GuideEdit {
    const start = byteAt(source, replaces, from);
    return {
        scopeId,
        target: {
            start,
            end: start + new TextEncoder().encode(replaces).length,
        },
        replaces,
        text,
        assertions: [],
    };
}

/** An edit inserting `text` at byte offset `at`. */
function insert(at: number, text: string, scopeId = 'scope'): GuideEdit {
    return {
        scopeId,
        target: { start: at, end: at },
        replaces: '',
        text,
        assertions: [],
    };
}

function set(...edits: GuideEdit[]): GuideWriteSet {
    return { writable: true, edits, refused: [] };
}

describe('applyGuideWrites', () => {
    it('applies every edit and keeps the text between them', () => {
        const text = 'HEAD\n\n(A) one.\n\n(B) two.\n\nHEAD';
        const result = applyGuideWrites(
            text,
            set(
                replace(text, 'HEAD', 'TOP', 'document'),
                replace(text, '(A) ', '(AA) ', 'part-1'),
                replace(text, 'HEAD', 'TOP', 'document', 5),
            ),
        );
        expect(result).toEqual({
            status: 'applied',
            text: 'TOP\n\n(AA) one.\n\n(B) two.\n\nTOP',
            elsewhere: [],
        });
    });

    it('applies edits listed in any order, as offsets into the original text', () => {
        const text = 'one two three';
        const result = applyGuideWrites(
            text,
            set(
                replace(text, 'three', '3'),
                replace(text, 'one', 'ONE!'),
                replace(text, 'two', ''),
            ),
        );
        expect(result).toMatchObject({ text: 'ONE!  3' });
    });

    it('counts targets in UTF-8 bytes, not UTF-16 code units', () => {
        const text = 'Café \u{1F600} résumé end';
        const result = applyGuideWrites(
            text,
            set(replace(text, 'résumé', 'CV'), insert(0, '> ')),
        );
        expect(result).toMatchObject({
            text: '> Café \u{1F600} CV end',
        });
    });

    it('inserts where start equals end, keeping the listed order at one point', () => {
        const text = 'body';
        const result = applyGuideWrites(
            text,
            set(insert(0, 'first '), insert(0, 'second '), insert(4, '.')),
        );
        expect(result).toMatchObject({ text: 'first second body.' });
    });

    it('applies an insert that touches a replaced range', () => {
        const text = 'ab';
        const result = applyGuideWrites(
            text,
            set(replace(text, 'a', 'A'), insert(1, '-')),
        );
        expect(result).toMatchObject({ text: 'A-b' });
    });

    it('writes each text exactly as given', () => {
        const text = 'x';
        const written = '  (É)\n\twith  spaces  ';
        expect(
            applyGuideWrites(text, set(replace(text, 'x', written))),
        ).toMatchObject({ text: written });
    });

    it('hands back the edits with no target for the host to write elsewhere, and applies the rest', () => {
        const text = 'abc';
        const elsewhere: GuideEdit = {
            scopeId: 'field',
            target: null,
            replaces: '',
            text: 'kept by the host',
            assertions: [],
        };
        expect(
            applyGuideWrites(text, set(elsewhere, replace(text, 'b', 'B'))),
        ).toEqual({ status: 'applied', text: 'aBc', elsewhere: [elsewhere] });
    });

    it('returns the text unchanged for a writable set with no edits', () => {
        expect(applyGuideWrites('same', set())).toEqual({
            status: 'applied',
            text: 'same',
            elsewhere: [],
        });
    });

    it('applies nothing from a set that is not writable', () => {
        const text = 'abc';
        expect(
            applyGuideWrites(text, {
                writable: false,
                edits: [replace(text, 'a', 'A')],
                refused: [{ scopeId: 'document', errors: [] }],
            }),
        ).toEqual({ status: 'not-writable' });
    });

    describe('the scopes the host holds', () => {
        /** An edit for a held scope: no target, replacing what it holds. */
        const heldEdit = (scopeId: string, replaces: string): GuideEdit => ({
            scopeId,
            target: null,
            replaces,
            text: 'NEW',
            assertions: [],
        });

        it('applies the set when the host still holds what each held edit replaces', () => {
            const text = 'abc';
            const edit = heldEdit('banner', 'OLD');
            expect(
                applyGuideWrites(text, set(edit, replace(text, 'b', 'B')), [
                    { scopeId: 'other', text: 'X' },
                    { scopeId: 'banner', text: 'OLD' },
                ]),
            ).toEqual({ status: 'applied', text: 'aBc', elsewhere: [edit] });
        });

        it('matches an empty held text against an empty replaces', () => {
            const edit = heldEdit('record', '');
            expect(
                applyGuideWrites('abc', set(edit), [
                    { scopeId: 'record', text: '' },
                ]),
            ).toMatchObject({ status: 'applied', elsewhere: [edit] });
        });

        it('is stale when the host holds something else for the scope now, and applies nothing', () => {
            const text = 'abc';
            expect(
                applyGuideWrites(
                    text,
                    set(replace(text, 'b', 'B'), heldEdit('banner', 'OLD')),
                    [{ scopeId: 'banner', text: 'EDITED' }],
                ),
            ).toEqual({ status: 'stale' });
        });

        it('is stale when the host no longer holds the scope', () => {
            expect(
                applyGuideWrites('abc', set(heldEdit('banner', 'OLD')), []),
            ).toEqual({ status: 'stale' });
        });

        it('leaves held edits unchecked when the host passes no held scopes', () => {
            const edit = heldEdit('banner', 'OLD');
            expect(applyGuideWrites('abc', set(edit))).toEqual({
                status: 'applied',
                text: 'abc',
                elsewhere: [edit],
            });
        });
    });

    describe('a stale set, which applies nothing', () => {
        it('is stale when the text no longer holds what an edit replaces', () => {
            const original = 'the old mark';
            const edit = replace(original, 'old', 'new');
            expect(
                applyGuideWrites(
                    'the odd mark',
                    set(replace('the odd mark', 'the', 'THE'), edit),
                ),
            ).toEqual({ status: 'stale' });
        });

        it('is stale when the replaced text moved, even though it is still in the text', () => {
            const original = 'mark body';
            const edit = replace(original, 'mark', 'MARK');
            expect(applyGuideWrites(`new ${original}`, set(edit))).toEqual({
                status: 'stale',
            });
        });

        it('is stale when a target lies outside the text', () => {
            expect(applyGuideWrites('short', set(insert(6, 'x')))).toEqual({
                status: 'stale',
            });
        });

        it('is stale when a target is not a whole number or runs backward', () => {
            expect(
                applyGuideWrites(
                    'abc',
                    set({
                        scopeId: 's',
                        target: { start: 0.5, end: 1 },
                        replaces: 'a',
                        text: 'A',
                        assertions: [],
                    }),
                ),
            ).toEqual({ status: 'stale' });
            expect(
                applyGuideWrites(
                    'abc',
                    set({
                        scopeId: 's',
                        target: { start: 2, end: 1 },
                        replaces: '',
                        text: 'A',
                        assertions: [],
                    }),
                ),
            ).toEqual({ status: 'stale' });
        });

        it('is stale when an insert falls inside a character', () => {
            // Byte 1 is inside the two bytes of the first character.
            expect(applyGuideWrites('éa', set(insert(1, 'x')))).toEqual({
                status: 'stale',
            });
        });

        it('is stale when two edits share a byte', () => {
            const text = 'abcd';
            expect(
                applyGuideWrites(
                    text,
                    set(replace(text, 'abc', 'X'), replace(text, 'cd', 'Y')),
                ),
            ).toEqual({ status: 'stale' });
        });

        it('is stale when an insert falls inside a replaced range', () => {
            const text = 'abcd';
            expect(
                applyGuideWrites(
                    text,
                    set(replace(text, 'abc', 'X'), insert(2, '-')),
                ),
            ).toEqual({ status: 'stale' });
        });
    });
});
