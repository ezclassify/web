/**
 * AccessHandbook Component
 *
 * Shows every rule in policy order, with its name and optional description.
 * Search matches those same fields. The overview leads with the policy's
 * overall marking when it carries one.
 *
 * When no access engine is bound to the Context, renders an empty-state message
 * instead of throwing.
 */

import type {
    AccessRuleDescription,
    AccessEngineAdapter,
    ReferenceSurfaceLabel,
} from '@ezclassify/types';
import {
    ReadOnlyComponentBase,
    type ComponentEngineSource,
    type ComponentOptions,
} from './component-base-readonly';
import {
    buildOverallMarking,
    buildSearchInput,
    announceMatchCount,
    resolveReferenceSurfaceOverride,
} from './browser-component-base';
import { t } from '../i18n';
import accessHandbookCss from './access-handbook.css?inline';

// ── Types ──────────────────────────────────────────────────────────────────

/**
 * Local `AccessEngine` instances expose a resolved `referenceSurfaceLabel`
 * getter (the access policy's own word for its Access Handbook) beyond what the
 * public `AccessEngineAdapter` contract declares, and remote adapters do not
 * carry it. Read it defensively rather than widening the shared interface for a
 * field only the local engine populates.
 */
type AccessEngineWithSurfaceLabel = AccessEngineAdapter & {
    referenceSurfaceLabel?: ReferenceSurfaceLabel;
};

/** Options specific to the AccessHandbook component. */
export interface AccessHandbookOptions extends ComponentOptions {
    /** If true, the rule list starts expanded (default: false). */
    expandAll?: boolean;
}

// ── Helpers ────────────────────────────────────────────────────────────────

/** Case-insensitive substring match over the user-visible fields of a rule. */
function matchesFilter(rule: AccessRuleDescription, lower: string): boolean {
    return (
        rule.name.toLowerCase().includes(lower) ||
        Boolean(rule.description?.toLowerCase().includes(lower))
    );
}

// ── Component ──────────────────────────────────────────────────────────────

const ACCESS_HANDBOOK_CSS: string = accessHandbookCss;
const ROOT_CLASS = 'ez-access-handbook';
let nextListId = 0;

/** Searchable reference for the rules in the loaded access policy. */
export class AccessHandbook extends ReadOnlyComponentBase {
    /**
     * Mount the component.
     *
     * Narrows the inherited signature to {@link AccessHandbookOptions} so a
     * caller can pass this component's own options without widening them to the
     * shared shape first.
     *
     * @param container - Element to render into
     * @param engineOrContext - Scheme adapter or composed context; resolved
     *   from the container when omitted
     * @param options - This component's options
     */
    override async init(
        container: HTMLDivElement,
        engineOrContext?: ComponentEngineSource | null,
        options?: AccessHandbookOptions,
    ): Promise<void> {
        await super.init(container, engineOrContext, options);
    }

    private rules: AccessRuleDescription[] = [];
    private body!: HTMLDivElement;
    private header!: HTMLButtonElement;
    private arrow!: HTMLSpanElement;
    private entries!: HTMLDivElement;
    private announcer!: HTMLElement;
    /** Set by {@link destroy}; guards the async panel build against a teardown. */
    private _destroyed = false;

    protected setup(): void {
        this.injectComponentStyles(ACCESS_HANDBOOK_CSS);

        // A remote Context's client always exposes access operations, so the
        // resolved composition decides whether a policy is attached.
        const accessEngine =
            this.context?.compositionPresence?.access === false
                ? null
                : (this.context?.access ?? null);

        if (!accessEngine) {
            const empty = document.createElement('div');
            empty.className = `${ROOT_CLASS}__empty`;
            empty.setAttribute('role', 'status');
            empty.textContent = 'No access policy loaded for this context.';
            this.container.appendChild(empty);
            return;
        }

        // The rule list and the policy's overall marking are all this panel
        // waits on, and either may be a promise: an in-process policy answers
        // immediately, a policy behind a runtime answers over the wire. Resolve
        // both, then build. A rejection gets its own visible state: an
        // authorization panel that renders as an empty region on a failed fetch
        // reads as "no rules apply", which is the opposite of the truth, and a
        // marked policy must not paint as if it carried no marking.
        void Promise.all([
            accessEngine.describeAllAccessRules(),
            accessEngine.describeAccessMarking(),
        ]).then(
            ([allRules, marking]) =>
                this.buildPanel(accessEngine, allRules, marking),
            (error: unknown) => this.buildUnavailable(error),
        );
    }

