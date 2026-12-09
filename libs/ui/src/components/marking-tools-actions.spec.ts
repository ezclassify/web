/**
 * The actions a field's tools take, whoever asks: the mark's press, the
 * keyboard shortcut and a host's own call all run the same open and close, and
 * focus returns to the element that asked.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureStatusMark, statusMarkTools } from './status-mark';
import { cleanupTooltipForRoot } from './tooltip-manager';

let wrap: HTMLDivElement;
let input: HTMLInputElement;
let invoker: HTMLButtonElement;
let mark: HTMLElement;

function popover(): HTMLElement {
    return document.getElementById(mark.getAttribute('aria-describedby')!)!;
}

function shortcut(target: HTMLElement): void {
    target.dispatchEvent(
        new KeyboardEvent('keydown', {
            key: 'Enter',
            ctrlKey: true,
            shiftKey: true,
            bubbles: true,
            cancelable: true,
        }),
    );
}

beforeEach(() => {
    Object.defineProperty(window, 'matchMedia', {
        writable: true,
        configurable: true,
        value: (query: string) => ({
            matches: false,
            media: query,
            addListener: () => {},
            removeListener: () => {},
            addEventListener: () => {},
            removeEventListener: () => {},
            dispatchEvent: () => false,
        }),
    });
    document.body.innerHTML = '';
    wrap = document.createElement('div');
    input = document.createElement('input');
    invoker = document.createElement('button');
    invoker.textContent = 'Open the helper';
    wrap.appendChild(input);
    document.body.append(wrap, invoker);
    mark = ensureStatusMark(wrap, { shape: 'chrome', tools: true });
});

afterEach(() => {
    cleanupTooltipForRoot(document.body);
    document.body.innerHTML = '';
});

describe('opening the tools by action', () => {
    it('opens them and puts focus inside', () => {
        expect(statusMarkTools(wrap)!.open()).toBe(true);
        expect(mark.getAttribute('aria-expanded')).toBe('true');
        expect(popover().hidden).toBe(false);
        expect(popover().contains(document.activeElement)).toBe(true);
    });

    it('answers true again when they are already open, without reopening', () => {
        const actions = statusMarkTools(wrap)!;
        actions.open();
        const tip = popover();
        expect(actions.open()).toBe(true);
        expect(popover()).toBe(tip);
        expect(tip.contains(document.activeElement)).toBe(true);
    });

    it('is the same actions object the shortcut and the press use', () => {
        expect(statusMarkTools(wrap)).toBe(statusMarkTools(wrap));
        expect(statusMarkTools(document.createElement('div'))).toBeUndefined();
    });

    it('is absent on a mark without tools', () => {
        const plain = document.createElement('div');
        document.body.appendChild(plain);
        ensureStatusMark(plain, { shape: 'chrome' });
        expect(statusMarkTools(plain)).toBeUndefined();
    });
});

describe('closing the tools by action', () => {
    it('closes them and returns focus to the element that was focused to open', () => {
        const actions = statusMarkTools(wrap)!;
        invoker.focus();
        actions.open();
        const tip = popover();
        expect(tip.contains(document.activeElement)).toBe(true);
        expect(actions.close()).toBe(true);
        expect(mark.getAttribute('aria-expanded')).toBe('false');
        expect(tip.hidden).toBe(true);
        expect(document.activeElement).toBe(invoker);
    });

    it('returns focus to the element the host names', () => {
        const other = document.createElement('button');
        document.body.appendChild(other);
        const actions = statusMarkTools(wrap)!;
        invoker.focus();
        actions.open(other);
        actions.close();
        expect(document.activeElement).toBe(other);
    });

    it('returns focus to the mark when nothing outside the field asked', () => {
        const actions = statusMarkTools(wrap)!;
        input.focus();
        actions.open();
        actions.close();
        expect(document.activeElement).toBe(mark);
    });

    it('answers false when they are not open', () => {
        expect(statusMarkTools(wrap)!.close()).toBe(false);
    });

    it('returns focus to the invoker when Escape closes them from inside', () => {
        invoker.focus();
        statusMarkTools(wrap)!.open();
        const tip = popover();
        tip.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Escape',
                bubbles: true,
                cancelable: true,
            }),
        );
        expect(tip.hidden).toBe(true);
        expect(document.activeElement).toBe(invoker);
    });

    it('returns focus to the mark when the invoker has left the page', () => {
        const actions = statusMarkTools(wrap)!;
        invoker.focus();
        actions.open();
        invoker.remove();
        actions.close();
        expect(document.activeElement).toBe(mark);
    });
});

describe('one path for every way in', () => {
    it('runs the shortcut through the open action', () => {
        const actions = statusMarkTools(wrap)!;
        const open = vi.spyOn(actions, 'open');
        input.focus();
        shortcut(input);
        expect(open).toHaveBeenCalledOnce();
        expect(mark.getAttribute('aria-expanded')).toBe('true');
        expect(popover().contains(document.activeElement)).toBe(true);
    });

    it('runs a press on the mark through the close action, then the open action', () => {
        const actions = statusMarkTools(wrap)!;
        const open = vi.spyOn(actions, 'open');
        const close = vi.spyOn(actions, 'close');
        mark.click();
        expect(close).toHaveBeenCalledOnce();
        expect(open).toHaveBeenCalledOnce();
        expect(mark.getAttribute('aria-expanded')).toBe('true');
        mark.click();
        expect(close).toHaveBeenCalledTimes(2);
        expect(open).toHaveBeenCalledOnce();
        expect(mark.getAttribute('aria-expanded')).toBe('false');
        expect(document.activeElement).toBe(mark);
    });

    it('returns focus to the mark when a press on it opened the tools, whatever held focus before', () => {
        // A press keeps focus where it was (the mark's mousedown is prevented),
        // so focus outside the field at that moment is not an asker.
        invoker.focus();
        mark.click();
        expect(popover().contains(document.activeElement)).toBe(true);
        popover().dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Escape',
                bubbles: true,
                cancelable: true,
            }),
        );
        expect(mark.getAttribute('aria-expanded')).toBe('false');
        expect(document.activeElement).toBe(mark);
        mark.click();
        mark.click();
        expect(document.activeElement).toBe(mark);
    });

    it('leaves a host action open the way a press does', () => {
        statusMarkTools(wrap)!.open();
        mark.click();
        expect(mark.getAttribute('aria-expanded')).toBe('false');
    });
});

describe("a control's own UI", () => {
    it('returns focus to the mark when the shortcut came from elsewhere in the control, such as its own search', () => {
        document.body.innerHTML = '';
        const control = document.createElement('div');
        const search = document.createElement('input');
        const tools = document.createElement('div');
        control.append(search, tools);
        document.body.append(control, invoker);
        const own = ensureStatusMark(tools, {
            shape: 'chrome',
            tools: true,
            keyboardRoot: control,
        });
        const popup = () =>
            document.getElementById(own.getAttribute('aria-describedby')!)!;
        for (const chord of [{ ctrlKey: true }, { metaKey: true }]) {
            search.focus();
            search.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'Enter',
                    shiftKey: true,
                    ...chord,
                    bubbles: true,
                    cancelable: true,
                }),
            );
            expect(popup().contains(document.activeElement)).toBe(true);
            popup().dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'Escape',
                    bubbles: true,
                    cancelable: true,
                }),
            );
            expect(own.getAttribute('aria-expanded')).toBe('false');
            expect(document.activeElement).toBe(own);
        }
    });

    it('still returns focus to an element outside the control that asked', () => {
        document.body.innerHTML = '';
        const control = document.createElement('div');
        const tools = document.createElement('div');
        control.append(tools);
        document.body.append(control, invoker);
        ensureStatusMark(tools, {
            shape: 'chrome',
            tools: true,
            keyboardRoot: control,
        });
        invoker.focus();
        const actions = statusMarkTools(tools)!;
        expect(actions.open()).toBe(true);
        expect(actions.close()).toBe(true);
        expect(document.activeElement).toBe(invoker);
    });
});
