/* beatboard.js — the corkboard: colour-coded beat cards you drag around freely
   while working out the story, before any of it becomes script. What a colour
   means is the writer's own business. Right-click a card for everything it can
   do, including sending it across to the outline, which is the middle step of
   the idea-to-script workflow; the only button left on the card itself is the
   × in its corner.

   A card can also be turned into a title: one line of heading and how many
   pages that stretch should run to, standing over the beats beneath it.
   Right-click one to recolour it or turn it back into a beat.

   Cards can also be tied to one another. Select two or more — ⌘-click (Ctrl on
   Windows), shift-click, or sweep a rectangle over them — then right-click for
   "Link N selections", so a plotline, a setup and its payoff, or a run of beats
   that belong together can be seen as one thing on the board. */
(function (global) {
  'use strict';

  var SW = global.SW;
  var B = SW.beatBoard = {};

  var canvas = null;
  var countLabel = null;
  var callbacks = {};
  var beats = [];
  var links = [];
  var selected = [];        /* beat ids, in the order they were picked */

  var drag = null;   /* { id, pointerId, mode, offsetX, offsetY, moved } */
  var marquee = null;
  var marqueeNode = null;

  var GRID = 10;
  var SLACK = 400;

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function find(id) {
    for (var i = 0; i < beats.length; i++) {
      if (beats[i].id === id) return beats[i];
    }
    return null;
  }

  function nodeFor(id) {
    return canvas.querySelector('.beat[data-id="' + id + '"]');
  }

  /* --- Rendering ------------------------------------------------------------ */

  function swatches(beat) {
    return SW.BEAT_COLOURS.map(function (colour) {
      return '<button type="button" class="beat-swatch' +
        (beat.colour === colour.id ? ' is-on' : '') +
        '" data-act="colour" data-colour="' + colour.id +
        '" title="' + colour.label + '" aria-label="' + colour.label + '"></button>';
    }).join('');
  }

  /* The one button that stays on the card. Everything else a card can do is on
     the right-click menu, which keeps the face of the card for what is written
     on it. */
  function openTag(beat, extra) {
    return '<div class="beat' + (extra || '') + (beat.group ? ' is-grouped' : '') +
      '" data-id="' + escapeHtml(beat.id) + '" ' +
      'data-kind="' + escapeHtml(beat.kind) + '" ' +
      'data-colour="' + escapeHtml(beat.colour) + '" ' +
      (beat.group ? 'data-tint="' + groupTint(beat.group) + '" ' : '') +
      'style="left:' + beat.x + 'px;top:' + beat.y + 'px;' +
             'width:' + beat.w + 'px;height:' + beat.h + 'px">' +
      '<button type="button" class="beat-close" data-act="delete" ' +
              'title="Delete" aria-label="Delete">×</button>';
  }

  /* The title card: a name and a page goal, and no body — what it is standing
     over is the run of beats below it on the board.

     The whole face of the card is the handle: a title is a heading you shove
     around the board, and reaching for a 16-pixel strip to move one is a poor
     way to spend an afternoon. The words themselves are the exception — a click
     that lands on them puts the caret there instead, which is why the line over
     the handle lets everything but the text and the goal fall through to it. */
  function actHtml(beat) {
    return openTag(beat, ' is-act') +
      '<div class="act-drag" data-act="drag" title="Drag to move"></div>' +
      '<div class="act-line">' +
        '<div class="act-title" contenteditable="true" data-field="title" ' +
             'data-placeholder="TITLE" spellcheck="false">' +
             escapeHtml(beat.title) + '</div>' +
        '<label class="act-goal" title="How many pages this part should run to">' +
          '<input class="act-pages" type="number" min="1" max="999" step="1" ' +
                 'data-field="pages" value="' + escapeHtml(beat.pages) + '" ' +
                 'placeholder="—" aria-label="Pages goal">' +
          '<span class="act-goal-unit">pp</span>' +
        '</label>' +
      '</div>' +
      '<div class="beat-resize" data-act="resize" title="Drag to resize"></div>' +
    '</div>';
  }

  function beatHtml(beat) {
    return openTag(beat, '') +
      '<div class="beat-grip" data-act="drag" title="Drag to move"></div>' +
      '<div class="beat-title" contenteditable="true" data-field="title" ' +
           'data-placeholder="Beat" spellcheck="false">' + escapeHtml(beat.title) + '</div>' +
      '<div class="beat-text" contenteditable="true" data-field="text" ' +
           'data-placeholder="What happens…">' + bodyHtml(beat.text, beat.marks) + '</div>' +
      '<div class="beat-tools">' +
        '<div class="beat-swatches">' + swatches(beat) + '</div>' +
      '</div>' +
      '<div class="beat-resize" data-act="resize" title="Drag to resize"></div>' +
    '</div>';
  }

  function cardHtml(beat) {
    return beat.kind === 'act' ? actHtml(beat) : beatHtml(beat);
  }

  /* --- The lines between cards ---------------------------------------------- */

  /* A line runs centre to centre and is clipped to each card's edge, so it
     reads as joining the two cards rather than passing under them. */
  function edgePoint(beat, towardsX, towardsY) {
    var cx = beat.x + beat.w / 2;
    var cy = beat.y + beat.h / 2;
    var dx = towardsX - cx;
    var dy = towardsY - cy;
    if (!dx && !dy) return { x: cx, y: cy };

    var scaleX = dx ? (beat.w / 2) / Math.abs(dx) : Infinity;
    var scaleY = dy ? (beat.h / 2) / Math.abs(dy) : Infinity;
    var scale = Math.min(scaleX, scaleY);
    return { x: cx + dx * scale, y: cy + dy * scale };
  }

  function linksHtml() {
    if (!links.length) return '';

    var lines = links.map(function (link, i) {
      var a = find(link.from);
      var b = find(link.to);
      if (!a || !b) return '';
      var ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
      var bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
      var from = edgePoint(a, bc.x, bc.y);
      var to = edgePoint(b, ac.x, ac.y);
      var on = selected.indexOf(link.from) !== -1 && selected.indexOf(link.to) !== -1;

      return '<line class="beat-link' + (on ? ' is-on' : '') + '" data-link="' + i + '" ' +
        'x1="' + from.x.toFixed(1) + '" y1="' + from.y.toFixed(1) + '" ' +
        'x2="' + to.x.toFixed(1) + '" y2="' + to.y.toFixed(1) + '"></line>';
    }).join('');

    return '<svg class="beat-links" aria-hidden="true">' + lines + '</svg>';
  }

  /* Redrawn on its own while a card is being dragged, so the lines follow it. */
  function refreshLinks() {
    var svg = canvas.querySelector('.beat-links');
    if (!svg) {
      if (links.length) canvas.insertAdjacentHTML('afterbegin', linksHtml());
      return;
    }
    if (!links.length) { svg.remove(); return; }
    svg.outerHTML = linksHtml();
  }

  B.render = function () {
    if (!beats.length) {
      canvas.innerHTML = '<div class="board-empty">' +
        '<h2>Nothing on the board yet</h2>' +
        '<p>Add a beat for each thing you know happens. Drag them into an order ' +
        'that feels right, colour them by plotline, put a title over each run ' +
        'of them, ⌘-click the ones that belong together and link them, then ' +
        'send them to the outline.</p>' +
        '<button type="button" class="primary" data-act="add">Add a beat</button>' +
        '</div>';
    } else {
      canvas.innerHTML = linksHtml() + beats.map(cardHtml).join('');
    }
    resizeCanvas();
    updateCount();
    paintSelection();
  };

  function updateCount() {
    if (!countLabel) return;
    var acts = beats.filter(function (beat) { return beat.kind === 'act'; });
    var plain = beats.length - acts.length;
    var goal = acts.reduce(function (sum, act) { return sum + (act.pages || 0); }, 0);

    var parts = [];
    if (acts.length) parts.push(acts.length + (acts.length === 1 ? ' title' : ' titles'));
    if (plain) parts.push(plain + (plain === 1 ? ' beat' : ' beats'));
    /* What the acts add up to, which is the point of setting the goals. */
    if (goal) parts.push(goal + ' pages');
    if (links.length) parts.push(links.length + (links.length === 1 ? ' link' : ' links'));
    if (selected.length > 1) parts.push(selected.length + ' selected');
    countLabel.textContent = parts.join(' · ');
  }

  /* Grow the scrollable area to hold the furthest card plus room to keep going. */
  function resizeCanvas() {
    var maxX = 0, maxY = 0;
    beats.forEach(function (beat) {
      maxX = Math.max(maxX, beat.x + beat.w);
      maxY = Math.max(maxY, beat.y + beat.h);
    });
    canvas.style.minWidth = (maxX + SLACK) + 'px';
    canvas.style.minHeight = (maxY + SLACK) + 'px';
  }

  /* --- The note window --------------------------------------------------------
     A note written against some words of a beat opens here, over the board,
     rather than sending the writer off to the notepad in the middle of a
     thought. It is dismissed by clicking away from it — there is nothing to
     press — and comes back by clicking the highlighted words again. */

  var notePop = null;
  var notePopFor = null;

  function buildNotePop() {
    if (notePop) return notePop;

    notePop = document.createElement('div');
    notePop.className = 'note-pop';
    notePop.hidden = true;
    notePop.innerHTML =
      '<div class="note-pop-quote" data-role="quote"></div>' +
      '<input type="text" class="note-pop-title" data-field="title" ' +
             'placeholder="Note" aria-label="Note title" spellcheck="false">' +
      '<textarea class="note-pop-text" data-field="text" ' +
                'placeholder="What about it?" aria-label="Note"></textarea>' +
      '<div class="note-pop-foot" data-role="where"></div>';
    document.body.appendChild(notePop);

    notePop.addEventListener('input', function (e) {
      var field = e.target.getAttribute('data-field');
      if (!field || !notePopFor || !callbacks.onEditNote) return;
      callbacks.onEditNote(notePopFor.note, field, e.target.value);
    });

    notePop.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.stopPropagation(); closeNote(); }
    });

    /* Anywhere but the window itself puts it away. */
    document.addEventListener('mousedown', function (e) {
      if (!notePop || notePop.hidden) return;
      if (notePop.contains(e.target)) return;
      closeNote();
    }, true);

    return notePop;
  }

  function closeNote() {
    if (!notePop || notePop.hidden) return;
    notePop.hidden = true;
    notePopFor = null;
  }

  B.closeNote = closeNote;

  /* Puts the window beside the words it belongs to, and back inside the
     window if that would hang it off an edge. */
  function placeNotePop(box) {
    var pop = notePop.getBoundingClientRect();
    var left = box.left;
    var top = box.bottom + 8;

    if (left + pop.width > global.innerWidth - 12) left = global.innerWidth - pop.width - 12;
    if (top + pop.height > global.innerHeight - 12) top = box.top - pop.height - 8;

    notePop.style.left = Math.max(12, left) + 'px';
    notePop.style.top = Math.max(12, top) + 'px';
  }

  function openNote(beat, noteId, box) {
    var note = callbacks.noteById ? callbacks.noteById(noteId) : null;

    /* The note has been thrown away over on the notepad. The highlight was
       standing for it, so it goes too, rather than sitting there as a phrase
       that opens nothing. */
    if (!note) {
      var before = (beat.marks || []).length;
      beat.marks = (beat.marks || []).filter(function (mark) {
        return mark.note !== noteId;
      });
      if (beat.marks.length !== before) { commit(); B.render(); }
      return;
    }

    buildNotePop();
    notePopFor = { beat: beat.id, note: noteId };

    var words = '';
    (beat.marks || []).forEach(function (mark) {
      if (mark.note === noteId) words = (beat.text || '').slice(mark.from, mark.to);
    });

    notePop.querySelector('[data-role="quote"]').textContent = words;
    notePop.querySelector('[data-field="title"]').value = note.title || '';
    notePop.querySelector('[data-field="text"]').value = note.text || '';
    notePop.querySelector('[data-role="where"]').textContent =
      'On the notepad' + (note.page ? ' · ' + note.page : '');

    notePop.hidden = false;
    placeNotePop(box);
    notePop.querySelector('[data-field="text"]').focus();
  }

  /* --- Undoing ----------------------------------------------------------------
     What the board looked like before each change to its arrangement — cards
     moved, resized, added, deleted, recoloured, grouped, linked. Typing is not
     kept here: the caret is in a field of its own and the browser's own undo
     already looks after the words. */

  var history = [];
  var HISTORY_DEPTH = 60;

  function snapshot() {
    return JSON.stringify({ beats: beats, links: links });
  }

  function remember() {
    history.push(snapshot());
    if (history.length > HISTORY_DEPTH) history.shift();
  }

  B.undo = function () {
    if (!history.length) return false;

    var was = history.pop();
    var back;
    try { back = JSON.parse(was); } catch (e) { return false; }

    beats = (back.beats || []).map(SW.newBeat);
    links = SW.sanitizeBeatLinks(back.links, beats);
    selected = selected.filter(function (id) { return !!find(id); });

    closeNote();
    commitLinks();
    commit();
    B.render();
    return true;
  };

  /* --- Keeping cards off one another ------------------------------------------
     Nothing on the board sits on top of anything else. A card that is moved or
     grown shoves whatever it would cover out of the way, and those cards shove
     their own neighbours in turn, so a title stretched taller carries the run
     of beats under it down the board rather than swallowing them.

     Cards are pushed the way the change was going — down when a card grew or
     was dragged downwards, across when it was dragged across — because that is
     the direction the writer was already thinking in. A card only gives way
     once per settling, which is what stops two cards shouldering each other
     back and forth for ever. */

  function overlaps(a, b) {
    return a.x < b.x + b.w && b.x < a.x + a.w &&
           a.y < b.y + b.h && b.y < a.y + a.h;
  }

  function snap(value) {
    return Math.max(0, Math.round(value / GRID) * GRID);
  }

  /* Do these two cards stand in the same column (or the same row), whatever
     their positions along it? */
  function sameRun(a, b, axis) {
    return axis === 'x'
      ? a.y < b.y + b.h && b.y < a.y + a.h
      : a.x < b.x + b.w && b.x < a.x + a.w;
  }

  /* Moves `give` by `step`, and with it everything further along the same
     column or row — including cards that were not themselves in the way. */
  function shiftRun(give, step, axis, anchored, hold) {
    if (!step) return;

    beats.forEach(function (other) {
      if (anchored[other.id]) return;
      if (other !== give) {
        /* Behind the card that gave way, or off in another column: left be. */
        if (!sameRun(other, give, axis) && !sameRun(other, hold, axis)) return;
        if (axis === 'x' ? other.x < give.x : other.y < give.y) return;
      }
      if (axis === 'x') other.x = snap(other.x + step);
      else other.y = snap(other.y + step);
    });
  }

  function settleAround(ids, axis, sign) {
    var anchored = {};
    ids.forEach(function (id) { anchored[id] = true; });

    /* Kept going until the whole board is clear rather than stopping at the
       first rank of neighbours: a card shoved down onto the next one has to
       shove that one too, or the two of them end up in the same place. */
    var guard = 0;
    var shifted = true;

    while (shifted && guard++ < 600) {
      shifted = false;

      for (var i = 0; i < beats.length && !shifted; i++) {
        for (var j = 0; j < beats.length && !shifted; j++) {
          var a = beats[i];
          var b = beats[j];
          if (a === b || !overlaps(a, b)) continue;

          /* The anchored card holds its ground; the other gives way. Two
             anchored cards are left alone — they were moved together and are
             where they were put. */
          var give = anchored[b.id] ? (anchored[a.id] ? null : a) : b;
          if (!give) continue;
          var hold = give === b ? a : b;

          var to;
          var step;
          if (axis === 'x') {
            to = sign < 0 ? hold.x - give.w : hold.x + hold.w;
            /* Nothing can be pushed off the left edge, so it goes right. */
            to = snap(to < 0 ? hold.x + hold.w : to);
            step = to - give.x;
          } else {
            to = sign < 0 ? hold.y - give.h : hold.y + hold.h;
            to = snap(to < 0 ? hold.y + hold.h : to);
            step = to - give.y;
          }

          /* The card that gives way takes the rest of its column with it, by
             the same step: a beat shoved down the board carries everything
             under it down, keeping the gaps the writer left between them,
             rather than closing up against the next card and stopping. */
          shiftRun(give, step, axis, anchored, hold);
          shifted = true;
        }
      }
    }
  }

  /* A card arriving on the board — new, or a copy — finds the first clear
     place at or below where it was aimed, rather than shoving what is already
     arranged out of its way. */
  function dropClear(beat) {
    var guard = 0;
    while (guard++ < 200) {
      var over = beats.filter(function (other) {
        return other.id !== beat.id && overlaps(beat, other);
      })[0];
      if (!over) return;
      beat.y = snap(over.y + over.h);
    }
  }

  /* --- Selection ------------------------------------------------------------- */

  function isSelected(id) {
    return selected.indexOf(id) !== -1;
  }

  function paintSelection() {
    Array.prototype.forEach.call(canvas.querySelectorAll('.beat'), function (node) {
      node.classList.toggle('is-selected', isSelected(node.getAttribute('data-id')));
    });
    updateCount();
  }

  function setSelection(next) {
    selected = next.slice();
    /* Which lines are lit depends on the selection, so they redraw with it. */
    refreshLinks();
    paintSelection();
  }

  /* Every card that comes with this one: itself, or the whole group it was
     put in. */
  function withGroup(id) {
    var beat = find(id);
    if (!beat) return [];
    if (!beat.group) return [id];
    return beats.filter(function (other) { return other.group === beat.group; })
      .map(function (other) { return other.id; });
  }

  /* The same, for a sweep of the board: a rectangle that catches one card of a
     group has caught the group. */
  function withGroups(ids) {
    var out = [];
    var seen = {};
    ids.forEach(function (id) {
      withGroup(id).forEach(function (member) {
        if (seen[member]) return;
        seen[member] = true;
        out.push(member);
      });
    });
    return out;
  }

  function select(id, additive) {
    var members = withGroup(id);
    if (!additive) { setSelection(members); return; }

    /* Taking a grouped card out of the selection takes its group with it. */
    if (isSelected(id)) {
      setSelection(selected.filter(function (other) {
        return members.indexOf(other) === -1;
      }));
      return;
    }
    setSelection(selected.concat(members.filter(function (member) {
      return !isSelected(member);
    })));
  }

  B.getSelection = function () { return selected.slice(); };

  /* --- Groups ----------------------------------------------------------------- */

  /* Cards that belong together and should stay together — a sequence, a
     plotline, a title and the beats under it. Unlike a line drawn between two
     cards, a group is about handling: pick up one and the rest come along. */
  B.groupSelected = function () {
    if (selected.length < 2) return;
    remember();
    var group = SW.uid('group');
    selected.forEach(function (id) {
      var beat = find(id);
      if (beat) beat.group = group;
    });
    commit();
    B.render();
  };

  B.ungroupSelected = function () {
    if (!groupedCount()) return;
    remember();
    var loosed = false;
    selected.forEach(function (id) {
      var beat = find(id);
      if (beat && beat.group) { beat.group = ''; loosed = true; }
    });
    if (!loosed) return;
    commit();
    B.render();
  };

  function groupedCount() {
    return selected.filter(function (id) {
      var beat = find(id);
      return beat && beat.group;
    }).length;
  }

  /* One of a handful of tints, so two groups side by side can be told apart
     without anyone having to choose a colour for them. */
  function groupTint(group) {
    var sum = 0;
    for (var i = 0; i < group.length; i++) sum = (sum + group.charCodeAt(i)) % 997;
    return sum % 6;
  }

  /* How many of the lines run between two cards that are both selected — what
     Unlink in the card menu would take away. */
  function linkedCount() {
    return links.filter(function (link) {
      return isSelected(link.from) && isSelected(link.to);
    }).length;
  }

  /* --- Links ----------------------------------------------------------------- */

  function hasLink(from, to) {
    return links.some(function (link) {
      return (link.from === from && link.to === to) || (link.from === to && link.to === from);
    });
  }

  /* Linking a run of cards joins them in the order they were picked: pick the
     setup then the payoff and the line runs between those two, pick five in a
     row and you get the chain. */
  B.linkSelected = function () {
    if (selected.length < 2) return;
    remember();
    for (var i = 0; i + 1 < selected.length; i++) {
      if (!hasLink(selected[i], selected[i + 1])) {
        links.push(SW.newBeatLink(selected[i], selected[i + 1]));
      }
    }
    commitLinks();
    B.render();
  };

  B.unlinkSelected = function () {
    if (selected.length < 2) return;
    remember();
    links = links.filter(function (link) {
      return !(isSelected(link.from) && isSelected(link.to));
    });
    commitLinks();
    B.render();
  };

  function dropLinksFor(id) {
    var before = links.length;
    links = links.filter(function (link) { return link.from !== id && link.to !== id; });
    if (links.length !== before) commitLinks();
  }

  function commitLinks() {
    callbacks.onLinks(links);
  }

  /* --- Mutations ------------------------------------------------------------ */

  function commit() {
    callbacks.onChange(beats);
  }

  /* Drops the new card in the first free slot on a left-to-right grid. */
  function nextSlot() {
    var columns = Math.max(1, Math.floor((canvas.clientWidth - 40) / (SW.BEAT_WIDTH + 24)));
    for (var i = 0; i < beats.length + 1; i++) {
      var x = 24 + (i % columns) * (SW.BEAT_WIDTH + 24);
      var y = 24 + Math.floor(i / columns) * (SW.BEAT_HEIGHT + 24);
      var taken = beats.some(function (beat) {
        return Math.abs(beat.x - x) < 20 && Math.abs(beat.y - y) < 20;
      });
      if (!taken) return { x: x, y: y };
    }
    return { x: 24, y: 24 };
  }

  B.add = function (fields) {
    var slot = nextSlot();
    remember();
    var beat = SW.newBeat({
      kind: (fields && fields.kind) || 'beat',
      title: (fields && fields.title) || '',
      text: (fields && fields.text) || '',
      colour: (fields && fields.colour) || 'yellow',
      x: slot.x,
      y: slot.y
    });
    beats.push(beat);
    dropClear(beat);
    selected = [beat.id];
    commit();
    B.render();

    var node = nodeFor(beat.id);
    if (node) {
      node.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      focusField(node.querySelector('[data-field="title"]'));
    }
    return beat;
  };

  /* An act starts out grey and a little apart from the beats it will stand
     over, so the header is not mistaken for one of them. */
  B.addAct = function () {
    return B.add({ kind: 'act', colour: 'grey' });
  };

  /* A copy lands just down and to the right of what it came from, near enough
     to be plainly the same card again and far enough to take hold of. */
  var COPY_OFFSET = 20;

  B.copySelected = function () {
    if (!selected.length) return;
    remember();

    var copyOf = {};        /* the id it came from -> the id of the copy */
    var copies = [];
    selected.forEach(function (id) {
      var beat = find(id);
      if (!beat) return;
      var copy = SW.newBeat({
        kind: beat.kind,
        title: beat.title,
        text: beat.text,
        colour: beat.colour,
        pages: beat.pages,
        x: beat.x + COPY_OFFSET,
        y: beat.y + COPY_OFFSET,
        w: beat.w,
        h: beat.h
      });
      copyOf[beat.id] = copy.id;
      copies.push(copy);
    });
    if (!copies.length) return;

    /* A copy of a group is its own group, not another card in the old one. */
    var regroup = {};
    copies.forEach(function (copy) {
      if (!copy.group) return;
      if (!regroup[copy.group]) regroup[copy.group] = SW.uid('group');
      copy.group = regroup[copy.group];
    });

    beats = beats.concat(copies);
    copies.forEach(dropClear);

    /* Copying a run of linked cards copies the lines between them, so the run
       arrives whole. A line out to a card that was not copied is left behind:
       which of the two it should now run to is the writer's decision. */
    var joined = 0;
    links.slice().forEach(function (link) {
      if (copyOf[link.from] && copyOf[link.to]) {
        links.push(SW.newBeatLink(copyOf[link.from], copyOf[link.to]));
        joined++;
      }
    });
    if (joined) commitLinks();

    /* The copies become the selection, so the next thing done is done to them
       and not to what they came from. */
    selected = copies.map(function (copy) { return copy.id; });
    commit();
    B.render();
    return copies;
  };

  /* Turning a card over. The card keeps its place, its colour and what is
     written on it — a beat that became an act still has its body waiting if it
     is turned back. It is given the standard size of what it has become, so a
     short act does not stay short as a beat, or a beat stay tall as an act. */
  function setKind(ids, kind) {
    remember();
    var changed = false;
    ids.forEach(function (id) {
      var beat = find(id);
      if (!beat || beat.kind === kind) return;
      beat.kind = kind;
      beat.w = kind === 'act' ? SW.ACT_WIDTH : SW.BEAT_WIDTH;
      beat.h = kind === 'act' ? SW.ACT_HEIGHT : SW.BEAT_HEIGHT;
      if (kind === 'beat') beat.pages = '';
      changed = true;
    });
    if (!changed) return;
    /* A card that just grew must not be sitting on its neighbours. */
    settleAround(ids.slice(), 'y', 1);
    commit();
    B.render();
  }

  function setColour(ids, colour) {
    remember();
    ids.forEach(function (id) {
      var beat = find(id);
      if (beat) beat.colour = colour;
    });
    commit();
    B.render();
  }

  /* --- Lists in a beat's body ------------------------------------------------
     A dash at the start of a line turns it into a list item, Enter carries the
     list on to the next one, and Enter on an item with nothing in it drops out
     of the list — the way every notepad has worked for thirty years.

     The list is only ever text: a line that begins with a dash and a space.
     Nothing is stored that a plain-text reader would not understand, so a
     bulleted beat still says the same thing in the outline, in an export, and
     in the file on disk. The indent, and the way a long item's second line
     lines up under the first rather than back at the dash, are the card's own
     doing and are nowhere in the text.

     Each line of the body is its own element. That is what lets an item hang
     its wrapped lines, and it is also the only way the caret can sit on a
     blank last line — a trailing newline inside one long run of text has
     nowhere to put it. */

  var LIST_ITEM = '- ';
  var IS_ITEM = /^- ?/;

  /* How far into the body's text a point in it sits. */
  function offsetIn(field, container, offset) {
    if (!field.contains(container)) return -1;

    /* Sitting between lines rather than in one: count the lines above. */
    if (container === field) {
      var above = 0;
      for (var i = 0; i < offset && i < field.childNodes.length; i++) {
        above += field.childNodes[i].textContent.length + 1;
      }
      return Math.max(0, above - 1);
    }

    var line = container;
    while (line.parentNode && line.parentNode !== field) line = line.parentNode;

    var before = 0;
    var node = field.firstChild;
    while (node && node !== line) {
      before += node.textContent.length + 1;
      node = node.nextSibling;
    }

    var upTo = document.createRange();
    upTo.selectNodeContents(line);
    upTo.setEnd(container, offset);
    return before + upTo.toString().length;
  }

  /* Which line of the body the caret is in, and how far along it. */
  function caretAt(field) {
    var sel = global.getSelection();
    if (!sel || !sel.rangeCount) return -1;
    var range = sel.getRangeAt(0);
    return offsetIn(field, range.startContainer, range.startOffset);
  }

  /* The stretch of the body the writer has picked out, as two offsets. */
  function selectionIn(field) {
    var sel = global.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
    var range = sel.getRangeAt(0);
    var from = offsetIn(field, range.startContainer, range.startOffset);
    var to = offsetIn(field, range.endContainer, range.endOffset);
    if (from < 0 || to < 0 || to <= from) return null;
    return { from: from, to: to };
  }

  /* Words with a note on them, wrapped so they can be seen and clicked. The
     highlight is the whole of the indication: no pin, no margin, nothing in
     the corner — the words themselves look marked, and clicking them opens
     what was written about them. */
  function markedHtml(line, at, marks) {
    var out = '';
    var cut = 0;

    marks.forEach(function (mark) {
      var from = mark.from - at;
      var to = mark.to - at;
      if (to <= 0 || from >= line.length) return;
      from = Math.max(0, from);
      to = Math.min(line.length, to);
      if (to <= cut) return;
      from = Math.max(from, cut);

      out += escapeHtml(line.slice(cut, from));
      out += '<span class="beat-marked" data-note="' + escapeHtml(mark.note) + '">' +
        escapeHtml(line.slice(from, to)) + '</span>';
      cut = to;
    });

    return out + escapeHtml(line.slice(cut));
  }

  /* The body drawn out as one element per line. An empty body is left truly
     empty so its placeholder still shows. */
  function bodyHtml(text, marks) {
    if (!text) return '';
    var list = Array.isArray(marks) ? marks : [];
    var at = 0;

    return String(text).split('\n').map(function (line) {
      var start = at;
      at += line.length + 1;
      var inner = line
        ? (list.length ? markedHtml(line, start, list) : escapeHtml(line))
        : '<br>';
      return '<div class="bt-line' + (IS_ITEM.test(line) ? ' is-item' : '') + '">' +
        inner + '</div>';
    }).join('');
  }

  /* The body read back off the card, a line per line. */
  function readBody(field) {
    var lines = [];
    var loose = '';
    Array.prototype.forEach.call(field.childNodes, function (node) {
      if (node.nodeType === 3) { loose += node.nodeValue; return; }
      if (node.nodeName === 'BR') { lines.push(loose); loose = ''; return; }
      if (loose) { lines.push(loose); loose = ''; }
      lines.push(node.textContent.replace(/\n/g, ' '));
    });
    if (loose || !lines.length) lines.push(loose);
    return lines.join('\n');
  }

  /* And the marks read back the same way. Where the highlighted words are is
     never worked out from stored numbers — it is read off the card as it
     stands, so writing around a marked phrase carries the mark with it. */
  function readMarks(field) {
    var marks = [];
    var at = 0;

    function walk(node, inside) {
      if (node.nodeType === 3) { at += node.nodeValue.length; return; }
      if (node.nodeName === 'BR') { return; }

      var note = node.getAttribute && node.getAttribute('data-note');
      var from = at;
      Array.prototype.forEach.call(node.childNodes, function (child) {
        walk(child, inside || !!note);
      });
      if (note && at > from) marks.push({ note: note, from: from, to: at });
    }

    Array.prototype.forEach.call(field.childNodes, function (node, i) {
      if (i) at += 1;                       /* the line break before this line */
      walk(node, false);
    });

    return SW.sanitizeBeatMarks(marks, readBody(field));
  }

  /* Writes the body back whole and puts the caret where it was asked for. */
  function writeBody(field, text, caret, marks) {
    field.innerHTML = bodyHtml(text, marks);

    var lines = text.split('\n');
    var index = 0;
    var along = Math.max(0, caret);
    while (index < lines.length - 1 && along > lines[index].length) {
      along -= lines[index].length + 1;
      index++;
    }

    var line = field.children[index];
    var range = document.createRange();
    if (!line) {
      range.selectNodeContents(field);
      range.collapse(false);
    } else if (line.firstChild && line.firstChild.nodeType === 3) {
      range.setStart(line.firstChild, Math.min(along, line.firstChild.nodeValue.length));
      range.collapse(true);
    } else {
      /* A blank line: the caret goes in front of its break. */
      range.setStart(line, 0);
      range.collapse(true);
    }

    var sel = global.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  /* Text put in or taken out at `at` moves everything after it along. A mark
     the change lands in the middle of is let go: the words it was hung on are
     no longer the words that are there. */
  function shiftMarks(marks, at, by) {
    if (!marks || !marks.length || !by) return marks || [];
    return marks.map(function (mark) {
      if (mark.to <= at) return mark;
      if (mark.from >= at) {
        return { note: mark.note, from: mark.from + by, to: mark.to + by };
      }
      return by > 0 ? { note: mark.note, from: mark.from, to: mark.to + by } : null;
    }).filter(Boolean);
  }

  function lineStartOf(text, caret) {
    return text.lastIndexOf('\n', caret - 1) + 1;
  }

  function lineEndOf(text, caret) {
    var end = text.indexOf('\n', caret);
    return end === -1 ? text.length : end;
  }

  /* A dash typed with nothing behind it on the line opens a list. Anywhere
     else a dash is just a dash — a hyphen mid-word, a dash between two
     thoughts — and is left alone. */
  function onBodyDash(field, beat) {
    var caret = caretAt(field);
    if (caret < 0) return false;

    var text = readBody(field);
    var marks = readMarks(field);
    var start = lineStartOf(text, caret);
    if (!/^[ \t]*$/.test(text.slice(start, caret))) return false;

    writeBody(field, text.slice(0, start) + LIST_ITEM + text.slice(caret),
      start + LIST_ITEM.length, shiftMarks(marks, start, LIST_ITEM.length));
    beat.text = readBody(field);
    beat.marks = readMarks(field);
    return true;
  }

  /* Enter in the body: on to the next item, out of the list, or an ordinary
     new line. Ordinary is worth doing by hand too — left to itself the browser
     builds whatever it likes here, and the lines read back off it are not
     always the lines that were written. */
  function onBodyEnter(field, beat) {
    var caret = caretAt(field);
    if (caret < 0) return false;

    var text = readBody(field);
    var marks = readMarks(field);
    var start = lineStartOf(text, caret);
    var line = text.slice(start, lineEndOf(text, caret));
    var mark = line.match(IS_ITEM);

    if (mark && !line.slice(mark[0].length).trim()) {
      /* An item with nothing in it: the second Enter. The dash goes and the
         line is left empty and plain, ready for ordinary writing. */
      writeBody(field, text.slice(0, start) + text.slice(start + line.length), start,
        shiftMarks(marks, start, -line.length));
    } else if (mark) {
      writeBody(field, text.slice(0, caret) + '\n' + LIST_ITEM + text.slice(caret),
        caret + 1 + LIST_ITEM.length, shiftMarks(marks, caret, 1 + LIST_ITEM.length));
    } else {
      writeBody(field, text.slice(0, caret) + '\n' + text.slice(caret), caret + 1,
        shiftMarks(marks, caret, 1));
    }

    beat.text = readBody(field);
    beat.marks = readMarks(field);
    return true;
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

  function removeBeat(id) {
    var beat = find(id);
    if (!beat) return;
    remember();
    var label = (beat.title || beat.text || '').trim();
    var what = beat.kind === 'act' ? 'title' : 'beat';
    if (label && !global.confirm('Delete this ' + what + '?\n\n' + label)) return;
    beats = beats.filter(function (b) { return b.id !== id; });
    selected = selected.filter(function (other) { return other !== id; });
    dropLinksFor(id);
    commit();
    B.render();
  }

  /* Delete works on the whole selection, lines and all. */
  function removeSelected() {
    if (!selected.length) return;
    if (selected.length === 1) { removeBeat(selected[0]); return; }
    if (!global.confirm('Delete ' + selected.length + ' cards?')) return;
    remember();

    selected.forEach(dropLinksFor);
    beats = beats.filter(function (beat) { return !isSelected(beat.id); });
    selected = [];
    commit();
    B.render();
  }

  /* --- Dragging -------------------------------------------------------------- */

  /* Sweeping a rectangle over empty board picks up every card it touches. */
  function marqueeRect() {
    return {
      left: Math.min(marquee.startX, marquee.x),
      right: Math.max(marquee.startX, marquee.x),
      top: Math.min(marquee.startY, marquee.y),
      bottom: Math.max(marquee.startY, marquee.y)
    };
  }

  function drawMarquee() {
    if (!marqueeNode) {
      marqueeNode = document.createElement('div');
      marqueeNode.className = 'marquee';
      canvas.appendChild(marqueeNode);
    }
    var box = marqueeRect();
    var canvasBox = canvas.getBoundingClientRect();
    marqueeNode.style.left = (box.left - canvasBox.left) + 'px';
    marqueeNode.style.top = (box.top - canvasBox.top) + 'px';
    marqueeNode.style.width = (box.right - box.left) + 'px';
    marqueeNode.style.height = (box.bottom - box.top) + 'px';
  }

  function removeMarquee() {
    if (marqueeNode && marqueeNode.parentNode) marqueeNode.parentNode.removeChild(marqueeNode);
    marqueeNode = null;
  }

  function applyMarquee() {
    var box = marqueeRect();
    var hit = [];
    Array.prototype.forEach.call(canvas.querySelectorAll('.beat'), function (node) {
      var r = node.getBoundingClientRect();
      if (r.bottom >= box.top && r.top <= box.bottom &&
          r.right >= box.left && r.left <= box.right) {
        hit.push(node.getAttribute('data-id'));
      }
    });
    hit = withGroups(hit);
    setSelection(marquee.additive
      ? marquee.base.concat(hit.filter(function (id) { return marquee.base.indexOf(id) === -1; }))
      : hit);
  }

  function onPointerDown(e) {
    if (e.button === 2) return;
    var handle = e.target.closest
      ? e.target.closest('[data-act="drag"], [data-act="resize"]')
      : null;

    if (!handle) {
      /* Empty board: start a sweep. Anything inside a card is left alone so
         typing and the card's own buttons still work. */
      if (e.target.closest && e.target.closest('.beat')) return;
      marquee = {
        pointerId: e.pointerId,
        startX: e.clientX, startY: e.clientY,
        x: e.clientX, y: e.clientY,
        additive: e.metaKey || e.ctrlKey || e.shiftKey,
        base: selected.slice(),
        active: false
      };
      if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
      return;
    }

    var node = handle.closest('.beat');
    if (!node) return;

    var beat = find(node.getAttribute('data-id'));
    if (!beat) return;

    e.preventDefault();
    /* ⌘-clicking the face of a card adds it to the selection or takes it out
       again, the same as clicking its blank chrome. A plain click on one of
       several selected cards leaves the selection alone, so a group that has
       been gathered up can be dragged and then linked. */
    if (e.metaKey || e.ctrlKey || e.shiftKey) select(beat.id, true);
    else if (!isSelected(beat.id)) select(beat.id);

    var canvasBox = canvas.getBoundingClientRect();
    drag = {
      id: beat.id,
      pointerId: e.pointerId,
      mode: handle.getAttribute('data-act') === 'resize' ? 'resize' : 'move',
      startX: e.clientX,
      startY: e.clientY,
      originW: beat.w,
      originH: beat.h,
      offsetX: e.clientX - canvasBox.left - beat.x,
      offsetY: e.clientY - canvasBox.top - beat.y,
      fromX: beat.x,
      fromY: beat.y,
      moved: false,
      settling: null,
      /* Dragging one of a gathered-up selection takes the whole selection with
         it, each card keeping its place in the arrangement. Where they all
         started is noted here, so every step of the drag is measured from the
         beginning rather than added to the step before. */
      group: null
    };

    if (drag.mode === 'move' && selected.length > 1 && isSelected(beat.id)) {
      drag.group = selected.map(function (id) {
        var other = find(id);
        return other ? { id: id, x: other.x, y: other.y } : null;
      }).filter(Boolean);
    }

    node.classList.add(drag.mode === 'resize' ? 'is-resizing' : 'is-dragging');
    if (drag.group) {
      drag.group.forEach(function (member) {
        var other = nodeFor(member.id);
        if (other) other.classList.add('is-dragging');
      });
    }
    handle.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e) {
    if (marquee && e.pointerId === marquee.pointerId) {
      marquee.x = e.clientX;
      marquee.y = e.clientY;
      if (!marquee.active &&
          (Math.abs(marquee.x - marquee.startX) > 4 || Math.abs(marquee.y - marquee.startY) > 4)) {
        marquee.active = true;
      }
      if (marquee.active) { drawMarquee(); applyMarquee(); }
      return;
    }

    if (!drag || e.pointerId !== drag.pointerId) return;
    var beat = find(drag.id);
    var node = nodeFor(drag.id);
    if (!beat || !node) return;

    if (!drag.moved) remember();

    if (drag.mode === 'resize') {
      /* An act card holds one line, so it is allowed to be shorter. */
      var least = beat.kind === 'act' ? SW.ACT_MIN_HEIGHT : SW.BEAT_MIN_HEIGHT;
      beat.w = Math.max(SW.BEAT_MIN_WIDTH,
        Math.round((drag.originW + e.clientX - drag.startX) / GRID) * GRID);
      beat.h = Math.max(least,
        Math.round((drag.originH + e.clientY - drag.startY) / GRID) * GRID);
      node.style.width = beat.w + 'px';
      node.style.height = beat.h + 'px';
      drag.moved = true;
      /* Growing a card pushes what is under it down, or what is beside it
         across, whichever way it was stretched furthest. */
      drag.settling = {
        ids: [beat.id],
        axis: (beat.w - drag.originW) > (beat.h - drag.originH) ? 'x' : 'y',
        sign: 1
      };
      refreshLinks();
      return;
    }

    var canvasBox = canvas.getBoundingClientRect();
    var x = e.clientX - canvasBox.left - drag.offsetX;
    var y = e.clientY - canvasBox.top - drag.offsetY;

    /* Snap to a light grid and never let a card leave the canvas. */
    var wasX = beat.x;
    var wasY = beat.y;
    beat.x = Math.max(0, Math.round(x / GRID) * GRID);
    beat.y = Math.max(0, Math.round(y / GRID) * GRID);
    node.style.left = beat.x + 'px';
    node.style.top = beat.y + 'px';

    /* The rest of the selection comes along by the same step, so the shape the
       cards were arranged in is the shape they arrive in. */
    if (drag.group) {
      var byX = beat.x - wasX;
      var byY = beat.y - wasY;
      drag.group.forEach(function (member) {
        if (member.id === drag.id) return;
        var other = find(member.id);
        var otherNode = nodeFor(member.id);
        if (!other || !otherNode) return;
        other.x = Math.max(0, other.x + byX);
        other.y = Math.max(0, other.y + byY);
        otherNode.style.left = other.x + 'px';
        otherNode.style.top = other.y + 'px';
      });
    }

    /* Dropped cards push the board's cards the way they themselves were
       travelling, measured over the whole drag rather than the last step. */
    var wentX = beat.x - (drag.fromX === undefined ? beat.x : drag.fromX);
    var wentY = beat.y - (drag.fromY === undefined ? beat.y : drag.fromY);
    drag.settling = {
      ids: drag.group ? drag.group.map(function (m) { return m.id; }) : [beat.id],
      axis: Math.abs(wentX) > Math.abs(wentY) ? 'x' : 'y',
      sign: (Math.abs(wentX) > Math.abs(wentY) ? wentX : wentY) < 0 ? -1 : 1
    };

    drag.moved = true;
    refreshLinks();
  }

  function onPointerUp(e) {
    if (marquee && e.pointerId === marquee.pointerId) {
      var swept = marquee;
      marquee = null;
      removeMarquee();
      if (!swept.active) setSelection([]);
      return;
    }

    if (!drag || e.pointerId !== drag.pointerId) return;
    var node = nodeFor(drag.id);
    if (node) node.classList.remove('is-dragging', 'is-resizing');
    if (drag.group) {
      drag.group.forEach(function (member) {
        var other = nodeFor(member.id);
        if (other) other.classList.remove('is-dragging');
      });
    }
    var moved = drag.moved;
    var settling = drag.settling;
    drag = null;
    if (moved) {
      /* Whatever the card now covers gets out of its way, the direction taken
         from the way the card was going. */
      if (settling) settleAround(settling.ids, settling.axis, settling.sign);
      B.render();
      resizeCanvas();
      commit();
    }
  }

  /* --- Init ------------------------------------------------------------------ */

  B.init = function (options) {
    canvas = options.canvas;
    countLabel = options.count;
    callbacks = options;

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);

    /* Typing in a card writes straight back to the beat. */
    canvas.addEventListener('input', function (e) {
      var field = e.target.closest ? e.target.closest('[data-field]') : null;
      if (!field) return;
      var node = field.closest('.beat');
      var beat = find(node.getAttribute('data-id'));
      if (!beat) return;
      var name = field.getAttribute('data-field');
      /* The page goal is the one field that is a real input, not a line of the
         card, so it is read from its value and kept a number. The body is read
         as it looks rather than as it is marked up, so its lines survive being
         written, pasted in, or carried over from somewhere else. */
      if (name === 'pages') beat.pages = SW.actPages(field.value);
      else if (name === 'text') { beat.text = readBody(field); beat.marks = readMarks(field); }
      else beat[name] = field.textContent || '';
      /* The tally counts the acts' pages up, so it moves as the goal is typed. */
      if (name === 'pages') updateCount();
      commit();
    });

    /* Enter in a beat's title drops to the body. An act's title is one line
       and has nowhere to drop to, so Enter finishes it. */
    canvas.addEventListener('keydown', function (e) {
      var field = e.target.closest ? e.target.closest('[data-field]') : null;
      if (!field) return;
      var name = field.getAttribute('data-field');

      if (e.key === 'Enter' && name === 'title') {
        e.preventDefault();
        var body = field.closest('.beat').querySelector('[data-field="text"]');
        if (body) focusField(body);
        else field.blur();
        return;
      }

      /* The body keeps its own lists and its own line breaks. */
      if (name === 'text' && (e.key === 'Enter' || e.key === '-') &&
          !e.metaKey && !e.ctrlKey && !e.altKey) {
        var card = find(field.closest('.beat').getAttribute('data-id'));
        if (!card) return;
        var handled = e.key === 'Enter'
          ? onBodyEnter(field, card)
          : onBodyDash(field, card);
        if (handled) {
          e.preventDefault();
          commit();
        }
        return;
      }

      if (e.key === 'Escape') field.blur();
    });

    /* Marked words open their note, and do it on the way down rather than
       waiting for the click to land: with the caret let into the text first,
       the press reads as somewhere to start typing and the note never gets a
       look in. Held off the text, a phrase with a note on it behaves like the
       link it is. */
    canvas.addEventListener('mousedown', function (e) {
      var marked = e.target.closest ? e.target.closest('.beat-marked') : null;
      if (!marked) return;

      var host = marked.closest('.beat');
      var owner = host && find(host.getAttribute('data-id'));
      if (!owner) return;

      e.preventDefault();
      openNote(owner, marked.getAttribute('data-note'), marked.getBoundingClientRect());
    });

    canvas.addEventListener('focusin', function (e) {
      var node = e.target.closest ? e.target.closest('.beat') : null;
      if (node && !isSelected(node.getAttribute('data-id'))) {
        select(node.getAttribute('data-id'));
      }
    });

    /* Typing past the end of an act's one line leaves it scrolled where the
       caret was. Wound back on the way out, so a card at rest always reads
       from the first word. */
    canvas.addEventListener('focusout', function (e) {
      var title = e.target.closest ? e.target.closest('.act-title') : null;
      if (title) title.scrollLeft = 0;
    });

    canvas.addEventListener('click', function (e) {
      var button = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!button) {
        /* Clicking a card's blank chrome picks it, so several can be gathered
           up for linking without touching what they say. */
        var card = e.target.closest ? e.target.closest('.beat') : null;
        if (card && !e.target.closest('[data-field]')) {
          select(card.getAttribute('data-id'), e.metaKey || e.ctrlKey || e.shiftKey);
        }
        return;
      }
      var act = button.getAttribute('data-act');

      if (act === 'add') { B.add(); return; }
      if (act === 'drag' || act === 'resize') return;

      var node = button.closest('.beat');
      if (!node) return;
      var id = node.getAttribute('data-id');

      if (act === 'delete') {
        removeBeat(id);
      } else if (act === 'colour') {
        var beat = find(id);
        if (!beat) return;
        remember();
        beat.colour = SW.beatColour(button.getAttribute('data-colour'));
        node.setAttribute('data-colour', beat.colour);
        Array.prototype.forEach.call(node.querySelectorAll('.beat-swatch'), function (sw) {
          sw.classList.toggle('is-on', sw.getAttribute('data-colour') === beat.colour);
        });
        commit();
      }
    });

    /* Double-clicking empty board space adds a beat there. */
    canvas.addEventListener('dblclick', function (e) {
      if (e.target !== canvas) return;
      var box = canvas.getBoundingClientRect();
      remember();
      var beat = SW.newBeat({
        x: Math.max(0, Math.round((e.clientX - box.left - SW.BEAT_WIDTH / 2) / GRID) * GRID),
        y: Math.max(0, Math.round((e.clientY - box.top - 20) / GRID) * GRID)
      });
      beats.push(beat);
      dropClear(beat);
      selected = [beat.id];
      commit();
      B.render();
      focusField(nodeFor(beat.id).querySelector('[data-field="title"]'));
    });

    /* Right-click for the linking actions and the rest. Words picked out in a
       card's body get their own menu: what is under the pointer is a thought
       about that line, not about the card. */
    canvas.addEventListener('contextmenu', function (e) {
      var card = e.target.closest ? e.target.closest('.beat') : null;
      if (!card) return;
      e.preventDefault();
      var id = card.getAttribute('data-id');
      if (!isSelected(id)) select(id);

      var body = e.target.closest ? e.target.closest('[data-field="text"]') : null;
      var picked = body ? selectedWordsIn(body) : '';
      var at = picked ? selectionIn(body) : null;
      if (picked && at) { textMenu(find(id), picked, at, e.clientX, e.clientY); return; }

      cardMenu(find(id), e.clientX, e.clientY);
    });

    /* Undo, for what has been done to the arrangement. It is left alone while
       the caret is in a field, where the browser's own undo belongs. */
    document.addEventListener('keydown', function (e) {
      if (!canvas || !canvas.offsetParent) return;
      if (e.key.toLowerCase() !== 'z' || !(e.metaKey || e.ctrlKey) || e.shiftKey) return;

      var active = document.activeElement;
      if (active && (active.isContentEditable ||
          /^(INPUT|TEXTAREA)$/.test(active.tagName))) return;

      if (B.undo()) e.preventDefault();
    }, true);

    /* Delete clears the selection; Escape drops it. */
    document.addEventListener('keydown', function (e) {
      if (!canvas || !canvas.offsetParent || !selected.length) return;
      var active = document.activeElement;
      if (active && (active.isContentEditable ||
          /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))) return;

      if (e.key === 'Escape') { setSelection([]); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        removeSelected();
      } else if (e.key.toLowerCase() === 'l' && selected.length > 1) {
        e.preventDefault();
        if (e.shiftKey) B.unlinkSelected();
        else B.linkSelected();
      }
    });
  };

  /* The words picked out inside a card's body, if the selection is all within
     that one field. */
  function selectedWordsIn(body) {
    var sel = global.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return '';
    var range = sel.getRangeAt(0);
    if (!body.contains(range.startContainer) || !body.contains(range.endContainer)) return '';
    return String(sel).replace(/\s+/g, ' ').trim();
  }

  /* Right-clicking words in a beat: the thought they prompt belongs on the
     notepad, so it is written there and filed on the page the writer picks —
     research on one page, dialogue ideas on another. The words themselves
     become the note's title, and the beat's own name says where they came
     from. */
  /* Makes the note, marks the words it was written against, and opens it over
     the board so the thought can be finished where it was had. */
  function noteFromWords(beat, picked, at, pageId) {
    if (!callbacks.onCreateNote) return;
    var note = callbacks.onCreateNote(beat, picked, pageId);
    if (!note) return;

    remember();
    beat.marks = SW.sanitizeBeatMarks(
      (beat.marks || []).concat([{ note: note.id, from: at.from, to: at.to }]),
      beat.text);
    commit();
    B.render();

    var node = nodeFor(beat.id);
    var span = node && node.querySelector('.beat-marked[data-note="' + note.id + '"]');
    if (span) openNote(beat, note.id, span.getBoundingClientRect());
  }

  function textMenu(beat, picked, at, x, y) {
    if (!beat || !callbacks.onCreateNote) return;

    var shown = picked.length > 42 ? picked.slice(0, 42) + '…' : picked;
    var pages = callbacks.notePages ? callbacks.notePages() : [];
    var items = [{ heading: '“' + shown + '”' }];

    if (pages.length < 2) {
      items.push({ label: 'Create note', run: function () {
        noteFromWords(beat, picked, at, pages.length ? pages[0].id : '');
      } });
    } else {
      items.push({
        label: 'Create note',
        items: pages.map(function (page, i) {
          return {
            label: (page.title || '').trim() || 'Page ' + (i + 1),
            run: function () { noteFromWords(beat, picked, at, page.id); }
          };
        })
      });
    }

    items.push({ separator: true });
    items.push({ label: 'The card itself…', run: function () { cardMenu(beat, x, y); } });

    SW.contextMenu.open(x, y, items);
  }

  function cardMenu(beat, x, y) {
    if (!beat) return;
    var many = selected.length > 1;
    var isAct = beat.kind === 'act';
    var items = [{
      heading: many ? selected.length + ' cards selected' : (isAct ? 'Title' : 'Beat')
    }];

    /* Lines are made here and nowhere else: ⌘-click the cards that belong
       together, then link the selection. */
    items.push({
      label: many
        ? 'Link ' + selected.length + ' selections'
        : 'Link — ⌘-click two or more cards first',
      disabled: !many,
      hint: many ? 'L' : '',
      run: function () { B.linkSelected(); }
    });
    items.push({
      label: many ? 'Unlink ' + selected.length + ' selections' : 'Unlink',
      disabled: !linkedCount(),
      hint: many ? '⇧L' : '',
      run: function () { B.unlinkSelected(); }
    });

    /* Grouping is about handling rather than meaning: these cards are picked
       up, moved and put down as one thing from here on. */
    items.push({ separator: true });
    items.push({
      label: many ? 'Group these ' + selected.length : 'Group — pick two or more first',
      disabled: !many,
      run: function () { B.groupSelected(); }
    });
    items.push({
      label: 'Ungroup',
      disabled: !groupedCount(),
      run: function () { B.ungroupSelected(); }
    });

    /* Colour, on a card or on the whole selection at once. */
    items.push({ separator: true });
    items.push({
      label: 'Colour',
      items: SW.BEAT_COLOURS.map(function (colour) {
        return {
          label: colour.label,
          checked: beat.colour === colour.id,
          run: function () { setColour(selected, colour.id); }
        };
      })
    });

    /* An act is a beat turned over, so the way back is right here. */
    items.push({ separator: true });
    items.push({
      label: isAct
        ? (many ? 'Turn ' + selected.length + ' back into beats' : 'Turn back into a beat')
        : (many ? 'Turn ' + selected.length + ' into titles' : 'Turn into a title'),
      run: function () { setKind(selected, isAct ? 'beat' : 'act'); }
    });

    items.push({
      label: many
        ? 'Copy ' + selected.length + ' cards'
        : (isAct ? 'Copy title' : 'Copy beat'),
      run: function () { B.copySelected(); }
    });

    items.push({ separator: true });
    items.push({
      label: 'Send to the outline',
      run: function () {
        selected.forEach(function (id) {
          var target = find(id);
          if (target) callbacks.onSendToOutline(target);
        });
      }
    });
    items.push({ separator: true });
    items.push({
      label: many
        ? 'Delete ' + selected.length + ' cards'
        : (isAct ? 'Delete title' : 'Delete beat'),
      danger: true,
      run: function () { removeSelected(); }
    });

    SW.contextMenu.open(x, y, items);
  }

  B.setBeats = function (list, linkList) {
    beats = (list || []).map(SW.newBeat);
    links = SW.sanitizeBeatLinks(linkList, beats);
    selected = [];
  };

  B.getBeats = function () {
    return beats;
  };

  B.getLinks = function () {
    return links;
  };
})(window);
