import { markedPrompt, markedLabel } from '../concept-marking';
import { addTextClear } from './clear-button';
import { isNativeSingleSelect } from '../native-control-host';
import { bindTextToolsEdges } from './text-caret-edge';
/**
 * Single-Select Component
 *
 * Two rendering modes, controlled by the `data-ezclassify-select-mode`
 * attribute:
 *
 * - **dropdown** (default): a conventional native `<select>` populated with
 *   scheme concepts. Concepts that require a value reveal a normal companion
 *   field below the select.
 * - **cards** (opt-in): a compact radio selector. Choices stay label-first, while
 *   one shared detail panel explains the selected choice (or the choice being
 *   hovered/focused). This keeps policy help available without repeating
 *   paragraphs inside every option. Arrows move focus through the physical
 *   layout; Enter or Space selects the focused radio.
 *
 * Works with single-category schemes or schemes where the primary category has
 * `single: true`.
 */

import { conceptHintHeading } from './concept-hint';
import { ChoiceAvailability, choiceOrigins } from './choice-options';
import { t } from '../i18n';
import { ComponentBase } from './component-base';
import { createAnnouncer, announce } from './component-utils';
import { resolveMarkingColor } from '../color-resolver';
import type {
    Assertion,
    ConceptTextInput,
    ConceptSuggestion,
    ValidationError,
    Fix,
    Warning,
} from '@ezclassify/types';
import { categoryById, conceptById } from '../scheme-lookup';
import {
    applyTextInputAttributes,
    capturedValueProblem,
    statedCapture,
} from './text-input-attributes';
import { focusGridNeighbor, type FocusGridArrow } from './focus-grid';
import singleSelectCss from './single-select.css?inline';
import { mirrorHostFrame } from './field-chrome';
import { getMountHost } from '../mount-host-registry';
import {
    fieldScopeOf,
    writtenConcept,
    type WritingField,
} from '../written-concept';
import { viewOutputOf } from '../format-resolver';
import { attachOptionHint } from './option-hint';
import { removeAssertionCascade } from './assertion-removal';

const SINGLE_SELECT_CSS: string = singleSelectCss;

/** Compare complete assertion state; any field a host changes is an edit. */
function sameAssertionState(left: unknown, right: unknown): boolean {
    if (Object.is(left, right)) return true;
    if (
        !left ||
        !right ||
        typeof left !== 'object' ||
        typeof right !== 'object'
    )
        return false;
    if (Object.getPrototypeOf(left) !== Object.getPrototypeOf(right))
        return false;
    if (
        !Array.isArray(left) &&
        Object.getPrototypeOf(left) !== Object.prototype
    )
        return false;
    if (
        Array.isArray(left) &&
        Array.isArray(right) &&
        left.length !== right.length
    )
        return false;
    const leftFields = left as Record<string, unknown>;
    const rightFields = right as Record<string, unknown>;
    const keys = Object.keys(leftFields);
    return (
        keys.length === Object.keys(rightFields).length &&
        keys.every(
            (key) =>
                Object.hasOwn(rightFields, key) &&
                sameAssertionState(leftFields[key], rightFields[key]),
        )
    );
}

/**
 * Native select (or opt-in card group) for choosing exactly one concept from a
 * single-select category.
 */
export class SingleSelect extends ComponentBase {
    protected override clearButtonMount(): HTMLElement | null {
        return this.suiteChrome?.element ?? null;
    }
    /** Stops the field frame following the host input's look. */
    private stopHostFrame: () => void = () => {};
    private preview!: HTMLDivElement;
    private cardsContainer!: HTMLDivElement;
    private detailPanel!: HTMLDivElement;
    /** Cards mode only; a native select announces its own value. */
    private announcer?: HTMLDivElement;
    private focusIndex = -1;
    private previewConceptId: string | null = null;
    /** Dropdown is the ordinary default; cards are an explicit host choice. */
    private isDropdownMode = true;
    /** The native <select> element used in dropdown mode. */
    private dropdownEl: HTMLSelectElement | null = null;
    private disabledByInference = false;
    private releaseNativeDropdown: (() => void) | null = null;
    private dropdownPlaceholder = '';
    private nativeDefaultValue = '';
    /** Companion field region for concepts that require an entered value. */
    private dropdownSupplement: HTMLDivElement | null = null;
    /**
     * An incomplete text choice stays in the control until it is a valid engine
     * fact.
     */
    private pendingText: { conceptId: string; value: string } | null = null;
    /** The current supplemental draft's canonical errors, never accepted facts. */
    private pendingTextErrors: readonly ValidationError[] = [];
    /** Native editor validation stays attached to the same live input node. */
    private readonly textValidators = new WeakMap<
        HTMLInputElement,
        () => boolean
    >();
    /** The primary category used for selection */
    private primaryCategory!: {
        id: string;
        label: string;
        single: boolean;
        required: boolean;
    };
    /** Full concept list for this category (never filtered) */
    private cardConcepts: Array<{
        conceptId: string;
        categoryId: string;
        name: string;
        description: string;
        textInput?: ConceptTextInput;
    }> = [];
    /**
     * Concept IDs currently allowed by the store's facet subscription. null =
     * show all.
     */
    private readonly availability = new ChoiceAvailability((id) =>
        conceptById(this.scheme.concepts, id),
    );
    /**
     * Per-instance salt for aria-labelledby IDs. Without this, every
     * SingleSelect on the same page produces `select-card-label-0`,
     * `select-card-label-1`, etc., which collide when two instances render
     * simultaneously, a WCAG ID uniqueness violation. The salt is stable across
     * re-renders so aria-labelledby references stay valid after each
     * renderCards() call.
     */
    private _labelIdPrefix = Math.random().toString(36).slice(2, 8);

