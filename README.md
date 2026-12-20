# Screen.

A single-user, local-first screenplay editor. No accounts, no server, no build
step — plain HTML, CSS and JavaScript.

Work moves in four stages, each its own view of the same project: jot things
down on the **Notes** page, rough the story out as cards on the **Beat Board**,
shape it into acts and scenes in the **Outline**, then write it in the
**Script**. They all read and write one document, so nothing has to be copied
across by hand. When it is written, the **Pitch** page is the document you take
out to sell it, and it draws on the same material again.

## The library

The app opens on a library of every script in this browser. Search filters by
title and author as you type. Each card carries the page, scene and beat counts
and when you last touched it, and offers rename, duplicate and delete on hover.

Each project is its own `localStorage` record, with a small separate index so
listing them never has to parse every script. A script from the earlier
single-document builds is migrated into the library the first time this version
runs.

## Notes

A notepad for everything that isn't the script yet: an idea, a line you have no
scene for, a thought about a character, a song you can hear over a scene, a shot
you want to remember to take.

It is a board rather than a list. Drag a note by its top edge to put it where you
want it and drag its bottom-right corner to resize it, so notes can be grouped by
hand — everything about one character in one corner, the songs in another. Each
note stays where it is put. Double-click empty board for a new one there.

Each note carries a category — Idea, Character, Scene, Dialogue, Song, Shot,
Location, Theme, Research, To do — colour-coded down the top edge, with a filter
chip per category and a search box at the right of the bar. A note filed under **Shot** gains a shot-type
field (wide, close up, over the shoulder, tracking, and so on), so a shot list is
just the board filtered to that category.

Right-click a note to change its category, pin it to the top, duplicate it, mark
it on the script, or delete it. Right-click empty board to start a note in any
category.

### Notes made from the script

**Right-click a line of the screenplay** (two-finger tap on a Mac). At the top,
`Existing notes` opens a list of everything already on the notepad — each note's
heading with its category beside it — so a thought you have already written down
can be tied to the line it belongs to.

Underneath, picking a category — Idea, Character, Scene, Dialogue, Song, Shot,
Location, Theme, Research, To do — writes a new note in that category, titled
with what you had selected, or with the line itself if you had selected nothing,
and marks it on that line at the same time. Right-clicking a line that already
carries a note also offers to open or unpin it.

### Notes marked on the script

`Mark this in the script`, from the notepad, pins a note to the line the caret
was last on. It is
not pasted in: the line keeps a wash of the note's category colour, and the
note's title sits out in the right margin level with it. Click either the marker
or the marked line and the whole note opens beside it, with `Open in Notes` and
`Unpin from the script`. Deleting the note takes its marker with it.

None of it prints — the margin and the wash are screen only, so the PDF is the
screenplay and nothing else.

## Beat Board

A corkboard for working out the story before committing to scenes. Add a beat
with the button or by double-clicking empty board, drag cards anywhere, drag the
bottom-right corner to resize one, and colour them to track plotlines or
characters.

Each card carries the element it becomes in the outline — Act, Sequence, Scene,
Outline 1–3, End of Act — picked at the top of the card. `→ Outline` sends it
across as a heading of that type with its text as the summary, which is the
hand-off from stage one to stage two.

**Linking.** Select two or more cards — click, ⌘-click or shift-click to add to
the selection, or sweep a rectangle over them — and `Link` draws a line between
them. Cards link in the order they were picked, so picking five in a row gives
you the chain. `Unlink` takes the lines between the selected cards away. Lines
follow the cards as they are dragged. `L` and `⇧L` do the same from the keyboard,
and `Delete` clears the whole selection, lines and all.

## Outline

Two layouts of the same material, switched at the left of the pane bar.

**Lanes** puts every block against a page ruler, and the ruler is the script's
own. A block sits on the page its heading falls on and runs for as many pages as
its material actually takes — a scene that runs two pages is two bars wide. None
of that is stored: it is read back off the screenplay every time the lanes are
drawn, so the bars can never drift out of step with the pages under them. The
read-only **Script** track at the bottom shows where the written scenes fall
against the same ruler, with a marker at the end of the draft.

**Outline 1 is the acts' lane.** An act stretches from its heading to its End of
Act, so its bar is as wide as the act runs. Drag the act's **right edge** and you
are editing the screenplay: the `END OF ACT ONE` moves to the foot of the page
you dropped it on, and is written in if the act never had one. Nothing else sits
in that lane while there are acts, because an act is the shape of a whole stretch
of the script and that only reads if the lane is clear.

