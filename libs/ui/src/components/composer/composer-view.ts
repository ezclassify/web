import { bindTextToolsEdges } from '../text-caret-edge';
import { bindMarkingToolsShortcut } from '../marking-tools';
import { setMarkingText } from '../marking-text';
/**
 * ComposerView: the one row renderer and surface every field's picker paints.
 *
 * The view owns DOM and events only. It forwards the field input's events to a
 * {@link ComposerController} and paints each snapshot: the pinned result row,
 * the needed strip, the list (flat and ranked for a query, grouped for
 * browsing), gated rows and the live region. What a key or tap means is decided
 * by the controller, never here.
 *
 * Surfaces. On a fine pointer, or on any viewport at least
 * {@link SHEET_BREAKPOINT} wide, the list is a popover anchored to the field. On
 * a coarse pointer below that width it is a sheet docked to the top of the
 * keyboard, with its own copy of the field at the top so the typed text stays
 * in view, under a bar with Cancel and Done so a phone user can see how to
 * finish. The sheet's input becomes the focus owner while the sheet is open;
 * the field's own input mirrors the draft and shows it when the sheet closes.
 *
 * Accessibility follows the APG editable combobox with a grouped listbox: the
 * text input owns row and category navigation; heading arrows jump categories.
 * The active row is conveyed through `aria-activedescendant`, `aria-selected`
 * means "in the marking" and nothing else, group labels are presentational and
 * never in the arrow path. One polite live region per field carries counts, the
 * result, commits and parse failures.
 */

import { t } from '../../i18n';
import { removalNoteText } from '../../attached-phrases';
import { isMacPlatform } from '../dom-helpers';
import { copyOverlayTheme, portalViewportOverlay } from '../overlay-portal';
import type { AdoptedStyles } from '../../styles/adopt';
import {
    isInternalScroll,
    listenForViewportChanges,
    positionPopover,
    positionCompactSheet,
    positionSheet,
    revealRow,
    keyboardUp,
    holdPageScroll,
} from './composer-placement';
import {
    commitSettled,
    isTypingFragment,
    ruleMessageOf,
    type CommitOutcome,
    type ComposerController,
    type ComposerRow,
    type ComposerSnapshot,
} from './composer-controller';
import { suggestionDepth } from './suggestion-catalog';
import { ruleErrorsFrom } from '../rule-errors';
import { dismissStatusMarkPopover, setStatusMarkDraft } from '../status-mark';
import { OPTION_HINT_CUE } from '../option-hint';
import composerCss from './composer.css?inline';

/** More broken rules than this fold under one line in the result row. */
const FOLD_OVER = 3;

/** Below this width a coarse pointer gets the docked sheet. */
export const SHEET_BREAKPOINT = 768;

/** Ranked rows shown before "more", by surface. */
const CAP_POPOVER = 8;
const CAP_SHEET = 5;

/** How often, and how many times, an active row asks again for its definition. */
const DEFINITION_RETRY_MS = 200;
const DEFINITION_RETRIES = 10;

/** Rows PageUp and PageDown move the active row by. */
const PAGE = 5;

/** Change marks shown in the result row before the rest become a count. */
const MAX_CHANGE_MARKS = 4;
const NO_DRAFT_FIXES = [] as const;

/**
 * Delay before a blur commits when the blur came from a press on the surface,
 * so that press (a row, the result row) lands first: some platforms take focus
 * away from the input on the press, before its own click handler runs. Any
 * other blur commits at once.
 */
const BLUR_COMMIT_DELAY_MS = 120;

/** Why the composer is opening. */
export type ComposerOpenReason = 'typing' | 'keyboard' | 'pointer' | 'api';

/** Internal event emitted on the picker surface after it closes. */
export const COMPOSER_DISMISSED = 'composer-dismissed';

export interface ComposerDismissal {
    /** Whether the close left no pending or invalid draft. */
    readonly clean: boolean;
}

/** What a field tells the view about itself. */
export interface ComposerViewOptions {
    readonly controller: ComposerController;
    /** The field's own text input (the focus owner on a popover). */
    readonly input: HTMLInputElement | HTMLTextAreaElement;
    /** The field box the popover anchors to and never covers. */
    readonly anchor: HTMLElement;
    /** The box the popover's left edge is clamped within. */
    readonly bounds?: HTMLElement;
    /** Owning field when the anchor is an inline editor within body text. */
    readonly field?: HTMLElement;
    /**
     * Permanent painted field box for ended-sheet focus, when the anchor is
     * temporary.
     */
    readonly focusTarget?: HTMLElement;
    /**
     * The field's accessible name: the id of a visible label when there is one,
     * and its text for surfaces that need a string.
     */
    readonly label: () => { id?: string; text: string };
    /** CSS that must follow the portaled surface (the field's own sheet). */
    readonly css?: string;
    /** Validation of the held marking when there is no unsaved draft. */
    readonly committedValidity?: () => string;
    /** Always swallow Enter (a textarea or inline editor holding one line). */
    readonly singleLine?: boolean;
    /** Placeholder for the sheet's input. */
    readonly placeholder?: string;
    /** Concept detail for the active row's definition line. */
    readonly describeConcept?: (
        conceptId: string,
        categoryId: string,
    ) => string | undefined;
    /** The composer opened, closed or changed side. */
    readonly onPlacement?: (open: boolean) => void;
    /**
     * What the field says about its held value under the field, which the open
     * list covers: shown in the list as well while it is open.
     */
    readonly fieldNotice?: () => string | null;
    /**
     * The field control that must remain reachable while its phone sheet is
     * open.
     */
    readonly sheetTools?: () => HTMLElement | null;
    /** Hosts can offer explicit removal of the marking in the phone sheet. */
    /** Whole-field text may reach its tools at the collapsed trailing edge. */
    readonly textToolsEdges?: () => boolean;
    /** An owned chip preceding the filter, retaining its unfinished draft. */
    readonly textStartNeighbor?: () => HTMLElement | null;
    /** The input itself is a complete marking, including when initially empty. */
    readonly correctWholeMarking?: boolean;
    /** The draft text changed; the field mirrors it (height, width, paint). */
    readonly onDraft?: (text: string, spellingEdit: boolean) => void;
    /**
     * Whether a node focus moves to is the field's own chrome (its favorites
     * button, say). Focus there keeps the edit open until it leaves the chrome,
     * so a control acting on that edit retains its target. Tab out of the input
     * is the exception: it leaves the field, so its blur commits.
     */
    readonly isFieldChrome?: (node: Node) => boolean;
    /** Park focus after Escape closes a clean phone sheet. */
    readonly parkOnCleanSheetEscape?: boolean;
    /** A blur finished committing. */
    readonly onBlurCommit?: (outcome: CommitOutcome) => void;
    /**
     * Escape found nothing to do in the composer (list closed, draft clean).
     * Return true when the field used the key. Explicit sheet Cancel supplies
     * `true`; an idle keyboard Escape keeps its ordinary text-editor handoff.
     */
    readonly onEscapeIdle?: (fromSheet?: boolean) => boolean;
    /**
     * Up or Down, with any modifier, while the list is closed, for a field
     * whose own text has lines (the inline editor inside a text area). Return
     * true when the field moved focus and caret into that text: the view then
     * leaves the key to the browser, which moves the caret a line there, and
     * opens nothing. Without it, Down opens the list as in any combobox.
     */
    readonly onLineMove?: (direction: 'up' | 'down') => boolean;
    /**
     * Enter (or Done) committed, stored or unchanged, and the composer closed.
     * `fromSheet` says it closed the phone sheet, where the field should not
     * take focus back (that would bring the keyboard up again).
     */
    readonly onEnterCommit?: (
        outcome: CommitOutcome,
        fromSheet: boolean,
    ) => void;
}

let nextId = 0;

/**
 * A field input's accessible name, for the listbox and the sheet: its
 * `aria-labelledby` target, else its `aria-label`, else its visible label
 * (given an id so it can be referenced), else `fallback`.
 */
export function accessibleLabel(
    input: HTMLInputElement | HTMLTextAreaElement,
    fallback: string,
): { id?: string; text: string } {
    // The accessible name's own order: aria-labelledby, then aria-label, then
    // a <label>. A field can carry a short aria-label beside a <label> that
    // also holds instructions; its name is the short one.
    const ref = input.getAttribute('aria-labelledby');
    if (ref) {
        const target = document.getElementById(ref.split(/\s+/)[0]);
        if (target)
            return {
                id: target.id,
                text: target.textContent?.trim() || fallback,
            };
    }
    const named = input.getAttribute('aria-label')?.trim();
    if (named) return { text: named };
    const label = input.labels?.[0];
    if (label) {
        if (!label.id) {
            label.id = `ez-label-${++nextId}-${Math.random().toString(36).slice(2, 6)}`;
        }
        return { id: label.id, text: label.textContent?.trim() || fallback };
    }
    return { text: fallback };
}

/**
 * Shorten a title that does not fit by taking words out of its middle, so its
 * start (what it is, "Paragraph 2:") and its end (the field's own last words)
 * both stay readable: "Paragraph 2: Document … portion markings". The start is
 * the words up to one ending in a colon among the first three, or else the
 * first word.
 *
 * @param text - The whole title
 * @param fits - Whether a candidate fits the space it has
 * @returns The title, or the longest shortened form that fits
 */
export function middleEllipsis(
    text: string,
    fits: (candidate: string) => boolean,
): string {
    if (fits(text)) return text;
    const words = text.split(/\s+/).filter(Boolean);
    const colon = words.slice(0, 3).findIndex((w) => w.endsWith(':'));
    const head = words.slice(0, colon >= 0 ? colon + 1 : 1).join(' ');
    const rest = words.slice(colon >= 0 ? colon + 1 : 1);
    for (let keep = rest.length - 1; keep >= 1; keep--) {
        const candidate = `${head} \u2026 ${rest.slice(-keep).join(' ')}`;
        if (fits(candidate)) return candidate;
    }
    return `${head} \u2026`;
}

const CATEGORY_SHORTCUTS = 'Alt+ArrowUp Alt+ArrowDown';

function rowCategory(row?: ComposerRow): string | undefined {
    if (row?.kind === 'concept') return row.suggestion.categoryId;
    if (row?.kind === 'browse') return row.categoryId;
    return undefined;
}

/** See the module comment. */
export class ComposerView {
    readonly announcer: HTMLDivElement;
    /** Shown under the field while a draft is invalid and the list is closed. */
    readonly note: HTMLDivElement;
    readonly surface: HTMLDivElement;
    readonly list: HTMLDivElement;

