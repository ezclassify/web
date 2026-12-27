/**
 * The README document form, driven the way its README describes, against the
 * Cedar Valley replay server.
 *
 * Each project is one example app: vanilla, React, Vue or Angular, each the
 * README's code and nothing else. The path is the one the Cedar Valley scenario
 * records: load, focus every control, open and browse each picker, open the
 * marking popup in the title and body, set the document to CONFIDENTIAL, edit
 * the title and body, then leave the form. The replay server answers recorded
 * requests and refuses the rest with a 501, so a run with no failed response is
 * proof the example sends exactly what the README promises.
 *
 * A second test loads the same form with the page's fields set in a monospace
 * face and checks that the library's chrome follows the form's typography while
 * the field text keeps the native field's font.
 */

import {
    expect,
    test,
    type Locator,
    type Page,
    type Request,
} from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

/** Where the screenshots land: the test's output, unless a run names a place. */
async function evidencePath(name: string): Promise<string> {
    const configured = process.env['EZ_E2E_EVIDENCE_DIR'];
    if (!configured) return test.info().outputPath(name);
    const directory = path.resolve(configured);
    await mkdir(directory, { recursive: true });
    return path.join(directory, name);
}

/**
 * A guided flow over an in-page scheme, from the library's test fixtures. The
 * example's dev server serves it from the workspace, so these checks run the
 * library's current source in a real browser.
 */
const GUIDED_FLOW_PAGE = path.resolve(
    import.meta.dirname,
    '../../libs/ui/test-fixtures/guided-flow-page.ts',
);

/** A form saved and opened again, served the same way. */
const REOPENED_FORM_PAGE = path.resolve(
    import.meta.dirname,
    '../../libs/ui/test-fixtures/reopened-form-page.ts',
);

/** A page of the example's server that holds nothing of the example. */
const EMPTY_PAGE = path.resolve(
    import.meta.dirname,
    '../../libs/ui/test-fixtures/empty-page.html',
);

/** What the page sent and saw, for the assertions at the end. */
interface Observed {
    /** Wire requests still waiting for an answer. */
    readonly pending: Set<Request>;
    /** Every wire response that was not a success. */
    readonly failures: string[];
    /** Console errors and uncaught exceptions. */
    readonly errors: string[];
    /** When the wire last did anything. */
    last: number;
    /** The README step in progress, named in each failure. */
    step: string;
}

/**
 * Watch the wire and the console for the life of the page.
 *
 * @param page - The page under test.
 * @returns The live observation record.
 */
function observe(page: Page): Observed {
    const observed: Observed = {
        pending: new Set(),
        failures: [],
        errors: [],
        last: Date.now(),
        step: 'load',
    };
    const wire = (url: string) => url.includes('/v1/');
    page.on('request', (request) => {
        if (!wire(request.url())) return;
        observed.pending.add(request);
        observed.last = Date.now();
    });
    const settled = (request: Request) => {
        observed.pending.delete(request);
        observed.last = Date.now();
    };
    page.on('requestfinished', (request) => {
        if (wire(request.url())) settled(request);
    });
    page.on('requestfailed', (request) => {
        if (!wire(request.url())) return;
        settled(request);
        // The form cancels work a later edit supersedes; that is not a fault.
        if (request.failure()?.errorText === 'net::ERR_ABORTED') return;
        observed.failures.push(
            `[${observed.step}] transport failure: ${request.url()}`,
        );
    });
    page.on('response', (response) => {
        if (!wire(response.url()) || response.status() < 400) return;
        // The request body names exactly what was not recorded.
        const body = response.request().postData();
        observed.failures.push(
            `[${observed.step}] ${response.status()} ${response.url()}${body ? ` ${body}` : ''}`,
        );
    });
    page.on('console', (message) => {
        if (message.type() === 'error')
            observed.errors.push(`[${observed.step}] ${message.text()}`);
    });
    page.on('pageerror', (error) =>
        observed.errors.push(`[${observed.step}] ${String(error)}`),
    );
    return observed;
}

/**
 * Wait until the wire has been quiet long enough for every debounce to fire.
 *
 * The marked text area scans 300 ms after an edit and rollups debounce for 30
 * ms, so 800 ms with nothing in flight means nothing more is coming.
 *
 * @param observed - The page's observation record.
 */
async function settle(observed: Observed): Promise<void> {
    await expect
        .poll(
            () =>
                observed.pending.size === 0 &&
                Date.now() - observed.last >= 800,
            { timeout: 30_000 },
        )
        .toBe(true);
}

