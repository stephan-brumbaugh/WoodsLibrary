// Site settings. Edit these, commit, and GitHub Pages republishes the site.
export const CONFIG = {
  siteTitle: 'The Woodshop Library',
  tagline: 'Magazines, books and plans from the shop archive',

  // The live catalogue. The Sheet must be shared "Anyone with the link — Viewer".
  spreadsheetId: '10mrjkAJ132oyz8acsF80VDGkaHMZqhiitY_cVC_BNLI',
  filesTab: 'Files',
  topicsTab: 'Topics',
  headerRow: 5, // header row number in both tabs

  // 'live' = read the Sheet, fall back to data/catalogue.json if that fails.
  // 'snapshot' = only use data/catalogue.json.
  dataMode: 'live',
  liveTimeoutMs: 15000,

  // Cover images: Google Drive's thumbnail service (works for files shared "anyone with the link").
  // {id} and {w} are filled in. Set to '' to use generated covers only.
  coverUrl: 'https://drive.google.com/thumbnail?id={id}&sz=w{w}',
  coverUrlAlt: 'https://lh3.googleusercontent.com/d/{id}=w{w}',
  // Covers saved in the repository by the "Fetch covers" GitHub Action. These are tried first.
  localCoversDir: 'covers/',

  // Files with these types are never shown on the shelves (still searchable if listed in searchHiddenTypes = false).
  hiddenTypes: ['DS_Store'],

  // Default bookcases, used for any folder not already arranged in layout.json.
  // Matched by the start of the folder path; first match wins.
  defaultCases: [
    { id: 'books', title: 'Books & Guides', folder: 'Woodworking/Books and Guides', theme: 'walnut', display: 'cover' },
    { id: 'fww', title: 'Fine Woodworking', folder: 'Woodworking/Magazines/Fine Woodworking', theme: 'mahogany', display: 'spine' },
    { id: 'pw', title: 'Popular Woodworking', folder: 'Woodworking/Magazines/Popular Woodworking', theme: 'navy', display: 'spine' },
    { id: 'mags', title: 'Assorted Magazines', folder: 'Woodworking/Magazines', theme: 'oak', display: 'cover' },
    { id: 'manuals', title: 'Tool Manuals', folder: 'Woodworking/Manuals', theme: 'green', display: 'cover' },
    { id: 'posters', title: 'Posters & Charts', folder: 'Woodworking/Posters', theme: 'birch', display: 'cover' },
    { id: 'textbooks', title: 'Textbooks', folder: 'Woodworking/Textbooks', theme: 'oak', display: 'cover' },
    { id: 'plans', title: 'Plans', folder: 'Woodworking/Purchased Plans', theme: 'industrial', display: 'cover' },
    { id: 'cnc', title: 'CNC Files', folder: 'Woodworking/CNC Files', theme: 'ebony', display: 'cover' },
    { id: 'other', title: 'New Arrivals', folder: '', theme: 'birch', display: 'cover' },
  ],

  // Built-in decorations offered in edit mode (any image URL or repo path also works).
  decorations: [
    { src: 'decor/plant.svg', label: 'Potted plant' },
    { src: 'decor/pencils.svg', label: 'Pencil jar' },
    { src: 'decor/plane.svg', label: 'Hand plane' },
    { src: 'decor/mallet.svg', label: 'Mallet' },
    { src: 'decor/square.svg', label: 'Try square' },
    { src: 'decor/lamp.svg', label: 'Desk lamp' },
  ],
};
