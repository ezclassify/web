/**
 * GuideFindings Component
 *
 * A decision aid for the guide matches in a document. It audits the text of an
 * element on the page against the Context's guides and shows each match as a
 * card: the guide, the rule's own words and the passage the match was found in.
 * The author answers whether the rule applies to that text. Both answers are
 * equal choices and neither is preselected.
 *
 * "It applies" first previews everything that would change (the part, the
 * whole, each other surface the scheme records, and the basis the marking rests
 * on) and waits for Confirm. "It does not apply" is recorded in one click.
 * Rules a guide computes from the rules the author confirmed are shown the same
 * way, with the same preview and Confirm.
 *
 * The component holds no marking logic and no guide vocabulary. Every marking,
 * label, rule term and citation it shows is the runtime's answer, rendered as
 * text. It is a decision aid and never in the author's way: an unreachable
 * runtime is shown as "Not checked", an answer the runtime did not keep as "Not
 * recorded", and the host keeps working in both. Every wait is bounded, and an
 * answer that arrives after a newer request is dropped.
 *
 * Markup declares the rest. `text` names the element holding the document,
 * `actorId` and `actorName` the person the host identified, `documentDate` the
 * date durations count from, and `decisions` the answers to open with. Markup
 * the component cannot honor is refused whole.
 */

import {
    resolveVocabulary,
    roleNoun,
    type AssessmentLimitation,
    type DocumentAssessmentInput,
    type DocumentAuditReport,
    type DocumentPassage,
    type DocumentDecisionInput,
    type ContentEvidenceSpan,
    type GuideActor,
    type GuideComputedRule,
    type GuideDecisionRecord,
    type GuideDuration,
    type GuideFindingDetermination,
    type GuideNomination,
    type GuideStructuralView,
    type GuideSummary,
    type MaybePromise,
    type RenderedSurface,
    type RuleReference,
} from '@ezclassify/types';
import {
    ReadOnlyComponentBase,
    type ComponentEngineSource,
    type ComponentOptions,
} from './component-base-readonly';
import { createAnnouncer, announce } from './component-utils';
import { fill, t } from '../i18n';
import { getMountHost } from '../mount-host-registry';
import guideFindingsCss from './guide-findings.css?inline';

/** How long a request to the runtime may take before it counts as unanswered. */
const WAIT_LIMIT_MS = 10_000;

/** How long typing must pause before the text is audited again. */
const AUDIT_DEBOUNCE_MS = 400;

/** The longest note the decision contract takes. */
const NOTE_MAX_LENGTH = 1000;

/** The longest actor id and name the decision contract takes. */
const ACTOR_ID_MAX_LENGTH = 2048;
const ACTOR_NAME_MAX_LENGTH = 256;

const ROOT_CLASS = 'ez-guide-findings';

/** The nouns the page's locale gives the chrome when a guide names none. */
function guideFindingsDefaults() {
    return {
        rule: { singular: t('noun.rule.one'), plural: t('noun.rule.other') },
    };
}

/** Options specific to the GuideFindings component. */
export interface GuideFindingsOptions extends ComponentOptions {
    /**
     * DOM id of the element holding the document. A form control's `value` is
     * read, any other element's `textContent`. The text is audited again, after
     * a pause, whenever the element fires `input`.
     */
    text?: string;
    /** The identifier the host knows the person applying guidance by. */
    actorId?: string;
    /** The person's name, and position where the host has it. */
    actorName?: string;
    /** The document's date, YYYY-MM-DD, which a duration in years counts from. */
    documentDate?: string;
    /**
     * The answers to open with: a JSON array of guide finding determinations,
     * or the array itself. The host persists the answers the component reports
     * in `ezclassify:guide-decisions` and hands them back here.
     */
    decisions?: string | readonly GuideFindingDetermination[];
    /** Show each rule's remarks on its card (default: true). */
    showRationale?: boolean;
}

/** What `ezclassify:guide-decision` carries. */
export interface GuideDecisionEventDetail {
    /** The answer the author gave. */
    determination: GuideFindingDetermination;
    /** True only when the runtime wrote and synced its record of the answer. */
    recorded: boolean;
    /** The runtime's record of the answer, when it made one. */
    record?: GuideDecisionRecord;
    /** The audit with the answer applied. */
    report: DocumentAuditReport;
}

/** What `ezclassify:guide-decisions` carries. */
export interface GuideDecisionsEventDetail {
    /** Every answer the author has given, for the host to keep. */
    decisions: GuideFindingDetermination[];
}

/** What `ezclassify:guide-compilation` carries. */
export interface GuideCompilationEventDetail {
    /** The computed rules the author confirmed. */
    computedRules: GuideComputedRule[];
    /** The audit whose marking, surfaces and basis the host writes. */
    report: DocumentAuditReport;
}

/** Markup the component refuses, reported as an `ezclassify:host-error`. */
class RefusedMarkup extends Error {
    constructor(
        readonly code:
            | 'guide-target-missing'
            | 'guide-context-missing'
            | 'guide-decisions-refused'
            | 'guide-actor-refused'
            | 'guide-date-refused',
        message: string,
    ) {
        super(message);
    }
}

/** A runtime request that was not answered within {@link WAIT_LIMIT_MS}. */
class WaitLimitExceeded extends Error {}

/** What the markup declared, once every part of it has been read. */
interface FindingsMarkup {
    textElement: HTMLElement;
    actor: GuideActor;
    documentDate?: string;
    decisions: GuideFindingDetermination[];
}

/**
 * What a preview shows: the changes, then the other facts that would be
 * written.
 */
interface PreviewModel {
    changes: { label: string; before?: string; after: string }[];
    surfaces: { label: string; rendered: string; problems: string[] }[];
    basis: string[];
    limits: string[];
    problems: string[];
}

/** One card's own state; the answer itself lives in the decisions. */
interface CardState {
    /** The author is looking at what an answer would change. */
    previewing: boolean;
    /** The preview's audit is on the wire. */
    previewLoading: boolean;
    /** The audit with the finding accepted, and the text it was run over. */
    preview: { report: DocumentAuditReport; text: string } | null;
    /** The author asked to answer again after answering. */
    reopened: boolean;
    note: string;
    noteOpen: boolean;
    /** What the runtime said of the last answer, or null when nothing was asked. */
    recorded: boolean | null;
    notice: 'not-checked' | 'text-changed' | null;
    /** Ticket of the preview audit in flight. */
    previewTicket: number;
}

/** The computed rules awaiting the author's confirmation, as one card. */
interface CompilationState {
    confirmed: Set<string>;
    /** The pending set the author put aside, as a key. */
    dismissed: string | null;
}

/** A finding id as a token an element id can carry. */
function domToken(finding: string): string {
    return finding.replace(/[^\w-]/g, '');
}

