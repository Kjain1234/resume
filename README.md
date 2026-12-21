# Resume Studio

A private resume generator for GitHub Pages. Pick a role preset, move the technology sliders, or paste a job posting, and it builds a one-page, ATS-friendly resume that you download as a PDF.

Your resume data (contact details, bullets, skills) is never stored in readable form here. It lives in `data.enc.json`, encrypted with your passphrase (PBKDF2 + AES-256-GCM), and it is only decrypted inside your browser. Anyone else who opens the site sees a locked screen.

## Files

| File | What it is |
|---|---|
| `index.html`, `app.js`, `style.css` | The app |
| `fonts/` | Carlito font (SIL Open Font License), so PDFs look the same on every computer |
| `data.enc.json` | Your encrypted resume data (created by the app; not here until your first save) |
| `.nojekyll` | Tells GitHub Pages to serve the files as they are |

**Never commit `resume-data.json`**: that is the readable version. `.gitignore` blocks it.

## One-time setup

1. **Create a repository** on GitHub, for example `resume`. On a free GitHub account it must be public for Pages to work. That is fine, because your data is encrypted.
2. **Upload these files** to the repo (Add file > Upload files), keeping the `fonts` folder.
3. **Turn on Pages:** Settings > Pages > Source: *Deploy from a branch* > Branch: `main`, folder `/ (root)` > Save. After a minute your site is at `https://<your-username>.github.io/resume/`.
4. **Open the site**, expand *First-time setup*, choose your `resume-data.json`, and pick a passphrase of 12+ characters. **Write the passphrase down somewhere safe. It cannot be recovered.**
5. **Create a token** so the site can save to the repo: GitHub > Settings > Developer settings > Fine-grained tokens > Generate new token.
   - Repository access: *Only select repositories* > your resume repo
   - Permissions: *Contents* > *Read and write*
6. In the site, open **Save and sync**, enter `your-username/resume` and the token, tick *Remember token*, and click **Save data.enc.json to GitHub**.
7. Delete your local `resume-data.json`, or keep it somewhere private.

## Everyday use

- **Generate:** pick a preset (RCA / CPQ, Service Cloud, DevOps / Copado, General), or move the sliders. 0 hides a technology and 5 makes it the focus. The badge shows whether the resume still fits on one page.
- **Match a job:** paste the posting and click *Match to posting*. The sliders and headline adjust, and the site lists any terms in the posting that your resume does not mention yet.
- **Download PDF:** click *Download PDF* and choose **Save as PDF** in the print window. In the print settings, turn off *Headers and footers* if your browser shows them.
- **Add skills or achievements:** use the Skills and Experience tabs. Tag each one with technologies so it appears when those are weighted.
- **Save:** changes are saved in your browser automatically. Click *Save data.enc.json to GitHub* to keep them online and on your other devices.
- **Save a preset:** after tuning the sliders, headline and summary, click *Save as preset*.

## How the generator chooses content

- Each bullet has technology tags, a priority (0 to 5) and an optional *Always show* flag.
- Score = priority + 2 x (the highest weight among its tags). Untagged bullets count as medium relevance.
- Each job shows its top N bullets (*Bullets to show*), in the order you listed them.
- Skills and certifications are sorted by weight. A skill whose tags are all at 0 is hidden; a skill with no tags always shows.
- `{years}` in the summary is worked out from your career start date, and `{top3}` lists your three highest-weighted products.