    private readonly opts: ComposerViewOptions;
    private readonly controller: ComposerController;
    private readonly id: string;
    private readonly result: HTMLDivElement;
    private readonly resultContent: HTMLDivElement;
    private readonly needs: HTMLDivElement;
    private readonly status: HTMLDivElement;
    private readonly gated: HTMLDivElement;
    private readonly sheetField: HTMLDivElement;
    private readonly sheetDone: HTMLButtonElement;
    private readonly sheetCancel: HTMLButtonElement;
    private readonly sheetLabel: HTMLDivElement;
    private readonly sheetTools: HTMLDivElement;
    private readonly sheetActions: HTMLDivElement;
    private sheetToolsHome: { node: HTMLElement; marker: Comment } | null =
        null;
    /** The sheet's whole title; the label may show it shortened. */
    private sheetTitle = '';
    private readonly sheetInput: HTMLInputElement;
    private readonly portalStyle: AdoptedStyles | null;
    private readonly unsubscribe: () => void;
    private readonly listeners: Array<() => void> = [];
    private sheet = false;
    /** A synchronous internal handoff must not become a blur commit. */
    private parkingFocus = false;
    /**
     * The sheet with the keyboard up (see keyboardUp): only the bar, the input,
     * a one-line result and the rules' fold line stay fixed; everything else
     * scrolls with the list.
     */
    private compact = false;
    /** The rules' fold is open (kept across reads, reset on each open). */
    private problemsOpen = false;
    /** The result, needs and options share one scrollport in every layout. */
    private readonly scroller: HTMLDivElement;
    /** Releases the page held still while the sheet is open. */
    private releasePage: (() => void) | null = null;
    private placed = false;
    /**
     * The popover's side is fixed for this open. Set on the first placement
     * after the list's content is known (catalog loaded, draft read): a side
     * chosen for an empty list would lock a long list into the smaller room.
     */
    private sideLocked = false;
    /**
     * Set when this open's popover did not fit with the broken rules listed in
     * full, so they fold under one line (see {@link paintResult}).
     */
    private foldForRoom = false;
    private stopViewport: (() => void) | null = null;
    private pointerIntent = false;
    private pressInSurface = false;
    private blurTimer: ReturnType<typeof setTimeout> | null = null;
    private lastQuery = '';
    private lastScope: string | null = null;
    private pointerRowAnchor: { id: string; offset: number } | null = null;
    private destroyed = false;
    private chromeSuspended = false;
    private suspendingTools = false;
    /**
     * Set by a Tab that lets focus leave the input. Tab is the keyboard's way
     * of leaving the field, so the blur it causes commits even when focus lands
     * on the field's own chrome; a press or an arrow into the chrome still
     * keeps the edit open for the tools.
     */
    private leavingByTab = false;
    /** Nonzero while the field writes its own committed value back. */
    private muted = 0;

    constructor(options: ComposerViewOptions) {
        this.opts = options;
        this.controller = options.controller;
        this.id = `ez-composer-${++nextId}-${Math.random().toString(36).slice(2, 6)}`;

        this.announcer = document.createElement('div');
        this.announcer.className = 'ez-sr-only';
        this.announcer.setAttribute('role', 'status');
        this.announcer.setAttribute('aria-live', 'polite');
        this.announcer.setAttribute('aria-atomic', 'true');

        this.note = document.createElement('div');
        this.note.className = 'ez-composer-note';
        this.note.id = `${this.id}-note`;
        this.note.hidden = true;

        this.surface = document.createElement('div');
        this.surface.className = 'ez-composer';
        this.surface.id = this.id;
        this.surface.hidden = true;

        this.sheetField = document.createElement('div');
        this.sheetField.className = 'ez-composer__sheet-field';
        this.sheetLabel = document.createElement('div');
        this.sheetLabel.className = 'ez-composer__sheet-label';
        this.sheetLabel.id = `${this.id}-sheet-label`;
        this.sheetInput = document.createElement('input');
        this.sheetInput.type = 'text';
        this.sheetInput.className = 'ez-composer__sheet-input';
        this.sheetInput.setAttribute('autocomplete', 'off');
        this.sheetInput.setAttribute('autocapitalize', 'characters');
        this.sheetInput.setAttribute('spellcheck', 'false');
        this.sheetInput.setAttribute('aria-labelledby', this.sheetLabel.id);
        if (options.placeholder)
            this.sheetInput.placeholder = options.placeholder;
        // The keyboard's Done key and a tap outside are the only other ways
        // to finish, and neither says so. The bar names both ways out where a
        // phone user expects them: Cancel on the left, Done on the right.
        const barButton = (className: string, text: string) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = `ez-composer__sheet-button ${className}`;
            button.textContent = text;
            return button;
        };
        this.sheetCancel = barButton(
            'ez-composer__sheet-cancel',
            t('composer.cancel'),
        );
        this.sheetDone = barButton(
            'ez-composer__sheet-done',
            t('composer.done'),
        );
        const bar = document.createElement('div');
        bar.className = 'ez-composer__sheet-bar';
        this.sheetTools = document.createElement('div');
        this.sheetTools.className = 'ez-composer__sheet-tools';
        this.sheetTools.hidden = true;
        this.sheetActions = document.createElement('div');
        this.sheetActions.className = 'ez-composer__sheet-actions';
        this.sheetActions.append(this.sheetTools, this.sheetDone);
        bar.append(this.sheetCancel, this.sheetLabel, this.sheetActions);
        this.sheetField.append(bar, this.sheetInput);

        this.result = document.createElement('div');
        this.result.className = 'ez-composer__result';
        this.result.id = `${this.id}-result`;
        this.resultContent = document.createElement('div');
        this.resultContent.className = 'ez-composer__result-content';
        this.result.appendChild(this.resultContent);

        this.needs = document.createElement('div');
        this.needs.className = 'ez-composer__needs';

        this.status = document.createElement('div');
        this.status.className = 'ez-composer__status';

        this.list = document.createElement('div');
        this.list.className = 'ez-composer__list';
        this.list.id = `${this.id}-list`;
        this.list.setAttribute('role', 'listbox');
        this.list.setAttribute('aria-multiselectable', 'true');

        this.gated = document.createElement('div');
        this.gated.className = 'ez-composer__gated';

        this.scroller = document.createElement('div');
        this.scroller.className = 'ez-composer__scroll';
        this.scroller.append(
            this.result,
            this.needs,
            this.status,
            this.list,
            this.gated,
        );

        this.surface.append(this.sheetField, this.scroller);
        bindMarkingToolsShortcut(this.surface);
        if (options.textToolsEdges) {
            this.listeners.push(
                bindTextToolsEdges(
                    options.anchor,
                    () => options.input,
                    () => options.sheetTools?.() ?? null,
                    options.textToolsEdges,
                    options.textStartNeighbor,
                ),
            );
            this.listeners.push(
                bindTextToolsEdges(
                    this.surface,
                    () => this.sheetInput,
                    () => options.sheetTools?.() ?? null,
                    options.textToolsEdges,
                    options.textStartNeighbor,
                ),
            );
        }
        this.portalStyle = portalViewportOverlay(
            this.surface,
            options.anchor,
            (options.css ?? '') + composerCss,
            options.field ?? options.anchor,
        );

