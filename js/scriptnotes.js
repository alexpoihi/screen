/* scriptnotes.js — notes from the notepad, marked on the script.

   Sending a note across doesn't paste it into the screenplay: it pins it to the
   line the caret is on. The line keeps a wash of the note's category colour so
   you can see at a glance where the thinking is attached, and the note's title
   sits out in the right margin, level with that line. Click either one and the
   note opens beside it, big enough to write in: a Title, which starts as the
   line the note is pinned to, and a Description under it. What is typed here is
   the same note that is on the notepad — there is only ever one of it.

   Nothing here prints. The margin is drawn outside the page and the wash is a
   screen-only background, so the PDF is the screenplay and nothing else. */
(function (global) {
  'use strict';

  var SW = global.SW;
  var SN = SW.scriptNotes = {};

  var rail = null;
  var paper = null;
  var popover = null;
  var callbacks = {};
  var notes = [];
  var openId = null;
  var wide = false;       /* the panel opened out for a longer piece of writing */
  var anchoredAt = null;  /* the marker it was opened from, to sit beside again */
  var follows = null;     /* how far the note sits from that marker, to keep up */
  var followFrame = 0;
  var caretBefore = null; /* where the caret was in the script before this opened */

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

  SN.setNotes = function (list) {
    notes = list || [];
  };

  /* --- The margin ------------------------------------------------------------ */

  /* A card in the margin says what the note is called and, under it, what it
     says. An untitled note is called by its own words, and then there is
     nothing left to put underneath. */
  function cardTitle(note) {
    return (note.title || '').trim() || (note.text || '').trim() ||
      SW.noteCategory(note.category).label;
  }

  function cardDesc(note) {
    return (note.title || '').trim() ? (note.text || '').replace(/\s+/g, ' ').trim() : '';
  }

  function paintCard(id, title, text, category) {
    if (!rail) return;
    var card = rail.querySelector('[data-note="' + id + '"]');
    if (!card) return;
    var note = { title: title, text: text, category: category };
    var head = card.querySelector('.sn-marker-title');
    var body = card.querySelector('.sn-marker-desc');
    if (head) head.textContent = cardTitle(note);
    if (body) body.textContent = cardDesc(note);
  }

  /* Markers are laid out against where each marked line actually sits on the
     page, then nudged down past one another so two notes a line apart don't
     print on top of each other. */
  SN.render = function (anchors) {
    if (!rail || !paper) return;

    var top = paper.getBoundingClientRect().top;
    var used = -1e6;
    var MIN_GAP = 26;

    var html = (anchors || []).map(function (anchor) {
      var note = find(anchor.id);
      if (!note) return '';

      var category = SW.noteCategory(note.category);
      var colour = SW.NOTE_COLOUR[note.category] || SW.NOTE_COLOUR.idea;
      var at = Math.max(0, anchor.node.getBoundingClientRect().top - top);
      var y = Math.max(at, used + MIN_GAP);
      used = y;

      /* The line wears the note's colour, so the mark and the margin match. */
      anchor.node.style.setProperty('--sn-colour', colour);

      var head = cardTitle(note);
      var body = cardDesc(note);

      return '<button type="button" class="sn-marker' +
        (openId === note.id ? ' is-open' : '') + '" data-note="' + escapeHtml(note.id) + '" ' +
        'style="top:' + y.toFixed(1) + 'px;--sn-colour:' + colour + '" ' +
        'title="' + escapeHtml(category.label) + ' — click to open it and write">' +
        '<span class="sn-marker-cat">' + escapeHtml(category.label) + '</span>' +
        '<span class="sn-marker-title">' + escapeHtml(head) + '</span>' +
        '<span class="sn-marker-desc">' + escapeHtml(body) + '</span>' +
        '</button>';
    }).join('');

    rail.innerHTML = html;
    rail.hidden = !html;
    if (openId && !rail.querySelector('[data-note="' + openId + '"]')) SN.close();
  };

  /* --- The note itself -------------------------------------------------------- */

  /* What the note is pinned to — the words themselves, or the whole line where
     it is pinned to all of it. This is what an untitled note is called. */
  function lineOf(id) {
    return (callbacks.pinnedText ? callbacks.pinnedText(id) : '').slice(0, 90);
  }

  /* Typing is handed to the notepad rather than written onto the note here: the
     notepad is where a note is kept and what the file is saved from, and one
     writer means the two can't drift apart. The card in the margin is rewritten
     as it is typed rather than waiting for the next redraw. */
  function edit(field, value) {
    var note = find(openId);
    if (!note) return;

    if (callbacks.onEdit) callbacks.onEdit(openId, field, value);

    paintCard(openId,
      field === 'title' ? value : (note.title || ''),
      field === 'text' ? value : (note.text || ''),
      note.category);
  }

  function fieldNode(name) {
    return popover ? popover.querySelector('[data-field="' + name + '"]') : null;
  }

  function focusEnd(node) {
    if (!node) return;
    node.focus();
    var range = document.createRange();
    range.selectNodeContents(node);
    range.collapse(false);
    var sel = global.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function build() {
    if (popover) return;
    popover = document.createElement('div');
    popover.className = 'sn-popover';
    popover.hidden = true;
    document.body.appendChild(popover);

    popover.addEventListener('click', function (e) {
      var button = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!button) return;
      var act = button.getAttribute('data-act');
      var id = openId;
      if (act === 'close') SN.close();
      else if (act === 'expand') { wide = !wide; place(); focusEnd(fieldNode('text')); }
      else if (act === 'open-notes') { SN.close(); callbacks.onOpenNotes(id); }
      else if (act === 'unpin') { SN.close(); callbacks.onUnpin(id); }
      else if (act === 'delete') { SN.close(); callbacks.onDelete(id); }
    });

    popover.addEventListener('input', function (e) {
      var field = e.target.closest ? e.target.closest('[data-field]') : null;
      if (!field) return;
      edit(field.getAttribute('data-field'), field.textContent || '');
    });

    /* Enter in the title drops into the description rather than making a second
       line of a heading. */
    popover.addEventListener('keydown', function (e) {
      var field = e.target.closest ? e.target.closest('[data-field]') : null;
      if (field && e.key === 'Enter' && field.getAttribute('data-field') === 'title') {
        e.preventDefault();
        focusEnd(fieldNode('text'));
      }
    });

    /* Plain text only: what is pasted in is a note, not formatting. */
    popover.addEventListener('paste', function (e) {
      if (!e.target.closest || !e.target.closest('[data-field]')) return;
      e.preventDefault();
      var text = (e.clipboardData || global.clipboardData).getData('text/plain');
      document.execCommand('insertText', false, text);
    });

    /* Escape shuts the note wherever the caret is — it can be opened by clicking
       the marked line, which leaves the caret in the script. */
    document.addEventListener('keydown', function (e) {
      if (popover.hidden || e.key !== 'Escape') return;
      e.preventDefault();
      SN.close();
    });

    document.addEventListener('mousedown', function (e) {
      if (popover.hidden) return;
      if (popover.contains(e.target)) return;
      if (e.target.closest && e.target.closest('.sn-marker')) return;
      SN.close();
    }, true);

    /* Capture, because a pane scrolling inside the page raises no event that
       bubbles out of it. */
    document.addEventListener('scroll', followSoon, true);
    global.addEventListener('resize', place);
  }

  /* Where the marker is now, rather than where it was when the note was opened:
     the script scrolls underneath, and the marker scrolls with it. */
  function anchorRect() {
    if (!rail || !openId) return null;
    var marker = rail.querySelector('[data-note="' + openId + '"]');
    return marker ? marker.getBoundingClientRect() : null;
  }

  /* The page view: the window the script scrolls inside, between the bar at the
     top and the one at the bottom. */
  function stageRect() {
    var stage = paper && paper.closest ? paper.closest('.stage') : null;
    return stage ? stage.getBoundingClientRect() : null;
  }

  /* A note belongs to a line of the script, so it lives inside the page view
     the way the markers in the margin do: where the toolbar begins, the note
     ends. It is cut off rather than moved, so it slides up under the bar
     instead of stopping dead against it. Returns true once there is nothing
     left of it to see. */
  function clipToStage(top) {
    var view = stageRect();
    if (!view) { popover.style.clipPath = ''; return false; }

    var height = popover.offsetHeight;
    var above = Math.max(0, view.top - top);
    var below = Math.max(0, (top + height) - view.bottom);

    if (above >= height || below >= height) return true;

    popover.style.clipPath = (above || below)
      ? 'inset(' + above.toFixed(1) + 'px 0 ' + below.toFixed(1) + 'px 0)'
      : '';
    return false;
  }

  /* Beside its marker, flipped back into the page view at the edges; opened
     out, it sits in the middle of the window where there is room to write. */
  function place() {
    if (!popover || popover.hidden) return;
    popover.classList.toggle('is-wide', wide);
    popover.classList.remove('is-adrift');

    var box = popover.getBoundingClientRect();
    var at = anchorRect() || anchoredAt;
    var left, top;

    /* Opened out, it is no longer a note beside a line but a page to write on,
       so it sits over everything and is not cut off by anything. */
    if (wide || !at) {
      follows = null;
      popover.style.clipPath = '';
      left = (global.innerWidth - box.width) / 2;
      top = Math.max(24, (global.innerHeight - box.height) / 2);
      popover.style.left = Math.max(10, left) + 'px';
      popover.style.top = Math.max(10, top) + 'px';
      return;
    }

    /* Opened whole, inside the page view, so it never starts off cut in half. */
    var view = stageRect();
    var ceiling = view ? view.top + 6 : 10;
    var floor = view ? view.bottom - 6 : global.innerHeight - 10;

    left = at.right + 10;
    if (left + box.width > global.innerWidth - 10) left = at.left - box.width - 10;
    top = at.top - 6;
    if (top + box.height > floor) top = floor - box.height;
    left = Math.max(10, left);
    top = Math.max(ceiling, top);

    /* Hold on to where it ended up relative to its own marker. Scrolling then
       carries it along by that same distance, so the edges of the window cannot
       drag it off the line it belongs to. */
    follows = { dx: left - at.left, dy: top - at.top };

    popover.style.left = left + 'px';
    popover.style.top = top + 'px';
    clipToStage(top);
  }

  /* The script scrolls under the note and the note goes with it: it belongs to
     a line, not to the window. It passes behind the bars at the top and bottom
     of the page view on its way, and once the line it is pinned to has gone, so
     has the note. */
  function follow() {
    if (!popover || popover.hidden || wide || !follows) return;
    var at = anchorRect();
    if (!at) return;

    var top = at.top + follows.dy;
    popover.style.left = (at.left + follows.dx) + 'px';
    popover.style.top = top + 'px';
    popover.classList.toggle('is-adrift', clipToStage(top));
  }

  function followSoon() {
    if (followFrame) return;
    followFrame = global.requestAnimationFrame(function () {
      followFrame = 0;
      follow();
    });
  }

  SN.open = function (id, near) {
    var note = find(id);
    if (!note) return;
    build();

    var category = SW.noteCategory(note.category);
    var colour = SW.NOTE_COLOUR[note.category] || SW.NOTE_COLOUR.idea;
    var line = lineOf(id);

    popover.style.setProperty('--sn-colour', colour);
    popover.innerHTML =
      '<header class="sn-head">' +
        '<span class="sn-chip">' + escapeHtml(category.label) + '</span>' +
        (note.shot ? '<span class="sn-shot">' + escapeHtml(note.shot) + '</span>' : '') +
        '<button type="button" class="sn-expand" data-act="expand" ' +
                'title="Room to write" aria-label="Open the note out">⤢</button>' +
        '<button type="button" class="sn-x" data-act="close" aria-label="Close">×</button>' +
      '</header>' +
      '<div class="sn-field">' +
        '<span class="sn-label">Title</span>' +
        '<div class="sn-title" contenteditable="true" data-field="title" ' +
             'spellcheck="false" data-placeholder="' +
             escapeHtml(line || 'What this note is about') + '">' +
          escapeHtml(note.title) +
        '</div>' +
      '</div>' +
      '<div class="sn-field">' +
        '<span class="sn-label">Description</span>' +
        '<div class="sn-text" contenteditable="true" data-field="text" ' +
             'data-placeholder="The thought itself…">' + escapeHtml(note.text) + '</div>' +
      '</div>' +
      '<footer class="sn-foot">' +
        '<button type="button" data-act="open-notes">Open in Notes</button>' +
        '<button type="button" data-act="unpin">Unpin from the script</button>' +
        '<button type="button" class="sn-danger" data-act="delete" ' +
                'title="Delete the note itself, here and on the notepad">Delete</button>' +
      '</footer>';

    /* Writing in a note takes the caret out of the script. Where it was is
       kept, to be handed back when the note is done with. */
    if (!caretBefore && callbacks.caretNow) caretBefore = callbacks.caretNow();

    popover.hidden = false;
    openId = id;
    anchoredAt = near;
    place();

    /* A note pinned from the notepad arrives with no title of its own; the line
       it was pinned to is the obvious name for it, so it starts as that. */
    if (!(note.title || '').trim() && line) {
      var title = fieldNode('title');
      if (title) title.textContent = line;
      edit('title', line);
    }

    Array.prototype.forEach.call(rail.querySelectorAll('.sn-marker'), function (node) {
      node.classList.toggle('is-open', node.getAttribute('data-note') === id);
    });
    callbacks.onHighlight(id);

    /* Opening a note is asking to write in it, so the caret starts where there
       is writing left to do. */
    focusEnd(fieldNode((note.title || '').trim() ? 'text' : 'title'));
  };

  SN.close = function () {
    if (popover) {
      popover.hidden = true;
      popover.classList.remove('is-adrift');
      popover.style.clipPath = '';
    }
    openId = null;
    anchoredAt = null;
    follows = null;
    wide = false;

    /* Back to the line that was being written, rather than leaving the script
       with no caret in it at all — which would send it to the top the moment it
       was next focused. */
    var back = caretBefore;
    caretBefore = null;
    if (back && callbacks.caretBack) callbacks.caretBack(back);
    if (rail) {
      Array.prototype.forEach.call(rail.querySelectorAll('.sn-marker'), function (node) {
        node.classList.remove('is-open');
      });
    }
    callbacks.onHighlight(null);
  };

  SN.openId = function () { return openId; };

  /* --- The menu on a note in the margin ---------------------------------------
     Unpinning takes the marker off the script and leaves the note on the
     notepad; deleting takes the note itself, from both, since there is only
     ever one of it. */

  SN.menu = function (id, near, x, y) {
    var note = find(id);
    if (!note) return;

    var label = (note.title || note.text || '').replace(/\s+/g, ' ').trim();

    SW.contextMenu.open(x, y, [
      { heading: label ? label.slice(0, 40) : SW.noteCategory(note.category).label },
      { label: 'Open it', run: function () { SN.open(id, near); } },
      { label: 'Open in Notes', run: function () { SN.close(); callbacks.onOpenNotes(id); } },
      { separator: true },
      {
        label: 'Unpin from the script',
        hint: 'keeps the note',
        run: function () { SN.close(); callbacks.onUnpin(id); }
      },
      {
        label: 'Delete note',
        hint: 'from Notes too',
        danger: true,
        run: function () { SN.close(); callbacks.onDelete(id); }
      }
    ]);
  };

  SN.init = function (options) {
    rail = options.rail;
    paper = options.paper;
    callbacks = options;

    rail.addEventListener('click', function (e) {
      var marker = e.target.closest ? e.target.closest('.sn-marker') : null;
      if (!marker) return;
      var id = marker.getAttribute('data-note');
      if (openId === id) { SN.close(); return; }
      SN.open(id, marker.getBoundingClientRect());
    });

    rail.addEventListener('contextmenu', function (e) {
      var marker = e.target.closest ? e.target.closest('.sn-marker') : null;
      if (!marker) return;
      e.preventDefault();
      SN.menu(marker.getAttribute('data-note'), marker.getBoundingClientRect(),
        e.clientX, e.clientY);
    });

    /* A marked line is a line of the screenplay first. Clicking it puts the
       caret in it and nothing else: the marker in the margin is what opens the
       note, so the wash never costs you a place to type. */
  };
})(window);
