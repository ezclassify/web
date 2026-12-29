/**
 * A document form that an application saves and opens again, mounted on the
 * page it is imported into, for browser checks of what a saved marking says
 * once it is loaded back.
 */

import { connectContext } from '@ezclassify/rest-client';
import { EzClassifyUI, type EzClassifyState } from '../src/index';

/** What an application keeps of a marking, as the README saves it. */
export type SavedMarking = Pick<EzClassifyState, 'rendered' | 'assertions'>;

let forms: EzClassifyUI | undefined;

/** Open the form as its application serves it, with no marking restored. */
export async function openForm(baseUrl: string): Promise<void> {
    forms?.destroy();
    document.body.innerHTML = `<form id="reopened-form" data-ezclassify-whole="report">
        <label for="report">Report marking</label>
        <input id="report" value="CONFIDENTIAL" data-ezclassify-controller="marking" />
        <label for="annex">Annex marking</label>
        <input id="annex" data-ezclassify-controller="marking" />
        <div data-ezclassify-controller="banner" data-ezclassify-aggregate="report"></div>
    </form>`;
    const client = await connectContext({
        baseUrl,
        contextId: 'cedar-valley',
        contextVersion: '1.0.0',
    });
    const root = document.querySelector<HTMLElement>('#reopened-form')!;
    const ready = new Promise((resolve) =>
        root.addEventListener('ezclassify:ready', resolve, { once: true }),
    );
    forms = new EzClassifyUI(client, { root });
    await ready;
}

/** Save the annex the way the README does. */
export function save(): string {
    const { rendered, assertions } = forms!.store.get('annex');
    return JSON.stringify({ rendered, assertions });
}

/** Load a saved annex: its text and facts, or its facts alone. */
export async function load(saved: string, text: boolean): Promise<void> {
    const { rendered, assertions } = JSON.parse(saved) as SavedMarking;
    if (text) await forms!.store.seedRendered('annex', rendered);
    await forms!.store.seedAssertions('annex', assertions);
}

/** What the annex and the document it belongs to say. */
export function verdicts() {
    const annex = forms!.store.get('annex');
    const whole = forms!.store.getWholeRollup('report');
    return {
        annex: annex.valid,
        whole: whole.valid,
        refused: [...annex.assertions, ...whole.assertions].every(
            (fact) => fact.refused === true,
        ),
    };
}
