import { textOffsets, type StringRange } from '../text-offsets';
import { bindTextToolsEdges } from './text-caret-edge';
import { whenLoaded } from '../context-recovery';
import { markingTarget } from './marking-target';
/**
 * Enhances a native text input containing one inline marking and free text. An
 * owned, unnamed textarea provides wrapping and caret hit testing over the
 * display. The original input remains the form control and event target; plain
 * Enter is blocked and pasted newlines become spaces.
 */

import type {
    Assertion,
    Change,
    Fix,
    RenderAssessment,
    ValidationError,
    Warning,
} from '@ezclassify/types';
import type {
    ComponentOptions,
    ComponentEngineSource,
    RefusedDraft,
} from './component-base-readonly';
import { returnToField, partsOption } from './component-base-readonly';
import {
    editTouchesMark,
    markingEditRange,
    removeMarkingText,
    usesPhoneMarkingActions,
} from './marking-touch-actions';
import { getMountHost } from '../mount-host-registry';
import { accessibleLabel } from './composer/composer-view';
import { bindNativeTextEditor } from './native-text-editor';
import { takenFromWhole, withStatedAssertions } from '../assertion-identity';
import {
    renderViewRefusalMessages,
    renderViewRefused,
} from '../render-refusal';
import { t } from '../i18n';
import { revealClearOfPinned } from './composer/composer-placement';
import { AppliedFixHistory } from './applied-fix-history';
import { statusMarkOwnsNode, setStatusMarkFixes } from './status-mark';
import { cleanupTooltipForRoot } from './tooltip-manager';
import {
    NO_RULE_ERRORS,
    placeUnderField,
    readFailureReport,
    ruleErrorsFrom,
    type RuleErrorReport,
} from './rule-errors';
import {
    extractInner as extractInnerLogic,
    matchLeadingMark,
} from './marked-text-area-logic';
import {
    MarkedFieldBase,
    type MarkedFieldClassNames,
} from './marked-field-base';
import markedInputCss from './marked-input.css?inline';
import { rebaseEntrySpans } from './marked-text-area-entries';
import type { ShownForm } from '../written-facts';

/** Caller-facing options for MarkedInput. */
export interface MarkedInputOptions extends ComponentOptions {
    /**
     * Format identifier for engine parsing and rendering. Defaults to the
     * scheme's part format.
     */
    formatId?: string;
    /**
     * Called when whether the field's text carries the part marking the scheme
     * requires changes, and with `true` when the field goes away having
     * reported otherwise. The runtime counts a field that holds text no part
     * marking governs as an incomplete contributor to its rollups.
     *
     * @internal
     */
    onScanCompleteness?: (complete: boolean) => void;
}

/**
 * Enhances a single-line <input> with an inline part marking chip and picker.
 * The input's `.value` is the full marked string (e.g. "(U) report title") at
 * all times; that is the consumer surface. Structured assertions are maintained
 * internally and exposed via `getAssertions()` or `options.onChange`.
 */
export class MarkedInput extends MarkedFieldBase<HTMLTextAreaElement> {
    protected readonly componentLabel = 'MarkedInput';
    protected readonly css = markedInputCss;
    protected readonly markingActionKey = 'hint.setMarking' as const;
    protected readonly classNames: MarkedFieldClassNames = {
        wrap: 'marked-input-wrap',
        display: 'marked-input-display',
        footer: 'marked-input-footer',
        touchAdd: 'marked-input-touch-add',
        pickerActive: 'marked-input-picker-active',
    };

    protected override options: MarkedInputOptions = {};
    private nativeInput!: HTMLInputElement;

    protected enhancedElement(): Element | null {
        return this.nativeInput ?? null;
    }
    private releaseInputEditor: (() => void) | null = null;

    /** Readability alias for the owned wrapping editor. */
    private get input(): HTMLTextAreaElement {
        return this.host;
    }

    private assertions: Assertion[] = [];
    private rendered = '';
    /**
     * Whether the current leading mark is valid. False when the engine reports
     * part-level validation errors or when the typed mark does not round-trip
     * through the engine (tokens silently dropped). Drives the invalid chip
     * treatment in renderDisplay.
     */
    private valid = true;
    /** Human-readable messages behind `valid === false`. */
    private errors: string[] = [];
    /** The engine's warnings for the mark; they never make it invalid. */
    private warnings: readonly string[] = [];
    /** Set by destroy() so a fix still settling in the engine never writes. */
    private destroyed = false;
    /**
     * Character position in input.value where the marking ends (after closing
     * delimiter).
     */
    private markEnd = 0;
    /**
     * True only when the user has actually edited the marking since the last
     * external update via setAssertions(). Guards emitChange() in
     * syncFromInput() so focus → picker auto-open → blur never re-publishes a
     * format-mismatched part string to the shared store. Set by onInput() and
     * onPickerChange(); cleared by setAssertions() and after each
     * emitChange().
     */
    private _userEdited = false;
    /**
     * The values taken from the whole that the field last published, as a
     * signature. A whole that changes them is a change to what the part reads
     * as, though the author edited nothing.
     */
    private _publishedTaken = '';
    /** Keep each change once until the author removes or replaces the marking. */
    private readonly appliedFixHistory = new AppliedFixHistory();
    /** What the mark held when {@link appliedFixHistory} was last written. */
    private _fixesHeld: readonly Assertion[] = [];
    /** What writing the mark did, from the read that recorded its fixes. */
    private _fixesAssessment: RenderAssessment | undefined;
    private toolsButton: HTMLElement | null = null;
    /**
     * What the engine last said about the field's text while it held no
     * marking: the spans no part marking governs, for this text and this
     * `document`. A field with a leading mark asks nothing: its mark governs
     * its line.
     */
    private unmarked: {
        text: string;
        document: string;
        spans: StringRange[];
    } = { text: '', document: '', spans: [] };
    /** The scan for unmarked text that is on the wire, if any. */
    private unmarkedAsked: { text: string; document: string } | null = null;
    private unmarkedSeq = 0;
    private unmarkedTimer: ReturnType<typeof setTimeout> | null = null;
    /** The custom validity message this field set, so it clears only its own. */
    private unmarkedValidity: string | null = null;
    private reportedComplete = true;
    private static readonly UNMARKED_DEBOUNCE_MS = 300;

    protected override isFieldChrome(node: Node): boolean {
        return !!(
            (node === this.host && this.picker?.isToolsSuspended) ||
            statusMarkOwnsNode(this.toolsButton, node) ||
            this.fieldFavorites?.contains(node)
        );
    }

    /**
     * Bound `paste` handler: the owned editor is a `<textarea>`, and a paste
     * containing newlines would otherwise land them straight in `.value`,
     * breaking the single-logical-line contract onKeydown's Enter guard
     * maintains. Not on {@link MarkedFieldBase}: MarkedTextArea is a genuine
     * multi-line field and pasting real line breaks into it is correct.
     */
    private boundPaste!: (e: ClipboardEvent) => void;

    /** Saved picker assertions from the last close (see base type). */