    /**
     * Paint the failure state for a rule list that never arrived. Worded and
     * classed apart from the two empty states on purpose: "this policy has no
     * rules" and "we could not read this policy" are different facts, and an
     * operator deciding whether they may handle a document needs to know which
     * one they are looking at.
     */
    private buildUnavailable(error: unknown): void {
        if (this._destroyed) return;

        console.error(
            '[AccessHandbook] could not load the access rule list:',
            error,
        );

        const failed = document.createElement('div');
        failed.className = `${ROOT_CLASS}__error`;
        failed.setAttribute('role', 'alert');
        failed.textContent =
            'Access policy unavailable. The rules could not be loaded, so this is not a complete list of what applies.';
        this.container.appendChild(failed);
    }

    /**
     * Build the panel once the rule list has resolved. Split out of
     * {@link setup} because the list arrives asynchronously against a remote
     * policy, and `setup` is synchronous by contract.
     */
    private buildPanel(
        accessEngine: AccessEngineAdapter,
        allRules: AccessRuleDescription[],
        policyMarking: string | undefined,
    ): void {
        // A remote policy can answer after the host has already torn the panel
        // down; building into a destroyed container would resurrect it.
        if (this._destroyed) return;

        if (allRules.length === 0) {
            // A policy with no rules is still a marked document.
            const marking = buildOverallMarking(
                `${ROOT_CLASS}__overview-marking`,
                policyMarking,
            );
            if (marking) this.container.appendChild(marking);

            const empty = document.createElement('div');
            empty.className = `${ROOT_CLASS}__empty`;
            empty.setAttribute('role', 'status');
            empty.textContent = 'This access policy defines no rules.';
            this.container.appendChild(empty);
            return;
        }

        this.rules = allRules;

        // Reference-surface noun: the access policy's own word for its
        // Access Handbook (e.g. "Front Desk Clearance Guide"), or `undefined`
        // when it declares none; see resolveReferenceSurfaceOverride's doc
        // comment for why that case leaves the hardcoded string below alone.
        const surfaceOverride = resolveReferenceSurfaceOverride(
            (accessEngine as AccessEngineWithSurfaceLabel)
                .referenceSurfaceLabel,
            'accessHandbook',
        );

        const root = document.createElement('div');
        root.className = ROOT_CLASS;
        root.setAttribute('role', 'region');
        root.setAttribute(
            'aria-label',
            surfaceOverride ? surfaceOverride.singular : 'Access handbook',
        );

        // Overview strip showing policy name + rule count
        const overview = this.buildOverview(
            accessEngine,
            allRules.length,
            policyMarking,
        );
        root.appendChild(overview);

        // Search
        const { wrap, announcer } = buildSearchInput({
            rootClass: ROOT_CLASS,
            placeholder: 'Search rules…',
            ariaLabel: surfaceOverride
                ? `Search ${surfaceOverride.singular} rules`
                : 'Search access rules',
            onInput: (q) => this.onSearch(q),
        });
        this.announcer = announcer;
        root.appendChild(wrap);

        // Body
        this.body = document.createElement('div');
        this.body.className = `${ROOT_CLASS}__body`;
        root.appendChild(this.body);

        this.container.appendChild(root);
        this.render();
    }