/** Whether a value is an object with string keys. */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether `value` is a calendar date written YYYY-MM-DD. */
function isCalendarDate(value: string): boolean {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return false;
    const [year, month, day] = [match[1], match[2], match[3]].map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day
    );
}

/**
 * Read a `decisions` value, or return null when it is not a list of
 * determinations.
 */
function parseDecisions(
    value: string | readonly unknown[],
): GuideFindingDetermination[] | null {
    let parsed: unknown = value;
    if (typeof value === 'string') {
        try {
            parsed = JSON.parse(value);
        } catch {
            return null;
        }
    }
    if (!Array.isArray(parsed)) return null;
    const seen = new Set<string>();
    const decisions: GuideFindingDetermination[] = [];
    for (const entry of parsed as unknown[]) {
        if (!isRecord(entry)) return null;
        const { findingId, decision, reason, proposalOrigin } = entry;
        if (typeof findingId !== 'string' || findingId === '') return null;
        if (decision !== 'accepted' && decision !== 'rejected') return null;
        if (seen.has(findingId)) return null;
        seen.add(findingId);
        if (
            reason !== undefined &&
            (typeof reason !== 'string' || reason.length > NOTE_MAX_LENGTH)
        )
            return null;
        if (
            proposalOrigin !== undefined &&
            proposalOrigin !== 'analyst-authored' &&
            proposalOrigin !== 'agent-drafted' &&
            proposalOrigin !== 'host-imported'
        )
            return null;
        decisions.push({
            findingId,
            decision,
            ...(reason !== undefined ? { reason } : {}),
            ...(proposalOrigin !== undefined ? { proposalOrigin } : {}),
        });
    }
    return decisions;
}

/**
 * Run a request against the runtime with a time limit. The request may answer
 * at once or later, and may throw before it returns a promise.
 *
 * @throws {WaitLimitExceeded} When no answer comes within the limit.
 */
function bounded<T>(request: () => MaybePromise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(
            () => reject(new WaitLimitExceeded()),
            WAIT_LIMIT_MS,
        );
        Promise.resolve()
            .then(request)
            .then(
                (value) => {
                    clearTimeout(timer);
                    resolve(value);
                },
                (error: unknown) => {
                    clearTimeout(timer);
                    reject(error);
                },
            );
    });
}

/** Whether two references name the same rule. */
function sameRule(a: RuleReference, b: RuleReference): boolean {
    return (
        a.ruleId === b.ruleId &&
        a.artifact.id === b.artifact.id &&
        a.artifact.version === b.artifact.version
    );
}

/** The key a computed rule and the rules that activated it are tracked under. */
function compilationKey(entry: GuideComputedRule): string {
    const activators = entry.activatedBy.map((rule) => rule.ruleId).sort();
    return `${entry.rule.artifact.id}@${entry.rule.artifact.version}#${entry.rule.ruleId}<${activators.join(',')}>`;
}

/**
 * The character ranges of a passage the evidence points at. Evidence offsets
 * are UTF-8 byte offsets into the document, so the passage is measured in
 * bytes. A span that does not land on a character boundary is looked up by its
 * matched text instead, and skipped when that is not in the passage either.
 */
function emphasisRanges(
    passage: DocumentPassage,
    evidence: readonly ContentEvidenceSpan[],
): Array<[number, number]> {
    const text = passage.text ?? '';
    const bytes = new TextEncoder().encode(text);
    const strict = new TextDecoder('utf-8', { fatal: true });
    const ranges: Array<[number, number]> = [];
    for (const span of evidence) {
        const from = span.start - passage.start;
        const to = span.end - passage.start;
        let range: [number, number] | null = null;
        if (from >= 0 && to > from && to <= bytes.length) {
            try {
                const start = strict.decode(bytes.subarray(0, from)).length;
                const length = strict.decode(bytes.subarray(from, to)).length;
                range = [start, start + length];
            } catch {
                range = null;
            }
        }
        if (!range && span.matched) {
            const at = text.indexOf(span.matched);
            if (at >= 0) range = [at, at + span.matched.length];
        }
        if (range) ranges.push(range);
    }
    ranges.sort((a, b) => a[0] - b[0]);
    const merged: Array<[number, number]> = [];
    for (const range of ranges) {
        const last = merged[merged.length - 1];
        if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
        else merged.push([range[0], range[1]]);
    }
    return merged;
}

/** The words that state how long a rule's outcome lasts. */
function durationText(duration: GuideDuration): string {
    if (duration.years !== undefined) {
        return fill(
            t(
                duration.years === 1
                    ? 'findings.durationYears.one'
                    : 'findings.durationYears.other',
            ),
            { count: String(duration.years) },
        );
    }
    if (duration.until !== undefined)
        return fill(t('findings.durationUntil'), { date: duration.until });
    return fill(t('findings.durationEvent'), { event: duration.event ?? '' });
}

/** Join display words with the locale's separators. */
function joinWords(words: readonly string[]): string {
    if (words.length <= 1) return words.join('');
    return (
        words.slice(0, -1).join(t('findings.listJoin')) +
        t('findings.listLast') +
        words[words.length - 1]
    );
}

const GUIDE_FINDINGS_CSS: string = guideFindingsCss;

/**
 * Review of the guide matches in a document: the author answers whether each
 * rule applies, sees what an answer would write before it is written, and the
 * answer is recorded by the runtime.
 */
export class GuideFindings extends ReadOnlyComponentBase {
    private rootEl!: HTMLElement;
    private summaryEl!: HTMLElement;
    private listEl!: HTMLElement;
    private footerEl!: HTMLElement;
    private announcer!: HTMLElement;

    private markup!: FindingsMarkup;
    private decisions = new Map<string, GuideFindingDetermination>();
    private cards = new Map<string, CardState>();
    private compilation: CompilationState = {
        confirmed: new Set(),
        dismissed: null,
    };
    private report: DocumentAuditReport | null = null;
    private reportJson = '';
    private phase: 'checking' | 'checked' | 'not-checked' = 'checking';
    /** The finding whose answer is on the wire; one answer at a time. */
    private answering: string | null = null;
    /** Rule views of the Context's guides, for rules a report only references. */
    private ruleViews: GuideStructuralView[] | null = null;
    private ruleViewsRequested = false;
    private lastSummary = '';
    private pendingFocus: { key: string; finding: string } | null = null;

    /**
     * Monotonic ticket for the audit in flight. Two audits can answer out of
     * order; only the one holding the current ticket is allowed to land.
     */
    private auditToken = 0;
    private previewToken = 0;
    private answerToken = 0;
    private auditTimer: ReturnType<typeof setTimeout> | null = null;
    private textListener: (() => void) | null = null;
    private uid = Math.random().toString(36).slice(2, 8);
    /** Set by {@link destroy}; guards every late answer against a teardown. */
    private _destroyed = false;