**Everything else starts in Outline 2** and can be dragged between the other
lanes by hand — which lane a scene sits in is the one piece of planning the
lanes keep, and it never affects how the script prints. A script with no acts
has no claim on the first lane, so its scenes may sit there too.

Dragging a block **sideways moves it through the story**: it is lifted out with
its action and dialogue and put back where the page you dropped it on begins.
The screenplay is what changes; the lanes only show where it landed.

**Double-click a block to rename it** where it sits, without opening it; `Enter`
keeps the change and `Escape` drops it. Sweep a rectangle across empty lane to
select several, then `Delete` — or right-click — to remove them all at once, with
a count of what goes with them first. `⌘A` takes everything. The read-only Script
track at the bottom still opens a scene in the script on a double-click.

The zoom is measured in **pages across the window**: hard left fits the whole
story to the window, and from there it runs 10 (close in on a single scene) out
to 500 (a whole series at a glance). Type a number straight into the box beside
the slider to set it exactly. Page numbers and gridlines thin out as you zoom
out, and blocks drop their labels once they are only a few pixels wide.

It is **one setting, shared with the lanes strip over the script**, so both
always show the story against the same ruler — change it in either place and the
other follows. Lanes share out whatever height the window gives them, between about 56 and 104
pixels, and the gridlines run the full width and height, so the view fills the
page whatever the zoom and however many lanes there are. Add enough lanes and
they stop shrinking and the grid scrolls instead — the lane names travel with it
while the ruler stays put, and `＋ Lane` stays pinned below them.

**Cards stack.** A block of a page or less fills the page it sits on rather than
a sliver of it, the way a card on a corkboard does — six scenes on page three are
six cards on page three. Blocks that would then sit on top of one another are
stacked instead, each on its own row inside the lane, so nothing is ever hidden
behind anything else. A block longer than a page keeps its true span and stacks
the same way.

Cards are a **fixed height**, everywhere and at every window size, so a lane is
exactly as deep as the rows it holds — one row deep when it holds one, three when
it holds three. Nothing stretches to fill the window or squeezes when the window
shrinks; the gridlines carry on past the last lane so the view still covers the
page, and when the lanes run longer than the window the grid scrolls.

**Click a block to open it.** It expands over the lanes at a size worth reading:
what it is and the pages it covers, its heading and its summary — both editable
where they stand — a bar showing how much of those pages is written, and how many
elements sit under it, with `Open in script` and `Delete`. Click it again, press `Escape`,
or click anywhere else to put it away. ⌘-click still adds to a selection rather
than opening anything, which is what the sweep and `Delete` work on.

**Right-click** anywhere in the lanes:

- a **block** — change it to any other type (Act, Sequence, Scene, Outline 1–3,
  End of Act), rename it, open it in the script, or delete it. Deleting
  takes everything under the block, and says how many elements that is first.
- a **lane** — add a block of any type at the page you clicked, or add, rename
  and delete lanes.
- a **lane name** — rename, add or delete lanes.

The same right-click menu works on rows in **List** mode.

**List** is the plain vertical outline: one row per structural element, indented
by depth, each with its title and a summary line beneath, both edited in place.
Drag the `⋮⋮` grip to reorder; a row carries everything beneath it.

Click a row to select it, shift-click for a run, ⌘-click to add one, or sweep a
rectangle down the list. `Delete` removes everything selected — and everything
underneath it — after saying how much that is. `⌘A` takes the lot.

Either way it is a view over the same element array the script uses, not a
second copy: a row's title is the element's text, and its summary is the Summary
element under it, created the moment you type one.

## Pitch

The document the script is sold with: what a producer or a buyer is given, or
what is said to them in the room. It is written on a sheet rather than in a
form, because a sheet is what leaves the meeting — heading, then a few
paragraphs, laid out on the page it prints on. The title and the author at the
head of it are the title page's own, so they are shown rather than asked for
again.

**Under each heading are the questions that heading has to answer** — for the
logline, *who wants what, and what is in the way?*; for comparables, *name
titles that made money, and made it recently*; for the synopsis, *tell them the
ending, a buyer left guessing passes*. They fade once a section has been written
and come back while it is being edited, and `Prompts` on the bar turns them off
altogether for a read-through. That choice is remembered.

**Four templates**, picked at the left of the bar:

- **Feature** — the full document: logline, genre, comparables, premise,
  synopsis, characters, theme, tone, why now, why you, the package, production,
  the ask, contact.
