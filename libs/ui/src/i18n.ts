export const defaultLocale = {
    'hint.setMarking': 'Set marking',
    'hint.addMarking': 'Add marking',

    'mark.paragraphTitle': 'Paragraph {n}: {label}',
    'mark.invalidLabel': 'Invalid marking: {messages} Activate to edit.',
    'mark.warningLabel': 'Marking has a warning: {messages} Activate to edit.',
    'mark.scanIncomplete':
        'The scan did not read the whole text, so some markings were not checked.',
    // {part} is the scheme's own word for a part, or "part" when it names none.
    'mark.unmarked': 'This text has no {part} marking.',
    'mark.unmarkedField': 'Some of this text has no {part} marking.',
    'mark.added': 'Added {value} to {category}.',
    'mark.removed': 'Removed {value} from {category}.',
    'mark.replaced': 'Replaced {old} with {new} in {category}.',
    'mark.rule': 'Rule: {rule}',
    'mark.changesOne': '1 change made by a marking rule',
    'mark.changesMany': '{count} changes made by marking rules',
    'mark.standaloneLabel': 'EzClassify',
    'mark.standaloneCount': '{label}, {count}',
    'mark.notReviewed': ', not yet reviewed',
    'mark.undoLastEdit': 'Undo last edit',
    'mark.undoLastEditDescription':
        'Puts the marking back to what it was before your last edit.',
    'rollup.incomplete':
        'Some markings were not read, so this marking may be incomplete.',
    'rollup.refused': 'Not valid until these markings are corrected: {names}.',
    'marking.savedRefused':
        'Not valid when it was saved. Check this marking and enter it again.',
    'marking.draftRefused':
        'The field shows a marking that was not accepted. Correct it there.',
    'banner.noMarking': 'No marking',
    'banner.pageMarking': 'Page marking',
    'banner.levelMarking': '{name} marking',
    'banner.bucketNotRead': 'Not read',

    'placeholder.searchInput': 'Search markings',
    'placeholder.searchInputTouch': 'Search\u2026',

    'aria.markingInput': 'Marking input',
    'aria.showSuggestions': 'Show suggestions',
    'aria.searchMarkings': 'Search markings',
    'aria.selectedMarkingsAndSearch': 'Selected markings and search',
    'aria.removeTag': 'Remove {name}',
    'aria.writtenAs': '{name}, written {text}',
    'aria.inferredSuffix': ' (inferred)',
    'guide.scanFailed':
        'Unable to analyze text. Your selections are unchanged.',
    'guide.unavailableRules':
        'Guide unavailable. The rules could not be loaded, so this is not a complete list of what applies.',
    'guide.unavailableSetup':
        'Guide unavailable. This checklist is set up incorrectly, so no marking is shown.',
    'guide.analyzePrompt': 'Analyze text to nominate rules for review.',
    'guide.evaluationFailed':
        'The marking for this selection could not be computed. What is shown may be out of date.',
    'guide.nominatedStatus.one':
        '{count} rule nominated. Review the highlighted rows and select the ones that apply.',
    'guide.nominatedStatus.other':
        '{count} rules nominated. Review the highlighted rows and select the ones that apply.',
    'guide.nominatedAnnouncement.one':
        '{count} rule nominated from text. Review and select any that apply.',
    'guide.nominatedAnnouncement.other':
        '{count} rules nominated from text. Review and select any that apply.',
    'guide.noneNominated': 'No rules nominated. Your selections are unchanged.',
    'guide.contributing': 'Contributing to marking:',
    'guide.pasteLabel': 'Paste or type your text',
    'guide.analyzeButton': 'Analyze Text',
    'guide.searchLabel': 'Search rules',
    'guide.searchPlaceholder': 'Type to filter rules\u2026',
    'guide.searchHint': 'Type to filter the rules. Check all that apply.',
    'guide.selectLegend': 'Select all rules that apply',
    'guide.compoundRules': 'Compound Rules',
    'guide.nominatedBadge': 'Nominated',
    'guide.noMatch': 'No rules match \u201c{filter}\u201d',
    'guide.computedLabel': 'Computed marking:',
    'guide.copy': 'Copy',
    'guide.copyLabel': 'Copy marking to clipboard',
    'guide.copied': 'Marking copied to clipboard',
    'guide.copyFailed': 'Failed to copy marking',
    'guide.currentLabel': 'Current marking:',
    // Guide matches (GuideFindings). {rule} is the guide's own word for a rule
    // and the rule's reference, or the rule's name when it has none.
    'findings.region': 'Guide matches',
    'findings.heading': '{guide}, {rule} may apply',
    'findings.headingAnswered': '{guide}, {rule}',
    'findings.yourText': 'Your text',
    'findings.inTheGuide': 'In the guide',
    'findings.marksAs': 'The guide marks this: {rendered}',
    'findings.remarks': 'Remarks: {remarks}',
    'findings.durationYears.one': 'Lasts {count} year from the document date',
    'findings.durationYears.other':
        'Lasts {count} years from the document date',
    'findings.durationUntil': 'Lasts until {date}',
    'findings.durationEvent': 'Lasts until {event}',
    'findings.contact': 'Questions about this guide: {contact}',
    'findings.question': 'Does it apply to this text?',
    'findings.applies': 'It applies',
    'findings.doesNotApply': 'It does not apply',
    'findings.addNote': 'Add a note',
    'findings.noteLabel': 'Note (optional)',
    'findings.changeAnswer': 'Change answer',
    'findings.answeredApplies': 'You confirmed that it applies.',
    'findings.answeredDoesNotApply': 'You answered that it does not apply.',
    'findings.noteShown': 'Note: {note}',
    'findings.recorded': 'Recorded',
    'findings.notRecorded': 'Not recorded',
    'findings.notRecordedDetail':
        'The runtime answered that it kept no record of this answer. It still stands here.',
    'findings.notConfirmed': 'Not confirmed',
    'findings.notConfirmedDetail':
        'The runtime did not answer, so this answer stands here and may or may not have been recorded.',
    'findings.checking': 'Checking the guides\u2026',
    'findings.notChecked': 'Not checked',
    'findings.notCheckedDetail':
        'Your text was not checked against the guides just now. Nothing is held back, and you can keep working.',
    'findings.notCurrent':
        'The matches below are from the last check and may not match your text now.',
    'findings.checkAgain': 'Check again',
    'findings.textChanged':
        'The text changed, so this match was checked again and nothing was kept. Answer again.',
    // Where the guide dimension of the check stands. Each reads one status
    // the runtime reports; only `none` says that nothing matched.
    'findings.noGuide': 'No guide applies to this text.',
    'findings.notEvaluated':
        'The guidance could not be compared with the markings. Check them by hand.',
    'findings.incomplete': 'Not every match is shown here.',
    'findings.none': 'No guide match was found in this text.',
    'findings.noText': 'There is no text to check yet.',
    'findings.unanswered.one': '{count} match not answered yet',
    'findings.unanswered.other': '{count} matches not answered yet',
    'findings.allAnswered': 'Every match is answered or already covered.',
    'findings.allAnsweredNotMet':
        'Every match is answered. A marking does not meet the guidance yet.',
    'findings.covered.one': '{count} match your marking already covers',
    'findings.covered.other': '{count} matches your marking already covers',
    'findings.coveredBy': 'Already covered by this {unit}.',
    'findings.cite': 'Cite as source',
    'findings.ruleRef': '{term} {reference}',
    'findings.basisLine': 'Basis: {citations}',
    'findings.guidesSearched': 'Guides searched: ',
    'findings.guideIssued': '{name} ({issued})',
    'findings.standingNote':
        'A match is a prompt to look, not a decision. No match does not mean nothing needs marking. You remain the one making the marking.',
    'findings.limits': 'Not completed',
    // What the accepted guidance calls for on the unit a confirmed match is
    // about, and how the author's marking there compares. Advice only.
    'findings.callsFor':
        'For this {unit}, the guidance calls for at least {rendered}',
    'findings.callsForNothing':
        'For this {unit}, the guidance calls for nothing in the marking.',
    'findings.meets': 'The {unit} marking meets it.',
    'findings.doesNotShow': 'The {unit} marking does not show {labels} yet.',
    'findings.doesNotMeet': 'The {unit} marking does not meet it yet.',
    'findings.yourMarking': 'Change the marking yourself if you agree.',
    'findings.alsoCallsFor': 'The guidance also calls for',
    'findings.compilationFollows':
        'This follows from your answers. There is nothing to answer.',
    'findings.compilation':
        'Because you confirmed {confirmed}, {applying} applies.',
    'findings.listJoin': ', ',
    'findings.listLast': ' and ',
    'findings.announceDecided': '{heading}: {answer}',
    'findings.unavailableSetup':
        'Guide matches are unavailable. This panel is set up incorrectly, so nothing was checked.',
    'decisionFlow.onePerLine': 'One per line',
    'decisionFlow.placeholderOnePerLine': '{placeholder} (one per line)',
    'flow.label': 'Decision flow',
    'flow.search': 'Search {category}',
    'flow.searchChoices': 'Search {count} choices',
    'flow.noMatch': 'No matches',
    'flow.matches': 'Matches: {count}',
    'flow.steps': 'Steps',
    'flow.selectAll': 'Select all that apply.',
    'flow.previous': 'Previous step',
    'flow.next': 'Next step',
    'flow.stepOf': 'Step {n} of {total}, {label}',
    'flow.stepAnnounce': 'Step {n}: {label}',
    'flow.chosenAdvance': 'Selected {choice}. Step {n}: {label}',
    'flow.choiceFailed': 'That choice could not be made. Try again.',
    'flow.missing': 'Missing:',
    'finding.goTo': 'Go to {name}',
    'flow.notSet': 'not set',
    'flow.dotChosen': 'chosen',
    'flow.dotNeedsAnswer': 'needs an answer',
    'flow.dotOptional': 'optional, {notSet}',
    'flow.dotRequired': 'required, {notSet}',
    'flow.stepState': '{label}: {state}',
    'noun.rule.one': 'rule',
    'noun.rule.other': 'rules',
    'noun.category.one': 'category',
    'noun.category.other': 'categories',
    'noun.guide.one': 'guide',
    'noun.guide.other': 'guides',
    'search.matchCount.none': 'No {items} match "{query}"',
    'search.matchCount.one': '{count} {item} matches',
    'search.matchCount.other': '{count} {items} match',
    'flow.writeFailed':
        'The marking could not be written just now. Change a choice to try again.',
    'flow.includedBy': 'Included by {choice}',
    'tag.defaultUnwritten': 'Default {category}, not written in the marking',
    'tag.unwritten': 'Not written in the marking',
    'aria.unprintedSuffix': ' (not shown in the marking)',
    'aria.unreadSuffix': ' (not recognized)',
    'aria.overallMarkingPrefix': 'Overall marking: ',

    'aria.favorites': 'Favorites',

    // {whole}, {part} and {parts} are the scheme's own words for its roles, or
    // the generic words when it names none. {labels} and {reasons} are lists
    // joined with coverage.labelJoin and coverage.reasonJoin.
    'coverage.coveredLabel': 'The {whole} marking covers every {part}',
    'coverage.uncoveredLabel':
        'The {whole} marking does not cover every {part}; review the suggested correction',
    'coverage.coveredText': 'The declared {whole} covers every {part}.',
    'coverage.uncoveredReasons':
        'The declared {whole} does not cover the {parts}. It {reasons}.',
    'coverage.uncoveredRequired':
        'The declared {whole} does not cover the {parts}. The required marking is {rendered}.',
    'coverage.missing': 'is missing {labels}',
    'coverage.excess': 'carries {labels} beyond what the {parts} allow',
    'coverage.labelJoin': ', ',
    'coverage.reasonJoin': ' and ',
    'coverage.source': '{whole}-over-{parts} coverage',
    // Under a scheme with no parts, where the roles have no words. A marking
    // the one it sits in does not cover: {covering} is that marking as
    // written. Then the same finding on the covering marking itself.
    'coverage.memberMissing':
        '{covering} does not cover {labels}, which this marking carries.',
    'coverage.memberUncovered': '{covering} does not cover this marking.',
    'coverage.coveringMissing':
        'This marking does not cover {labels}, which a marking in it carries.',
    'coverage.coveringExcess':
        'This marking carries {labels} beyond what the markings in it allow.',
    'coverage.coveringRequired':
        'This marking does not cover the markings in it. The required marking is {rendered}.',

    'tools.findings': 'Needs attention',
    'tools.errorCount': '{count} unresolved errors',
    'tools.badgeOne': '1 item needs attention',
    'tools.badgeMany': '{count} items need attention',
    'tools.quickFixes': 'Quick fixes',
    'tools.paragraph': 'Paragraph {n}',

    'favorites.loading': 'Loading favorites…',
    'favorites.empty': 'No favorites saved yet',
    'favorites.fromScheme': 'From the scheme',
    'favorites.saved': 'Saved Favorites',
    'favorites.target': 'Marking target',
    'favorites.chooseTarget': 'Choose a marking',
    'favorites.finishCurrentMarking':
        'Finish the current edit to switch paragraphs.',
    'favorites.editingMarking': 'Editing marking {n} of {total}',
    'favorites.insertParagraph': 'Insert a marking at the current paragraph',
    'favorites.insertAfterParagraph':
        'Insert a marking after the current paragraph',
    'favorites.saveCurrent': 'Save Current Marking',
    'favorites.unsaveCurrent': 'Unsave Current Marking',
    'favorites.applyFailed': 'Could not apply this favorite. Try again.',
    'favorites.saveFailed': 'Could not save this favorite. Try again.',
    'favorites.available.one': '{count} favorite available',
    'favorites.available.other': '{count} favorites available',
    'favorites.loadFailed': 'Could not load your favorites. Try again.',
    'favorites.removeFailed': 'Could not remove this favorite. Try again.',
    'favorites.removed': 'Favorite removed',
    'favorites.rememberPrompt': 'Keep Favorites for Your Next Visit?',
    'favorites.remember': 'Remember Favorites on This Browser',
    'favorites.removeEntry': 'Remove Favorite {marking}',
    'favorites.visitOnly': 'This Visit Only',
    'favorites.manage': 'Manage Favorites',
    'favorites.back': 'Back to Favorites',
    'favorites.clear': 'Clear Saved Favorites',
    'favorites.cleared': 'Saved Favorites cleared',
    'favorites.storageFailed': 'Could not change browser storage. Try again.',
    'tools.openHint': 'Auto-fixes and Favorites ({shortcut})',
    'tools.correctionsHint': 'Auto-fixes ({shortcut})',
    'tools.sections': 'Marking Tools Sections',
    'tools.corrections': 'Auto-fixes',
    'tools.entryOne': '1 entry',
    'tools.entryMany': '{count} entries',
    'tools.close': 'Close Marking Tools',
    'tools.emptyAttention': 'No findings for this marking.',
    'tools.unresolvedEntry': 'Has unresolved errors',
    'tools.emptyCorrections': 'No auto-fixes yet',
    'mark.touchActions': 'Marking actions',
    'mark.editMarking': 'Edit marking',
    'mark.removeMarking': 'Remove marking',
    'mark.actionsLabel': '{marking}, marking actions',
    'mark.actionsInvalidLabel':
        '{marking}, marking actions. Invalid marking: {messages}',
    'mark.actionsWarningLabel':
        '{marking}, marking actions. Marking has a warning: {messages}',
    'mark.removeExplicitly': 'Use Remove marking to remove this marking.',

    'dualPane.available': 'Available',
    'dualPane.availableRegion': 'Available concepts',
    'dualPane.filterConcepts': 'Filter concepts...',
    'dualPane.currentMarking': 'Current Marking',
    'dualPane.currentMarkingRegion': 'Current marking',
    'dualPane.selectedList': 'Selected concepts list',
    'dualPane.empty': 'Select concepts from the left',
    'dualPane.auto': 'auto',

    'equivalency.confidence': 'Confidence',

    'a11y.suggestionAdded': '{label} added',
    'a11y.suggestionRemoved': '{label} removed',
    'a11y.selected': 'Selected {label}',
    'a11y.deselected': 'Deselected {label}',
    'a11y.selectedAll.one': 'Selected all {count} item',
    'a11y.selectedAll.other': 'Selected all {count} items',
    'a11y.clearedAll': 'Cleared all selections',
    'a11y.composer.count': '{count} suggestions',
    'a11y.composer.countOne': '1 suggestion',
    'a11y.composer.savesAs': 'Saves as {rendered}',
    'a11y.composer.set': 'Marking set to {rendered}',
    'a11y.composer.cleared': 'Marking cleared. Undo is available.',
    'a11y.markingRestored': 'Marking restored.',
    'a11y.lastEditUndone': 'Last edit undone.',
    'aria.clearMarking': 'Clear marking',
    'aria.clearWholeMarking': 'Clear the whole marking',
    'aria.undoClear': 'Undo clear',
    'aria.clearText': 'Clear text',
    'a11y.composer.notSaved': 'Not saved. {problem}',
    'a11y.composer.reverted': 'Changes discarded',
    'a11y.composer.confirmed': '{label} confirmed',
    'a11y.composer.replaced': '{label} replaces {old}',
    'a11y.composer.corrected': '{from} changed to {to}',

    'composer.savesAs': 'Saves as',
    'composer.notSaved': 'Not saved yet',
    'composer.nothing': 'Nothing yet',
    'composer.notRecognized': '\u201c{text}\u201d is not recognized.',
    'composer.nothingMore': 'Nothing more to add here',
    'composer.noReading': 'This does not read as one marking.',
    'composer.readFailed': 'This could not be read just now. Try again.',
    'composer.unverified':
        'This text could not be checked. The result shown may be out of date.',
    'composer.actionFailed': 'That change could not be applied. Try again.',
    'composer.unreadFirst':
        'Correct or remove \u201c{text}\u201d first. It is not recognized where you typed it.',
    'share.notShared':
        'Your entry is kept, but it has not reached the rest of the page yet.',
    'share.retryLeave': 'Leave the field to try again.',
    'composer.didYouMean': 'Did you mean {label}?',
    'composer.needs': 'Needs',
    'composer.categories': 'Category',
    'composer.previousCategory': 'Previous category',
    'composer.nextCategory': 'Next category',
    'composer.showAll': 'Show all',
    'composer.browse': 'Browse {category} ({count})',
    'composer.more': 'Show {count} more',
    'composer.noMatch': 'No matches for \u201c{query}\u201d',
    'composer.corrections': 'Corrections',
    'composer.brokenRule': '1 rule broken',
    'composer.brokenRules': '{count} rules broken',
    'composer.unavailable': 'Not available with the current marking',
    /**
     * A note on an option that stays selectable but would bring a requirement:
     * {names} are the engine's own words for what it would also need.
     */
    'choice.requiresHint': 'Also needs {names}',
    'composer.matched': 'matched {text}',
    /** After an edit left a category to its default, which goes unwritten. */
    'field.defaultFilled': '{category} is now {value}',
    'composer.action.remove': 'removes it',
    /** For a value the marking writes in one word with others: {text} is it. */
    'composer.action.removeAttached': 'removes {text}',
    'composer.action.replace': 'replaces {label}',
    'composer.inferred': 'inferred',
    'composer.reordered': 'reordered',
    'composer.moreChanges': '+{count} more',
    'composer.readAs': '{from} reads as {to}',
    /** Between two "reads as" notes on the result row. */
    'composer.readAsSeparator': '; ',
    /** Between the concepts an "Also needs {names}" note names. */
    'choice.namesSeparator': ' / ',
    /** Between the sentences of one announcement. */
    'a11y.sentenceSeparator': '. ',
    'composer.changeAdded': '+ {label}',
    'composer.changeRemoved': '\u2212 {label}',
    'composer.useCorrection': 'Use {label} for \u201c{text}\u201d',
    'composer.done': 'Done',
    'composer.cancel': 'Cancel',

    'fix.heading': 'Ways to fix',

    'translate.notCarried': 'Not carried',
    'translate.notSelected': 'Not selected',
    'translate.forbidden': 'The crosswalk forbids translating this marking.',
    'translate.invalidSource':
        'The marking does not read, so it was not translated.',
    'translate.targetInvalid': 'The translated marking does not stand.',
    'translate.failed': 'The marking could not be translated.',
    'translate.disposition.review': 'needs review',
    'translate.disposition.omit': 'omitted',
    'translate.disposition.forbid': 'forbidden',
    'translate.disposition.unmapped': 'no mapping',
    'translate.disposition.not-selected': 'not selected',
} as const;

type LocaleKeys = keyof typeof defaultLocale;
type LocaleMap = Record<LocaleKeys, string>;

let _locale: LocaleMap = { ...defaultLocale };

/** Merge custom translations into the active locale, overriding matching keys. */
export function setLocale(locale: Partial<LocaleMap>): void {
    _locale = { ..._locale, ...locale };
}

/** Restore the active locale to the built-in English defaults. */
export function resetLocale(): void {
    _locale = { ...defaultLocale };
}

/**
 * Look up a translated string by key, returning the key itself if no
 * translation exists.
 */
export function t(key: string): string {
    return key in _locale ? _locale[key as LocaleKeys] : key;
}

/**
 * Put each `{name}` of `template` in its place, leaving a slot with no value as
 * written.
 *
 * @param template - A translated message, usually from {@link t}
 * @param values - The value for each slot, by name
 */
export function fill(
    template: string,
    values: Readonly<Record<string, string>>,
): string {
    return template.replace(/\{(\w+)\}/g, (slot, name: string) =>
        Object.hasOwn(values, name) ? values[name] : slot,
    );
}
