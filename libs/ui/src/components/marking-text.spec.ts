import { describe, expect, it } from 'vitest';
import { setMarkingText } from './marking-text';

const MARKING = 'CUI//SP-PRVCY/SP-PROPIN//NOFORN/REL TO USA, AUS';

function shown(text: string): HTMLElement {
    const el = document.createElement('div');
    setMarkingText(el, text);
    return el;
}

describe('setMarkingText', () => {
    it('keeps the marking exactly as written', () => {
        expect(shown(MARKING).textContent).toBe(MARKING);
    });

    it('holds each token together so a line never ends at a hyphen inside one', () => {
        const held = [...shown(MARKING).querySelectorAll('span')].filter(
            (run) => run.style.whiteSpace === 'nowrap',
        );
        expect(held.map((run) => run.textContent)).toEqual([
            'CUI',
            'SP-PRVCY',
            'SP-PROPIN',
            'NOFORN',
            'REL',
            'TO',
            'USA,',
            'AUS',
        ]);
    });

    it('offers a line break after each slash and nowhere else inside a token', () => {
        const el = shown('A-B/C-D//E');
        expect(el.querySelectorAll('wbr')).toHaveLength(3);
        expect(el.innerHTML).toBe(
            '<span style="white-space: nowrap;">A-B</span>/<wbr>' +
                '<span style="white-space: nowrap;">C-D</span>/<wbr>/<wbr>' +
                '<span style="white-space: nowrap;">E</span>',
        );
    });

    it('replaces what the element held', () => {
        const el = shown('ONE');
        setMarkingText(el, 'TWO');
        expect(el.textContent).toBe('TWO');
    });

    it('shows nothing for an empty marking', () => {
        expect(shown('').childNodes).toHaveLength(0);
    });
});