    async init(
        container: HTMLDivElement,
        engineOrContext?: ComponentEngineSource | null,
        options?: MarkedInputOptions,
    ): Promise<void> {
        // A host may hand a component a remote Context that has not loaded.
        const loading = whenLoaded(engineOrContext);
        if (loading) await loading;
        this.options = options ?? {};
        this.bindEngine(container, engineOrContext, options?.formatId);

        this.injectStyle();

        this.host = this.resolveHost();
        const input = this.input;
        this.styleNativeField(this.nativeInput);

        // Capture the input's current styles before making it invisible.
        // window.getComputedStyle() returns a live CSSStyleDeclaration, snapshot
        // the values into a plain object NOW, before any DOM mutations move the
        // input or add classes that change its computed styles (e.g. adding
        // marked-input-native would make color:transparent, poisoning the snapshot
        // if we read the live object after that class is applied). The base helper
        // does the snapshot + mirror once the display exists.
        //
        // The native input owns the field's visible box: its paint, its whole
        // edge and its padding, the same box MarkingField and TagInput take
        // from their native inputs, so the family reads as one set of
        // controls. The owned textarea can't stand in for it: its own edge is
        // a textarea's (a browser's default input and textarea borders differ)
        // and input-only host rules never reach it.
        const nativeBoxProps = [
            'color',
            'backgroundColor',
            'borderColor',
            'borderWidth',
            'borderStyle',
            'borderRadius',
            'font',
            'fontSize',
            'lineHeight',
            'paddingTop',
            'paddingRight',
            'paddingBottom',
            'paddingLeft',
        ] as const;
        const readNativeBox = () => {
            const style = window.getComputedStyle(this.nativeInput);
            return Object.fromEntries(
                nativeBoxProps.map((p) => [p, style[p]]),
            ) as Record<(typeof nativeBoxProps)[number], string>;
        };
        const authoredBox = readNativeBox();
        // Insert wrapper, then move input inside it.
        this.wrap = document.createElement('div');
        this.wrap.className = this.classNames.wrap;
        this.nativeInput.parentNode?.insertBefore(this.wrap, this.nativeInput);
        this.wrap.appendChild(this.nativeInput);
        this.wrap.appendChild(input);
        this.wireInputEditor();

        input.classList.add('marked-input-native');
        input.setAttribute('autocomplete', 'off');
        input.setAttribute('spellcheck', 'false');

        // Display div: the sole visible layer.
        this.display = document.createElement('div');
        this.display.className = this.classNames.display;
        this.display.setAttribute('aria-hidden', 'true');

        // Mirror class-on layout metrics, then the native input's box. The
        // capture layer takes the same edge width so a click over the display
        // resolves to the same character in both layers.
        const capturedStyles = this.captureAndMirrorStyles();
        const mirrorNativeBox = (box: typeof authoredBox) => {
            for (const p of nativeBoxProps) {
                capturedStyles[p] = box[p];
                this.display.style[p] = box[p];
            }
            this.setMeasuredFontSize(box.fontSize);
            input.style.font = box.font;
            input.style.lineHeight = box.lineHeight;
            input.style.borderWidth = box.borderWidth;
            input.style.borderStyle = box.borderStyle;
            // The text starts where the host's padding puts it, in both layers.
            input.style.paddingTop = box.paddingTop;
            input.style.paddingRight = box.paddingRight;
            input.style.paddingBottom = box.paddingBottom;
            input.style.paddingLeft = box.paddingLeft;
        };
        mirrorNativeBox(authoredBox);

        // Re-sync color/background/border when the host changes theme.
        this.installThemeObserver(
            capturedStyles,
            'marked-input-native',
            this.nativeInput,
        );

        this.wrap.insertBefore(this.display, input);
        // The owned textarea supplies wrapping/font metrics. Native input CSS
        // remains authoritative for the visible box, including late styles and
        // theme changes; the editor's transparent capture layer is never paint.
        const editorLayoutProps = ['font', 'lineHeight'] as const;

        // Re-read the host's computed styles one frame after mount to catch host
        // stylesheets that load async after component init. Without this, the
        // display div can show a stale border weight if `input[data-ezclassify-controller]`
        // rules applied after getComputedStyle() ran above.
        if (typeof requestAnimationFrame !== 'undefined') {
            requestAnimationFrame(() => {
                if (!this.wrap.isConnected) return;
                const csLive = window.getComputedStyle(input);
                for (const p of editorLayoutProps) {
                    (this.display.style as unknown as Record<string, string>)[
                        p
                    ] = (csLive as unknown as Record<string, string>)[p];
                }
                mirrorNativeBox(readNativeBox());
            });
        }

        this.appendFooter();

        // The field's single status mark (starless "enhanced" until the
        // engine applies a fix), in the field's inline chrome.
        this.toolsButton = this.mountFieldTools(
            this.chrome.status,
            {
                correctionCategory: this.options.categoryId,
                onToolsOpen: () => {
                    this.toolsButton?.focus();
                    this.picker?.suspendForTools();
                },
                root: this.container,
                shouldShowTooltip: () => this.shouldShowTooltip(),
                words: this.changeWords(),
                undoLastEdit: this.correctionUndo,
            },
            () =>
                this.markedFavoritesHost({
                    getCurrent: () => ({
                        rendered: this.rendered,
                        valid: this.valid && !!this.rendered,
                    }),
                    onApply: (marking, signal) => {
                        const target = markingTarget(this);
                        if (!target) return this.applyFavorite(marking, signal);
                        if (signal.aborted) return;
                        this.finishClose();
                        return target.onApply(marking, signal);
                    },
                    focusField: () => this.input.focus(),
                }),
        );

        this.boundInput = () => this.onInput();
        this.boundKeydown = (e) => this.onKeydown(e);
        this.boundPaste = (e) => this.onPaste(e);
        this.boundDocKeydown = (e) => this.onDocKeydown(e);
        this.boundDocClick = (e) => this.onDocClick(e);
        this.boundSelectionChange = () => this.onSelectionChange();

        this.input.addEventListener('input', this.boundInput);
        this.input.addEventListener('keydown', this.boundKeydown);
        this.input.addEventListener('beforeinput', (event) =>
            this.onPhoneMarkEdit(event, event.inputType),
        );
        this.input.addEventListener('cut', (event) =>
            this.onPhoneMarkEdit(event, 'deleteByCut'),
        );
        this.stopTextToolsEdges = bindTextToolsEdges(
            this.wrap,
            () =>
                document.activeElement === this.input ||
                this.getFreeText().length > 0
                    ? this.input
                    : (this.pickerMount?.querySelector<HTMLInputElement>(
                          '.inline-editor-input',
                      ) ?? this.input),
            () => this.toolsButton,
        );
        this.input.addEventListener('paste', this.boundPaste);
        // Focus keeps the native edge, as MarkingField and TagInput do; the
        // inset ring in marked-input.css is the focus affordance.
        this.input.addEventListener('focus', () => {
            this.hasFocus = true;
            this.renderDisplay();
            if (this.picker?.isToolsSuspended && !this.pressing)
                this.picker.focus();
        });
        this.input.addEventListener('blur', () => {
            this.hasFocus = false;
            // The theme observer holds the edge color while focused; catch up
            // with the active theme's edge now.
            this.display.style.borderColor = capturedStyles.borderColor;
            if (!this.picker) this.renderDisplay();
        });
        // A plain click on the marking opens it with its list, caret at the
        // click. The release decides (see MarkedFieldBase.pressing): a drag or
        // a double-click is a text selection and opens nothing, so selecting
        // across the mark survives (progressive-enhancement rule: never trap
        // the native interaction). A click on the open editor lands on the
        // editor itself, which handles it.
        this.watchPresses();
        this.input.addEventListener('mouseup', (event: MouseEvent) => {
            if (event.button !== 0 || event.detail > 1) return;
            if (!this.hasFocus) return;
            if (this.picker) {
                if (
                    this.picker.isToolsSuspended &&
                    this.input.selectionStart === this.input.selectionEnd
                ) {
                    const caret = this.caretInMark();
                    const rect = this.pickerMount?.getBoundingClientRect();
                    const onMark =
                        caret !== undefined ||
                        !!(
                            rect &&
                            event.clientX >= rect.left &&
                            event.clientX < rect.right &&
                            event.clientY >= rect.top &&
                            event.clientY < rect.bottom
                        );
                    if (onMark) this.picker.showList(caret);
                    else {
                        this._explicitClose = true;
                        void this.closePicker().then(() => this.afterClose());
                    }
                }
                return;
            }
            requestAnimationFrame(() => {
                if (this.picker) return;
                if (this.input.selectionStart !== this.input.selectionEnd)
                    return;
                const caret = this.caretInMark();
                // The native input is the transparent hit target above the
                // display. Browser caret placement does not reliably map a
                // click on the styled chip back to a character inside the
                // leading mark (padding, proportional fonts, zoom, and host
                // styles can all shift it). Hit-test the visible chip itself
                // before falling back to the native caret position.
                const chip = this.display.querySelector<HTMLElement>(
                    '.marked-input-chip:not(.marked-input-chip--editing)',
                );
                if (chip) {
                    const rect = chip.getBoundingClientRect();
                    // Half-open hit test: left/top belong to the chip; right/bottom do not.
                    // Use the visible chip bounds before falling back to the caret offset.
                    // The boundary check in marked-input.spec.ts covers fractional layout.
                    const hitChip =
                        event.clientX >= rect.left &&
                        event.clientX < rect.right &&
                        event.clientY >= rect.top &&
                        event.clientY < rect.bottom;
                    if (hitChip) {
                        this.openFromClick(caret);
                        return;
                    }
                }
                // markEnd is the first offset after the marking's own closing delimiter.
                // A caret at that offset belongs to free text, so use a strict upper
                // bound here and in onSelectionChange.
                const cursorPos = this.input.selectionStart ?? 0;
                const closeCooldown =
                    performance.now() - this._lastCloseTime < 200;
                if (
                    this.markEnd > 0 &&
                    cursorPos < this.markEnd &&
                    !closeCooldown
                ) {
                    this.openFromClick(caret);
                }
            });
        });
        document.addEventListener('keydown', this.boundDocKeydown, true);
        document.addEventListener('mousedown', this.boundDocClick);

        await this.syncFromInput();
        this.renderDisplay();

        // Register selectionchange after the initial sync completes so it doesn't
        // fire during the browser's layout pass triggered by DOM manipulation above.
        document.addEventListener('selectionchange', this.boundSelectionChange);
    }