    protected override hasClearValue(): boolean {
        if (
            this.primaryCategory &&
            this.inferredConceptId() &&
            !this.selectedConceptId()
        )
            return false;
        return super.hasClearValue() || this.pendingText !== null;
    }

    private stopTextToolsEdges: (() => void) | null = null;

    /**
     * Name choices in their category's role output without changing query
     * formats.
     */
    protected override writingField(): WritingField {
        const field = super.writingField();
        if (this.options.formatId !== undefined || !this.primaryCategory)
            return field;
        const category = categoryById(
            this.scheme.categories,
            this.primaryCategory.id,
        );
        if (!category) return field;
        const scope = fieldScopeOf(category, field, this.schemeMeta);
        return {
            ...field,
            formatId: viewOutputOf(
                this.schemeMeta,
                scope === undefined ? [] : [scope],
                field.part,
            ),
        };
    }

    protected setup(): void {
        this.retryShareOnLeave();
        // Identify the primary category: explicit categoryId > first matching single-select category
        const singleCategory = this.resolveCategory(
            this.options.categoryId,
            this.options.scope,
            this.options.scopes,
        );
        if (!singleCategory) {
            // A select with nothing to offer renders nothing, so say why
            // rather than leave an empty spot on the page.
            const listed = this.options.scopes?.length
                ? this.options.scopes
                : this.options.scope
                  ? [this.options.scope]
                  : [];
            console.warn(
                listed.length > 0
                    ? `[ezclassify] SingleSelect: the scheme has no category in data-ezclassify-scope "${listed.join(' ')}", so the select shows nothing.`
                    : '[ezclassify] SingleSelect: the scheme has no category to select in, so the select shows nothing.',
            );
            return;
        }
        this.primaryCategory = {
            ...singleCategory,
            single: singleCategory.single === true,
            required: singleCategory.required === true,
        };

        // Build concept list, shared by both modes
        const categoryConcepts = this.scheme.concepts
            .filter((c) => c.categories.includes(singleCategory.id))
            .sort((a, b) => a.position - b.position);

        const writing = this.conceptWriting()!;
        this.cardConcepts = categoryConcepts.map((c) => ({
            conceptId: c.id,
            categoryId: singleCategory.id,
            name: writtenConcept(writing, {
                categoryId: singleCategory.id,
                conceptId: c.id,
            }),
            description: markedLabel(c, c.definition ?? c.name),
            textInput: markedPrompt(c),
        }));

        // Inject styles (shared: dropdown rules live in the same sheet)
        this.injectComponentStyles(SINGLE_SELECT_CSS);

        this.stopTextToolsEdges = bindTextToolsEdges(
            this.container,
            () =>
                this.container.querySelector<HTMLInputElement>(
                    '.select-card-text-field',
                ),
            () =>
                this.suiteChrome?.status.querySelector<HTMLElement>(
                    '.ez-status-mark',
                ) ?? null,
        );

        // Check rendering mode
        const mode = (this.options as unknown as Record<string, unknown>)[
            'mode'
        ] as string | undefined;
        if (mode !== 'cards') {
            this.setupDropdown();
            return;
        }

        this.isDropdownMode = false;
        // Cards mode (explicit opt-in)

        // Preview bar
        this.preview = this.createPreviewBar();

        // Cards container, in the suite's field frame with the chrome beside
        // it.
        const frame = document.createElement('div');
        frame.className = 'select-cards-frame';
        this.applySuiteFrame(frame);
        this.cardsContainer = document.createElement('div');
        this.cardsContainer.className = 'select-cards';
        this.cardsContainer.setAttribute('role', 'radiogroup');
        this.cardsContainer.tabIndex = -1;
        this.cardsContainer.setAttribute(
            'aria-label',
            `Select ${singleCategory.label ?? 'option'}`,
        );
        frame.appendChild(this.cardsContainer);
        this.container.appendChild(frame);
        this.mountSuiteChrome(frame);

        // One stable explanation region replaces repeated prose in every
        // option. Its value follows hover/focus, then returns to the selection.
        this.detailPanel = document.createElement('div');
        this.detailPanel.className = 'select-detail';
        this.detailPanel.id = `select-detail-${this._labelIdPrefix}`;
        this.detailPanel.setAttribute('aria-live', 'polite');
        this.container.appendChild(this.detailPanel);

        // Announcer
        this.announcer = createAnnouncer();
        this.container.appendChild(this.announcer);

        // Set initial focus index based on current assertions
        const selectedId = this.assertions.find(
            (a) => a.categoryId === this.primaryCategory.id,
        )?.conceptId;
        if (selectedId) {
            this.focusIndex = this.cardConcepts.findIndex(
                (c) => c.conceptId === selectedId,
            );
        }

        this.render();
    }

