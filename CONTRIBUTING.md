# Contributing to Vouchsafe

Thanks for helping. Vouchsafe answers security questions in a company's name, to people deciding whether to trust it. Changes that keep it honest (every answer one a person approved), careful with documents (nothing shared without a yes) and simple to run are the easiest to accept.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. Run `npm install` once. The only package is Anthropic's official SDK, used only if you add a Claude key; everything else uses what comes with Node.

```bash
npm run dev     # the dashboard at http://localhost:8080
npm test        # matching, Excel files, the trust page and downloads
npm run build   # after changing src/, copy it into the demo
```

How it fits together:

| Path | What it does |
| --- | --- |
| `server.mjs` | The HTTP routes: the dashboard, the trust page, its request form and download links. |
| `src/core.js` | The answer library, questionnaires, documents, access requests and the dashboard's routes. |
| `src/match.js` | Matching a buyer's question to your answers by their words, and finding the questions in a sheet. |
| `src/xlsx.js` | Reading and writing Excel files, with no dependencies. |
| `src/pages.js` | The public trust page and the download page. |
| `src/claude.js` | Optional: Claude picks among your answers for harder questions. |
| `src/sim.js` | A made-up software company, for the demo and the tests. |
| `site/app/` | The dashboard. Also the demo. |
| `test/` | Tests using Node's built-in test runner. |

## Guidelines

- **Every answer is one a person approved.** Vouchsafe matches; it never writes an answer, and nothing goes into a buyer's file until someone approves it.
- **Documents go out only on a yes.** Files marked "on request" are sent only after a person approves, with a link that runs out.
- **The trust page shows only what you chose.** Nothing from the library is public unless you wrote a short version for it.
- **One dependency, and only for Claude.** Everything else uses Node.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [GNU Affero General Public Licence, version 3](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