    /**
     * Resolve the native host DETERMINISTICALLY from this container's own host
     * element (set by createMountContainer). A parent-wide query would bind the
     * FIRST matching element in the shared parent, so two bare sibling
     * marked-inputs would both capture the first one. Only fall back to a query
     * when there is no recorded host (defensive).
     *
     * The original text input remains the form control. An owned, unnamed
     * textarea supplies wrapping and caret hit testing for its single logical
     * line; it has no id, name, or scanner binding of its own.
     */
    protected resolveHost(): HTMLTextAreaElement {
        const registered = getMountHost(this.container);
        const native =
            registered ??
            this.container.querySelector(
                'input[type="text"], input:not([type])',
            ) ??
            this.container.parentElement?.querySelector(
                'input[type="text"], input:not([type])',
            );
        if (!(native instanceof HTMLInputElement) || native.type !== 'text')
            throw new Error(
                'MarkedInput requires a native <input type="text"> element',
            );
        this.nativeInput = native;
        const editor = document.createElement('textarea');
        editor.className = native.className;
        editor.value = native.value;
        editor.defaultValue = native.defaultValue;
        return editor;
    }

    private wireInputEditor(): void {
        this.releaseInputEditor = bindNativeTextEditor(
            this.nativeInput,
            this.input,
            {
                label: () => t('aria.markingInput'),
                onNativeInput: (changed) => {
                    if (changed) this.onInput();
                },
                onLocked: () => void this.closePicker(),
                onReset: () => {
                    this.destroyPicker();
                    this.setValue(this.nativeInput.value);
                },
            },
        ).release;
    }

    /**
     * Write the field's value, unless it breaks a line. A native input drops
     * the breaks from its value, which would run the lines of a write together
     * into text that reads back as a different marking. Free text cannot hold a
     * break here (Enter is blocked and a paste is sanitized), so a value that
     * has one carries an engine write in a format of several lines: the field
     * keeps its value and says why instead.
     */
    protected override setHostValue(value: string, notify = true): void {
        if (breaksLine(value)) {
            this.refuseLineBreak();
            return;
        }
        this.nativeInput.value = value;
        super.setHostValue(this.nativeInput.value, notify);
    }

    /** Touch "Add marking" → same as Cmd/Ctrl+Enter: open the picker. */
    protected triggerAddMarking(): void {
        if (!this.picker) void this.openPicker();
    }

    getAssertions(): Assertion[] {
        return [...this.assertions];
    }

    /** See {@link ComponentInstance.readsWhole}. */
    readsWhole(): boolean {
        return this.unread === undefined;
    }

    /** See {@link ComponentInstance.unreadMark}. */
    unreadMark(): string | undefined {
        return this.unread;
    }

    /** The text of a mark the engine could not read in full. */
    private unread: string | undefined;

    /** The marking the page holds is not the misspelled one the field shows. */
    private reportRefusedDraft(draft: RefusedDraft | null): void {
        if (!draft && !this.draftRefused) return;
        this.draftRefused = draft !== null;
        this.options.onDraftRefused?.(draft);
    }

    private draftRefused = false;

    /** The output this field writes its leading marking in. */
    writtenOutput(): string {
        return this.scanFormat;
    }

    setAssertions(assertions: Assertion[]): void {
        // External update: reset user-edit flag so the subsequent renderDisplay
        // pass in apply() does not accidentally trigger a store publish.
        this._userEdited = false;
        this.unread = undefined;
        this.reportRefusedDraft(null);
        this.assertions = [...assertions];
        const freeText = this.getFreeText();

        if (assertions.length === 0) {
            // Mirrors syncFromInput's cleared-mark path: no marking means no
            // basis for an invalid chip, regardless of what the field showed before.
            // Bump scanSeq FIRST: this synchronous clear must invalidate any
            // process() call already in flight below, or that call's deferred
            // `apply` still matches the (unbumped) seq it captured and lands
            // after this return, silently reviving the marking this call just
            // cleared, which on a classification field is a data-integrity
            // failure.
            ++this.scanSeq;
            this.setFieldUnverified(false);
            this.rendered = '';
            this.valid = true;
            this.errors = [];
            this.setHostValue(freeText, false);
            this.updateMarkEnd();
            this.showUnmarked();
            this.scheduleUnmarkedCheck();
            this.renderDisplay();
            return;
        }
        this.forgetUnmarked();
        this.showUnmarked();

        // Re-derive validity for this assertion set with process('', {assertions}),
        // the same call syncFromInput uses for saved picker assertions. External
        // store pushes must update the displayed marking and its validity together.
        const mySeq = ++this.scanSeq;
        const contextRevision = this.reportContextRevision;
        const apply = (result: {
            rendered: string;
            errors: ValidationError[];
            proposedFixes?: Fix[];
            warnings?: Warning[];
            assessment?: RenderAssessment;
        }) => {
            if (mySeq !== this.scanSeq) return;
            this.setFieldUnverified(false);
            // The engine could not write these facts, so its text is the
            // refusal marker: the host keeps its value and the field says why.
            if (renderViewRefused(result)) {
                this.showRefusal(result, contextRevision);
                this.renderDisplay();
                return;
            }
            const r = result.rendered;
            this.rendered = r;
            const partErrors = result.errors ?? [];
            this.valid = partErrors.length === 0;
            this.errors = partErrors.map((e) => e.message);
            const value = r
                ? this.joinMarkingAndText(this.wrapRendered(r), freeText)
                : freeText;
            // The change originated outside this field.
            this.setHostValue(value, false);
            this.updateMarkEnd();
            // Keep the native-write refusal if the format crosses lines.
            if (!breaksLine(value))
                this.showRuleErrors(
                    partErrors,
                    result.proposedFixes ?? [],
                    result.warnings,
                    contextRevision,
                );
            this.renderDisplay();
            // Don't call emitChange() here. setAssertions is called by the store
            // subscription (wireMarkedInputStore) to reflect external state; not a
            // user edit. User-initiated changes go through syncFromInput → emitChange.
            // Calling emitChange here re-publishes the component's short-format render
            // back to the store, which processes it with the default (long) parser and
            // produces validation errors for tokens it can't recognize, corrupting
            // the shared marking's valid flag.
        };

        const result = this.engine.process(
            '',
            this.markOptions({
                outputFormat: this.scanFormat,
                assertions,
            }),
        );

        void Promise.resolve(result)
            .then(apply)
            .catch(() => {
                if (mySeq !== this.scanSeq) return;
                this.showReport(readFailureReport());
                this.setFieldUnverified(true);
            });
    }

    setValue(value: string): void {
        this.setHostValue(value, false);
        void this.syncFromInput();
    }

    /** See `ComponentInstance.refreshDocumentMarkings`. */
    refreshDocumentMarkings(): void {
        if (this.destroyed || this.getMarkString()) return;
        if (
            MarkedInput.documentKey(this.documentMarkings()) !==
            this.unmarked.document
        )
            this.scheduleUnmarkedCheck();
    }

    /** Ask about the field's text once typing pauses. */
    private scheduleUnmarkedCheck(): void {
        if (this.unmarkedTimer) clearTimeout(this.unmarkedTimer);
        this.unmarkedTimer = setTimeout(() => {
            this.unmarkedTimer = null;
            void this.checkUnmarked();
        }, MarkedInput.UNMARKED_DEBOUNCE_MS);
    }

    /**
     * Ask the engine whether the field's text needs a part marking it does not
     * carry, for the document it belongs to. Only text with no leading mark is
     * asked about, and the same text with the same document is asked once.
     */
    private async checkUnmarked(): Promise<void> {
        if (this.destroyed || this.picker) return;
        const text = this.input.value;
        if (!this.partsAvailable || !text.trim() || this.getMarkString()) {
            this.forgetUnmarked();
            this.showUnmarked();
            return;
        }
        const documentMarkings = this.documentMarkings();
        const document = MarkedInput.documentKey(documentMarkings);
        const asked = (held: { text: string; document: string } | null) =>
            held?.text === text && held.document === document;
        if (asked(this.unmarked) || asked(this.unmarkedAsked)) return;
        const seq = ++this.unmarkedSeq;
        this.unmarkedAsked = { text, document };
        let spans: StringRange[];
        try {
            const outcome = await Promise.resolve(
                this.engine.scan(text, {
                    outputFormat: this.scanFormat,
                    ...(documentMarkings && { document: documentMarkings }),
                }),
            );
            spans = outcome.unmarked.map(textOffsets(text));
        } catch (error) {
            // The question went unanswered. The field keeps what it showed
            // and asks again on the next edit.
            if (seq === this.unmarkedSeq) this.unmarkedAsked = null;
            console.error('[MarkedInput] scan failed:', error);
            return;
        }
        if (seq !== this.unmarkedSeq || this.destroyed) return;
        this.unmarkedAsked = null;
        if (this.input.value !== text || this.getMarkString()) return;
        this.unmarked = { text, document, spans };
        this.showUnmarked();
        this.renderDisplay();
    }

