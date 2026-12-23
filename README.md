# SongBook

A personal songbook for lyrics, chords and tabs. It is an installable web app
(PWA): open it in Chrome on Android (or Safari on iPhone/iPad) and add it to the
home screen. Songs are stored on the device only.

No build step and no dependencies: plain HTML, CSS and JavaScript modules.

## What it does (step 1)

- Import plain text song files (`.txt`), one or many at a time. UTF-8 and
  Windows-1251 (Cyrillic) files are both read correctly.
- On Android, once installed, you can also **share** a text file (or text from
  another app) to SongBook from the share menu.
- Chords are shown on their own line above the lyrics. On a narrow screen the
  lines wrap between words and every chord stays over its syllable.
- Optional **bar mode**: lines written with `|` are shown as bars, each bar with
  its chords on top and its lyrics below. Turn it off with the **Bars** button.
- Time signatures, including changes in the middle of a song.
- Plain text (ASCII) guitar tabs, shown in a fixed-width block.
- Text size buttons, an **Original text** view, light and dark themes, works
  offline.

### Chords only

Songs with labelled sections (`[Intro]`, `[Verse]`, `[A]`…) have a **Chords
only** button: the sections one under the other, four bars to a row, without
lyrics or tabs. It follows Transpose and the text size, and it stays on for
other songs until you turn it off.

- The bars are the ones marked with `|`. Chords without bar lines get a bar
  each, and a note on top says so.
- A section written without chords (`[Chorus]` the second time, or `[Verse 2]`)
  takes them from the earlier section of the same name, and says so.

## Library (step 2)

- **Search** box on the library screen. It looks in titles, artists, albums,
  tags and lyrics (chords are left out). Upper/lower case, accents and ё/е don't matter.
  For a lyrics match the matching line is shown under the song.
- **Tags**: on a song's page tap **+ Tag** to add one, **×** to remove it. Tap
  a tag above the library list to show only those songs. A `Tags: rock, slow`
  line in the file header adds tags on import.
- **Last used** and **Last added** rows on top of the song list: the last 10
  songs you opened and the last 10 you added. They hide while you search or filter.
- **Album**: type it in the **Album** box when you edit a song (names already
  used are suggested), or put an `Album: …` line in the file header. Pick an
  album above the song list to show only its songs, or tap the album on a
  song's page. Albums are told apart by name only, whoever the artist is.
- **Sort** by title, artist or recently added.
- **Artists** tab next to Songs: every artist with their number of songs. Tap
  one for a page with all their songs; the artist's name on a song's page opens
  the same page. Different upper/lower case or accents count as one artist.
  Songs without an artist are together at the end of the list.
- **Backup**: **Export library** saves every song (text, tags) to one
  `songbook-library-YYYY-MM-DD.json` file. **Import backup** reads such a file
  on this or another device. Nothing is deleted on import: new songs are
  added, a song that is already there is updated only if the backup's copy is
  newer, and a song with the same text is not added twice.

## Song file format

Everything is optional except the lyrics. A minimal file is just chords above
lyrics, the way most chord sheets are written.

```
Title: Morning Road
Artist: SongBook Demo
Key: G
Time: 4/4
Tempo: 96
Capo: 2

[Verse 1]
G              D/F#
Walking down the morning road
Em                 C
Carry what I cannot hold
```

**Header.** `Title`, `Artist`, `Key`, `Time`, `Tempo` (or `BPM`), `Capo`,
`Tuning`, `Album`, `Year`, `Tags` lines at the top of the file. Without a title the
file name is used; a file called `Artist - Title.txt` fills in both.

**Sections.** `[Verse 1]`, `[Chorus]`, `[Bridge]`… on their own line, or plain
`Verse:`, `Chorus:`, `Intro`, `Outro`, `Solo`…. Letters work too: `[A]`, `[B]`,
`A:` or `Section A`.

**Chords above lyrics.** A line made only of chords is placed over the next
line. Chord-only lines (e.g. an intro) are fine too. Supported chord names
include `C`, `Am`, `F#m7`, `Bb`, `Dsus4`, `Cmaj7`, `Cadd9`, `G/B`, `E7(#9)`,
`N.C.`.

### Known templates

Files saved from some sites are recognised by their layout when they are
imported, shared to the app or pasted into the editor. Only the useful parts
are kept, rewritten in the format above.

