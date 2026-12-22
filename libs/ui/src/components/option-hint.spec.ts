import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { attachOptionHint, optionHintOf, OPTION_HINT_CUE } from './option-hint';
import { cleanupTooltipForRoot } from './tooltip-manager';

describe('attachOptionHint', () => {
    let root: HTMLDivElement;
    const tooltip = () =>
        document.body.querySelector<HTMLElement>('.ez-tooltip');

    beforeEach(() => {
        vi.useFakeTimers();
        root = document.createElement('div');
        document.body.appendChild(root);
    });

    afterEach(() => {
        cleanupTooltipForRoot(root);
        root.remove();
        vi.useRealTimers();
    });

    function option(title?: string): HTMLButtonElement {
        const button = document.createElement('button');
        button.textContent = 'SX';
        if (title) button.title = title;
        root.appendChild(button);
        return button;
    }

    it('describes the option with its hint, never names it, and adds nothing visible but a cue', () => {
        const button = option();
        attachOptionHint({ target: button, hint: 'Also needs SEALED', root });
        const text = button.querySelector<HTMLElement>('[id]')!;
        expect(text.hidden).toBe(true);
        expect(text.textContent).toBe('Also needs SEALED');
        expect(button.getAttribute('aria-describedby')).toBe(text.id);
        expect(optionHintOf(button)).toBe('Also needs SEALED');
        expect(button.classList.contains(OPTION_HINT_CUE)).toBe(true);
        expect(button.innerText ?? button.textContent).toContain('SX');
    });

    it.each(['mouseenter', 'focus'])(
        'shows the hint and the option help in one tooltip on %s',
        (event) => {
            const button = option('Studio X');
            attachOptionHint({
                target: button,
                hint: 'Also needs SEALED',
                root,
            });
            expect(button.hasAttribute('title')).toBe(false);
            button.dispatchEvent(new Event(event));
            vi.runAllTimers();
            expect(tooltip()?.hidden).toBe(false);
            expect(tooltip()?.textContent).toContain('Also needs SEALED');
            expect(tooltip()?.textContent).toContain('Studio X');
        },
    );

    it('describes and shows the hint on a focusable inside the option, with the cue where the control places it', () => {
        const row = document.createElement('label');
        const box = document.createElement('input');
        box.type = 'checkbox';
        const label = document.createElement('span');
        row.append(box, label);
        root.appendChild(row);
        attachOptionHint({
            target: row,
            hint: 'Also needs SEALED',
            root,
            focusables: [box],
            cue: label,
        });
        const id = row.querySelector('span[hidden]')!.id;
        expect(box.getAttribute('aria-describedby')).toBe(id);
        expect(label.classList.contains(OPTION_HINT_CUE)).toBe(true);
        box.dispatchEvent(new Event('focus'));
        vi.runAllTimers();
        expect(tooltip()?.textContent).toContain('Also needs SEALED');
    });

    it('keeps the description but shows no tooltip or cue when tooltips are off', () => {
        const button = option('Studio X');
        attachOptionHint({
            target: button,
            hint: 'Also needs SEALED',
            root,
            visible: false,
        });
        expect(button.getAttribute('aria-describedby')).toBeTruthy();
        expect(button.classList.contains(OPTION_HINT_CUE)).toBe(false);
        expect(button.title).toBe('Studio X');
        button.dispatchEvent(new Event('focus'));
        vi.runAllTimers();
        expect(tooltip()?.hidden ?? true).toBe(true);
    });
});
