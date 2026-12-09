/**
 * Show a marking as text that wraps only at its separators. A marking's tokens
 * carry hyphens of their own (a hyphen joins the parts of one token), and a
 * browser would otherwise end a line after any of them. Each run of characters
 * between separators (whitespace and the slash) is held together. A line may
 * end after a space or after a slash, and a browser offers no break after a
 * slash by itself, so one is offered there. The `ez-marking-run` class (shared
 * component styles and the controller styles) holds a run together.
 */
export function setMarkingText(parent: HTMLElement, text: string): void {
    parent.textContent = '';
    for (const part of text.match(/[^\s/]+|[\s/]+/g) ?? []) {
        if (/^[\s/]/.test(part)) {
            for (const piece of part.split(/(?<=\/)/)) {
                parent.appendChild(document.createTextNode(piece));
                if (piece.endsWith('/'))
                    parent.appendChild(document.createElement('wbr'));
            }
            continue;
        }
        const run = document.createElement('span');
        run.className = 'ez-marking-run';
        run.textContent = part;
        parent.appendChild(run);
    }
}