/**
 * Field controls whose text runs into their own chrome: the layer on screen has
 * its content box, or a line of its text, reaching past the chrome's leading
 * edge. The chrome is the status mark, favorites and clear at the trailing
 * edge, and the text layers reserve its room at rest and while focused.
 *
 * @param page - The page under test.
 * @returns One entry per overlapping control; empty when every one reads clear.
 */
async function chromeOverlaps(page: Page): Promise<string[]> {
    return page.locator(FIELD_CONTROLS).evaluateAll((wraps) =>
        wraps.flatMap((wrap) => {
            const chrome = wrap.querySelector(':scope > .ez-field-chrome');
            if (!chrome) return [`${wrap.className}: no chrome`];
            const layer = wrap.matches('.tag-input-wrap')
                ? wrap
                : [
                      ...wrap.querySelectorAll<HTMLElement>(
                          ':scope > .marking-field-host, :scope > .marking-field-display, :scope > .marked-input-display, :scope > .marked-textarea-display',
                      ),
                  ].find((shown) =>
                      shown.checkVisibility({ opacityProperty: true }),
                  );
            if (!layer) return [`${wrap.className}: no text layer`];
            const edge = chrome.getBoundingClientRect().left;
            const box = layer.getBoundingClientRect();
            const style = getComputedStyle(layer);
            const content =
                box.right -
                parseFloat(style.borderRightWidth) -
                parseFloat(style.paddingRight);
            let text = 0;
            const walker = document.createTreeWalker(
                layer,
                NodeFilter.SHOW_TEXT,
            );
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                if (chrome.contains(node)) continue;
                const range = document.createRange();
                range.selectNodeContents(node);
                for (const rect of range.getClientRects())
                    text = Math.max(text, rect.right);
            }
            return content > edge || text > edge
                ? [
                      `${wrap.className}: text to ${Math.max(content, text)}, chrome at ${edge}`,
                  ]
                : [];
        }),
    );
}

/**
 * Status marks whose color does not say what the field has: muted while it has
 * nothing to say, red for unresolved errors, and the field's text color for
 * changes the engine already made.
 *
 * @param page - The page under test.
 * @returns One entry per mismatched mark.
 */
async function markToneMismatches(page: Page): Promise<string[]> {
    return page
        .locator('.ez-field-chrome .ez-status-mark')
        .evaluateAll((marks) =>
            marks.flatMap((mark) => {
                const quiet = mark.classList.contains('ez-status-mark--quiet');
                const error = mark.classList.contains('ez-status-mark--error');
                const color = getComputedStyle(mark).color;
                const expected = error
                    ? 'rgb(185, 28, 28)'
                    : quiet
                      ? 'rgb(156, 163, 175)'
                      : getComputedStyle(mark.parentElement!).color;
                return color === expected
                    ? []
                    : [`mark is ${color}, expected ${expected}`];
            }),
        );
}

/** The outer element of each of the five field controls. */
const FIELD_CONTROLS =
    '.marking-field-wrap, .tag-input-wrap, .marked-input-wrap, .marked-textarea-wrap';

/**
 * The edge each field control shows: its border width, style and color on every
 * side, read from whichever layer is on screen (a MarkingField swaps its
 * painted display for its editor while focused).
 *
 * @param page - The page under test.
 * @returns One edge description per control, in document order.
 */
async function fieldEdges(page: Page): Promise<string[]> {
    return page.locator(FIELD_CONTROLS).evaluateAll((wraps) =>
        wraps.map((wrap) => {
            const shown =
                [
                    ...wrap.querySelectorAll<HTMLElement>(
                        ':scope > .marking-field-host, :scope > .marking-field-display, :scope > .marked-input-display, :scope > .marked-textarea-display',
                    ),
                ].find((layer) =>
                    layer.checkVisibility({ opacityProperty: true }),
                ) ?? wrap;
            const style = getComputedStyle(shown);
            return (['Top', 'Right', 'Bottom', 'Left'] as const)
                .map(
                    (side) =>
                        `${style[`border${side}Width`]} ${style[`border${side}Style`]} ${style[`border${side}Color`]}`,
                )
                .join(', ');
        }),
    );
}

/**
 * The outlines drawn inside the field control a field belongs to: every element
 * in it with a visible outline. Read before and after focusing the field, the
 * difference is the focus rings, so a stray ring on a hidden editor layer shows
 * up next to the one the control means to draw.
 *
 * @param field - A field inside the control.
 * @returns The class name of each outlined element.
 */
async function outlines(field: Locator): Promise<string[]> {
    return field.evaluate((element, controls) => {
        const control = element.closest(controls);
        if (!control) return [];
        return [control, ...control.querySelectorAll('*')].flatMap((inner) => {
            const style = getComputedStyle(inner);
            const drawn =
                style.outlineStyle !== 'none' &&
                parseFloat(style.outlineWidth) > 0;
            return drawn ? [inner.className] : [];
        });
    }, FIELD_CONTROLS);
}

