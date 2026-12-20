import type { Fix, ValidationError } from '@ezclassify/types';
import { assertionFactKey } from '../assertion-identity';

/** A field shows only the errors a fix clears in this view of its report. */
export function fixesForErrors(
    fixes: readonly Fix[],
    errors: readonly ValidationError[],
): Fix[] {
    const ids = new Set(errors.map(({ id }) => id));
    return fixes.flatMap((fix) => {
        const resolves = fix.resolves.filter((id) => ids.has(id));
        return resolves.length === 0
            ? []
            : resolves.length === fix.resolves.length
              ? [fix]
              : [{ ...fix, resolves }];
    });
}

interface Findings {
    errors: ValidationError[];
    proposedFixes?: Fix[];
}

function attribution(error: ValidationError): string {
    return JSON.stringify([
        error.kind,
        error.ruleId,
        error.categoryId,
        error.partIndex,
        error.assertionIndex,
        error.affectedConcepts?.map(assertionFactKey).sort(),
    ]);
}

/**
 * A field and its whole have separate report-local ids. Match overlapping
 * errors once per occurrence and translate each whole fix to the displayed ids,
 * including when the two reports used the same id for different errors.
 */
export function withWholeFindings<T extends Findings>(
    field: T,
    whole: Required<Findings>,
): T {
    const errors = [...field.errors];
    const taken = new Set(errors.map(({ id }) => id));
    const here = new Map<string, string[]>();
    for (const error of field.errors) {
        const key = attribution(error);
        const ids = here.get(key);
        if (ids) ids.push(error.id);
        else here.set(key, [error.id]);
    }
    const displayed = new Map<string, string>();
    for (const error of whole.errors) {
        const match = here.get(attribution(error))?.shift();
        if (match !== undefined) {
            displayed.set(error.id, match);
            continue;
        }
        let id = error.id;
        while (taken.has(id)) id = 'whole/' + id;
        taken.add(id);
        displayed.set(error.id, id);
        errors.push({ ...error, id });
    }
    const result = { ...field, errors, valid: false };
    if (!field.proposedFixes) return result;
    const fixes = [...field.proposedFixes];
    const known = new Set(fixes.map((fix) => JSON.stringify(fix)));
    for (const fix of whole.proposedFixes) {
        const resolves = fix.resolves.flatMap((id) => displayed.get(id) ?? []);
        const mapped = { ...fix, resolves };
        if (resolves.length && !known.has(JSON.stringify(mapped)))
            fixes.push(mapped);
    }
    return { ...result, proposedFixes: fixes };
}
