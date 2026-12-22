<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/vouchsafe-logo-on-dark.svg">
    <img src="assets/brand/vouchsafe-logo.svg" alt="Vouchsafe" width="240">
  </picture>
</p>

<p align="center"><b>Security questionnaires and a trust page.</b><br>For small software companies selling to bigger ones. Keep one library of approved answers, drop in a buyer's Excel or CSV questionnaire and get it back with your answers filled in, and give buyers a trust page where they read your controls and ask for your SOC 2 report. You host it.</p>

<p align="center">
  <a href="https://amancollective.github.io/vouchsafe/app/"><b>Try the demo</b></a> ·
  <a href="#install-it">Install it</a> ·
  <a href="#answering-a-questionnaire">Answering a questionnaire</a> ·
  <a href="#the-trust-page">The trust page</a>
</p>

![Vouchsafe's page for a made-up questionnaire from Northwind Health with 16 questions: 13 drafted from the library, one to check and two that need an answer. "Is customer data encrypted when it is stored?" is drafted with the library answer about AES-256 encryption, and "How frequently are user access reviews performed?" is marked to check.](docs/example.png)

## What it does

The deal is close, then a 200-row spreadsheet arrives. Most of the questions you've answered before, in other words. Vouchsafe keeps those answers in one place and reuses them:

1. **One answer library.** Each answer is written once, with its topic, who owns it, the document that backs it up, and who approved it and when. Answers come up for review after 12 months (or what you set), and an answer due for review is never drafted without a check.
2. **Questionnaires in, answered.** Upload the buyer's `.xlsx` or `.csv` file. Vouchsafe finds the sheet and the question column, drafts each question from the library, and marks each one **Drafted**, **Check** or **Needs an answer**.
3. **Same question, other words.** "Is data encrypted when stored?", "Describe your encryption at rest controls" and "What cryptographic protection applies to persisted customer data?" all match the same answer. Vouchsafe cuts words to their stems and knows common security terms (2FA and MFA, pen test and penetration test, RTO and recovery time objective, and so on). You can add other wordings to any answer.
4. **You approve, it fills in the file.** Approve all good drafts at once, check the rest, and write the missing ones (and save them to the library for next time). **Download answered file** gives you the buyer's rows and columns back with approved answers in the answer column.
5. **A trust page** at `/trust`: short versions of the answers you choose to show, documents anyone can download, documents "on request", your subprocessors and your security contact. Buyers ask for documents with a short form and agree to keep them confidential. You approve each request; they get an email with a link that works for 7 days (or what you set), and you can stop it early.

**Tested how.** Matching (other wordings, close calls, answers due for review), reading Excel files made by Excel's own format (with shared strings, several sheets and a title above the header), finding the question and answer columns, writing the answered file back as Excel and CSV, approvals, the library import, Claude's picks, the trust page (what it shows and hides), requests, emailed links, expired and stopped links, and the server's routes are tested in [test/](test/). **It hasn't been run with a real buyer's questionnaire yet.** Big buyers' spreadsheets vary a lot; if one isn't read right, please [open an issue](https://github.com/amancollective/vouchsafe/issues) describing its layout (not its contents).

[Try the demo](https://amancollective.github.io/vouchsafe/app/). It runs the real code in your browser, with a made-up software company, a questionnaire waiting for review, a trust page and two document requests. Nothing is sent.

## Install it

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone https://github.com/amancollective/vouchsafe.git
cd vouchsafe
npm ci
npm start
```

Open [http://localhost:8080](http://localhost:8080). Without a password, the dashboard only answers on that computer. The only package `npm ci` installs is the official Anthropic SDK, which is used only if you add a Claude key.

**On Render:** fork this repository, then in [Render](https://render.com) choose **New**, then **Blueprint**, and pick your fork. Set `VOUCHSAFE_PUBLIC_URL` to the address Render gives you (or your own domain, such as `trust.yourcompany.com`). Your answers and documents are kept on a disk, which needs one of Render's paid plans. Sign in with the `VOUCHSAFE_PASSWORD` that Render made for you, under **Environment**.

**With Docker:**

```bash
docker build -t vouchsafe .
docker run -d -p 8080:8080 -v vouchsafe-data:/data \
  -e VOUCHSAFE_PASSWORD='choose-a-long-password' \
  -e VOUCHSAFE_PUBLIC_URL='https://trust.yourcompany.com' \
  vouchsafe
```

For the trust page, it must be reachable on `https` from the internet. Set `VOUCHSAFE_TRUST_PROXY=1` behind a proxy on another machine.

## Answering a questionnaire

1. **Fill the library first.** Add answers one by one under **Answer library**, or import a CSV with `question` and `answer` columns (and `topic`, `other_wordings` separated by `|`, `owner`, `evidence` if you have them). An old spreadsheet of answers works, but read each answer before you import it: importing counts as approving.
2. **Upload the questionnaire** under **Questionnaires**. Vouchsafe looks for a header such as "Question" and an answer column such as "Response" or "Answer". Without one, it takes the column where most cells are questions, and the first mostly empty column to its right for answers.
3. **Review.** **Drafted** answers matched well; approve them all at once or one by one. **Check** means the wording only partly matched, two answers fit about as well, Claude picked it, or the answer is due for review. **Needs an answer** means nothing in your library fits.
4. **Download the answered file** and send it to the buyer. Questions that aren't approved stay blank.

**What comes back.** The same rows and columns, with answers in the answer column. Vouchsafe keeps the cells, not the buyer's formatting: colours, column widths, merged cells, other sheets and drop-down lists aren't kept. For portals (a buyer's website instead of a file), copy the questions into a spreadsheet, upload it, and paste the answers back.

**How well it matches** is set under **Settings**: drafts from a match of 0.6 and up, asks you to check from 0.3. Lower them to draft more, raise them to check more.

**Claude (optional).** Add a [Claude API key](https://platform.claude.com) under **Settings**, and choose the model by pasting its model ID from [Anthropic's model list](https://platform.claude.com/docs/en/about-claude/models/overview). For questions word matching can't settle, Claude reads the question and your five closest library answers and says which one answers it, or that none does. It never writes or changes an answer, and its pick is marked **Check** for a person to approve. Vouchsafe asks at low effort, with Anthropic's server-side fallback turned on so a declined request is retried on another model. Each of those questions, and the library answers that might fit, are sent to Anthropic's API; check that fits your own data rules.

## The trust page

Open it under **Trust page**, write a few words for the top, and choose what shows:

- **Controls:** tick "Show a short version on the trust page" on a library answer and write one plain sentence for buyers. Nothing else from the library is public.
- **Documents:** upload each one (up to 15 MB) as **Anyone can download**, **On request** or **Not on the trust page**.
- **Subprocessors:** one per line, as `company | what for | where`.

**Requests.** When a buyer asks for documents, they appear under **Requests** with their name, work email, company and reason. Check who they are, then **Approve and send** or **Decline**. With mail set up under **Settings**, they get an email with the link; without it, Vouchsafe gives you the link to send yourself. Links work for 7 days by default, show only the documents they asked for, and can be stopped at any time. Downloads are counted.

The confidentiality box on the form is the buyer's own promise. It isn't a signed NDA; if you need one, send it before you approve.

## Settings

| Setting | What it does |
| --- | --- |
| `VOUCHSAFE_PASSWORD` | Your dashboard password. Needed on any server. |
| `VOUCHSAFE_PUBLIC_URL` | The `https` address of Vouchsafe, for links in emails. |
| `VOUCHSAFE_SECRET` | Optional. Encrypts your mail password and Claude key, and signs sign-ins. Without it Vouchsafe makes one and keeps it in the data folder. |
| `VOUCHSAFE_DATA_DIR` | Where everything is kept. Default `./data`. |
| `VOUCHSAFE_TRUST_PROXY` | Set to `1` behind a proxy such as Render's. |
| `PORT`, `HOST` | Where to listen. Default `127.0.0.1:8080`; use `HOST=0.0.0.0` on a server. |

Your company, review period, matching levels, mail and Claude are set in the dashboard.

**What's kept.** In the data folder, `vouchsafe.json` holds the library, questionnaires (with the buyer's file contents), requests and logs, with your mail password and Claude key encrypted; `files/` holds your documents. Keep the folder private and back it up.

## Making changes

```bash
npm test        # matching, Excel files, the trust page and downloads
npm run build   # copy src/ into the demo after you change it
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Want help?

Vouchsafe is made by **Aman Dudeja**. If you'd like it set up for your company, get in touch at **[amandudeja.com](https://amandudeja.com)**.

## Licence

Vouchsafe is released under the [GNU Affero General Public Licence, version 3](LICENSE). If you offer a changed version to others as a service, you must share your changes under the same licence.

The fonts are under the SIL Open Font Licence (see [site/fonts](site/fonts/README.md)). The demo's company, buyers, answers and documents are made up. Vouchsafe helps you answer questionnaires; it isn't an audit and doesn't make you compliant with anything. SOC 2 is a framework of the AICPA, Excel is a trademark of Microsoft, and Claude and Anthropic are trademarks of their owner; Vouchsafe isn't made by or connected with any of them. The Vouchsafe name and logo identify this project; see [docs/brand.md](docs/brand.md) for how to use them.

## Contributing

Bug reports, ideas and fixes are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