- **TV Series** — the show rather than the pilot, so the world, the season one
  arc and where it goes after that, and how the episodes run.
- **One-Pager** — the leave-behind: logline, genre, comparables, synopsis,
  characters, why you, contact, and nothing else.
- **In the Room** — what is said out loud, in the order it is said, opening on
  the hook and closing on the ask. No contact details: you are standing there.

A template is only an ordering of the same sections, and every section keeps
what was written in it even while a template leaves it out — so switching from
Feature to One-Pager and back costs nothing.

**`Draw from the script`** reads the screenplay and fills in everything the
project can answer for itself:

- **Characters** — most-spoken first, each with the line that introduced them.
  A screenplay puts a character's name in capitals in the action the first time
  we see them, with the description a casting director would read, so that line
  is taken rather than written again. The cue is only the name they are called
  by, so the surname in front of the description is picked up with it: `MARA`
  on the cue and `MARA KEANE (32), hollow-eyed and precise` in the pitch.
- **Synopsis** — the outline's own summaries, a paragraph per act, because
  those were written to say what happens. Failing those, the script itself is
  walked scene by scene and what each one shows is strung together: a rough
  spine to cut down rather than a synopsis.
- **Premise** — how it opens: the first scene heading, the first shot, and the
  lead's introduction if the opening was not already it.
- **The World** — the locations it keeps returning to, how many there are in
  all, how much of it is outdoors and how much at night.
- **Genre & Format** and **Production** — feature or television, the length in
  pages and minutes, the scene, location and night counts, and how many
  speaking parts there are. Genre itself is left open: the script says how long
  it is, not what shelf it sits on.
- **Episodes** and **Contact** — off the title page, when they are there.

It only ever fills a section that is empty, says which ones it filled, and says
so when what was already written was left alone. Nothing is invented: a blank
script fills nothing, and a logline, a comparable and a reason the buyer should
care are still yours to write.

The count on the right reads how many of this template's sections are answered
and how many words that is. `Copy` puts the whole pitch on the clipboard as
plain text for an email; `Print…` prints the pitch rather than the screenplay,
leaving out the prompts and any section still unanswered — a heading over
nothing reads as an omission. `Export ▾ → Pitch (.txt)` writes the same text to
a file. `⌘Enter` in a section drops to the next one.

## Prompts while you type

Start a Scene Heading and a short list offers `INT`, `EXT`, `I/E`, `INT/EXT`,
`EST`. Take one and it offers the locations already in this script; take one of
those and it offers the time of day. Three keystrokes gets you
`INT. HALLWAY - DAY`. Character cues suggest names already speaking in the
script, and transitions offer the standard set.

Arrow keys move, `Enter` or `Tab` accepts, `Escape` dismisses. The list only
appears when it has something to offer, and never blocks typing straight
through it.

## Running it

Open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8790 --directory /Users/macuser/Documents/Apps/screenwriter
```

Serving over `http://localhost` is worth it: the File System Access API (real
Open/Save to a file on disk, rather than download-and-pick) only works in a
secure context, so `file://` falls back to downloads and a file picker.

## Writing

| Key | Does |
| --- | --- |
| `Tab` / `Shift+Tab` | Cycle the current line's element type |
| `Enter` | New line, with the most likely next element type |
| `Enter` on an empty non-Action line | Falls back to Action |
| Hold `Cmd/Ctrl` | Bring up the Elements panel, then press a key to switch |
| `Cmd/Ctrl + Z` / `Shift+Z` | Undo / redo |
| `Cmd/Ctrl + S` | Save |
| `Cmd/Ctrl + O` | Open |
| `Cmd/Ctrl + P` | Print / export PDF |
| `Cmd/Ctrl + J` | Show or hide the Navigator |

The Tab ring is Scene Heading → Action → Character → Dialogue → Parenthetical →
Transition, so the two common moves are a single Tab: Action → Character, and an
empty Dialogue line → Parenthetical (which types the brackets for you). Tab stays
on the six everyday elements; the rest are reached by holding Cmd.

### The Elements panel

Hold `Cmd` (`Ctrl` elsewhere) for a moment and the full element list appears on
the left; press the bracketed key to switch the current line. Release Cmd to
dismiss it.

| | | | |
| --- | --- | --- | --- |
| `G` General | `S` Scene Heading | `A` Action | `C` Character |
| `P` Parenthetical | `D` Dialogue | `T` Transition | `H` Shot |
| `L` Cast List | `N` New Act | `Q` Sequence | `E` End of Act |
| `0` Summary | `1` Outline 1 | `2` Outline 2 | `3` Outline 3 |
| `4` Note | | | |