    /**
     * Initialize with GuideFindings-specific options.
     *
     * @param container - Element to render into
     * @param engineOrContext - The composed Context, which carries the guides
     * @param options - This component's options
     */
    override async init(
        container: HTMLDivElement,
        engineOrContext?: ComponentEngineSource | null,
        options?: GuideFindingsOptions,
    ): Promise<void> {
        await super.init(container, engineOrContext, options);
    }

    /** This component reads no native input; the document is elsewhere. */
    protected override nativeInputFor(): null {
        return null;
    }

    protected setup(): void {
        this.injectComponentStyles(GUIDE_FINDINGS_CSS);

        try {
            this.markup = this.readMarkup();
        } catch (error) {
            if (!(error instanceof RefusedMarkup)) throw error;
            this.refuseMarkup(error);
            return;
        }
        this.decisions = new Map(
            this.markup.decisions.map((d) => [d.findingId, d]),
        );

        const root = document.createElement('div');
        root.className = ROOT_CLASS;
        root.setAttribute('role', 'region');
        root.setAttribute('aria-label', t('findings.region'));

        this.summaryEl = document.createElement('p');
        this.summaryEl.className = `${ROOT_CLASS}__summary`;
        this.summaryEl.tabIndex = -1;
        this.listEl = document.createElement('div');
        this.listEl.className = `${ROOT_CLASS}__list`;
        this.footerEl = document.createElement('div');
        this.footerEl.className = `${ROOT_CLASS}__footer`;
        this.announcer = createAnnouncer();
        root.append(this.summaryEl, this.listEl, this.footerEl, this.announcer);
        this.rootEl = root;
        this.container.appendChild(root);

        this.textListener = () => this.scheduleAudit();
        this.markup.textElement.addEventListener('input', this.textListener);

        this.render();
        void this.refresh();
    }

    destroy(): void {
        // Retire every ticket first: a request already on the wire holds a
        // reference to this instance and lands whenever the runtime answers.
        this._destroyed = true;
        this.auditToken = Number.MAX_SAFE_INTEGER;
        this.previewToken = Number.MAX_SAFE_INTEGER;
        this.answerToken = Number.MAX_SAFE_INTEGER;
        if (this.auditTimer !== null) clearTimeout(this.auditTimer);
        this.auditTimer = null;
        if (this.textListener)
            this.markup?.textElement.removeEventListener(
                'input',
                this.textListener,
            );
        this.textListener = null;
        this.report = null;
        this.cards.clear();
        this.decisions.clear();
        if (this.container) this.container.innerHTML = '';
    }

    /** The answers the author has given, as the host keeps them. */
    getDecisions(): GuideFindingDetermination[] {
        return [...this.decisions.values()].map((d) => ({ ...d }));
    }

    // ── Markup ────────────────────────────────────────────────────────────

    /**
     * Refuse markup the component cannot honor: say so on the page and tell the
     * host why, in the shape every other refused host reports.
     */
    private refuseMarkup(refusal: RefusedMarkup): void {
        console.error(refusal.message);
        const failed = document.createElement('div');
        failed.className = `${ROOT_CLASS}__unavailable`;
        failed.setAttribute('role', 'alert');
        failed.textContent = t('findings.unavailableSetup');
        this.container.appendChild(failed);
        (getMountHost(this.container) ?? this.container).dispatchEvent(
            new CustomEvent('ezclassify:host-error', {
                bubbles: true,
                composed: true,
                detail: { code: refusal.code, message: refusal.message },
            }),
        );
    }

    /**
     * Read everything the markup declares before anything is built.
     *
     * @throws {RefusedMarkup} When any part of it cannot be honored.
     */
    private readMarkup(): FindingsMarkup {
        const opts = this.options as GuideFindingsOptions;
        if (!this.context || typeof this.context.audit !== 'function') {
            throw new RefusedMarkup(
                'guide-context-missing',
                '[GuideFindings] needs a Context that audits documents; it was mounted without one.',
            );
        }

        const textId = opts.text ?? '';
        const root = this.container.getRootNode();
        const found =
            textId !== '' && 'getElementById' in root
                ? (root as Document | ShadowRoot).getElementById(textId)
                : null;
        if (!found) {
            throw new RefusedMarkup(
                'guide-target-missing',
                `[GuideFindings] "text" names "${textId}", which is not an element on the page.`,
            );
        }

        const id = opts.actorId ?? '';
        const name = opts.actorName ?? '';
        if (
            id === '' ||
            name === '' ||
            id.length > ACTOR_ID_MAX_LENGTH ||
            name.length > ACTOR_NAME_MAX_LENGTH
        ) {
            throw new RefusedMarkup(
                'guide-actor-refused',
                `[GuideFindings] "actorId" (1 to ${ACTOR_ID_MAX_LENGTH} characters) and "actorName" (1 to ${ACTOR_NAME_MAX_LENGTH}) are both required: the host names the person it signed in.`,
            );
        }

        if (
            opts.documentDate !== undefined &&
            !isCalendarDate(opts.documentDate)
        ) {
            throw new RefusedMarkup(
                'guide-date-refused',
                `[GuideFindings] "documentDate" must be a date written YYYY-MM-DD, got: ${opts.documentDate}`,
            );
        }

        const decisions =
            opts.decisions === undefined ? [] : parseDecisions(opts.decisions);
        if (!decisions) {
            throw new RefusedMarkup(
                'guide-decisions-refused',
                `[GuideFindings] "decisions" must be a JSON array of { findingId, decision: "accepted" | "rejected", reason? } with each finding once, got: ${String(opts.decisions)}`,
            );
        }

        return {
            textElement: found,
            actor: { id, name },
            documentDate: opts.documentDate,
            decisions,
        };
    }

    /** The document's text as it stands now. */
    private readText(): string {
        const el = this.markup.textElement;
        return 'value' in el
            ? String((el as HTMLInputElement).value)
            : (el.textContent ?? '');
    }

    // ── Talking to the runtime ────────────────────────────────────────────

    /** The audit request for `text` with `decisions` applied. */
    private auditInput(
        text: string,
        decisions: readonly GuideFindingDetermination[],
    ): DocumentAssessmentInput {
        return {
            text,
            guideDeterminations: {
                findings: decisions.map((d) => ({ ...d })),
                manualSelections: [],
            },
            responseProfile: 'full',
            actor: this.markup.actor,
            ...(this.markup.documentDate
                ? { documentDate: this.markup.documentDate }
                : {}),
        };
    }