test('resizes the focused MarkingField when its text has less room', async ({
    page,
}) => {
    const observed = observe(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const field = page.locator('textarea.marking-field-host').first();
    const wrap = page.locator('.marking-field-wrap').first();
    await expect(field).toHaveValue('INTERNAL');
    await field.focus();
    await settle(observed);

    const heights = () =>
        field.evaluate((element) => ({
            width: element.clientWidth,
            visible: element.clientHeight,
            content: element.scrollHeight,
        }));
    const initial = await heights();
    expect(initial.content).toBe(initial.visible);

    await wrap.evaluate((element) => (element.style.maxWidth = '125px'));
    await expect
        .poll(async () => (await heights()).visible)
        .toBeGreaterThan(initial.visible);
    expect((await heights()).content).toBe((await heights()).visible);

    await wrap.evaluate((element) => (element.style.maxWidth = '220px'));
    await expect
        .poll(async () => (await heights()).visible)
        .toBe(initial.visible);
    const wider = await heights();

    // The trailing control padding can change without changing the outer width.
    await wrap
        .locator('.ez-field-chrome')
        .evaluate((element) => element.style.setProperty('min-width', '175px'));
    await expect
        .poll(async () => (await heights()).visible)
        .toBeGreaterThan(initial.visible);
    const padded = await heights();
    expect(padded.width).toBe(wider.width);
    expect(padded.content).toBe(padded.visible);
    await expect(field).toHaveValue('INTERNAL');
    await settle(observed);
    expect(observed.failures).toEqual([]);
    expect(observed.errors).toEqual([]);
});

for (const viewport of [
    { name: 'desktop', width: 1280, height: 900 },
    { name: 'phone', width: 390, height: 844 },
]) {
    test.describe(`README document form on ${viewport.name}`, () => {
        test.use({ viewport });

        test('takes category colors and geometry from a host stylesheet', async ({
            page,
        }) => {
            const observed = observe(page);
            await page.goto('/');
            const underline = page
                .locator(
                    '.marking-field-token[data-category-name="Protection"] .marking-field-token-run',
                )
                .first();
            const chip = page
                .locator('.proto-tag[data-category-id="level"]')
                .first();
            await expect(underline).toBeVisible();
            await expect(chip).toBeVisible();
            const mount = page
                .locator('[data-ezclassify-mount="tags"]')
                .first();
            await expect(mount).toBeAttached();

            const summary = page.locator('input[name="summaryMarking"]');
            const summaryBefore = await summary.inputValue();

            await page.addStyleTag({
                content: `
                form {
                    --ez-border-radius: 1rem;
                }
                form .marking-field-token[data-category-name="Protection"] {
                    --ez-category-accent: rgb(81, 68, 161);
                }
                form .proto-tag[data-category-id="level"] {
                    --ez-category-background: rgb(238, 234, 255);
                    --ez-category-text: rgb(52, 39, 117);
                }
            `,
            });
            await expect(underline).toHaveCSS(
                'text-decoration-color',
                'rgb(81, 68, 161)',
            );
            await expect(chip).toHaveCSS(
                'background-color',
                'rgb(238, 234, 255)',
            );
            await expect(chip).toHaveCSS('color', 'rgb(52, 39, 117)');
            await expect
                .poll(() =>
                    mount.evaluate((element) =>
                        getComputedStyle(element)
                            .getPropertyValue('--ez-border-radius')
                            .trim(),
                    ),
                )
                .toBe('1rem');
            await expect(
                page.locator('input[name="documentMarking"]'),
            ).toHaveValue('INTERNAL');
            await expect(summary).toHaveValue(summaryBefore);
            await settle(observed);
            expect(observed.failures).toEqual([]);
            expect(observed.errors).toEqual([]);
        });

        test('runs the README path against the replay with no refused request', async ({
            page,
        }, info) => {
            const observed = observe(page);
            const shot = async (step: string) =>
                page.screenshot({
                    path: await evidencePath(
                        `${info.project.name}-${viewport.name}-${step}.png`,
                    ),
                    fullPage: true,
                    animations: 'disabled',
                });

            const fields = {
                document: page.locator('textarea[role=combobox]').nth(0),
                attachment: page.locator('textarea[role=combobox]').nth(1),
                summary: page.locator('input.tag-input-filter'),
                title: page.locator('textarea.marked-input-native'),
                body: page.locator('textarea.marked-textarea-input'),
            };

            await page.goto('/');
            await expect(fields.document).toBeVisible({ timeout: 60_000 });
            await expect(fields.body).toBeVisible();
            await settle(observed);
            await shot('load');

            // The single-line controls share one height, and all five field
            // controls share one edge, whatever each one mirrors from the
            // native input or textarea it enhances.
            const heights = await page
                .locator(
                    '.marking-field-display, .tag-input-wrap, .marked-input-display',
                )
                .evaluateAll((elements) =>
                    elements.map((element) =>
                        Math.round(element.getBoundingClientRect().height),
                    ),
                );
            expect(heights).toHaveLength(4);
            expect(new Set(heights).size).toBe(1);
            const edges = await fieldEdges(page);
            expect(edges).toHaveLength(5);
            expect(edges).toEqual(edges.map(() => edges[0]));
            // The search hint beside the chips is whole, never cut by the
            // field's chrome lane.
            const hint = await fields.summary.evaluate(
                (filter: HTMLInputElement) => {
                    const probe = document.createElement('span');
                    probe.textContent = filter.placeholder;
                    probe.style.cssText = 'position:absolute;white-space:pre';
                    const style = getComputedStyle(filter);
                    probe.style.font = style.font;
                    document.body.append(probe);
                    const width =
                        probe.getBoundingClientRect().width +
                        parseFloat(style.paddingLeft);
                    probe.remove();
                    return { width, room: filter.clientWidth };
                },
            );
            expect(hint.width).toBeLessThanOrEqual(hint.room);
            expect(await chromeOverlaps(page)).toEqual([]);
            expect(await markToneMismatches(page)).toEqual([]);

            for (const [id, field] of Object.entries(fields)) {
                observed.step = `focus-${id}`;
                const atRest = await outlines(field);
                await field.focus();
                await settle(observed);
                // Focus adds one ring inside the edge; the edge itself holds.
                expect(await fieldEdges(page)).toEqual(edges);
                expect(await chromeOverlaps(page)).toEqual([]);
                const focused = await outlines(field);
                expect(focused.length, focused.join(' / ')).toBe(
                    atRest.length + 1,
                );
            }

            const composer = page.locator('.ez-composer:not([hidden])');
            for (const id of ['document', 'attachment', 'summary'] as const) {
                observed.step = `browse-${id}`;
                await fields[id].focus();
                await page.keyboard.press('Alt+ArrowDown');
                await expect(composer).toBeVisible();
                await settle(observed);
                // The field's chrome stays inline, clear of the field's text.
                expect(await chromeOverlaps(page)).toEqual([]);
                const field = fields[id];
                const value = await field.inputValue();
                const headings = composer.locator(
                    '.ez-composer__group-label[data-category-id]',
                );
                const categories = await headings.evaluateAll((elements) =>
                    elements.map(
                        (element) =>
                            (element as HTMLElement).dataset['categoryId'],
                    ),
                );
                expect(categories.length).toBeGreaterThan(2);
                const active = composer.locator('.ez-composer__row--active');
                await expect(field).toHaveAttribute(
                    'aria-keyshortcuts',
                    'Alt+ArrowUp Alt+ArrowDown',
                );
                // Move onto the first row, so a definition loads, then jump
                // through the next two categories. A field with fixes lists
                // them first, so the first category reached depends on it.
                await page.keyboard.press('ArrowDown');
                await page.keyboard.press('Alt+ArrowDown');
                const first = categories.indexOf(
                    (await active.getAttribute('data-category-id')) ?? '',
                );
                expect(first).toBeGreaterThanOrEqual(0);
                expect(first + 1).toBeLessThan(categories.length);
                await page.keyboard.press('Alt+ArrowDown');
                await expect(active).toHaveAttribute(
                    'data-category-id',
                    categories[first + 1]!,
                );
                await settle(observed);
                // The heading arrows are the pointer's way to do the same.
                // They stay out of the accessibility tree, so click them.
                await headings
                    .nth(first + 1)
                    .locator(
                        '.ez-composer__category-arrow[data-direction="up"]',
                    )
                    .click();
                await expect(active).toHaveAttribute(
                    'data-category-id',
                    categories[first]!,
                );
                await headings
                    .nth(first)
                    .locator(
                        '.ez-composer__category-arrow[data-direction="down"]',
                    )
                    .click();
                await expect(active).toHaveAttribute(
                    'data-category-id',
                    categories[first + 1]!,
                );
                await settle(observed);
                // Browsing never changes the marking or moves focus.
                await expect(field).toHaveValue(value);
                await expect(field).toBeFocused();
                await expect(
                    composer.locator('.ez-composer__definition').first(),
                ).not.toBeEmpty();
                await shot(`browse-${id}`);
                await page.keyboard.press('Escape');
                await expect(composer).toHaveCount(0);
                await settle(observed);
            }

            for (const id of ['title', 'body'] as const) {
                observed.step = `marking-${id}`;
                await fields[id].focus();
                await page.keyboard.press('ControlOrMeta+Enter');
                await expect(composer).toBeVisible();
                await settle(observed);
                await shot(`marking-${id}`);
                await page.keyboard.press('Escape');
                await expect(composer).toHaveCount(0);
                await settle(observed);
            }

            observed.step = 'set-document';
            await page
                .getByRole('button', { name: 'Set document to CONFIDENTIAL' })
                .click();
            await settle(observed);
            await shot('set-document');

            observed.step = 'edit-title';
            await fields.title.fill('(PUBLIC) District report card');
            await settle(observed);
            observed.step = 'edit-body';
            await fields.body.fill(
                '(CONFIDENTIAL) Planning notes.\n(PUBLIC) Published background.',
            );
            await settle(observed);
            observed.step = 'blur';
            await page.locator('body').click({ position: { x: 4, y: 4 } });
            await settle(observed);
            await shot('final');

            // The authored whole and its computed parts agree, and nothing on
            // the form reports a broken rule.
            const banners = page.locator(
                '[data-ezclassify-controller="banner"]',
            );
            await expect(banners).toHaveCount(2);
            await expect(banners.nth(0)).toHaveText('CONFIDENTIAL');
            await expect(banners.nth(1)).toHaveText('CONFIDENTIAL');
            await expect(
                page.locator('input[name="documentMarking"]'),
            ).toHaveValue('CONFIDENTIAL');
            await expect(page.locator('input[name="title"]')).toHaveValue(
                '(PUBLIC) District report card',
            );
            // A marking the author typed is kept as written: only an explicit
            // marking edit rewrites the body's source.
            await expect(page.locator('textarea[name="body"]')).toHaveValue(
                '(CONFIDENTIAL) Planning notes.\n(PUBLIC) Published background.',
            );
            await expect(page.locator('[data-ezclassify-invalid]')).toHaveCount(
                0,
            );
            await expect(
                page.locator('.rule-errors, .ez-parent-validation-notice'),
            ).toHaveCount(0);

            expect(observed.failures).toEqual([]);
            expect(observed.errors).toEqual([]);
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth),
            ).toBeLessThanOrEqual(viewport.width);
        });
    });
}

