/**
 * What a real browser leaves in a marking field when the text typed holds a
 * word the scheme does not have: focus really moves, and blur really commits.
 *
 * The page mounts one field over a small scheme, answered from the recordings
 * of the unit spec that types the same texts.
 */
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { installReplayer } from '../../libs/ui-tools/src/record-replay/playwright-route';

const UI = path.resolve(import.meta.dirname, '../../libs/ui');
const FIELD_PAGE = path.join(UI, 'test-fixtures/one-field-page.ts');
const EMPTY_PAGE = path.join(UI, 'test-fixtures/empty-page.html');

/** A unit spec's recordings, and the one scheme they hold, by its runtime id. */
function recorded(file: string) {
    const { responses } = JSON.parse(
        readFileSync(path.join(UI, 'src/components', file), 'utf8'),
    );
    const contextId = Object.values<{ body?: { contextId?: string } }>(
        responses,
    )
        .map((answer) => answer.body?.contextId)
        .find((id) => id?.startsWith('sbx-'))!;
    return { responses, contextId };
}

const { responses, contextId: CONTEXT_ID } = recorded(
    'composer/__recordings__/composer-unread.spec.ts.json',
);

test.beforeEach(({}, info) => {
    test.skip(info.project.name !== 'vanilla-example', 'Shared field behavior');
});

for (const kind of ['marking', 'tags']) {
    for (const leaveWith of ['Tab', 'Enter', 'click'] as const) {
        test(`${kind} keeps an unread part as typed after ${leaveWith}`, async ({
            page,
            baseURL,
        }) => {
            const wire = installReplayer(page, responses, {
                allowlist: [/\/v1\//],
            });
            await page.goto(`/@fs${EMPTY_PAGE}`);
            const call = <T>(name: string, ...args: string[]) =>
                page.evaluate(
                    async ([url, fn, rest]) =>
                        (await import(url as string))[fn as string](...rest),
                    [`/@fs${FIELD_PAGE}`, name, args] as const,
                ) as Promise<T>;
            await call('openField', baseURL!, CONTEXT_ID, kind);

            const input = page.getByRole('combobox');
            await input.focus();
            await input.fill('SEALED//KX-R');
            await expect(input).toHaveAttribute('aria-expanded', 'true');
            await page.waitForLoadState('networkidle');
            if (leaveWith === 'click') {
                // The open list covers the button.
                await page.mouse.click(600, 700);
            } else {
                await input.press(leaveWith);
            }
            await expect(input).toHaveAttribute('aria-invalid', 'true');
            await expect(input).toHaveValue('SEALED//KX-R');
            expect(await call<string[]>('stored')).not.toContain('owner:RVN');
            expect(wire.misses).toEqual([]);
        });
    }
}

test('Tab finishes the one choice a word begins', async ({ page, baseURL }) => {
    const wire = installReplayer(page, responses, { allowlist: [/\/v1\//] });
    await page.goto(`/@fs${EMPTY_PAGE}`);
    await page.evaluate(
        async ([url, base, id]) =>
            (await import(url!)).openField(base, id, 'marking'),
        [`/@fs${FIELD_PAGE}`, baseURL, CONTEXT_ID],
    );
    const input = page.getByRole('combobox');
    await input.focus();
    await input.fill('SEALED//NOP');
    await expect(input).toHaveAttribute('aria-activedescendant', /./);
    await input.press('Tab');
    await expect(input).toHaveValue('SEALED//NOPOST');
    await expect(input).toBeFocused();
    expect(wire.misses).toEqual([]);
});

test('a pick from the whole list keeps text nobody could read', async ({
    page,
    baseURL,
}) => {
    const wire = installReplayer(page, responses, { allowlist: [/\/v1\//] });
    await page.goto(`/@fs${EMPTY_PAGE}`);
    await page.evaluate(
        async ([url, base, id]) =>
            (await import(url!)).openField(base, id, 'marking'),
        [`/@fs${FIELD_PAGE}`, baseURL, CONTEXT_ID],
    );
    const input = page.getByRole('combobox');
    await input.focus();
    await input.fill('SEALED//QX-ZZ');
    await expect(input).toHaveAttribute('aria-expanded', 'true');
    await page.waitForLoadState('networkidle');
    await input.press('Escape');
    await input.press('ArrowDown');
    await page.getByRole('option', { name: /^OPEN/ }).click();
    await expect(input).toHaveValue('OPEN QX-ZZ');
    await expect(page.locator('.ez-composer__result')).toContainText(
        'is not recognized',
    );
    expect(wire.misses).toEqual([]);
});

test('an accepted fix keeps both values one typed value became', async ({
    page,
    baseURL,
}) => {
    const { responses, contextId } = recorded(
        '__recordings__/fix-keeps-values.spec.ts.json',
    );
    const wire = installReplayer(page, responses, { allowlist: [/\/v1\//] });
    await page.goto(`/@fs${EMPTY_PAGE}`);
    await page.evaluate(
        async ([url, base, id, value]) =>
            (await import(url!)).openField(base, id, 'marking', value),
        [`/@fs${FIELD_PAGE}`, baseURL, contextId, 'OPEN/CLOSED//JOINED'],
    );
    const input = page.getByRole('combobox');
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await page.locator('.ez-status-mark--tools').click();
    await page.getByRole('button', { name: 'Remove OPEN' }).click();
    await expect(input).toHaveValue('CLOSED//SEALED//NOTED');
    await expect(input).not.toHaveAttribute('aria-invalid', 'true');
    const stored = await page.evaluate(
        async (url) => (await import(url)).stored(),
        `/@fs${FIELD_PAGE}`,
    );
    expect(stored).toEqual(['control:SEALED', 'level:CLOSED', 'note:NOTED']);
    expect(wire.misses).toEqual([]);
});
