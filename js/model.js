/* model.js — element types, transition rules and the document data model.
   Deliberately free of DOM concerns: formatting, pagination and export are all
   transforms over the same ordered array of { type, text } elements. */
(function (global) {
  'use strict';

  var SW = global.SW || (global.SW = {});

  /* Order matters: this is the order of the Cmd-hold Elements panel. */
  SW.TYPES = [
    'general',
    'scene_heading',
    'action',
    'character',
    'parenthetical',
    'dialogue',
    'transition',
    'shot',
    'cast_list',
    'new_act',
    'sequence',
    'end_of_act',
    'summary',
    'outline_1',
    'outline_2',
    'outline_3',
    'note'
  ];

  SW.TYPE_LABEL = {
    general: 'General',
    scene_heading: 'Scene Heading',
    action: 'Action',
    character: 'Character',
    parenthetical: 'Parenthetical',
    dialogue: 'Dialogue',
    transition: 'Transition',
    shot: 'Shot',
    cast_list: 'Cast List',
    new_act: 'New Act',
    sequence: 'Sequence',
    end_of_act: 'End of Act',
    summary: 'Summary',
    outline_1: 'Outline 1',
    outline_2: 'Outline 2',
    outline_3: 'Outline 3',
    note: 'Note'
  };

  /* Key pressed while Cmd is held down to switch to that element. */
  SW.TYPE_KEY = {
    general: 'G',
    scene_heading: 'S',
    action: 'A',
    character: 'C',
    parenthetical: 'P',
    dialogue: 'D',
    transition: 'T',
    shot: 'H',
    cast_list: 'L',
    new_act: 'N',
    sequence: 'Q',
    end_of_act: 'E',
    summary: '0',
    outline_1: '1',
    outline_2: '2',
    outline_3: '3',
    note: '4'
  };

  SW.TYPE_BY_KEY = (function () {
    var map = {};
    SW.TYPES.forEach(function (type) { map[SW.TYPE_KEY[type]] = type; });
    return map;
  })();

  SW.PLACEHOLDER = {
    general: '',
    scene_heading: 'INT. LOCATION - DAY',
    action: 'Action',
    character: 'CHARACTER',
    parenthetical: '(parenthetical)',
    dialogue: 'Dialogue',
    transition: 'CUT TO:',
    shot: 'ANGLE ON',
    cast_list: 'CAST LIST',
    new_act: 'ACT ONE',
    sequence: 'SEQUENCE',
    end_of_act: 'END OF ACT ONE',
    summary: 'Summary',
    outline_1: 'Outline heading',
    outline_2: 'Outline heading',
    outline_3: 'Outline heading',
    note: 'Note'
  };

  /* Types whose text is stored — and exported — in upper case. */
  SW.CAPS_TYPES = {
    scene_heading: true,
    character: true,
    transition: true,
    shot: true,
    cast_list: true,
    new_act: true,
    sequence: true,
    end_of_act: true
  };

  /* Outline and note elements are working notes: they show on screen but are
     left out of the printed script, the PDF and the page count. */
  SW.NON_PRINTING = {
    summary: true,
    outline_1: true,
    outline_2: true,
    outline_3: true,
    note: true
  };

  SW.prints = function (type) {
    return !SW.NON_PRINTING[type];
  };

  /* Structural elements the Navigator lists, with their nesting depth. */
  SW.NAV_TYPES = {
    new_act: 0,
    end_of_act: 0,
    sequence: 1,
    outline_1: 1,
    outline_2: 2,
    outline_3: 3,
    scene_heading: 2
  };

  /* Tab cycles forward through this ring, starting from the current type;
     Shift+Tab cycles backward. Only the everyday script elements are on the
     ring — the rest are reached by holding Cmd. Ordered so the common moves are
     one Tab away: Action -> Character, and an empty Dialogue -> Parenthetical. */
  SW.TAB_RING = [
    'scene_heading',
    'action',
    'character',
    'dialogue',
    'parenthetical',
    'transition'
  ];

  /* Enter picks the most likely next element. */
  SW.NEXT_ON_ENTER = {
    general: 'general',
    scene_heading: 'action',
    action: 'action',
    character: 'dialogue',
    parenthetical: 'dialogue',
    dialogue: 'character',
    transition: 'scene_heading',
    shot: 'action',
    cast_list: 'action',
    new_act: 'scene_heading',
    sequence: 'scene_heading',
    end_of_act: 'new_act',
    summary: 'action',
    outline_1: 'outline_2',
    outline_2: 'outline_2',
    outline_3: 'outline_3',
    note: 'action'
  };

  SW.isType = function (type) {
    return SW.TYPES.indexOf(type) !== -1;
  };

  SW.nextTabType = function (type, backwards) {
    var i = SW.TAB_RING.indexOf(type);
    /* Tabbing out of an off-ring element joins the ring at the start. */
    if (i === -1) return backwards ? SW.TAB_RING[SW.TAB_RING.length - 1] : SW.TAB_RING[0];
    var n = SW.TAB_RING.length;
    return SW.TAB_RING[backwards ? (i - 1 + n) % n : (i + 1) % n];
  };

  SW.nextOnEnter = function (type) {
    return SW.NEXT_ON_ENTER[type] || 'action';
  };

  /* INT. / EXT. / EST. / I/E. at the start of a line means a scene heading. */
  SW.SCENE_HEADING_RE = /^\s*(INT\.?\/EXT\.?|EXT\.?\/INT\.?|I\/E\.?|INT\.?|EXT\.?|EST\.?)([\s.]|$)/i;

  SW.looksLikeSceneHeading = function (text) {
    return SW.SCENE_HEADING_RE.test(text || '');
  };

  SW.looksLikeTransition = function (text) {
    var t = (text || '').trim();
    if (!t) return false;
    if (t !== t.toUpperCase()) return false;
    return /(^|\s)(CUT|DISSOLVE|SMASH CUT|MATCH CUT|FADE|WIPE|IRIS)[^:]*TO:$/i.test(t) ||
      /^(FADE (IN|OUT)|FADE TO BLACK)\.?:?$/i.test(t);
  };

  SW.looksLikeParenthetical = function (text) {
    var t = (text || '').trim();
    return t.length > 1 && t.charAt(0) === '(' && t.charAt(t.length - 1) === ')';
  };

  /* Heuristic used when pasting plain text or importing a file: guess an
     element type from the line itself plus the type of the previous line. */
  SW.inferType = function (text, prevType) {
    var t = (text || '').trim();
    if (!t) return 'action';
    if (SW.looksLikeSceneHeading(t)) return 'scene_heading';
    if (SW.looksLikeTransition(t)) return 'transition';
    if (SW.looksLikeParenthetical(t)) {
      return (prevType === 'character' || prevType === 'dialogue') ? 'parenthetical' : 'action';
    }
    if (prevType === 'character' || prevType === 'parenthetical') return 'dialogue';
    /* An upper-case line of a few words, not ending in sentence punctuation,
       reads as a character cue. */
    if (t === t.toUpperCase() && /[A-Z]/.test(t) && t.length <= 40 && !/[.!?"]$/.test(t)) {
      return 'character';
    }
    return 'action';
  };

  SW.normalizeText = function (type, text) {
    var t = (text || '').replace(/[\r\n\t]+/g, ' ');
    if (SW.CAPS_TYPES[type]) t = t.toUpperCase();
    return t;
  };

  SW.newElement = function (type, text) {
    return {
      type: SW.isType(type) ? type : 'action',
      text: SW.normalizeText(type, text || '')
    };
  };

  /* --- Outline planning ----------------------------------------------------- */

  /* Element types that head an outline block and can be placed on the timeline. */
  SW.BLOCK_TYPES = {
    new_act: true,
    end_of_act: true,
    sequence: true,
    outline_1: true,
    outline_2: true,
    outline_3: true,
    scene_heading: true
  };

  SW.isBlock = function (type) {
    return !!SW.BLOCK_TYPES[type];
  };

  /* Planning fields live on the block's own element: which lane it sits in,
     where it starts in pages, and how many pages it is meant to run. They are
     notes about intent and never affect how the script prints. */
  SW.PLAN_MIN_PAGES = 0.125;

  /* The outline blocks of a script: each heading element plus everything under
     it up to the next heading. Shared by the outline list, the lane timeline
     and the condensed strip above the script, so all three agree on what a
     block is and how long it runs. */
  SW.outlineBlocks = function (elements) {
    elements = elements || [];
    var blocks = [];
    var sceneNumber = 0;

    elements.forEach(function (el, index) {
      if (!SW.isBlock(el.type)) return;
      if (el.type === 'scene_heading') sceneNumber++;
      blocks.push({
        index: index,
        el: el,
        type: el.type,
        number: el.type === 'scene_heading' ? sceneNumber : null,
        title: (el.text || '').trim(),
        end: elements.length
      });
    });

    blocks.forEach(function (block, i) {
      block.end = i + 1 < blocks.length ? blocks[i + 1].index : elements.length;

      var next = elements[block.index + 1];
      block.summary = (next && next.type === 'summary') ? (next.text || '') : '';

      var lines = 0;
      for (var j = block.index; j < block.end; j++) lines += SW.estimateLines(elements[j]);
      block.actual = lines / 55;
    });

    return blocks;
  };

  /* Blocks that have never been placed get laid out end to end in the first
     lane, so opening a timeline on an existing script shows something sane.
     Returns true when it changed anything. */
  SW.ensurePlacement = function (elements, lanes) {
    if (!lanes || !lanes.length) return false;
    var laneIds = {};
    lanes.forEach(function (lane) { laneIds[lane.id] = true; });

    var blocks = SW.outlineBlocks(elements);
    var cursor = 0;
    var changed = false;

    blocks.forEach(function (block) {
      var el = block.el;
      if (typeof el.pages !== 'number') {
        el.pages = Math.max(0.5, Math.round(Math.max(block.actual, 0.5) * 8) / 8);
        changed = true;
      }
      if (!el.lane || !laneIds[el.lane]) {
        el.lane = lanes[0].id;
        changed = true;
      }
      if (typeof el.start !== 'number') {
        el.start = cursor;
        changed = true;
      }
      cursor = Math.max(cursor, el.start + el.pages);
    });

    return changed;
  };

  /* The script's order follows the timeline: left to right, with lane order
     breaking ties. Rewrites `elements` in place and returns it. */
  SW.resequenceOutline = function (elements, lanes) {
    var blocks = SW.outlineBlocks(elements);
    if (!blocks.length) return elements;

    var laneIndex = {};
    (lanes || []).forEach(function (lane, i) { laneIndex[lane.id] = i; });
    function laneOf(el) {
      var i = laneIndex[el.lane];
      return i == null ? 999 : i;
    }

    var ordered = blocks.slice().sort(function (a, b) {
      var byStart = (a.el.start || 0) - (b.el.start || 0);
      if (Math.abs(byStart) > 0.0001) return byStart;
      if (laneOf(a.el) !== laneOf(b.el)) return laneOf(a.el) - laneOf(b.el);
      return a.index - b.index;
    });

    var rebuilt = elements.slice(0, blocks[0].index);
    ordered.forEach(function (block) {
      rebuilt = rebuilt.concat(elements.slice(block.index, block.end));
    });

    elements.length = 0;
    Array.prototype.push.apply(elements, rebuilt);
    return elements;
  };


  /* --- The outline as a picture of the script ---------------------------------
     The lanes are not a plan drawn beside the screenplay, they are the
     screenplay seen from above: a block sits on the page its heading falls on
     and runs for as many pages as its material actually takes, so the bars
     across the top line up with the pages underneath. Nothing here is stored —
     it is all read back off the element list every time it is drawn, which is
     why it can never drift out of step with the writing. */

  /* An act runs from its heading to its End of Act, or to the act after it, or
     to the end of the script. The End of Act is the act's right-hand edge
     rather than a block of its own. */
  SW.actRange = function (elements, actIndex) {
    for (var i = actIndex + 1; i < elements.length; i++) {
      if (elements[i].type === 'new_act') return { last: i - 1, closer: -1 };
      if (elements[i].type === 'end_of_act') return { last: i, closer: i };
    }
    return { last: elements.length - 1, closer: -1 };
  };

  SW.hasActs = function (elements) {
    return (elements || []).some(function (el) { return el.type === 'new_act'; });
  };

  /* Every block with the pages it covers. `page` and `lastPage` are 1-based and
     inclusive, so a block on page 4 alone is page 4 to 4 and one page wide. */
  SW.placeOnPages = function (elements) {
    elements = elements || [];
    var pageOf = SW.estimatePageOf(elements);
    var blocks = SW.outlineBlocks(elements);

    blocks.forEach(function (block) {
      var last;
      if (block.type === 'new_act') {
        var range = SW.actRange(elements, block.index);
        last = range.last;
        block.closer = range.closer;
      } else {
        last = Math.max(block.index, block.end - 1);
        block.closer = -1;
      }
      block.page = pageOf[block.index] || 1;
      block.lastPage = Math.max(block.page, pageOf[last] || block.page);
      block.span = block.lastPage - block.page + 1;
    });

    return blocks;
  };

  /* The blocks the lanes draw: the End of Act is left out, since it is shown as
     the end of its act rather than as a card of its own. */
  SW.drawnBlocks = function (elements) {
    return SW.placeOnPages(elements).filter(function (block) {
      return block.type !== 'end_of_act';
    });
  };

  /* --- Which lane a block belongs in -------------------------------------------
     Acts have the first lane to themselves, because an act is the shape of the
     whole stretch rather than one thing inside it. Everything else starts in
     the second and can be moved between the rest by hand. A script with no acts
     has no reason to hold the first lane back, so its scenes may sit there. */

  SW.LANE_COUNT = 3;

  SW.settleLanes = function (elements, lanes) {
    if (!lanes) return false;
    var changed = false;

    while (lanes.length < SW.LANE_COUNT) {
      lanes.push(SW.newLane('Outline ' + (lanes.length + 1)));
      changed = true;
    }

    var ids = {};
    lanes.forEach(function (lane) { ids[lane.id] = true; });

    var acts = SW.hasActs(elements);
    var first = lanes[0].id;
    var home = acts && lanes[1] ? lanes[1].id : first;

    (elements || []).forEach(function (el) {
      if (!SW.isBlock(el.type)) return;

      var want;
      if (el.type === 'new_act' || el.type === 'end_of_act') {
        want = first;
      } else if (!el.lane || !ids[el.lane] || (acts && el.lane === first)) {
        want = home;
      } else {
        return;                       /* left where it was put */
      }

      if (el.lane !== want) { el.lane = want; changed = true; }
    });

    return changed;
  };

  /* --- Editing the script from the lanes --------------------------------------- */

  /* The last element that still falls on `page`, which is where something
     dropped at the end of that page belongs. */
  function endOfPage(elements, pageOf, page, after, before) {
    var found = after;
    for (var i = after + 1; i < before; i++) {
      if ((pageOf[i] || 1) > page) break;
      found = i;
    }
    return found;
  }

  /* "ACT ONE" -> "END OF ACT ONE". Reads the act's own wording so the closer
     says what the act says, rather than counting acts and hoping. */
  function closerTextFor(actText) {
    var text = (actText || '').trim();
    if (!text) return 'END OF ACT';
    return /^END OF\b/i.test(text) ? text : 'END OF ' + text;
  }

  /* Dragging an act's right edge to `page` is an edit to the screenplay: the
     End of Act moves to the foot of that page, and is written in if the act
     never had one. Returns true when the script changed. */
  SW.setActEnd = function (elements, actIndex, page) {
    var act = elements[actIndex];
    if (!act || act.type !== 'new_act') return false;

    var range = SW.actRange(elements, actIndex);
    var pageOf = SW.estimatePageOf(elements);

    /* An act cannot end before it starts, nor run past the act after it. */
    var floor = pageOf[actIndex] || 1;
    page = Math.max(floor, Math.round(page));

    /* Where the next act begins is as far as this one may reach. */
    var wall = elements.length;
    for (var i = actIndex + 1; i < elements.length; i++) {
      if (elements[i].type === 'new_act') { wall = i; break; }
    }

    var at = endOfPage(elements, pageOf, page, actIndex, wall);
    var closer = range.closer;

    if (closer >= 0) {
      if (closer === at || closer === at + 1) return false;
      var moving = elements.splice(closer, 1)[0];
      if (closer < at) at--;                      /* the array shifted under us */
      elements.splice(at + 1, 0, moving);
      return true;
    }

    elements.splice(at + 1, 0, SW.newElement('end_of_act', closerTextFor(act.text)));
    return true;
  };

  /* Dragging a block sideways moves it through the story: it is taken out with
     everything under it and put back where the page it was dropped on begins.
     The script is what moves — the lanes only show where it landed. */
  SW.moveBlockToPage = function (elements, blockIndex, page) {
    var blocks = SW.placeOnPages(elements);
    var moving = null;
    blocks.forEach(function (block) { if (block.index === blockIndex) moving = block; });
    if (!moving) return false;

    page = Math.max(1, Math.round(page));
    if (page === moving.page) return false;

    var body = elements.slice(moving.index, moving.end);
    var rest = elements.slice(0, moving.index).concat(elements.slice(moving.end));

    /* Page numbers are read off the list as it stands without the block in it,
       so the gap it leaves behind doesn't throw the aim off. */
    var pageOf = SW.estimatePageOf(rest);
    var at = rest.length;
    for (var i = 0; i < rest.length; i++) {
      if ((pageOf[i] || 1) >= page) { at = i; break; }
    }

    /* Land on a block boundary: dropping mid-scene would split that scene. */
    while (at > 0 && at < rest.length && !SW.isBlock(rest[at].type)) at++;

    elements.length = 0;
    Array.prototype.push.apply(elements,
      rest.slice(0, at).concat(body, rest.slice(at)));
    return true;
  };

  SW.newLane = function (name) {
    return { id: SW.uid('lane'), name: name || 'Outline' };
  };

  SW.defaultLanes = function () {
    return [SW.newLane('Outline 1'), SW.newLane('Outline 2'), SW.newLane('Outline 3')];
  };

  SW.sanitizeLanes = function (raw) {
    if (!Array.isArray(raw) || !raw.length) return SW.defaultLanes();
    var lanes = raw
      .filter(function (l) { return l && typeof l === 'object' && l.id; })
      .map(function (l) {
        return { id: String(l.id), name: typeof l.name === 'string' ? l.name : 'Outline' };
      });
    return lanes.length ? lanes : SW.defaultLanes();
  };

  /* --- Title page ---------------------------------------------------------- */

  /* The order here is the order down the sheet, and the order Enter walks. */
  SW.TITLE_FIELDS = ['title', 'episode', 'credit', 'author', 'source', 'contact', 'draft'];

  SW.TITLE_PLACEHOLDER = {
    title: 'TITLE',
    episode: 'Episode',
    credit: 'written by',
    author: 'Author name',
    source: 'Based on…',
    contact: 'Contact details',
    draft: 'First draft'
  };

  SW.newTitlePage = function () {
    return {
      show: false,
      title: '',
      /* For a series: "Episode 3" or an episode title. Backspace on the empty
         line takes it off the sheet altogether, which is what hasEpisode
         records; an episode line left empty simply does not print. */
      hasEpisode: true,
      episode: '',
      credit: 'written by',
      author: '',
      source: '',
      contact: '',
      draft: ''
    };
  };

  /* --- Beats --------------------------------------------------------------- */

  SW.BEAT_WIDTH = 210;
  SW.BEAT_HEIGHT = 150;
  SW.BEAT_MIN_WIDTH = 150;
  SW.BEAT_MIN_HEIGHT = 110;

  /* An act card is a title and a page goal and nothing else, so it is short —
     a heading bar, with the rest of its face there to take hold of. Wider than
     a beat, because the title on it is set big enough to read across a board
     and a name like ACT TWO — THE TURN still has to fit. */
  SW.ACT_WIDTH = 300;
  SW.ACT_HEIGHT = 48;
  SW.ACT_MIN_HEIGHT = 32;

  /* Colours for cards, in the order the swatch row shows them. What a colour
     means is the writer's own business — a plotline, a character's thread, the
     scenes that still need work. */
  SW.BEAT_COLOURS = [
    { id: 'yellow', label: 'Yellow' },
    { id: 'blue', label: 'Blue' },
    { id: 'green', label: 'Green' },
    { id: 'pink', label: 'Pink' },
    { id: 'purple', label: 'Purple' },
    { id: 'orange', label: 'Orange' },
    { id: 'grey', label: 'Grey' }
  ];

  SW.beatColour = function (colour) {
    return SW.BEAT_COLOURS.some(function (c) { return c.id === colour; }) ? colour : 'yellow';
  };

  /* Two kinds of card. A beat is a thing that happens; an act is the header
     over a run of them — one line and how many pages it should run to. Either
     can be turned into the other, so a beat that grows into an act's worth of
     story keeps its place on the board. */
  SW.beatKind = function (kind) {
    return kind === 'act' ? 'act' : 'beat';
  };

  /* Blank until a number is typed: no goal is a real answer. */
  SW.actPages = function (pages) {
    var n = parseInt(pages, 10);
    if (!isFinite(n) || n <= 0) return '';
    return Math.min(999, n);
  };

  /* A note hung on some words of a beat's body: which note, and where the
     words are. Marks that no longer point at anything the body still says are
     dropped, so a body rewritten around them cannot leave a highlight floating
     over the wrong sentence. */
  SW.sanitizeBeatMarks = function (raw, text) {
    if (!Array.isArray(raw)) return [];
    var length = typeof text === 'string' ? text.length : 0;
    var seen = {};
    var out = [];

    raw.forEach(function (mark) {
      if (!mark || typeof mark !== 'object') return;
      var note = typeof mark.note === 'string' ? mark.note : '';
      var from = Math.max(0, Math.round(mark.from));
      var to = Math.max(0, Math.round(mark.to));
      if (!note || seen[note] || !isFinite(from) || !isFinite(to)) return;
      if (to <= from || to > length) return;
      seen[note] = true;
      out.push({ note: note, from: from, to: to });
    });

    return out.sort(function (a, b) { return a.from - b.from; });
  };

  SW.newBeat = function (beat) {
    beat = beat || {};
    var kind = SW.beatKind(beat.kind);
    var wide = kind === 'act' ? SW.ACT_WIDTH : SW.BEAT_WIDTH;
    var tall = kind === 'act' ? SW.ACT_HEIGHT : SW.BEAT_HEIGHT;
    var least = kind === 'act' ? SW.ACT_MIN_HEIGHT : SW.BEAT_MIN_HEIGHT;
    return {
      id: beat.id || SW.uid('beat'),
      kind: kind,
      title: typeof beat.title === 'string' ? beat.title : '',
      text: typeof beat.text === 'string' ? beat.text : '',
      colour: SW.beatColour(beat.colour),
      pages: SW.actPages(beat.pages),
      /* Cards that have been grouped share this. A group travels as one: pick
         up any card in it and the rest come along. */
      group: typeof beat.group === 'string' ? beat.group : '',
      /* Which words of the body carry a note, and which note. */
      marks: SW.sanitizeBeatMarks(beat.marks, beat.text),
      x: typeof beat.x === 'number' ? beat.x : 40,
      y: typeof beat.y === 'number' ? beat.y : 40,
      w: typeof beat.w === 'number' ? Math.max(SW.BEAT_MIN_WIDTH, beat.w) : wide,
      h: typeof beat.h === 'number' ? Math.max(least, beat.h) : tall
    };
  };

  /* Lines drawn between beats: which follows which, or which belongs with
     which. They are the writer's own connections and carry no meaning for the
     script — a card can sit on as many lines as it likes. */
  SW.newBeatLink = function (from, to) {
    return { from: String(from), to: String(to) };
  };

  SW.sanitizeBeatLinks = function (raw, beats) {
    if (!Array.isArray(raw)) return [];
    var ids = {};
    (beats || []).forEach(function (beat) { ids[beat.id] = true; });

    var seen = {};
    var out = [];
    raw.forEach(function (link) {
      if (!link || typeof link !== 'object') return;
      var from = String(link.from || '');
      var to = String(link.to || '');
      if (!from || !to || from === to) return;
      if (!ids[from] || !ids[to]) return;                 /* card is gone */
      var key = from < to ? from + '|' + to : to + '|' + from;
      if (seen[key]) return;                              /* one line per pair */
      seen[key] = true;
      out.push(SW.newBeatLink(from, to));
    });
    return out;
  };

  SW.uid = function (prefix) {
    return (prefix || 'id') + '-' +
      Date.now().toString(36) + '-' +
      Math.random().toString(36).slice(2, 8);
  };

  /* --- Notepad -------------------------------------------------------------- */

  /* Categories for the brainstorming page. `shot` gets an extra shot-type
     field; the rest are plain notes. */
  SW.NOTE_CATEGORIES = [
    { id: 'general', label: 'General' },
    { id: 'idea', label: 'Idea' },
    { id: 'character', label: 'Character' },
    { id: 'scene', label: 'Scene' },
    { id: 'dialogue', label: 'Dialogue' },
    { id: 'song', label: 'Song' },
    { id: 'audio', label: 'Audio' },
    { id: 'shot', label: 'Shot' },
    { id: 'location', label: 'Location' },
    { id: 'theme', label: 'Theme' },
    { id: 'research', label: 'Research' },
    { id: 'todo', label: 'To do' }
  ];

  /* The colour each category is drawn in — the card's top edge on the notepad,
     the marker in the script's margin, and the wash over the line it marks.
     Kept here rather than in CSS because the script highlight is built from it
     at several opacities. */
  SW.NOTE_COLOUR = {
    general: '#4a6785',
    idea: '#d8a34a',
    character: '#6a5aa8',
    scene: '#3f7a52',
    dialogue: '#b8608f',
    song: '#a8582f',
    audio: '#57a84d',
    shot: '#d2691e',
    location: '#4a8f8a',
    theme: '#8a6f4a',
    research: '#6b7280',
    todo: '#b03a30'
  };

  SW.SHOT_TYPES = [
    'ESTABLISHING', 'WIDE', 'MEDIUM', 'MEDIUM CLOSE', 'CLOSE UP',
    'EXTREME CLOSE UP', 'TWO SHOT', 'OVER THE SHOULDER', 'POV', 'INSERT',
    'REACTION', 'TRACKING', 'DOLLY', 'CRANE', 'AERIAL / DRONE', 'HANDHELD',
    'STEADICAM', 'PAN', 'TILT', 'ZOOM', 'RACK FOCUS', 'MONTAGE', 'ONE-ER'
  ];

  /* The notepad is kept in pages, the way a notebook is: one page for the
     characters, one for the songs, one for what is still unsolved. A page is
     only a name and the notes filed under it — the categories cut across them,
     so a note is filed once and still found by what kind of thing it is. */
  SW.newNotePage = function (title) {
    return {
      id: SW.uid('npage'),
      title: typeof title === 'string' ? title : ''
    };
  };

  SW.defaultNotePages = function () {
    return [SW.newNotePage('Notes')];
  };

  SW.sanitizeNotePages = function (raw) {
    if (!Array.isArray(raw) || !raw.length) return SW.defaultNotePages();
    var pages = raw
      .filter(function (p) { return p && typeof p === 'object' && p.id; })
      .map(function (p) {
        return {
          id: String(p.id),
          title: typeof p.title === 'string' ? p.title : ''
        };
      });
    return pages.length ? pages : SW.defaultNotePages();
  };

  SW.notePageTitle = function (page, index) {
    var title = page && typeof page.title === 'string' ? page.title.trim() : '';
    return title || 'Section ' + ((index || 0) + 1);
  };

  /* Two names for the same part of the story. Written-out numbers are read as
     numbers, so a section called "ACT 3" answers to an act headed "ACT THREE",
     and the ordinary differences — case, spacing, a trailing colon — are worn
     away before the two are compared. */
  var NUMBER_WORDS = {
    one: '1', two: '2', three: '3', four: '4', five: '5', six: '6',
    seven: '7', eight: '8', nine: '9', ten: '10',
    first: '1', second: '2', third: '3', fourth: '4', fifth: '5',
    sixth: '6', seventh: '7', eighth: '8', ninth: '9', tenth: '10',
    i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6'
  };

  SW.sectionKey = function (name) {
    return String(name == null ? '' : name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .split(' ')
      .map(function (word) { return NUMBER_WORDS[word] || word; })
      .join(' ');
  };

  SW.sameSectionName = function (a, b) {
    var left = SW.sectionKey(a);
    return !!left && left === SW.sectionKey(b);
  };

  /* The act a line of the script is in: the nearest act heading at or above it.
     Nothing above it means the script hasn't been divided into acts yet, or the
     line is before the first one. */
  SW.actAt = function (elements, index) {
    for (var i = Math.min(index, (elements || []).length - 1); i >= 0; i--) {
      if (elements[i].type === 'new_act') {
        var text = (elements[i].text || '').replace(/\s+/g, ' ').trim();
        return text || null;
      }
      if (elements[i].type === 'end_of_act') return null;
    }
    return null;
  };

  SW.noteCategory = function (id) {
    for (var i = 0; i < SW.NOTE_CATEGORIES.length; i++) {
      if (SW.NOTE_CATEGORIES[i].id === id) return SW.NOTE_CATEGORIES[i];
    }
    return SW.NOTE_CATEGORIES[0];
  };

  /* What a picture is reduced to before it is kept: enough to read on a card
     and to look at full size, small enough that a notepad of them still fits in
     the browser's own storage. */
  SW.NOTE_IMAGE_EDGE = 900;
  SW.NOTE_IMAGE_QUALITY = 0.72;

  SW.NOTE_WIDTH = 250;
  SW.NOTE_HEIGHT = 170;
  SW.NOTE_MIN_WIDTH = 170;
  SW.NOTE_MIN_HEIGHT = 120;

  /* Notes carry their own place on the board, so they can be grouped by hand —
     everything about one character in one corner, the shots in another. A note
     from an older file has no place yet; the board lays those out on a grid the
     first time it shows them. */
  SW.newNote = function (note) {
    note = note || {};
    return {
      id: note.id || SW.uid('note'),
      title: typeof note.title === 'string' ? note.title : '',
      text: typeof note.text === 'string' ? note.text : '',
      category: SW.noteCategory(note.category).id,
      /* Which page of the notepad it is filed on. A note from a file written
         before there were pages has none, and lands on the first. */
      page: typeof note.page === 'string' ? note.page : '',
      /* A picture pinned to the note, held in the file itself as a data URL so
         a script is still one thing you can move about. Anything that isn't a
         picture is dropped rather than carried. */
      image: typeof note.image === 'string' && /^data:image\//.test(note.image)
        ? note.image : '',
      shot: typeof note.shot === 'string' ? note.shot : '',
      pinned: !!note.pinned,
      x: typeof note.x === 'number' ? Math.max(0, note.x) : null,
      y: typeof note.y === 'number' ? Math.max(0, note.y) : null,
      w: typeof note.w === 'number' ? Math.max(SW.NOTE_MIN_WIDTH, note.w) : SW.NOTE_WIDTH,
      h: typeof note.h === 'number' ? Math.max(SW.NOTE_MIN_HEIGHT, note.h) : SW.NOTE_HEIGHT,
      createdAt: typeof note.createdAt === 'number' ? note.createdAt : Date.now(),
      updatedAt: typeof note.updatedAt === 'number' ? note.updatedAt : Date.now()
    };
  };

  /* --- The pitch ------------------------------------------------------------ */

  /* What the script is sold with. Every section is written out once here and a
     template is only an ordering of them, so changing template keeps every word
     already written — what changes is the running order and what is asked for.

     `prompts` are the questions a producer asks in the room. They sit under the
     heading while a section is empty and fade once it has been answered. */
  SW.PITCH_SECTIONS = [
    {
      id: 'hook',
      label: 'The Hook',
      hint: 'The first fifteen seconds, out loud.',
      placeholder: 'A line or two.',
      prompts: [
        'What is the one idea they will repeat to somebody else?',
        'Can you open on a question rather than an explanation?',
        'Say it before you say the title.'
      ]
    },
    {
      id: 'logline',
      label: 'Logline',
      hint: 'The whole thing in one sentence.',
      placeholder: 'One sentence.',
      prompts: [
        'Who wants what, and what is in the way?',
        'What happens to them if they fail?',
        'Thirty words, present tense, no names they do not need yet.'
      ]
    },
    {
      id: 'genre',
      label: 'Genre & Format',
      hint: 'Which shelf it sits on.',
      placeholder: 'Genre, length, format.',
      prompts: [
        'Which genre would a distributor file it under?',
        'Feature or series, and how long does it run?',
        'Is it one thing, or two things crossed?'
      ]
    },
    {
      id: 'comparables',
      label: 'Comparables',
      hint: 'Two things they have already seen.',
      placeholder: '“___ meets ___.”',
      prompts: [
        'Name titles that made money, and made it recently.',
        'What does yours do that neither of them did?',
        'Never compare yourself to something that lost money.'
      ]
    },
    {
      id: 'premise',
      label: 'Premise',
      hint: 'The set-up, in a paragraph.',
      placeholder: 'A paragraph.',
      prompts: [
        'What is the world like before the story starts?',
        'What happens around page ten that changes it?',
        'What question does the audience carry on from there?'
      ]
    },
    {
      id: 'synopsis',
      label: 'Synopsis',
      hint: 'Beginning, middle and end — including the end.',
      placeholder: 'Three or four paragraphs.',
      prompts: [
        'Whose story is it, and where does it leave them?',
        'Stay on the spine: the three or four turns that matter.',
        'Tell them the ending. A buyer left guessing passes.'
      ]
    },
    {
      id: 'world',
      label: 'The World',
      hint: 'Where this happens, and what the rules are.',
      placeholder: 'A paragraph.',
      prompts: [
        'Where and when, and how did it come to be that way?',
        'What can happen here that could not happen anywhere else?',
        'What have we not seen on screen before?'
      ]
    },
    {
      id: 'characters',
      label: 'Characters',
      hint: 'Three or four of them, a line each.',
      placeholder: 'NAME — who they are, and what they want.',
      prompts: [
        'What does each of them want, and what do they actually need?',
        'Which part would a name actor read twice?',
        'Who stands in the way — and why are they right?'
      ]
    },
    {
      id: 'theme',
      label: 'Theme',
      hint: 'What it is about underneath what happens.',
      placeholder: 'A line or two.',
      prompts: [
        'What does the story argue?',
        'What does the hero believe at the start that they cannot believe by the end?',
        'Say it without naming a single plot point.'
      ]
    },
    {
      id: 'tone',
      label: 'Tone & Style',
      hint: 'What it feels like to watch.',
      placeholder: 'A paragraph.',
      prompts: [
        'Funny, cold, loud, patient — which, and how much?',
        'Whose camera does it recall?',
        'What are the colours, the pace, the music?'
      ]
    },
    {
      id: 'season',
      label: 'Season One & Beyond',
      hint: 'Where a series goes after the pilot.',
      placeholder: 'A paragraph on season one, then where it goes.',
      prompts: [
        'What is the arc of season one, in three lines?',
        'What is the engine that makes a new episode every week?',
        'What does season three look like — and how does the show end?'
      ]
    },
    {
      id: 'episodes',
      label: 'Episodes',
      hint: 'The shape of the run.',
      placeholder: 'How many, how long, and what happens early.',
      prompts: [
        'How many episodes, and how long is each one?',
        'What happens in episodes two and three?',
        'Serialised, episodic, or both at once?'
      ]
    },
    {
      id: 'whynow',
      label: 'Why Now',
      hint: 'Why this year and not any other.',
      placeholder: 'A paragraph.',
      prompts: [
        'What conversation does it walk into?',
        'What has changed that makes it possible, or urgent?',
        'Why has nobody made it already?'
      ]
    },
    {
      id: 'whyme',
      label: 'Why Me',
      hint: 'Why you are the one to write it.',
      placeholder: 'A paragraph.',
      prompts: [
        'What is your own connection to this material?',
        'What have you written that shows you can carry it?',
        'What access, research or life does nobody else have?'
      ]
    },
    {
      id: 'audience',
      label: 'Audience',
      hint: 'Who buys the ticket.',
      placeholder: 'A line or two.',
      prompts: [
        'Who is it for, precisely — not “everyone”?',
        'Where do they watch: cinema, streamer, network?',
        'What did the comparables earn, and who watched them?'
      ]
    },
    {
      id: 'package',
      label: 'The Package',
      hint: 'What is attached already.',
      placeholder: 'A line or two.',
      prompts: [
        'Who is producing, if anyone?',
        'Any cast, director or financier interest, however soft?',
        'What state is the script in — draft, polish, ready to shoot?'
      ]
    },
    {
      id: 'production',
      label: 'Production',
      hint: 'What it costs, and where it shoots.',
      placeholder: 'A line or two.',
      prompts: [
        'Which budget bracket, honestly?',
        'How many locations, how many night shoots, how much of it on water?',
        'What is the version of this that costs half as much?'
      ]
    },
    {
      id: 'ask',
      label: 'The Ask',
      hint: 'What you want them to do next.',
      placeholder: 'One sentence.',
      prompts: [
        'A read, an option, an introduction, money?',
        'Is there a deadline, or a reason to move now?',
        'Say it plainly at the end rather than hoping they offer.'
      ]
    },
    {
      id: 'contact',
      label: 'Contact',
      hint: 'How they reach you tomorrow.',
      placeholder: 'Name, email, phone.',
      prompts: [
        'Agent or manager, if you have one.',
        'Registration or copyright, if you want it stated.',
        'Check the address you are giving them still works.'
      ]
    }
  ];

  /* A template is an order of sections and nothing more. The one-pager is the
     leave-behind; the room pitch is what is said out loud, in the order it is
     said, and carries no contact details because you are standing there. */
  SW.PITCH_TEMPLATES = [
    {
      id: 'feature',
      label: 'Feature',
      hint: 'The full document for a feature film.',
      sections: ['logline', 'genre', 'comparables', 'premise', 'synopsis', 'characters',
        'theme', 'tone', 'whynow', 'whyme', 'package', 'production', 'ask', 'contact']
    },
    {
      id: 'series',
      label: 'TV Series',
      hint: 'For television: the show, not only the pilot.',
      sections: ['logline', 'genre', 'comparables', 'premise', 'world', 'characters',
        'season', 'episodes', 'theme', 'tone', 'whynow', 'whyme', 'package', 'ask', 'contact']
    },
    {
      id: 'onepager',
      label: 'One-Pager',
      hint: 'One page they can put in a bag and take away.',
      sections: ['logline', 'genre', 'comparables', 'synopsis', 'characters', 'whyme', 'contact']
    },
    {
      id: 'room',
      label: 'In the Room',
      hint: 'What you say out loud, in the order you say it.',
      sections: ['hook', 'logline', 'comparables', 'premise', 'synopsis', 'characters',
        'tone', 'whynow', 'whyme', 'ask']
    }
  ];

  SW.pitchSection = function (id) {
    for (var i = 0; i < SW.PITCH_SECTIONS.length; i++) {
      if (SW.PITCH_SECTIONS[i].id === id) return SW.PITCH_SECTIONS[i];
    }
    return null;
  };

  SW.pitchTemplate = function (id) {
    for (var i = 0; i < SW.PITCH_TEMPLATES.length; i++) {
      if (SW.PITCH_TEMPLATES[i].id === id) return SW.PITCH_TEMPLATES[i];
    }
    return SW.PITCH_TEMPLATES[0];
  };

  /* Every section is kept, not only the ones this template asks for, so
     switching template and switching back loses nothing. */
  SW.newPitch = function (pitch) {
    pitch = pitch || {};
    var fields = {};
    var written = pitch.fields && typeof pitch.fields === 'object' ? pitch.fields : {};
    SW.PITCH_SECTIONS.forEach(function (section) {
      fields[section.id] = typeof written[section.id] === 'string' ? written[section.id] : '';
    });
    return {
      template: SW.pitchTemplate(pitch.template).id,
      fields: fields
    };
  };

  /* Counted over the sections this template asks for — what is still blank in
     a section the template leaves out is not work outstanding. */
  SW.pitchStats = function (pitch) {
    var clean = SW.newPitch(pitch);
    var sections = SW.pitchTemplate(clean.template).sections;
    var answered = 0;
    var words = 0;

    sections.forEach(function (id) {
      var text = (clean.fields[id] || '').trim();
      if (!text) return;
      answered++;
      words += text.split(/\s+/).length;
    });

    return { answered: answered, total: sections.length, words: words };
  };

  /* What the script can answer for itself — the characters, the shape of the
     story, where it happens and what it would take to shoot — is read out of
     the screenplay in pitchread.js, which defines SW.pitchFromScript. */

  SW.newDoc = function () {
    return {
      version: 7,
      id: SW.uid('proj'),
      title: '',
      author: '',
      /* The colour of the script's dot in the library. Left out until the
         writer chooses one, and then it is their choice rather than the hash
         of the id the library falls back on. */
      hue: null,
      titlePage: SW.newTitlePage(),
      /* Bottom (CONTINUED) and top CONTINUED: over a page break. A production
         draft wants them; a spec script is usually cleaner without. */
      continueds: true,
      beats: [],
      beatLinks: [],
      notes: [],
      notePages: SW.defaultNotePages(),
      lanes: SW.defaultLanes(),
      pitch: SW.newPitch(),
      elements: [SW.newElement('scene_heading', '')],
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
  };

  /* Lines a printing element takes at 10 characters per inch, by column width. */
  SW.estimateLines = function (el) {
    if (!SW.prints(el.type)) return 0;
    var text = (el.text || '').trim();
    var perLine = el.type === 'dialogue' ? 35
      : el.type === 'parenthetical' ? 20
      : el.type === 'character' ? 38
      : 60;
    return Math.max(1, Math.ceil(text.length / perLine)) + 1;
  };

  /* Page number per element without a laid-out document. Used by the outline
     and the dashboard; the script view measures the real thing instead. */
  SW.estimatePageOf = function (elements) {
    var LINES_PER_PAGE = 55;
    var used = 0;
    var page = 1;
    return (elements || []).map(function (el) {
      var lines = SW.estimateLines(el);
      if (used + lines > LINES_PER_PAGE && lines > 0) {
        page++;
        used = lines;
      } else {
        used += lines;
      }
      return page;
    });
  };

  /* Counts shown on the dashboard cards. Pages are approximated from line
     counts here rather than measured, because the dashboard has no laid-out
     document to measure. */
  SW.docStats = function (doc) {
    var words = 0;
    var scenes = 0;
    var lines = 0;

    (doc.elements || []).forEach(function (el) {
      if (!SW.prints(el.type)) return;
      if (el.type === 'scene_heading') scenes++;
      var text = (el.text || '').trim();
      if (text) words += text.split(/\s+/).length;

      /* Characters per line at 10 per inch, by element width. */
      var perLine = el.type === 'dialogue' ? 35
        : el.type === 'parenthetical' ? 20
        : el.type === 'character' ? 38
        : 60;
      lines += Math.max(1, Math.ceil(text.length / perLine)) + 1;
    });

    return {
      words: words,
      scenes: scenes,
      beats: (doc.beats || []).length,
      pages: Math.max(1, Math.round(lines / 55))
    };
  };

  /* Accepts anything vaguely doc-shaped and returns a clean document. */
  SW.sanitizeDoc = function (raw) {
    var doc = SW.newDoc();
    if (!raw || typeof raw !== 'object') return doc;

    if (typeof raw.id === 'string' && raw.id) doc.id = raw.id;
    if (typeof raw.createdAt === 'number') doc.createdAt = raw.createdAt;
    if (typeof raw.updatedAt === 'number') doc.updatedAt = raw.updatedAt;
    doc.title = typeof raw.title === 'string' ? raw.title : '';
    doc.author = typeof raw.author === 'string' ? raw.author : '';
    doc.hue = typeof raw.hue === 'number' ? raw.hue : null;

    if (Array.isArray(raw.beats)) {
      doc.beats = raw.beats
        .filter(function (b) { return b && typeof b === 'object'; })
        .map(SW.newBeat);
    }
    doc.beatLinks = SW.sanitizeBeatLinks(raw.beatLinks, doc.beats);

    doc.notePages = SW.sanitizeNotePages(raw.notePages);

    if (Array.isArray(raw.notes)) {
      var pageIds = {};
      doc.notePages.forEach(function (page) { pageIds[page.id] = true; });

      doc.notes = raw.notes
        .filter(function (n) { return n && typeof n === 'object'; })
        .map(SW.newNote)
        /* A note filed on a page that is no longer there goes back to the
           first one rather than disappearing with it. */
        .map(function (note) {
          if (!pageIds[note.page]) note.page = doc.notePages[0].id;
          return note;
        });
    }

    var tp = raw.titlePage;
    if (tp && typeof tp === 'object') {
      doc.titlePage.show = !!tp.show;
      /* Absent in files written before the episode line existed, and those
         scripts should get the line. */
      doc.titlePage.hasEpisode = tp.hasEpisode !== false;
      SW.TITLE_FIELDS.forEach(function (field) {
        if (typeof tp[field] === 'string') doc.titlePage[field] = tp[field];
      });
    }
    /* Older files carried title and author on the document only. */
    if (!doc.titlePage.title) doc.titlePage.title = doc.title;
    if (!doc.titlePage.author) doc.titlePage.author = doc.author;

    doc.continueds = raw.continueds !== false;
    doc.lanes = SW.sanitizeLanes(raw.lanes);
    doc.pitch = SW.newPitch(raw.pitch);

    var laneIds = {};
    doc.lanes.forEach(function (lane) { laneIds[lane.id] = true; });

    var list = Array.isArray(raw.elements) ? raw.elements : [];
    var clean = [];
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (!el || typeof el !== 'object') continue;
      var next = SW.newElement(el.type, typeof el.text === 'string' ? el.text : '');
      /* A line can be marked with a note from the notepad, either along the
         whole line or across a few of its words. Keep the link only while the
         note it points at is still there, and the words only while they are
         still a stretch of the line they were pinned to. */
      if (typeof el.note === 'string' && el.note) {
        for (var n = 0; n < doc.notes.length; n++) {
          if (doc.notes[n].id === el.note) { next.note = el.note; break; }
        }
      }
      if (next.note && typeof el.noteFrom === 'number' && typeof el.noteTo === 'number' &&
          isFinite(el.noteFrom) && isFinite(el.noteTo) &&
          el.noteFrom >= 0 && el.noteTo > el.noteFrom && el.noteTo <= next.text.length) {
        next.noteFrom = el.noteFrom;
        next.noteTo = el.noteTo;
      }
      /* Carry the timeline placement over, dropping references to lanes that
         are no longer there. */
      if (SW.isBlock(next.type)) {
        if (typeof el.lane === 'string' && laneIds[el.lane]) next.lane = el.lane;
        if (typeof el.start === 'number' && isFinite(el.start)) next.start = Math.max(0, el.start);
        if (typeof el.pages === 'number' && isFinite(el.pages)) {
          next.pages = Math.max(SW.PLAN_MIN_PAGES, el.pages);
        }
      }
      clean.push(next);
    }
    if (clean.length) doc.elements = clean;
    return doc;
  };

  SW.docTitleOrDefault = function (doc) {
    var t = (doc && doc.title || '').trim();
    return t || 'Untitled';
  };

  /* Filename-safe slug for exports. */
  SW.slugify = function (name) {
    var s = (name || '').trim().toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return s || 'untitled';
  };
})(window);