    /** The answers made so far, with `determination` in place of its finding's. */
    private decisionsWith(
        determination: GuideFindingDetermination,
    ): GuideFindingDetermination[] {
        return [
            ...[...this.decisions.values()].filter(
                (d) => d.findingId !== determination.findingId,
            ),
            determination,
        ];
    }

    private scheduleAudit(): void {
        if (this.auditTimer !== null) clearTimeout(this.auditTimer);
        this.auditTimer = setTimeout(() => {
            this.auditTimer = null;
            void this.refresh();
        }, AUDIT_DEBOUNCE_MS);
    }

    /**
     * Audit the document as it stands and show the answer. The audit that lands
     * is the newest one asked for; an older answer is dropped.
     */
    private async refresh(): Promise<void> {
        if (this._destroyed) return;
        const text = this.readText();
        const token = ++this.auditToken;
        if (text.trim() === '') {
            this.adopt(null, 'checked');
            return;
        }
        if (this.phase !== 'checked') {
            this.phase = 'checking';
            this.renderSummary();
        }
        try {
            const answer = await bounded(() =>
                this.context!.audit(
                    this.auditInput(text, [...this.decisions.values()]),
                ),
            );
            if (token !== this.auditToken || this._destroyed) return;
            this.adopt(answer.result, 'checked');
        } catch (error) {
            if (token !== this.auditToken || this._destroyed) return;
            console.error('[GuideFindings] the audit was not answered:', error);
            this.adopt(null, 'not-checked');
        }
    }

    /**
     * Take an audit as the current one. A preview open on a card was computed
     * from an earlier audit, so it closes when the audit changes: Confirm only
     * ever writes what the author was shown.
     */
    private adopt(
        report: DocumentAuditReport | null,
        phase: 'checked' | 'not-checked',
    ): void {
        const json = report ? JSON.stringify(report) : '';
        if (phase === this.phase && json === this.reportJson) return;
        this.phase = phase;
        this.report = report;
        this.reportJson = json;

        const live = new Set(this.nominations().map((n) => n.findingId));
        for (const [finding, card] of this.cards) {
            if (!live.has(finding)) this.cards.delete(finding);
            else if (card.previewing) {
                card.previewing = false;
                card.previewLoading = false;
                card.preview = null;
                card.notice = 'text-changed';
            }
        }
        this.render();
    }

    private nominations(): GuideNomination[] {
        return this.report?.guideAssessment?.evaluation?.nominations ?? [];
    }

    // ── Rendering ─────────────────────────────────────────────────────────

    protected render(): void {
        if (this._destroyed || !this.rootEl) return;
        // The panel is rebuilt on every change, so focus the author holds is
        // carried over to the same control in the new tree.
        this.pendingFocus ??= this.focusedControl();
        this.renderSummary();
        this.renderList();
        this.renderFooter();
        this.restoreFocus();
    }

    private card(finding: string): CardState {
        let card = this.cards.get(finding);
        if (!card) {
            card = {
                previewing: false,
                previewLoading: false,
                preview: null,
                reopened: false,
                note: this.decisions.get(finding)?.reason ?? '',
                noteOpen: false,
                recorded: null,
                notice: null,
                previewTicket: 0,
            };
            this.cards.set(finding, card);
        }
        return card;
    }

    private unansweredCount(): number {
        return this.nominations().filter(
            (n) => !this.decisions.has(n.findingId),
        ).length;
    }

    /** The one line that says where the panel stands. */
    private summaryText(): string {
        if (this.phase === 'not-checked') return t('findings.notChecked');
        if (this.phase === 'checking' && !this.report)
            return t('findings.checking');
        if (this.nominations().length === 0) return t('findings.none');
        const open = this.unansweredCount();
        if (open === 0) return t('findings.allAnswered');
        return fill(
            t(
                open === 1
                    ? 'findings.unanswered.one'
                    : 'findings.unanswered.other',
            ),
            { count: String(open) },
        );
    }

    private renderSummary(): void {
        const text = this.summaryText();
        this.summaryEl.textContent = '';
        this.summaryEl.dataset.phase = this.phase;
        const lead = document.createElement('span');
        lead.className = `${ROOT_CLASS}__summary-lead`;
        lead.textContent = text;
        this.summaryEl.appendChild(lead);
        if (this.phase === 'not-checked') {
            const detail = document.createElement('span');
            detail.className = `${ROOT_CLASS}__summary-detail`;
            detail.textContent = t('findings.notCheckedDetail');
            this.summaryEl.appendChild(detail);
        }
        if (text !== this.lastSummary) {
            this.lastSummary = text;
            announce(this.announcer, text);
        }
    }

    private renderFooter(): void {
        this.footerEl.textContent = '';
        const guides = this.report?.guideAssessment?.guides;
        if (guides && guides.length > 0) {
            const line = document.createElement('p');
            line.className = `${ROOT_CLASS}__guides`;
            const label = document.createElement('span');
            label.className = `${ROOT_CLASS}__guides-label`;
            label.textContent = `${t('findings.guidesSearched')}: `;
            line.appendChild(label);
            line.append(
                guides
                    .map((guide) =>
                        guide.issued
                            ? fill(t('findings.guideIssued'), {
                                  name: guide.name,
                                  issued: guide.issued,
                              })
                            : guide.name,
                    )
                    .join(t('findings.listJoin')),
            );
            this.footerEl.appendChild(line);
        }
        const note = document.createElement('p');
        note.className = `${ROOT_CLASS}__standing-note`;
        note.textContent = t('findings.standingNote');
        this.footerEl.appendChild(note);
    }

    private renderList(): void {
        this.listEl.textContent = '';
        for (const nomination of this.nominations())
            this.listEl.appendChild(this.renderCard(nomination));
        const pending = this.pendingCompilation();
        if (pending.length > 0)
            this.listEl.appendChild(this.renderCompilation(pending));
    }

    /** The guide a nomination's rule belongs to, as the audit summarized it. */
    private guideOf(rule: RuleReference): GuideSummary | undefined {
        return this.report?.guideAssessment?.guides.find(
            (guide) =>
                guide.guide.id === rule.artifact.id &&
                guide.guide.version === rule.artifact.version,
        );
    }

    /**
     * The card's heading: the guide, the guide's word for a rule, its
     * reference.
     */
    private headingText(nomination: GuideNomination): string {
        const guide = this.guideOf(nomination.rule);
        const term = resolveVocabulary(
            guide?.vocabulary,
            guideFindingsDefaults(),
        ).rule.singular;
        return fill(t('findings.heading'), {
            guide: guide?.name ?? nomination.rule.artifact.id,
            rule: nomination.reference
                ? `${term} ${nomination.reference}`
                : nomination.ruleName,
        });
    }

