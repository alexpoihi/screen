/* smarttype.js — the small prompt list that appears while you type the parts of
   a line that repeat: the INT./EXT. of a scene heading, then the location, then
   the time of day; character cues; transitions.

   Suggestions come from the script itself wherever possible, so the second time
   you write a location it is already on offer. Arrow keys move, Enter or Tab
   accepts, Escape dismisses — and if nothing matches, the list stays out of the
   way. */
(function (global) {
  'use strict';

  var SW = global.SW;
  var ST = SW.smartType = {};

  var SCENE_PREFIXES = [
    { label: 'INT', insert: 'INT.' },
    { label: 'EXT', insert: 'EXT.' },
    { label: 'I/E', insert: 'I/E.' },
    { label: 'INT/EXT', insert: 'INT./EXT.' },
    { label: 'EST', insert: 'EST.' }
  ];

  var TIMES = [
    'DAY', 'NIGHT', 'MORNING', 'AFTERNOON', 'EVENING', 'DUSK', 'DAWN',
    'CONTINUOUS', 'LATER', 'MOMENTS LATER', 'SAME', 'SUNSET', 'SUNRISE'
  ];

  var TRANSITIONS = [
    'CUT TO:', 'DISSOLVE TO:', 'SMASH CUT TO:', 'MATCH CUT TO:',
    'HARD CUT TO:', 'FADE TO:', 'FADE OUT.', 'FADE TO BLACK.'
  ];

  /* A completed scene-heading prefix, so we know we are past that stage. */
  var PREFIX_DONE = /^\s*(INT\.\/EXT\.|EXT\.\/INT\.|INT\/EXT\.|I\/E\.|INT\.|EXT\.|EST\.)\s*/i;

  var panel = null;
  var listNode = null;
  var editor = null;
  var root = null;
  var open = false;
  var items = [];
  var active = 0;
  var context = null;
  var enabled = true;
  var openedAt = -1;   /* the element the open list belongs to */

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* --- Where we are in the line ---------------------------------------------- */

  function sceneContext(head) {
    /* Time of day: after the last " - " separator. */
    var dash = head.lastIndexOf(' - ');
    if (dash !== -1) {
      return { stage: 'time', query: head.slice(dash + 3), keep: head.slice(0, dash + 3) };
    }

    var prefix = PREFIX_DONE.exec(head);
    if (prefix) {
      return { stage: 'location', query: head.slice(prefix[0].length), keep: prefix[0] };
    }
    return { stage: 'prefix', query: head, keep: '' };
  }

  /* Locations already used in this script, most recent first. */
  function knownLocations(elements) {
    var seen = {};
    var out = [];
    for (var i = elements.length - 1; i >= 0; i--) {
      if (elements[i].type !== 'scene_heading') continue;
      var text = (elements[i].text || '').trim();
      var prefix = PREFIX_DONE.exec(text);
      if (!prefix) continue;
      var rest = text.slice(prefix[0].length);
      var dash = rest.lastIndexOf(' - ');
      var place = (dash === -1 ? rest : rest.slice(0, dash)).trim();
      if (!place || seen[place]) continue;
      seen[place] = true;
      out.push(place);
    }
    return out;
  }

  /* A scene is where a conversation lives, so it is where the next speaker is
     looked for. */
  var SCENE_BREAKS = {
    scene_heading: true, new_act: true, sequence: true, end_of_act: true
  };

  /* Drop extensions like (V.O.) so the name itself is the suggestion. */
  function cueName(el) {
    return (el.text || '').replace(/\(.*$/, '').trim();
  }

  /* Who is likely to speak next, likeliest first.

     Dialogue alternates. The person who just spoke is the least likely to be
     the next cue — speaking twice running is the exception, and one the script
     marks (CONT'D) — so they go to the very back. Ahead of them come the others
     already talking in this scene, most recently heard first, and then everyone
     else in the script. In a two-hander that puts the other person at the top
     of the list, which is what the scene is actually doing. */
  function knownCharacters(elements, at) {
    if (typeof at !== 'number' || at < 0) at = elements.length;

    var seen = {};
    var inScene = [];
    var justSpoke = null;
    var i, name;

    for (i = at - 1; i >= 0; i--) {
      if (SCENE_BREAKS[elements[i].type]) break;
      if (elements[i].type !== 'character') continue;
      name = cueName(elements[i]);
      if (!name || seen[name]) continue;
      seen[name] = true;
      if (!justSpoke) justSpoke = name;
      else inScene.push(name);
    }

    var rest = [];
    for (i = elements.length - 1; i >= 0; i--) {
      if (elements[i].type !== 'character') continue;
      name = cueName(elements[i]);
      if (!name || seen[name]) continue;
      seen[name] = true;
      rest.push(name);
    }

    var out = inScene.concat(rest);
    if (justSpoke) out.push(justSpoke);
    return out;
  }

  function knownTimes(elements) {
    var seen = {};
    var out = [];
    elements.forEach(function (el) {
      if (el.type !== 'scene_heading') return;
      var dash = (el.text || '').lastIndexOf(' - ');
      if (dash === -1) return;
      var time = el.text.slice(dash + 3).trim();
      if (time && !seen[time] && TIMES.indexOf(time) === -1) {
        seen[time] = true;
        out.push(time);
      }
    });
    return out.concat(TIMES);
  }

  function matches(candidates, query) {
    var q = (query || '').trim().toUpperCase();
    if (!q) return candidates.slice(0, 12);
    var starts = [];
    var contains = [];
    candidates.forEach(function (candidate) {
      var value = (candidate.label || candidate).toUpperCase();
      var plain = value.replace(/[^A-Z0-9]/g, '');
      var qplain = q.replace(/[^A-Z0-9]/g, '');
      if (value.indexOf(q) === 0 || (qplain && plain.indexOf(qplain) === 0)) starts.push(candidate);
      else if (value.indexOf(q) > 0) contains.push(candidate);
    });
    return starts.concat(contains).slice(0, 12);
  }

  /* --- Deciding what to offer -------------------------------------------------- */

  function compute() {
    if (!enabled) return null;

    var type = editor.currentType();
    if (!type) return null;

    var text = editor.currentText();
    var offset = editor.caretOffset();
    var head = text.slice(0, offset);
    var tail = text.slice(offset);
    var elements = editor.getElements();

    if (type === 'scene_heading') {
      var scene = sceneContext(head);

      if (scene.stage === 'prefix') {
        var list = matches(SCENE_PREFIXES, scene.query);
        if (!list.length) return null;
        return {
          stage: 'prefix', tail: tail, keep: '',
          items: list.map(function (p) {
            return { label: p.label, insert: p.insert + ' ', hint: 'Scene' };
          })
        };
      }

      if (scene.stage === 'location') {
        var places = matches(knownLocations(elements), scene.query);
        if (!places.length) return null;
        return {
          stage: 'location', tail: tail, keep: scene.keep,
          items: places.map(function (place) {
            return { label: place, insert: place + ' - ', hint: 'Location' };
          })
        };
      }

      var times = matches(knownTimes(elements), scene.query);
      if (!times.length) return null;
      return {
        stage: 'time', tail: tail, keep: scene.keep,
        items: times.map(function (time) {
          return { label: time, insert: time, hint: 'Time' };
        })
      };
    }

    if (type === 'character') {
      /* Only while starting the cue, not once an extension is being typed. */
      if (head.indexOf('(') !== -1) return null;
      var names = matches(knownCharacters(elements, editor.currentIndex()), head);
      if (!names.length) return null;
      return {
        stage: 'character', tail: tail, keep: '',
        items: names.map(function (name) {
          return { label: name, insert: name, hint: 'Character' };
        })
      };
    }

    if (type === 'transition') {
      var transitions = matches(TRANSITIONS, head);
      if (!transitions.length) return null;
      return {
        stage: 'transition', tail: tail, keep: '',
        items: transitions.map(function (value) {
          return { label: value, insert: value, hint: 'Transition' };
        })
      };
    }

    return null;
  }

  /* --- The popup ---------------------------------------------------------------- */

  function show(next) {
    context = next;
    items = next.items;
    if (active >= items.length) active = 0;

    listNode.innerHTML = items.map(function (item, i) {
      return '<li data-i="' + i + '"' + (i === active ? ' class="is-active"' : '') + '>' +
        '<span class="st-label">' + escapeHtml(item.label) + '</span>' +
        '</li>';
    }).join('');

    panel.hidden = false;
    open = true;
    openedAt = editor.currentIndex();
    position();
  }

  function position() {
    var rect = editor.caretRect();
    if (!rect) return;

    var width = panel.offsetWidth || 200;
    var height = panel.offsetHeight || 120;

    var left = Math.min(rect.left, global.innerWidth - width - 12);

    /* Below the caret by preference, above it when that would not fit, and
       clamped either way so the list is never cut off by the window edge. */
    var top = rect.bottom + 6;
    if (top + height > global.innerHeight - 12) top = rect.top - height - 6;
    top = Math.min(top, global.innerHeight - height - 8);

    panel.style.left = Math.max(8, left) + 'px';
    panel.style.top = Math.max(8, top) + 'px';
  }

  function hide() {
    if (!open) return;
    open = false;
    panel.hidden = true;
    context = null;
    items = [];
    active = 0;
    openedAt = -1;
  }

  ST.hide = hide;
  ST.isOpen = function () { return open; };

  /* The caret has moved. Typing keeps the list in step through refresh(); this
     is for everything else — clicking onto another line, the arrow keys, a jump
     from the navigator — where the list would otherwise sit there offering
     suggestions for a line the caret has left. */
  ST.onCaret = function () {
    if (open && editor.currentIndex() !== openedAt) hide();
  };

  ST.setEnabled = function (value) {
    enabled = !!value;
    if (!enabled) hide();
  };

  /* Recomputes after every keystroke and caret move. */
  ST.refresh = function () {
    var next = compute();
    if (!next) { hide(); return; }
    show(next);
  };

  function accept(index) {
    if (!context || !items[index]) return;
    var item = items[index];
    var stage = context.stage;
    var head = context.keep + item.insert;
    editor.replaceCurrent(head + context.tail, head.length);
    hide();

    /* A cue taken from the list is a cue settled, and what follows a cue is
       what they say — so the caret goes straight down to the speech rather
       than leaving it on a name that is already finished. */
    if (stage === 'character') {
      editor.openSpeech();
      return;
    }

    /* A prefix leads into the location, and a location into the time of day.
       The last stage of a line is done — reopening it would only offer back
       what was just chosen. */
    if (stage === 'prefix' || stage === 'location') {
      global.setTimeout(ST.refresh, 0);
    }
  }

  function move(delta) {
    if (!items.length) return;
    active = (active + delta + items.length) % items.length;
    Array.prototype.forEach.call(listNode.children, function (node, i) {
      node.classList.toggle('is-active', i === active);
    });
    var node = listNode.children[active];
    if (node) node.scrollIntoView({ block: 'nearest' });
  }

  function onKeyDown(e) {
    if (!open) return;

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault(); e.stopPropagation(); move(1); break;
      case 'ArrowUp':
        e.preventDefault(); e.stopPropagation(); move(-1); break;
      /* Enter is how a suggestion is taken. */
      case 'Enter':
        e.preventDefault(); e.stopPropagation(); accept(active); break;

      /* Tab is the editor's own key — it walks the line on to the next element,
         and back again with Shift — so the list stands aside for it either way.
         Taking the suggestion here would write a name into a cue that is on its
         way to being something else, and leave it behind in whatever the line
         turned into. Tabbing through the elements leaves the line as it was. */
      case 'Tab':
        hide();
        return;
      case 'Escape':
        e.preventDefault(); e.stopPropagation(); hide(); break;
      default:
        break;
    }
  }

  /* A press anywhere but on the list itself puts the list away — whether that
     is elsewhere in the script, on the toolbar, or on another pane. Capture
     phase, so it lands before whatever was clicked does its own work. */
  function onPointerDown(e) {
    if (!open) return;
    if (panel.contains(e.target)) return;
    hide();
  }

  ST.init = function (options) {
    panel = options.panel;
    listNode = options.list;
    editor = options.editor;
    root = options.root;

    /* Capture phase, so the arrow keys and Enter reach the list before the
       editor treats them as navigation or a new element. */
    root.addEventListener('keydown', onKeyDown, true);

    document.addEventListener('mousedown', onPointerDown, true);
    document.addEventListener('touchstart', onPointerDown, true);

    /* And when the script loses the caret altogether — a click into the title
       page or a toolbar box, or Tab out of the editor. */
    root.addEventListener('focusout', function () {
      global.setTimeout(function () {
        if (!open) return;
        var focused = document.activeElement;
        if (focused && root.contains(focused)) return;
        hide();
      }, 0);
    });

    listNode.addEventListener('mousedown', function (e) {
      var item = e.target.closest ? e.target.closest('li[data-i]') : null;
      if (!item) return;
      e.preventDefault();
      accept(parseInt(item.getAttribute('data-i'), 10));
    });

    global.addEventListener('resize', function () { if (open) position(); });
    global.addEventListener('blur', hide);

    /* Scrolling the page under the list would leave it stranded; it follows the
       caret instead. Capture phase reaches the scrolling pane, whose own scroll
       event does not bubble to the window. */
    document.addEventListener('scroll', function () { if (open) position(); }, true);
  };
})(window);