test('shows a document with a refused part as not valid until the part is corrected', async ({
    page,
}) => {
    const observed = observe(page);
    await page.goto('/');
    const body = page.locator('textarea.marked-textarea-input');
    await expect(body).toBeVisible({ timeout: 60_000 });
    await settle(observed);
    const computed = page
        .locator('[data-ezclassify-controller="banner"]')
        .nth(1);
    await expect(computed).toHaveText('CONFIDENTIAL');

    const attachment = page.locator('textarea[role=combobox]').nth(1);
    observed.step = 'refused-attachment';
    await attachment.fill('CONFIDENTIAL//REDACTT');
    await attachment.blur();
    await settle(observed);
    // The facts read are the ones a good part would give, so only the notice
    // tells this document from one that is releasable as marked.
    await expect(computed).toContainText('CONFIDENTIAL');
    await expect(computed).toContainText(
        'Not valid until these markings are corrected: Attachment marking (MarkingField).',
    );

    observed.step = 'corrected-attachment';
    await attachment.fill('CONFIDENTIAL');
    await attachment.blur();
    await settle(observed);
    await expect(computed).toHaveText('CONFIDENTIAL');
    expect(observed.failures).toEqual([]);
    expect(observed.errors).toEqual([]);
});

for (const text of [true, false]) {
    test(`opens a refused part as not valid from its saved ${text ? 'text and facts' : 'facts alone'}`, async ({
        page,
    }, info) => {
        test.skip(
            info.project.name !== 'vanilla-example',
            'Shared store behavior',
        );
        const observed = observe(page);
        const settledForm = () => settle(observed);
        await page.goto(`/@fs${EMPTY_PAGE}`);
        const form = (call: 'openForm' | 'save' | 'load' | 'verdicts') =>
            page.evaluateHandle(
                async ([url, name]) => (await import(url))[name],
                [`/@fs${REOPENED_FORM_PAGE}`, call],
            );
        const server = `http://127.0.0.1:4011`;
        const open = async () => {
            observed.step = 'open';
            await (
                await form('openForm')
            ).evaluate((run, url) => run(url), server);
            await settledForm();
        };
        const verdicts = async () =>
            (await form('verdicts')).evaluate((run) => run());
        const refusesItsWhole = async () => {
            expect(await verdicts()).toEqual({
                annex: false,
                whole: false,
                refused: true,
            });
            await expect(
                page.locator('[data-ezclassify-controller="banner"]'),
            ).toContainText(
                'Not valid until these markings are corrected: Annex marking.',
            );
        };
        const annex = page.locator('textarea[role=combobox]').nth(1);
        const enter = async (value: string) => {
            observed.step = `enter ${value}`;
            await annex.fill(value);
            await annex.blur();
            await settledForm();
        };

        await open();
        await enter('CONFIDENTIAL//REDACTT');
        await refusesItsWhole();
        const saved = await (await form('save')).evaluate((run) => run());

        await open();
        observed.step = 'load';
        await (
            await form('load')
        ).evaluate((run, args) => run(...args), [saved, text] as const);
        await settledForm();
        await refusesItsWhole();
        await expect(annex).toHaveValue(text ? 'C//REDACTT' : 'C');

        await annex.fill('');
        await enter('CONFIDENTIAL');
        expect(await verdicts()).toEqual({
            annex: true,
            whole: true,
            refused: false,
        });
        expect(observed.failures).toEqual([]);
        expect(observed.errors).toEqual([]);
    });
}