        this.wireInput(options.input);
        this.wireInput(this.sheetInput);
        this.wireSurface();
        this.applyComboboxAttrs(options.input);
        this.unsubscribe = this.controller.subscribe((s, spellingEdit) =>
            this.paint(s, spellingEdit),
        );
        this.paint(this.controller.snapshot());
    }

    // --- Public ------------------------------------------------------------------

    /** The input that owns focus right now (the sheet's while it is open). */
    get activeInput(): HTMLInputElement | HTMLTextAreaElement {
        return this.sheet && this.controller.isOpen
            ? this.sheetInput
            : this.opts.input;
    }

    /** Whether focus is in the field's input, the sheet's, or the surface. */
    private holdsFocus(): boolean {
        const active = document.activeElement;
        return (
            active === this.opts.input ||
            active === this.sheetInput ||
            (active instanceof Node && this.surface.contains(active))
        );
    }

    /** True while the sheet (not the popover) is the surface. */
    get isSheet(): boolean {
        return this.sheet;
    }

    /** Open the composer. `pointer` and `api` opens may move to the sheet. */
    async open(reason: ComposerOpenReason): Promise<void> {
        if (this.destroyed) return;
        this.chromeSuspended = false;
        const wasOpen = this.controller.isOpen;
        if (!wasOpen) {
            // A hardware keyboard on a tablet keeps the popover: the sheet is
            // for a tap that brings up the on-screen keyboard.
            this.sheet =
                (reason === 'pointer' || reason === 'api') && this.wantsSheet();
            this.placed = false;
            this.sideLocked = false;
            // A new open starts the sheet at its content's height again.
            delete this.surface.dataset.sheetHeight;
            this.foldForRoom = false;
            this.problemsOpen = false;
            this.controller.setCap(this.sheet ? CAP_SHEET : CAP_POPOVER);
        }
        const opening = this.controller.open(reason !== 'typing');
        if (!wasOpen && this.sheet) {
            this.releasePage?.();
            this.releasePage = holdPageScroll(document);
            this.sheetInput.value = this.controller.draftText;
            // Focus moves inside the user's own tap, so the keyboard stays up.
            this.sheetInput.focus();
            const caret = this.controller.draftCaret;
            this.sheetInput.setSelectionRange(caret, caret);
        }
        await opening;
    }

    /**
     * Close the composer. A closing popover leaves focus in the field; a
     * closing sheet hands it to the field box (see {@link parkFocus}).
     */
    close(): void {
        this.controller.close();
    }

    /** Whether tools currently hold this editor's uncommitted session. */
    get isToolsSuspended(): boolean {
        return this.chromeSuspended;
    }

    /** Return to the retained input without committing or opening suggestions. */
    resumeFromTools(): void {
        this.chromeSuspended = false;
    }

    /** Hide suggestions while field tools keep the current draft and target. */
    suspendForTools(): void {
        if (this.destroyed) return;
        this.chromeSuspended = true;
        this.suspendingTools = true;
        // The tools caller transfers focus after the sheet restores its
        // branding button to the field. Parking it here would commit the
        // draft while that transfer is still in progress.
        this.controller.close();
        this.suspendingTools = false;
    }

    /**
     * Return focus to the field after the sheet closes, without its text input:
     * on a phone, focusing the input would bring the keyboard up again for an
     * edit that just ended. The field box takes focus until the next move, so
     * neither the place in the page nor a screen reader's position is lost to
     * the document body.
     */
    private parkFocus(): void {
        if (this.destroyed) return;
        const anchor = this.opts.focusTarget ?? this.opts.anchor;
        const focused = document.activeElement;
        // Focus the host has already placed somewhere else stays there.
        if (
            focused &&
            focused !== document.body &&
            !this.surface.contains(focused) &&
            !anchor.contains(focused)
        ) {
            return;
        }
        const leave = () => {
            if (focused instanceof HTMLElement) focused.blur();
        };
        if (!anchor.isConnected) return leave();
        const borrowed = !anchor.hasAttribute('tabindex');
        if (borrowed) anchor.tabIndex = -1;
        if (this.blurTimer) {
            clearTimeout(this.blurTimer);
            this.blurTimer = null;
        }
        this.parkingFocus = true;
        try {
            anchor.focus({ preventScroll: true });
        } finally {
            this.parkingFocus = false;
        }
        if (!borrowed) return;
        if (document.activeElement !== anchor) {
            anchor.removeAttribute('tabindex');
            return leave();
        }
        anchor.addEventListener(
            'blur',
            () => anchor.removeAttribute('tabindex'),
            { once: true },
        );
    }

    /** Refresh native validity after the held marking's diagnostics change. */
    refreshValidity(): void {
        this.paint(this.controller.snapshot());
    }

    /** Tear down listeners and the portaled surface. */
    destroy(): void {
        this.destroyed = true;
        this.clearHoveredDefinition();
        this.restoreSheetTools();
        // A blur commit still waiting on a press goes with the view. The field
        // commits an open draft itself before it tears down (see
        // teardown-write.ts), through the same commit a blur would run.
        if (this.blurTimer) clearTimeout(this.blurTimer);
        if (this.definitionRetry.timer)
            clearTimeout(this.definitionRetry.timer);
        this.unsubscribe();
        for (const off of this.listeners) off();
        this.stopViewport?.();
        this.releasePage?.();
        this.releasePage = null;
        this.surface.remove();
        this.portalStyle?.release();
        this.announcer.remove();
        this.note.remove();
        const input = this.opts.input;
        for (const name of [
            'role',
            'aria-expanded',
            'aria-controls',
            'aria-autocomplete',
            'aria-activedescendant',
            'aria-haspopup',
            'aria-invalid',
            'aria-keyshortcuts',
            'enterkeyhint',
        ]) {
            input.removeAttribute(name);
        }
        input.setCustomValidity('');
    }

    /**
     * Run a field's own synchronous write of its value to the host input. A
     * field that writes its host and dispatches the native `input` event (the
     * host form contract) would otherwise have that echo read back as typing.
     * Only the write itself is muted: a commit's store round trip is not, so
     * what the user types while it is out still reaches the draft.
     */
    muteInput(write: () => void): void {
        this.muted++;
        try {
            write();
        } finally {
            this.muted--;
        }
    }

    /** Say something in the field's live region. */
    announce(text: string): void {
        this.announcer.textContent = '';
        // A fresh text node after a frame makes screen readers re-read an
        // identical message, which a plain textContent swap does not.
        requestAnimationFrame(() => {
            if (!this.destroyed) this.announcer.textContent = text;
        });
    }

    // --- Events --------------------------------------------------------------------

    private on<K extends keyof HTMLElementEventMap>(
        el: HTMLElement | Document | Window,
        type: K | string,
        fn: (e: Event) => void,
        options?: AddEventListenerOptions | boolean,
    ): void {
        el.addEventListener(type, fn, options);
        this.listeners.push(() => el.removeEventListener(type, fn, options));
    }

    private wireInput(input: HTMLInputElement | HTMLTextAreaElement): void {
        // Whether the input about to land replaces all of the text: one
        // keystroke, paste or drop over a selection of everything. A
        // composition decides at its start and counts only once it commits
        // text; one canceled leaves the text as it was.
        let replacesAll = false;
        let composingOverAll = false;
        const coversAll = () =>
            input.value.length > 0 &&
            input.selectionStart === 0 &&
            input.selectionEnd === input.value.length;
        // Some hosts send paste followed by a plain input, with neither
        // beforeinput nor inputType. Remember only the selection, for this
        // event turn. A cancelled paste cannot arm a later edit.
        let wholePaste = false;
        if (this.opts.correctWholeMarking) {
            this.on(input, 'paste', (event) => {
                wholePaste =
                    !event.defaultPrevented && (!input.value || coversAll());
                if (wholePaste)
                    setTimeout(() => {
                        wholePaste = false;
                    }, 0);
            });
        }
        this.on(input, 'beforeinput', (e) => {
            const event = e as InputEvent;
            if (
                event.inputType === 'historyUndo' &&
                event.cancelable &&
                this.controller.undoSpelling()
            ) {
                event.preventDefault();
                return;
            }
            replacesAll =
                !event.isComposing &&
                /^(insert|delete)/.test(event.inputType) &&
                event.inputType !== 'insertCompositionText' &&
                coversAll();
        });
        this.on(input, 'compositionstart', () => {
            composingOverAll = coversAll();
        });
        this.on(input, 'compositionend', (e) => {
            const committed = !!(e as CompositionEvent).data;
            const over = composingOverAll;
            composingOverAll = false;
            if (!over || !committed || this.destroyed) return;
            void this.controller.input(
                input.value,
                input.selectionStart ?? input.value.length,
                'replace-all',
            );
        });
        this.on(input, 'input', (e) => {
            const kind = (e as InputEvent).inputType ?? '';
            const paste =
                this.opts.correctWholeMarking &&
                !(e as InputEvent).isComposing &&
                ((kind === 'insertFromPaste' &&
                    (wholePaste ||
                        replacesAll ||
                        !this.controller.draftText)) ||
                    (!kind && wholePaste));
            wholePaste = false;
            const edit = paste
                ? 'paste'
                : replacesAll
                  ? 'replace-all'
                  : kind === 'historyUndo'
                    ? 'undo'
                    : kind === 'historyRedo'
                      ? 'redo'
                      : undefined;
            replacesAll = false;
            if (this.destroyed || this.muted > 0) return;
            // The same text pasted over itself changes nothing on screen, but
            // the value was stated again.
            if (
                input.value === this.controller.draftText &&
                edit !== 'replace-all' &&
                edit !== 'paste'
            )
                return;
            this.pointerRowAnchor = null;
            void this.controller.input(
                input.value,
                input.selectionStart ?? input.value.length,
                edit,
                this.opts.correctWholeMarking && !(e as InputEvent).isComposing,
            );
            if (!this.controller.isOpen) void this.open('typing');
        });
        this.on(input, 'keydown', (e) => this.onKeydown(e as KeyboardEvent));
        for (const type of ['click', 'keyup', 'select']) {
            this.on(input, type, (e) => {
                if (type === 'keyup' && !this.isCaretKey(e as KeyboardEvent))
                    return;
                if (input !== this.activeInput) return;
                void this.controller.input(
                    input.value,
                    input.selectionStart ?? input.value.length,
                );
            });
        }
        this.on(input, 'pointerdown', () => {
            this.pointerRowAnchor = null;
            this.pointerIntent = true;
        });
        this.on(input, 'focus', () => {
            if (this.blurTimer) {
                clearTimeout(this.blurTimer);
                this.blurTimer = null;
            }
            this.pressInSurface = false;
            // Focus alone never opens the list: a keyboard user tabbing
            // through a form should not have a popup land on every field. A
            // press is an explicit request, so it does.
            if (this.pointerIntent && input === this.opts.input) {
                this.pointerIntent = false;
                void this.open('pointer');
            }
        });
        this.on(input, 'blur', (e) =>
            this.onBlur((e as FocusEvent).relatedTarget),
        );
    }

    private isCaretKey(e: KeyboardEvent): boolean {
        return ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key);
    }

    private wireSurface(): void {
        // Pressing on the surface must neither blur the input nor count as
        // leaving the field.
        this.on(this.surface, 'mousedown', (e) => {
            if (e.target !== this.sheetInput) e.preventDefault();
        });
        this.on(this.surface, 'pointerdown', () => {
            this.pointerRowAnchor = null;
            this.pressInSurface = true;
        });
        this.on(
            this.scroller,
            'wheel',
            () => {
                this.pointerRowAnchor = null;
            },
            { passive: true },
        );
        // A press on the surface is over once its click has landed (or the
        // pointer gave up). Cleared a turn later, so a blur that the same
        // press caused still sees it; left set, the flag would make the next,
        // unrelated blur (a click elsewhere, Tab) wait for a press that
        // already ended and then pull focus back instead of committing.
        const pressEnded = () =>
            setTimeout(() => {
                this.pressInSurface = false;
            }, 0);
        this.on(this.surface, 'click', pressEnded, true);
        this.on(this.surface, 'pointercancel', pressEnded);
        // iOS does not blur an input when the user taps a blank part of the
        // page, so an outside press has to end the edit explicitly.
        this.on(
            document,
            'pointerdown',
            (e) => {
                if (!this.controller.isOpen) return;
                const target = e.target as Node | null;
                if (!target) return;
                if (this.surface.contains(target)) return;
                if (this.opts.anchor.contains(target)) return;
                if (this.opts.input.contains(target)) return;
                if (this.opts.isFieldChrome?.(target)) return;
                this.activeInput.blur();
            },
            true,
        );
        // Chrome can hold focus while the draft stays open (Favorites is
        // portaled). Its eventual exit must settle through the same blur path.
        this.on(document, 'focusout', (event) => {
            if (
                this.destroyed ||
                this.suspendingTools ||
                (!this.controller.isOpen && !this.chromeSuspended)
            )
                return;
            const { target, relatedTarget } = event as FocusEvent;
            if (target instanceof Node && this.opts.isFieldChrome?.(target))
                this.onBlur(relatedTarget);
        });
        // A press on the result row stores it, except on the folded broken
        // rules: opening them to read is not a choice of the result.
        this.on(this.result, 'click', (e) => {
            const target = e.target as Element | null;
            if (
                target?.closest('.ez-composer__problems') ||
                this.sheetDone.contains(target)
            )
                return;
            void this.commitFromResult();
        });
        this.on(this.sheetDone, 'click', () => void this.commitFromResult());
        this.on(this.sheetDone, 'blur', (event) => {
            if (this.controller.isOpen)
                this.onBlur((event as FocusEvent).relatedTarget);
        });
        this.on(this.sheetCancel, 'click', () => this.cancelSheet());
    }

    private onKeydown(e: KeyboardEvent): void {
        if (this.destroyed) return;
        if (e.isComposing || e.keyCode === 229) return;
        if (
            (e.metaKey || e.ctrlKey) &&
            !e.shiftKey &&
            !e.altKey &&
            e.key.toLowerCase() === 'z' &&
            this.controller.undoSpelling()
        ) {
            e.preventDefault();
            return;
        }
        this.pointerRowAnchor = null;
        const open = this.controller.isOpen;
        const vertical = e.key === 'ArrowDown' || e.key === 'ArrowUp';
        if (
            vertical &&
            !open &&
            this.opts.onLineMove?.(e.key === 'ArrowDown' ? 'down' : 'up')
        ) {
            return;
        }
        if (e.altKey && vertical) {
            e.preventDefault();
            if (open) this.jumpCategory(e.key === 'ArrowDown' ? 1 : -1);
            else void this.open('keyboard');
            return;
        }
        switch (e.key) {
            case 'ArrowDown':
                e.preventDefault();
                if (!open) void this.open('keyboard');
                else this.controller.move(1);
                return;
            case 'ArrowUp':
                if (open) {
                    e.preventDefault();
                    this.controller.move(-1);
                }
                return;
            case 'PageDown':
            case 'PageUp':
                if (open) {
                    e.preventDefault();
                    this.controller.move(e.key === 'PageDown' ? PAGE : -PAGE);
                }
                return;
            case 'Enter': {
                // Ctrl/Cmd+Enter is the family's "set marking" shortcut. An
                // editor the caret opened without a list (the marked fields do
                // that when the caret moves into a mark) answers it by showing
                // the list, so the shortcut the hint names always does
                // something. It opens the way the field's own shortcut and
                // hint button do, so a phone gets the same sheet either way.
                if (
                    (e.ctrlKey || e.metaKey) &&
                    !e.shiftKey &&
                    !e.altKey &&
                    !open
                ) {
                    e.preventDefault();
                    void this.open('api');
                    return;
                }
                if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
                const dirty = this.controller.isDirty();
                if (open || dirty || this.opts.singleLine) e.preventDefault();
                if (open || dirty) void this.onEnter();
                return;
            }
            case 'Tab':
                if (!e.shiftKey && this.controller.tab()) {
                    e.preventDefault();
                    return;
                }
                this.leavingByTab = true;
                // The browser moves focus as this event's default action, in
                // the same task. A Tab that something else cancels moves
                // nothing, so the mark must not outlive it.
                setTimeout(() => {
                    this.leavingByTab = false;
                }, 0);
                return;
            case 'Escape': {
                // Keep an ongoing edit alive without committing on blur. A
                // field with a resting display can park a clean sheet instead.
                if (
                    open &&
                    this.sheet &&
                    !this.controller.snapshot().scope &&
                    this.surface.contains(document.activeElement) &&
                    (!this.opts.parkOnCleanSheetEscape ||
                        this.controller.isDirty())
                )
                    this.opts.input.focus({ preventScroll: true });
                if (this.controller.escape()) {
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                }
                if (this.opts.onEscapeIdle?.()) {
                    e.preventDefault();
                    e.stopPropagation();
                }
                return;
            }
        }
    }

    private async onEnter(): Promise<void> {
        // Whether this press came from the sheet, as it was when pressed.
        const wasSheet = this.sheet;
        const outcome = await this.controller.enter();
        if (this.destroyed) return;
        if (outcome === 'stored' || outcome === 'unchanged') {
            this.close();
            if (!wasSheet) this.opts.input.focus();
            this.opts.onEnterCommit?.(outcome, wasSheet);
        } else if (outcome === 'invalid' || outcome === 'failed') {
            this.showRefusal();
        }
    }

    private async commitFromResult(): Promise<void> {
        const wasSheet = this.sheet;
        const outcome = await this.controller.commit();
        if (this.destroyed) return;
        if (commitSettled(outcome)) {
            this.close();
            if (!wasSheet) this.opts.input.focus();
            this.opts.onEnterCommit?.(outcome, wasSheet);
        } else {
            this.showRefusal();
        }
    }

    /**
     * A press of Done (or Enter) that stored nothing gets a visible answer, not
     * only the spoken one: Done gives a short shake and the reason line in the
     * result row is marked (see paintResult).
     */
    private showRefusal(): void {
        const done = this.sheetDone;
        done.classList.remove('ez-composer__sheet-done--refused');
        // Restart the animation on a second press.
        void done.offsetWidth;
        done.classList.add('ez-composer__sheet-done--refused');
        done.addEventListener(
            'animationend',
            () => done.classList.remove('ez-composer__sheet-done--refused'),
            { once: true },
        );
    }

    /**
     * The sheet's Cancel: the whole Escape ladder in one tap. Close, revert the
     * draft, then hand off to the field the way an Escape with nothing left to
     * do does, so an editor the field opened for this edit is taken down with
     * whatever it inserted. Closing first means the blur that follows commits
     * an already clean draft.
     */
    private cancelSheet(): void {
        if (this.destroyed) return;
        this.close();
        this.controller.escape();
        if (this.opts.onEscapeIdle?.(true)) {
            // The field puts focus back on its own input, which on a phone
            // brings the keyboard up again for an edit the user just
            // canceled.
            this.parkFocus();
        }
    }

    /**
     * Focus left one of the composer's inputs. Leaving the field commits
     * straight away: the draft is read as it stands, so a keystroke just before
     * the blur is in the value a host sees on the same click (a Save button, a
     * route change that unmounts the field). Only a press on the surface waits,
     * for its own click to land.
     */
    private onBlur(next: EventTarget | null): void {
        if (this.destroyed || this.parkingFocus) return;
        if (
            next === this.opts.input ||
            next === this.sheetInput ||
            (next instanceof Node && this.surface.contains(next))
        ) {
            return;
        }
        const byTab = this.leavingByTab;
        this.leavingByTab = false;
        if (
            this.pressInSurface ||
            (!byTab && next instanceof Node && this.opts.isFieldChrome?.(next))
        ) {
            this.scheduleBlur();
            return;
        }
        if (this.blurTimer) {
            clearTimeout(this.blurTimer);
            this.blurTimer = null;
        }
        this.commitOnBlur();
    }

    private commitOnBlur(): void {
        this.chromeSuspended = false;
        if (this.blurTimer) {
            clearTimeout(this.blurTimer);
            this.blurTimer = null;
        }
        void this.controller.blur().then((outcome) => {
            if (!this.destroyed) this.opts.onBlurCommit?.(outcome);
        });
    }

    private scheduleBlur(): void {
        if (this.blurTimer) clearTimeout(this.blurTimer);
        this.blurTimer = setTimeout(() => {
            this.blurTimer = null;
            if (this.destroyed) return;
            // A press that closed the sheet (Done, Cancel, the result row)
            // ended the edit, so focus is not pulled back to the field: on
            // a phone that would bring the keyboard up again.
            const pressed = this.pressInSurface;
            this.pressInSurface = false;
            const active = document.activeElement;
            if (active && this.opts.isFieldChrome?.(active)) return;
            if (pressed && this.controller.isOpen) {
                // The press landed on the list; its click keeps working with
                // the input it came from.
                if (document.activeElement !== this.activeInput) {
                    this.activeInput.focus();
                }
                return;
            }
            if (
                active === this.opts.input ||
                active === this.sheetInput ||
                (active && this.surface.contains(active))
            ) {
                return;
            }
            this.commitOnBlur();
        }, BLUR_COMMIT_DELAY_MS);
    }

    private mountSheetTools(): void {
        if (this.sheetToolsHome) return;
        const node = this.opts.sheetTools?.();
        if (!node?.parentNode) return;
        const marker = document.createComment('field tools');
        node.before(marker);
        this.sheetToolsHome = { node, marker };
        this.sheetTools.appendChild(node);
        this.sheetTools.hidden = false;
    }

    private restoreSheetTools(): void {
        const home = this.sheetToolsHome;
        if (!home) return;
        dismissStatusMarkPopover(home.node);
        setStatusMarkDraft(home.node, undefined);
        // A host that destroyed its control while the sheet was open owns its
        // removal; closing the sheet must not resurrect that control.
        if (home.node.parentNode === this.sheetTools && home.marker.parentNode)
            home.marker.replaceWith(home.node);
        else home.marker.remove();
        this.sheetToolsHome = null;
        this.sheetTools.hidden = true;
    }

    // --- Surface choice and placement --------------------------------------------

    private wantsSheet(): boolean {
        if (typeof window.matchMedia !== 'function') return false;
        return (
            window.matchMedia('(pointer: coarse)').matches &&
            window.innerWidth < SHEET_BREAKPOINT
        );
    }

    /**
     * Place the surface against its field.
     *
     * @param mayScroll - Whether this placement may scroll the page to make
     *   room below the field. A change to what the box shows may, while the
     *   user is in the field; a placement that answers a scroll or a resize
     *   must not, or it would scroll again in answer to its own scroll and undo
     *   every scroll the user makes while the list is open.
     */
    private place(mayScroll = true): void {
        if (!this.controller.isOpen) return;
        this.arrange(this.sheet && keyboardUp());
        if (this.sheet) {
            copyOverlayTheme(
                this.opts.anchor,
                this.surface,
                this.opts.field ?? this.opts.anchor,
            );
            if (this.compact) {
                // The whole band, even when the user scrolls the list.
                positionCompactSheet(this.surface, this.scroller);
            } else {
                // Keep this open's height once it has one.
                positionSheet(this.surface, this.scroller, true);
            }
            this.fitSheetTitle();
        } else {
            const width = this.popoverWidth();
            const placement = {
                surface: this.surface,
                list: this.scroller,
                input: this.opts.input,
                anchor: this.opts.anchor,
                bounds: this.opts.bounds ?? this.opts.anchor,
                field: this.opts.field,
            };
            this.surface.style.width = `${width}px`;
            // The page may be scrolled to fit the box below its field when
            // below is the first side it can fit on (see positionPopover).
            const placed = positionPopover(
                placement,
                this.sideLocked,
                mayScroll,
            );
            if (!placed.fits && !this.foldForRoom) {
                // No room for the result row and an option: fold the broken
                // rules under one line, as the phone sheet does, and place
                // the smaller box again.
                this.foldForRoom = true;
                this.paintResult(this.controller.snapshot());
                this.surface.style.width = `${width}px`;
                positionPopover(placement, this.sideLocked, false);
            }
            // positionPopover clears an inline width; keep the one set above.
            this.surface.style.width = `${width}px`;
        }
        this.placed = true;
        const s = this.controller.snapshot();
        if (
            s.reading &&
            !s.stale &&
            (s.rows.length > 0 || s.mode === 'ranked')
        ) {
            this.sideLocked = true;
        }
        this.opts.onPlacement?.(true);
    }

    /**
     * Lay the surface out for the keyboard-up sheet or back. Compact, only the
     * bar and the input stay fixed: the result block leads the scrolling area,
     * and the needs strip follows the list with the rows not yet available.
     * Every layout keeps the whole body scrollable; fixed chrome cannot squeeze
     * the options into a sliver when many categories are required.
     */
    private arrange(compact: boolean): void {
        if (compact === this.compact) return;
        this.compact = compact;
        if (compact) {
            this.surface.dataset.compact = 'true';
            this.scroller.appendChild(this.needs);
        } else {
            delete this.surface.dataset.compact;
            this.result.after(this.needs);
            this.scroller.style.maxHeight = '';
        }
    }

    /**
     * Fit the sheet's title between Cancel and Done by shortening its middle
     * (see middleEllipsis). The sheet's input is named by the whole title.
     */
    private fitSheetTitle(): void {
        const label = this.sheetLabel;
        const fits = (candidate: string): boolean => {
            label.textContent = candidate;
            return label.scrollWidth <= label.clientWidth;
        };
        label.textContent = middleEllipsis(this.sheetTitle, fits);
        if (label.textContent === this.sheetTitle) {
            this.sheetInput.removeAttribute('aria-label');
            this.sheetInput.setAttribute('aria-labelledby', label.id);
        } else {
            this.sheetInput.removeAttribute('aria-labelledby');
            this.sheetInput.setAttribute('aria-label', this.sheetTitle);
        }
    }

    /**
     * The popover matches the field's width, within a readable band: never
     * narrower than a row with its category tag needs, never wider than a
     * comfortable line, and never past the viewport.
     */
    private popoverWidth(): number {
        const anchor = this.opts.anchor.getBoundingClientRect().width;
        const rem =
            Number.parseFloat(
                getComputedStyle(document.documentElement).fontSize,
            ) || 16;
        const width = Math.min(Math.max(anchor, 22.5 * rem), 30 * rem);
        return Math.round(Math.min(width, window.innerWidth - rem));
    }

    private startTracking(): void {
        if (this.stopViewport) return;
        const reposition = (e: Event) => {
            if (
                (e.type === 'scroll' || e.type === 'scrollend') &&
                isInternalScroll(this.surface, e)
            )
                return;
            this.place(false);
        };
        // Every viewport change and page scroll places the box again, and so
        // does the end of a scroll: a box opened while the page was still
        // moving is placed once more where the field came to rest.
        this.stopViewport = listenForViewportChanges(reposition);
    }

    private stopTracking(): void {
        this.stopViewport?.();
        this.stopViewport = null;
    }

    // --- Painting --------------------------------------------------------------

    private applyComboboxAttrs(
        input: HTMLInputElement | HTMLTextAreaElement,
    ): void {
        input.setAttribute('role', 'combobox');
        input.setAttribute('aria-autocomplete', 'list');
        input.setAttribute('aria-haspopup', 'listbox');
        input.setAttribute('aria-controls', this.list.id);
        input.setAttribute('aria-expanded', 'false');
        // The field owns the category shortcuts; the arrows in the list are
        // only their pointer equivalents.
        input.setAttribute('aria-keyshortcuts', CATEGORY_SHORTCUTS);
    }

    private paint(s: ComposerSnapshot, spellingEdit = false): void {
        if (this.destroyed) return;
        const input = this.opts.input;
        // Mirror the draft into whichever input is not being typed in.
        for (const el of [input, this.sheetInput]) {
            if (s.scope !== this.lastScope) {
                el.setAttribute(
                    'aria-keyshortcuts',
                    s.scope
                        ? `${CATEGORY_SHORTCUTS} Escape`
                        : CATEGORY_SHORTCUTS,
                );
            }
            if (el.value !== s.text && document.activeElement !== el) {
                el.value = s.text;
            }
        }
        const active = this.activeInput;
        if (active.value !== s.text) {
            active.value = s.text;
            active.setSelectionRange(s.caret, s.caret);
        }
        this.opts.onDraft?.(s.text, spellingEdit);

        const label = this.opts.label();
        this.sheetTitle = label.text;
        this.sheetLabel.textContent = label.text;
        if (label.id) this.list.setAttribute('aria-labelledby', label.id);
        else this.list.setAttribute('aria-label', label.text);
        // An input with no name of its own (the inline editor) takes the
        // field's: a focused combobox must never be announced unnamed.
        const named =
            (input.labels?.length ?? 0) > 0 ||
            input.hasAttribute('aria-label') ||
            input.hasAttribute('aria-labelledby');
        if (!named) {
            if (label.id) input.setAttribute('aria-labelledby', label.id);
            else input.setAttribute('aria-label', label.text);
        }

        this.paintNote(s);
        this.applyComboboxAttrs(this.sheetInput);
        // An unsaved draft that could not be read is also invalid to the
        // host form: submitting would post text the field never stored (the
        // MarkingField host is the input holding it) or skip the field's
        // real value unnoticed. Constraint validation stops the submit and
        // says why.
        const validity =
            s.invalid && s.problem
                ? this.controller.problemText(s.problem)
                : (this.opts.committedValidity?.() ?? '');
        if (input.validationMessage !== validity) {
            input.setCustomValidity(validity);
        }
        for (const el of [input, this.sheetInput]) {
            const owns = el === active && s.open;
            el.setAttribute('aria-expanded', owns ? 'true' : 'false');
            el.setAttribute('aria-invalid', validity ? 'true' : 'false');
            el.setAttribute(
                'enterkeyhint',
                s.activeIndex >= 0 ? 'enter' : 'done',
            );
        }

        if (!s.open) {
            const wasOpen = !this.surface.hidden;
            this.clearHoveredDefinition();
            // Capture owned focus before hiding the surface or restoring a
            // borrowed tool. Escape's ongoing-edit handoff is already on the
            // input; tools suspension supplies its own synchronous handoff.
            if (
                this.sheet &&
                !this.suspendingTools &&
                this.surface.contains(document.activeElement)
            )
                this.parkFocus();
            this.restoreSheetTools();
            this.lastListSignature = '';
            this.pointerRowAnchor = null;
            this.surface.hidden = true;
            // A closed surface keeps nothing: text left in it (a reading's
            // errors, say) would still be in the document, stale, for
            // anything that reads it.
            this.resultContent.replaceChildren();
            if (this.sheetDone.parentElement === this.result)
                this.sheetDone.remove();
            this.needs.replaceChildren();
            this.list.replaceChildren();
            this.gated.replaceChildren();
            this.status.textContent = '';
            input.removeAttribute('aria-activedescendant');
            this.sheetInput.removeAttribute('aria-activedescendant');
            this.stopTracking();
            this.releasePage?.();
            this.releasePage = null;
            if (this.placed) {
                this.placed = false;
                this.opts.onPlacement?.(false);
            }
            if (wasOpen) {
                this.surface.dispatchEvent(
                    new CustomEvent<ComposerDismissal>(COMPOSER_DISMISSED, {
                        detail: { clean: !s.dirty && !s.invalid },
                    }),
                );
            }
            return;
        }
        this.surface.hidden = false;
        this.surface.dataset.surface = this.sheet ? 'sheet' : 'popover';
        if (this.sheet) {
            this.mountSheetTools();
            const tools = this.sheetToolsHome?.node;
            if (tools) {
                const reading = s.stale ? null : s.reading;
                const fixes =
                    reading?.complete && !reading.refusal
                        ? reading.appliedFixes
                        : NO_DRAFT_FIXES;
                setStatusMarkDraft(tools, s.dirty ? fixes : undefined);
            }
        }
        this.sheetField.hidden = !this.sheet;
        // Done cannot store a draft that does not read completely. It stays
        // pressable, so a press still shows why.
        const unstorable =
            s.invalid ||
            (!!s.reading &&
                !s.stale &&
                !s.reading.complete &&
                s.text.trim().length > 0);
        if (unstorable) this.sheetDone.setAttribute('aria-disabled', 'true');
        else this.sheetDone.removeAttribute('aria-disabled');
        this.paintResult(s);
        this.paintNeeds(s);
        this.paintList(s);
        this.paintGated(s);
        this.paintStatus(s);

        const activeRow = s.activeIndex >= 0 ? s.rows[s.activeIndex] : null;
        const activeId = activeRow ? this.optionId(activeRow) : null;
        for (const el of [input, this.sheetInput]) {
            if (el === active && activeId) {
                el.setAttribute('aria-activedescendant', activeId);
            } else {
                el.removeAttribute('aria-activedescendant');
            }
        }
        // Room is made for the list the user is working in. Once focus has
        // left the field (a press on another control commits it), a repaint
        // must not scroll that control out from under the press.
        this.place(this.holdsFocus());
        this.startTracking();
        // Moving up onto the first row, or up out of the list, brings back
        // what sits above the list, the result included, so the keyboard
        // reaches all of it. Any other change of row keeps the scroll.
        const previous = this.lastActiveIndex;
        this.lastActiveIndex = s.activeIndex;
        // A pointer pick owns the scroll until the next interaction, including
        // later suggestion responses that move the same row again.
        const anchor = this.pointerRowAnchor;
        if (anchor) {
            const row = document.getElementById(anchor.id);
            if (row && this.list.contains(row)) {
                this.scroller.scrollTop +=
                    row.getBoundingClientRect().top -
                    this.scroller.getBoundingClientRect().top -
                    anchor.offset;
            }
            return;
        }
        if (
            (s.activeIndex === 0 && previous > 0) ||
            (s.activeIndex < 0 && previous === 0)
        ) {
            this.scroller.scrollTop = 0;
        }
        if (activeId) {
            const row = document.getElementById(activeId);
            if (row && this.list.contains(row)) revealRow(this.scroller, row);
        }
    }

    /**
     * The active row's index at the last paint, to tell which way the keyboard
     * moved.
     */
    private lastActiveIndex = -1;

    private paintNote(s: ComposerSnapshot): void {
        const input = this.opts.input;
        const ids = (input.getAttribute('aria-describedby') ?? '')
            .split(/\s+/)
            .filter((id) => id && id !== this.note.id);
        if (s.invalid && s.problem) {
            this.note.hidden = false;
            this.note.textContent = this.controller.problemText(s.problem);
            ids.push(this.note.id);
        } else if (s.unverified || s.actionFailed) {
            // The text could not be checked, so the result shown, if any, is
            // for older text; or an action could not be applied, so the draft
            // is as it was. The controller announces each.
            this.note.hidden = false;
            this.note.textContent = this.noticeText(s);
            ids.push(this.note.id);
        } else {
            this.note.hidden = true;
            this.note.textContent = '';
        }
        if (ids.length > 0)
            input.setAttribute('aria-describedby', ids.join(' '));
        else input.removeAttribute('aria-describedby');
    }

    private paintResult(s: ComposerSnapshot): void {
        // Keep the action outside the repainted reading, so a refused commit
        // never removes the keyboard user's focused button.
        const parent = this.sheet ? this.sheetActions : this.result;
        if (parent && this.sheetDone.parentElement !== parent)
            parent.appendChild(this.sheetDone);
        this.resultContent.replaceChildren();
        this.paintResultRow(s);
        // The open list covers the note under the field, and the result it
        // shows is the one that may be out of date: say so there as well.
        const notices = [
            s.unverified || s.actionFailed ? this.noticeText(s) : '',
            this.opts.fieldNotice?.() ?? '',
        ].filter(Boolean);
        if (notices.length) this.appendProblems([], notices.join(' '));
    }

    /** What the field says when nothing is invalid but something failed. */
    private noticeText(s: ComposerSnapshot): string {
        return [
            s.unverified ? t('composer.unverified') : '',
            s.actionFailed ? t('composer.actionFailed') : '',
        ]
            .filter(Boolean)
            .join(' ');
    }

    private paintResultRow(s: ComposerSnapshot): void {
        const r = this.result;
        // Between a keystroke and its reading the row still describes the
        // previous text. It stays (blanking it on every key would flicker)
        // but reads as not current.
        if (s.stale && s.reading) r.dataset.stale = 'true';
        else delete r.dataset.stale;
        // A commit was refused: the reason line is marked, so a press of
        // Done that stored nothing points at why.
        if (s.invalid) r.dataset.refused = 'true';
        else delete r.dataset.refused;
        // Busy only while a check is under way: after a failed one nothing is
        // in flight, and a stuck busy state would hide the result from
        // assistive technology for good.
        r.setAttribute('aria-busy', s.checking ? 'true' : 'false');
        const reading = s.reading;
        const label = document.createElement('span');
        label.className = 'ez-composer__result-label';
        const value = document.createElement('span');
        value.className = 'ez-composer__result-value';
        this.resultContent.append(label, value);
        if (!reading) {
            r.dataset.state = 'pending';
            label.textContent = t('composer.savesAs');
            value.textContent = '…';
            return;
        }
        const empty = !s.text.trim() && reading.assertions.length === 0;
        if (empty) {
            r.dataset.state = 'empty';
            label.textContent = t('composer.savesAs');
            value.textContent = t('composer.nothing');
            return;
        }
        if (reading.complete) {
            // A marking the engine cannot write is never shown as saving.
            const refused = !!reading.refusal;
            r.dataset.state = s.invalid || refused ? 'invalid' : 'ok';
            label.textContent = t(
                refused ? 'composer.notSaved' : 'composer.savesAs',
            );
            setMarkingText(value, reading.rendered);
            const changes = document.createElement('span');
            changes.className = 'ez-composer__changes';
            // A handful of marks reads at a glance; a long list pushes the
            // list off a short screen, so the rest collapse into a count.
            const shown = s.changes.slice(0, MAX_CHANGE_MARKS);
            for (const change of shown) {
                const mark = document.createElement('span');
                mark.className = `ez-composer__change ez-composer__change--${change.kind}`;
                mark.textContent =
                    change.kind === 'added'
                        ? t('composer.changeAdded').replace(
                              '{label}',
                              change.label,
                          )
                        : change.kind === 'removed'
                          ? t('composer.changeRemoved').replace(
                                '{label}',
                                change.label,
                            )
                          : t('composer.reordered');
                changes.appendChild(mark);
            }
            if (s.changes.length > shown.length) {
                const rest = document.createElement('span');
                rest.className =
                    'ez-composer__change ez-composer__change--more';
                rest.textContent = t('composer.moreChanges').replace(
                    '{count}',
                    String(s.changes.length - shown.length),
                );
                changes.appendChild(rest);
            }
            // Beside the marks it explains, so the row grows no taller for it.
            for (const note of s.notes)
                changes.appendChild(this.span('ez-composer__note', note));
            if (changes.childElementCount > 0)
                this.resultContent.appendChild(changes);
            const readAs = reading.corrections.filter(
                (c) => c.reason === 'alias' || c.reason === 'case',
            );
            if (readAs.length > 0 && readAs.some((c) => c.reason === 'alias')) {
                const line = document.createElement('span');
                line.className = 'ez-composer__result-detail';
                line.textContent = readAs
                    .filter((c) => c.reason === 'alias')
                    .map((c) =>
                        t('composer.readAs')
                            .replace('{from}', c.original.trim())
                            .replace('{to}', c.replacement.trim()),
                    )
                    .join(t('composer.readAsSeparator'));
                this.resultContent.appendChild(line);
            }
            // The same report the field shows under itself when the list is
            // closed: every rule the result breaks, then the warnings. The
            // fix rows below are the ways to fix it.
            const read = ruleErrorsFrom(reading.errors, [], reading.warnings);
            const report = {
                ...read,
                messages: [...read.messages, ...(reading.refusal ?? [])],
            };
            // The broken rules fold under one line so the ways to fix stay in
            // view: on the phone sheet when there are fixes, whenever more
            // than three are listed, and when the popover had no room for
            // them (see place()).
            const fold =
                report.messages.length > 0 &&
                ((this.sheet && s.rows.some((row) => row.kind === 'fix')) ||
                    report.messages.length > FOLD_OVER ||
                    this.foldForRoom);
            const rules = fold
                ? this.problemsFold(report.messages.length)
                : this.resultContent;
            if (rules !== this.resultContent)
                this.resultContent.appendChild(rules);
            for (const message of report.messages)
                rules.appendChild(this.resultLine(message, 'rule'));
            for (const message of report.warnings)
                this.resultContent.appendChild(
                    this.resultLine(message, 'warning'),
                );
            return;
        }
        if (!reading.unmatched.some((f) => f.text.trim())) {
            // Every character was read, yet there is no single complete
            // reading: a rule problem, not a spelling one. Say which rule.
            r.dataset.state = 'incomplete';
            label.textContent = t('composer.notSaved');
            value.textContent = s.text;
            this.appendProblems([], ruleMessageOf(reading));
            return;
        }
        // Only the token being typed is unread: the draft is in progress,
        // not wrong, so it keeps the "saves as" label and no error line.
        // After a commit was refused, nothing is still being typed: every
        // unread fragment is why.
        const typing =
            !s.invalid &&
            reading.unmatched.every((f) => isTypingFragment(f, s.token));
        r.dataset.state = typing ? 'typing' : 'incomplete';
        label.textContent = t(
            typing ? 'composer.savesAs' : 'composer.notSaved',
        );
        this.paintFragments(value, s);
    }

    /**
     * The draft as typed, with every fragment the parser could not read marked
     * in place. The fragment under the caret is marked as still being typed
     * rather than as a mistake.
     */
    private paintFragments(into: HTMLElement, s: ComposerSnapshot): void {
        const reading = s.reading!;
        const text = s.text;
        let cursor = 0;
        const spans = [...reading.unmatched].sort((a, b) => a.start - b.start);
        const problems: string[] = [];
        if (reading.renderedFacts !== undefined) {
            // Recognition spans refer to the draft, never to the rendering.
            // Keep each occurrence, including identical words.
            if (reading.renderedFacts) {
                const held = document.createElement('span');
                setMarkingText(held, reading.renderedFacts);
                into.append(held);
            }
            for (const span of spans) {
                const typing = !s.invalid && isTypingFragment(span, s.token);
                const mark = document.createElement('mark');
                mark.className = typing
                    ? 'ez-composer__fragment ez-composer__fragment--typing'
                    : 'ez-composer__fragment';
                mark.textContent = span.text.trim();
                if (into.childNodes.length > 0) into.append(' ');
                into.appendChild(mark);
                if (!typing) problems.push(span.text.trim());
            }
            this.appendProblems(problems);
            return;
        }
        for (const span of spans) {
            if (span.start < cursor || span.end > text.length) continue;
            if (span.start > cursor) {
                into.appendChild(
                    document.createTextNode(text.slice(cursor, span.start)),
                );
            }
            const mark = document.createElement('mark');
            const typing = !s.invalid && isTypingFragment(span, s.token);
            mark.className = typing
                ? 'ez-composer__fragment ez-composer__fragment--typing'
                : 'ez-composer__fragment';
            mark.textContent = text.slice(span.start, span.end);
            into.appendChild(mark);
            if (!typing) problems.push(span.text.trim());
            cursor = span.end;
        }
        if (cursor < text.length)
            into.appendChild(document.createTextNode(text.slice(cursor)));
        this.appendProblems(problems);
    }

    /** A collapsed disclosure that holds the broken rules on the sheet. */
    private problemsFold(count: number): HTMLElement {
        const fold = document.createElement('details');
        fold.className = 'ez-composer__problems';
        // A read repaints the result; the fold stays as the user left it.
        fold.open = this.problemsOpen;
        // Opening it grows the box: place it again for the new height.
        fold.addEventListener('toggle', () => {
            this.problemsOpen = fold.open;
            this.place();
        });
        const summary = document.createElement('summary');
        summary.className = 'ez-composer__problems-summary';
        summary.textContent = t(
            count === 1 ? 'composer.brokenRule' : 'composer.brokenRules',
        ).replace('{count}', String(count));
        fold.appendChild(summary);
        return fold;
    }

    /** One line of the result row's report: a broken rule or a warning. */
    private resultLine(text: string, kind: 'rule' | 'warning'): HTMLElement {
        const line = document.createElement('span');
        line.className = `ez-composer__result-${kind}`;
        line.textContent = text;
        return line;
    }

    /**
     * Say, under the result, which fragments were not recognized, or the rule a
     * fully read draft breaks.
     */
    private appendProblems(problems: readonly string[], rule?: string): void {
        const text = rule
            ? rule
            : problems
                  .map((p) => t('composer.notRecognized').replace('{text}', p))
                  .join(' ');
        if (!text) return;
        const line = document.createElement('span');
        line.className = 'ez-composer__result-rule';
        line.textContent = text;
        this.resultContent.appendChild(line);
    }

    private paintNeeds(s: ComposerSnapshot): void {
        const box = this.needs;
        box.replaceChildren();
        // A search or an empty category has no heading with a way back.
        const showAll =
            s.scope &&
            (s.mode === 'ranked' ||
                !s.rows.some((row) => rowCategory(row) === s.scope)) &&
            !s.needs.some((n) => n.categoryId === s.scope);
        box.hidden = !showAll && s.needs.length === 0;
        if (s.needs.length) {
            const caption = document.createElement('span');
            caption.className = 'ez-composer__needs-caption';
            caption.textContent = t('composer.needs');
            box.appendChild(caption);
        }
        for (const need of s.needs) {
            const chip = this.chipButton(
                need.label,
                `ez-composer__need ez-composer__need--${need.kind}${
                    s.scope === need.categoryId ? ' ez-composer__need--on' : ''
                }`,
                () =>
                    this.controller.scopeTo(
                        s.scope === need.categoryId ? null : need.categoryId,
                    ),
            );
            chip.setAttribute(
                'aria-pressed',
                s.scope === need.categoryId ? 'true' : 'false',
            );
            box.appendChild(chip);
        }
        if (showAll) {
            box.appendChild(
                this.chipButton(
                    t('composer.showAll'),
                    'ez-composer__need',
                    () => this.controller.scopeTo(null),
                ),
            );
        }
    }

    /**
     * Browse adjacent groups without filtering, completing or storing the
     * draft.
     */
    private jumpCategory(delta: -1 | 1, from?: string): void {
        const before = this.controller.snapshot();
        const active = before.rows[before.activeIndex];
        const headings = () => [
            ...this.list.querySelectorAll<HTMLElement>(
                '.ez-composer__group-label[data-category-id]',
            ),
        ];
        const scroll = this.scroller;
        const viewport = scroll.getBoundingClientRect();
        const current = headings();
        let category = from ?? rowCategory(active) ?? before.scope;
        const activeElement = active
            ? document.getElementById(this.optionId(active))
            : null;
        const activeBounds = activeElement?.getBoundingClientRect();
        if (
            !from &&
            (!category ||
                (activeBounds &&
                    viewport.bottom > viewport.top &&
                    (activeBounds.bottom < viewport.top ||
                        activeBounds.top >= viewport.bottom)))
        ) {
            category = current[0]?.dataset.categoryId ?? null;
            for (const heading of scroll.scrollTop > 0 ? current : []) {
                if (
                    heading.parentElement!.getBoundingClientRect().top <=
                    viewport.top + 1
                )
                    category = heading.dataset.categoryId ?? null;
                else break;
            }
        }
        this.controller.scopeTo(null);
        const all = headings();
        if (!all.length) return;
        const snapshot = this.controller.snapshot();
        // After a separator the overview omits filled single-choice
        // categories. Keep the one we left as the point of departure.
        const visible = new Map(all.map((h) => [h.dataset.categoryId, h]));
        const order = snapshot.categories.filter(
            (c) => c.id === category || visible.has(c.id),
        );
        const index = order.findIndex((c) => c.id === category);
        const next =
            index < 0 ? (delta > 0 ? 0 : order.length - 1) : index + delta;
        const target =
            visible.get(order[next]?.id) ??
            (delta > 0 ? all[all.length - 1] : all[0]);
        this.controller.setActive(
            snapshot.rows.findIndex(
                (row) => rowCategory(row) === target.dataset.categoryId,
            ),
        );
        scroll.scrollTop +=
            target.parentElement!.getBoundingClientRect().top -
            scroll.getBoundingClientRect().top;
    }

    /**
     * Small mouse/touch equivalents of the field's category shortcuts. The
     * field announces the shortcuts itself, and a listbox may hold only
     * options, so the arrows stay out of the accessibility tree.
     */
    private categoryArrow(
        categoryId: string,
        delta: -1 | 1,
        disabled: boolean,
    ): HTMLButtonElement {
        const label = t(
            delta < 0 ? 'composer.previousCategory' : 'composer.nextCategory',
        );
        const button = this.chipButton('', 'ez-composer__category-arrow', () =>
            this.jumpCategory(delta, categoryId),
        );
        button.setAttribute('aria-label', label);
        button.title = `${label} (${isMacPlatform() ? 'Option' : 'Alt'}+${delta < 0 ? '↑' : '↓'})`;
        button.dataset.direction = delta < 0 ? 'up' : 'down';
        button.disabled = disabled;
        return button;
    }

    private chipButton(
        text: string,
        className: string,
        act: () => void,
    ): HTMLButtonElement {
        const b = document.createElement('button');
        b.type = 'button';
        b.tabIndex = -1;
        b.className = className;
        b.textContent = text;
        b.addEventListener('click', (e) => {
            e.preventDefault();
            act();
        });
        return b;
    }

    private optionId(row: ComposerRow): string {
        return `${this.id}-${row.id}`;
    }

    /**
     * What the list shows, as one string. A reading that lands with the same
     * rows must not rebuild them: a press that started on a row would lose its
     * click to a replaced element, and hover would flicker. Only the active row
     * moves then.
     */
    private listSignature(s: ComposerSnapshot): string {
        const parts: string[] = [s.mode, s.scope ?? ''];
        if (s.scope) parts.push(JSON.stringify(s.categories.map((c) => c.id)));
        for (const group of s.groups) {
            parts.push(`g:${group.id}:${group.scope ?? ''}:${group.label}`);
            for (const row of group.rows) {
                if (row.kind === 'concept') {
                    parts.push(
                        [
                            row.id,
                            row.checked,
                            row.inferred,
                            row.action,
                            row.replaces ?? '',
                            row.removes ?? '',
                            row.gated,
                            row.hint ?? '',
                            row.suggestion.label,
                            suggestionDepth(row.suggestion) ?? 0,
                            row.ranked?.matchedSpelling ?? '',
                        ].join(':'),
                    );
                } else if (row.kind === 'more' || row.kind === 'browse') {
                    parts.push(`${row.id}:${row.count}`);
                } else if (row.kind === 'phrase') {
                    parts.push(`${row.id}:${row.phrase.text}:${row.checked}`);
                } else if (row.kind === 'correction') {
                    parts.push(
                        `${row.id}:${row.fragment.text}:${row.suggestion.label}`,
                    );
                } else {
                    parts.push(`${row.id}:${row.label}`);
                }
            }
        }
        return parts.join('|');
    }

    private lastListSignature = '';

    private paintList(s: ComposerSnapshot): void {
        const query = s.token.query;
        const resetScroll =
            query !== this.lastQuery || s.scope !== this.lastScope;
        this.lastQuery = query;
        if (s.scope !== this.lastScope) this.pointerRowAnchor = null;
        this.lastScope = s.scope;
        const activeRow = s.activeIndex >= 0 ? s.rows[s.activeIndex] : null;
        const signature = this.listSignature(s);
        if (signature === this.lastListSignature) {
            this.moveActive(activeRow);
            return;
        }
        this.lastListSignature = signature;
        this.clearHoveredDefinition();
        const saved = this.list.scrollTop;
        const savedOuter = this.scroller.scrollTop;
        this.list.replaceChildren();
        this.list.dataset.mode = s.mode;
        const categoryCount = s.scope
            ? s.categories.length
            : s.groups.filter((g) => rowCategory(g.rows[0])).length;
        let categoryIndex = 0;
        for (const group of s.groups) {
            if (group.rows.length === 0) continue;
            if (!group.label) {
                for (const row of group.rows) {
                    this.list.appendChild(
                        this.rowElement(row, row === activeRow, s),
                    );
                }
                continue;
            }
            const g = document.createElement('div');
            g.setAttribute('role', 'group');
            g.className = 'ez-composer__group';
            const heading = document.createElement('div');
            heading.className = 'ez-composer__group-label';
            heading.setAttribute('role', 'presentation');
            const title = this.span('ez-composer__group-title', group.label);
            title.id = `${this.id}-${group.id}-label`;
            title.setAttribute('role', 'presentation');
            // A field across scopes names the scope beside each category, and
            // the group's accessible name carries it.
            const labelledBy = [title.id];
            if (group.scope) {
                const scope = this.span(
                    'ez-composer__group-scope',
                    group.scope,
                );
                scope.id = `${this.id}-${group.id}-scope`;
                scope.setAttribute('role', 'presentation');
                heading.append(scope);
                labelledBy.unshift(scope.id);
            }
            heading.append(title);
            const categoryId = rowCategory(group.rows[0]);
            if (s.mode === 'browse' && categoryId) {
                heading.dataset.categoryId = categoryId;
                const index = s.scope
                    ? s.categories.findIndex((c) => c.id === categoryId)
                    : categoryIndex++;
                const nav = document.createElement('span');
                nav.className = 'ez-composer__category-arrows';
                nav.setAttribute('aria-hidden', 'true');
                if (s.scope) {
                    nav.append(
                        this.chipButton(
                            t('composer.showAll'),
                            'ez-composer__show-all',
                            () => this.controller.scopeTo(null),
                        ),
                    );
                }
                nav.append(
                    this.categoryArrow(categoryId, -1, index === 0),
                    this.categoryArrow(
                        categoryId,
                        1,
                        index === categoryCount - 1,
                    ),
                );
                heading.append(nav);
            }
            g.setAttribute('aria-labelledby', labelledBy.join(' '));
            g.appendChild(heading);
            for (const row of group.rows) {
                g.appendChild(this.rowElement(row, row === activeRow, s));
            }
            this.list.appendChild(g);
        }
        this.list.scrollTop = resetScroll ? 0 : saved;
        this.scroller.scrollTop =
            resetScroll && !this.pointerRowAnchor ? 0 : savedOuter;
    }

    /** Move the active marker to `row` on the rows already rendered. */
    private moveActive(row: ComposerRow | null): void {
        const nextId = row ? this.optionId(row) : null;
        for (const el of this.list.querySelectorAll<HTMLElement>(
            '.ez-composer__row--active',
        )) {
            if (el.id === nextId) continue;
            el.classList.remove('ez-composer__row--active');
            el.querySelector('.ez-composer__definition')?.remove();
            this.describeRow(el);
        }
        if (!row || !nextId) return;
        const el = document.getElementById(nextId);
        if (!el || el.classList.contains('ez-composer__row--active')) return;
        el.classList.add('ez-composer__row--active');
        if (row.kind === 'concept') this.applyDefinition(el, row);
    }

    /** The active row's one-line definition, referenced for screen readers. */
    private applyDefinition(
        el: HTMLElement,
        row: Extract<ComposerRow, { kind: 'concept' }>,
    ): void {
        if (!this.opts.describeConcept) return;
        const sug = row.suggestion;
        const detail = this.opts.describeConcept(sug.conceptId, sug.categoryId);
        if (!detail) {
            this.retryDefinition(row.id);
            return;
        }
        el.querySelector('.ez-composer__definition')?.remove();
        const def = this.span(
            'ez-composer__definition',
            detail.replace(/\s*\n+\s*/g, ' ').trim(),
        );
        def.hidden = true;
        el.title = row.hint ? `${row.hint}\n${detail}` : detail;
        def.id = `${el.id}-def`;
        el.appendChild(def);
        this.describeRow(el);
    }

    /**
     * Point a row's description at its note of what it would also need, then
     * its definition while it has one.
     */
    private describeRow(el: HTMLElement): void {
        const ids = [
            el.querySelector('.ez-composer__also-needs')?.id,
            el.querySelector('.ez-composer__definition')?.id,
        ].filter((id): id is string => !!id);
        if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
        else el.removeAttribute('aria-describedby');
    }

    private rowElement(
        row: ComposerRow,
        active: boolean,
        s: ComposerSnapshot,
    ): HTMLElement {
        const el = document.createElement('div');
        el.id = this.optionId(row);
        el.setAttribute('role', 'option');
        el.className = 'ez-composer__row';
        el.dataset.kind = row.kind;
        if (active) el.classList.add('ez-composer__row--active');
        el.addEventListener('click', (e) => {
            e.preventDefault();
            this.pointerRowAnchor =
                row.kind === 'concept' && e.detail > 0
                    ? {
                          id: el.id,
                          offset:
                              el.getBoundingClientRect().top -
                              this.scroller.getBoundingClientRect().top,
                      }
                    : null;
            void this.controller.activate(row);
        });
        el.addEventListener('mouseenter', () => {
            el.classList.add('ez-composer__row--hover');
            if (row.kind === 'concept') this.describeHoveredRow(el, row);
        });
        el.addEventListener('mouseleave', () => {
            el.classList.remove('ez-composer__row--hover');
            if (this.hoveredDefinition?.element === el)
                this.clearHoveredDefinition();
        });
        switch (row.kind) {
            case 'concept': {
                const depth = suggestionDepth(row.suggestion) ?? 0;
                if (s.mode === 'browse' && depth > 0) {
                    el.style.setProperty(
                        '--ez-composer-indent',
                        `${Math.min(depth, 6) * 0.25}rem`,
                    );
                }
                el.title = this.opts.describeConcept
                    ? this.controller.displayLabel(
                          row.suggestion,
                          row.suggestion.description ?? '',
                      )
                    : '';
                this.fillConceptRow(el, row, active, s);
                break;
            }
            case 'correction': {
                el.setAttribute('aria-selected', 'false');
                const main = this.span(
                    'ez-composer__primary',
                    t('composer.useCorrection')
                        .replace('{label}', () =>
                            this.controller.displayLabel(row.suggestion),
                        )
                        .replace('{text}', row.fragment.text.trim()),
                );
                el.append(this.checkSlot(false), main);
                break;
            }
            case 'phrase': {
                const { text, name, description } = row.phrase;
                el.title = description;
                el.setAttribute('aria-selected', String(row.checked));
                if (row.checked) el.classList.add('ez-composer__row--checked');
                const line = this.span('ez-composer__line', '');
                line.append(this.span('ez-composer__short', text));
                if (name && name.toLowerCase() !== text.toLowerCase())
                    line.append(this.span('ez-composer__long', name));
                el.append(this.checkSlot(row.checked), line);
                break;
            }
            case 'fix':
                el.setAttribute('aria-selected', 'false');
                el.append(
                    this.checkSlot(false),
                    this.span('ez-composer__primary', row.label),
                );
                break;
            case 'browse':
                el.dataset.categoryId = row.categoryId;
                el.setAttribute('aria-selected', 'false');
                el.append(
                    this.checkSlot(false),
                    this.span(
                        'ez-composer__more',
                        t('composer.browse')
                            .replace('{category}', row.label)
                            .replace('{count}', String(row.count)),
                    ),
                );
                break;
            case 'more':
                el.setAttribute('aria-selected', 'false');
                el.append(
                    this.checkSlot(false),
                    this.span(
                        'ez-composer__more',
                        t('composer.more').replace(
                            '{count}',
                            String(row.count),
                        ),
                    ),
                );
                break;
        }
        return el;
    }

    private fillConceptRow(
        el: HTMLElement,
        row: Extract<ComposerRow, { kind: 'concept' }>,
        active: boolean,
        s: ComposerSnapshot,
    ): void {
        const sug = row.suggestion;
        el.dataset.conceptId = sug.conceptId;
        el.dataset.categoryId = sug.categoryId;
        el.setAttribute(
            'aria-selected',
            row.checked && !row.inferred ? 'true' : 'false',
        );
        if (row.checked) el.classList.add('ez-composer__row--checked');
        if (row.inferred) el.classList.add('ez-composer__row--inferred');
        if (row.gated) {
            el.setAttribute('aria-disabled', 'true');
            el.classList.add('ez-composer__row--gated');
        }
        const line = document.createElement('span');
        line.className = 'ez-composer__line';
        const short = this.span(
            'ez-composer__short',
            this.controller.displayLabel(sug),
        );
        line.appendChild(short);
        const long =
            sug.name && sug.name.toLowerCase() !== sug.label.toLowerCase()
                ? sug.name
                : '';
        if (long)
            line.appendChild(
                this.span(
                    'ez-composer__long',
                    this.controller.displayLabel(sug, long),
                ),
            );
        const matched = row.ranked?.matchedSpelling;
        if (matched) {
            line.appendChild(
                this.span(
                    'ez-composer__matched',
                    t('composer.matched').replace('{text}', () =>
                        this.controller.displayLabel(sug, matched),
                    ),
                ),
            );
        }
        const action = this.actionText(row);
        if (action) line.appendChild(this.span('ez-composer__action', action));
        if (row.hint) {
            // A note that never blocks the row: a cue on its label, the note
            // in the row's help on hover, and read as its description.
            const hint = this.span('ez-composer__also-needs', row.hint);
            hint.id = `${el.id}-hint`;
            hint.hidden = true;
            line.appendChild(hint);
            short.classList.add(OPTION_HINT_CUE);
            el.title = row.hint;
        }
        if (s.mode === 'ranked' && sug.group) {
            line.appendChild(this.span('ez-composer__category', sug.group));
        }
        el.append(this.checkSlot(row.checked, row.inferred), line);
        if (row.gated && row.gatedReason) {
            el.appendChild(this.span('ez-composer__reason', row.gatedReason));
        }
        this.describeRow(el);
        if (active) this.applyDefinition(el, row);
    }

    private hoveredDefinition: {
        element: HTMLElement;
        query: string;
        left: number;
        timer: ReturnType<typeof setTimeout> | null;
    } | null = null;

    private clearHoveredDefinition(): void {
        if (this.hoveredDefinition?.timer)
            clearTimeout(this.hoveredDefinition.timer);
        this.hoveredDefinition = null;
    }

    /**
     * Resolve only the hovered row, for the same bounded interval as an active
     * row.
     */
    private describeHoveredRow(
        element: HTMLElement,
        row: Extract<ComposerRow, { kind: 'concept' }>,
    ): void {
        this.clearHoveredDefinition();
        if (!this.opts.describeConcept) return;
        const held = {
            element,
            query: this.controller.snapshot().token.query,
            left: DEFINITION_RETRIES,
            timer: null as ReturnType<typeof setTimeout> | null,
        };
        this.hoveredDefinition = held;
        const poll = () => {
            held.timer = null;
            const state = this.controller.snapshot();
            if (
                this.hoveredDefinition !== held ||
                this.destroyed ||
                !this.controller.isOpen ||
                this.surface.hidden ||
                !element.isConnected ||
                !this.list.contains(element) ||
                !element.classList.contains('ez-composer__row--hover') ||
                state.token.query !== held.query ||
                !state.rows.some((current) => current.id === row.id)
            ) {
                if (this.hoveredDefinition === held)
                    this.clearHoveredDefinition();
                return;
            }
            const detail = this.opts.describeConcept?.(
                row.suggestion.conceptId,
                row.suggestion.categoryId,
            );
            if (detail !== undefined) {
                if (detail) element.title = detail;
                this.clearHoveredDefinition();
            } else if (held.left-- > 0) {
                held.timer = setTimeout(poll, DEFINITION_RETRY_MS);
            } else this.clearHoveredDefinition();
        };
        poll();
    }

    private definitionRetry: {
        rowId: string;
        left: number;
        timer: ReturnType<typeof setTimeout> | null;
    } = { rowId: '', left: 0, timer: null };

    /**
     * A remote engine answers a concept's detail asynchronously; the first
     * paint of an active row may have nothing to show yet. Repaint a few times
     * while the same row stays active, then give up quietly.
     */
    private retryDefinition(rowId: string): void {
        const retry = this.definitionRetry;
        if (retry.rowId !== rowId) {
            if (retry.timer) clearTimeout(retry.timer);
            this.definitionRetry = {
                rowId,
                left: DEFINITION_RETRIES,
                timer: null,
            };
        }
        const current = this.definitionRetry;
        if (current.timer || current.left <= 0) return;
        current.left--;
        current.timer = setTimeout(() => {
            current.timer = null;
            if (this.destroyed || !this.controller.isOpen) return;
            const s = this.controller.snapshot();
            const row = s.activeIndex >= 0 ? s.rows[s.activeIndex] : null;
            if (row?.kind !== 'concept' || row.id !== rowId) return;
            const el = document.getElementById(this.optionId(row));
            if (el) this.applyDefinition(el, row);
        }, DEFINITION_RETRY_MS);
    }

    private actionText(row: Extract<ComposerRow, { kind: 'concept' }>): string {
        switch (row.action) {
            case 'remove':
                return row.removes
                    ? removalNoteText(row.removes)
                    : t('composer.action.remove');
            case 'replace':
                return t('composer.action.replace').replace(
                    '{label}',
                    row.replaces ?? '',
                );
            case 'confirm':
                return t('composer.inferred');
            default:
                return '';
        }
    }

    /** The fixed-width check column; a checked row differs by this shape. */
    private checkSlot(checked: boolean, inferred = false): HTMLElement {
        const slot = document.createElement('span');
        slot.className = 'ez-composer__check';
        slot.setAttribute('aria-hidden', 'true');
        if (checked) slot.textContent = inferred ? '○' : '✓';
        return slot;
    }

    private span(className: string, text: string): HTMLSpanElement {
        const el = document.createElement('span');
        el.className = className;
        el.textContent = text;
        return el;
    }

    private paintGated(s: ComposerSnapshot): void {
        this.gated.replaceChildren();
        if (s.gatedRows.length === 0) {
            this.gated.hidden = true;
            return;
        }
        this.gated.hidden = false;
        const caption = this.span(
            'ez-composer__gated-caption',
            t('composer.unavailable'),
        );
        this.gated.appendChild(caption);
        for (const row of s.gatedRows) {
            if (row.kind !== 'concept') continue;
            const el = document.createElement('div');
            el.className = 'ez-composer__row ez-composer__row--gated';
            el.append(
                this.checkSlot(false),
                this.span(
                    'ez-composer__short',
                    this.controller.displayLabel(row.suggestion),
                ),
            );
            this.gated.appendChild(el);
        }
    }

    private paintStatus(s: ComposerSnapshot): void {
        const concepts = s.rows.filter((r) => r.kind !== 'more');
        if (s.mode === 'ranked' && concepts.length === 0 && s.token.query) {
            this.status.hidden = false;
            this.status.textContent = t('composer.noMatch').replace(
                '{query}',
                s.token.query,
            );
        } else if (
            s.mode === 'browse' &&
            s.rows.length === 0 &&
            s.reading &&
            !s.stale
        ) {
            // Nothing left to add (every category holds what it can): say so,
            // so an empty list reads as done rather than broken.
            this.status.hidden = false;
            this.status.textContent = t('composer.nothingMore');
        } else {
            this.status.hidden = true;
            this.status.textContent = '';
        }
    }
}