    /** Build the compact dropdown UI (mode="dropdown"). */
    private setupDropdown(): void {
        const host = getMountHost(this.container);
        const native = isNativeSingleSelect(host) ? host : null;
        const select =
            native ?? this.container.ownerDocument.createElement('select');
        const styleClass = native
            ? 'select-dropdown-native'
            : 'select-dropdown';
        const hadClass = select.classList.contains(styleClass);
        const hadClassAttribute = select.hasAttribute('class');
        const addedLabel =
            !select.labels?.length &&
            !select.hasAttribute('aria-label') &&
            !select.hasAttribute('aria-labelledby');
        const originalOptions = Array.from(select.childNodes);
        const originalSelectedIndex = select.selectedIndex;
        const authoredValue = select.value;
        const bound =
            native?.hasAttribute('data-ezclassify-facet-of') ||
            native?.hasAttribute('data-ezclassify-bound-to');
        if (native && !bound) {
            this.nativeDefaultValue =
                Array.from(select.options).find(
                    (option) => option.defaultSelected,
                )?.value ??
                select.options[0]?.value ??
                '';
        }
        const originalParent = select.parentNode;
        this.dropdownPlaceholder =
            select.options[0]?.value === '' && select.options[0].text
                ? select.options[0].text
                : `Select ${this.primaryCategory.label ?? 'tier'}…`;
        select.classList.add(styleClass);
        if (addedLabel)
            select.setAttribute(
                'aria-label',
                `Select ${this.primaryCategory.label ?? 'tier'}`,
            );

        const placeholder = select.ownerDocument.createElement('option');
        placeholder.value = '';
        placeholder.textContent = this.dropdownPlaceholder;
        select.replaceChildren(placeholder);

        const onChange = () => {
            const val = select.value;
            if (!val) {
                if (this.primaryCategory.required) this.renderDropdown();
                else this.deselectCurrent();
            } else {
                const entry = this.cardConcepts.find(
                    (concept) => concept.conceptId === val,
                );
                if (entry) this.selectEntry(entry);
            }
        };
        select.addEventListener('change', onChange);

        this.dropdownEl = select;
        // The select sits in the suite's field frame, which takes the host
        // input's own look when the select enhances one, with the chrome at
        // its trailing end.
        const field = document.createElement('div');
        field.className = 'select-dropdown-field';
        if (native) {
            field.classList.add('select-dropdown-field--native');
            this.styleNativeField(select);
            const form = select.form;
            const onReset = (event: Event) => {
                queueMicrotask(() => {
                    if (event.defaultPrevented || this._destroyed) return;
                    if (bound) this.renderDropdown();
                    else onChange();
                });
            };
            form?.addEventListener('reset', onReset);
            this.releaseNativeDropdown = () => {
                select.removeEventListener('change', onChange);
                form?.removeEventListener('reset', onReset);
                if (this.disabledByInference) select.disabled = false;
                if (!hadClass) select.classList.remove(styleClass);
                if (!hadClassAttribute && !select.className)
                    select.removeAttribute('class');
                if (addedLabel) select.removeAttribute('aria-label');
                select.replaceChildren(...originalOptions);
                select.selectedIndex = originalSelectedIndex;
                if (select.parentNode === field && this.container.parentNode) {
                    this.container.parentNode.insertBefore(
                        select,
                        this.container,
                    );
                } else if (
                    !select.isConnected &&
                    originalParent === this.container.parentNode
                ) {
                    this.container.remove();
                }
            };
        } else {
            this.applySuiteFrame(field);
        }
        field.appendChild(select);
        this.container.appendChild(field);
        this.mountSuiteChrome(field, 'overlay', undefined, select);
        this.stopHostFrame = mirrorHostFrame(
            field,
            host ?? this.enhancedInput,
            {
                container: this.container,
                styleInputs: this.options.styleInputs,
                explicitPalette: () => !!this.options.theme,
            },
        );
        this.dropdownSupplement = document.createElement('div');
        this.dropdownSupplement.className = 'select-dropdown-supplement';
        this.container.appendChild(this.dropdownSupplement);
        this.renderDropdown();
        if (
            native &&
            !bound &&
            !this.options.initialValue &&
            !this.selectedConceptId()
        ) {
            const initial = this.cardConcepts.find(
                (entry) =>
                    entry.conceptId === authoredValue && !entry.textInput,
            );
            if (initial) this.selectEntry(initial);
        }
    }

