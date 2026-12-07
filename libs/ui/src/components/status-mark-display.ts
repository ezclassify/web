/**
 * StatusMark: the EzClassify status glyph outside a marking field.
 *
 * Draws the same 3-bar-plus-sparkle mark every enhanced field carries, from the
 * same glyph and stylesheet, so a host can show it in its own chrome (a pane
 * header, a toolbar, a status line). It needs no Context and no marking. The
 * mark is a static image: it takes no focus, opens nothing and is never a
 * control.
 *
 * - `neutral`: the muted glyph, nothing to report.
 * - `live`: the strong glyph, the theme's text color on a light palette and gold
 *   on a dark one.
 * - `error`: the whole glyph in the error color.
 *
 * Colors come from the same tokens as the field mark, so the glyph follows the
 * host's light and dark themes and, under forced colors, the system palette.
 */

import { fill, t } from '../i18n';
import { injectDefaultStyles } from '../styles';
import { adoptStylesOnce } from '../styles/adopt';
import statusMarkCss from './status-mark.css?inline';
import { buildMarkSvg } from './status-mark';

/** What the mark reports. */
export type StatusMarkState = 'neutral' | 'live' | 'error';

/** The complete description of what a {@link StatusMark} shows. */
export interface StatusMarkProps {
    /** What the mark reports. Default: `neutral`. */
    state?: StatusMarkState;
    /**
     * A number shown beside the glyph, such as how many items need attention. A
     * positive integer; zero or unset shows none.
     */
    count?: number;
    /**
     * The mark's accessible name, in the host's language. A count is read after
     * it. Default: the product name.
     */
    label?: string;
}

const STATES: readonly StatusMarkState[] = ['neutral', 'live', 'error'];

/** The field mark's own state class for each reported state. */
function stateClass(state: StatusMarkState, hasCount: boolean): string {
    if (state === 'error') return 'ez-status-mark--error';
    if (state === 'neutral') return 'ez-status-mark--quiet';
    return hasCount ? 'ez-status-mark--unseen' : 'ez-status-mark--seen';
}

/** Reject a description the mark cannot draw, naming what is wrong. */
function validate(props: StatusMarkProps): void {
    const { state, count, label } = props;
    if (state !== undefined && !STATES.includes(state))
        throw new TypeError(
            `StatusMark state must be one of ${STATES.join(', ')}; got ${JSON.stringify(state)}.`,
        );
    if (
        count !== undefined &&
        (typeof count !== 'number' || !Number.isInteger(count) || count < 0)
    )
        throw new RangeError(
            `StatusMark count must be a non-negative integer; got ${String(count)}.`,
        );
    if (label !== undefined && typeof label !== 'string')
        throw new TypeError('StatusMark label must be a string.');
}

/**
 * Shows the status mark inside a host element.
 *
 * ```ts
 * const mark = new StatusMark();
 * mark.init(document.querySelector('#pane-header')!, { state: 'live' });
 * mark.update({ state: 'error', label: 'Checking stopped' });
 * mark.destroy();
 * ```
 */
export class StatusMark {
    private element: HTMLElement | null = null;
    private count: HTMLElement | null = null;

    /**
     * Draw the mark as the last child of `container`. Calling it again redraws
     * with the new description.
     *
     * @param container - The element that holds the mark
     * @param props - What the mark shows
     * @throws TypeError or RangeError when `props` describes nothing drawable
     */
    init(container: HTMLElement, props: StatusMarkProps = {}): void {
        validate(props);
        this.destroy();
        injectDefaultStyles(container);
        adoptStylesOnce(statusMarkCss, container);
        const element = document.createElement('span');
        element.setAttribute('role', 'img');
        const count = document.createElement('span');
        count.className = 'ez-status-mark__count';
        count.setAttribute('aria-hidden', 'true');
        element.innerHTML = buildMarkSvg();
        element.prepend(count);
        container.appendChild(element);
        this.element = element;
        this.count = count;
        this.update(props);
    }

    /**
     * Show a new description. It replaces the previous one whole: a property
     * left out returns to its default.
     *
     * @param props - What the mark shows
     * @throws TypeError or RangeError when `props` describes nothing drawable
     */
    update(props: StatusMarkProps): void {
        const { element, count } = this;
        if (!element || !count) return;
        validate(props);
        const state = props.state ?? 'neutral';
        const shown = props.count ?? 0;
        element.className = `ez-status-mark ez-status-mark--chrome ez-status-mark--static ${stateClass(state, shown > 0)}`;
        count.textContent = shown > 0 ? String(shown) : '';
        const label = props.label ?? t('mark.standaloneLabel');
        element.setAttribute(
            'aria-label',
            shown > 0
                ? fill(t('mark.standaloneCount'), {
                      label,
                      count: String(shown),
                  })
                : label,
        );
    }

    /** Remove the mark. */
    destroy(): void {
        this.element?.remove();
        this.element = null;
        this.count = null;
    }
}
