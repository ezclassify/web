import type { TextSpan } from '@ezclassify/types';

/** A range in a browser string, in UTF-16 code units. */
export interface StringRange {
    start: number;
    end: number;
}

/**
 * Convert wire byte offsets to browser offsets in the exact request text. Keep
 * one index per reading so many spans cost a single pass over the text.
 *
 * @param text - The source string of the spans
 */
export function textOffsets(text: string): (span: TextSpan) => StringRange {
    let index: Uint32Array | undefined;
    const offset = (byte: number) => {
        if (!index) {
            const bytes = new TextEncoder().encode(text);
            index = new Uint32Array(bytes.length + 1);
            let units = 0;
            for (let i = 0; i < bytes.length; ++i) {
                if ((bytes[i] & 0xc0) === 0x80) continue;
                index[i] = units;
                units += bytes[i] >= 0xf0 ? 2 : 1;
            }
            index[bytes.length] = units;
        }
        const value = index[byte];
        if (byte !== 0 && !value)
            throw new RangeError(
                'Offset is not a UTF-8 boundary in the source text.',
            );
        return value;
    };
    return ({ start, end }) => {
        if (end < start) throw new RangeError('Span ends before it starts.');
        return { start: offset(start), end: offset(end) };
    };
}
