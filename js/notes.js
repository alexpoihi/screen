/* notes.js — the brainstorming page. A notepad for everything that isn't the
   script yet: ideas, character thoughts, lines you don't have a scene for,
   songs you can hear over a scene, and shots you want to remember to take.

   It is a board rather than a list: every note keeps its own place and size, so
   they can be grouped by hand — everything about one character in one corner,
   the songs in another — which is a kind of categorising the category chips
   can't do. Notes are also categorised and filterable, and a note filed under
   Shot carries a shot type, so a shot list is the board filtered to that
   category. */
(function (global) {
  'use strict';

  var SW = global.SW;
  var N = SW.notes = {};

  var host = null;
  var filterBar = null;
  var pageBar = null;
  var searchInput = null;
  var countLabel = null;
  var callbacks = {};

  var notes = [];
  var pages = [];
  var pins = {};            /* note id -> where it is marked in the script */
  var openPage = '';        /* the page being looked at */
  var filter = 'all';
  var query = '';

  var drag = null;
  var tabDrag = null;
  var tabDragged = false;   /* swallows the click at the end of a tab drag */
  var GRID = 10;
  var SLACK = 320;

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function find(id) {
    for (var i = 0; i < notes.length; i++) {
      if (notes[i].id === id) return notes[i];
    }
    return null;
  }

  function nodeFor(id) {
    return host.querySelector('.note[data-id="' + id + '"]');
  }

  function touch(note) {
    note.updatedAt = Date.now();
    callbacks.onChange(notes);
  }

  /* --- Sections ----------------------------------------------------------------
     The notepad is kept in sections — Act One, the characters, the songs —
     named by you or taken from the script. Everything below is about the
     section being looked at and nothing else, so a section is a desk of its own
     rather than a filter over one big pile.

     The file calls them pages — `doc.notePages`, and `page` on a note — which
     is what they were called when they were written, and renaming them in the
     file would cost everyone the sections they already have. Only the word has
     changed. */

  function findPage(id) {
    for (var i = 0; i < pages.length; i++) {
      if (pages[i].id === id) return pages[i];
    }
    return null;
  }

  function currentPage() {
    return findPage(openPage) || pages[0] || null;
  }

  /* Every section has an id and every note names one, so a note can only be in
     the section it says it is in. */
  function settle() {
    if (!pages.length) pages = SW.defaultNotePages();
    if (!findPage(openPage)) openPage = pages[0].id;

    var known = {};
    pages.forEach(function (page) { known[page.id] = true; });
    notes.forEach(function (note) {
      if (!known[note.page]) note.page = pages[0].id;
    });
  }

  function onPage() {
    var page = currentPage();
    return page ? notes.filter(function (note) { return note.page === page.id; }) : [];
  }

  /* --- What's on screen ------------------------------------------------------ */

  function visible() {
    var q = query.trim().toLowerCase();
    return onPage().filter(function (note) {
      if (filter !== 'all' && note.category !== filter) return false;
      if (!q) return true;
      var hay = (note.title + ' ' + note.text + ' ' + note.shot).toLowerCase();
      return q.split(/\s+/).every(function (term) { return hay.indexOf(term) !== -1; });
    });
  }

  /* --- Placing ---------------------------------------------------------------- */

  var GAP = 18;             /* daylight kept between notes laid out by hand */

  function overlaps(note, other) {
    return note.x < other.x + other.w + GAP &&
           other.x < note.x + note.w + GAP &&
           note.y < other.y + other.h + GAP &&
           other.y < note.y + note.h + GAP;
  }

  /* A note that has no place of its own yet — just written, just moved into
     this section, or out of a file from before notes had places — is given one
     where nothing else is. Whole rectangles are compared rather than corners,
     so a tall note and a wide one can't be laid one over the other; and only
     unplaced notes are moved, since a note put somewhere by hand is where it is
     meant to be, even if that is on top of another. */
  function place(list) {
    var width = Math.max(host ? host.clientWidth : 0, 640);
    var taken = list.filter(function (note) { return note.x != null && note.y != null; });

    list.forEach(function (note) {
      if (note.x != null && note.y != null) return;

      var columns = Math.max(1, Math.floor((width - 40) / (note.w + GAP)));
      var found = false;

      for (var i = 0; !found && i < taken.length + list.length + columns + 1; i++) {
        note.x = 20 + (i % columns) * (note.w + GAP);
        note.y = 20 + Math.floor(i / columns) * (note.h + GAP);
        found = !taken.some(function (other) { return overlaps(note, other); });
      }

      /* Nowhere clear in all of that: below everything, where there always is. */
      if (!found) {
        var floor = 20;
        taken.forEach(function (other) { floor = Math.max(floor, other.y + other.h + GAP); });
        note.x = 20;
        note.y = floor;
      }

      taken.push(note);
    });
  }

  /* Grow the board to hold the furthest note in this section plus room to keep
     going. Another section's notes are on another desk and don't stretch this
     one. */
  function resizeCanvas() {
    var maxX = 0, maxY = 0;
    onPage().forEach(function (note) {
      maxX = Math.max(maxX, (note.x || 0) + note.w);
      maxY = Math.max(maxY, (note.y || 0) + note.h);
    });
    host.style.minWidth = (maxX + SLACK) + 'px';
    host.style.minHeight = (maxY + SLACK) + 'px';
  }

  /* --- Rendering -------------------------------------------------------------- */

  function noteHtml(note) {
    var category = SW.noteCategory(note.category);
    var isShot = note.category === 'shot';
    var colour = SW.NOTE_COLOUR[category.id] || SW.NOTE_COLOUR.general;

    /* The card carries its category's colour as a variable, and the styles make
       the band, its type and its rule out of that one value. */
    return '' +
      '<article class="note' + (note.pinned ? ' is-pinned' : '') + '" data-id="' +
          escapeHtml(note.id) + '" data-category="' + escapeHtml(note.category) + '" ' +
          'style="--note-colour:' + colour + ';' +
                 'left:' + (note.x || 0) + 'px;top:' + (note.y || 0) + 'px;' +
                 'width:' + note.w + 'px;height:' + note.h + 'px">' +
        '<header class="note-head" data-act="drag" title="Drag to move">' +
          '<span class="note-chip">' + escapeHtml(category.label) + '</span>' +
          (note.pinned ? '<span class="note-pin" title="Pinned">📌</span>' : '') +
          '<button type="button" class="note-more" data-act="menu" ' +
                  'title="More" aria-label="Note actions">⋯</button>' +
        '</header>' +
        (isShot
          ? '<label class="note-shot"><span class="sr-only">Shot type</span>' +
            '<select data-act="shot">' +
              '<option value="">Shot type…</option>' +
              SW.SHOT_TYPES.map(function (type) {
                return '<option value="' + escapeHtml(type) + '"' +
                  (note.shot === type ? ' selected' : '') + '>' + escapeHtml(type) + '</option>';
              }).join('') +
            '</select></label>'
          : '') +
        (note.image
          ? '<figure class="note-image"><img src="' + escapeHtml(note.image) +
            '" alt="" draggable="false" title="Click to see it full size"></figure>'
          : '') +
        '<div class="note-title" contenteditable="true" data-field="title" ' +
             'data-placeholder="Title" spellcheck="false">' + escapeHtml(note.title) + '</div>' +
        '<div class="note-text" contenteditable="true" data-field="text" ' +
             'data-placeholder="Write it down before you lose it…">' +
          escapeHtml(note.text) + '</div>' +
        pinHtml(note) +
        '<div class="note-resize" data-act="resize" title="Drag to resize"></div>' +
      '</article>';
  }

  /* A note marked on the script says so at the foot of its card: where in the
     script it sits, and the words it is pinned to. It is written rather than
     drawn — a line of grey italics under the note, out of the way of it. */
  function pinHtml(note) {
    var pin = pins[note.id];
    if (!pin) return '';

    return '<div class="note-where" title="Where this note is marked in the script">' +
      escapeHtml(pin.where) +
      (pin.text ? '<span class="note-where-text">“' + escapeHtml(pin.text) + '”</span>' : '') +
      '</div>';
  }

  N.render = function () {
    if (!host) return;
    settle();

    var here = onPage();
    place(here);
    var shown = visible();

    if (!here.length) {
      host.innerHTML = '<div class="board-empty">' +
        '<h2>Nothing written down yet</h2>' +
        '<p>Somewhere to put an idea before it has a scene: a line of dialogue, ' +
        'a thought about a character, a shot you want to remember to take.</p>' +
        '<button type="button" class="primary" data-act="add">Add a note</button>' +
        '</div>';
    } else if (!shown.length) {
      host.innerHTML = '<div class="board-empty"><h2>Nothing matches</h2>' +
        '<p>No notes in this section in this category matching “' +
        escapeHtml(query) + '”.</p></div>';
    } else {
      host.innerHTML = shown.map(noteHtml).join('');
      resizeCanvas();
    }

    host.classList.toggle('is-empty', !here.length || !shown.length);
    renderFilters(here);
    renderPages();

    if (countLabel) {
      countLabel.textContent = here.length
        ? (shown.length === here.length
            ? here.length + (here.length === 1 ? ' note' : ' notes')
            : shown.length + ' of ' + here.length)
        : '';
    }
  };

  /* The categories are counted over the section being looked at, since that is
     what the chips filter. */
  function renderFilters(here) {
    if (!filterBar) return;

    var counts = {};
    here.forEach(function (note) {
      counts[note.category] = (counts[note.category] || 0) + 1;
    });

    var chips = [{ id: 'all', label: 'All', n: here.length }].concat(
      SW.NOTE_CATEGORIES
        .filter(function (c) { return counts[c.id]; })
        .map(function (c) { return { id: c.id, label: c.label, n: counts[c.id] }; })
    );

    filterBar.innerHTML = chips.map(function (chip) {
      return '<button type="button" class="note-filter" data-filter="' + chip.id + '"' +
        (filter === chip.id ? ' aria-pressed="true"' : ' aria-pressed="false"') + '>' +
        escapeHtml(chip.label) + '<span class="note-filter-n">' + chip.n + '</span></button>';
    }).join('');
  }

  function renderPages() {
    if (!pageBar) return;

    var counts = {};
    notes.forEach(function (note) { counts[note.page] = (counts[note.page] || 0) + 1; });

    pageBar.innerHTML = pages.map(function (page, i) {
      var open = page.id === openPage;
      return '<button type="button" class="note-page" role="tab" data-page="' +
        escapeHtml(page.id) + '" aria-selected="' + (open ? 'true' : 'false') + '" ' +
        'title="Double-click to rename · right-click for more · drop notes here to file them">' +
        '<span class="note-page-title">' + escapeHtml(SW.notePageTitle(page, i)) + '</span>' +
        '<span class="note-page-n">' + (counts[page.id] || 0) + '</span>' +
        '</button>';
    }).join('');
  }

  /* --- Mutations -------------------------------------------------------------- */

  /* Adds a note that already has its content — the way one made by
     right-clicking a line of the script arrives. It lands at the top of the
     board with no place of its own, so it is laid out with the rest. */
  N.create = function (fields) {
    settle();
    var note = SW.newNote(fields || {});
    if (!findPage(note.page)) note.page = openPage;
    notes.unshift(note);
    callbacks.onChange(notes);
    N.render();
    return note;
  };

  /* An edit made away from the board — a note opened from the script's margin —
     put onto the note here, since this is where the file is saved from. The card
     is patched rather than redrawn: a redraw of a board nobody is looking at is
     wasted, and a redraw of one somebody is looking at would take their caret
     with it. */
  N.update = function (id, field, value) {
    var note = find(id);
    if (!note || typeof value !== 'string' || note[field] === value) return null;
    note[field] = value;

    var node = host ? nodeFor(id) : null;
    var card = node ? node.querySelector('[data-field="' + field + '"]') : null;
    if (card && card.textContent !== value && card !== document.activeElement) {
      card.textContent = value;
    }

    touch(note);
    return note;
  };

  N.add = function (category, at) {
    settle();
    var note = SW.newNote({
      category: category || (filter === 'all' ? 'idea' : filter),
      page: openPage,
      x: at ? at.x : null,
      y: at ? at.y : null
    });
    notes.unshift(note);
    callbacks.onChange(notes);
    N.render();

    var node = nodeFor(note.id);
    if (node) {
      node.scrollIntoView({ block: 'nearest' });
      focusField(node.querySelector('[data-field="title"]'));
    }
    return note;
  };

  /* --- Moving and resizing ----------------------------------------------------- */

  function onPointerDown(e) {
    if (e.button === 2) return;
    var handle = e.target.closest
      ? e.target.closest('[data-act="drag"], [data-act="resize"]')
      : null;
    if (!handle) return;
    /* The ⋯ button lives in the header, which is also the drag handle. */
    if (e.target.closest('[data-act="menu"]')) return;

    var node = handle.closest('.note');
    if (!node) return;
    var note = find(node.getAttribute('data-id'));
    if (!note) return;

    e.preventDefault();
    var box = host.getBoundingClientRect();
    drag = {
      id: note.id,
      pointerId: e.pointerId,
      mode: handle.getAttribute('data-act'),
      over: null,
      startX: e.clientX,
      startY: e.clientY,
      originW: note.w,
      originH: note.h,
      offsetX: e.clientX - box.left - note.x,
      offsetY: e.clientY - box.top - note.y,
      moved: false
    };
    node.classList.add(drag.mode === 'resize' ? 'is-resizing' : 'is-dragging');
    handle.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    var note = find(drag.id);
    var node = nodeFor(drag.id);
    if (!note || !node) return;
    drag.moved = true;

    if (drag.mode === 'resize') {
      note.w = Math.max(SW.NOTE_MIN_WIDTH,
        Math.round((drag.originW + e.clientX - drag.startX) / GRID) * GRID);
      note.h = Math.max(SW.NOTE_MIN_HEIGHT,
        Math.round((drag.originH + e.clientY - drag.startY) / GRID) * GRID);
      node.style.width = note.w + 'px';
      node.style.height = note.h + 'px';
      return;
    }

    var box = host.getBoundingClientRect();
    note.x = Math.max(0, Math.round((e.clientX - box.left - drag.offsetX) / GRID) * GRID);
    note.y = Math.max(0, Math.round((e.clientY - box.top - drag.offsetY) / GRID) * GRID);
    node.style.left = note.x + 'px';
    node.style.top = note.y + 'px';

    /* Carried up to the tabs, the note is being filed rather than moved: the
       section under the pointer lights up and says so. */
    drag.over = tabUnder(e.clientX, e.clientY);
    markTabTarget(drag.over);
    node.classList.toggle('is-filing', !!drag.over);
  }

  /* Which section tab, if any, is under the pointer. The card is dragged with
     the pointer captured, so the tabs never see the pointer themselves and are
     found by where it is instead. */
  function tabUnder(x, y) {
    if (!pageBar) return null;
    var box = pageBar.getBoundingClientRect();
    if (x < box.left || x > box.right || y < box.top || y > box.bottom) return null;

    var found = null;
    Array.prototype.forEach.call(pageBar.querySelectorAll('.note-page'), function (tab) {
      var at = tab.getBoundingClientRect();
      if (x >= at.left && x <= at.right) found = tab.getAttribute('data-page');
    });
    return found;
  }

  function markTabTarget(id) {
    if (!pageBar) return;
    Array.prototype.forEach.call(pageBar.querySelectorAll('.note-page'), function (tab) {
      tab.classList.toggle('is-filing', !!id && tab.getAttribute('data-page') === id);
    });
  }

  function onPointerUp(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    var node = nodeFor(drag.id);
    if (node) node.classList.remove('is-dragging', 'is-resizing', 'is-filing');
    var note = find(drag.id);
    var moved = drag.moved;
    var over = drag.over;
    drag = null;
    markTabTarget(null);
    if (!moved || !note) return;

    /* Dropped on a section: it goes there and finds its own space, and where it
       was dragged to on the way counts for nothing. */
    if (over && over !== note.page) { setPage(note, over); return; }
    if (over) { N.render(); return; }

    resizeCanvas();
    touch(note);
  }

  function focusField(field) {
    if (!field) return;
    field.focus();
    var range = document.createRange();
    range.selectNodeContents(field);
    range.collapse(false);
    var sel = global.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function remove(note) {
    var label = (note.title || note.text || '').trim();
    if (label && !global.confirm('Delete this note?\n\n' + label.slice(0, 120))) return false;
    notes = notes.filter(function (n) { return n.id !== note.id; });
    callbacks.onChange(notes);
    /* Any line in the script marked with it loses its marker. */
    if (callbacks.onRemoved) callbacks.onRemoved(note.id);
    N.render();
    return true;
  }

  /* Deleting a note from somewhere else — the margin of the script — is the
     same deletion: there is one note, and it goes from both. */
  N.remove = function (id) {
    var note = find(id);
    return note ? remove(note) : false;
  };

  function setCategory(note, category) {
    note.category = category;
    if (category !== 'shot') note.shot = '';
    touch(note);
    N.render();
  }

  /* A note moved to another section arrives with no place of its own, so that
     section finds it one where nothing else is rather than dropping it on top
     of something. */
  function setPage(note, pageId) {
    if (!findPage(pageId) || note.page === pageId) return;
    note.page = pageId;
    note.x = null;
    note.y = null;
    touch(note);
    N.render();
  }

  /* --- Pictures ---------------------------------------------------------------
     A note can carry one picture: a photograph of a location, a face for a
     character, a frame you want the shot to look like. It is kept in the file
     itself as a data URL, so a script stays one thing you can move about — which
     is only affordable because every picture is scaled down and re-encoded on
     its way in.

     A picture arrives by being pasted onto a note, dropped on one, or chosen
     from the note's own menu. Dropping one on the empty board writes a new note
     around it. */

  function readImage(file, done) {
    if (!file || !/^image\//.test(file.type)) return false;

    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        var edge = Math.max(img.width, img.height) || 1;
        var scale = Math.min(1, SW.NOTE_IMAGE_EDGE / edge);
        var canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));

        /* JPEG has no transparency, so a PNG cut out against nothing would come
           out black. White is the paper it would have been printed on. */
        var ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        try {
          done(canvas.toDataURL('image/jpeg', SW.NOTE_IMAGE_QUALITY));
        } catch (e) { /* a picture the browser won't give back is no picture */ }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
    return true;
  }

  /* Pictures are the only thing on a note big enough to run the browser's
     storage out, so one is saved the moment it lands rather than on the usual
     delay: if there is no room for it, you find out while you can still
     remember putting it there. */
  function setImage(note, dataUrl) {
    note.image = dataUrl;
    touch(note);
    N.render();

    if (callbacks.onImage && callbacks.onImage() === false) {
      note.image = '';
      touch(note);
      N.render();
      global.alert('There was no room to save that picture.\n\n' +
        'This browser keeps a few megabytes per script. Try a smaller image, ' +
        'or take a picture off another note first.');
    }
  }

  function imageFrom(list) {
    for (var i = 0; list && i < list.length; i++) {
      var item = list[i];
      var file = item.getAsFile ? item.getAsFile() : item;
      if (file && /^image\//.test(file.type)) return file;
    }
    return null;
  }

  /* Somewhere to open the file picker from, made once and reused. */
  var picker = null;

  function pickImage(note) {
    if (!picker) {
      picker = document.createElement('input');
      picker.type = 'file';
      picker.accept = 'image/*';
      picker.hidden = true;
      document.body.appendChild(picker);
      picker.addEventListener('change', function () {
        var note = find(picker.getAttribute('data-for'));
        var file = picker.files && picker.files[0];
        if (note && file) readImage(file, function (url) { setImage(note, url); });
        picker.value = '';
      });
    }
    picker.setAttribute('data-for', note.id);
    picker.click();
  }

  /* --- Looking at one properly ------------------------------------------------
     A picture on a card is a thumbnail. Clicking it puts the whole thing on the
     screen, since that is the only size some of them are any use at. */

  var viewer = null;

  function showImage(src) {
    if (!viewer) {
      viewer = document.createElement('div');
      viewer.className = 'note-viewer';
      viewer.hidden = true;
      viewer.innerHTML = '<img alt="">';
      document.body.appendChild(viewer);

      viewer.addEventListener('click', hideImage);
      document.addEventListener('keydown', function (e) {
        if (!viewer.hidden && e.key === 'Escape') { e.preventDefault(); hideImage(); }
      });
    }
    viewer.querySelector('img').src = src;
    viewer.hidden = false;
  }

  function hideImage() {
    if (viewer) viewer.hidden = true;
  }

  /* A second note with the same words on it. It is its own note from then on —
     editing one doesn't touch the other — and only the original keeps whatever
     it was marked against in the script. */
  function duplicate(note, pageId) {
    var copy = SW.newNote(note);
    copy.id = SW.uid('note');
    copy.page = findPage(pageId) ? pageId : note.page;
    copy.x = null;
    copy.y = null;
    copy.createdAt = copy.updatedAt = Date.now();
    notes.unshift(copy);
    callbacks.onChange(notes);
    N.render();
    return copy;
  }

  function copyToPage(note, pageId) {
    if (!findPage(pageId)) return;
    duplicate(note, pageId);
  }

  /* --- The sections themselves ------------------------------------------------- */

  N.openPage = function (id) {
    if (!findPage(id) || openPage === id) return;
    openPage = id;
    /* A category chosen in one section means nothing in the next. */
    filter = 'all';
    N.render();
  };

  /* The sections read left to right, so their order is a running order: Act One
     before Act Two. Dragging one is how it is changed. */
  function movePage(id, beforeId) {
    var from = pages.indexOf(findPage(id));
    if (from === -1) return false;

    var page = pages[from];
    var rest = pages.filter(function (p) { return p.id !== id; });
    var at = beforeId ? rest.indexOf(findPage(beforeId)) : rest.length;
    if (at === -1) at = rest.length;

    rest.splice(at, 0, page);
    if (rest.every(function (p, i) { return pages[i] === p; })) return false;

    pages = rest;
    callbacks.onPages(pages);
    N.render();
    return true;
  }

  /* The section a note from the script belongs in: the one named after the act
     it was written against. A section already called that takes it — "ACT 3"
     answers to an act headed "ACT THREE" — and where there is no such section
     yet, one is started, so filing the first note of an act is what makes the
     place to keep the rest.

     Sections made this way are added at the end, which for acts arriving in the
     order they are written is also the order of the story. */
  N.sectionNamed = function (name) {
    settle();
    var wanted = String(name == null ? '' : name).replace(/\s+/g, ' ').trim();
    if (!wanted) return openPage;

    for (var i = 0; i < pages.length; i++) {
      if (SW.sameSectionName(pages[i].title, wanted)) return pages[i].id;
    }

    var page = SW.newNotePage(wanted);
    pages.push(page);
    callbacks.onPages(pages);
    N.render();
    return page.id;
  };

  /* A new section opens straight away with its name selected: naming it is the
     whole point of making one. */
  N.addPage = function () {
    var page = SW.newNotePage('');
    pages.push(page);
    openPage = page.id;
    filter = 'all';
    callbacks.onPages(pages);
    N.render();
    renamePage(page.id);
    return page;
  };

  /* Renaming happens on the tab itself rather than in a dialog: the tab is the
     name, so it is the thing to type into. */
  function renamePage(id) {
    if (!pageBar) return;
    var tab = pageBar.querySelector('[data-page="' + id + '"]');
    var label = tab ? tab.querySelector('.note-page-title') : null;
    if (!label) return;

    var page = findPage(id);
    var before = page ? page.title : '';

    tab.classList.add('is-renaming');
    label.setAttribute('contenteditable', 'true');
    label.textContent = page && page.title ? page.title : '';

    /* The old name comes up selected: renaming a section is nearly always
       giving it a different name, not adding to the one it has. */
    label.focus();
    var range = document.createRange();
    range.selectNodeContents(label);
    var sel = global.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);

    function finish(keep) {
      label.removeAttribute('contenteditable');
      tab.classList.remove('is-renaming');
      label.removeEventListener('keydown', onKey);
      label.removeEventListener('blur', onBlur);

      var next = keep ? (label.textContent || '').replace(/\s+/g, ' ').trim() : before;
      if (page && next !== page.title) {
        page.title = next;
        callbacks.onPages(pages);
      }
      N.render();
    }

    function onKey(e) {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    }

    function onBlur() { finish(true); }

    label.addEventListener('keydown', onKey);
    label.addEventListener('blur', onBlur);
  }

  /* Deleting a section never deletes writing: its notes move to the first
     section that is left. The last one can't go, since the notepad is its
     sections. */
  function removePage(id) {
    if (pages.length < 2) {
      global.alert('This is the only section. Make another one before deleting this.');
      return;
    }
    var page = findPage(id);
    if (!page) return;

    var here = notes.filter(function (note) { return note.page === id; });
    var rest = pages.filter(function (p) { return p.id !== id; });
    var name = SW.notePageTitle(page, pages.indexOf(page));

    if (here.length && !global.confirm(
        'Delete “' + name + '”?\n\n' +
        (here.length === 1 ? 'Its note moves' : 'Its ' + here.length + ' notes move') +
        ' to “' + SW.notePageTitle(rest[0], 0) + '”.')) {
      return;
    }

    pages = rest;
    here.forEach(function (note) {
      note.page = pages[0].id;
      note.x = null;
      note.y = null;
    });

    if (openPage === id) openPage = pages[0].id;
    callbacks.onPages(pages);
    if (here.length) callbacks.onChange(notes);
    N.render();
  }

  /* --- Dragging a tab into place ----------------------------------------------
     The tab itself is dragged rather than a grip: a strip of five tabs has
     nowhere to put five grips, and a tab is small enough to be the handle. A
     press only becomes a drag once the pointer has travelled, so clicking a tab
     to open it still works. */

  function clearTabMarks() {
    if (!pageBar) return;
    Array.prototype.forEach.call(pageBar.querySelectorAll('.note-page'), function (tab) {
      tab.classList.remove('is-dragging', 'is-drop-before', 'is-drop-after');
    });
  }

  function onTabDown(e) {
    if (e.button === 2) return;                     /* right-click opens the menu */
    var tab = e.target.closest ? e.target.closest('.note-page') : null;
    if (!tab || tab.classList.contains('is-renaming')) return;

    /* Every press starts clean, so a swallowed click can only ever be the one
       that ends the drag that asked for it. */
    tabDragged = false;

    tabDrag = {
      id: tab.getAttribute('data-page'),
      pointerId: e.pointerId,
      startX: e.clientX,
      before: null,
      active: false
    };
    if (tab.setPointerCapture) tab.setPointerCapture(e.pointerId);
  }

  function onTabMove(e) {
    if (!tabDrag || e.pointerId !== tabDrag.pointerId) return;
    if (!tabDrag.active) {
      if (Math.abs(e.clientX - tabDrag.startX) < 5) return;
      tabDrag.active = true;
    }
    e.preventDefault();

    /* The tab drops before the first one the pointer is left of the middle of,
       and at the end when it is past them all. */
    var tabs = Array.prototype.slice.call(pageBar.querySelectorAll('.note-page'));
    var before = null;
    for (var i = 0; i < tabs.length; i++) {
      var box = tabs[i].getBoundingClientRect();
      if (e.clientX < box.left + box.width / 2) {
        before = tabs[i].getAttribute('data-page');
        break;
      }
    }
    tabDrag.before = before;

    clearTabMarks();
    tabs.forEach(function (tab) {
      var id = tab.getAttribute('data-page');
      if (id === tabDrag.id) tab.classList.add('is-dragging');
      if (id === before) tab.classList.add('is-drop-before');
    });
    if (!before && tabs.length) tabs[tabs.length - 1].classList.add('is-drop-after');
  }

  function onTabUp(e) {
    if (!tabDrag || e.pointerId !== tabDrag.pointerId) return;
    var moved = tabDrag;
    tabDrag = null;
    clearTabMarks();
    if (!moved.active) return;                       /* a click, not a drag */

    /* The click that follows the release would open the section that was
       dragged; moving a section and going to it are different intentions. */
    tabDragged = true;

    /* Dropping a tab on itself, or just after itself, changes nothing. */
    if (moved.before !== moved.id) movePage(moved.id, moved.before);
  }

  function pageMenu(id, x, y) {
    var page = findPage(id);
    if (!page) return;

    SW.contextMenu.open(x, y, [
      { heading: SW.notePageTitle(page, pages.indexOf(page)) },
      { label: 'Rename', run: function () { N.openPage(id); renamePage(id); } },
      { label: 'New section', run: function () { N.addPage(); } },
      { separator: true },
      {
        label: 'Delete section',
        danger: true,
        hint: pages.length < 2 ? 'the only one' : 'notes are kept',
        disabled: pages.length < 2,
        run: function () { removePage(id); }
      }
    ]);
  }

  /* --- Menus ------------------------------------------------------------------ */

  function openMenu(note, x, y) {
    var items = [{ heading: 'Category' }];

    SW.NOTE_CATEGORIES.forEach(function (category) {
      items.push({
        label: category.label,
        checked: note.category === category.id,
        run: function () { setCategory(note, category.id); }
      });
    });

    items.push({ separator: true });

    /* Filing an existing note somewhere else is how a section fills up. Moving
       takes the note; copying leaves it and puts a second one over there, for a
       thought that belongs under two headings at once. */
    if (pages.length > 1) {
      items.push({
        label: 'Move to section',
        items: pages.map(function (page, i) {
          return {
            label: SW.notePageTitle(page, i),
            checked: note.page === page.id,
            run: function () { setPage(note, page.id); }
          };
        })
      });
      items.push({
        label: 'Copy to section',
        hint: 'keeps this one',
        items: pages
          .map(function (page, i) { return { page: page, label: SW.notePageTitle(page, i) }; })
          .filter(function (entry) { return entry.page.id !== note.page; })
          .map(function (entry) {
            return {
              label: entry.label,
              run: function () { copyToPage(note, entry.page.id); }
            };
          })
      });
    }

    items.push({
      label: note.pinned ? 'Unpin' : 'Pin to top',
      run: function () { note.pinned = !note.pinned; touch(note); N.render(); }
    });
    items.push({
      label: note.image ? 'Replace the picture…' : 'Add a picture…',
      hint: note.image ? '' : 'or paste one in',
      run: function () { pickImage(note); }
    });
    if (note.image) {
      items.push({
        label: 'Remove the picture',
        run: function () { setImage(note, ''); }
      });
    }
    items.push({
      label: 'Duplicate',
      run: function () { duplicate(note, note.page); }
    });
    items.push({
      label: 'Mark this in the script',
      hint: 'at the caret',
      run: function () { callbacks.onSendToScript(note); }
    });
    items.push({ separator: true });
    items.push({ label: 'Delete note', danger: true, run: function () { remove(note); } });

    SW.contextMenu.open(x, y, items);
  }

  /* --- Init -------------------------------------------------------------------- */

  N.init = function (options) {
    host = options.host;
    filterBar = options.filters;
    pageBar = options.pages;
    searchInput = options.search;
    countLabel = options.count;
    callbacks = options;

    host.addEventListener('pointerdown', onPointerDown);
    host.addEventListener('pointermove', onPointerMove);
    host.addEventListener('pointerup', onPointerUp);
    host.addEventListener('pointercancel', onPointerUp);

    /* Double-click empty board for a note where you clicked. */
    host.addEventListener('dblclick', function (e) {
      if (e.target !== host) return;
      var box = host.getBoundingClientRect();
      N.add(null, {
        x: Math.max(0, Math.round((e.clientX - box.left - SW.NOTE_WIDTH / 2) / GRID) * GRID),
        y: Math.max(0, Math.round((e.clientY - box.top - 12) / GRID) * GRID)
      });
    });

    host.addEventListener('input', function (e) {
      var field = e.target.closest ? e.target.closest('[data-field]') : null;
      if (!field) return;
      var note = find(field.closest('.note').getAttribute('data-id'));
      if (!note) return;
      note[field.getAttribute('data-field')] = field.textContent || '';
      touch(note);
    });

    host.addEventListener('change', function (e) {
      var select = e.target.closest ? e.target.closest('[data-act="shot"]') : null;
      if (!select) return;
      var note = find(select.closest('.note').getAttribute('data-id'));
      if (!note) return;
      note.shot = select.value;
      touch(note);
    });

    host.addEventListener('keydown', function (e) {
      var field = e.target.closest ? e.target.closest('[data-field]') : null;
      if (!field) return;
      if (e.key === 'Enter' && field.getAttribute('data-field') === 'title') {
        e.preventDefault();
        focusField(field.closest('.note').querySelector('[data-field="text"]'));
      }
      if (e.key === 'Escape') field.blur();
    });

    host.addEventListener('click', function (e) {
      var picture = e.target.closest ? e.target.closest('.note-image img') : null;
      if (picture) { showImage(picture.getAttribute('src')); return; }

      var button = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!button) return;
      if (button.getAttribute('data-act') === 'add') { N.add(); return; }
      if (button.getAttribute('data-act') === 'menu') {
        var note = find(button.closest('.note').getAttribute('data-id'));
        if (!note) return;
        var box = button.getBoundingClientRect();
        openMenu(note, box.left, box.bottom + 4);
      }
    });

    host.addEventListener('contextmenu', function (e) {
      var card = e.target.closest ? e.target.closest('.note') : null;
      e.preventDefault();
      if (card) {
        var note = find(card.getAttribute('data-id'));
        if (note) openMenu(note, e.clientX, e.clientY);
        return;
      }
      /* Empty board: offer to start a note in any category, where you clicked. */
      var box = host.getBoundingClientRect();
      var at = {
        x: Math.max(0, Math.round((e.clientX - box.left) / GRID) * GRID),
        y: Math.max(0, Math.round((e.clientY - box.top) / GRID) * GRID)
      };
      SW.contextMenu.open(e.clientX, e.clientY, [{ heading: 'New note' }].concat(
        SW.NOTE_CATEGORIES.map(function (category) {
          return { label: category.label, run: function () { N.add(category.id, at); } };
        })
      ));
    });

    if (filterBar) {
      filterBar.addEventListener('click', function (e) {
        var chip = e.target.closest ? e.target.closest('[data-filter]') : null;
        if (!chip) return;
        filter = chip.getAttribute('data-filter');
        N.render();
      });
    }

    if (pageBar) {
      pageBar.addEventListener('pointerdown', onTabDown);
      pageBar.addEventListener('pointermove', onTabMove);
      pageBar.addEventListener('pointerup', onTabUp);
      pageBar.addEventListener('pointercancel', onTabUp);

      pageBar.addEventListener('click', function (e) {
        var tab = e.target.closest ? e.target.closest('[data-page]') : null;
        if (!tab || tab.classList.contains('is-renaming')) return;
        if (tabDragged) { tabDragged = false; return; }
        N.openPage(tab.getAttribute('data-page'));
      });

      /* The tab is the name, so it is what you type into to change it. */
      pageBar.addEventListener('dblclick', function (e) {
        var tab = e.target.closest ? e.target.closest('[data-page]') : null;
        if (!tab) return;
        e.preventDefault();
        renamePage(tab.getAttribute('data-page'));
      });

      pageBar.addEventListener('contextmenu', function (e) {
        var tab = e.target.closest ? e.target.closest('[data-page]') : null;
        if (!tab) return;
        e.preventDefault();
        pageMenu(tab.getAttribute('data-page'), e.clientX, e.clientY);
      });
    }

    /* A picture pasted while writing on a note goes onto that note. */
    host.addEventListener('paste', function (e) {
      var card = e.target.closest ? e.target.closest('.note') : null;
      if (!card || !e.clipboardData) return;
      var file = imageFrom(e.clipboardData.items) || imageFrom(e.clipboardData.files);
      if (!file) return;
      var note = find(card.getAttribute('data-id'));
      if (!note) return;
      e.preventDefault();
      readImage(file, function (url) { setImage(note, url); });
    });

    /* Dropping a picture on a note puts it on that note; dropping one on the
       board writes a new note around it, where it landed. */
    host.addEventListener('dragover', function (e) {
      if (!e.dataTransfer) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      var card = e.target.closest ? e.target.closest('.note') : null;
      Array.prototype.forEach.call(host.querySelectorAll('.note.is-dropping'),
        function (n) { n.classList.remove('is-dropping'); });
      if (card) card.classList.add('is-dropping');
      host.classList.toggle('is-dropping', !card);
    });

    host.addEventListener('dragleave', function (e) {
      if (e.target === host) host.classList.remove('is-dropping');
    });

    host.addEventListener('drop', function (e) {
      if (!e.dataTransfer) return;
      var file = imageFrom(e.dataTransfer.files);
      host.classList.remove('is-dropping');
      Array.prototype.forEach.call(host.querySelectorAll('.note.is-dropping'),
        function (n) { n.classList.remove('is-dropping'); });
      if (!file) return;
      e.preventDefault();

      var card = e.target.closest ? e.target.closest('.note') : null;
      if (card) {
        var note = find(card.getAttribute('data-id'));
        if (note) readImage(file, function (url) { setImage(note, url); });
        return;
      }

      var box = host.getBoundingClientRect();
      var made = N.add(null, {
        x: Math.max(0, Math.round((e.clientX - box.left - SW.NOTE_WIDTH / 2) / GRID) * GRID),
        y: Math.max(0, Math.round((e.clientY - box.top - 12) / GRID) * GRID)
      });
      readImage(file, function (url) { setImage(made, url); });
    });

    if (searchInput) {
      searchInput.addEventListener('input', function () {
        query = searchInput.value;
        N.render();
      });
      searchInput.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { searchInput.value = ''; query = ''; N.render(); }
      });
    }
  };

  N.setNotes = function (list) {
    notes = (list || []).map(SW.newNote);
  };

  N.getNotes = function () {
    return notes;
  };

  /* Where each note is marked on the script, worked out by the app since only
     it has the screenplay. Keyed by note id: { where, text }. */
  N.setPins = function (map) {
    pins = map || {};
  };

  N.setPages = function (list) {
    pages = SW.sanitizeNotePages(list);
    if (!findPage(openPage)) openPage = pages[0].id;
  };

  N.getPages = function () {
    if (!pages.length) pages = SW.defaultNotePages();
    return pages;
  };
})(window);
