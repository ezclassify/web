import type { Fix, ValidationError } from '@ezclassify/types';
import { describe, expect, it } from 'vitest';
import { fixesForErrors, withWholeFindings } from './field-findings';

function error(id: string, ruleId: string): ValidationError {
    return {
        id,
        kind: 'rule',
        ruleId,
        categoryId: 'color',
        message: 'Choose another color.',
    };
}

function fix(rendered: string, ...resolves: string[]): Fix {
    return {
        rendered,
        resolves,
        message: 'Choose ' + rendered,
        keeps: [],
        removes: [],
        adds: [{ categoryId: 'color', conceptId: rendered }],
    };
}

describe('findings for one field of a whole', () => {
    it('retains only the fixes and references for errors shown here', () => {
        const both = fix('green', 'here', 'elsewhere');
        expect(
            fixesForErrors(
                [both, fix('blue', 'elsewhere')],
                [error('here', 'first')],
            ),
        ).toEqual([fix('green', 'here')]);
        expect(both.resolves).toEqual(['here', 'elsewhere']);
    });

    it('pairs identical occurrences once and keeps distinct errors with the same message and local id', () => {
        const field = {
            valid: false,
            errors: [error('1', 'first')],
            proposedFixes: [fix('green', '1')],
        };
        const whole = {
            errors: [
                error('1', 'second'),
                error('2', 'first'),
                error('3', 'first'),
            ],
            proposedFixes: [
                fix('blue', '1'),
                fix('green', '2'),
                fix('pink', '2', '3'),
            ],
        };
        const merged = withWholeFindings(field, whole);
        expect(merged.errors.map(({ ruleId }) => ruleId)).toEqual([
            'first',
            'second',
            'first',
        ]);
        const ids = merged.errors.map(({ id }) => id);
        expect(new Set(ids).size).toBe(3);
        expect(merged.proposedFixes).toEqual([
            fix('green', ids[0]),
            fix('blue', ids[1]),
            fix('pink', ids[0], ids[2]),
        ]);
        expect(whole.proposedFixes[0].resolves).toEqual(['1']);
    });

    it('distinguishes different rejected values in the same category', () => {
        const rejected = (value: string) => ({
            id: '1',
            kind: 'invalid-assertion-value',
            categoryId: 'name',
            message: 'Correct the name.',
            affectedConcepts: [
                { categoryId: 'name', conceptId: 'value', value },
            ],
        });
        const merged = withWholeFindings(
            { valid: false, errors: [rejected('one')] },
            { errors: [rejected('two')], proposedFixes: [] },
        );
        expect(
            merged.errors.map(
                ({ affectedConcepts }) => affectedConcepts[0].value,
            ),
        ).toEqual(['one', 'two']);
    });
});