    /** Drop the last answer and any question on the wire. */
    private forgetUnmarked(): void {
        ++this.unmarkedSeq;
        this.unmarkedAsked = null;
        if (this.unmarkedTimer) clearTimeout(this.unmarkedTimer);
        this.unmarkedTimer = null;
        this.unmarked = { text: '', document: '', spans: [] };
    }

    /**
     * The spans of the live text the last answer says no part marking governs,
     * carried across edits made since.
     */
    private unmarkedSpans(text = this.input.value): StringRange[] {
        const { text: asked, spans } = this.unmarked;
        if (spans.length === 0 || !text || this.getMarkString()) return [];
        if (asked === text) return spans;
        return rebaseEntrySpans(
            asked,
            spans.map((span, index) => ({ ...span, entryId: String(index) })),
            text,
        )
            .filter(({ start, end }) => end > start)
            .map(({ start, end }) => ({ start, end }));
    }

    /**
     * Report unmarked text the way an invalid mark is reported: under the field
     * and on its status mark, with the add-marking action where the scheme
     * writes marks into text, as the field's validity, and to the rollups its
     * part feeds. A field holding a mark reports its mark instead.
     */
    private showUnmarked(): void {
        const flagged = this.unmarkedSpans().length > 0;
        if (!this.getMarkString()) {
            if (flagged) {
                const label = t('hint.addMarking');
                const editable =
                    !!this.embeddedStyle &&
                    !this.input.matches(':disabled') &&
                    !this.input.readOnly;
                const add: Fix = {
                    message: label,
                    rendered: '',
                    resolves: ['unmarked'],
                    keeps: [],
                    adds: [],
                    removes: [],
                };
                this.updateFieldReport(
                    this.container.ownerDocument,
                    {
                        messages: [this.unmarkedMessage('mark.unmarked')],
                        warnings: [],
                        fixes: editable ? [{ fix: add, label }] : [],
                    },
                    (element) =>
                        placeUnderField(element, this.input, this.container),
                    () => this.input.focus({ preventScroll: true }),
                    editable
                        ? () => {
                              if (!this.picker && !this.getMarkString())
                                  this.triggerAddMarking();
                          }
                        : null,
                );
            } else {
                this.showRuleErrors([], []);
            }
        }
        this.settleUnmarked(flagged);
    }

    /** Carry whether the field holds unmarked text to its validity and rollups. */
    private settleUnmarked(flagged: boolean): void {
        const message = flagged
            ? this.unmarkedMessage('mark.unmarkedField')
            : null;
        if (message !== this.unmarkedValidity) {
            const native = this.nativeInput;
            if (message !== null) {
                native.setCustomValidity(message);
                native.setAttribute('aria-invalid', 'true');
            } else if (native.validationMessage === this.unmarkedValidity) {
                native.setCustomValidity('');
                native.removeAttribute('aria-invalid');
            }
            this.unmarkedValidity = message;
        }
        if (this.reportedComplete !== !flagged) {
            this.reportedComplete = !flagged;
            this.options.onScanCompleteness?.(!flagged);
        }
    }

    /**
     * The parts this field's whole covers changed: read the mark again so its
     * errors and fixes account for them, or the open editor's draft when there
     * is one.
     */
    refreshParts(): void {
        if (!this.options.resolveParts || this.destroyed) return;
        if (this.picker) this.refreshPickerContext();
        else void this.syncFromInput();
    }

    /**
     * The whole this mark is a part of changed: read the mark again against it,
     * or the open editor's draft when there is one.
     */
    refreshWhole(): void {
        if (!this.options.resolveMarkingPlacement || this.destroyed) return;
        if (this.picker) this.refreshPickerContext();
        else void this.syncFromInput({ wholeChanged: true });
    }

    private reportContextRevision = 0;

    private refreshPickerContext(): void {
        // The open editor rechecks its reading. The field's committed
        // remedies describe the earlier context until its next field read.
        ++this.reportContextRevision;
        this.setFieldFindings([]);
        this.picker?.refreshContext();
    }

    /** See `ComponentInstance.coversParts`. */
    get coversParts(): boolean {
        return this.options.resolveParts !== undefined;
    }

    /**
     * Process options for this field's own mark: the parts it covers when it
     * holds a whole, and the whole's context when it is a part (read at call
     * time, the way MarkedTextArea reads its parts), so a part is compared with
     * its whole.
     */
    private markOptions<T extends object>(options: T) {
        const context = this.options.resolveMarkingPlacement?.();
        // Values taken from a whole are never sent back: the engine takes them
        // again from the whole supplied here.
        const stated = withStatedAssertions<{ assertions?: Assertion[] }>(
            options,
        ) as T;
        const withContext = context ? { ...stated, ...context } : stated;
        return (
            partsOption(this.options.resolveParts, withContext) ?? withContext
        );
    }

    getRendered(): string {
        return this.rendered;
    }

    override focusControl(): boolean {
        this.input.focus();
        return true;
    }

    destroy(): void {
        this.destroyAfterDraft(() => this.teardown());
    }

    protected override finishClose(): void {
        super.finishClose();
        this.suppressFieldReport(false);
    }

    protected async commitOpenEditor(): Promise<void> {
        if (!(await this.commitPicker())) return;
        this.finishPicker();
        await this.syncFromInput();
    }

    private teardown(): void {
        this.reportRefusedDraft(null);
        this.stopTextToolsEdges?.();
        this.stopTextToolsEdges = null;
        this.forgetUnmarked();
        this.settleUnmarked(false);
        this.destroyed = true;
        this.releaseUnverified();
        if (!this.host || !this.wrap) return;
        this.disconnectThemeObserver();
        cleanupTooltipForRoot(this.container);
        this.destroyPicker();
        this.destroyFieldTools();
        this.toolsButton = null;
        this.input.removeEventListener('input', this.boundInput);
        this.input.removeEventListener('keydown', this.boundKeydown);
        this.input.removeEventListener('paste', this.boundPaste);
        document.removeEventListener('keydown', this.boundDocKeydown, true);
        document.removeEventListener('mousedown', this.boundDocClick);
        this.unwatchPresses();
        document.removeEventListener(
            'selectionchange',
            this.boundSelectionChange,
        );
        // A host the page removed itself stays removed (see MarkingField).
        this.releaseInputEditor?.();
        this.releaseInputEditor = null;
        if (this.wrap.parentNode && this.nativeInput.parentNode === this.wrap)
            this.wrap.parentNode.insertBefore(this.nativeInput, this.wrap);
        this.wrap.remove();
        this.removeRuleErrors();
        this.container.innerHTML = '';
    }

    /**
     * Show the leading mark's rule errors under the field, then a button for
     * each way to fix it the engine proposed (see rule-errors.ts).
     */
    private showRuleErrors(
        errors: readonly ValidationError[],
        proposedFixes: readonly Fix[],
        warnings: readonly Warning[] = [],
        contextRevision = this.reportContextRevision,
    ): void {
        this.showReport(
            ruleErrorsFrom(errors, proposedFixes, warnings),
            contextRevision,
        );
    }

    /**
     * Mark the field invalid and say why the engine could not write its
     * marking, after the engine's errors for it.
     */
    private showRefusal(
        write: {
            errors: readonly ValidationError[];
            proposedFixes?: readonly Fix[];
            warnings?: readonly Warning[];
            assessment?: RenderAssessment;
        },
        contextRevision = this.reportContextRevision,
    ): void {
        const report = ruleErrorsFrom(
            write.errors ?? [],
            write.proposedFixes ?? [],
            write.warnings,
        );
        const messages = [
            ...report.messages,
            ...renderViewRefusalMessages(this.scanFormat, write),
        ];
        this.valid = false;
        this.errors = messages;
        this.showReport({ ...report, messages }, contextRevision);
    }

    /**
     * Mark the field invalid and say that the marking it was given is written
     * on more than one line, which this one-line field cannot hold.
     */
    private refuseLineBreak(): void {
        const message =
            `Cannot write the marking in this field: format "${this.scanFormat}" ` +
            'writes it on more than one line, and this field holds one line.';
        this.valid = false;
        this.errors = [message];
        this.showReport({ ...NO_RULE_ERRORS, messages: [message] });
        this.renderDisplay();
    }

