/**
 * Unit tests for the standalone StatusMark: what each state draws, that a
 * description updates in place, the accessible name, and that bad input is
 * refused at the boundary.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { StatusMark } from './status-mark-display';
import { ensureStatusMark } from './status-mark';
import { resetLocale, setLocale } from '../i18n';

let host: HTMLElement;
let mark: StatusMark;

beforeEach(() => {
    document.body.innerHTML = '';
    host = document.createElement('div');
    document.body.appendChild(host);
    mark = new StatusMark();
});

afterEach(() => {
    mark.destroy();
    resetLocale();
    document.body.innerHTML = '';
});

function drawn(): HTMLElement {
    const el = host.querySelector<HTMLElement>('.ez-status-mark');
    expect(el, 'the mark').not.toBeNull();
    return el!;
}

describe('StatusMark states', () => {
    it('draws the neutral glyph by default, muted like a quiet field mark', () => {
        mark.init(host);
        const el = drawn();
        expect(el.classList.contains('ez-status-mark--quiet')).toBe(true);
        expect(el.querySelector('svg')).not.toBeNull();
        expect(el.querySelector('.ez-status-mark__count')?.textContent).toBe(
            '',
        );
    });

    it('draws the live glyph in the strong state', () => {
        mark.init(host, { state: 'live' });
        const el = drawn();
        expect(el.classList.contains('ez-status-mark--seen')).toBe(true);
        expect(el.classList.contains('ez-status-mark--quiet')).toBe(false);
    });

    it('draws the error glyph in the error state', () => {
        mark.init(host, { state: 'error' });
        const el = drawn();
        expect(el.classList.contains('ez-status-mark--error')).toBe(true);
        expect(el.classList.contains('ez-status-mark--quiet')).toBe(false);
    });

    it('draws the same glyph markup a field mark draws', () => {
        const field = document.createElement('div');
        host.appendChild(field);
        const fieldMark = ensureStatusMark(field, { shape: 'chrome' });
        mark.init(host, { state: 'live' });
        expect(drawn().querySelector('svg')!.outerHTML).toBe(
            fieldMark.querySelector('svg')!.outerHTML,
        );
    });

    it('is an image, never a control', () => {
        mark.init(host, { state: 'error' });
        const el = drawn();
        expect(el.tagName).toBe('SPAN');
        expect(el.getAttribute('role')).toBe('img');
        expect(el.hasAttribute('tabindex')).toBe(false);
        expect(el.querySelector('svg')!.getAttribute('aria-hidden')).toBe(
            'true',
        );
    });
});

describe('StatusMark count', () => {
    it('shows a positive count beside the glyph and marks a live mark unreviewed', () => {
        mark.init(host, { state: 'live', count: 3 });
        const el = drawn();
        expect(el.querySelector('.ez-status-mark__count')?.textContent).toBe(
            '3',
        );
        expect(el.classList.contains('ez-status-mark--unseen')).toBe(true);
        expect(el.firstElementChild).toBe(
            el.querySelector('.ez-status-mark__count'),
        );
    });

    it('shows no count for zero', () => {
        mark.init(host, { state: 'live', count: 0 });
        expect(
            drawn().querySelector('.ez-status-mark__count')?.textContent,
        ).toBe('');
    });
});

describe('StatusMark update', () => {
    it('changes state in place without redrawing the mark', () => {
        mark.init(host, { state: 'neutral' });
        const el = drawn();
        mark.update({ state: 'live', count: 2 });
        expect(drawn()).toBe(el);
        expect(host.querySelectorAll('.ez-status-mark')).toHaveLength(1);
        expect(el.classList.contains('ez-status-mark--quiet')).toBe(false);
        expect(el.classList.contains('ez-status-mark--unseen')).toBe(true);
        mark.update({ state: 'error' });
        expect(el.classList.contains('ez-status-mark--unseen')).toBe(false);
        expect(el.classList.contains('ez-status-mark--error')).toBe(true);
        expect(el.querySelector('.ez-status-mark__count')?.textContent).toBe(
            '',
        );
        mark.update({});
        expect(el.classList.contains('ez-status-mark--quiet')).toBe(true);
        expect(el.classList.contains('ez-status-mark--error')).toBe(false);
    });

    it('does nothing before init and after destroy', () => {
        expect(() => mark.update({ state: 'live' })).not.toThrow();
        mark.init(host);
        mark.destroy();
        expect(() => mark.update({ state: 'live' })).not.toThrow();
        expect(host.querySelector('.ez-status-mark')).toBeNull();
    });

    it('redraws once when init is called again', () => {
        mark.init(host, { state: 'live' });
        mark.init(host, { state: 'error' });
        expect(host.querySelectorAll('.ez-status-mark')).toHaveLength(1);
        expect(drawn().classList.contains('ez-status-mark--error')).toBe(true);
    });
});

describe('StatusMark accessible name', () => {
    it('names the product when no label is given', () => {
        mark.init(host);
        expect(drawn().getAttribute('aria-label')).toBe('EzClassify');
    });

    it('uses the host label and follows it on update', () => {
        mark.init(host, { label: 'Checks on' });
        expect(drawn().getAttribute('aria-label')).toBe('Checks on');
        mark.update({ state: 'error', label: 'Checking stopped' });
        expect(drawn().getAttribute('aria-label')).toBe('Checking stopped');
    });

    it('reads the count after the label', () => {
        mark.init(host, { state: 'live', label: 'Findings', count: 4 });
        expect(drawn().getAttribute('aria-label')).toBe('Findings, 4');
    });

    it('takes the default name from the locale', () => {
        setLocale({ 'mark.standaloneLabel': 'Marcado' });
        mark.init(host);
        expect(drawn().getAttribute('aria-label')).toBe('Marcado');
    });
});

describe('StatusMark input', () => {
    it('refuses an unknown state', () => {
        expect(() =>
            mark.init(host, { state: 'live ' as unknown as 'live' }),
        ).toThrow(/state must be one of neutral, live, error/);
        expect(host.querySelector('.ez-status-mark')).toBeNull();
    });

    it.each([-1, 1.5, Number.NaN])('refuses the count %s', (count) => {
        expect(() => mark.init(host, { count })).toThrow(RangeError);
    });

    it('keeps the drawn mark when an update is refused', () => {
        mark.init(host, { state: 'live' });
        expect(() =>
            mark.update({ state: 'bad' as unknown as 'live' }),
        ).toThrow(TypeError);
        expect(drawn().classList.contains('ez-status-mark--seen')).toBe(true);
    });
});

describe('StatusMark teardown', () => {
    it('removes the mark and leaves the host', () => {
        mark.init(host, { state: 'live' });
        mark.destroy();
        expect(host.children).toHaveLength(0);
        expect(host.isConnected).toBe(true);
    });
});
