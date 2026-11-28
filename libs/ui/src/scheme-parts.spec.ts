import { describe, expect, it } from 'vitest';
import { schemeHasParts } from './scheme-parts';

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
