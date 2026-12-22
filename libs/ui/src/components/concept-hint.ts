import type { ConceptView } from '@ezclassify/types';
import { markedLabel } from '../concept-marking';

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
    const lines = [conceptHintHeading(category, name), definition, why].filter(
        (line): line is string => Boolean(line),
    );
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