test.describe('README document form with touch input', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('opens the sheet from a painted marking through its actions', async ({
        page,
    }, info) => {
        test.skip(
            info.project.name !== 'vanilla-example',
            'Shared UI touch behavior',
        );
        const observed = observe(page);
        await page.goto('/');

        const sheet = page.locator(
            '.ez-composer[data-surface="sheet"]:visible',
        );
        for (const [selector, value] of [
            ['.marked-input-chip', 'PUBLIC'],
            ['.marked-textarea-chip', 'INTERNAL'],
        ] as const) {
            const chip = page.locator(selector).getByText(`(${value})`, {
                exact: true,
            });
            // A coarse-pointer tap offers the mark's actions first. The field
            // may still be settling its first reading when the page appears,
            // so the tap is repeated until the actions show.
            const edit = page
                .locator('.ez-marking-touch-actions')
                .getByRole('button', { name: 'Edit marking' });
            await expect(async () => {
                await chip.tap({ position: { x: 2, y: 8 } });
                await expect(edit).toBeVisible({ timeout: 2_000 });
            }).toPass({ timeout: 30_000 });
            await edit.tap();
            await expect(
                sheet.locator('.ez-composer__sheet-input'),
            ).toHaveValue(value);
            await page.keyboard.press('Escape');
            await expect(sheet).toHaveCount(0);
        }
        await settle(observed);
        expect(observed.failures).toEqual([]);
        expect(observed.errors).toEqual([]);
    });
});