    /**
     * Concepts that may be displayed, after applying the allow-list from the
     * store.
     */
    private get _visibleConcepts() {
        return this.visibleChoices().map(({ concept }) => concept);
    }

    private visibleChoices() {
        const categoryId = this.primaryCategory.id;
        return this.availability
            .choices(
                categoryId,
                this.cardConcepts,
                (entry) => entry.conceptId,
                choiceOrigins(this.assertions, categoryId),
                { pending: this.pendingText?.conceptId },
            )
            .filter((choice) => !choice.blocked);
    }

    /** What each visible choice would also need, by concept id. */
    private visibleHints(): Map<string, string | undefined> {
        return new Map(
            this.visibleChoices().map(({ concept, hint }) => [
                concept.conceptId,
                hint,
            ]),
        );
    }

    /** Receive the Runtime's replacement choices for the category. */
    applyAllowableOptions(options: ConceptSuggestion[] | null): void {
        if (!this.primaryCategory) return;
        const focusedConceptId =
            this._visibleConcepts[this.focusIndex]?.conceptId;
        if (!this.availability.updateBaseline(options)) return;
        this.focusIndex = focusedConceptId
            ? this._visibleConcepts.findIndex(
                  (entry) => entry.conceptId === focusedConceptId,
              )
            : -1;
        this.render();
    }

    destroy(): void {
        this.stopTextToolsEdges?.();
        this.stopTextToolsEdges = null;
        this._destroyed = true;
        this.stopHostFrame();
        this.destroyClearButton();
        this.releaseNativeDropdown?.();
        this.releaseNativeDropdown = null;
        this.removeRuleErrors();
        this.pendingText = null;
        this.pendingTextErrors = [];
        this.dropdownEl = null;
        this.dropdownSupplement = null;
        this.container.innerHTML = '';
    }

    /** Reflect accepted host facts without replacing an unfinished text draft. */
    override setAssertions(assertions: Assertion[]): void {
        if (
            this.pendingText &&
            assertions.length === this.assertions.length &&
            assertions.every((assertion, index) =>
                sameAssertionState(this.assertions[index], assertion),
            )
        ) {
            // Only a complete state echo leaves the current read active. Any
            // other host edit invalidates it normally.
            this.assertions = [...assertions];
            this.render();
            return;
        }
        this.pendingText = null;
        this.pendingTextErrors = [];
        super.setAssertions(assertions);
    }

    /** Retain the canonical report for the supplemental input's own draft. */
    override updateValidationErrors(
        errors: ValidationError[],
        proposedFixes: readonly Fix[] = [],
        warnings: readonly Warning[] = [],
    ): void {
        this.pendingTextErrors = this.pendingText ? [...errors] : [];
        super.updateValidationErrors(errors, proposedFixes, warnings);
    }

    override async setValue(value: string): Promise<void> {
        this.pendingText = null;
        this.pendingTextErrors = [];
        await super.setValue(value);
    }

    protected render(): void {
        if (this.isDropdownMode) {
            this.renderDropdown();
            return;
        }
        this.preview.textContent = this.getRendered();
        this.renderCards();
    }

    protected override onAssertionsChanged(): void {
        if (!this.primaryCategory) {
            super.onAssertionsChanged();
            return;
        }
        const selected = this.assertions.find(
            (assertion) => assertion.categoryId === this.primaryCategory.id,
        );
        if (
            this.pendingText &&
            selected?.conceptId === this.pendingText.conceptId &&
            selected.value === this.pendingText.value
        ) {
            this.pendingText = null;
            this.pendingTextErrors = [];
        }
        super.onAssertionsChanged();
    }

    private inferredConceptId(): string | undefined {
        const origins = choiceOrigins(this.assertions, this.primaryCategory.id);
        return [...origins].find(([, origin]) => origin === 'inferred')?.[0];
    }

    /** A value derived by the scheme is editable only if also offered. */
    private inferredOnly(conceptId: string): boolean {
        return (
            !this.availability.canChoose(this.primaryCategory.id, conceptId) &&
            this.inferredConceptId() === conceptId
        );
    }

    private selectedConceptId(): string | undefined {
        const origins = choiceOrigins(this.assertions, this.primaryCategory.id);
        return (
            this.pendingText?.conceptId ??
            [...origins].find(([, origin]) => origin === 'stated')?.[0]
        );
    }

