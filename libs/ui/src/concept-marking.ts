import type { ConceptView } from '@ezclassify/types';

type Marks = Pick<ConceptView, 'marking' | 'viewsMarking' | 'membersMarking'>;

/**
 * Prefix a reference label with the authored part marking. Only use this on
 * presentation text. A spelling sent back to the engine stays verbatim.
 */
export function markedLabel(
    concept: Marks | undefined,
    label: string,
    field: 'marking' | 'viewsMarking' | 'membersMarking' = 'marking',
): string {
    const mark = concept?.[field]?.trim() || concept?.marking?.trim();
    return mark && label && label !== mark && !label.startsWith(mark + ' ')
        ? `${mark} ${label}`
        : label;
}

/** A picker may receive a placeholder, input label or name instead of a view. */
export function markedSpelling(
    concept: ConceptView | undefined,
    text: string,
): string {
    if (!concept?.viewsMarking) return markedLabel(concept, text);
    return markedLabel(
        concept,
        text,
        Object.values(concept.views).includes(text)
            ? 'viewsMarking'
            : 'marking',
    );
}

/** Mark the displayed prompt while leaving the input and its encoding alone. */
export function markedPrompt(concept: ConceptView): ConceptView['textInput'] {
    const prompt = concept.textInput;
    if (!concept.marking || !prompt) return prompt;
    return {
        ...prompt,
        ...(prompt.label ? { label: markedLabel(concept, prompt.label) } : {}),
        ...(prompt.placeholder
            ? { placeholder: markedLabel(concept, prompt.placeholder) }
            : {}),
    };
}
