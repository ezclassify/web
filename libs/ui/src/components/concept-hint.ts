import type { ConceptView, SchemePublicView } from '@ezclassify/types';
import type { Phrase } from '../attached-phrases';
import { markedLabel } from '../concept-marking';
import { categoryById, conceptById } from '../scheme-lookup';

/** The heading shared by concept tooltips and detail panels. */
export function conceptHintHeading(category: string, name: string): string {
    return category ? `${category}: ${name}` : name;
}

/** The native title and accessible explanation used by editable choices. */
export function conceptHint(
    category: string,
    name: string,
    definition: string,
    why?: string | null,
): { title: string; description: string } {
    return hintOf([conceptHintHeading(category, name), definition, why]);
}

/**
 * The hint for values a marking writes in one word: what the word is, then each
 * value it stands for.
 *
 * @param property - The concept view that names a value, as concept hints use
 */
export function phraseHint(
    phrase: Phrase,
    scheme: Pick<SchemePublicView, 'categories' | 'concepts'>,
    property?: string,
): { title: string; description: string } {
    return hintOf([
        phrase.name,
        phrase.definition,
        ...phrase.concepts.map(({ categoryId, conceptId }) => {
            const concept = conceptById(scheme.concepts, conceptId);
            return conceptHintHeading(
                categoryById(scheme.categories, categoryId)?.label ?? '',
                concept ? conceptHintName(concept, property) : conceptId,
            );
        }),
    ]);
}

function hintOf(parts: readonly (string | null | undefined)[]): {
    title: string;
    description: string;
} {
    const lines = parts.filter((line): line is string => Boolean(line));
    return {
        title: lines.join('\n'),
        description: lines
            .map((line) => (/[.!?]$/.test(line) ? line : `${line}.`))
            .join(' '),
    };
}

/** Name a hint in its configured view; value-taking views remain templates. */
export function conceptHintName(
    concept: Pick<ConceptView, 'marking' | 'viewsMarking'> & {
        id: string;
        name?: string;
        views?: Record<string, string>;
        textInput?: unknown;
    },
    view?: string,
): string {
    const named = concept.name || concept.id;
    const spelling = view && !concept.textInput && concept.views?.[view];
    return spelling
        ? markedLabel(concept, spelling, 'viewsMarking')
        : markedLabel(concept, named);
}
