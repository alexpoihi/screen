/* app.js — ties the library, the three project views and the editor together.

   One document is open at a time. Whichever view is showing owns the element
   array while it is showing: the script view's DOM is authoritative in Script,
   the outline's array is authoritative in Outline, and switching views hands
   the array across. Everything funnels into a single autosave. */
(function (global) {
  'use strict';

  var SW = global.SW;
  var Store = SW.store;
  var Files = SW.storage;
  var FOLDER = SW.folder;
  var DRIVE = SW.drive;
  var Router = SW.router;
  var E = SW.editor;
  var TP = SW.titlePage;
  var NAV = SW.navigator;
  var HUD = SW.elementsHud;
  var DASH = SW.dashboard;
  var BOARD = SW.beatBoard;
  var OUTLINE = SW.outline;
  var TIMELINE = SW.timeline;
  var SMART = SW.smartType;
  var MINI = SW.miniLanes;
  var NOTES = SW.notes;
  var SNOTES = SW.scriptNotes;
  var PITCH = SW.pitch;

  var els = {};
  var doc = null;                /* the open project */
  var view = 'dashboard';
  var outlineMode = 'timeline';  /* 'timeline' | 'list' */
  var saveTimer = null;
  var dirty = false;
  var lastPageOf = null;         /* last measured page map, for the outline */
  var lastCaret = 0;             /* where a note sent from the notepad lands */
  var scriptScroll = 0;          /* where the script was left, to come back to */
  var scrollTimer = null;
  var zoomPages = 0;             /* pages across the ruler; 0 fits the story */

  function $(id) { return document.getElementById(id); }

  /* --- Gathering the document ---------------------------------------------- */

  function syncFromViews() {
    if (!doc) return null;
    doc.title = els.title.value.trim();
    doc.author = els.author.value.trim();
    doc.titlePage = TP.read();
    doc.beats = BOARD.getBeats();
    doc.beatLinks = BOARD.getLinks();
    doc.notes = NOTES.getNotes();
    doc.notePages = NOTES.getPages();
    doc.pitch = PITCH.getPitch();
    if (view === 'script') doc.elements = E.getElements();
    return doc;
  }

  /* --- Outline: list or lanes ------------------------------------------------ */

  function setOutlineMode(mode) {
    outlineMode = mode === 'list' ? 'list' : 'timeline';
    try { global.localStorage.setItem('screenwriter.outlineMode', outlineMode); } catch (e) { /* ignore */ }

    els.timeline.hidden = outlineMode !== 'timeline';
    els.outlineScroll.hidden = outlineMode !== 'list';
    els.zoomTimelineWrap.hidden = outlineMode !== 'timeline';
    els.outlineHint.textContent = outlineMode === 'timeline'
      ? 'Double-click to rename · sweep to select several · Delete removes them'
      : 'Drag ⋮⋮ to reorder · sweep or click to select · Delete removes them';

    Array.prototype.forEach.call(document.querySelectorAll('[data-act="outline-mode"]'),
      function (button) {
        button.setAttribute('aria-pressed',
          String(button.getAttribute('data-mode') === outlineMode));
      });

    if (view === 'outline') renderOutline();
  }

  /* --- One zoom for both rulers ---------------------------------------------
     The Outline's lanes and the strip over the script show the same story
     against the same ruler, so they share one setting: pages across the window,
     10 out to 500, or 0 to fit the whole story. Whichever control is moved, all
     of them are put back in step. */

  function applyOutlineZoom(pages, save) {
    zoomPages = pages ? Math.max(10, Math.min(500, Math.round(pages))) : 0;

    TIMELINE.setPagesVisible(zoomPages);
    MINI.setPagesVisible(zoomPages);
    syncZoomControls();

    if (save) {
      try {
        global.localStorage.setItem('screenwriter.outlinePages', String(zoomPages));
      } catch (e) { /* ignore */ }
    }
  }

  /* Sliders sit at the same place, and the number shows what the ruler really
     spans — which, when it is fitting, is the length of the story. */
  function syncZoomControls() {
    var at = zoomPages ? String(TIMELINE.pagesToSlider(zoomPages)) : '0';
    if (els.zoomTimeline.value !== at) els.zoomTimeline.value = at;
    if (els.zoomStrip.value !== at) els.zoomStrip.value = at;

    var shown = zoomPages || TIMELINE.effectivePages();
    if (document.activeElement !== els.zoomPages) els.zoomPages.value = String(shown);
    els.zoomPages.classList.toggle('is-fitting', !zoomPages);
    els.zoomPages.title = zoomPages
      ? 'How many pages to show across the window — type a number'
      : 'Fitting the whole story across the window — type a number to zoom in';
  }

  function updateOutlineCount() {
    if (!doc || outlineMode !== 'timeline') return;
    var count = doc.elements.filter(function (el) { return SW.isBlock(el.type); }).length;
    els.outlineCount.textContent = count + (count === 1 ? ' block · ' : ' blocks · ') +
      doc.lanes.length + (doc.lanes.length === 1 ? ' lane' : ' lanes');
  }

  /* A structural change made outside the script view's own editing — a block
     renamed, retyped or deleted from the lanes — has to be put back into the
     editor's DOM, which is authoritative while the script is showing. */
  function applyElementsToScript(list, focusIndex) {
    if (!doc) return;
    doc.elements = list;
    if (view === 'script') {
      E.setElements(list);
      E.resetHistory();
      if (typeof focusIndex === 'number' && focusIndex >= 0) E.focusIndex(focusIndex);
      refresh();
    }
    scheduleSave();
  }

  /* The ＋ buttons on the outline's bar. The script has no use for them: a
     block is made there by writing it. */
  function addBlock(type) {
    if (!doc) return;
    if (outlineMode === 'list') {
      OUTLINE.addRowOfType(type);
    } else {
      /* On the timeline a new block lands after the last one, in lane one. */
      doc.elements.push(SW.newElement(type, ''));
      scheduleSave();
      renderOutline();
    }
  }

  /* A slider position, on either bar, read as pages. Hard left fits. */
  function zoomFromSlider(sliderValue) {
    var value = parseInt(sliderValue, 10) || 0;
    return value > 0 ? TIMELINE.sliderToPages(value) : 0;
  }

  function renderOutline() {
    if (!doc) return;
    if (outlineMode === 'timeline') {
      TIMELINE.setData(doc.elements, doc.lanes);
      TIMELINE.render();
      /* While it is fitting, what the ruler spans depends on the story, so the
         number is only true once the lanes have been drawn. */
      syncZoomControls();
      updateOutlineCount();
    } else {
      OUTLINE.setData(doc.elements, lastPageOf);
      OUTLINE.render();
    }
  }

  /* --- Notes made from the script -------------------------------------------- */

  /* Takes a note off an element of the plain list — the link and the words it
     was pinned to. */
  function unpinFrom(el) {
    delete el.note;
    delete el.noteFrom;
    delete el.noteTo;
  }

  /* Where every marked note sits in the script, for the notepad to say under
     the note itself. The scene and the page say where it is; the words it is
     pinned to say what it is against. Only this file has the screenplay, so the
     notepad is handed the answer rather than working it out. */
  function notePins() {
    var map = {};
    if (!doc) return map;

    var elements = view === 'script' ? E.getElements() : (doc.elements || []);
    var pageOf = lastPageOf && lastPageOf.length === elements.length
      ? lastPageOf
      : SW.estimatePageOf(elements);

    elements.forEach(function (el, index) {
      if (!el.note) return;

      var raw = el.text || '';
      var pinned = typeof el.noteFrom === 'number' && typeof el.noteTo === 'number'
        ? raw.slice(el.noteFrom, el.noteTo)
        : raw;
      pinned = pinned.replace(/\s+/g, ' ').trim();

      var scene = NAV.sceneAt(elements, index);
      var where = 'Page ' + (pageOf[index] || 1);
      if (scene.current) {
        var heading = scene.current.text.replace(/\s+/g, ' ').trim();
        where = 'Scene ' + scene.current.number +
          (heading ? ', ' + heading.slice(0, 44) : '') + ' · page ' + (pageOf[index] || 1);
      }

      /* A note marked in more than one place is named by the first, and says
         how many others there are rather than listing them. */
      if (map[el.note]) {
        map[el.note].more = (map[el.note].more || 0) + 1;
        map[el.note].where = map[el.note].first + ' · and ' + map[el.note].more +
          (map[el.note].more === 1 ? ' more place' : ' more places');
        return;
      }

      map[el.note] = { where: where, first: where, text: pinned.slice(0, 120) };
    });

    return map;
  }

  /* Pins a note to a line, or to `range` — { from, to } in characters — of that
     line, whichever view is showing. */
  function pinNote(index, noteId, range) {
    if (!doc) return;
    if (view === 'script') {
      E.setNoteAt(index, noteId, range);
      doc.elements = E.getElements();
    } else if (doc.elements[index]) {
      var el = doc.elements[index];
      delete el.noteFrom;
      delete el.noteTo;
      if (noteId) {
        el.note = noteId;
        if (range) { el.noteFrom = range.from; el.noteTo = range.to; }
      } else {
        delete el.note;
      }
    }
    scheduleSave();
    refresh();
  }

  /* Right-clicking a line offers a note in any of the notepad's categories.
     What is selected becomes the note's title and the note is pinned to those
     words alone; with nothing selected it is the line's own words and the whole
     line. Either way the note lands on the notepad and is marked here at the
     same time, so the thought and the place it belongs to arrive together.

     Where on the notepad is read off the script: a note written against a line
     in Act Three is filed in the section for Act Three, which is made if it
     isn't there yet. A script with no acts in it files notes wherever the
     notepad is open, as before. */
  function noteFromScript(index, category, title, range) {
    if (!doc) return;

    var elements = view === 'script' ? E.getElements() : (doc.elements || []);
    var act = SW.actAt(elements, index);
    var section = act ? NOTES.sectionNamed(act) : '';

    var note = NOTES.create({ category: category, title: title, text: '', page: section });
    pinNote(index, note.id, range);
    setSaveState(act ? 'Note added under “' + act.slice(0, 24) + '”' : 'Note added to Notes', true);
  }

  /* Every note already on the notepad, so one can be tied to this line rather
     than written from scratch. Newest first, which is the order the notepad
     itself puts them in. */
  function existingNotesMenu(index, existing, range) {
    var list = doc && doc.notes ? doc.notes : [];
    if (!list.length) {
      return [{ label: 'No notes yet', disabled: true }];
    }

    return list.map(function (note) {
      var heading = (note.title || '').trim() ||
        (note.text || '').replace(/\s+/g, ' ').trim().slice(0, 60) ||
        'Untitled note';
      return {
        label: heading,
        hint: SW.noteCategory(note.category).label,
        checked: note.id === existing,
        run: function () {
          pinNote(index, note.id, range);
          setSaveState('Marked with “' + heading.slice(0, 24) + '”', true);
        }
      };
    });
  }

  function scriptMenu(el, index, x, y) {
    /* Only a selection inside this very line can be pinned to or quoted. */
    var range = E.selectionRange(el);
    var picked = range ? String(global.getSelection()).replace(/\s+/g, ' ').trim() : '';
    var line = (el.textContent || '').replace(/\s+/g, ' ').trim();
    var title = (picked || line).slice(0, 90);

    var existing = el.getAttribute('data-note');

    /* Tying an existing note to this line comes first: most of the time the
       thought is already written down somewhere on the notepad. */
    var items = [{
      label: 'Existing notes',
      items: existingNotesMenu(index, existing, range)
    }, { separator: true }];

    if (existing) {
      items.push({ heading: 'The note on this line' });
      items.push({
        label: 'Open it',
        run: function () { SNOTES.open(existing, el.getBoundingClientRect()); }
      });
      items.push({
        label: 'Unpin it',
        hint: 'keeps the note',
        run: function () { SNOTES.close(); pinNote(index, null); }
      });
      items.push({
        label: 'Delete it',
        hint: 'from Notes too',
        danger: true,
        run: function () {
          SNOTES.close();
          if (NOTES.remove(existing)) setSaveState('Note deleted', true);
        }
      });
      items.push({ separator: true });
    }

    items.push({
      heading: picked ? 'New note on the selected words' : 'New note from this line'
    });

    SW.NOTE_CATEGORIES.forEach(function (category) {
      items.push({
        label: category.label,
        run: function () { noteFromScript(index, category.id, title, range); }
      });
    });

    SW.contextMenu.open(x, y, items);
  }

  /* --- Autosave ------------------------------------------------------------ */

  function setSaveState(text, ok) {
    els.saveState.textContent = text || ' ';
    els.saveState.classList.toggle('saved', !!ok);
  }

  function scheduleSave() {
    dirty = true;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      saveTimer = null;
      var data = syncFromViews();
      if (data && Store.save(data)) {
        dirty = false;
        setSaveState('Saved', true);
      } else {
        setSaveState('Not saved');
      }
    }, 600);
  }

  function flushSave() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    if (dirty && doc) {
      Store.save(syncFromViews());
      dirty = false;
    }
  }

  /* --- Script view refresh -------------------------------------------------- */

  /* Both refreshes coalesce into one animation frame. They cancel and
     re-request rather than latching a "queued" flag: a frame never runs while
     the tab is in the background, and a latched flag would stay set and stop
     every later refresh even after the tab came back. */
  var refreshFrame = 0;

  function refresh() {
    if (view !== 'script') return;
    if (refreshFrame) global.cancelAnimationFrame(refreshFrame);
    refreshFrame = global.requestAnimationFrame(function () {
      refreshFrame = 0;
      if (view !== 'script') return;

      /* Before measuring: a resumed cue grows by " (CONT'D)", which can push it
         onto a second line and so change where the page breaks. */
      E.markContinued();

      var layout = E.layout();
      var elements = E.getElements();
      lastPageOf = layout.pageOf;

      els.pageCount.textContent = layout.pages + (layout.pages === 1 ? ' page' : ' pages');
      drawPages(layout, elements);
      NAV.render(elements, layout.pageOf);
      SNOTES.setNotes(doc ? doc.notes : []);
      SNOTES.render(E.noteAnchors());
      updateStoryBar(elements, layout);
    });
  }

  /* --- The page view ---------------------------------------------------------
     The script is one continuous column of text; the sheets are drawn over it.
     Each break opens a gap in the column wide enough for the foot of one page
     and the head of the next, and everything that belongs in those margins —
     the page number, and the marks that carry a scene or a speech across the
     break — is drawn there. None of it is part of the script, so none of it can
     be typed into, moved or deleted by accident.

     The measurements are the page's own: 1in of margin below the text, a
     quarter-inch of daylight between the sheets, then 1in above the next page's
     text. The editor opens exactly that much room at each break. */

  var INCH = 96;                                  /* CSS pixels per inch */
  var SHEET_GAP = 24;                             /* daylight between sheets */
  var PAGE_GAP = E.PAGE_GAP;                      /* what a break opens up */

  /* Distances up from the first line of the new page. */
  var FROM_TOP = {
    gap: PAGE_GAP - INCH,          /* where the daylight starts */
    number: INCH - 48,             /* page number, 0.5in below the sheet edge */
    topContinued: 28,              /* CONTINUED: over the resumed scene */
    contdCue: 22,                  /* CUE (CONT'D) over the resumed speech */
    more: PAGE_GAP - 2,            /* (MORE) on the line after the last one */
    bottomContinued: PAGE_GAP - 50 /* (CONTINUED) at the foot of the page */
  };

  function prevPrinting(elements, from) {
    for (var i = from; i >= 0; i--) {
      if (SW.prints(elements[i].type)) return elements[i];
    }
    return null;
  }

  /* The cue that owns a speech running over the break, when the break really
     does fall inside one. It only can where a speech is written as more than
     one block — dialogue, a parenthetical, then more dialogue — because a block
     is never split in the middle: a speech that will not fit on the rest of the
     page is carried over whole, which is the other thing the format allows. */
  function splitSpeech(elements, index) {
    var here = elements[index];
    if (!here || (here.type !== 'dialogue' && here.type !== 'parenthetical')) return null;

    /* The line above the break has to be part of the same speech. */
    var before = prevPrinting(elements, index - 1);
    if (!before || before.type !== 'dialogue') return null;

    for (var i = index - 1; i >= 0; i--) {
      var type = elements[i].type;
      if (type === 'character') return elements[i].text || '';
      if (type !== 'dialogue' && type !== 'parenthetical' && SW.prints(type)) return null;
    }
    return null;
  }

  function sceneRunsOn(elements, index) {
    if (!elements[index] || elements[index].type === 'scene_heading') return false;
    for (var i = index - 1; i >= 0; i--) {
      if (elements[i].type === 'scene_heading') return true;
    }
    return false;
  }

  function drawPages(layout, elements) {
    var marks = [];
    var continueds = !doc || doc.continueds !== false;

    /* The last sheet is filled out to a whole page, so a script never ends on a
       stub of paper. */
    els.paper.style.minHeight =
      (layout.pages * (INCH * 11) + (layout.pages - 1) * SHEET_GAP) + 'px';

    marks.push({ cls: 'page-number', top: 48, text: '1.' });

    layout.breaks.forEach(function (br) {
      var top = br.top;

      marks.push({ cls: 'page-gap', top: top - FROM_TOP.gap, height: SHEET_GAP });
      marks.push({ cls: 'page-number', top: top - FROM_TOP.number, text: br.page + '.' });

      /* A speech broken across the break: (MORE) under the last line, and the
         cue said again over the rest of it. Dialogue is only ever broken at the
         end of a sentence, so the reader picks it up cleanly. */
      var cue = splitSpeech(elements, br.index);
      if (cue !== null) {
        marks.push({ cls: 'page-more', top: top - FROM_TOP.more, text: '(MORE)' });
        marks.push({
          cls: 'page-contd-cue', top: top - FROM_TOP.contdCue,
          text: cue.replace(/\s*\(CONT'D\)\s*$/i, '') + ' (CONT\'D)'
        });
      }

      /* A scene running over the break. Production drafts mark it at both ends;
         spec scripts usually do without, so this is the writer's choice. */
      if (continueds && sceneRunsOn(elements, br.index)) {
        marks.push({
          cls: 'page-continued-foot', top: top - FROM_TOP.bottomContinued, text: '(CONTINUED)'
        });
        marks.push({
          cls: 'page-continued-head', top: top - FROM_TOP.topContinued, text: 'CONTINUED:'
        });
      }
    });

    /* Reuse the nodes: this runs on every keystroke. */
    while (els.guides.children.length > marks.length) {
      els.guides.removeChild(els.guides.lastChild);
    }
    while (els.guides.children.length < marks.length) {
      els.guides.appendChild(document.createElement('div'));
    }

    marks.forEach(function (mark, i) {
      var node = els.guides.children[i];
      if (node.className !== mark.cls) node.className = mark.cls;
      node.style.top = Math.round(mark.top) + 'px';
      node.style.height = mark.height ? mark.height + 'px' : '';
      var text = mark.text || '';
      if (node.textContent !== text) node.textContent = text;
    });
  }

  function updateStoryBar(elements, layout) {
    var index = E.currentIndex();
    if (index < 0) index = lastCaret;

    var scene = NAV.sceneAt(elements, index);
    if (scene.current) {
      els.storySceneNo.textContent = 'Sc ' + scene.current.number +
        (scene.total > scene.current.number ? '/' + scene.total : '');
      els.storySceneText.textContent = scene.current.text || '(untitled scene)';
    } else {
      els.storySceneNo.textContent = '—';
      els.storySceneText.textContent = elements.length && elements[0].text
        ? 'Before the first scene heading'
        : 'No scenes yet';
    }

    /* The element type itself is shown by the picker in the centre of this
       bar, which onCaret keeps in step. */
    var page = layout.pageOf[index] || 1;
    els.storyPage.textContent = 'Page ' + page + ' of ' + layout.pages;

    els.storyPercent.textContent = Math.round(E.progress() * 100) + '%';

    if (doc && !MINI.isCollapsed()) {
      MINI.setData(doc.elements, doc.lanes);
      MINI.setCaret(index);
      MINI.render();
    }

    NAV.setCurrent(index);
  }

  var storyBarFrame = 0;

  function refreshStoryBarSoon() {
    if (view !== 'script') return;
    if (storyBarFrame) global.cancelAnimationFrame(storyBarFrame);
    storyBarFrame = global.requestAnimationFrame(function () {
      storyBarFrame = 0;
      if (view !== 'script') return;
      updateStoryBar(E.getElements(), E.layout());
    });
  }

  /* --- Views ---------------------------------------------------------------- */

  function setView(next) {
    /* Leaving Script: take the elements out of the DOM before it is hidden, and
       note where in it you were. */
    if (view === 'script' && next !== 'script' && doc) {
      rememberPlace();
      doc.elements = E.getElements();
    }

    view = next;
    document.body.setAttribute('data-view', next);
    SMART.hide();     /* the prompts belong to the script only */
    SNOTES.close();   /* and so does a note opened in its margin */

    els.viewDashboard.hidden = next !== 'dashboard';
    els.viewProject.hidden = next === 'dashboard';

    els.stage.hidden = next !== 'script';
    els.boardPane.hidden = next !== 'beats';
    els.outlinePane.hidden = next !== 'outline';
    els.notesPane.hidden = next !== 'notes';
    els.pitchPane.hidden = next !== 'pitch';

    Array.prototype.forEach.call(document.querySelectorAll('.view-tab'), function (tab) {
      tab.setAttribute('aria-selected', String(tab.getAttribute('data-view') === next));
    });

    if (next === 'dashboard') {
      /* Coming back to the library lands on the scripts, never on the trash. */
      DASH.setSection('home');
      DASH.render();
      return;
    }
    if (!doc) return;

    if (next === 'script') {
      E.setElements(doc.elements);
      E.resetHistory();
      refresh();
      restorePlace();
    } else if (next === 'beats') {
      BOARD.setBeats(doc.beats, doc.beatLinks);
      BOARD.render();
    } else if (next === 'outline') {
      renderOutline();
    } else if (next === 'notes') {
      NOTES.setPages(doc.notePages);
      NOTES.setNotes(doc.notes);
      NOTES.setPins(notePins());
      NOTES.render();
    } else if (next === 'pitch') {
      /* The sheet heads with the script's own title and author, so it is put
         back in step every time the page is opened. */
      PITCH.setHeading(els.title.value, els.author.value);
      PITCH.render();
    }
  }

  /* --- Where you were in the script ------------------------------------------
     Leaving the Script view hides it, and a hidden pane forgets how far down it
     was scrolled. The place is kept here instead — the line the caret was on
     and the scroll that went with it — so coming back puts you where you left
     off rather than at the top of page one.

     It is kept in the browser rather than in the script itself: where someone
     is reading is theirs, not the screenplay's, and writing it into the file
     would mark the script as changed every time it was scrolled. */

  function scrollKey(id) {
    return 'screenwriter.place.' + id;
  }

  function rememberPlace() {
    if (!doc || view !== 'script') return;
    scriptScroll = els.stage.scrollTop;
    try {
      global.localStorage.setItem(scrollKey(doc.id),
        JSON.stringify({ top: Math.round(scriptScroll), caret: lastCaret }));
    } catch (e) { /* a full or private store is no reason to stop writing */ }
  }

  /* Debounced: scrolling raises a great many of these. */
  function rememberPlaceSoon() {
    if (scrollTimer) global.clearTimeout(scrollTimer);
    scrollTimer = global.setTimeout(function () {
      scrollTimer = null;
      rememberPlace();
    }, 400);
  }

  function readPlace(id) {
    try {
      var saved = JSON.parse(global.localStorage.getItem(scrollKey(id)) || 'null');
      if (saved && typeof saved.top === 'number') return saved;
    } catch (e) { /* nothing kept, or nothing readable */ }
    return { top: 0, caret: 0 };
  }

  /* Back on the page: the caret goes to the line it was on, and the view to
     where it was. The caret is put back first — focusing it scrolls the pane —
     so that setting the scroll afterwards is what decides. */
  function restorePlace() {
    var count = E.elementCount();
    if (!count) return;

    var at = Math.max(0, Math.min(count - 1, lastCaret));
    E.focusIndex(at, true);
    els.stage.scrollTop = scriptScroll;
  }

  /* --- Opening and creating -------------------------------------------------- */

  function loadIntoUI(next) {
    doc = next;
    TP.write(doc.titlePage);
    els.continueds.checked = doc.continueds !== false;

    /* One title, one author, shown in two places. A file written before they
       were tied together can carry both, so the title page's own wording wins
       and the boxes follow it. */
    els.title.value = TP.getField('title') || doc.title;
    els.author.value = TP.getField('author') || doc.author;
    TP.setField('title', els.title.value);
    TP.setField('author', els.author.value);

    els.titlePageButton.setAttribute('aria-pressed', String(TP.isVisible()));
    BOARD.setBeats(doc.beats, doc.beatLinks);
    NOTES.setPages(doc.notePages);
    NOTES.setNotes(doc.notes);
    PITCH.setPitch(doc.pitch);
    PITCH.setHeading(els.title.value, els.author.value);
    MINI.invalidate();
    lastPageOf = null;

    var place = readPlace(doc.id);
    scriptScroll = place.top;
    lastCaret = place.caret || 0;

    dirty = false;
    setSaveState('');
  }

  function openProject(id, wanted) {
    var next = Store.load(id);
    if (!next) {
      Router.go('dashboard');
      return;
    }
    if (!doc || doc.id !== id) loadIntoUI(next);
    Store.setLastOpened(id);
    setView(wanted || 'script');
  }

  function createProject() {
    var title = global.prompt('Name your script', 'Untitled');
    if (title === null) return;
    var project = Store.create({ title: title.trim(), author: '' });
    Router.go('script', project.id);
  }

  /* --- Routing ---------------------------------------------------------------- */

  function onRoute(route) {
    if (route.view === 'dashboard') {
      /* Before the script is let go of, not after: setView has no document to
         file the place under once this has been cleared. */
      rememberPlace();
      flushSave();
      doc = null;
      setView('dashboard');
      return;
    }
    openProject(route.projectId, route.view);
  }

  /* --- Panels ---------------------------------------------------------------- */

  function toggleNavigator(force) {
    var next = force != null ? force : !NAV.isVisible();
    NAV.setVisible(next);
    try { global.localStorage.setItem('screenwriter.navigator', next ? '1' : '0'); } catch (e) { /* ignore */ }
    refresh();
  }

  function toggleTitlePage(force) {
    var next = force != null ? force : !TP.isVisible();
    TP.setVisible(next);
    els.titlePageButton.setAttribute('aria-pressed', String(TP.isVisible()));
    if (next) {
      TP.syncFromDoc(els.title.value, els.author.value);
      TP.focusFirst();
    } else {
      E.focus();
    }
    scheduleSave();
    refresh();
  }

  function applyZoom() {
    var scale = parseFloat(els.zoom.value) || 1;
    els.paperWrap.style.transform = scale === 1 ? '' : 'scale(' + scale + ')';
    els.paperWrap.style.marginBottom = scale > 1
      ? (els.paperWrap.offsetHeight * (scale - 1)) + 'px'
      : '';
    try { global.localStorage.setItem('screenwriter.zoom', String(scale)); } catch (e) { /* ignore */ }
  }

  /* --- File actions ------------------------------------------------------------ */

  function landImported(parsed, name) {
    if (!parsed.title) parsed.title = name.replace(/\.[^.]+$/, '');
    parsed.id = SW.uid('proj');
    parsed.createdAt = Date.now();
    Store.save(parsed);
    Router.go('script', parsed.id);
  }

  function actionOpenFile() {
    Files.open(els.fileInput).then(function (result) {
      if (!result) return;

      /* A Word document arrives as bytes and is unpacked asynchronously. */
      if (result.buffer) {
        setSaveState('Reading ' + result.name + '…');
        return SW.docx.parse(result.buffer).then(function (parsed) {
          setSaveState('');
          landImported(parsed, result.name);
        });
      }

      var parsed = SW.formats.parseFile(result.name, result.text);
      landImported(parsed, result.name);
    }).catch(function (err) {
      setSaveState('');
      global.alert('Could not read that file: ' + (err && err.message ? err.message : err));
    });
  }

  function actionExport(ext) {
    var data = syncFromViews();
    if (!data) return;
    var name = SW.slugify(SW.docTitleOrDefault(data)) + '.' + ext;
    if (Files.hasFsAccess) Files.saveAs(data, ext);
    else Files.download(name, Files.serialize(data, ext),
      ext === 'json' ? 'application/json' : 'text/plain');
  }

  /* --- Backup ------------------------------------------------------------------ */

  function stampedName() {
    var d = new Date();
    function two(n) { return (n < 10 ? '0' : '') + n; }
    return 'screenwriter-backup-' +
      d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + '.json';
  }

  function actionBackup() {
    flushSave();
    var data = Store.exportAll();
    if (!data.projects.length) {
      global.alert('There is nothing to back up yet — write a script first.');
      return;
    }
    Files.download(stampedName(), JSON.stringify(data), 'application/json');
  }

  function actionRestore() {
    Files.readBackup(els.backupInput).then(function (result) {
      if (!result) return;
      if (!Store.isBackup(result.data)) {
        global.alert('“' + result.name + '” is not a Screen. backup.\n\n' +
          'Look for the file named screenwriter-backup-….json.');
        return;
      }

      var coming = result.data.projects.length;
      var here = Store.list().length;
      var message = 'Restore ' + coming + (coming === 1 ? ' script' : ' scripts') +
        ' from “' + result.name + '”?';
      if (here) {
        message += '\n\n' + (coming === 1 ? 'It is added' : 'They are added') + ' to the ' +
          here + (here === 1 ? ' script' : ' scripts') +
          ' already here. Nothing is overwritten.';
      }
      if (!global.confirm(message)) return;

      var done = Store.importAll(result.data);
      DASH.render();

      if (done.failed) {
        global.alert('Restored ' + done.added + ' of ' + coming + '.\n\n' +
          'This browser ran out of room for the rest. Delete a few scripts and ' +
          'restore the same file again — the ones already back are kept.');
      }
    }).catch(function (err) {
      global.alert('Nothing was restored: ' + (err && err.message ? err.message : err) + '.');
    });
  }

  /* Print what is on screen. Everywhere in the project prints the screenplay —
     except the pitch page, which is its own document and the one thing here you
     would hand over instead of the script. */
  /* --- The folder in Finder ----------------------------------------------------
     Everything still goes through the library first; the folder follows it.
     These only handle choosing one and reporting what came of it. */

  function afterFolder(result) {
    DASH.render();
    if (!result) return;
    if (result.pulled) {
      setSaveState(result.pulled === 1
        ? '1 script read in from the folder'
        : result.pulled + ' scripts read in from the folder', true);
    }
  }

  function connectFolder() {
    FOLDER.connect().then(function (result) {
      afterFolder(result);
      if (!result) return;
      global.alert('Your scripts are now kept as files in that folder, saved as ' +
        'you write.\n\nOne thing to know: delete scripts here in the app rather ' +
        'than in Finder. A file taken out of the folder while the script is ' +
        'still here comes back the next time the app opens.');
    });
  }

  /* Two plain questions rather than one clever one: Cancel always leaves
     things as they are. */
  function changeFolder() {
    var info = FOLDER.state();
    if (global.confirm('Scripts are being saved to “' + info.name + '”.\n\n' +
        'Pick a different folder?')) {
      connectFolder();
      return;
    }
    if (global.confirm('Stop saving to “' + info.name + '”?\n\n' +
        'Your scripts stay in this browser, and the files already in the ' +
        'folder stay where they are.')) {
      FOLDER.disconnect().then(function () { DASH.render(); });
    }
  }

  /* --- Google Drive ----------------------------------------------------------
     Drive is a second mirror, not a replacement: the library is still the
     thing that remembers, and the folder mirror can run alongside it. */

  /* --- The cloud in the corner ------------------------------------------------
     One shape, three readings: a cloud with a tick when the writing is
     reaching Drive, a plain cloud turning when it is on its way, and a red
     one when it is not getting there. Hidden entirely when Drive sync is not
     set up, because an icon reporting on nothing is just decoration. */

  var CLOUD = '<path d="M17.5 19H7a4.5 4.5 0 0 1-.5-9 6 6 0 0 1 11.6 1.5A3.75 3.75 0 0 1 17.5 19z"/>';
  var CLOUD_TICK = CLOUD + '<path d="M9.4 13.4l1.9 1.9 3.4-3.8" stroke-width="2.1"/>';

  function cloudSvg(inner) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
           'stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" ' +
           'aria-hidden="true">' + inner + '</svg>';
  }

  function paintCloud(info) {
    var buttons = [$('sync-cloud-library'), $('sync-cloud-project'),
                   $('sync-cloud-titlebar')];
    var hide = !info || info.state === 'unsupported';

    var bad = !hide && (info.state === 'off' || info.state === 'blocked' ||
                        info.state === 'error');
    var working = !hide && !bad && (info.busy || info.state === 'asking');

    var label;
    if (info && info.state === 'on') {
      label = working
        ? 'Saving to Google Drive…'
        : 'Saved to Google Drive, in the “' + info.name + '” folder';
    } else if (info && info.state === 'asking') {
      label = 'Waiting for Google…';
    } else if (info && info.state === 'blocked') {
      label = 'Not syncing — signed out of Google. Click to sign in again.';
    } else if (info && info.state === 'error') {
      label = 'Not syncing — ' + (info.detail || 'Drive trouble') + '. Click to try again.';
    } else {
      label = 'Not syncing to Drive — your scripts are only in this browser. ' +
              'Click to connect.';
    }

    buttons.forEach(function (el) {
      if (!el) return;
      el.hidden = hide;
      if (hide) return;
      el.className = 'sync-cloud ' + (bad ? 'is-bad' : working ? 'is-busy' : 'is-ok');
      el.innerHTML = cloudSvg(bad || working ? CLOUD : CLOUD_TICK);
      el.title = label;
      el.setAttribute('aria-label', 'Google Drive — ' + label);
    });
  }

  /* Not connected: the click is the way in. Connected: it is the way to the
     page that explains itself properly. */
  function cloudClicked() {
    var info = DRIVE.state();
    if (info.state === 'on' || info.state === 'asking') {
      Router.go('dashboard', null);
      DASH.setSection('settings');
      return;
    }
    connectDrive();
  }

  function connectDrive() {
    DRIVE.connect().then(function (result) {
      DASH.render();
      if (!result) return;
      if (result.pulled) {
        setSaveState(result.pulled === 1
          ? '1 script read in from Drive'
          : result.pulled + ' scripts read in from Drive', true);
      }
      /* No dialogue to dismiss. The cloud turning green says the same thing
         without stopping the writer, and Settings has the words for anyone
         who wants them. */
    });
  }

  /* Pick, take in, and say what happened. */
  function pickFromDrive() {
    return DRIVE.pick().then(function (ids) {
      if (!ids.length) return null;
      return DRIVE.adopt(ids).then(function (result) {
        /* Adopting moves files into the folder, so the count that was true
           a moment ago no longer is. */
        return DRIVE.reconcile().then(function () { return result; });
      }).then(function (result) {
        DASH.render();
        var said = result.added
          ? (result.added === 1
              ? '\u201c' + result.titles[0] + '\u201d is now in your library.'
              : result.added + ' scripts are now in your library.')
          : '';
        var trouble = result.failed
          ? (said ? '\n\n' : '') + result.failed +
            (result.failed === 1 ? ' file was not a Screen script.'
                                 : ' files were not Screen scripts.')
          : '';
        if (said || trouble) global.alert(said + trouble);
      });
    });
  }
  function chooseDriveFolder() {
    DRIVE.chooseFolder().then(function (result) {
      if (!result) return;
      return DRIVE.reconcile().then(function () {
        DASH.render();
        global.alert('Scripts will be kept in \u201c' + result.name + '\u201d from now on.' +
          (result.moved
            ? '\n\n' + result.moved +
              (result.moved === 1 ? ' script already in Drive was moved there.'
                                  : ' scripts already in Drive were moved there.')
            : ''));
      });
    });
  }

  function changeDrive() {
    if (!global.confirm('Stop syncing this browser with Google Drive?\n\n' +
        'Your scripts stay in this browser, and the files already in Drive ' +
        'stay where they are.')) return;
    DRIVE.disconnect().then(function () { DASH.render(); });
  }

  function actionPrint() {
    if (view === 'pitch') {
      flushSave();
      global.print();
      return;
    }
    if (view !== 'script') setView('script');
    flushSave();
    var previous = els.paperWrap.style.transform;
    els.paperWrap.style.transform = '';
    global.print();
    els.paperWrap.style.transform = previous;
  }

  /* --- The pitch --------------------------------------------------------------- */

  function actionExportPitch() {
    var data = syncFromViews();
    if (!data) return;
    Files.download(SW.slugify(SW.docTitleOrDefault(data)) + '-pitch.txt',
      PITCH.toText(), 'text/plain');
  }

  function actionCopyPitch() {
    var text = PITCH.toText();
    if (!global.navigator.clipboard) {
      global.alert('This browser will not let a local page reach the clipboard.\n\n' +
        'Use Export ▾ → Pitch (.txt) instead.');
      return;
    }
    global.navigator.clipboard.writeText(text).then(function () {
      setSaveState('Pitch copied', true);
    }).catch(function () {
      setSaveState('Could not copy — try Export ▾ → Pitch (.txt)');
    });
  }

  function toggleExportMenu(force) {
    var open = force != null ? force : els.exportMenu.hidden;
    els.exportMenu.hidden = !open;
    els.exportButton.setAttribute('aria-expanded', String(open));
  }

  /* --- Wiring ------------------------------------------------------------------ */

  function bind() {
    document.addEventListener('click', function (e) {
      var tab = e.target.closest ? e.target.closest('.view-tab') : null;
      if (tab && doc) {
        Router.go(tab.getAttribute('data-view'), doc.id);
        return;
      }

      var button = e.target.closest ? e.target.closest('[data-action]') : null;
      if (!button) {
        if (!els.exportMenu.hidden) toggleExportMenu(false);
        return;
      }

      var action = button.getAttribute('data-action');
      if (action !== 'export-menu' && !els.exportMenu.hidden) toggleExportMenu(false);

      switch (action) {
        case 'library': flushSave(); Router.go('dashboard'); break;
        case 'sync-cloud': cloudClicked(); break;
        case 'open': actionOpenFile(); break;
        case 'toggle-navigator': toggleNavigator(); break;
        case 'toggle-title-page': toggleTitlePage(); break;
        case 'export-menu': toggleExportMenu(); break;
        case 'export-pdf': actionPrint(); break;
        case 'export-fountain': actionExport('fountain'); break;
        case 'export-txt': actionExport('txt'); break;
        case 'export-pitch': actionExportPitch(); break;
        case 'export-json': actionExport('json'); break;
      }
    });

    /* Pane bars */
    els.boardPane.addEventListener('click', function (e) {
      var button = e.target.closest ? e.target.closest('.pane-bar [data-act]') : null;
      if (!button) return;
      var act = button.getAttribute('data-act');
      if (act === 'add-beat') BOARD.add();
      else if (act === 'add-act') BOARD.addAct();
    });

    els.outlinePane.addEventListener('click', function (e) {
      var mode = e.target.closest ? e.target.closest('[data-act="outline-mode"]') : null;
      if (mode) { setOutlineMode(mode.getAttribute('data-mode')); return; }

      var button = e.target.closest ? e.target.closest('[data-act="add-outline"]') : null;
      if (button) addBlock(button.getAttribute('data-type'));
    });

    els.zoomStrip.addEventListener('input', function () {
      applyOutlineZoom(zoomFromSlider(els.zoomStrip.value), true);
    });

    els.zoomTimeline.addEventListener('input', function () {
      applyOutlineZoom(zoomFromSlider(els.zoomTimeline.value), true);
    });

    /* The number beside the slider is typed into directly. */
    els.zoomPages.addEventListener('change', function () {
      applyOutlineZoom(parseInt(els.zoomPages.value, 10), true);
    });

    els.zoomPages.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); els.zoomPages.blur(); }
      if (e.key === 'Escape') { syncZoomControls(); els.zoomPages.blur(); }
    });

    els.notesPane.addEventListener('click', function (e) {
      var button = e.target.closest ? e.target.closest('.pane-bar [data-act]') : null;
      if (!button) return;
      if (button.getAttribute('data-act') === 'add-note') NOTES.add();
      else if (button.getAttribute('data-act') === 'add-note-section') NOTES.addPage();
    });

    els.pitchPane.addEventListener('click', function (e) {
      var button = e.target.closest ? e.target.closest('.pane-bar [data-act]') : null;
      if (!button) return;

      switch (button.getAttribute('data-act')) {
        case 'pitch-draw': setSaveState(PITCH.drawFromScript(), true); break;
        case 'pitch-prompts': PITCH.togglePrompts(); break;
        case 'pitch-copy': actionCopyPitch(); break;
        case 'pitch-print': actionPrint(); break;
      }
    });

    /* Re-fit the outline when the window changes size — pages-per-pixel moves. */
    global.addEventListener('resize', function () {
      if (view === 'outline' && outlineMode === 'timeline') {
        TIMELINE.render();
        syncZoomControls();
      }
    });

    /* The two boxes at the top of the script are the title page's title and
       author, not copies of them: typing here writes straight onto the sheet,
       and Enter opens it with the caret already in that field. */
    ['title', 'author'].forEach(function (field) {
      var box = field === 'title' ? els.title : els.author;

      box.addEventListener('input', function () {
        TP.setField(field, box.value);
        PITCH.setHeading(els.title.value, els.author.value);
        if (view === 'pitch') PITCH.render();
        scheduleSave();
        refresh();
      });

      box.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        box.blur();
        if (!TP.isVisible()) toggleTitlePage(true);
        TP.focusField(field);
      });
    });

    /* Right-click (or a two-finger tap) anywhere in the screenplay. */
    els.script.addEventListener('contextmenu', function (e) {
      var el = e.target.closest ? e.target.closest('.el') : null;
      if (!el || !doc) return;
      var index = E.indexOfEl(el);
      if (index < 0) return;
      e.preventDefault();
      lastCaret = index;
      scriptMenu(el, index, e.clientX, e.clientY);
    });

    els.typeSelect.addEventListener('change', function () {
      E.setCurrentType(els.typeSelect.value);
      els.script.focus();
    });

    els.zoom.addEventListener('change', applyZoom);

    /* Keeping up with the scroll as it happens, rather than only on the way
       out, means the place survives closing the tab as well as changing view. */
    els.stage.addEventListener('scroll', rememberPlaceSoon, { passive: true });
    global.addEventListener('beforeunload', rememberPlace);

    els.continueds.addEventListener('change', function () {
      if (!doc) return;
      doc.continueds = els.continueds.checked;
      scheduleSave();
      refresh();
    });

    document.addEventListener('keydown', function (e) {
      var mod = e.metaKey || e.ctrlKey;

      if (!mod) {
        if (e.key === 'Escape' && !els.exportMenu.hidden) toggleExportMenu(false);
        return;
      }
      if (HUD.isOpen()) return;

      switch (e.key.toLowerCase()) {
        case 's':
          e.preventDefault();
          flushSave();
          setSaveState('Saved', true);
          break;
        case 'o':
          e.preventDefault();
          actionOpenFile();
          break;
        case 'p':
          e.preventDefault();
          actionPrint();
          break;
        case 'j':
          if (view === 'script') { e.preventDefault(); toggleNavigator(); }
          break;
      }
    });

    global.addEventListener('beforeunload', function (e) {
      flushSave();
      FOLDER.flush();
      DRIVE.flush();
      if (dirty) { e.preventDefault(); e.returnValue = ''; }
    });

    /* Switching away is the moment a laptop lid usually comes down, so the
       folder gets whatever is still sitting on its timer. */
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { flushSave(); FOLDER.flush(); DRIVE.flush(); }
    });

    global.addEventListener('resize', refresh);
    global.addEventListener('afterprint', refresh);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) return;
      refresh();
      refreshStoryBarSoon();
    });
  }

  /* --- Boot --------------------------------------------------------------------- */

  function boot() {
    els = {
      viewDashboard: $('view-dashboard'),
      viewProject: $('view-project'),
      stage: $('stage'),
      boardPane: $('board-pane'),
      outlinePane: $('outline-pane'),
      script: $('script'),
      paperWrap: $('paper-wrap'),
      paper: $('paper'),
      guides: $('page-guides'),
      title: $('doc-title'),
      author: $('doc-author'),
      typeSelect: $('type-select'),
      pageCount: $('page-count'),
      saveState: $('save-state'),
      zoom: $('zoom'),
      continueds: $('continueds'),
      exportMenu: $('export-menu'),
      exportButton: document.querySelector('[data-action="export-menu"]'),
      fileInput: $('file-input'),
      backupInput: $('backup-input'),
      titlePageButton: $('btn-title-page'),
      navigatorButton: $('btn-navigator'),
      timeline: $('timeline'),
      outlineScroll: $('outline-scroll'),
      outlineHint: $('outline-hint'),
      outlineCount: $('outline-count'),
      zoomTimelineWrap: $('tl-zoom-wrap'),
      zoomTimeline: $('tl-zoom'),
      zoomPages: $('tl-zoom-pages'),
      notesPane: $('notes-pane'),
      pitchPane: $('pitch-pane'),
      scriptBar: $('script-bar'),
      zoomStrip: $('ml-zoom'),
      storySceneNo: $('story-scene-no'),
      storySceneText: $('story-scene-text'),
      storyPage: $('story-page'),
      storyPercent: $('story-percent'),
      miniLanes: $('minilanes'),
      miniToggle: $('ml-toggle')
    };

    els.typeSelect.innerHTML = SW.TYPES.map(function (type) {
      return '<option value="' + type + '">' + SW.TYPE_LABEL[type] + '</option>';
    }).join('');

    E.init({
      root: els.script,
      onChange: function () {
        scheduleSave();
        refresh();
        SMART.refresh();
      },
      onCaret: function (type) {
        if (type && els.typeSelect.value !== type) els.typeSelect.value = type;
        /* Remembered here rather than in the story bar, which only redraws on
           an animation frame: a note sent over from the notepad has to land on
           the line the caret was really last on. */
        var index = E.currentIndex();
        if (index >= 0) lastCaret = index;
        SMART.onCaret();
        HUD.refresh();
        refreshStoryBarSoon();
      }
    });

    TP.init({
      root: $('title-page'),
      sheet: $('title-page-paper'),
      addEpisode: $('tp-add-episode'),
      /* The sheet's title and author are the toolbar's, so typing on one shows
         up in the other straight away. */
      onChange: function (field, value) {
        if (field === 'title') els.title.value = value;
        else if (field === 'author') els.author.value = value;
        scheduleSave();
        refresh();
      }
    });

    NAV.init({
      panel: $('navigator'),
      list: $('navigator-list'),
      foot: $('navigator-foot'),
      button: els.navigatorButton,
      onJump: function (index) { E.focusIndex(index); refreshStoryBarSoon(); }
    });

    /* The same physical key on either platform, but it is not called the same
       thing on them, and the hint should say what is written on the key. */
    var elementsKey = $('hint-elements-key');
    if (elementsKey) {
      elementsKey.textContent =
        /Mac|iPhone|iPad/i.test(global.navigator.platform || global.navigator.userAgent)
          ? '[⌥ Option]' : '[Alt]';
    }

    HUD.init({
      panel: $('elements-hud'),
      list: $('elements-hud-list'),
      /* Elements belong to script lines, so holding Option anywhere else — the
         board, the outline, the notes, the library — does nothing. */
      enabled: function () { return view === 'script'; },
      currentType: function () {
        if (view !== 'script') return null;
        var index = E.currentIndex();
        var list = E.getElements();
        return index >= 0 && list[index] ? list[index].type : null;
      },
      onPick: function (type) {
        if (view !== 'script') return;
        E.setCurrentType(type);
        els.script.focus();
      }
    });

    DASH.init({
      root: els.viewDashboard,
      grid: $('project-grid'),
      search: $('project-search'),
      count: $('project-count'),
      trashCount: $('trash-count'),
      newMenu: $('new-menu'),
      folderBar: $('dashboard-folder'),
      onCreate: createProject,
      onBackup: actionBackup,
      onRestore: actionRestore,
      onUpload: actionOpenFile,
      driveBar: $('dashboard-drive'),
      onDriveConnect: connectDrive,
      onDriveCheck: function () {
        DRIVE.reconcile().then(function (result) {
          DASH.render();
          if (!result) return;
          if (result.pulled) {
            global.alert(result.pulled === 1
              ? '1 script came down from Drive.'
              : result.pulled + ' scripts came down from Drive.');
          }
        });
      },
      onDrivePick: function () {
        /* Offered from the empty library before anyone has signed in, so
           the sign-in happens on the way rather than as a separate errand. */
        var ready = DRIVE.canPick()
          ? Promise.resolve(true)
          : DRIVE.connect().then(function () { DASH.render(); return DRIVE.canPick(); });

        ready.then(function (ok) { if (ok) pickFromDrive(); });
      },
      onDriveFolder: chooseDriveFolder,
      onDriveChange: changeDrive,
      onFolderConnect: connectFolder,
      onFolderReconnect: function () { FOLDER.reconnect().then(afterFolder); },
      onFolderChange: changeFolder,
      onOpen: function (id) { Router.go('script', id); },
      onRename: function (id) {
        var project = Store.list().filter(function (p) { return p.id === id; })[0];
        var name = global.prompt('Rename script', project ? project.title : '');
        if (name === null) return;
        Store.rename(id, name.trim());
        DASH.render();
      },
      onSyncCloud: cloudClicked,
      onColour: function (id, hue) { Store.setHue(id, hue); DASH.render(); },
      onDuplicate: function (id) { Store.duplicate(id); DASH.render(); },
      /* Deleting is undoable now — the script moves to the trash and the tally
         beside it goes up — so it no longer stops to ask. */
      onDelete: function (id) {
        Store.trash(id);
        DASH.render();
      },
      onUntrash: function (id) {
        Store.restore(id);
        DASH.render();
      },
      onPurge: function (id) {
        var project = Store.listTrash().filter(function (p) { return p.id === id; })[0];
        var label = (project && project.title) || 'this script';
        if (!global.confirm('Delete “' + label + '” for good?\n\nThis cannot be undone.')) return;
        Store.purge(id);
        DASH.render();
      },
      onEmptyTrash: function () {
        var count = Store.listTrash().length;
        if (!count) return;
        var what = count === 1 ? 'the script in the trash' : 'all ' + count + ' scripts in the trash';
        if (!global.confirm('Delete ' + what + ' for good?\n\nThis cannot be undone.')) return;
        Store.emptyTrash();
        DASH.render();
      }
    });

    BOARD.init({
      canvas: $('board-canvas'),
      count: $('beat-count'),
      onChange: function () { scheduleSave(); },
      onLinks: function (links) {
        if (doc) doc.beatLinks = links;
        scheduleSave();
      },
      onSendToOutline: function (beat) {
        if (!doc) return;
        OUTLINE.setData(doc.elements, lastPageOf);
        OUTLINE.appendFromBeat(beat);
        scheduleSave();
        setSaveState('Sent to outline', true);
      },
      /* The notepad's pages, so the board can offer them by name. */
      notePages: function () { return doc ? NOTES.getPages() : []; },
      /* Words picked out in a beat, made into a note on the page chosen. The
         beat's own name goes in the note's body, so the note still says what
         it was written against once it is over on the notepad. The note is
         handed back so the board can open it then and there. */
      onCreateNote: function (beat, words, pageId) {
        if (!doc) return null;
        var from = (beat.title || '').trim();
        var note = NOTES.create({
          title: words,
          text: '',
          page: pageId
        });
        if (from) note.text = '';
        doc.notes = NOTES.getNotes();
        scheduleSave();
        setSaveState('Note added', true);
        return note;
      },
      /* What a note says, for the window the board opens over a marked
         phrase, and where it is filed. */
      noteById: function (id) {
        var note = NOTES.getNotes().filter(function (n) { return n.id === id; })[0];
        if (!note) return null;
        var page = NOTES.getPages().filter(function (p) { return p.id === note.page; })[0];
        return {
          id: note.id,
          title: note.title,
          text: note.text,
          page: page ? ((page.title || '').trim() || 'Notes') : ''
        };
      },
      onEditNote: function (id, field, value) {
        NOTES.update(id, field, value);
        if (doc) doc.notes = NOTES.getNotes();
        scheduleSave();
      }
    });

    SNOTES.init({
      rail: $('note-rail'),
      paper: $('paper'),
      script: els.script,
      onOpenNotes: function () { if (doc) Router.go('notes', doc.id); },
      /* What the note is pinned to, for naming one that has no title yet. */
      pinnedText: function (id) { return E.noteText(id); },

      /* Opening a note moves the caret into it; closing one puts the caret back
         on the line it came from. Without that the script would be left with no
         caret in it, and the next click into it would start again at the top. */
      caretNow: function () {
        var index = E.currentIndex();
        return { index: index >= 0 ? index : lastCaret, offset: E.caretOffset() };
      },
      caretBack: function (at) {
        if (view !== 'script') return;
        var top = els.stage.scrollTop;
        E.setCaret(at.index, at.offset);
        els.stage.scrollTop = top;
      },
      /* A note written in the margin is the notepad's note: the edit goes to the
         board, which is what the file is saved from. */
      onEdit: function (id, field, value) {
        if (doc) NOTES.update(id, field, value);
      },
      onUnpin: function (id) {
        if (!doc || !id) return;
        var list = view === 'script' ? E.getElements() : doc.elements;
        list.forEach(function (el) { if (el.note === id) unpinFrom(el); });
        applyElementsToScript(list);
        refresh();
      },
      /* Deleted from the margin, the note goes from the notepad as well — and
         the notepad takes the marker off the script on its way out. */
      onDelete: function (id) {
        if (!doc || !id) return;
        if (NOTES.remove(id)) setSaveState('Note deleted', true);
      },
      /* Whatever the open note is pinned to — a line or a few words — is lit
         brighter than the rest. */
      onHighlight: function (id) {
        Array.prototype.forEach.call(
          els.script.querySelectorAll('.el[data-note], .sn-mark'),
          function (node) {
            var on = !!id && (node.getAttribute('data-note') === id ||
              (node.parentNode && node.parentNode.getAttribute &&
               node.parentNode.getAttribute('data-note') === id));
            node.classList.toggle('is-note-open', on);
          });
      }
    });

    function openInScript(index) {
      if (!doc) return;
      Router.go('script', doc.id);
      global.setTimeout(function () { E.focusIndex(index); }, 60);
    }

    OUTLINE.init({
      list: $('outline-list'),
      scroller: $('outline-scroll'),
      count: $('outline-count'),
      onChange: function (elements) {
        if (doc) doc.elements = elements;
        scheduleSave();
      },
      onOpenInScript: openInScript
    });

    TIMELINE.init({
      host: els.timeline,
      onChange: function (elements) {
        if (doc) doc.elements = elements;
        scheduleSave();
      },
      onLanes: function (lanes) {
        if (doc) doc.lanes = lanes;
        updateOutlineCount();
        scheduleSave();
      },
      onOpenInScript: openInScript
    });

    SMART.init({
      panel: $('smarttype'),
      list: $('smarttype-list'),
      root: els.script,
      editor: E
    });

    NOTES.init({
      host: $('notes-grid'),
      filters: $('note-filters'),
      pages: $('note-pages'),
      search: $('note-search'),
      count: $('note-count'),
      onChange: function (list) {
        if (doc) doc.notes = list;
        scheduleSave();
      },
      /* The pages of the notepad — named, and filed under. */
      onPages: function (list) {
        if (doc) doc.notePages = list;
        scheduleSave();
      },
      /* A picture is far bigger than anything else a note holds, so it is
         written to the file at once rather than on the usual delay — and the
         notepad is told whether there was room for it. */
      onImage: function () {
        if (!doc) return true;
        if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
        var data = syncFromViews();
        var ok = !!(data && Store.save(data));
        dirty = !ok;
        setSaveState(ok ? 'Saved' : 'Not saved', ok);
        return ok;
      },
      /* A note doesn't get pasted into the screenplay: it is pinned to the line
         the caret was last on, which colours that line and puts the note's
         title out in the margin beside it. */
      onSendToScript: function (note) {
        if (!doc) return;
        var at = Math.max(0, Math.min(doc.elements.length - 1, lastCaret));

        if (view === 'script') {
          at = E.setNoteAt(at, note.id);
          doc.elements = E.getElements();
        } else {
          doc.elements[at].note = note.id;
        }

        scheduleSave();
        /* The note's own card now says where it has landed. */
        if (view === 'notes') { NOTES.setPins(notePins()); NOTES.render(); }

        var where = (doc.elements[at].text || '').trim();
        setSaveState('Marked at ' + (where ? '“' + where.slice(0, 24) + '”' : 'the caret'), true);
      },

      /* A deleted note takes its marker off the script with it. */
      onRemoved: function (id) {
        if (!doc) return;
        var list = view === 'script' ? E.getElements() : doc.elements;
        var touched = false;
        list.forEach(function (el) {
          if (el.note === id) { unpinFrom(el); touched = true; }
        });
        if (!touched) return;
        if (view === 'script') applyElementsToScript(list);
        else { doc.elements = list; scheduleSave(); }
      }
    });

    PITCH.init({
      host: $('pitch-sheet'),
      template: $('pitch-template'),
      prompts: $('pitch-prompts'),
      hint: $('pitch-hint'),
      count: $('pitch-count'),
      onChange: function (pitch) {
        if (doc) doc.pitch = pitch;
        scheduleSave();
      },
      /* The pitch page is only ever the front one when it asks this, so the
         element array on the document is the current one. */
      fromScript: function () {
        return doc ? SW.pitchFromScript(doc) : {};
      }
    });

    MINI.init({
      host: els.miniLanes,
      onJump: function (index) { E.focusIndex(index); refreshStoryBarSoon(); },
      onOpenOutline: function () { if (doc) Router.go('outline', doc.id); },

      /* The strip edits a copy of the elements; put the result back into the
         script. Placement is written onto the existing nodes, and a move
         reorders those same nodes, so the caret and undo history survive. */
      onCommit: function (mode, list) {
        if (!doc || view !== 'script') return;
        E.applyPlan(list);
        if (mode === 'move') E.resequenceOutline(doc.lanes);
        doc.elements = E.getElements();
        scheduleSave();
        if (mode !== 'place') refresh();
      },

      /* Renaming and deleting change the element list itself rather than just
         its placement, so they go back through the editor. */
      onRename: function (list, index) {
        applyElementsToScript(list, index);
      },

      onStructure: function (list) {
        applyElementsToScript(list);
      },

      onLanes: function (lanes) {
        if (doc) doc.lanes = lanes;
        scheduleSave();
      }
    });

    els.miniToggle.addEventListener('click', function () {
      var next = !MINI.isCollapsed();
      MINI.setCollapsed(next);
      els.scriptBar.hidden = next;          /* the bar belongs to the strip */
      els.miniToggle.setAttribute('aria-expanded', String(!next));
      try {
        global.localStorage.setItem('screenwriter.miniLanes', next ? '0' : '1');
      } catch (e) { /* ignore */ }
      if (!next) { MINI.invalidate(); refreshStoryBarSoon(); }
    });

    bind();
    Store.migrateLegacy();

    /* The folder redraws the library whenever its own state moves — granted,
       lapsed, gone — so the head never claims to be saving somewhere it is not. */
    DRIVE.onChange(function (info) { DASH.renderDrive(info); paintCloud(info); });
    paintCloud(DRIVE.state());
    DASH.renderDrive(DRIVE.state());
    DRIVE.restore().then(function () { DASH.render(); });

    FOLDER.onChange(function (info) { DASH.renderFolder(info); });
    DASH.renderFolder(FOLDER.state());
    FOLDER.restore().then(function (result) {
      if (result && result.pulled) DASH.render();
    });

    try {
      var zoom = global.localStorage.getItem('screenwriter.zoom');
      if (zoom) { els.zoom.value = zoom; applyZoom(); }
var saved = parseInt(global.localStorage.getItem('screenwriter.outlinePages'), 10);
      applyOutlineZoom(isFinite(saved) ? saved : 0, false);
      if (global.localStorage.getItem('screenwriter.miniLanes') === '0') {
        MINI.setCollapsed(true);
        els.scriptBar.hidden = true;
        els.miniToggle.setAttribute('aria-expanded', 'false');
      }
    } catch (e) { /* ignore */ }

    Router.init(onRoute);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
