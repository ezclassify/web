import { describe, expect, it } from 'vitest';
import { placementUnderScheme, schemeHasParts } from './scheme-parts';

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

describe('placementUnderScheme', () => {
    const declared = {
        role: 'part' as const,
        document: { whole: { marking: 'whole text' } },
    };

    it('keeps the declared part context under a scheme with parts', () => {
        expect(placementUnderScheme({ hasParts: true }, declared)).toBe(
            declared,
        );
        expect(placementUnderScheme({}, declared)).toBe(declared);
        expect(placementUnderScheme(undefined, declared)).toBe(declared);
    });

    it('reads with no context under a scheme with no parts', () => {
        expect(
            placementUnderScheme({ hasParts: false }, declared),
        ).toBeUndefined();
        expect(
            placementUnderScheme({ hasParts: false }, undefined),
        ).toBeUndefined();
    });
});