    private selectEntry(entry: (typeof this.cardConcepts)[number]): void {
        if (!entry.textInput) {
            this.pendingText = null;
            this.pendingTextErrors = [];
            this.addAssertion(entry.conceptId, this.primaryCategory.id);
            return;
        }
        const selected = this.assertions.find(
            (assertion) => assertion.categoryId === this.primaryCategory.id,
        );
        if (selected?.conceptId === entry.conceptId) {
            if (this.inferredConceptId() === entry.conceptId && selected.value)
                this.addAssertion(
                    entry.conceptId,
                    this.primaryCategory.id,
                    selected.value,
                );
            else this.render();
            return;
        }
        this.pendingTextErrors = [];
        this.pendingText = { conceptId: entry.conceptId, value: '' };
        if (selected) {
            // Another choice is taking its place, so a value attached to the
            // old one in another category stays.
            this.beginUserEdit();
            this.reprocessEdit(
                removeAssertionCascade(
                    this.assertions,
                    selected.conceptId,
                    selected.categoryId,
                    this.scheme,
                    this.schemeMeta,
                ),
            );
        } else this.render();
    }

    /**
     * Rebuild dropdown options from the current visible (allowed) concept list
     * and sync selected value.
     */
    private renderDropdown(): void {
        if (!this.dropdownEl) return;
        const explicit = this.selectedConceptId();
        const inferredId = explicit ? undefined : this.inferredConceptId();
        const inferred = this.cardConcepts.find(
            (entry) => entry.conceptId === inferredId,
        );
        const visible = this.visibleChoices()
            .filter((choice) => !choice.readOnly)
            .map(({ concept }) => concept);
        const hints = this.visibleHints();
        const existingValues = Array.from(this.dropdownEl.options)
            .slice(1)
            .map((option) => option.value);
        const existingHints = Array.from(this.dropdownEl.options)
            .slice(1)
            .map((option) => option.dataset.hint);
        const needsRebuild =
            existingValues.length !== visible.length ||
            existingValues.some(
                (value, index) =>
                    value !== visible[index].conceptId ||
                    existingHints[index] !== hints.get(value),
            );
        if (needsRebuild) {
            this.dropdownEl.innerHTML = '';
            const placeholder = document.createElement('option');
            placeholder.value = '';
            this.dropdownEl.appendChild(placeholder);
            for (const c of visible) {
                const opt = document.createElement('option');
                opt.value = c.conceptId;
                opt.defaultSelected = c.conceptId === this.nativeDefaultValue;
                opt.textContent = c.name;
                // A native option has no room for a note: what it would also
                // need rides in its title and accessible description.
                const hint = hints.get(c.conceptId);
                if (hint) opt.dataset.hint = hint;
                this.attachConceptTitle(
                    opt,
                    c.conceptId,
                    this.primaryCategory.id,
                    hint,
                );
                this.dropdownEl.appendChild(opt);
            }
        }
        this.dropdownEl.options[0].textContent = inferred
            ? inferred.name + t('aria.inferredSuffix')
            : this.dropdownPlaceholder;
        // An inferred value uses the placeholder so choosing its real native
        // option is an observable change and can state it explicitly.
        this.dropdownEl.value = explicit ?? '';
        // Leave a host's own disabled state in place when choices return.
        const fixed = !!inferred && visible.length === 0;
        this.dropdownEl.parentElement?.classList.toggle(
            'select-dropdown-field--derived',
            fixed,
        );
        if (fixed && !this.dropdownEl.disabled) {
            this.disabledByInference = true;
            this.dropdownEl.disabled = true;
        } else if (!fixed && this.disabledByInference) {
            this.dropdownEl.disabled = false;
            this.disabledByInference = false;
        }

        const entry =
            visible.find((concept) => concept.conceptId === explicit) ??
            inferred;
        if (entry?.textInput && this.dropdownSupplement) {
            this.appendTextInput(entry, this.dropdownSupplement, true);
        } else this.dropdownSupplement?.replaceChildren();
    }

