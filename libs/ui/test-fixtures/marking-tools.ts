import { expect, vi } from 'vitest';

/** Open a field's tools and return the portaled popup that belongs to it. */
export function openFieldTools(scope: ParentNode): HTMLElement | null {
    const mark = scope.querySelector<HTMLButtonElement>(
        '.ez-status-mark--tools',
    );
    if (!mark) return null;
    if (mark.getAttribute('aria-expanded') !== 'true') mark.click();
    return mark.ownerDocument.getElementById(
        mark.getAttribute('aria-describedby') ?? '',
    );
}

/** The first favorite once the open tools have loaded the saved markings. */
export function favoriteRow(): Promise<HTMLElement> {
    return vi.waitFor(() => {
        const row = document.body.querySelector<HTMLElement>(
            '.ez-favorites-panel__embedded [data-favorite-marking]:not([disabled])',
        );
        expect(row).not.toBeNull();
        return row!;
    });
}
