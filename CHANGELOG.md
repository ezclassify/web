# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0-rc.1]

Release candidate of `@ezclassify/ui` and its React, Vue and Angular integrations.

- Compound tokens: values a scheme writes as one word appear as one highlighted
  span and one chip, with one tooltip. Removing one of the values removes them
  all. Replacing one keeps the others. Typing the word, or its name, offers it as
  one choice.
- Tab and Enter finish a word only when it begins exactly one offered choice. A
  misspelled word is corrected only when one choice matches it where it was typed.
  Other text the scheme does not recognize stays as typed, with its error.
- An overall marking is not valid while one of its parts is refused, and the banner
  names the parts to correct. Facts from a refused marking keep `refused: true`, and
  an access check does not accept them.
- When removing a value leaves a category at a default the marking does not write,
  the default's chip or option says so in its tooltip and accessible name.

Applications that save markings: save both `rendered` and `assertions` from
`store.get(id)`. To reopen, call `seedRendered`, then `seedAssertions`. A marking
that was not valid when saved opens as not valid until the author corrects it.

## [1.0.0-rc.0]

First release candidate of `@ezclassify/ui` and its React, Vue, and Angular
integrations. The components render marking fields, banners, and suggestions
reported by a compatible Runtime adapter.

## [1.0.0]

The first public release. Apache-2.0 UI components and the React, Vue, and
Angular integrations for EzClassify: `@ezclassify/ui`, `@ezclassify/react`,
`@ezclassify/vue`, and `@ezclassify/angular`. This is the
presentation layer. It contains no classification engine and no enterprise
schemes; every package works against an engine-compatible adapter you provide.