The panel only arms after the modifier has been held on its own for about a third
of a second. That is deliberate: a quick `Cmd+S` never sees the panel and still
saves, while a held `Cmd` then `S` sets a Scene Heading.

Summary, Outline 1–3 and Note are working material. They show on screen in their
own colours but are left out of the printed script, the PDF, the plain-text
export and the page count.

`Enter` picks the next element: Scene Heading → Action, Character → Dialogue,
Parenthetical → Dialogue, Dialogue → Character, Transition → Scene Heading.
Action stays on Action. Pressing `Enter` twice after dialogue lands on Action.

Scene Heading, Character and Transition auto-uppercase as you type, and typing
`INT.` or `EXT.` at the head of an Action line converts it to a Scene Heading.

## Formatting

US Letter, 1in margins top/bottom/right and 1.5in left for binding, 12pt Courier
at 6 lines per inch. Measured from the left page edge: Dialogue 2.5in,
Parenthetical 3.1in, Character 3.7in; Action and Scene Heading run the full 6in
column; Transition is flush right.

All of this lives in `styles/screenplay.css` and nothing else — `styles/app.css`
holds the application chrome. Print reuses the formatting file untouched, which
is why the PDF matches the screen.

Pages are measured by walking the elements that actually print and filling one
9in page body at a time, so the dashed guides sit where the browser will really
break and outline notes never inflate the count. At these margins a page runs
about a minute of screen time, which is the point of getting the measurements
exactly right rather than approximating them.

## Panels

**Lanes strip** (directly under the toolbar) — the outline lanes, the page
ruler, and a Script row, stacked the way Final Draft stacks them. The whole
story is fitted to the width of the window rather than scrolled, so the ruler
reads 1 upwards with eighth-of-a-page ticks between the numbers. An orange
playhead marks where the caret is, and the block it is inside is ringed.

It is fully editable, with the same gestures as the Outline view: drag a block
sideways to move it through the story, up or down to change its lane, and drag
its right edge to set how many pages it should run. A sideways move reorders the
screenplay, and the caret stays exactly where it was while the pages move around
it. Rename a lane in place, `＋` beside the ruler adds one, `×` removes one.
Click a block to jump to that point in the script, and double-click it to rename
it where it sits. ⌘-click or sweep across empty lane to select several, then
`Delete` or right-click to remove them together. Right-click a block for the same
menu the Outline offers: change its type, rename it, go to it, or delete it.

**The bar above it** carries the slider that sets how many pages the lanes span —
hard left fits the whole script to the window, anything else zooms in and the
strip scrolls, following the caret as you write. It is the same setting as the
Outline's own zoom, so the two views never disagree about the span; the number
to type it into exactly lives on the Outline's bar, where there is room for it. There is nothing to add from
here: in the script a block is made by writing it, so the Outline's `＋` buttons
and its page counts stay in the Outline, where they mean something. The bar folds
away with the strip.

The Script row underneath shows where the written pages actually fall — the
scenes as they stand, and a marker at the end of the draft — so the plan above
and the draft below line up against the same ruler.

**Status line** (below the strip) — the scene you are in and its number on the
left, the element you are typing in the middle, and the page out of the total
plus how far through you are on the right. The chevron at its right folds the
strip away, and that choice is remembered.

**Navigator** (right, `Cmd+J` or the toolbar button) — every act, sequence,
outline heading and scene heading, indented by depth, with the page each falls
on, under a `Scene` / `Page` heading that says which column is which. Click a row
to jump there. The foot shows the scene and word counts. Its open/closed state is
remembered.

**Title page** (toolbar button) — an optional sheet ahead of the script with
title, credit, author, source, contact and draft date. Edit the fields in place.
It prints on its own page ahead of page 1 and is never counted in the page total.
The title and author boxes on the toolbar **are** the title page's title and
author, not copies of them: type in either place and the other follows straight
away. Press `Enter` in one of the boxes to open the title page with the caret
already in that field.

## Files

- `.json` — the internal format: title page, and the ordered element list. The
  only format that preserves every element type exactly
- `.fountain` — opens in other screenwriting tools. Round-trips the title page,
  the six script elements, act and sequence breaks, and Fountain's own outline
  syntax (`#` sections → Outline 1–3, `=` → Summary, `[[…]]` → Note). General,
  Shot and Cast List have no Fountain equivalent and come back as Action