    private renderCards(): void {
        const active = document.activeElement;
        const groupFocused = active === this.cardsContainer;
        const focused =
            active instanceof HTMLElement &&
            this.cardsContainer.contains(active)
                ? active.closest<HTMLElement>('.select-card')
                : null;
        const previousIndex = Number(focused?.dataset.index ?? -1);
        if (focused) {
            const index = this._visibleConcepts.findIndex(
                (entry) => entry.conceptId === focused.dataset.conceptId,
            );
            this.focusIndex =
                index >= 0
                    ? index
                    : Math.min(previousIndex, this._visibleConcepts.length - 1);
        }
        this.cardsContainer.innerHTML = '';

        const selectedConceptId = this.selectedConceptId();
        const inferredConceptId = this.inferredConceptId();
        const categoryColor = this.getCategoryColor(this.primaryCategory.id);
        const visible = this._visibleConcepts;
        const hints = this.visibleHints();

        visible.forEach((entry, i) => {
            const isSelected = entry.conceptId === selectedConceptId;
            const isInferred = entry.conceptId === inferredConceptId;
            const isFocused = i === this.focusIndex;

            const card = document.createElement('div');
            card.className = 'select-card';
            card.toggleAttribute('data-inferred', isInferred);
            card.setAttribute('role', 'radio');
            if (isInferred && this.inferredOnly(entry.conceptId))
                card.setAttribute('aria-disabled', 'true');
            card.setAttribute('aria-checked', isSelected ? 'true' : 'false');
            // Roving tabindex: follow the explicit focus position when set; otherwise
            // land on the selected card so a keyboard user tabs directly to their
            // current value. Fall back to card 0 when nothing is selected yet.
            const isDefaultTabStop =
                this.focusIndex === -1 &&
                (selectedConceptId
                    ? entry.conceptId === selectedConceptId
                    : i === 0);
            card.tabIndex = isFocused || isDefaultTabStop ? 0 : -1;
            card.dataset.index = String(i);
            card.dataset.conceptId = entry.conceptId;
            const labelId = `select-card-label-${this._labelIdPrefix}-${i}`;

            // The host owns presentation, so its per-concept override precedes
            // the portable scheme default.
            const concept = conceptById(this.scheme.concepts, entry.conceptId);
            const authority = resolveMarkingColor(
                { colorFrom: this.colorFrom },
                [
                    {
                        conceptId: entry.conceptId,
                        categoryId: entry.categoryId,
                        color: concept?.color,
                    },
                ],
                this.scheme,
            );
            const colors:
                | { background: string; text: string; border?: string }
                | undefined =
                this.options.colorMap?.[entry.conceptId] ?? authority;
            if (colors) {
                card.dataset.color = '';
                card.style.setProperty('--card-bg', colors.background);
                card.style.setProperty('--card-text', colors.text);
                if (colors.border) {
                    card.style.setProperty('--card-border', colors.border);
                }
            }

            // Color indicator
            const indicator = document.createElement('div');
            indicator.className = 'select-card-indicator';
            if (isSelected) {
                indicator.style.setProperty(
                    '--ez-indicator-bg',
                    colors?.border ??
                        colors?.background ??
                        `var(--ez-color-primary, var(--_ez-default-color-primary, ${categoryColor}))`,
                );
                indicator.classList.add('select-card-indicator--active');
            }
            card.appendChild(indicator);

            // Content
            const content = document.createElement('div');
            content.className = 'select-card-content';

            const label = document.createElement('div');
            label.className = 'select-card-label';
            label.id = labelId;
            label.textContent = isInferred
                ? entry.name + t('aria.inferredSuffix')
                : entry.name;
            content.appendChild(label);

            // Keep a per-option accessible description while rendering the
            // prose only once in the shared detail panel.
            const descText = this.getShortDescription(entry);
            const descId = `select-card-desc-${this._labelIdPrefix}-${i}`;
            if (descText) {
                const desc = document.createElement('div');
                desc.className = 'select-card-sr-desc';
                desc.id = descId;
                desc.textContent = descText;
                content.appendChild(desc);
                card.setAttribute('aria-labelledby', labelId);
                card.setAttribute('aria-describedby', descId);
            } else {
                card.setAttribute('aria-labelledby', labelId);
            }

            card.appendChild(content);

            // Checkmark
            const check = document.createElement('div');
            check.className = 'select-card-check';
            check.setAttribute('aria-hidden', 'true');
            check.textContent = '\u2713';
            card.appendChild(check);
            const hint = hints.get(entry.conceptId);
            if (hint)
                attachOptionHint({
                    target: card,
                    hint,
                    cue: label,
                    root: this.options.root,
                    visible: this.shouldShowTooltip(),
                });

            // Events
            card.addEventListener('click', () => this.selectCard(i));
            card.addEventListener('keydown', (e) => this.onCardKeydown(e, i));
            card.addEventListener('mouseenter', () => {
                if (isSelected) return;
                this.previewConceptId = entry.conceptId;
                this.renderDetail();
            });
            card.addEventListener('mouseleave', () => {
                if (this.previewConceptId !== entry.conceptId) return;
                this.previewConceptId = null;
                this.renderDetail();
            });
            card.addEventListener('focus', () => {
                if (isSelected) return;
                this.previewConceptId = entry.conceptId;
                this.renderDetail();
            });
            card.addEventListener('blur', () => {
                if (this.previewConceptId !== entry.conceptId) return;
                this.previewConceptId = null;
                this.renderDetail();
            });

            this.cardsContainer.appendChild(card);
        });

        this.renderDetail();
        if (focused) {
            if (this.focusIndex >= 0) this.focusCard(this.focusIndex);
            else this.cardsContainer.focus();
        } else if (groupFocused) {
            const target = this.cardsContainer.querySelector<HTMLElement>(
                '.select-card[tabindex="0"]',
            );
            if (target) this.focusCard(Number(target.dataset.index));
        }
    }