    private renderCard(nomination: GuideNomination): HTMLElement {
        const finding = nomination.findingId;
        const card = this.card(finding);
        const decision = this.decisions.get(finding);
        const answered = decision !== undefined && !card.reopened;
        const state = card.previewing
            ? 'preview'
            : answered
              ? 'answered'
              : 'question';
        const opts = this.options as GuideFindingsOptions;

        const el = document.createElement('section');
        el.className = `${ROOT_CLASS}__card`;
        el.dataset.findingId = finding;
        el.dataset.state = state;
        if (decision) el.dataset.decision = decision.decision;
        const headingId = `${ROOT_CLASS}-${this.uid}-${domToken(finding)}`;
        el.setAttribute('role', 'group');
        el.setAttribute('aria-labelledby', headingId);

        const heading = document.createElement('h3');
        heading.id = headingId;
        heading.className = `${ROOT_CLASS}__heading`;
        heading.tabIndex = -1;
        heading.dataset.focus = 'heading';
        heading.textContent = this.headingText(nomination);
        el.appendChild(heading);

        if (state === 'answered' && decision) {
            el.appendChild(this.renderAnswered(finding, decision, card));
            return el;
        }

        if (nomination.passage.text) {
            el.appendChild(
                this.block(
                    t('findings.yourText'),
                    this.passageNode(nomination),
                ),
            );
        }
        el.appendChild(
            this.block(
                t('findings.inTheGuide'),
                this.guideTextNode(nomination, opts.showRationale !== false),
            ),
        );

        if (state === 'preview') {
            el.appendChild(this.renderPreviewSlot(nomination, card));
        }
        if (card.notice) {
            const notice = document.createElement('p');
            notice.className = `${ROOT_CLASS}__notice`;
            notice.textContent =
                card.notice === 'not-checked'
                    ? t('findings.previewNotChecked')
                    : t('findings.textChanged');
            el.appendChild(notice);
        }

        if (state === 'question') {
            const question = document.createElement('p');
            question.className = `${ROOT_CLASS}__question`;
            question.textContent = t('findings.question');
            el.appendChild(question);
        }
        el.appendChild(
            this.renderActions(nomination, card, state === 'preview'),
        );
        el.appendChild(this.renderNote(finding, card));
        if (state === 'preview') {
            el.addEventListener('keydown', (event) => {
                if (event.key === 'Escape') this.cancelPreview(finding);
            });
        }
        return el;
    }

    private block(label: string, body: HTMLElement): HTMLElement {
        const wrap = document.createElement('div');
        wrap.className = `${ROOT_CLASS}__block`;
        const title = document.createElement('div');
        title.className = `${ROOT_CLASS}__label`;
        title.textContent = label;
        wrap.append(title, body);
        return wrap;
    }

    /** The passage with the matched words emphasized, built as text nodes. */
    private passageNode(nomination: GuideNomination): HTMLElement {
        const quote = document.createElement('blockquote');
        quote.className = `${ROOT_CLASS}__passage`;
        const text = nomination.passage.text ?? '';
        let cursor = 0;
        for (const [from, to] of emphasisRanges(
            nomination.passage,
            nomination.evidence,
        )) {
            quote.append(text.slice(cursor, from));
            const mark = document.createElement('mark');
            mark.className = `${ROOT_CLASS}__match`;
            mark.textContent = text.slice(from, to);
            quote.appendChild(mark);
            cursor = to;
        }
        quote.append(text.slice(cursor));
        return quote;
    }

    /** What the guide says about the rule, in the guide's own words. */
    private guideTextNode(
        nomination: GuideNomination,
        showRationale: boolean,
    ): HTMLElement {
        const body = document.createElement('div');
        body.className = `${ROOT_CLASS}__guide-text`;
        const line = (className: string, text: string) => {
            const p = document.createElement('p');
            p.className = `${ROOT_CLASS}__${className}`;
            p.textContent = text;
            body.appendChild(p);
        };
        line('rule-text', nomination.description ?? nomination.ruleName);
        if (nomination.proposedRendered) {
            line(
                'marks-as',
                fill(t('findings.marksAs'), {
                    rendered: nomination.proposedRendered,
                }),
            );
        }
        if (nomination.duration)
            line('duration', durationText(nomination.duration));
        if (showRationale && nomination.rationale) {
            line(
                'remarks',
                fill(t('findings.remarks'), { remarks: nomination.rationale }),
            );
        }
        const contact = this.guideOf(nomination.rule)?.contact;
        if (contact) line('contact', fill(t('findings.contact'), { contact }));
        return body;
    }

    private renderActions(
        nomination: GuideNomination,
        card: CardState,
        previewing: boolean,
    ): HTMLElement {
        const finding = nomination.findingId;
        const answering = this.answering !== null;
        const row = document.createElement('div');
        row.className = `${ROOT_CLASS}__actions`;

        const button = (
            label: string,
            focus: string,
            disabled: boolean,
            onActivate: () => void,
        ) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = `${ROOT_CLASS}__button`;
            b.dataset.focus = focus;
            b.textContent = label;
            // Not `disabled`: a disabled button drops focus out from under
            // the author while an answer is on the wire.
            if (disabled) b.setAttribute('aria-disabled', 'true');
            b.addEventListener('click', () => {
                if (b.getAttribute('aria-disabled') === 'true') return;
                onActivate();
            });
            row.appendChild(b);
        };

