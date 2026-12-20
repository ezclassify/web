import { describe, expect, it } from 'vitest';
import { textOffsets } from './text-offsets';

describe('textOffsets', () => {
    it('preserves exact text across accented, astral and combining characters', () => {
        const text = '\ufeffÉ🥐e\u0301 (A)';
        const range = textOffsets(text);
        const mark = range({ start: 13, end: 16 });
        expect(text.slice(mark.start, mark.end)).toBe('(A)');
        const accent = range({ start: 9, end: 12 });
        expect(text.slice(accent.start, accent.end)).toBe('e\u0301');
        expect(range({ start: 5, end: 9 })).toEqual({ start: 2, end: 4 });
    });
    it('refuses a range that splits a character or leaves the source', () => {
        const range = textOffsets('É');
        expect(() => range({ start: 1, end: 2 })).toThrow(RangeError);
        expect(() => range({ start: 0, end: 3 })).toThrow(RangeError);
        expect(() => range({ start: 2, end: 0 })).toThrow(RangeError);
    });
});
