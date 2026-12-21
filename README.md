# Resume Studio

A resume generator on GitHub Pages: https://kjain1234.github.io/resume/

Pick a role preset, move the technology sliders, or paste a job posting, and it builds a one-page, ATS-friendly resume you can download as a PDF.

## Files

| File | What it is |
|---|---|
| `index.html`, `app.js`, `style.css` | The app |
| `data.json` | Your resume data: profile, experience bullets, skills, certifications, presets |
| `vendor/` | docx library (MIT license) used for the Word download |
| `fonts/` | Carlito font (SIL Open Font License), so PDFs look the same everywhere |
| `.nojekyll` | Tells GitHub Pages to serve the files as they are |

Note: the repo is public, so `data.json` (including your phone and email) can be seen by anyone who opens the repo.

## Everyday use

- **Generate:** pick a preset (RCA / CPQ, Service Cloud, DevOps / Copado, General), or move the sliders. 0 hides a technology and 5 makes it the focus. The badge shows whether the resume still fits on one page.
- **Match a job:** paste the posting and click *Match to posting*. The sliders and headline adjust, and the site lists terms in the posting that your resume does not mention yet.
- **Download PDF:** click *Download PDF* and choose **Save as PDF**. Under *More settings*, untick *Headers and footers*.
- **Download Word:** click *Download Word* to get an editable .docx with the same content.
- **Add skills or achievements:** use the Skills and Experience tabs, and tag each one with technologies so it shows up when those are weighted.
- **Save a preset:** after tuning sliders, headline and summary, click *Save as preset*.

## Saving

Changes save in your browser automatically. To keep them permanently and on other devices, open **Save and sync** and click **Save to GitHub**. That needs a token, created once:

GitHub > Settings > Developer settings > Personal access tokens > Fine-grained tokens > Generate new token
- Repository access: *Only select repositories* > `resume`
- Permissions: *Contents* > *Read and write*

Without a token you can still use *Download data file* and upload `data.json` to the repo yourself.

## How the generator chooses content

- Each bullet has technology tags, a priority (0 to 5) and an optional *Always show* flag.
- Score = priority + 2 x (the highest weight among its tags). Each job shows its top N bullets, in the order you listed them.
- Skills and certifications are sorted by weight. A skill whose tags are all at 0 is hidden; a skill with no tags always shows.
- `{years}` in the summary is worked out from your career start date, and `{top3}` lists your three highest-weighted products.
