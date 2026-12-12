/* editor.js — editing behaviour layered over a contenteditable container whose
   direct children are one <div class="el" data-type="..."> per screenplay
   element. The DOM is the working copy; getElements()/setElements() convert to
   and from the plain data model in model.js. */
(function (global) {
  'use strict';

  var SW = global.SW;

  var E = SW.editor = {};

  var root = null;
  var onChange = function () {};
  var onCaret = function () {};
  var history = [];
  var future = [];
  var historyTimer = null;
  var suspendHistory = false;

  /* --- Small DOM helpers --------------------------------------------------- */

  function elText(el) {
    return (el.textContent || '').replace(/[\r\n]/g, '');
  }

  function setElText(el, text) {
    var pinned = markedPhrase(el);
    el.textContent = text;
    if (pinned) remark(el, pinned);
    markEmpty(el);
  }

  function markEmpty(el) {
    if (elText(el).length === 0) el.classList.add('is-empty');
    else el.classList.remove('is-empty');
  }

  function makeEl(type, text, plan) {
    var div = document.createElement('div');
    div.className = 'el';
    div.setAttribute('data-type', SW.isType(type) ? type : 'action');
    div.setAttribute('data-placeholder', SW.PLACEHOLDER[type] || '');
    div.textContent = text || '';
    /* The outline timeline's placement rides along on the DOM node so editing
       the script does not throw it away. */
    if (plan) {
      if (plan.lane) div.setAttribute('data-lane', plan.lane);
      if (typeof plan.start === 'number') div.setAttribute('data-start', plan.start);
      if (typeof plan.pages === 'number') div.setAttribute('data-pages', plan.pages);
      /* A note from the notepad pinned to this line, or to a few of its words. */
      if (plan.note) {
        div.setAttribute('data-note', plan.note);
        mark(div, plan.noteFrom, plan.noteTo);
      }
    }
    markEmpty(div);
    return div;
  }

  /* --- Notes pinned to a few words ------------------------------------------
     A note is pinned either to a whole line or to a phrase inside it. The
     phrase is held as a <span class="sn-mark"> around those very characters,
     which means ordinary typing carries the mark along with the words: there
     are no offsets to keep in step while writing. Offsets are only worked out
     when the script is written to the file, and read back when it is opened.

     A line always keeps the note on itself as well, so a mark lost to a heavy
     edit costs the phrase, never the note. */

  function noteMark(el) {
    return el && el.querySelector ? el.querySelector('.sn-mark') : null;
  }

  /* The (node, offset) pair a character offset into the line falls on. */
  function pointAt(el, offset) {
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null, false);
    var node, seen = 0;
    while ((node = walker.nextNode())) {
      var len = node.nodeValue.length;
      if (seen + len >= offset) return { node: node, offset: offset - seen };
      seen += len;
    }
    return { node: null, offset: 0 };
  }

  function markStart(el, span) {
    var pre = document.createRange();
    pre.selectNodeContents(el);
    pre.setEndBefore(span);
    return pre.toString().replace(/[\r\n]/g, '').length;
  }

  function unmark(el) {
    var span;
    while ((span = noteMark(el))) {
      var parent = span.parentNode;
      while (span.firstChild) parent.insertBefore(span.firstChild, span);
      parent.removeChild(span);
    }
    el.normalize();
  }

  /* Wraps [from, to) of the line's text. Anything that doesn't describe a real
     stretch of it — no offsets at all, or offsets an edit has outrun — leaves
     the line unmarked, which shows the note against the whole line. */
  function mark(el, from, to) {
    unmark(el);
    if (typeof from !== 'number' || typeof to !== 'number') return false;

    var length = elText(el).length;
    from = Math.max(0, Math.min(length, Math.round(from)));
    to = Math.max(0, Math.min(length, Math.round(to)));
    if (to <= from) return false;

    var start = pointAt(el, from);
    var end = pointAt(el, to);
    if (!start.node || !end.node) return false;

    var range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);

    var span = document.createElement('span');
    span.className = 'sn-mark';
    try {
      range.surroundContents(span);
    } catch (e) {
      return false;          /* the range straddles something it can't wrap */
    }
    return true;
  }

  /* What a line's mark is, as words rather than offsets, so it can be found
     again after the text around it has been rewritten. */
  function markedPhrase(el) {
    var span = noteMark(el);
    if (!span) return null;
    var text = elText(span);
    return text ? { text: text, at: markStart(el, span) } : null;
  }

  /* Puts a mark back on the same words after the line has been retyped —
     preferring the nearest match at or after where it used to be. If the words
     are gone, so is the phrase, and the note falls back to the whole line. */
  function remark(el, pinned) {
    var text = elText(el);
    var at = text.indexOf(pinned.text, Math.max(0, pinned.at));
    if (at === -1) at = text.indexOf(pinned.text);
    if (at === -1) return false;
    return mark(el, at, at + pinned.text.length);
  }

  function elements() {
    return Array.prototype.filter.call(root.children, function (n) {
      return n.nodeType === 1 && n.classList.contains('el');
    });
  }

  function closestEl(node) {
    if (!node) return null;
    if (node.nodeType === 3) node = node.parentNode;
    if (!node || !node.closest || !root.contains(node)) return null;
    var el = node.closest('.el');
    return el && root.contains(el) ? el : null;
  }

  function currentEl() {
    var sel = global.getSelection();
    if (!sel || !sel.rangeCount) return null;
    return closestEl(sel.getRangeAt(0).startContainer);
  }

  E.currentEl = currentEl;

  /* --- Caret --------------------------------------------------------------- */

  function caretOffset(el) {
    var sel = global.getSelection();
    if (!sel || !sel.rangeCount) return 0;
    var range = sel.getRangeAt(0);
    if (!el.contains(range.startContainer)) return 0;
    var pre = range.cloneRange();
    pre.selectNodeContents(el);
    pre.setEnd(range.startContainer, range.startOffset);
    return pre.toString().replace(/[\r\n]/g, '').length;
  }

  function focusEl(el, offset) {
    if (!el) return;
    var length = elText(el).length;
    if (offset == null || offset > length) offset = length;
    if (offset < 0) offset = 0;

    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null, false);
    var node, seen = 0, target = null, targetOffset = 0;
    while ((node = walker.nextNode())) {
      var len = node.nodeValue.length;
      if (seen + len >= offset) {
        target = node;
        targetOffset = offset - seen;
        break;
      }
      seen += len;
    }

    var range = document.createRange();
    if (target) range.setStart(target, targetOffset);
    else range.selectNodeContents(el);
    range.collapse(true);

    var sel = global.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    reportCaret();
  }

  E.focusEl = focusEl;

  function caretRect() {
    var sel = global.getSelection();
    if (!sel || !sel.rangeCount) return null;
    var range = sel.getRangeAt(0).cloneRange();
    var rects = range.getClientRects();
    if (rects.length) return rects[0];
    /* A collapsed range at a block boundary reports no rects; probe with a
       zero-width span, then take it straight back out. */
    var probe = document.createElement('span');
    probe.textContent = '​';
    range.insertNode(probe);
    var rect = probe.getBoundingClientRect();
    var parent = probe.parentNode;
    parent.removeChild(probe);
    parent.normalize();
    return rect;
  }

  var lastCaretEl = null;

  function reportCaret() {
    var el = currentEl();
    /* Close the parentheses on a parenthetical the caret has just left. */
    if (lastCaretEl && lastCaretEl !== el && lastCaretEl.isConnected &&
        lastCaretEl.getAttribute('data-type') === 'parenthetical') {
      var text = elText(lastCaretEl);
      var tidied = unwrapParenthetical(text) ? wrapParenthetical(text) : '';
      if (tidied !== text) setElText(lastCaretEl, tidied);
    }
    lastCaretEl = el;
    onCaret(el ? el.getAttribute('data-type') : null);
  }

  /* --- Structure normalisation --------------------------------------------- */

  /* Browsers occasionally leave stray text nodes, <br>s or nested blocks behind
     (select-all + delete, drag and drop, odd pastes). Rebuild from the text we
     can recover and put the caret back. */
  function structureIsDirty() {
    if (!root.firstChild) return true;
    var children = root.childNodes;
    for (var i = 0; i < children.length; i++) {
      var n = children[i];
      if (n.nodeType !== 1 || !n.classList.contains('el') ||
          !SW.isType(n.getAttribute('data-type'))) {
        return true;
      }
      /* A line holds text, at most one <br> while it is empty, and the span
         marking the words a note is pinned to. Anything else is the browser's
         leftovers and the line is rebuilt from its text. */
      var inner = n.children;
      for (var j = 0; j < inner.length; j++) {
        var child = inner[j];
        if (child.tagName === 'SPAN' && child.classList.contains('sn-mark')) continue;
        if (child.tagName === 'BR' && inner.length === 1 && !elText(n).length) continue;
        return true;
      }
    }
    return false;
  }

  function normalize() {
    if (!structureIsDirty()) {
      var focusedEl = currentEl();
      if (focusedEl) markEmpty(focusedEl);
      return false;
    }

    /* Remember the caret as (element index, offset) before rebuilding. */
    var focused = currentEl();
    var all = elements();
    var caret = focused ? { index: all.indexOf(focused), offset: caretOffset(focused) } : null;

    var lines = [];
    var prevType = null;

    Array.prototype.forEach.call(root.childNodes, function (node) {
      if (node.nodeType === 3) {
        var text = node.nodeValue.replace(/[\r\n]/g, '');
        if (!text.trim()) return;
        prevType = SW.inferType(text, prevType);
        lines.push({ type: prevType, text: text });
        return;
      }
      if (node.nodeType !== 1) return;

      if (node.classList.contains('el') && SW.isType(node.getAttribute('data-type'))) {
        prevType = node.getAttribute('data-type');
        /* A rebuilt line keeps what was pinned to it: the note, and the words
           it was pinned to if they survived the mess being cleaned up. */
        lines.push({ type: prevType, text: elText(node), plan: planOf(node) });
        return;
      }

      /* Unknown block: split its text on line breaks and infer types. */
      var raw = (node.innerText || node.textContent || '').replace(/\r\n?/g, '\n');
      raw.split('\n').forEach(function (line) {
        if (!line.trim()) return;
        prevType = SW.inferType(line.trim(), prevType);
        lines.push({ type: prevType, text: line.trim() });
      });
    });

    if (!lines.length) lines.push({ type: 'action', text: '' });

    var frag = document.createDocumentFragment();
    lines.forEach(function (line) {
      frag.appendChild(makeEl(line.type, SW.normalizeText(line.type, line.text), line.plan));
    });
    root.innerHTML = '';
    root.appendChild(frag);

    var rebuilt = elements();
    if (caret) {
      var idx = Math.min(Math.max(caret.index, 0), rebuilt.length - 1);
      focusEl(rebuilt[idx], caret.offset);
    }
    return true;
  }

  /* --- Document <-> DOM ---------------------------------------------------- */

  /* Everything a line carries that isn't its text or its type: where the
     outline puts it, and what is pinned to it. */
  function planOf(el) {
    var plan = {};
    var lane = el.getAttribute('data-lane');
    var start = parseFloat(el.getAttribute('data-start'));
    var pages = parseFloat(el.getAttribute('data-pages'));
    var note = el.getAttribute('data-note');

    if (lane) plan.lane = lane;
    if (isFinite(start)) plan.start = start;
    if (isFinite(pages)) plan.pages = pages;

    if (note) {
      plan.note = note;
      /* Where the marked words sit is worked out from the mark itself, so the
         file is written from where they have ended up, not where they began. */
      var span = noteMark(el);
      if (span) {
        var from = markStart(el, span);
        var length = elText(span).length;
        if (length) {
          plan.noteFrom = from;
          plan.noteTo = from + length;
        }
      }
    }
    return plan;
  }

  E.getElements = function () {
    return elements().map(function (el) {
      var type = el.getAttribute('data-type');
      var out = { type: type, text: SW.normalizeText(type, elText(el)) };
      var plan = planOf(el);
      for (var key in plan) {
        if (Object.prototype.hasOwnProperty.call(plan, key)) out[key] = plan[key];
      }
      return out;
    });
  };

  /* Copies outline placement from a list produced by getElements() back onto
     the matching nodes. Index-for-index, so the order must not have changed. */
  E.applyPlan = function (list) {
    var all = elements();
    (list || []).forEach(function (item, i) {
      var el = all[i];
      if (!el) return;
      if (item.lane) el.setAttribute('data-lane', item.lane);
      else el.removeAttribute('data-lane');
      if (typeof item.start === 'number') el.setAttribute('data-start', item.start);
      else el.removeAttribute('data-start');
      if (typeof item.pages === 'number') el.setAttribute('data-pages', item.pages);
      else el.removeAttribute('data-pages');
      if (item.note) {
        el.setAttribute('data-note', item.note);
        mark(el, item.noteFrom, item.noteTo);
      } else {
        el.removeAttribute('data-note');
        unmark(el);
      }
    });
  };

  /* Pins a note from the notepad to a line, or to `range` — { from, to } in
     characters — of that line. A null id takes it off again. Returns the index
     it landed on, which is not always the one asked for: the caret may be past
     the end after a delete. */
  E.setNoteAt = function (index, noteId, range) {
    var all = elements();
    if (!all.length) return -1;
    var at = Math.max(0, Math.min(all.length - 1, index));
    var el = all[at];

    /* The caret is somewhere in this line and the marking moves its text
       nodes around underneath it, so it is put back where it was. */
    var caret = el.contains(document.activeElement) || currentEl() === el
      ? caretOffset(el) : -1;

    if (noteId) {
      el.setAttribute('data-note', noteId);
      mark(el, range && range.from, range && range.to);
    } else {
      el.removeAttribute('data-note');
      unmark(el);
    }

    if (caret >= 0) focusEl(el, caret);
    return at;
  };

  /* The words a note is pinned to, or the whole line if it is pinned to all of
     it — what the note is called when it hasn't been given a name. */
  E.noteText = function (id) {
    var el = root.querySelector('.el[data-note="' + id + '"]');
    if (!el) return '';
    return elText(noteMark(el) || el).replace(/\s+/g, ' ').trim();
  };

  /* What is selected inside one line, as character offsets into it. Null when
     the selection is empty or wanders outside the line. */
  E.selectionRange = function (el) {
    var sel = global.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
    var range = sel.getRangeAt(0);
    if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return null;

    var pre = range.cloneRange();
    pre.selectNodeContents(el);
    pre.setEnd(range.startContainer, range.startOffset);
    var from = pre.toString().replace(/[\r\n]/g, '').length;
    var to = from + range.toString().replace(/[\r\n]/g, '').length;
    return to > from ? { from: from, to: to } : null;
  };

  /* Where a given line sits in the element list — for anything that starts
     from a node rather than the caret, such as a right-click. */
  E.indexOfEl = function (node) {
    return elements().indexOf(node);
  };

  /* Every line carrying a note, with the node to lay the margin out against —
     the marked words where there are some, so the marker in the margin sits
     level with the phrase rather than with the top of the paragraph. */
  E.noteAnchors = function () {
    return elements().reduce(function (out, el, index) {
      var id = el.getAttribute('data-note');
      if (id) out.push({ id: id, index: index, node: noteMark(el) || el });
      return out;
    }, []);
  };

  /* Reorders the script to match the outline placement. Moves the existing
     nodes rather than rebuilding them, so the caret and undo history survive. */
  E.resequenceOutline = function (lanes) {
    var data = E.getElements();
    var blocks = SW.outlineBlocks(data);
    if (!blocks.length) return;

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

    var unchanged = ordered.every(function (block, i) { return block === blocks[i]; });
    if (unchanged) return;

    /* Gathering the nodes into a fragment would detach them all and drop the
       selection, so remember where the caret is and put it back afterwards. */
    var caretNode = currentEl();
    var caretAt = caretNode ? caretOffset(caretNode) : 0;
    var hadFocus = root.contains(document.activeElement) || document.activeElement === root;

    var all = elements();
    var frag = document.createDocumentFragment();
    for (var i = 0; i < blocks[0].index; i++) frag.appendChild(all[i]);
    ordered.forEach(function (block) {
      for (var j = block.index; j < block.end; j++) frag.appendChild(all[j]);
    });
    root.appendChild(frag);

    if (caretNode && caretNode.isConnected) {
      if (hadFocus) root.focus();
      focusEl(caretNode, caretAt);
    }
  };

  E.setElements = function (list) {
    var frag = document.createDocumentFragment();
    (list && list.length ? list : [SW.newElement('scene_heading', '')]).forEach(function (item) {
      frag.appendChild(makeEl(item.type, item.text, item));
    });
    root.innerHTML = '';
    root.appendChild(frag);
  };

  /* --- Types --------------------------------------------------------------- */

  function setType(el, type) {
    if (!el || !SW.isType(type)) return;
    el.setAttribute('data-type', type);
    el.setAttribute('data-placeholder', SW.PLACEHOLDER[type] || '');
    var text = elText(el);
    var normalized = SW.normalizeText(type, text);
    if (normalized !== text) {
      var offset = caretOffset(el);
      setElText(el, normalized);
      focusEl(el, offset);
    }
    markEmpty(el);
    reportCaret();
  }

  /* A parenthetical carries its own parentheses and the caret lives inside
     them, so the brackets are added on the way in and taken off on the way out.
     That keeps Tab-cycling past Parenthetical from leaving brackets behind. */
  function wrapParenthetical(text) {
    var t = (text || '').trim();
    if (!t || t === '(' || t === ')' || t === '()') return '()';
    if (t.charAt(0) !== '(') t = '(' + t;
    if (t.charAt(t.length - 1) !== ')') t = t + ')';
    return t;
  }

  function unwrapParenthetical(text) {
    var t = (text || '').trim();
    if (t.charAt(0) === '(') t = t.slice(1);
    if (t.charAt(t.length - 1) === ')') t = t.slice(0, -1);
    return t.trim();
  }

  /* True when the caret sits at the end of the parenthetical's content, i.e.
     everything after it is the closing paren we inserted. */
  function atParentheticalEnd(after) {
    return /^\)?\s*$/.test(after);
  }

  function applyTypeAt(el, type, offset) {
    var from = el.getAttribute('data-type');
    if (from === 'parenthetical' && type !== 'parenthetical') {
      setElText(el, unwrapParenthetical(elText(el)));
      offset = Math.max(0, Math.min(offset - 1, elText(el).length));
    } else if (type === 'parenthetical' && from !== 'parenthetical') {
      var wasEmpty = elText(el).length === 0;
      setElText(el, wrapParenthetical(elText(el)));
      offset = wasEmpty ? 1 : offset + 1;
    }
    setType(el, type);
    focusEl(el, offset);
  }

  /* Once a cue is settled, what comes next is what they say, so the caret goes
     there. If the speech is already written — the cue was only being renamed —
     it goes to the end of it rather than pushing a blank line in above it. */
  E.openSpeech = function () {
    var el = currentEl();
    if (!el) return;

    var after = el.nextElementSibling;
    var type = after && after.classList && after.classList.contains('el')
      ? after.getAttribute('data-type') : null;

    if (type === 'dialogue' || type === 'parenthetical') {
      focusEl(after, elText(after).length);
      return;
    }

    pushHistory();
    var next = makeEl('dialogue', '');
    el.parentNode.insertBefore(next, el.nextSibling);
    focusEl(next, 0);
    changed();
  };

  E.setCurrentType = function (type) {
    var el = currentEl() || elements()[0];
    if (!el) return;
    pushHistory();
    applyTypeAt(el, type, caretOffset(el));
    changed();
  };

  /* --- History (undo/redo) -------------------------------------------------- */

  function snapshot() {
    var el = currentEl();
    var all = elements();
    return {
      elements: E.getElements(),
      caret: el ? { index: all.indexOf(el), offset: caretOffset(el) } : null
    };
  }

  function restore(state) {
    suspendHistory = true;
    E.setElements(state.elements);
    if (state.caret) {
      var all = elements();
      var idx = Math.min(Math.max(state.caret.index, 0), all.length - 1);
      root.focus();
      focusEl(all[idx], state.caret.offset);
    }
    suspendHistory = false;
    baseline = snapshot();
  }

  /* History stores the state *before* each edit, so undo restores it directly.
     `baseline` is the state at the last undo point; a run of typing coalesces
     into a single entry and only closes the burst once the typing pauses. */
  var baseline = null;

  function commit(state) {
    if (suspendHistory || !state) return;
    var last = history[history.length - 1];
    if (last && JSON.stringify(last.elements) === JSON.stringify(state.elements)) return;
    history.push(state);
    if (history.length > 200) history.shift();
    future.length = 0;
  }

  function endBurst() {
    if (historyTimer) { clearTimeout(historyTimer); historyTimer = null; }
    baseline = snapshot();
  }

  /* Called by structural handlers immediately before they mutate. */
  function pushHistory() {
    if (suspendHistory) return;
    endBurst();          /* closes any run of typing; baseline is pre-change */
    commit(baseline);
  }

  /* Opens a typing burst. Fired from beforeinput where available and again at
     the top of input, because not every insertion path emits beforeinput. */
  function noteTypingStart() {
    if (suspendHistory) return;
    if (!historyTimer) commit(baseline);
    else clearTimeout(historyTimer);
    historyTimer = setTimeout(endBurst, 500);
  }

  E.undo = function () {
    endBurst();
    if (!history.length) return;
    future.push(snapshot());
    restore(history.pop());
    changed();
  };

  E.redo = function () {
    endBurst();
    if (!future.length) return;
    history.push(snapshot());
    restore(future.pop());
    changed();
  };

  E.resetHistory = function () {
    history.length = 0;
    future.length = 0;
    endBurst();
  };

  /* --- Change plumbing ------------------------------------------------------ */

  function changed() {
    reportCaret();
    /* Outside a run of typing, the document as it now stands is what the next
       undo should return to. */
    if (!historyTimer && !suspendHistory) baseline = snapshot();
    onChange();
  }

  /* --- Selection across elements -------------------------------------------- */

  /* A selection can span several elements; the browser will not merge the
     blocks the way we want, so do it ourselves. Returns true if it acted. */
  function deleteSelection() {
    var sel = global.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
    var range = sel.getRangeAt(0);
    if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return false;

    var startEl = closestEl(range.startContainer);
    var endEl = closestEl(range.endContainer);
    if (!startEl || !endEl) return false;
    if (startEl === endEl) return false;   /* the browser handles this correctly */

    var startPre = range.cloneRange();
    startPre.selectNodeContents(startEl);
    startPre.setEnd(range.startContainer, range.startOffset);
    var head = startPre.toString().replace(/[\r\n]/g, '');

    var endPost = range.cloneRange();
    endPost.selectNodeContents(endEl);
    endPost.setStart(range.endContainer, range.endOffset);
    var tail = endPost.toString().replace(/[\r\n]/g, '');

    var node = startEl.nextElementSibling;
    while (node && node !== endEl) {
      var doomed = node;
      node = node.nextElementSibling;
      doomed.parentNode.removeChild(doomed);
    }
    if (endEl.parentNode) endEl.parentNode.removeChild(endEl);

    setElText(startEl, SW.normalizeText(startEl.getAttribute('data-type'), head + tail));
    focusEl(startEl, head.length);
    return true;
  }

  /* --- Key handling --------------------------------------------------------- */

  function handleEnter(e) {
    e.preventDefault();
    var el = currentEl();
    if (!el) return;

    var sel = global.getSelection();
    if (sel && !sel.isCollapsed) {
      pushHistory();
      if (!deleteSelection()) {
        document.execCommand('delete');
      }
      el = currentEl();
      if (!el) return;
    } else {
      pushHistory();
    }

    var type = el.getAttribute('data-type');
    var text = elText(el);
    var offset = caretOffset(el);

    /* Enter on an empty non-Action element falls back to Action — this is what
       makes Dialogue -> Enter -> Enter land on Action. An untouched "()" counts
       as empty. */
    if (type !== 'action' && (!text.trim() || (type === 'parenthetical' && !unwrapParenthetical(text)))) {
      setType(el, 'action');
      setElText(el, '');
      focusEl(el, 0);
      changed();
      return;
    }

    var before = text.slice(0, offset);
    var after = text.slice(offset);

    /* The caret normally sits just inside the closing paren, so Enter there is
       an end-of-line Enter, not a split. */
    if (type === 'parenthetical' && atParentheticalEnd(after)) {
      before = wrapParenthetical(text);
      after = '';
    }

    var newType = after.length ? type : SW.nextOnEnter(type);

    setElText(el, before);
    var next = makeEl(newType, SW.normalizeText(newType, after));
    el.parentNode.insertBefore(next, el.nextSibling);
    focusEl(next, 0);
    changed();
  }

  function handleTab(e) {
    e.preventDefault();
    var el = currentEl() || elements()[0];
    if (!el) return;
    pushHistory();
    var next = SW.nextTabType(el.getAttribute('data-type'), e.shiftKey);
    applyTypeAt(el, next, caretOffset(el));
    changed();
  }

  function handleBackspace(e) {
    var sel = global.getSelection();
    if (sel && !sel.isCollapsed) {
      if (deleteSelection()) {
        e.preventDefault();
        pushHistory();
        changed();
      }
      return;
    }

    var el = currentEl();
    if (!el) return;
    if (caretOffset(el) !== 0) return;

    var prev = el.previousElementSibling;
    if (!prev) {
      /* At the very top: a non-Action element collapses back to Action. */
      if (el.getAttribute('data-type') !== 'action') {
        e.preventDefault();
        pushHistory();
        setType(el, 'action');
        focusEl(el, 0);
        changed();
      }
      return;
    }

    e.preventDefault();
    pushHistory();
    var prevLength = elText(prev).length;
    var text = elText(el);
    if (text.length) {
      setElText(prev, SW.normalizeText(prev.getAttribute('data-type'), elText(prev) + text));
    }
    el.parentNode.removeChild(el);
    focusEl(prev, prevLength);
    changed();
  }

  function handleDelete(e) {
    var sel = global.getSelection();
    if (sel && !sel.isCollapsed) {
      if (deleteSelection()) {
        e.preventDefault();
        pushHistory();
        changed();
      }
      return;
    }

    var el = currentEl();
    if (!el) return;
    var text = elText(el);
    if (caretOffset(el) !== text.length) return;

    var next = el.nextElementSibling;
    if (!next) return;

    e.preventDefault();
    pushHistory();
    var nextText = elText(next);
    if (nextText.length) {
      setElText(el, SW.normalizeText(el.getAttribute('data-type'), text + nextText));
    }
    next.parentNode.removeChild(next);
    focusEl(el, text.length);
    changed();
  }

  function handleVerticalArrow(e) {
    var el = currentEl();
    if (!el) return;
    var sel = global.getSelection();
    if (!sel || !sel.isCollapsed) return;

    var rect = caretRect();
    if (!rect) return;
    var box = el.getBoundingClientRect();
    var lineHeight = parseFloat(global.getComputedStyle(el).lineHeight) || 16;

    if (e.key === 'ArrowUp' && rect.top - box.top < lineHeight * 0.5) {
      var prev = el.previousElementSibling;
      if (prev) {
        e.preventDefault();
        focusEl(prev, elText(prev).length);
      }
    } else if (e.key === 'ArrowDown' && box.bottom - rect.bottom < lineHeight * 0.5) {
      var next = el.nextElementSibling;
      if (next) {
        e.preventDefault();
        focusEl(next, 0);
      }
    }
  }

  function onKeyDown(e) {
    if (e.isComposing || e.keyCode === 229) return;

    var mod = e.metaKey || e.ctrlKey;

    if (mod && (e.key === 'z' || e.key === 'Z')) {
      e.preventDefault();
      if (e.shiftKey) E.redo(); else E.undo();
      return;
    }
    if (mod && (e.key === 'y' || e.key === 'Y')) {
      e.preventDefault();
      E.redo();
      return;
    }
    /* Element switching by keyboard is owned by the Cmd-hold Elements panel. */
    if (mod) return;   /* leave the rest of the shortcuts to the app */

    switch (e.key) {
      case 'Enter':
        handleEnter(e);
        break;
      case 'Tab':
        handleTab(e);
        break;
      case 'Backspace':
        handleBackspace(e);
        break;
      case 'Delete':
        handleDelete(e);
        break;
      case 'ArrowUp':
      case 'ArrowDown':
        handleVerticalArrow(e);
        break;
      default:
        /* A printable key over a multi-element selection: collapse it first and
           let the keystroke land in the merged element. */
        if (e.key.length === 1) {
          var sel = global.getSelection();
          if (sel && !sel.isCollapsed) {
            pushHistory();
            deleteSelection();
          }
        }
        break;
    }
  }

  /* --- Input --------------------------------------------------------------- */

  function onInput() {
    noteTypingStart();
    normalize();

    var el = currentEl();
    if (el) {
      var type = el.getAttribute('data-type');
      var text = elText(el);

      /* Auto-uppercase as you type in the all-caps elements. Only when the
         length is unchanged, so the caret offset stays valid. */
      if (SW.CAPS_TYPES[type]) {
        var upper = text.toUpperCase();
        if (upper !== text && upper.length === text.length) {
          var offset = caretOffset(el);
          setElText(el, upper);
          focusEl(el, offset);
          text = upper;
        }
      }

      /* "INT." or "EXT." typed at the head of an Action line is a scene heading.
         Wait for the punctuation so plain words starting with "int" are safe. */
      if (type === 'action' && /^\s*(INT|EXT|EST|I\/E)[.\/]/i.test(text)) {
        var caret = caretOffset(el);
        setType(el, 'scene_heading');
        focusEl(el, caret);
      }

      markEmpty(el);
    }

    changed();
  }

  function onPaste(e) {
    var data = e.clipboardData || global.clipboardData;
    if (!data) return;
    e.preventDefault();

    var text = data.getData('text/plain') || '';
    if (!text) return;

    pushHistory();
    deleteSelection();

    var el = currentEl() || elements()[0];
    if (!el) return;

    var lines = text.replace(/\r\n?/g, '\n').split('\n');
    var type = el.getAttribute('data-type');
    var existing = elText(el);
    var offset = caretOffset(el);
    var head = existing.slice(0, offset);
    var tail = existing.slice(offset);

    /* Pasting into an empty element: let the pasted line decide its own type
       rather than inheriting whatever the blank line happened to be. */
    if (!existing.trim() && lines[0].trim()) {
      var prev = el.previousElementSibling;
      type = SW.inferType(lines[0].trim(), prev ? prev.getAttribute('data-type') : null);
      setType(el, type);
    }

    if (lines.length === 1) {
      setElText(el, SW.normalizeText(type, head + lines[0] + tail));
      focusEl(el, (head + lines[0]).length);
      changed();
      return;
    }

    setElText(el, SW.normalizeText(type, head + lines[0]));

    var anchor = el;
    var last = el;
    var prevType = type;
    for (var i = 1; i < lines.length; i++) {
      var line = lines[i];
      if (!line.trim()) { prevType = null; continue; }
      var t = SW.inferType(line.trim(), prevType);
      var node = makeEl(t, SW.normalizeText(t, line.trim()));
      anchor.parentNode.insertBefore(node, anchor.nextSibling);
      anchor = node;
      last = node;
      prevType = t;
    }

    var endOffset = elText(last).length;
    if (tail) {
      setElText(last, SW.normalizeText(last.getAttribute('data-type'), elText(last) + tail));
    }
    focusEl(last, endOffset);
    changed();
  }

  /* --- Init ---------------------------------------------------------------- */

  E.init = function (options) {
    root = options.root;
    onChange = options.onChange || onChange;
    onCaret = options.onCaret || onCaret;

    root.addEventListener('keydown', onKeyDown);
    root.addEventListener('beforeinput', noteTypingStart);
    root.addEventListener('input', onInput);
    root.addEventListener('paste', onPaste);
    root.addEventListener('drop', function (e) { e.preventDefault(); });

    document.addEventListener('selectionchange', function () {
      if (document.activeElement === root) reportCaret();
    });

    /* Clicking the blank paper below the text puts the caret at the end. */
    root.parentNode.addEventListener('mousedown', function (e) {
      if (e.target !== root.parentNode) return;
      var all = elements();
      var lastEl = all[all.length - 1];
      if (!lastEl) return;
      if (e.clientY > lastEl.getBoundingClientRect().bottom) {
        e.preventDefault();
        root.focus();
        focusEl(lastEl, elText(lastEl).length);
      }
    });
  };

  E.focus = function (atStart) {
    var all = elements();
    if (!all.length) return;
    root.focus();
    if (atStart) focusEl(all[0], 0);
    else focusEl(all[all.length - 1], elText(all[all.length - 1]).length);
  };

  E.contentHeight = function () {
    return root.offsetHeight;
  };

  E.elementCount = function () {
    return elements().length;
  };

  /* --- Access for the autocomplete prompts ---------------------------------- */

  E.currentType = function () {
    var el = currentEl();
    return el ? el.getAttribute('data-type') : null;
  };

  E.currentText = function () {
    var el = currentEl();
    return el ? elText(el) : '';
  };

  E.caretOffset = function () {
    var el = currentEl();
    return el ? caretOffset(el) : 0;
  };

  /* Caret rectangle in viewport coordinates, for positioning a popup. */
  E.caretRect = function () {
    var el = currentEl();
    if (!el) return null;
    var rect = caretRect();
    return rect && rect.width + rect.height > 0 ? rect : el.getBoundingClientRect();
  };

  /* Replaces the current element's text, leaving the caret where asked. */
  E.replaceCurrent = function (text, caretAt) {
    var el = currentEl();
    if (!el) return;
    pushHistory();
    var type = el.getAttribute('data-type');
    setElText(el, SW.normalizeText(type, text));
    focusEl(el, caretAt == null ? elText(el).length : caretAt);
    changed();
  };

  /* Index of the element holding the caret, or -1. */
  E.currentIndex = function () {
    var el = currentEl();
    return el ? elements().indexOf(el) : -1;
  };

  /* Puts the caret back at a known line and offset without moving the page to
     it. Focusing a contenteditable whose selection has wandered off elsewhere
     drops the caret at the very start and scrolls there, so anything that takes
     the caret out of the script has to hand it back deliberately. */
  E.setCaret = function (index, offset) {
    var all = elements();
    if (index < 0 || index >= all.length) return;
    root.focus({ preventScroll: true });
    focusEl(all[index], offset);
  };

  /* `quiet` puts the caret back without moving the page to it — for restoring
     where someone was, where the scroll is being put back as well and the two
     must not fight over it. */
  E.focusIndex = function (index, quiet) {
    var all = elements();
    if (index < 0 || index >= all.length) return;
    root.focus();
    focusEl(all[index], 0);
    if (!quiet) all[index].scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  /* --- (CONT'D) on a resumed cue -------------------------------------------
     A character who speaks, is interrupted by action, and then speaks again
     inside the same scene has (CONT'D) after the second cue. Another character
     speaking in between ends it, and so does a new scene.

     It is drawn rather than typed: the mark is an attribute the stylesheet
     turns into text, so the cue the writer typed stays exactly as typed and
     the mark keeps up on its own as the scene is rewritten. */

  var CUE_BREAKERS = {
    scene_heading: true, transition: true,
    new_act: true, end_of_act: true, sequence: true
  };

  function cueName(el) {
    return elText(el).replace(/\(.*$/, '').trim().toUpperCase();
  }

  E.markContinued = function () {
    var all = elements();

    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.getAttribute('data-type') !== 'character') continue;

      var name = cueName(el);
      var mark = false;

      /* Already typed by hand? Leave it alone rather than say it twice. */
      if (name && !/\(\s*CONT'D\s*\)/i.test(elText(el))) {
        for (var j = i - 1; j >= 0; j--) {
          var type = all[j].getAttribute('data-type');
          if (CUE_BREAKERS[type]) break;
          if (type !== 'character') continue;
          mark = cueName(all[j]) === name;
          break;
        }
      }

      if (mark) el.setAttribute('data-contd', '');
      else el.removeAttribute('data-contd');
    }
  };

  /* --- Pagination ----------------------------------------------------------
     Pages are measured over the elements that actually print, so notes and
     outline headings take up room on screen without pushing the page count up.
     Walking the elements rather than dividing total height also means the
     break positions match where the browser will really break the page. */

  var INCH = 96;                    /* CSS pixels per inch */
  var PAGE_BODY_PX = 9 * INCH;      /* 11in less 1in top and bottom */
  var SHEET_GAP = 0.25 * INCH;      /* daylight between two sheets on screen */

  /* What a break has to open up once the page it closes has been filled out:
     the rest of that page's body, its bottom margin, the daylight, and the top
     margin of the sheet that follows. app.css draws into the same space. */
  E.PAGE_GAP = INCH + SHEET_GAP + INCH;

  /* Elements that belong with whatever follows them, so a page may not end on
     one: a cue stranded at the foot of a page with its speech overleaf, a
     parenthetical adrift from its dialogue, a scene heading or a shot with
     nothing under it. Any of these is carried over to the next page instead. */
  var KEEP_WITH_NEXT = {
    character: true,
    parenthetical: true,
    scene_heading: true,
    shot: true
  };

  /* Walks a break backwards past anything that may not end a page. Never past
     the start of the page itself — a page has to hold something. */
  function pullBack(items, at, floor) {
    for (;;) {
      var k = at - 1;
      while (k > floor && !items[k].prints) k--;
      if (k <= floor || !items[k].prints) return at;
      if (!KEEP_WITH_NEXT[items[k].type]) return at;
      at = k;
    }
  }

  /* Height of items[from..to) as it stands on screen, notes and all. The first
     one sits at the top of the page, so its own margin does not count. */
  function rangeHeight(items, from, to) {
    var total = 0;
    for (var k = from; k < to; k++) {
      total += (k === from ? 0 : items[k].margin) + items[k].height;
    }
    return total;
  }

  E.layout = function () {
    var all = elements();
    var pageOf = new Array(all.length);
    var breaks = [];
    var page = 1;
    var used = 0;      /* what prints, which is what decides the break */
    var started = false;
    var pageStart = 0;
    var i;

    /* The element that opens a page carries the gap that holds the two sheets
       apart. Take those off before measuring, or the gap a break created would
       be reason enough to keep breaking there once the text above it shrank. */
    var marked = root.querySelectorAll('.page-start');
    for (i = 0; i < marked.length; i++) {
      marked[i].classList.remove('page-start');
      marked[i].removeAttribute('data-page');
      marked[i].style.marginTop = '';
    }

    var items = all.map(function (el) {
      var type = el.getAttribute('data-type');
      return {
        el: el,
        type: type,
        prints: SW.prints(type),
        height: el.offsetHeight,
        margin: parseFloat(global.getComputedStyle(el).marginTop) || 0
      };
    });

    for (i = 0; i < items.length; i++) {
      var it = items[i];
      pageOf[i] = page;

      /* Working material takes up room on screen but not on the page. */
      if (!it.prints) continue;

      var marginTop = started ? it.margin : 0;

      if (started && used + marginTop + it.height > PAGE_BODY_PX) {
        var at = pullBack(items, i, pageStart);
        page++;
        breaks.push({
          page: page, index: at, el: items[at].el,
          fill: rangeHeight(items, pageStart, at)
        });

        /* Start the new page over from its first element, which may be one or
           more elements back from where the page actually ran out. */
        pageStart = at;
        used = 0;
        started = false;
        i = at - 1;
        continue;
      }

      used += marginTop + it.height;
      started = true;
      pageOf[i] = page;
    }

    /* Now open the gaps, and only then read the positions back: the marks drawn
       over the script have to line up with where the text finally sits. A page
       rarely fills to the last line, so each gap starts by making up whatever
       the page it closes left unused. */
    breaks.forEach(function (br) {
      br.el.classList.add('page-start');
      br.el.setAttribute('data-page', br.page);
      br.el.style.marginTop =
        Math.max(E.PAGE_GAP, PAGE_BODY_PX - br.fill + E.PAGE_GAP) + 'px';
    });
    breaks.forEach(function (br) { br.top = br.el.offsetTop; });

    return { pages: page, breaks: breaks, pageOf: pageOf };
  };

  /* How far through the script the caret sits, 0..1. Measured by position
     rather than element count so long scenes weigh more than short ones. */
  E.progress = function () {
    var el = currentEl();
    var total = root.offsetHeight;
    if (!el || !total) return 0;
    var offset = el.offsetTop - root.offsetTop + el.offsetHeight;
    return Math.max(0, Math.min(1, offset / total));
  };
})(window);