- `.txt` — plain text at 10 characters per inch, printing elements only
- `.docx` — **read only**, for a screenplay written in Word. See below
- Pitch `.txt` — the pitch document rather than the screenplay, headings and
  answers, ready to paste into an email
- PDF — via Print, using the same CSS as the screen. On the Pitch page it is the
  pitch that prints, not the script

### Reading a Word screenplay

`Import…` on the toolbar (or `New Script ▾ → Upload File` on the library screen,
or `⌘O`) takes a `.docx`. A Word file is a zip of XML, and it is unpacked
with the browser's own decompression — there is no library and nothing is
uploaded anywhere.

What matters is the layout. A screenplay written in Word is held together by its
indents, so the left edge of each paragraph says what the paragraph is. Rather
than assume a particular template, the reader measures the document against
itself: the commonest left edge becomes the action column, the remaining columns
are gathered and sorted, and the roles handed out in order — innermost is
dialogue, outermost is the character cue, anything between is a parenthetical.
Indentation typed as tabs and spaces counts the same as Word's own, so a document
laid out either way reads correctly. Paragraph style names are used when the
template has them, and the wording of the line settles what is left: `INT.` and
`EXT.` are scene headings, `CUT TO:` is a transition, a flush-right line is a
transition, centred capitals are act and sequence breaks.

Word's own title and author come across from the file's properties. The document
lands as a new script in the library; `.docx` is never written back, so Save
offers the other formats instead.

Work autosaves to `localStorage` on every change, so a refresh or a crash loses
nothing. `Save` writes back to the file you opened when the browser allows it,
otherwise it offers Save As.

## Hosting