for (const viewport of [
    { name: 'desktop', width: 1280, height: 900, hasTouch: false },
    { name: 'phone', width: 390, height: 844, hasTouch: true },
]) {
    test.describe(`README document form keyboard order (${viewport.name})`, () => {
        test.use({
            viewport: { width: viewport.width, height: viewport.height },
            hasTouch: viewport.hasTouch,
        });

        test('Tab moves from a marking field through its chrome to the next field, and Shift+Tab comes back', async ({
            page,
        }, info) => {
            test.skip(
                info.project.name !== 'vanilla-example',
                'Shared UI keyboard behavior',
            );
            const observed = observe(page);
            await page.goto('/');
            const fields = page.locator('textarea[role=combobox]');
            await expect(fields.nth(1)).toBeVisible({ timeout: 60_000 });
            await settle(observed);

            const focused = () =>
                page.evaluate(() => {
                    const element = document.activeElement as HTMLElement;
                    return (
                        element.getAttribute('aria-label') ??
                        element.id ??
                        element.tagName
                    );
                });
            await fields.nth(0).focus();
            await expect(fields.nth(0)).toBeFocused();
            // The field's stops after its text are its own chrome; the next
            // field is reached in a bounded number of presses, so no stop
            // holds the key.
            const forward: string[] = [];
            for (let i = 0; i < 4; i++) {
                await page.keyboard.press('Tab');
                if (
                    await fields
                        .nth(1)
                        .evaluate((f) => f === document.activeElement)
                )
                    break;
                forward.push(await focused());
            }
            await expect(fields.nth(1)).toBeFocused();
            expect(forward[0]).toMatch(/^Enhanced by EzClassify/);
            expect(forward.length).toBeLessThanOrEqual(3);

            const back: string[] = [];
            for (let i = 0; i < 4; i++) {
                await page.keyboard.press('Shift+Tab');
                if (
                    await fields
                        .nth(0)
                        .evaluate((f) => f === document.activeElement)
                )
                    break;
                back.push(await focused());
            }
            await expect(fields.nth(0)).toBeFocused();
            expect(back).toEqual([...forward].reverse());
            await settle(observed);
            expect(observed.failures).toEqual([]);
            expect(observed.errors).toEqual([]);
        });
    });
}

