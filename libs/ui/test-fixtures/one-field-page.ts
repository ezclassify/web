/**
 * One marking field of a chosen kind, mounted on the page it is imported into,
 * for browser checks of what typing leaves in it and in the store.
 */
import { connectContext } from '@ezclassify/rest-client';
import { EzClassifyUI } from '../src/index';

let form: EzClassifyUI | undefined;

/** Mount the field, holding `value`, over a Context of the runtime at `baseUrl`. */
export async function openField(
    baseUrl: string,
    contextId: string,
    kind: string,
    value = '',
): Promise<void> {
    form?.destroy();
    document.body.innerHTML = `<form id="one-field">
        <label for="marking">Marking</label>
        <input id="marking" data-ezclassify-controller="${kind}" />
        <button type="button">Next</button>
    </form>`;
    document.querySelector('input')!.value = value;
    const client = await connectContext({
        baseUrl,
        contextId,
        contextVersion: '0.0.0',
    });
    const root = document.querySelector<HTMLElement>('#one-field')!;
    const ready = new Promise((resolve) =>
        root.addEventListener('ezclassify:ready', resolve, { once: true }),
    );
    form = new EzClassifyUI(client, { root });
    await ready;
}

/** The facts the field stores. */
export function stored(): string[] {
    return form!.store
        .get('marking')
        .assertions.map((fact) => `${fact.categoryId}:${fact.conceptId}`)
        .sort();
}