    /**
     * Show a report under the field: the rule errors, warnings and fixes of a
     * read, or why the read failed.
     */
    private showReport(
        ruleErrors: RuleErrorReport,
        contextRevision = this.reportContextRevision,
    ): void {
        if (contextRevision !== this.reportContextRevision) return;
        this.warnings = ruleErrors.warnings;
        const source = this.getMarkString();
        const revision = this.scanSeq;
        this.updateFieldReport(
            this.container.ownerDocument,
            ruleErrors,
            (element) => placeUnderField(element, this.input, this.container),
            (pointerType) => returnToField(this.input, this.wrap, pointerType),
            (fix) => {
                if (
                    revision === this.scanSeq &&
                    contextRevision === this.reportContextRevision &&
                    source === this.getMarkString()
                )
                    void this.applyRuleFix(fix);
            },
        );
    }

    /**
     * A pressed fix applies the Runtime's assertion edit to the leading mark.
     * Write its proposed rendering, then settle the authored assertions so
     * Runtime can derive any rule-added values again.
     */
    private async applyRuleFix(fix: Fix): Promise<void> {
        // A clean sheet borrows the field's tools and still shows the committed
        // report. A dirty editor owns a newer marking than that report.
        if (
            this.picker?.isDirty() ||
            this.destroyed ||
            this.nativeInput.value !== this.input.value ||
            this.input.matches(':disabled') ||
            this.input.readOnly
        )
            return;
        // The read that follows would re-read the text the field kept and
        // clear the reason this fix was not written.
        if (breaksLine(fix.rendered)) {
            this.refuseLineBreak();
            return;
        }
        if (this.picker) this.finishClose();
        this.updateMarkEnd();
        const marking = this.wrapRendered(fix.rendered);
        this.rememberCorrection();
        this._editorAssertions = {
            marking: marking.trimEnd(),
            assertions: this.fixedAssertions(fix),
        };
        this._userEdited = true;
        this.setHostValue(
            marking
                ? this.joinMarkingAndText(marking, this.getFreeText())
                : this.getFreeText(),
        );
        await this.syncFromInput();
    }

    /**
     * Join a template-wrapped marking with the field's free text. Templates
     * usually end in a space ("({marking}) ") which acts as the separator, but
     * some schemes declare "({marking})" with none; without this guard every
     * external update glues the text to the closing delimiter ("(U)quarterly
     * report").
     */
    private joinMarkingAndText(
        wrappedMarking: string,
        freeText: string,
    ): string {
        if (!freeText) return wrappedMarking;
        return /\s$/.test(wrappedMarking)
            ? wrappedMarking + freeText
            : wrappedMarking + ' ' + freeText;
    }

    /** Text in input.value after the marking (stripped of one leading space). */
    private getFreeText(): string {
        const v = this.input.value;
        if (!v || this.markEnd <= 0) return v;
        const tail = v.slice(this.markEnd);
        return tail.startsWith(' ') ? tail.slice(1) : tail;
    }

    /** Extract the inner content from a wrapped marking string like "(U)" → "U". */
    private extractInner(marking: string): string {
        return extractInnerLogic(marking, this.embeddedPatterns);
    }

    /**
     * Sync markEnd with the current input value by re-matching the embedded
     * pattern.
     */
    private updateMarkEnd(): void {
        const v = this.input.value;
        if (!v || !this.embeddedStyle) {
            this.markEnd = 0;
            return;
        }
        this.markEnd = matchLeadingMark(v, this.embeddedStyle.pattern).length;
    }

    /** Return the marking string at position 0 (e.g. "(U)"), or empty. */
    private getMarkString(): string {
        const v = this.input.value;
        if (!v || !this.embeddedStyle) return '';
        return matchLeadingMark(v, this.embeddedStyle.pattern);
    }

    /**
     * Parse the current input value via the engine; updates assertions +
     * rendered.
     */
    private async syncFromInput(
        options: { wholeChanged?: boolean } = {},
    ): Promise<void> {
        if (this.picker) return;
        this.updateMarkEnd();
        const mark = this.getMarkString();
        if (!mark) ++this.scanSeq;

        if (!mark) {
            this.unread = undefined;
            this.reportRefusedDraft(null);
            this.setFieldUnverified(false);
            this.assertions = [];
            this.rendered = '';
            this.valid = true;
            this.errors = [];
            this.showUnmarked();
            this.scheduleUnmarkedCheck();
            // No marking left: back to the starless "enhanced" state.
            this.appliedFixHistory.clear();
            this._fixesHeld = [];
            this.updateStatusMark();
            this.renderDisplay();
            // Emit only when the USER cleared a previously-marked value (e.g. deleted
            // the "(S)" prefix). That has to reach the store so a self-publishing
            // marked-input drops out of the page aggregate, otherwise the whole
            // stays stuck on the deleted marking. We do NOT emit on the frequent
            // non-user empty syncs (init with a blank input, picker open/close); those
            // leave _userEdited false and would otherwise race the store's seed pass.
            if (this._userEdited) {
                this._userEdited = false;
                this.emitChange();
            }
            return;
        }

        // A leading mark governs the field's line: nothing is unmarked.
        this.forgetUnmarked();
        this.showUnmarked();
        const mySeq = ++this.scanSeq;
        const contextRevision = this.reportContextRevision;
        const inner = this.extractInner(mark);

        let result: {
            assertions: Assertion[];
            rendered: string;
            errors: ValidationError[];
            appliedFixes: Change[];
            proposedFixes?: Fix[];
            warnings?: Warning[];
            assessment?: RenderAssessment;
        };
        const savedAssertions = this._editorAssertions;
        this._editorAssertions = null;
        const usedSavedAssertions = savedAssertions?.marking === mark;

        try {
            if (usedSavedAssertions) {
                result = await Promise.resolve(
                    this.engine.process(
                        '',
                        this.markOptions({
                            outputFormat: this.scanFormat,
                            assertions: savedAssertions.assertions,
                        }),
                    ),
                );
            } else {
                result = await Promise.resolve(
                    this.engine.process(
                        inner,
                        this.markOptions({
                            outputFormat: this.scanFormat,
                        }),
                    ),
                );
            }
        } catch {
            // The engine raised instead of reading the mark. Leave the
            // assertions and rendered value as they were and say why.
            if (mySeq === this.scanSeq && mark === this.getMarkString()) {
                this.showReport(readFailureReport());
                this.setFieldUnverified(true);
            }
            return;
        }

        // A host can replace the marking while the picker holds the field.
        // In that case it cannot start a newer scan to supersede this one.
        if (mySeq !== this.scanSeq || mark !== this.getMarkString()) return;
        this.setFieldUnverified(false);

        // A refused write is the engine's marker, so the field keeps the text
        // it holds. What the engine read from the mark is still what the
        // author wrote, and the store needs it to judge the part: left out,
        // the rollup would go on reading the last marking that could be
        // written.
        const refused = renderViewRefused(result);
        this.assertions = result.assertions;
        if (!refused) this.rendered = result.rendered;
        this.recordMarkFixes(
            result.assertions,
            result.appliedFixes,
            result.assessment,
        );

        // Validity: surface part-level engine errors, and catch silent
        // token drops. The engine ignores tokens it cannot parse WITHOUT
        // reporting an error, so a typo inside the mark ("HxOLD") would
        // otherwise downgrade the marking while still reading as valid. When
        // the parse came from text (not trusted picker assertions) and the
        // round-trip render differs from what was typed with no repair rule
        // explaining the change, flag the mark invalid rather than silently
        // publishing the downgraded form.
        const partErrors = result.errors ?? [];
        if (refused) {
            this.showRefusal(result, contextRevision);
        } else {
            this.valid = partErrors.length === 0;
            this.errors = partErrors.map((e) => e.message);
            this.showRuleErrors(
                partErrors,
                result.proposedFixes ?? [],
                result.warnings,
                contextRevision,
            );
        }
        // Fail closed on unrecognized tokens: a typo inside the mark (e.g.
        // "HxOLD") parses to a REDUCED assertion set, so publishing it would
        // silently downgrade the shared marking. Keep the last published state
        // until the mark reads clean again; the invalid chip and its error
        // title tell the user what to fix.
        const roundTripFailed = partErrors.some(
            (e) => e.kind === 'unmatched-token',
        );
        this.unread = roundTripFailed ? inner : undefined;
        this.reportRefusedDraft(
            roundTripFailed && this._userEdited
                ? { rendered: inner, assertions: this.assertions }
                : null,
        );

        this.renderDisplay();
        // Only emit when the user actually changed the marking. syncFromInput()
        // also runs when the picker opens and closes without any user interaction
        // (e.g. focus → cursor enters chip area → picker auto-opens → blur).
        // Emitting in those cases re-publishes the part-format rendered string
        // to the store, which processes it with the default (long-form) format
        // and drops categories whose short tokens don't round-trip; wiping the
        // full marking. _userEdited is set by onInput() and onPickerChange();
        // cleared by setAssertions() (external update) and after each emit.
        if (this._userEdited && !roundTripFailed) {
            this._userEdited = false;
            this.emitChange();
        } else if (
            options.wholeChanged &&
            !roundTripFailed &&
            takenSignature(this.assertions) !== this._publishedTaken
        ) {
            // The mark stands for values its whole now holds differently (or
            // only now has): publish what the part reads as against it.
            this.emitChange();
        }
    }