- **akordite.com**: `Заглавие` becomes the title, `Изпълнител` the artist, and
  everything below `--- Текст и акорди ---` the song. The `Източник` (link) and
  `Изпратил` (sender) lines are left out. `Соло`, `Припев`, `Куплет`… alone on
  a line become section labels.

- **Ultimate Guitar PDF** (the site's *Download PDF*): these hold only pictures
  of the pages, so the print is read by comparing it with the fonts the site
  uses. This happens on the device and works offline. Title, artist, chords,
  lyrics, tabs and strumming patterns (as `{strum: …}` lines) are taken; words
  like *Ukulele* or *Chords* after the title are left out. After reading,
  the app asks whether to keep the PDF attached to the song, to compare with,
  or to keep only the song. Any other PDF is always attached.

To add another one, see `js/templates.js`.

### Bars

Use `|` to mark bars. Any of these work:

```
| D            | A               | Bm        G   | D     |
| Little light | dancing in the  | window of my  | room  |
```

Bars on both lines: the chord bars and lyric bars are matched one by one.

```
| G            | C          |
  Walking down   the road
```

Bars only on the chord line: the lyrics are cut at the same columns (never in
the middle of a word).

```
G             C
Walking down | the road
```

Bars only in the lyrics: each chord goes to the bar it is written over.

```
| G | D/F# | Em | C |
```

Chords only, e.g. for an intro or solo. Use `%` for "repeat the previous bar"
and `|:` … `:|` for repeat signs.

A repeat is played twice unless you say otherwise. Write the count right after
the end sign and it is shown there, also in **Chords only**:

```
|: Am7 | Dm7 | G7 | Cmaj7 :| x4
```

First and second endings: write `1.` and `2.` at the start of their bars, on
the chord line.

```
|: Cmaj7 Am7 | Dm7 G7 | 1. Em7 A7 :| 2. C6 |
```

### Time signatures

Set the starting one in the header (`Time: 4/4`). To change it in the middle of
a song, either put it at the start of a bar or on its own line:

```
| 3/4 D   | G   | A   |
{time: 6/8}
Time: 4/4
```

The first line changes to 3/4 at the start of a bar; the next two are
standalone changes (both spellings work).

The new time signature is shown at the first bar where it applies.

### Tabs

Lines that look like tab staves (`e|---0---3---|`) are grouped into a tab
block automatically. For anything else that must keep its exact spacing, wrap
it like this:

```
{start_of_tab}
  any text, spacing kept as is
{end_of_tab}
```

## Attachments and musician tools (step 3)

- **Attachments**: on a song's page tap **+ Attach file** to add Guitar Pro
  files (`.gp`, `.gp3`–`.gp7`, `.gpx`, MusicXML), PDFs or pictures. Tap an
  attachment to open it. Guitar Pro files can also be imported on their own
  from the library (**Import files**): a song named after the file is made
  (`Artist - Title.gp5` fills in both).
- **Guitar Pro viewer** (alphaTab): tab only or **Notes** + tab, track choice,
  zoom, **Play** with a moving cursor, speed 50–125 % and **Loop**.
- **PDF viewer** (pdf.js): pages fitted to the screen width, zoom.
- **Transpose**: `−` / `+` next to *Transpose* on the song page. Chords, bass
  notes and the key change; sharps or flats follow the new key. Tap the
  middle button to go back to the original key. Remembered per song.
- **Auto-scroll**: the round ▶ button at the bottom right. Drag the slider
  (or tap `−` / `+`) to set the speed, 1–10 in half steps, also while it
  scrolls. Remembered per song. The screen stays on while it runs. Works for
  PDFs and pictures too.
- **Screen on**: the switch on a song's page keeps the screen on while any
  song is open, even without auto-scroll. Remembered for all songs.
- **Text size**: `A−` / `A+`.
- **Theme**: the button at the top right switches between Auto (follows the
  phone), Light and Dark.
- **Setlists**: the *Setlists* tab on the library screen. Make a setlist, add
  songs, order them with ↑ ↓, then **Start**. The bar at the top moves to the
  previous or next song (arrow keys and Bluetooth page-turner pedals that send
  arrow keys work too). **+ Setlist** on a song's page adds it to one.
- The library **export** now includes attachments and setlists (backup
  format version 2). Older backups still import.
- **Favorites and Recent**: tap ☆ next to a song (in the list or on its page)
  to mark it a favorite. *All / ★ Favorites / Recent* above the search box
  switches the list; *Recent* shows the last 10 songs you opened, newest
  first. Favorites and opened times go into the export; importing a backup
  adds favorites but never removes one.

## Editing in the app (step 4)

- **New song** on the library screen, **Edit** on a song's page.
- **Text** tab: boxes for title, artist, album, key, time, tempo and capo, and the
  song text below in a fixed-width font so chords line up. Buttons insert a
  section label, a bar line `|`, a time change or a tab block.
- **Chords & bars** tab, for lyrics you already have:
  - **Chords**: tap a word to put a chord over it (or change or remove one).
    Pick from the chords already in the song, build one (root, ♯/♭, kind) or
    type it. For a chord in the middle of a word, pick the letter it starts on.
  - **Bars**: tap the box between two words to add a bar line, tap a bar line
    to remove it. ⏱ at the start of a line adds a time signature change from
    that line on; tap a *Time* chip to change or remove one.
  - ↶ undoes the last tap.
- Everything is written back into the plain text (chord line above the lyric
  line, `|` in the lyrics, `{time: 3/4}` lines), so songs still export and
  import as ordinary text. Lines with bars written on the chord line are
  rewritten with the bars in the lyrics when you tap them.
- Leaving with unsaved changes asks first.

## Chord finder

- The **Chords** tab at the top of the library. Type any chord (`F#m7`,
  `Bbmaj7/D`, `Asus4`, `C(add9)`, `Bø` …) or tap a root and a kind.
- **Guitar** shows up to 8 shapes in standard tuning, from open chords up the
  neck, with barres, muted (×) and open (○) strings and the note on each
  string. Coloured dots are the root. Tap a shape to hear it.
- **Piano** shows the keys on a keyboard, with buttons for each inversion and
  ▶ Play. Slash chords get their bass note an octave lower.
- In a song, tap any chord to see it in a pop-up, with a link to the finder.
- Shapes are worked out on the device (`js/chords.js`), so it all works
  offline and knows every root and kind, not just a fixed list.

## Strumming patterns

- A song can have one or more strumming patterns, shown above the song as
  arrows over the count. **+ Strumming pattern** on a song's page adds one,
  **Edit** changes or removes it.
- ▶ loops the pattern with the song's first chord and a click on every beat,
  and lights up the current step. `−` / `+` change the playing speed for
  practice (not saved); tap the number to go back.
- In the editor, tap a step to go through down, up, muted and nothing. Beats
  can be divided into eighths, triplets or sixteenths.
- A pattern is one line in the song text, so it is exported and imported with
  the song:

```
{strum: Intro / Verse | 102 bpm | D-D- -UDU D-D- -UDU}
```

  Name and tempo are optional. Each group is one beat and its length is how the
  beat is divided: `D` down, `U` up, `x` muted, `-` nothing.

## Running it

```
npm start        # serves the folder on http://localhost:8080
npm test         # parser tests (Node 20+)
```

To install it on a phone it has to be served over HTTPS, for example with
GitHub Pages (see `.github/workflows/pages.yml`), Netlify or Cloudflare Pages.

## Files

- `index.html`, `css/app.css` – the page
- `js/parser.js` – reads the song text format (no DOM, tested in Node)
- `js/templates.js` – recognises known song file layouts (tested in Node)
- `js/pdfsong.js`, `js/sheetreader.js` – read the print off Ultimate Guitar PDFs
- `js/render.js` – draws a parsed song
- `js/chart.js` – the chords-only chart (tested in Node)
- `js/chords.js` – chord notes, guitar shapes and piano keys (tested in Node)
- `js/chordui.js` – chord diagrams, keyboard and sound
- `js/strum.js` – strumming pattern text and steps (tested in Node); `js/strumui.js` – arrows, playing, editor
- `js/store.js` – on-device storage (IndexedDB)
- `js/app.js` – screens, import, setlists, settings
- `js/edit.js` – editing on the song text (tested in Node); `js/editor.js` – the editor screen
- `js/library.js` – search, tags, export/import (tested in Node)
- `js/music.js` – transposing (tested in Node)
- `js/autoscroll.js`, `js/viewers.js` – auto-scroll and the attachment viewers
- `vendor/` – alphaTab (MPL-2.0, with the Bravura font and Sonivox sound
  font) and pdf.js (Apache-2.0), loaded only when an attachment is opened;
  Roboto Mono and Open Sans (OFL), used only to read song PDFs
- `sw.js`, `manifest.webmanifest`, `icons/` – install and offline support
- `samples/` – example songs