test.describe('README document form beside monospace fields', () => {
    test.use({ viewport: { width: 1280, height: 900 } });

    test("uses the host's CSS for field and picker typography", async ({
        page,
    }, info) => {
        const observed = observe(page);
        // The app styles the form and native text fields before enhancement.
        await page.addInitScript(() => {
            const sheet = new CSSStyleSheet();
            sheet.replaceSync(`
                form[data-ezclassify-whole="document"] {
                    font-family: Georgia, serif;
                    font-size: 20px;
                }
                input, textarea {
                    font-family: "Courier New", monospace;
                    font-size: 22px;
                }
            `);
            document.adoptedStyleSheets = [
                ...document.adoptedStyleSheets,
                sheet,
            ];
        });
        const family = (locator: Locator) =>
            locator.evaluate((element) => getComputedStyle(element).fontFamily);

        await page.goto('/');
        const body = page.locator('textarea.marked-textarea-input');
        const summary = page.locator('input.tag-input-filter');
        await expect(body).toBeVisible({ timeout: 60_000 });
        await settle(observed);

        const fieldFont = await family(body);
        expect(fieldFont).toContain('monospace');
        await expect(body).toHaveCSS('font-size', '22px');
        await expect(summary).toHaveCSS('font-family', fieldFont);
        await expect(summary).toHaveCSS('font-size', '22px');

        // The field's own text keeps the control's face.
        expect(await family(page.locator('.marked-textarea-display'))).toBe(
            fieldFont,
        );
        const markingAction = page.getByRole('button', {
            name: /^Add marking$/i,
        });
        await expect(markingAction).toBeVisible();
        await expect(markingAction).toHaveCSS('font-family', 'Georgia, serif');
        await expect(markingAction).toHaveCSS('font-size', '13.75px');
        const setMarking = page.getByRole('button', { name: /^Set marking$/i });
        await expect(setMarking).toHaveCSS('font-size', '13.75px');
        const composer = page.locator('.ez-composer:not([hidden])');
        await summary.focus();
        await page.keyboard.press('Alt+ArrowDown');
        await expect(composer).toHaveCSS('font-family', 'Georgia, serif');
        await expect(composer).toHaveCSS('font-size', '20px');
        await page.keyboard.press('Escape');
        await expect(composer).toHaveCount(0);
        await settle(observed);

        const themeFont = 'Arial, sans-serif';
        await page
            .locator('form[data-ezclassify-whole="document"]')
            .evaluate((form, font) => {
                form.style.fontFamily = font;
                form.style.fontSize = '24px';
            }, themeFont);
        await expect(markingAction).toHaveCSS('font-family', themeFont);
        await expect(markingAction).toHaveCSS('font-size', '16.5px');
        await expect(setMarking).toHaveCSS('font-size', '16.5px');
        await expect(page.locator('.marked-textarea-display')).toHaveCSS(
            'font-family',
            fieldFont,
        );
        await expect(page.locator('.marked-textarea-display')).toHaveCSS(
            'font-size',
            '22px',
        );

        // The composer, portaled to the body, reads the form's font whether it
        // opens from the tag field or the text area's inline editor, in the
        // README path's order.
        observed.step = 'browse-summary';
        await summary.focus();
        await page.keyboard.press('Alt+ArrowDown');
        await expect(composer).toBeVisible();
        await settle(observed);
        await expect(composer).toHaveCSS('font-family', themeFont);
        await expect(composer).toHaveCSS('font-size', '24px');
        await page.keyboard.press('Escape');
        await expect(composer).toHaveCount(0);
        await settle(observed);

        observed.step = 'marking-body';
        await body.focus();
        await page.keyboard.press('ControlOrMeta+Enter');
        await expect(composer).toBeVisible();
        await settle(observed);
        await expect(composer).toHaveCSS('font-family', themeFont);
        await expect(
            composer.locator('.ez-composer__group-label').first(),
        ).toHaveCSS('font-family', themeFont);
        await page.screenshot({
            path: await evidencePath(
                `${info.project.name}-monospace-marking-body.png`,
            ),
            animations: 'disabled',
        });
        await page.keyboard.press('Escape');
        await expect(composer).toHaveCount(0);
        await settle(observed);

        expect(observed.failures).toEqual([]);
        expect(observed.errors).toEqual([]);
    });
});

