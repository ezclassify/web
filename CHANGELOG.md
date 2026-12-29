# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0-rc.0]

Web components for security markings and sensitivity labels: fields, pickers and
document banners that check a marking as the author types and combine the markings
on a document's parts into its banner. They work in plain HTML and through bindings
for three frameworks, all licensed under Apache-2.0.

| Package               | Use it with                         |
| --------------------- | ----------------------------------- |
| `@ezclassify/ui`      | Any web page                        |
| `@ezclassify/react`   | React 18 and 19                     |
| `@ezclassify/vue`     | Vue 3.3 or newer                    |
| `@ezclassify/angular` | Angular 20.3.34 or newer, 21 and 22 |

Install the components, the binding for your framework and the REST client:

```sh
npm install @ezclassify/ui@1.0.0-rc.0 @ezclassify/react@1.0.0-rc.0 @ezclassify/rest-client@1.0.0-rc.0
```

Quickstarts: [React](https://ezclassify.com/docs/quickstart-react) ·
[Vue](https://ezclassify.com/docs/quickstart-vue) ·
[Angular](https://ezclassify.com/docs/quickstart-angular) ·
[Plain JavaScript](https://ezclassify.com/docs/quickstart-vanilla)

Things to know:

- The components contain no engine. They show what an EzClassify Runtime answers.
- To reopen a saved marking exactly as the author left it, save both `rendered` and
  `assertions`. The quickstarts show how.

## [1.0.0]

The first official release. Apache-2.0 UI components and the React, Vue, and
Angular integrations for EzClassify: `@ezclassify/ui`, `@ezclassify/react`,
`@ezclassify/vue`, and `@ezclassify/angular`. This is the
presentation layer. It contains no classification engine and no enterprise
schemes; every package works against an engine-compatible adapter you provide.
