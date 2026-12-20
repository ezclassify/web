import type { EzClassifyUI } from '../src/ezclassify-ui';

/** Wait for this form's initial mounts and seeds, including remote reads. */
export async function whenReady(ui: EzClassifyUI): Promise<void> {
    if (ui.isReady) return;
    await new Promise<void>((resolve) => {
        const ready = (event: Event) => {
            if (event.target !== ui.root) return;
            ui.root.removeEventListener('ezclassify:ready', ready);
            resolve();
        };
        ui.root.addEventListener('ezclassify:ready', ready);
    });
}