test.describe('README document form on a short viewport', () => {
    test.use({ viewport: { width: 390, height: 260 } });

    test('keeps the status list inside the viewport and scrolls it to its last item', async ({
        page,
    }, info) => {
        test.skip(
            info.project.name !== 'vanilla-example',
            'Shared UI placement behavior',
        );
        const observed = observe(page);
        await page.goto('/');
        const mark = page
            .locator('.ez-field-chrome .ez-status-mark--error')
            .first();
        await expect(mark).toBeVisible({ timeout: 60_000 });
        await settle(observed);
        await mark.scrollIntoViewIfNeeded();
        await mark.click();
        const tools = page.locator('.ez-tooltip--tools:visible');
        await expect(tools).toHaveCount(1);
        await settle(observed);

        const placement = await tools.evaluate((tip) => {
            const section = tip.querySelector<HTMLElement>(
                '.ez-marking-tools__section:not([hidden])',
            )!;
            const box = tip.getBoundingClientRect();
            const overflowing = section.scrollHeight > section.clientHeight;
            section.scrollTop = section.scrollHeight;
            const items = section.querySelectorAll<HTMLElement>(
                'button, [role="status"], li',
            );
            const last = items[items.length - 1]!.getBoundingClientRect();
            const shown = section.getBoundingClientRect();
            return {
                top: box.top,
                bottom: box.bottom,
                viewport: window.innerHeight,
                overflowing,
                lastTop: last.top,
                lastBottom: last.bottom,
                sectionTop: shown.top,
                sectionBottom: shown.bottom,
            };
        });
        // The list is taller than the room beside the field: it stays inside
        // the viewport and scrolls within itself instead.
        expect(placement.overflowing).toBe(true);
        expect(placement.top).toBeGreaterThanOrEqual(0);
        expect(placement.bottom).toBeLessThanOrEqual(placement.viewport);
        // Scrolled to its end, the last item is fully in view.
        expect(placement.lastTop).toBeGreaterThanOrEqual(placement.sectionTop);
        expect(placement.lastBottom).toBeLessThanOrEqual(
            placement.sectionBottom + 0.5,
        );
        await page.keyboard.press('Escape');
        await settle(observed);
        expect(observed.failures).toEqual([]);
        expect(observed.errors).toEqual([]);
    });
});

test.describe('A guided flow at rest', () => {
    test.use({ viewport: { width: 1280, height: 900 } });

    test("opens on a later step's dot pressed with the mouse, and says so", async ({
        page,
    }, info) => {
        test.skip(
            info.project.name !== 'vanilla-example',
            'Shared UI pointer behavior',
        );
        await page.goto('/');
        await expect(page.locator('.marking-field-wrap').first()).toBeVisible({
            timeout: 60_000,
        });
        const fixture = GUIDED_FLOW_PAGE;
        await page.evaluate(async (url) => {
            const { mountGuidedFlow } = await import(url);
            await mountGuidedFlow();
        }, `/@fs${fixture}`);
        const flow = page.locator('#guided-flow-check');
        const frame = flow.locator('.ez-decision-flow');
        const dot = (category: string) =>
            flow.locator(
                `.ez-decision-flow__step-dot[data-category-id="${category}"]`,
            );
        await expect(dot('impact')).toBeVisible();
        await expect(frame).not.toHaveAttribute('data-open', '');
        await expect(flow.locator('.ez-decision-flow__step')).toBeHidden();

        await dot('impact').click();

        await expect(frame).toHaveAttribute('data-open', '');
        await expect(
            flow.locator('.ez-decision-flow__question-label'),
        ).toHaveText('2 of 2 · Impact');
        await expect(dot('impact')).toHaveAttribute('aria-current', 'step');
        // The announcement names the step the flow shows.
        await expect(
            page.locator('[aria-live]').filter({ hasText: 'Step 2: Impact' }),
        ).toHaveCount(1);
        await expect(
            page.locator('[aria-live]').filter({ hasText: /^Step 1:/ }),
        ).toHaveCount(0);
    });
});

test.describe('A guided flow at rest, by touch', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test("shows a dot's label on the first tap and goes to its step on the second", async ({
        page,
    }, info) => {
        test.skip(
            info.project.name !== 'vanilla-example',
            'Shared UI touch behavior',
        );
        await page.goto('/');
        await expect(page.locator('.marking-field-wrap').first()).toBeVisible({
            timeout: 60_000,
        });
        await page.evaluate(async (url) => {
            const { mountGuidedFlow } = await import(url);
            await mountGuidedFlow();
        }, `/@fs${GUIDED_FLOW_PAGE}`);
        const flow = page.locator('#guided-flow-check');
        const impact = flow.locator(
            '.ez-decision-flow__step-dot[data-category-id="impact"]',
        );
        await expect(impact).toBeVisible();
        await impact.tap();
        await expect(
            flow.locator('.ez-decision-flow__dot-preview'),
        ).toBeVisible();
        await expect(impact).toHaveAttribute('data-previewing', '');
        await impact.tap();
        await expect(
            flow.locator('.ez-decision-flow__question-label'),
        ).toHaveText('2 of 2 · Impact');
    });
});