    /** Render the selected choice's help, temporarily overridden by hover/focus. */
    private renderDetail(): void {
        const selectedConceptId = this.selectedConceptId();
        const currentConceptId = selectedConceptId ?? this.inferredConceptId();
        const currentInput = this.detailPanel.querySelector<HTMLInputElement>(
            '.select-card-text-field',
        );
        const editing = currentInput === document.activeElement;
        const detailConceptId = editing
            ? currentConceptId
            : (this.previewConceptId ?? currentConceptId);
        const entry = this._visibleConcepts.find(
            (concept) => concept.conceptId === detailConceptId,
        );
        const retained =
            entry?.textInput &&
            entry.conceptId === currentConceptId &&
            currentInput?.dataset.conceptId === entry.conceptId
                ? currentInput.closest<HTMLElement>('.select-card-text-input')
                : null;
        for (const node of [...this.detailPanel.childNodes])
            if (node !== retained) node.remove();
        const append = (node: Node) =>
            this.detailPanel.insertBefore(node, retained);

        if (!entry) {
            const prompt = document.createElement('div');
            prompt.className = 'select-detail-prompt';
            prompt.textContent = `Select ${this.primaryCategory.label ?? 'an option'} to see its details.`;
            append(prompt);
            this.detailPanel.dataset.state = 'empty';
            return;
        }

        this.detailPanel.dataset.state =
            entry.conceptId === selectedConceptId ? 'selected' : 'preview';

        const heading = document.createElement('div');
        heading.className = 'select-detail-heading';
        heading.textContent = conceptHintHeading(
            this.primaryCategory.label ?? '',
            entry.name,
        );
        append(heading);

        const description = this.getShortDescription(entry);
        if (description) {
            const body = document.createElement('div');
            body.className = 'select-detail-description';
            body.textContent = description;
            append(body);
        }

        // A text value belongs to the selected choice, including its local
        // draft, not a transient hover preview.
        if (entry.textInput && entry.conceptId === currentConceptId) {
            this.appendTextInput(entry, this.detailPanel);
        }
    }

    private appendTextInput(
        entry: (typeof this.cardConcepts)[number],
        target: HTMLElement,
        showLabel = false,
    ): void {
        if (!entry.textInput) return;
        const matchesEntry = (assertion: Assertion) =>
            assertion.conceptId === entry.conceptId &&
            assertion.categoryId === entry.categoryId;
        const existing = target.querySelector<HTMLInputElement>(
            '.select-card-text-field',
        );
        const readOnly =
            this.inferredOnly(entry.conceptId) ||
            !!this.enhancedInput?.matches(':disabled, [readonly]');
        if (existing?.dataset.conceptId === entry.conceptId) {
            existing.readOnly = readOnly;
            const value =
                this.pendingText?.conceptId === entry.conceptId
                    ? this.pendingText.value
                    : (this.assertions.find(matchesEntry)?.value ?? '');
            if (existing.value !== value) existing.value = value;
            this.textValidators.get(existing)?.();
            return;
        }
        target.querySelector('.select-card-text-input')?.remove();
        const inputWrap = document.createElement('div');
        inputWrap.className = 'select-card-text-input';

        const inputId = `select-text-${this._labelIdPrefix}`;
        if (showLabel) {
            const label = document.createElement('label');
            label.className = 'select-card-text-label';
            label.htmlFor = inputId;
            label.textContent = entry.textInput.label ?? entry.name;
            inputWrap.appendChild(label);
        }

        const textField = document.createElement('input');
        textField.type = 'text';
        textField.id = inputId;
        textField.className = 'select-card-text-field';
        textField.dataset.conceptId = entry.conceptId;
        textField.placeholder = entry.textInput.placeholder ?? '';
        textField.setAttribute(
            'aria-label',
            entry.textInput.label ?? entry.name,
        );
        applyTextInputAttributes(textField, entry.textInput);

        const existingAssertion = this.assertions.find(matchesEntry);
        if (this.pendingText?.conceptId === entry.conceptId)
            textField.value = this.pendingText.value;
        else if (existingAssertion?.value)
            textField.value = existingAssertion.value;

        const errorEl = document.createElement('div');
        errorEl.className = 'select-card-text-error';
        errorEl.setAttribute('role', 'alert');
        errorEl.id = `${inputId}-error`;
        textField.setAttribute('aria-describedby', errorEl.id);

        const isRequired = entry.textInput.required !== false;
        const formEl = this.container.closest('[data-ezclassify-mount]')
            ?.previousElementSibling as
            HTMLSelectElement | HTMLInputElement | null;

        const validateField = () => {
            const error = capturedValueProblem(
                textField,
                entry.textInput!,
                isRequired,
            );
            // Parent marking reports stay on the parent. A facet's unfinished
            // input has its own canonical reading, which cannot be published.
            const draftErrors =
                this.pendingText?.conceptId === entry.conceptId
                    ? this.pendingTextErrors
                    : [];
            const canonicalError = draftErrors
                .map((item) => item.message)
                .join('\n');
            const message =
                this.options.facetOf && canonicalError ? canonicalError : error;
            textField.classList.toggle(
                'select-card-text-field--invalid',
                Boolean(message || canonicalError),
            );
            if (message || canonicalError) {
                textField.setAttribute('aria-invalid', 'true');
            } else {
                textField.removeAttribute('aria-invalid');
            }
            errorEl.textContent = message;
            errorEl.classList.toggle(
                'select-card-text-error--visible',
                Boolean(message),
            );
            if (
                formEl &&
                'setCustomValidity' in formEl &&
                typeof formEl.setCustomValidity === 'function'
            ) {
                formEl.setCustomValidity(message || canonicalError);
            }
            return !error;
        };

        this.textValidators.set(textField, validateField);
        textField.addEventListener('input', () => {
            this.pendingTextErrors = [];
            this.pendingText = {
                conceptId: entry.conceptId,
                value: textField.value,
            };
            const valid = validateField();
            const assertion = this.assertions.find(matchesEntry);
            if (valid) {
                if (assertion) {
                    const edited = statedCapture(assertion, textField.value);
                    this.beginUserEdit();
                    this.assertions = this.assertions.map((current) =>
                        current === assertion ? edited : current,
                    );
                    this.reprocess();
                } else {
                    this.addAssertion(
                        entry.conceptId,
                        this.primaryCategory.id,
                        textField.value,
                    );
                }
            } else if (assertion) {
                this.removeAssertion(assertion.conceptId, assertion.categoryId);
            }
        });
        textField.addEventListener('blur', validateField);
        textField.readOnly = readOnly;
        inputWrap.append(textField, errorEl);
        addTextClear(textField);
        if (
            existingAssertion?.value ||
            this.pendingText?.conceptId === entry.conceptId
        )
            validateField();
        target.appendChild(inputWrap);
    }