    /**
     * Record the fixes behind the marking the mark now holds. A marking that
     * drops something the recorded one stated replaces it (a marking typed or
     * pasted over the mark, a later editing session, a favorite, a pressed
     * fix), the same rule a composer commit follows (see `replacesStated`): the
     * old fixes no longer describe the mark, so the record starts over with
     * this read's. A marking that only adds to it, or the same marking read
     * again, keeps them.
     *
     * @param holds - What the mark holds after this read
     * @param fixes - The fixes the engine applied to produce it
     */
    private recordMarkFixes(
        holds: readonly Assertion[],
        fixes: readonly Change[] | undefined,
        assessment?: RenderAssessment,
    ): void {
        this.appliedFixHistory.record(holds, fixes);
        this._fixesHeld = holds;
        this._fixesAssessment = assessment;
        this.updateStatusMark();
    }

    /** The mark, in the format the field writes it in. */
    protected override markForms(): ShownForm[] {
        return [
            { formatId: this.scanFormat, assessment: this._fixesAssessment },
        ];
    }

    /** Reflect the applied-fix record on the field's single status mark. */
    private updateStatusMark(): void {
        setStatusMarkFixes(
            this.chrome.status,
            this.textStatusChanges(
                this.appliedFixHistory.values(),
                this._fixesHeld,
            ),
        );
    }

    /**
     * Strip newlines before they reach the owned editor. That editor is a
     * `<textarea>`, which accepts a pasted "\n" straight into `.value`; this
     * field's value is one single logical line (onKeydown blocks a typed Enter
     * for the same reason), so a paste has to be sanitized the same way. Runs
     * INSTEAD OF the default paste action (rather than reading back `.value`
     * after the browser's own paste lands) so the insertion point is exact even
     * with a non-collapsed selection: `document.execCommand` is deprecated, so
     * this does the insert by hand and dispatches the native `input` event
     * itself for onInput() to pick up.
     */
    private onPaste(e: ClipboardEvent): void {
        if (this.onPhoneMarkEdit(e, 'insertFromPaste')) return;
        // A caret paste landing inside the marking region would corrupt the
        // token exactly like a typed keystroke there: onKeydown already guards
        // printable keys with the same `collapsed && s < markEnd` check (see
        // its comment) because the async auto-open, mouseup RAF or
        // selectionchange, has not had a chance to fire yet, so raw text would
        // land straight inside "(S//NP)" and the engine silently drops the
        // mangled tokens. Paste has no keydown equivalent to hook (Cmd+V isn't
        // a length-1 printable key), so without this guard a paste would bypass
        // the protection typed keys have. Route into the picker instead: same
        // policy as onKeydown, right down to leaving a non-collapsed selection
        // that overlaps the marking to the native edit (a
        // select-all-then-paste replace is a legitimate edit there too).
        const s = this.input.selectionStart ?? this.input.value.length;
        const selEnd = this.input.selectionEnd ?? this.input.value.length;
        const collapsed = s === selEnd;
        if (!this.picker && this.markEnd > 0 && collapsed && s < this.markEnd) {
            e.preventDefault();
            const afterMark =
                this.markEnd + (this.input.value[this.markEnd] === ' ' ? 1 : 0);
            this.input.setSelectionRange(afterMark, afterMark);
            void this.openPicker({ openList: false });
            return;
        }

        const text = e.clipboardData?.getData('text/plain');
        if (text === undefined || !/[\r\n]/.test(text)) return;
        e.preventDefault();
        // A run of newlines collapses to one space rather than vanishing:
        // "line one\nline two" pasted in becomes "line one line two", not
        // "line oneline two".
        const sanitized = text.replace(/\r\n|\r|\n/g, ' ');
        this.input.setRangeText(sanitized, s, selEnd, 'end');
        this.input.dispatchEvent(new Event('input', { bubbles: true }));
    }

    private onInput(): void {
        // Ignore the component's own setHostValue dispatch; the originating
        // code path already ran the sync it needed.
        if (this._selfDispatch || this.discardStalePhoneMarking()) return;
        this._userEdited = true;
        this._editorAssertions = null;
        this.updateMarkEnd();
        this.renderDisplay();
        void this.syncFromInput();
    }

    protected renderDisplay(): void {
        const v = this.input.value;
        const selStart = this.hasFocus ? (this.input.selectionStart ?? -1) : -1;
        const selEnd = this.hasFocus ? (this.input.selectionEnd ?? -1) : -1;
        const hasSelection = selStart >= 0 && selStart !== selEnd;

        this.clearSegmentHover();
        this.clearDisplay();

        // Append a text run, wrapping any part inside the active selection in
        // a highlight span (same shape as MarkedTextArea.renderDisplay).
        const appendText = (str: string, startOffset: number) => {
            if (str.length === 0) return;
            if (!hasSelection) {
                this.display.appendChild(document.createTextNode(str));
                return;
            }
            const absEnd = startOffset + str.length;
            const overlapStart = Math.max(startOffset, selStart);
            const overlapEnd = Math.min(absEnd, selEnd);
            if (overlapStart >= overlapEnd) {
                this.display.appendChild(document.createTextNode(str));
                return;
            }
            const before = str.slice(0, overlapStart - startOffset);
            const selected = str.slice(
                overlapStart - startOffset,
                overlapEnd - startOffset,
            );
            const after = str.slice(overlapEnd - startOffset);
            if (before)
                this.display.appendChild(document.createTextNode(before));
            const selSpan = document.createElement('span');
            selSpan.className = 'marked-input-selection';
            selSpan.textContent = selected;
            this.display.appendChild(selSpan);
            if (after) this.display.appendChild(document.createTextNode(after));
        };

        const mark = this.getMarkString();
        this.setPhoneAddAction(
            !mark && !this.picker && this.canChangeMarking(v)
                ? () => {
                      if (
                          !this.picker &&
                          this.canChangeMarking(v) &&
                          !this.getMarkString()
                      )
                          void this.openPicker();
                  }
                : undefined,
        );
        // The open editor's marking takes presses above the native host (see
        // marked-input.css), so the display rises while it is mounted.
        this.wrap.classList.toggle(
            'marked-input-wrap--editing',
            !!(this.picker && this.pickerMount),
        );
        // Picker may be active even when the input has no mark yet (opening on an empty field).
        // In that case render the picker mount as an empty editing chip so the picker is visible.
        const pickerOnly = !mark && this.picker && this.pickerMount;

        if ((mark && this.markEnd > 0) || pickerOnly) {
            // Render the chip (or inline editor when picker is active).
            if (this.picker && this.pickerMount) {
                const editorChip = document.createElement('span');
                editorChip.className =
                    'marked-input-chip marked-input-chip--editing';
                const { open, close } = this.delimiters;
                editorChip.appendChild(document.createTextNode(open));
                editorChip.appendChild(this.pickerMount);
                editorChip.appendChild(this.picker.closeDelimiter(close));
                this.display.appendChild(editorChip);
            } else {
                const chip = document.createElement('span');
                this.attachSegmentFeedback(
                    chip,
                    'marked-input-chip',
                    {
                        valid: this.valid,
                        errors: this.errors,
                        warnings: this.warnings,
                        marking: mark,
                    },
                    () => {
                        if (!this.picker && this.canChangeMarking(v))
                            this.openFromClick(undefined);
                    },
                    false,
                    () => this.removeMarking(v, mark.length),
                );
                chip.dataset.start = '0';
                chip.dataset.end = String(this.markEnd);
                // Selection can span into the chip (e.g. select-all): render
                // the overlapping slice highlighted so selection is visible.
                if (hasSelection && selStart < this.markEnd && selEnd > 0) {
                    const overlapStart = Math.max(0, selStart);
                    const overlapEnd = Math.min(this.markEnd, selEnd);
                    if (overlapStart > 0)
                        chip.appendChild(
                            document.createTextNode(
                                mark.slice(0, overlapStart),
                            ),
                        );
                    const selSpan = document.createElement('span');
                    selSpan.className = 'marked-input-selection';
                    selSpan.textContent = mark.slice(overlapStart, overlapEnd);
                    chip.appendChild(selSpan);
                    if (overlapEnd < this.markEnd)
                        chip.appendChild(
                            document.createTextNode(mark.slice(overlapEnd)),
                        );
                } else {
                    this.paintSegmentConceptHints(
                        chip,
                        mark,
                        this.assertions,
                        this._fixesAssessment,
                    );
                }
                this.display.appendChild(chip);
            }

            // Text part after the marking (v.slice(markEnd) = " some text").
            const rawTail = v.slice(this.markEnd);
            // Preserve the leading space so the text starts visually after the chip.
            const displayTail = rawTail || ' ';

            // While the picker is open the editing chip owns the sole caret
            // (rendered inside the chip above). Suppress the tail synthetic
            // caret so the field never shows two carets at once: openPicker()
            // assigns this.picker before this render, and the input stays
            // focused until picker.focus() runs, so without this guard the tail
            // caret would be drawn and then never cleared (blur skips re-render
            // while a picker exists).
            if (hasSelection) {
                appendText(displayTail, this.markEnd);
            } else if (
                this.hasFocus &&
                !this.picker &&
                selStart >= this.markEnd
            ) {
                const relCaret = selStart - this.markEnd;
                const before = displayTail.slice(0, relCaret);
                const after = displayTail.slice(relCaret);
                if (before)
                    this.display.appendChild(document.createTextNode(before));
                const caretEl = document.createElement('span');
                caretEl.className = 'marked-input-caret';
                this.display.appendChild(caretEl);
                if (after)
                    this.display.appendChild(document.createTextNode(after));
            } else {
                if (displayTail)
                    this.display.appendChild(
                        document.createTextNode(displayTail),
                    );
            }
        } else {
            // No marking: render raw value with caret at cursor position.
            if (!v) {
                if (this.hasFocus) {
                    this.display.appendChild(this.makeCaret());
                }
            } else if (hasSelection) {
                appendText(v, 0);
            } else {
                // Text the engine says no part marking governs is painted the
                // way an invalid mark is; the report under the field says why.
                const unmarked = this.unmarkedSpans(v);
                const appendPlain = (from: number, to: number) => {
                    let at = from;
                    for (const span of unmarked) {
                        const start = Math.max(span.start, at);
                        const end = Math.min(span.end, to);
                        if (start >= end) continue;
                        if (start > at)
                            this.display.appendChild(
                                document.createTextNode(v.slice(at, start)),
                            );
                        const flagged = document.createElement('span');
                        flagged.className = 'marked-input-unmarked';
                        flagged.textContent = v.slice(start, end);
                        this.display.appendChild(flagged);
                        at = end;
                    }
                    if (to > at)
                        this.display.appendChild(
                            document.createTextNode(v.slice(at, to)),
                        );
                };
                const caretOffset = selStart >= 0 ? selStart : v.length;
                appendPlain(0, caretOffset);
                if (this.hasFocus) this.display.appendChild(this.makeCaret());
                appendPlain(caretOffset, v.length);
            }
        }

        this.exposePickerInDisplay();
    }

