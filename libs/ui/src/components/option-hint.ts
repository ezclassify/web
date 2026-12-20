/**
 * The note an option carries about what choosing it would also need. The option
 * keeps its own size: a small cue marks it, the note shows in the shared
 * tooltip on hover and keyboard focus, and assistive technology reads it as the
 * option's description. The note never blocks the choice.
 */
import { attachTooltip } from './tooltip-manager';

let sequence = 0;

/** Class on the element that carries the cue; one shared rule draws it. */
export const OPTION_HINT_CUE = 'ez-option-hinted';

/** Class on the hidden element that holds the note's text. */
export const OPTION_HINT_TEXT = 'ez-option-hint';

/** Where an option's note goes. */
export interface OptionHintTarget {
    /** What shows the tooltip on hover and focus, and holds the note's text. */
    readonly target: HTMLElement;
    /** The note itself, as the engine words it. */
    readonly hint: string;
    /** The root the tooltip belongs to, as the control's other tooltips use. */
    readonly root?: HTMLElement;
    /**
     * Other elements that take focus for the option, such as a checkbox inside
     * its row. Each is described by the note and shows the tooltip on focus.
     * The target is always one of them.
     */
    readonly focusables?: readonly HTMLElement[];
    /** What carries the cue; the target when absent. */
    readonly cue?: HTMLElement;
    /**
     * Whether the tooltip and cue show. Off when the host turned tooltips off;
     * the note is still the option's description.
     */
    readonly visible?: boolean;
}

/**
 * Give an option its note. The option's own native help (its `title`) moves
 * into the same tooltip after the note, so one popup shows both.
 */
export function attachOptionHint(options: OptionHintTarget): void {
    const { target, hint, root } = options;
    const focusables = [target, ...(options.focusables ?? [])];
    const text = target.ownerDocument.createElement('span');
    text.className = OPTION_HINT_TEXT;
    text.id = `ez-option-hint-${++sequence}`;
    text.hidden = true;
    text.textContent = hint;
    target.append(text);
    for (const el of focusables) {
        const described = el.getAttribute('aria-describedby');
        el.setAttribute(
            'aria-describedby',
            described ? `${text.id} ${described}` : text.id,
        );
    }
    if (options.visible === false) return;
    (options.cue ?? target).classList.add(OPTION_HINT_CUE);
    const help = focusables.map((el) => el.title).find(Boolean);
    for (const el of focusables) el.removeAttribute('title');
    const content = () => (help ? `${hint}\n${help}` : hint);
    for (const el of new Set(focusables)) attachTooltip(el, content, root);
}

/** The note an option carries, or undefined. */
export function optionHintOf(el: Element): string | undefined {
    return (
        el.querySelector(`:scope > .${OPTION_HINT_TEXT}`)?.textContent ??
        undefined
    );
}