    destroy(): void {
        this.removeRuleErrors();
        this._destroyed = true;
        this.container.innerHTML = '';
    }

    protected render(): void {
        this.body.innerHTML = '';
        this.header = document.createElement('button');
        this.header.type = 'button';
        this.header.className = `${ROOT_CLASS}__group-header`;
        this.arrow = document.createElement('span');
        this.arrow.className = `${ROOT_CLASS}__group-arrow`;
        this.arrow.setAttribute('aria-hidden', 'true');

        const count = document.createElement('span');
        count.className = `${ROOT_CLASS}__group-count`;
        count.textContent = `(${this.rules.length})`;
        this.header.append(this.arrow, 'Access rules', count);
        this.header.addEventListener('click', () =>
            this.setExpanded(
                this.header.getAttribute('aria-expanded') !== 'true',
            ),
        );

        this.entries = document.createElement('div');
        this.entries.id = `${ROOT_CLASS}-rules-${++nextListId}`;
        this.header.setAttribute('aria-controls', this.entries.id);
        this.entries.className = `${ROOT_CLASS}__group-body`;
        for (const rule of this.rules) {
            this.entries.appendChild(this.renderEntry(rule));
        }
        this.setExpanded(
            Boolean((this.options as AccessHandbookOptions).expandAll),
        );
        this.body.append(this.header, this.entries);
    }

    private setExpanded(open: boolean): void {
        this.header.setAttribute('aria-expanded', String(open));
        this.arrow.textContent = open ? '▼' : '▶';
        this.entries.classList.toggle(
            `${ROOT_CLASS}__group-body--collapsed`,
            !open,
        );
    }

    private onSearch(query: string): void {
        const lower = query.toLowerCase();
        let totalVisible = 0;
        this.rules.forEach((rule, index) => {
            const visible = !lower || matchesFilter(rule, lower);
            this.entries.children[index].classList.toggle(
                `${ROOT_CLASS}__entry--hidden`,
                !visible,
            );
            if (visible) totalVisible++;
        });
        this.body.hidden = totalVisible === 0;
        if (lower && totalVisible) this.setExpanded(true);

        announceMatchCount(this.announcer, totalVisible, query, {
            singular: t('noun.rule.one'),
            plural: t('noun.rule.other'),
        });
    }

    private renderEntry(rule: AccessRuleDescription): HTMLElement {
        const el = document.createElement('div');
        el.className = `${ROOT_CLASS}__entry`;
        el.setAttribute('role', 'article');
        el.setAttribute('aria-label', rule.name);

        const nameEl = document.createElement('div');
        nameEl.className = `${ROOT_CLASS}__entry-name`;
        nameEl.textContent = rule.name;
        el.appendChild(nameEl);

        if (rule.description) {
            const description = document.createElement('div');
            description.className = `${ROOT_CLASS}__section-text`;
            description.textContent = rule.description;
            el.appendChild(description);
        }

        return el;
    }

    private buildOverview(
        accessEngine: AccessEngineAdapter,
        ruleCount: number,
        policyMarking: string | undefined,
    ): HTMLElement {
        const el = document.createElement('div');
        el.className = `${ROOT_CLASS}__overview`;

        const marking = buildOverallMarking(
            `${ROOT_CLASS}__overview-marking`,
            policyMarking,
        );
        if (marking) el.appendChild(marking);

        const name = document.createElement('div');
        name.className = `${ROOT_CLASS}__overview-name`;
        name.textContent = 'Access policy';
        el.appendChild(name);

        const meta = document.createElement('div');
        meta.className = `${ROOT_CLASS}__overview-meta`;
        const parts: string[] = [];
        if (accessEngine.schemeId)
            parts.push(`scheme: ${accessEngine.schemeId}`);
        parts.push(`${ruleCount} ${ruleCount === 1 ? 'rule' : 'rules'}`);
        meta.textContent = parts.join(' · ');
        el.appendChild(meta);

        return el;
    }
}