    /**
     * The free text the open editing session writes its mark in front of,
     * captured when the editor opens (and after each commit).
     */
    private _pickerFreeText = '';

    private makeCaret(): HTMLSpanElement {
        const el = document.createElement('span');
        el.className = 'marked-input-caret';
        return el;
    }

    /**
     * Open the inline editor on the leading mark.
     *
     * @param options - Opening intent from the host field.
     * @param options.fromTyped - True for the keyboard shortcut on a field with
     *   no mark yet. The field's placeholder asks for exactly that flow ("type
     *   a marking, then Ctrl+Enter"), so the text in front of the caret is the
     *   marking the user typed: it becomes the editor's draft and is read, not
     *   left behind as free text with an empty mark in front of it. The rest of
     *   the text stays free text.
     * @param options.openList - False when the keyboard moving the caret into
     *   the mark opened the editor: that is not a request for suggestions.
     * @param options.caret - Where the caret lands in the editor's text (a
     *   click's offset); the end of the text when omitted.
     */
    private async openPicker({
        fromTyped = false,
        openList = true,
        caret,
    }: {
        fromTyped?: boolean;
        openList?: boolean;
        caret?: number;
    } = {}): Promise<void> {
        this.destroyPicker();

        // Escape cancels the edit: snapshot the value + caret to restore.
        const source = this.input.value;
        this._pickerCancelSnapshot = {
            value: source,
            caret: this.input.selectionStart ?? this.input.value.length,
        };

        const mark = this.getMarkString();
        if (usesPhoneMarkingActions(this.input))
            this.holdPhoneMarkingSource(source, this.nativeInput);
        const inner = mark ? this.extractInner(mark) : '';
        this._pickerFreeText = this.getFreeText();
        let draft: string | undefined;
        if (!mark && fromTyped) {
            const caret = this.input.selectionEnd ?? this.input.value.length;
            draft = this.input.value.slice(0, caret).trim() || undefined;
            if (draft) {
                this._pickerFreeText = this.input.value
                    .slice(caret)
                    .trimStart();
            }
        }

        const mounted = await this.mountPicker(
            inner,
            'marked-input-picker-mount',
            {
                openList,
                caret,
                resolveParts: this.options.resolveParts,
                assertions: this.assertions.length
                    ? this.assertions
                    : undefined,
                draft,
                onChange: () => this.onPickerChange(),
                onExit: (_direction, fromSheet) => {
                    if (!this.finishPicker()) return;
                    if (fromSheet) this.returnFocusToMark(0);
                    else this.input.focus();
                    const afterMark =
                        this.markEnd +
                        (this.input.value[this.markEnd] === ' ' ? 1 : 0);
                    this.input.setSelectionRange(afterMark, afterMark);
                    void this.syncFromInput();
                },
                sheetTools: () => this.toolsButton,
                protectExistingMarking:
                    !!mark && usesPhoneMarkingActions(this.input),
                textToolsEdges: () => this.getFreeText().length === 0,
                label: () =>
                    accessibleLabel(this.input, t('aria.markingInput')),
            },
            () => {
                if (this.finishPicker()) this.afterClose();
            },
        );
        if (!mounted) return;
        // The picker can auto-open with the field scrolled to the viewport's
        // edge (clipped editor, unreachable suggestions). Bring it into view.
        revealClearOfPinned(this.wrap);
    }

    /**
     * Apply a favorite: REPLACE the leading part mark, preserving whatever free
     * text follows it. Mirrors `onPickerChange`'s host-value write, but the
     * marking comes from the favorites panel's `read()` call instead of the
     * (possibly not even open) inline picker.
     */
    private async applyFavorite(
        marking: string,
        signal?: AbortSignal,
    ): Promise<void> {
        const result = await this.readForFavorites(marking);
        if (signal?.aborted) return;
        this._userEdited = true;
        this._editorAssertions = null;
        this.assertions = result.assertions;
        this.rendered = result.rendered.trim();
        this.recordMarkFixes(result.assertions, result.appliedFixes);
        const freeText = this.getFreeText();
        if (this.rendered) {
            const full = this.wrapRendered(this.rendered);
            this.setHostValue(this.joinMarkingAndText(full, freeText));
        } else {
            this.setHostValue(freeText);
        }
        // Tear down an open inline picker WITHOUT its normal "write picker
        // content back" step: the lines above already wrote the applied
        // favorite as the field's final value, and closePicker() re-reading
        // the picker's own (untouched) content would clobber it right back
        // with whatever marking was open before the favorite was applied.
        this.finishClose();
        this.updateMarkEnd();
        this.renderDisplay();
        this.input.focus();
        const afterMark =
            this.markEnd + (this.input.value[this.markEnd] === ' ' ? 1 : 0);
        this.input.setSelectionRange(afterMark, afterMark);
    }

    /**
     * The editor committed a value: write it into the host as the leading mark
     * in front of the free text the editing session started with.
     */
    private onPickerChange(): void {
        if (!this.picker) return;
        this._userEdited = true;
        const rendered = this.picker.getRendered().trim();
        const freeText = this._pickerFreeText;

        if (rendered) {
            const full = this.wrapRendered(rendered);
            // User-driven picker edit: hosts observing ordinary input events
            // must see it (Host Form Contract).
            this.writePhoneMarkingValue(
                this.joinMarkingAndText(full, freeText),
            );
        } else {
            this.writePhoneMarkingValue(freeText);
        }

        this.updateMarkEnd();
        // Later commits in this session keep the free text that follows the
        // mark now written.
        this._pickerFreeText = this.getFreeText();
        this.renderDisplay();
        this.picker.focus();
    }

