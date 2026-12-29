/**
 * An accepted fix reaches a field as the values it keeps and adds, never as its
 * text. These press the engine's own fix on a real field, over a marking whose
 * one typed value the scheme holds as two, and check that the field then writes
 * the fix's text, with both.
 */
import { asContext } from '../../test-fixtures/as-context';
import { openFieldTools } from '../../test-fixtures/marking-tools';
import { SPLIT_VALUE_SCHEME } from '../../test-fixtures/split-value-scheme';
import { whenReady } from '../../test-fixtures/when-ready';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { connectDemoContext } from '../../../../test-support/demo-runtime';
import { EzClassifyUI } from '../ezclassify-ui';

let root: HTMLDivElement;
let forms: EzClassifyUI | null = null;

beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
    Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
    forms?.destroy();
    forms = null;
    root.remove();
    document.body.innerHTML = '';
});

const TYPED = 'OPEN/CLOSED//JOINED';
const FIXED = 'CLOSED//SEALED//NOTED';

it.each([
    ['marking', TYPED, FIXED],
    ['tags', TYPED, FIXED],
    ['marked-input', `(${TYPED}) Report`, `(${FIXED}) Report`],
    ['marked-textarea', `(${TYPED}) Report`, `(${FIXED}) Report`],
])(
    'a pressed fix in a %s field keeps both values one typed value became',
    async (kind, typed, fixed) => {
        const context = await connectDemoContext({
            draft: { scheme: SPLIT_VALUE_SCHEME },
        });
        const field = document.createElement(
            kind === 'marked-textarea' ? 'textarea' : 'input',
        );
        field.id = 'f';
        field.setAttribute('data-ezclassify-controller', kind);
        field.value = typed;
        const label = document.createElement('label');
        label.htmlFor = 'f';
        label.textContent = 'Marking';
        root.append(label, field);
        forms = new EzClassifyUI(asContext(context as never), { root });
        await whenReady(forms);

        // As a browser does on the way to the fixes, which reads the choices.
        root.querySelector<HTMLElement>('[role="combobox"]')?.focus();
        const fix = await vi.waitFor(() => {
            const buttons =
                openFieldTools(root)?.querySelectorAll<HTMLButtonElement>(
                    '.ez-validation-errors__fix',
                ) ?? [];
            const button = [...buttons].find(
                (b) => b.textContent === 'Remove OPEN',
            );
            expect(button).toBeDefined();
            return button!;
        });
        fix.click();

        await vi.waitFor(() => {
            expect(field.value).toBe(fixed);
            expect(root.querySelector('.ez-status-mark--error')).toBeNull();
        });
    },
);