        if (previewing) {
            button(
                t('findings.confirm'),
                'confirm',
                answering || card.previewLoading,
                () => this.confirmPreview(nomination),
            );
            button(t('findings.cancel'), 'cancel', answering, () =>
                this.cancelPreview(finding),
            );
        } else {
            button(t('findings.applies'), 'applies', answering, () =>
                this.openPreview(nomination),
            );
            button(
                t('findings.doesNotApply'),
                'does-not-apply',
                answering,
                () => void this.submit(nomination, 'rejected'),
            );
        }
        return row;
    }

    private renderNote(finding: string, card: CardState): HTMLElement {
        const wrap = document.createElement('div');
        wrap.className = `${ROOT_CLASS}__note`;
        const panelId = `${ROOT_CLASS}-${this.uid}-note-${domToken(finding)}`;

        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = `${ROOT_CLASS}__note-toggle`;
        toggle.dataset.focus = 'note-toggle';
        toggle.setAttribute('aria-expanded', String(card.noteOpen));
        toggle.setAttribute('aria-controls', panelId);
        toggle.textContent = t('findings.addNote');
        toggle.addEventListener('click', () => {
            card.noteOpen = !card.noteOpen;
            this.pendingFocus = {
                key: card.noteOpen ? 'note' : 'note-toggle',
                finding,
            };
            this.render();
        });

        const panel = document.createElement('div');
        panel.id = panelId;
        panel.hidden = !card.noteOpen;
        const label = document.createElement('label');
        label.className = `${ROOT_CLASS}__note-label`;
        label.textContent = t('findings.noteLabel');
        const field = document.createElement('textarea');
        field.className = `${ROOT_CLASS}__note-field`;
        field.dataset.focus = 'note';
        field.maxLength = NOTE_MAX_LENGTH;
        field.rows = 2;
        field.value = card.note;
        field.id = `${panelId}-field`;
        label.htmlFor = field.id;
        field.addEventListener('input', () => {
            card.note = field.value;
        });
        panel.append(label, field);
        wrap.append(toggle, panel);
        return wrap;
    }

    private renderAnswered(
        finding: string,
        decision: GuideFindingDetermination,
        card: CardState,
    ): HTMLElement {
        const body = document.createElement('div');
        body.className = `${ROOT_CLASS}__answered`;
        const status = document.createElement('p');
        status.className = `${ROOT_CLASS}__status`;
        status.textContent = t(
            decision.decision === 'accepted'
                ? 'findings.answeredApplies'
                : 'findings.answeredDoesNotApply',
        );
        body.appendChild(status);
        if (decision.reason) {
            const note = document.createElement('p');
            note.className = `${ROOT_CLASS}__answered-note`;
            note.textContent = fill(t('findings.noteShown'), {
                note: decision.reason,
            });
            body.appendChild(note);
        }
        if (card.recorded !== null) {
            const record = document.createElement('p');
            record.className = `${ROOT_CLASS}__record`;
            record.dataset.recorded = String(card.recorded);
            const lead = document.createElement('span');
            lead.className = `${ROOT_CLASS}__record-lead`;
            lead.textContent = t(
                card.recorded ? 'findings.recorded' : 'findings.notRecorded',
            );
            record.appendChild(lead);
            if (!card.recorded)
                record.append(` ${t('findings.notRecordedDetail')}`);
            body.appendChild(record);
        }
        const change = document.createElement('button');
        change.type = 'button';
        change.className = `${ROOT_CLASS}__link`;
        change.dataset.focus = 'change';
        change.textContent = t('findings.changeAnswer');
        change.addEventListener('click', () => {
            card.reopened = true;
            this.pendingFocus = { key: 'applies', finding };
            this.render();
        });
        body.appendChild(change);
        return body;
    }

    // ── Preview ───────────────────────────────────────────────────────────

    private renderPreviewSlot(
        nomination: GuideNomination,
        card: CardState,
    ): HTMLElement {
        const slot = document.createElement('div');
        slot.className = `${ROOT_CLASS}__preview`;
        if (card.previewLoading || !card.preview) {
            slot.setAttribute('aria-busy', 'true');
            slot.textContent = t('findings.previewChecking');
            return slot;
        }
        slot.appendChild(
            this.previewNode(
                this.previewOf(nomination, card.preview.report),
                t('findings.previewHeading'),
            ),
        );
        return slot;
    }

    /**
     * What accepting `nomination` would change: the part it sits in and the
     * whole, from the audit now against the audit with the finding accepted,
     * then the other surfaces and the basis the accepted audit carries.
     */
    private previewOf(
        nomination: GuideNomination,
        accepted: DocumentAuditReport,
    ): PreviewModel {
        const current = this.report!;
        const model = this.modelOf(accepted, current.whole);
        const part = current.parts.find(
            (p) =>
                p.start <= nomination.passage.start &&
                nomination.passage.end <= p.end,
        );
        const partLabel = fill(t('findings.previewPart'), {
            part: roleNoun(current.vocabulary, 'part'),
        });
        if (part) {
            const unit = accepted.guideAssessment?.evaluation?.units.find(
                (u) => u.scopeId === part.scopeId,
            );
            model.changes.unshift({
                label: partLabel,
                before: part.marking,
                after:
                    unit?.determined?.rendered ?? nomination.proposedRendered,
            });
        } else if (current.markingRequirements.part) {
            model.changes.unshift({
                label: partLabel,
                after: nomination.proposedRendered,
            });
        }
        return model;
    }

    /**
     * The whole, surfaces, basis and limits an audit's determined result
     * carries.
     */
    private modelOf(
        audit: DocumentAuditReport,
        wholeBefore: string | null,
    ): PreviewModel {
        const determined = audit.guideAssessment?.determinedRequiredWhole;
        const model: PreviewModel = {
            changes: [],
            surfaces: [],
            basis: [],
            limits: audit.limitations
                .filter(
                    (limit: AssessmentLimitation) => limit.scope === 'guide',
                )
                .map((limit) => limit.reason),
            problems: [],
        };
        if (!determined) return model;
        if (determined.rendered) {
            model.changes.push({
                label: fill(t('findings.previewWhole'), {
                    whole: roleNoun(audit.vocabulary, 'whole'),
                }),
                before: wholeBefore ?? undefined,
                after: determined.rendered,
            });
        }
        model.problems = determined.valid
            ? []
            : determined.errors.map((error) => error.message);
        model.surfaces = determined.surfaces.map(
            (surface: RenderedSurface) => ({
                label: surface.label,
                rendered: surface.rendered,
                problems: surface.valid
                    ? []
                    : surface.errors.map((error) => error.message),
            }),
        );
        model.basis = determined.basis.map((basis) => basis.citation);
        return model;
    }

    private previewNode(model: PreviewModel, heading: string): HTMLElement {
        const wrap = document.createElement('div');
        wrap.className = `${ROOT_CLASS}__preview-body`;
        const title = document.createElement('p');
        title.className = `${ROOT_CLASS}__preview-heading`;
        title.textContent = heading;
        wrap.appendChild(title);

        const list = document.createElement('dl');
        list.className = `${ROOT_CLASS}__changes`;
        const row = (label: string): HTMLElement => {
            const entry = document.createElement('div');
            entry.className = `${ROOT_CLASS}__change`;
            const term = document.createElement('dt');
            term.textContent = label;
            const detail = document.createElement('dd');
            entry.append(term, detail);
            list.appendChild(entry);
            return detail;
        };
        const marking = (text: string, className: string) => {
            const span = document.createElement('span');
            span.className = `${ROOT_CLASS}__marking ${ROOT_CLASS}__marking--${className}`;
            span.textContent = text;
            return span;
        };

        for (const change of model.changes) {
            const detail = row(change.label);
            if (change.before === change.after) {
                detail.append(
                    marking(change.after, 'after'),
                    ` (${t('findings.unchanged')})`,
                );
                continue;
            }
            detail.append(
                marking(change.before ?? t('findings.nothing'), 'before'),
                ` ${t('findings.becomes')} `,
                marking(change.after, 'after'),
            );
        }
        for (const surface of model.surfaces) {
            const detail = row(
                fill(t('findings.added'), { label: surface.label }),
            );
            const body = marking(surface.rendered, 'surface');
            detail.appendChild(body);
            this.appendProblems(detail, surface.problems);
        }
        if (model.basis.length > 0) {
            const detail = row(t('findings.basis'));
            const items = document.createElement('ul');
            items.className = `${ROOT_CLASS}__basis`;
            for (const citation of model.basis) {
                const item = document.createElement('li');
                item.textContent = citation;
                items.appendChild(item);
            }
            detail.appendChild(items);
        }
        if (model.limits.length > 0) {
            const detail = row(t('findings.limits'));
            const items = document.createElement('ul');
            items.className = `${ROOT_CLASS}__limits`;
            for (const reason of model.limits) {
                const item = document.createElement('li');
                item.textContent = reason;
                items.appendChild(item);
            }
            detail.appendChild(items);
        }
        wrap.appendChild(list);
        this.appendProblems(wrap, model.problems);
        return wrap;
    }

    private appendProblems(parent: HTMLElement, problems: string[]): void {
        if (problems.length === 0) return;
        const wrap = document.createElement('div');
        wrap.className = `${ROOT_CLASS}__problems`;
        const lead = document.createElement('span');
        lead.textContent = t('findings.doesNotStand');
        wrap.appendChild(lead);
        const items = document.createElement('ul');
        for (const message of problems) {
            const item = document.createElement('li');
            item.textContent = message;
            items.appendChild(item);
        }
        wrap.appendChild(items);
        parent.appendChild(wrap);
    }

    private openPreview(nomination: GuideNomination): void {
        const finding = nomination.findingId;
        const card = this.card(finding);
        const text = this.readText();
        const token = ++this.previewToken;
        card.previewing = true;
        card.previewLoading = true;
        card.preview = null;
        card.notice = null;
        card.previewTicket = token;
        this.render();
        void (async () => {
            const accepted = this.determination(finding, 'accepted', card);
            try {
                const answer = await bounded(() =>
                    this.context!.audit(
                        this.auditInput(text, this.decisionsWith(accepted)),
                    ),
                );
                if (card.previewTicket !== token || this._destroyed) return;
                card.previewLoading = false;
                card.preview = { report: answer.result, text };
                this.pendingFocus = { key: 'confirm', finding };
            } catch (error) {
                if (card.previewTicket !== token || this._destroyed) return;
                console.error(
                    '[GuideFindings] the preview was not answered:',
                    error,
                );
                card.previewing = false;
                card.previewLoading = false;
                card.notice = 'not-checked';
                this.pendingFocus = { key: 'applies', finding };
                announce(this.announcer, t('findings.previewNotChecked'));
            }
            this.render();
        })();
    }

    private cancelPreview(finding: string): void {
        const card = this.card(finding);
        card.previewing = false;
        card.previewLoading = false;
        card.preview = null;
        card.previewTicket = ++this.previewToken;
        this.pendingFocus = { key: 'applies', finding };
        this.render();
    }

    private confirmPreview(nomination: GuideNomination): void {
        const finding = nomination.findingId;
        const card = this.card(finding);
        if (!card.preview) return;
        if (this.readText() !== card.preview.text) {
            card.previewing = false;
            card.preview = null;
            card.notice = 'text-changed';
            this.pendingFocus = { key: 'applies', finding };
            this.render();
            void this.refresh();
            return;
        }
        void this.submit(nomination, 'accepted', card.preview);
    }

    // ── Answering ─────────────────────────────────────────────────────────

    private determination(
        finding: string,
        decision: 'accepted' | 'rejected',
        card: CardState,
    ): GuideFindingDetermination {
        const note = card.note.trim();
        return {
            findingId: finding,
            decision,
            ...(note !== '' ? { reason: note } : {}),
        };
    }

    /**
     * Give an answer to the runtime to record, and keep it whether or not the
     * runtime answers: the author's answer is never lost to an outage. The
     * decision event fires once the audit the answer leads to is in hand.
     */
    private async submit(
        nomination: GuideNomination,
        decision: 'accepted' | 'rejected',
        preview?: { report: DocumentAuditReport; text: string },
    ): Promise<void> {
        const finding = nomination.findingId;
        const card = this.card(finding);
        const determination = this.determination(finding, decision, card);
        const text = preview?.text ?? this.readText();
        const token = ++this.answerToken;
        this.answering = finding;
        this.render();

        let recorded = false;
        let record: GuideDecisionRecord | undefined;
        let report: DocumentAuditReport | null = preview?.report ?? null;
        try {
            const input: DocumentDecisionInput = {
                ...this.auditInput(text, this.decisionsWith(determination)),
                actor: this.markup.actor,
                guideDeterminations: {
                    findings: [...this.decisions.values()]
                        .filter((d) => d.findingId !== finding)
                        .map((d) => ({ ...d })),
                    manualSelections: [],
                },
                decision: determination,
            };
            const answer = await bounded(() => this.context!.decide(input));
            if (token !== this.answerToken || this._destroyed) return;
            recorded = answer.result.recorded === true;
            record = answer.result.record;
            report = answer.result.report;
        } catch (error) {
            if (token !== this.answerToken || this._destroyed) return;
            console.error(
                '[GuideFindings] the answer was not recorded:',
                error,
            );
        }

        this.answering = null;
        this.decisions.set(finding, determination);
        card.previewing = false;
        card.previewLoading = false;
        card.preview = null;
        card.reopened = false;
        card.notice = null;
        card.recorded = recorded;

        if (report && this.readText() === text) {
            this.adopt(report, 'checked');
        } else {
            void this.refresh();
        }
        this.pendingFocus = { key: 'heading', finding };
        this.render();

        announce(
            this.announcer,
            fill(t('findings.announceDecided'), {
                heading: this.headingText(nomination),
                answer: t(
                    decision === 'accepted'
                        ? 'findings.answeredApplies'
                        : 'findings.answeredDoesNotApply',
                ),
            }) + (recorded ? '' : `. ${t('findings.notRecorded')}`),
        );

        this.emit<GuideDecisionsEventDetail>('ezclassify:guide-decisions', {
            decisions: this.getDecisions(),
        });
        if (report) {
            this.emit<GuideDecisionEventDetail>('ezclassify:guide-decision', {
                determination,
                recorded,
                ...(record ? { record } : {}),
                report,
            });
        }
    }

    private emit<T>(name: string, detail: T): void {
        this.container.dispatchEvent(
            new CustomEvent<T>(name, { bubbles: true, composed: true, detail }),
        );
    }

    // ── Compilation ───────────────────────────────────────────────────────

    /**
     * The computed rules the decided rules activated that the author has not
     * confirmed.
     */
    private pendingCompilation(): GuideComputedRule[] {
        const computed =
            this.report?.guideAssessment?.determinedRequiredWhole
                ?.computedRules ?? [];
        return computed.filter(
            (entry) => !this.compilation.confirmed.has(compilationKey(entry)),
        );
    }

    private pendingKey(pending: readonly GuideComputedRule[]): string {
        return pending.map(compilationKey).join('|');
    }

    /**
     * The display words of a rule the report only references: its reference, or
     * its name. Nominations carry them; for a computed rule, which no
     * nomination names, the guide's own view of its rules does.
     */
    private ruleWords(ref: RuleReference): { label: string; text?: string } {
        const nominated = this.nominations().find((n) => sameRule(n.rule, ref));
        const guideView = this.ruleViews?.find((v) => v.id === ref.artifact.id);
        const view = guideView
            ? [
                  ...guideView.categories.flatMap((c) => c.items),
                  ...guideView.uncategorized,
              ].find((r) => r.id === ref.ruleId)
            : undefined;
        const reference = nominated?.reference ?? view?.reference;
        const term = resolveVocabulary(
            this.guideOf(ref)?.vocabulary ?? guideView?.vocabulary,
            guideFindingsDefaults(),
        ).rule.singular;
        return {
            label: reference
                ? `${term} ${reference}`
                : (nominated?.ruleName ?? view?.name ?? ref.ruleId),
            text: nominated?.description ?? view?.description,
        };
    }

    /** Ask the guides for their rules once, so a computed rule can be named. */
    private loadRuleViews(): void {
        if (this.ruleViewsRequested) return;
        const guide = this.context?.guide;
        if (!guide || typeof guide.buildGuideViews !== 'function') return;
        this.ruleViewsRequested = true;
        void bounded(() => guide.buildGuideViews()).then(
            (views) => {
                if (this._destroyed) return;
                this.ruleViews = views;
                this.render();
            },
            (error: unknown) =>
                console.error(
                    '[GuideFindings] the rules could not be named:',
                    error,
                ),
        );
    }

    private renderCompilation(pending: GuideComputedRule[]): HTMLElement {
        this.loadRuleViews();
        const key = this.pendingKey(pending);
        const dismissed = this.compilation.dismissed === key;

        const el = document.createElement('section');
        el.className = `${ROOT_CLASS}__card ${ROOT_CLASS}__card--compilation`;
        el.dataset.state = dismissed ? 'dismissed' : 'preview';
        el.setAttribute('role', 'group');
        const headingId = `${ROOT_CLASS}-${this.uid}-compilation`;
        el.setAttribute('aria-labelledby', headingId);

        const heading = document.createElement('h3');
        heading.id = headingId;
        heading.className = `${ROOT_CLASS}__heading`;
        heading.tabIndex = -1;
        heading.dataset.focus = 'heading';
        heading.textContent = pending
            .map((entry) =>
                fill(t('findings.compilation'), {
                    confirmed: joinWords(
                        entry.activatedBy.map(
                            (rule) => this.ruleWords(rule).label,
                        ),
                    ),
                    applying: this.ruleWords(entry.rule).label,
                }),
            )
            .join(' ');
        el.appendChild(heading);

        if (dismissed) {
            const status = document.createElement('p');
            status.className = `${ROOT_CLASS}__status`;
            status.textContent = t('findings.compilationDismissed');
            const again = document.createElement('button');
            again.type = 'button';
            again.className = `${ROOT_CLASS}__link`;
            again.dataset.focus = 'review';
            again.textContent = t('findings.reviewAgain');
            again.addEventListener('click', () => {
                this.compilation.dismissed = null;
                this.pendingFocus = { key: 'confirm', finding: '' };
                this.render();
            });
            el.append(status, again);
            return el;
        }

        for (const entry of pending) {
            const text = this.ruleWords(entry.rule).text;
            if (!text) continue;
            const line = document.createElement('p');
            line.className = `${ROOT_CLASS}__rule-text`;
            line.textContent = text;
            el.appendChild(line);
        }

        const slot = document.createElement('div');
        slot.className = `${ROOT_CLASS}__preview`;
        slot.appendChild(
            this.previewNode(
                this.modelOf(this.report!, this.report!.whole),
                t('findings.previewHeading'),
            ),
        );
        el.appendChild(slot);

        const row = document.createElement('div');
        row.className = `${ROOT_CLASS}__actions`;
        const confirm = document.createElement('button');
        confirm.type = 'button';
        confirm.className = `${ROOT_CLASS}__button`;
        confirm.dataset.focus = 'confirm';
        confirm.textContent = t('findings.confirm');
        confirm.addEventListener('click', () => {
            for (const entry of pending)
                this.compilation.confirmed.add(compilationKey(entry));
            this.render();
            this.summaryEl.focus();
            announce(this.announcer, t('findings.compilationConfirmed'));
            this.emit<GuideCompilationEventDetail>(
                'ezclassify:guide-compilation',
                { computedRules: pending, report: this.report! },
            );
        });
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = `${ROOT_CLASS}__button`;
        cancel.dataset.focus = 'cancel';
        cancel.textContent = t('findings.cancel');
        cancel.addEventListener('click', () => {
            this.compilation.dismissed = key;
            this.pendingFocus = { key: 'review', finding: '' };
            this.render();
        });
        row.append(confirm, cancel);
        el.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') cancel.click();
        });
        el.appendChild(row);
        return el;
    }

    // ── Focus ─────────────────────────────────────────────────────────────

    /** The control inside the panel that has focus, by card and role. */
    private focusedControl(): { key: string; finding: string } | null {
        const active = document.activeElement;
        if (!(active instanceof HTMLElement) || !this.listEl.contains(active))
            return null;
        const key = active.dataset.focus;
        if (!key) return null;
        const card = active.closest<HTMLElement>(`.${ROOT_CLASS}__card`);
        return { key, finding: card?.dataset.findingId ?? '' };
    }

    /**
     * Put focus where the author's last action leads, once the panel is
     * redrawn.
     */
    private restoreFocus(): void {
        const target = this.pendingFocus;
        if (!target) return;
        this.pendingFocus = null;
        const scope =
            target.finding === ''
                ? this.listEl.querySelector<HTMLElement>(
                      `.${ROOT_CLASS}__card--compilation`,
                  )
                : [
                      ...this.listEl.querySelectorAll<HTMLElement>(
                          `.${ROOT_CLASS}__card[data-finding-id]`,
                      ),
                  ].find((card) => card.dataset.findingId === target.finding);
        const el = scope?.querySelector<HTMLElement>(
            `[data-focus="${target.key}"]`,
        );
        el?.focus();
    }
}