    /**
     * Close the editor through the composer's commit: a draft that does not
     * read completely stays open and marked invalid instead of being dropped.
     */
    protected async closePicker(): Promise<void> {
        if (await this.commitPicker()) this.finishPicker();
    }

    /** Close an editor whose value is already committed. */
    private finishPicker(): boolean {
        if (this.discardStalePhoneMarking()) return false;
        // Save the picker's assertions so syncFromInput can skip re-parsing the
        // rendered text (rendering round-trips are not always lossless).
        if (this.picker) {
            // Commit path: fixes the engine applied inside the editor belong
            // to the committed value, so they join the field's mark record.
            // (Escape-cancel never reaches here and discards them.) A value
            // the user entered again starts the record over.
            if (this.picker.reentered()) this.appliedFixHistory.clear();
            this.recordMarkFixes(
                this.picker.getAssertions(),
                this.picker.getAppliedFixes(),
            );
            this._editorAssertions = this.pickerReading(this.picker);
        }

        this.finishClose();
        this.renderDisplay();
        return true;
    }

    private stopTextToolsEdges: (() => void) | null = null;

    private canChangeMarking(source: string): boolean {
        return (
            !this.destroyed &&
            this.input.value === source &&
            this.nativeInput.value === source &&
            !this.nativeInput.matches(':disabled, [readonly]')
        );
    }

    private removeMarking(source: string, end: number): void {
        if (!end || !this.canChangeMarking(source)) return;
        this.finishClose();
        this._editorAssertions = null;
        this._userEdited = true;
        this.setHostValue(removeMarkingText(source, { start: 0, end }));
        this.input.setSelectionRange(0, 0);
        void this.syncFromInput();
        returnToField(this.input, this.wrap, 'touch');
    }

    private onPhoneMarkEdit(event: Event, inputType: string): boolean {
        if (
            !usesPhoneMarkingActions(this.input) ||
            !this.canChangeMarking(this.input.value)
        )
            return false;
        const mark = this.getMarkString();
        const edit = markingEditRange(this.input, inputType);
        if (
            !mark ||
            !edit ||
            !(
                editTouchesMark(edit, { start: 0, end: mark.length }) ||
                (edit.start === 0 &&
                    edit.end === 0 &&
                    inputType.startsWith('insert'))
            )
        )
            return false;
        return this.openFromPhoneEdit(event, () => this.openPicker());
    }

    private onKeydown(e: KeyboardEvent): void {
        if (this.picker && e.key === 'Escape') {
            e.preventDefault();
            this.escapeClosePicker();
            return;
        }

        // Adding a mark adds a part, so a scheme with none leaves the shortcut
        // to the single-line guard below.
        if (
            !this.picker &&
            this.partsAvailable &&
            e.key === 'Enter' &&
            (e.ctrlKey || e.metaKey)
        ) {
            e.preventDefault();
            void this.openPicker({ fromTyped: true });
            return;
        }

        // The owned editor is a <textarea>, but the field's VALUE is one single logical
        // line: a plain Enter (with or without Shift) must never insert the
        // newline a real textarea would otherwise give it. Ctrl/Cmd+Enter that
        // opens the picker returns above; every other Enter falls through to
        // this guard.
        if (e.key === 'Enter') {
            e.preventDefault();
            return;
        }

        if (
            e.key.length === 1 &&
            !e.ctrlKey &&
            !e.metaKey &&
            !e.altKey &&
            this.onPhoneMarkEdit(e, 'insertText')
        )
            return;

        // A printable keystroke with the caret inside the marking region would
        // corrupt the token before the async auto-open (mouseup RAF /
        // selectionchange) gets a chance to fire; the engine then silently
        // drops the mangled token and the marking downgrades. Route the edit
        // into the picker instead. A non-collapsed selection is left alone:
        // replacing a selected range is a legitimate native edit.
        if (
            !this.picker &&
            this.markEnd > 0 &&
            e.key.length === 1 &&
            !e.ctrlKey &&
            !e.metaKey &&
            !e.altKey
        ) {
            const s = this.input.selectionStart ?? 0;
            const collapsed = s === (this.input.selectionEnd ?? 0);
            if (collapsed && s < this.markEnd) {
                e.preventDefault();
                const afterMark =
                    this.markEnd +
                    (this.input.value[this.markEnd] === ' ' ? 1 : 0);
                this.input.setSelectionRange(afterMark, afterMark);
                void this.openPicker({ openList: false });
            }
        }
    }

    /**
     * Open the mark for a click with the caret at `caret` in its text. The
     * native caret moves just past the mark, where a caret move by keyboard
     * would put it, so the hidden text never holds a caret inside the mark.
     */
    private openFromClick(caret: number | undefined): void {
        const afterMark = this.captureCaretTarget();
        this.input.setSelectionRange(afterMark, afterMark);
        void this.openPicker({ caret });
    }

    /**
     * The caret's offset in the mark's text, between its delimiters, or
     * undefined when the caret is not inside the mark.
     */
    private caretInMark(): number | undefined {
        const pos = this.input.selectionStart ?? 0;
        const open = this.delimiters.open.length;
        if (pos < open || pos >= this.markEnd) return undefined;
        return pos - open;
    }

    /** Caret target just past the marking (one space accounted for). */
    protected editedMarkStart(): number | null {
        return 0;
    }

    protected captureCaretTarget(): number {
        if (this.picker && usesPhoneMarkingActions(this.input))
            return this.markEnd;
        return this.markEnd + (this.input.value[this.markEnd] === ' ' ? 1 : 0);
    }

    /** Place the caret just past the marking after a host-level Escape close. */
    protected restoreCaretAfterEscape(target: number | null): void {
        const afterMark = target ?? this.markEnd;
        this.input.setSelectionRange(afterMark, afterMark);
    }

    protected afterClose(): void {
        void this.syncFromInput();
    }

    /** Reset mark-position state after an Escape cancel restored the value. */
    protected afterCancel(_valueRestored: boolean): void {
        this.updateMarkEnd();
        this.renderDisplay();
    }

    private onSelectionChange(): void {
        if (!this.hasFocus || this._inSelectionChange) return;
        this._inSelectionChange = true;
        try {
            this.renderDisplay();
            const cursorPos = this.input.selectionStart ?? 0;
            // A real selection (Ctrl+A, Shift+Home, mouse drag) must survive:
            // collapsing it to open the picker would make select-and-copy
            // impossible (the textarea variant has the same guard).
            const hasSelection =
                this.input.selectionStart !== this.input.selectionEnd;
            const closeCooldown = performance.now() - this._lastCloseTime < 200;
            // If the cursor drifts into the marking region (0..markEnd), push it
            // to the end of the mark and open the picker, same logic as MTA's
            // auto-open when cursor enters a segment.
            // A held press leaves the move to its release (the mouseup
            // handler), which opens the mark with its list.
            if (
                !hasSelection &&
                !this.pressing &&
                !usesPhoneMarkingActions(this.input) &&
                this.markEnd > 0 &&
                cursorPos < this.markEnd &&
                !this.picker &&
                !closeCooldown
            ) {
                const afterMark =
                    this.markEnd +
                    (this.input.value[this.markEnd] === ' ' ? 1 : 0);
                this.input.setSelectionRange(afterMark, afterMark);
                void this.openPicker({ openList: false });
            }
        } finally {
            this._inSelectionChange = false;
        }
    }

    protected override shareAgain(): void {
        if (this.valueNotShared) this.emitChange();
    }

    private emitChange(): void {
        this._publishedTaken = takenSignature(this.assertions);
        this.options.onChange?.(this.assertions, this.rendered);
        const detail = { rendered: this.rendered, assertions: this.assertions };
        this.nativeInput.dispatchEvent(
            new CustomEvent('ezclassify:change', { bubbles: true, detail }),
        );
        this.container.dispatchEvent(
            new CustomEvent('ezclassify:change', { bubbles: true, detail }),
        );
    }
}

/** A signature of the values in `assertions` taken from a whole. */
function takenSignature(assertions: readonly Assertion[]): string {
    return assertions
        .filter(takenFromWhole)
        .map((one) => `${one.categoryId}\u0000${one.conceptId}`)
        .sort()
        .join('\u0001');
}

/** Whether `text` holds a line break. */
function breaksLine(text: string): boolean {
    return /[\r\n]/.test(text);
}
