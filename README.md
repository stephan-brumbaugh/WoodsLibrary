# The Woodshop Library

A static website (GitHub Pages) for the woodworking catalogue. It shows every Drive file on wooden bookcases (covers or spines), searches the catalogue's 10,673 topic entries, and can pick a random project by skill level. The shelf look is borrowed from Ex Libris.

No server and no build step. The site reads the catalogue Google Sheet directly in the visitor's browser. If that fails, it uses the saved copy in `data/catalogue.json`.

## What's in the folder

| Path | What it is |
|---|---|
| `index.html`, `css/`, `js/` | The site |
| `js/config.js` | Site title, Sheet ID, default bookcases, built-in decorations |
| `layout.json` | Your arrangement: bookcases, order, spine/cover, labels, decorations |
| `data/catalogue.json` | Offline snapshot of the Sheet (599 files, 10,673 entries, Nov 30 2026) |
| `decor/` | Decoration pictures. Add your own PNG/GIF/SVG here |
| `covers/` | Cover pictures saved by the **Fetch covers** action (created on its first run) |
| `.github/workflows/covers.yml` | The **Fetch covers** action |
| `tools/fetch_covers.py` | The script that action runs |
| `tools/build_snapshot.py` | Rebuilds `data/catalogue.json` from a downloaded copy of the Sheet |
| `vendor/` | SortableJS (drag and drop for edit mode), MIT licence |

## One-time setup

1. **Share the Sheet.** Open the *Woodworking Catalogue* Sheet. Click **Share**, then under **General access** choose **Anyone with the link**, role **Viewer**. The site can't read it otherwise. It will still work from the snapshot, but newly scanned files won't appear.
2. **Create the repository.** On GitHub, click **New repository**. Name it something like `woodshop-library` and make it **Public**. Free accounts need a public repo for Pages.
3. **Upload the files.** In the new repo, click **Add file → Upload files**. Drag in *everything inside* the `woodshelf` folder: the files and the folders, not the folder itself. `index.html` must sit at the top level of the repo. Then click **Commit changes**.
4. **Turn on Pages.** Go to **Settings → Pages**. Under *Build and deployment*, set **Source** to *Deploy from a branch*, **Branch** to `main`, and folder to `/ (root)`. Click **Save**.
5. After a minute or two the site is at `https://stephan-brumbaugh.github.io/woodshop-library/`. The footer shows **"Catalogue read live from the Google Sheet."** when the live connection is working. If it says *snapshot*, the yellow line under it gives the reason.

## Covers

Asking Google Drive for ~600 thumbnails at once makes it refuse some of them, so the site keeps its own copies in `covers/`:

1. Go to the repo's **Actions** tab. If asked, click **I understand my workflows, go ahead and enable them**.
2. Click **Fetch covers** → **Run workflow** → **Run workflow**. The first run takes roughly 10–40 minutes.
3. It commits the pictures to `covers/`, and the site uses them about a minute later. It runs again every Monday to pick up new files.

For each file, it tries Drive's thumbnail first, then Drive's image server. If both fail, it downloads the file and draws its first page. Files it still can't get, such as the unreadable *Popular Woodworking No. 114*, are listed under `"failed"` in `covers/index.json`. Those keep the generated cover. To retry them, run the action with **Try again for files that had no cover last time** ticked.

## Arranging the shelves and adding decorations

1. Open the site with `?edit` on the end, for example `…/woodshop-library/?edit`.
2. Use the editing controls:
   - **Drag** books to reorder them, or to move them between bookcases.
   - **Select:** click an item, Shift-click to select a range, or Ctrl/⌘-click to add to the selection. Selected items move together.
   - **Keys:** **S** shows the spine, **C** shows the cover, **Enter** starts a new shelf after the selection, **Delete** removes a label, decoration or space.
   - **Side panel:** add shelf breaks, empty shelves, spaces, labels and decorations. Set a decoration's size, caption, link and how high it hangs.
   - **Each bookcase:** the bar above it lets you rename it and set its wood, spines/covers default, sort order and Drive folder. That folder decides where *new* files go.
3. Your work is saved as a draft **in that browser only**. To publish it, click **Export layout.json**. Then in GitHub, use **Add file → Upload files** to upload it over the old `layout.json` and commit.
4. **Your own pictures:** upload them into `decor/`, then in edit mode use **Other picture…** and type `decor/yourfile.png`.

## New files from the Drive scanner

When the Apps Script scanner adds rows to the Sheet, the site picks them up on the next page load. Each new file goes at the end of the bookcase whose **Drive folder** matches. If none matches, it goes into a **New Arrivals** bookcase. New files show their filename only until their contents are catalogued.

## Skill levels

Skill levels marked * are **guesses from the title** made by `js/skill.js`. For example, "cutting board" or "birdhouse" is rated Beginner, a "bookcase" or "trestle table" Intermediate, and a "highboy" or "Windsor chair" Advanced. Expect mistakes.

To replace a guess, add a column headed **Skill level** to the Topics tab in row 5, the header row. Fill it with *Beginner*, *Intermediate* or *Advanced*. The site uses that value, without the *, wherever it's filled in. A **Skill level** column on the Files tab sets a level for every entry in that file. *Skill*, *Complexity* and *Difficulty* also work as headers. If the Sheet's table range doesn't include the new column, widen the table first: click the table name, then **Edit table range**.

## Refreshing the offline snapshot (optional)

The snapshot is only a fallback, so do this now and then:

1. In the Sheet, choose **File → Download → Microsoft Excel (.xlsx)**.
2. Run:
   ```
   pip install openpyxl
   python tools/build_snapshot.py "Woodworking Catalogue.xlsx"
   ```
3. To add the raw contents-page text, also pass `--package Woodworking_Catalogue.json` from the full database ZIP. Search then also finds words that appear only in contents text, shown as "Mentioned in the contents text…".
4. Upload the new `data/catalogue.json` to the repo.

## What has and hasn't been checked

**Tested here** in headless Chromium against the real Sheet export:

- Rendering of all 598 files (`.DS_Store` is hidden).
- Search, filters, file cards, the random picker and the phone layout.
- Edit mode: drag, selection and draft saving.
- Falling back to the snapshot.
- Reading the live Sheet, using a *simulated* Google response that contained one fake scanner row.

**Not yet tested:**

- **The Fetch covers action against real Google and GitHub.** It was tested only with simulated responses.
- **Mixed column types.** Google's Sheet-reading service can drop the less common value type in a column, for example a few text page numbers in a column of numbers. If page numbers go missing live but appear with `?snapshot` added to the address, that's why.
- **The Apps Script scanner.** It is still not authorized, and this site doesn't change that.
