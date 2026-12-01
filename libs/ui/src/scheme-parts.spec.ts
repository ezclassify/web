import { describe, expect, it } from 'vitest';
import { contextUnderScheme, schemeHasParts } from './scheme-parts';

describe('schemeHasParts', () => {
    it('is false only when the scheme view says it has no parts', () => {
        expect(schemeHasParts({ hasParts: false })).toBe(false);
        expect(schemeHasParts({ hasParts: true })).toBe(true);
    });

    it('leaves parts available when the view does not say', () => {
        expect(schemeHasParts({})).toBe(true);
        expect(schemeHasParts(undefined)).toBe(true);
        expect(schemeHasParts(null)).toBe(true);
    });
});

describe('contextUnderScheme', () => {
    const declared = {
        role: 'part' as const,
        partOf: { rendered: 'whole text' },
    };

    it('keeps the declared part context under a scheme with parts', () => {
        expect(contextUnderScheme({ hasParts: true }, declared)).toBe(declared);
        expect(contextUnderScheme({}, declared)).toBe(declared);
        expect(contextUnderScheme(undefined, declared)).toBe(declared);
    });

    it('reads with no context under a scheme with no parts', () => {
        expect(
            contextUnderScheme({ hasParts: false }, declared),
        ).toBeUndefined();
        expect(
            contextUnderScheme({ hasParts: false }, undefined),
        ).toBeUndefined();
    });
});