    /** Extract a short user-facing description for a concept */
    private getShortDescription(entry: {
        conceptId: string;
        description: string;
    }): string {
        // Delegate to base class for standard description resolution
        const baseDesc = this.getConceptDescription(entry.conceptId);
        if (baseDesc) return baseDesc;

        // Check label presets for a matching description (SingleSelect-specific)
        const concept = conceptById(this.scheme.concepts, entry.conceptId);
        const defaultView = concept?.views['default'] ?? '';
        const match = this.scheme.labelPresets.find(
            (p) =>
                p.id === entry.conceptId.toLowerCase().replace(/_/g, '-') ||
                p.label === defaultView,
        );
        if (match?.description) return match.description;

        return '';
    }

    /** Change only the roving focus; arrows do not choose a radio value. */
    private focusCard(index: number): void {
        const cards = [
            ...this.cardsContainer.querySelectorAll<HTMLElement>(
                '.select-card',
            ),
        ];
        const target = cards[index];
        if (!target) return;
        this.focusIndex = index;
        cards.forEach((card) => (card.tabIndex = card === target ? 0 : -1));
        target.focus();
    }

    private selectCard(index: number): void {
        const entry = this._visibleConcepts[index];
        if (
            !entry ||
            this._destroyed ||
            this.inferredOnly(entry.conceptId) ||
            this.enhancedInput?.matches(':disabled, [readonly]')
        )
            return;
        this.focusIndex = index;
        if (this.selectedConceptId() !== entry.conceptId) {
            this.selectEntry(entry);
            if (this.announcer)
                announce(this.announcer, `Selected ${entry.name}`);
        } else this.shareAgain();
        // Repeated activation of a selected radio keeps both value and focus.
        this.focusCard(index);
    }

    private deselectCurrent(): void {
        if (this.primaryCategory.required) return; // Cannot deselect if category is required

        this.pendingText = null;
        this.pendingTextErrors = [];
        const current = this.assertions.find(
            (a) => a.categoryId === this.primaryCategory.id,
        );
        if (current) {
            this.removeAssertion(current.conceptId, current.categoryId);
            if (this.announcer) announce(this.announcer, 'Selection cleared');
        } else this.render();
    }

    private onCardKeydown(e: KeyboardEvent, currentIndex: number): void {
        if (
            e.target !== e.currentTarget ||
            e.defaultPrevented ||
            e.altKey ||
            e.ctrlKey ||
            e.metaKey ||
            e.shiftKey ||
            e.isComposing ||
            e.keyCode === 229
        )
            return;
        const cards = [
            ...this.cardsContainer.querySelectorAll<HTMLElement>(
                '.select-card',
            ),
        ];
        let handled = true;
        switch (e.key) {
            case 'ArrowDown':
            case 'ArrowRight':
            case 'ArrowUp':
            case 'ArrowLeft': {
                const target = focusGridNeighbor(
                    cards,
                    cards[currentIndex],
                    e.key as FocusGridArrow,
                );
                if (target) this.focusCard(cards.indexOf(target));
                break;
            }
            case 'Enter':
            case ' ':
            case 'Spacebar':
                this.selectCard(currentIndex);
                break;
            case 'Escape':
                this.deselectCurrent();
                break;
            case 'Home':
                this.focusCard(0);
                break;
            case 'End':
                this.focusCard(cards.length - 1);
                break;
            default:
                handled = false;
        }
        if (handled) {
            e.preventDefault();
            e.stopPropagation();
        }
    }
}