The live copy is at [screen.abush16.workers.dev](https://screen.abush16.workers.dev),
served by Cloudflare Workers from the files in this repository. There is no
build step: `wrangler.jsonc` points the Worker at the project root, and
`.assetsignore` keeps the things that are not part of the app — this README,
the design sketches — out of the deploy.

`_headers` is read by Cloudflare itself rather than served. It makes the shell
and the service worker revalidate on every request, because an offline cache
that updates a day late is worse than none.

One thing to expect after any deploy: `sw.js` is stale-while-revalidate, so the
first load shows the previous version and the second shows the new one. If a
change looks like it has not shipped, reload once more before believing it.

## Google Drive sync

Scripts can be kept in a folder called `Screen` in your own Google Drive, saved
as you write, and read back on any machine you sign in from. It is off until you
give it an OAuth client ID, and the option stays hidden until you do.

This is separate from `Save my scripts to a folder…`, which mirrors to a folder
on disk through the File System Access API. Use the folder mirror when the
machine already runs Drive for desktop; use this when it does not — an iPad, a
borrowed laptop, the hosted copy.

### Getting a client ID

1. At [console.cloud.google.com](https://console.cloud.google.com), create a
   project — the name is only for you.
2. **APIs & Services → Library**, search for **Google Drive API**, enable it.
3. **APIs & Services → OAuth consent screen**. Pick **External** (Internal only
   exists for Workspace organisations). Fill in the app name, your email twice,
   and save. Leave it in **Testing** and add your own Google address under **Test
   users** — a testing app needs no review, and only the addresses you list can
   sign in.
4. **Credentials → Create credentials → OAuth client ID → Web application**.
   Under **Authorised JavaScript origins**, add every origin the app is served
   from, exactly, with no trailing slash:
   - `http://localhost:5422` (and any other port you use locally)
   - `https://screen.abush16.workers.dev`
   - any custom domain you add later
   No redirect URIs are needed — the token flow does not use them.
5. Copy the client ID into `driveClientId` in `js/config.js`.

The client ID is not a secret. Browser OAuth clients are public by design, which
is why Google has you pin one to a list of origins instead — a copy of the ID on
another domain will not work.

### Choosing which folder

By default Screen makes a folder called `Screen` at the top of your Drive. To
keep the scripts somewhere else — inside `Apps`, say — use **Change folder…**
in Settings and pick it.

Picking is the only way to point Screen at a folder it did not create. Under
`drive.file` a folder you made by hand is invisible to it: it cannot be
searched for by name, only handed over. Choosing one also moves every script
Screen already keeps in Drive into it, so the library stays in one place.

What picking a folder does **not** do is give Screen sight of what is already
inside it — a picked folder's contents are not covered by the scope. Scripts
that were in there before still have to come in one at a time through **Add
from Drive…**.

Once a folder has been chosen, Screen will never make another. If that folder
is deleted, it says so and waits rather than quietly starting a new one
somewhere else.

### Taking in a script already in Drive

A file you put in the Drive folder yourself is invisible to Screen — see the
scope note below. **Add from Drive…** in Settings is the way round it: Google's
own picker hands the app that one file, which is the second thing `drive.file`
allows. Screen then reads it, claims it, and moves it into the `Screen` folder,
so from that moment it is an ordinary member of the library — saved over in
place rather than copied, and picked up by every other machine you sign in on.

A script written by Screen elsewhere keeps its own id and comes back as itself
rather than as a second copy. If that id is already here, it comes in under a
new one instead of overwriting anything.

The button needs an API key, separate from the OAuth client ID:

1. **APIs & Services → Library**, search **Google Picker API**, enable it.
2. **Credentials → Create credentials → API key.**
3. **Restrict the key.** Under *Application restrictions* choose **Websites**
   and list the same origins as the OAuth client. Under *API restrictions*
   limit it to the Picker API. The key ships in the page like the client ID,
   so the restriction is what protects it.
4. Put it in `drivePickerApiKey` in `js/config.js`.

Leave it empty and the button never appears; everything else works as before.

### What it can see

The scope is `drive.file`, the narrowest Drive offers: Screen can read and write
only the files it created itself. The rest of your Drive is invisible to it, and
it is not asking for access to it. Each script is one `.json` file, named from
its title; deleting a script in Screen moves its file to Drive's bin rather than
destroying it.

If you later take the app out of Testing and publish it, `drive.file` is a
non-sensitive scope, so it does not attract the verification process that the
full `drive` scope does. Google does revise these rules, so check the consent
screen's own warnings at the time rather than trusting this paragraph.

### When it is on

A line in the rail says so, and offers the one thing worth doing: sign in again
if the session lapsed, or stop syncing this browser. Stopping leaves the files
in Drive and the scripts in the browser — it only ends the arrangement between
them.

## Source layout

```
index.html            shell: library, project views, panels
styles/theme.css      the palette — every colour in the app comes from here
styles/screenplay.css formatting only — shared by screen and print
styles/app.css        application chrome
styles/views.css      library, beat board, outline and pitch
js/config.js          your own settings — the Drive client ID
js/model.js           element types, Tab/Enter rules, document and beat model
js/formats.js         JSON / Fountain / plain-text transforms
js/docx.js            reading a Word screenplay: unzip, then layout to elements
js/store.js           the project library in localStorage
js/storage.js         file open and save
js/drive.js           the Google Drive mirror, over the Drive API
js/router.js          hash routing between library and project views
js/editor.js          editing: keys, caret, structure, undo, pagination
js/titlepage.js       the optional title page
js/navigator.js       the right-hand scene and outline panel
js/elements-hud.js    the Cmd-hold Elements panel
js/dashboard.js       the library view
js/beatboard.js       the beat board
js/timeline.js        the outline in lanes against the page ruler
js/outline.js         the outline as a list
js/minilanes.js       the condensed lanes strip above the script
js/notes.js           the brainstorming page
js/pitch.js           the pitch document: sections, templates, prompts
js/pitchread.js       reading the screenplay for what the pitch can fill in
js/scriptnotes.js     notes marked on the script: the margin and the wash
js/contextmenu.js     the shared right-click menu
js/smarttype.js       the prompts while typing
js/app.js             views, routing, autosave, wiring
```

The document is an ordered array of `{ type, text }`, plus the beats and the
lines between them, the notes, and the pitch.
Formatting, pagination, the outline and every export are transforms over that
one array. Whichever view is showing owns it while it shows: the script's DOM is
authoritative in Script, the outline's array in Outline, and switching views
hands it across.

The asset URLs in `index.html` carry a `?v=` query string. Bump it after editing
a CSS or JS file so the browser does not serve a stale copy.

## Not built

Collaboration, `.fdx` import/export, writing `.docx` back out, revision marks and
coloured pages, scene numbering, accounts, cloud sync.

On the beat board: the built-in structure templates such as Save the Cat, and
lanes — the beat board is free placement and colour-coding; lanes live on the
outline instead. Beats travel one way, board to outline, with no link kept back
to the card afterwards.

On the pitch: no writing is done for you. `Draw from the script` carries across
what the project already knows and nothing it would have to invent — a logline,
a comparable and a reason the buyer should care are yours to write. The pitch is
also one document per project rather than one per buyer, and prints without a
cover image or a lookbook.
