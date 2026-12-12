/* minilanes.js — the outline lanes above the script, laid out the way Final
   Draft stacks them: the lane rows on top, then the page ruler, then a Script
   row showing where the written pages actually fall.

   It is fully editable, with the same gestures as the full Outline view. Drag a
   block sideways to move it through the story, up or down to change its lane,
   drag its right edge to set how many pages it runs, and double-click it to
   rename it in place. Sweep across empty track to select several blocks at
   once, then Delete or right-click to remove them together.

   The bar above it sets how many pages the strip spans: hard left fits the
   whole script to the window, and anything else zooms in and scrolls. */
(function (global) {
  'use strict';

  var SW = global.SW;
  var M = SW.miniLanes = {};

  var MIN_PAGES = 10;      /* the fitted ruler always shows at least this many */
  var SNAP = 0.125;        /* an eighth of a page */
  var MINOR_PER_PAGE = 8;
  var MINOR_MIN_PX = 40;   /* below this many px per page the eighths are dropped */

  var TYPE_CHOICES = [
    'new_act', 'sequence', 'scene_heading',
    'outline_1', 'outline_2', 'outline_3', 'end_of_act'
  ];

  var host = null;
  var callbacks = {};
  var elements = [];
  var lanes = [];
  var blocks = [];
  var collapsed = false;
  var currentIndex = -1;
  var drag = null;
  var lastSignature = null;

  var pagesSetting = 0;    /* 0 fits the whole script; otherwise pages across */
  var selected = [];       /* element indices of the selected blocks */
  var marquee = null;
  var marqueeNode = null;
  var editing = -1;

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function snap(value) { return Math.max(0, Math.round(value / SNAP) * SNAP); }

  /* --- Measurements --------------------------------------------------------- */

  /* How long the script runs. The strip is the same picture as the Outline,
     drawn small, so it measures the same thing. */
  function contentPages() {
    var written = SW.estimatePageOf(elements);
    return Math.max(MIN_PAGES, written.length ? written[written.length - 1] : 1);
  }

  function across() {
    return pagesSetting ? Math.max(2, pagesSetting) : contentPages();
  }

  function viewportWidth() {
    var scroll = host && host.querySelector('.ml-scroll');
    var width = scroll ? scroll.clientWidth : 0;
    if (width) return width;
    var fallback = host ? host.clientWidth - 96 : 0;
    return fallback > 40 ? fallback : 600;
  }

  function pxPerPage() { return viewportWidth() / across(); }
  function px(pages) { return pages * pxPerPage(); }
  function totalPages() { return Math.max(across(), contentPages()); }

  /* At low zoom a number on every page is unreadable, so step the labels up. */
  function labelStep() {
    var steps = [1, 2, 5, 10, 25, 50, 100, 250];
    var perPage = pxPerPage();
    for (var i = 0; i < steps.length; i++) {
      if (steps[i] * perPage >= 30) return steps[i];
    }
    return steps[steps.length - 1];
  }

  function laneById(id) {
    for (var i = 0; i < lanes.length; i++) {
      if (lanes[i].id === id) return lanes[i];
    }
    return null;
  }

  function blockAt(index) {
    for (var i = 0; i < blocks.length; i++) {
      if (blocks[i].index === index) return blocks[i];
    }
    return null;
  }

  /* Where the caret sits along the page axis: the start of the block it is in,
     plus how far through that block's elements it has got. */
  function playhead() {
    if (currentIndex < 0 || !blocks.length) return null;
    for (var i = 0; i < blocks.length; i++) {
      var block = blocks[i];
      if (currentIndex < block.index) return null;
      if (currentIndex < block.end) {
        var reach = Math.max(1, block.end - block.index);
        var through = (currentIndex - block.index) / reach;
        return {
          page: (block.page - 1) + through * Math.max(1, block.span),
          index: block.index
        };
      }
    }
    return null;
  }

  /* --- Selection ------------------------------------------------------------ */

  function isSelected(index) {
    return selected.indexOf(index) !== -1;
  }

  function paintSelection() {
    Array.prototype.forEach.call(host.querySelectorAll('.ml-block'), function (node) {
      node.classList.toggle('is-selected',
        isSelected(parseInt(node.getAttribute('data-index'), 10)));
    });
  }

  function setSelection(next) {
    selected = next.slice();
    paintSelection();
    /* Take focus off the script so Delete acts on the blocks, not the text. */
    if (selected.length && host && host.focus) host.focus();
  }

  function clearSelection() {
    if (!selected.length) return;
    selected = [];
    paintSelection();
  }

  function selectedBlocks() {
    return blocks.filter(function (block) { return isSelected(block.index); });
  }

  /* Blocks never nest, so the ranges are disjoint and come out from the bottom
     up. The host puts the shortened list back into the script. */
  function deleteSelected() {
    var chosen = selectedBlocks();
    if (!chosen.length) return;

    var extra = chosen.reduce(function (sum, b) { return sum + (b.end - b.index - 1); }, 0);
    var label = chosen.length === 1
      ? '“' + (chosen[0].title.trim() || SW.TYPE_LABEL[chosen[0].type]) + '”'
      : chosen.length + ' blocks';
    var message = 'Delete ' + label + '?' + (extra
      ? '\n\nThis also removes the ' + extra + ' element' + (extra === 1 ? '' : 's') +
        ' underneath — the action and dialogue.'
      : '');
    if (!global.confirm(message)) return;

    chosen.slice().sort(function (a, b) { return b.index - a.index; })
      .forEach(function (block) { elements.splice(block.index, block.end - block.index); });

    if (!elements.length) elements.push(SW.newElement('scene_heading', ''));
    clearSelection();
    M.invalidate();
    callbacks.onStructure(elements);
  }

  /* --- Renaming in place ---------------------------------------------------- */

  function beginEdit(node) {
    var block = blockAt(parseInt(node.getAttribute('data-index'), 10));
    if (!block) return;
    var field = node.querySelector('.ml-block-title');
    if (!field) return;

    editing = block.index;
    node.classList.add('is-editing');
    field.textContent = block.el.text || '';
    field.setAttribute('contenteditable', 'true');
    field.setAttribute('spellcheck', 'false');
    field.focus();

    var range = document.createRange();
    range.selectNodeContents(field);
    var sel = global.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function endEdit(field, keep) {
    if (editing < 0) return;
    var index = editing;
    editing = -1;
    field.removeAttribute('contenteditable');
    var node = field.closest('.ml-block');
    if (node) node.classList.remove('is-editing');

    if (keep && elements[index]) {
      elements[index].text = SW.normalizeText(elements[index].type, field.textContent || '');
      M.invalidate();
      callbacks.onRename(elements, index);
    } else {
      M.invalidate();
      M.render();
    }
  }

  /* --- Rendering ------------------------------------------------------------ */

  function gridlines(count) {
    var out = [];
    var step = labelStep();
    for (var page = step; page < count; page += step) {
      out.push('<span class="ml-gridline" style="left:' + px(page).toFixed(1) + 'px"></span>');
    }
    return out.join('');
  }

  function blockHtml(block) {
    var el = block.el;
    var label = block.title ||
      (block.type === 'scene_heading' ? 'Scene ' + block.number : SW.TYPE_LABEL[block.type]);
    var head = playhead();
    var isCurrent = head && head.index === block.index;

    return '<div class="ml-block' + (isCurrent ? ' is-current' : '') +
      (isSelected(block.index) ? ' is-selected' : '') + '"' +
      ' data-index="' + block.index + '" data-type="' + block.type + '"' +
      ' style="left:' + px(block.page - 1).toFixed(1) + 'px;width:' +
        Math.max(px(block.span), 6).toFixed(1) + 'px"' +
      ' title="' + escapeHtml(label) + ' · ' + escapeHtml(SW.TYPE_LABEL[block.type]) +
        ' · ' + (block.span > 1
          ? 'pages ' + block.page + '–' + block.lastPage
          : 'page ' + block.page) +
        ' — double-click to rename"' +
      '><span class="ml-block-title">' + escapeHtml(label) + '</span>' +
      '<span class="ml-resize" data-act="resize"></span></div>';
  }

  function headsHtml() {
    return '<div class="ml-heads">' +
      lanes.map(function (lane) {
        return '<div class="ml-head is-lane" data-lane="' + escapeHtml(lane.id) + '">' +
          '<span class="ml-lane-name" contenteditable="true" data-act="lane-name" ' +
                'spellcheck="false">' + escapeHtml(lane.name) + '</span>' +
          (lanes.length > 1
            ? '<button type="button" class="ml-lane-remove" data-act="lane-remove" ' +
              'title="Remove this lane" aria-label="Remove lane">×</button>'
            : '') +
        '</div>';
      }).join('') +
      '<div class="ml-head is-ruler">' +
        '<button type="button" class="ml-add-lane" data-act="lane-add" ' +
                'title="Add a lane" aria-label="Add a lane">＋</button>' +
      '</div>' +
      '<div class="ml-head is-script"><span class="ml-script-label">Script</span></div>' +
    '</div>';
  }

  function laneRow(lane, count) {
    var mine = blocks.filter(function (b) { return b.el.lane === lane.id; });
    return '<div class="ml-row is-lane" data-lane="' + escapeHtml(lane.id) + '" ' +
                'style="width:' + px(count).toFixed(1) + 'px">' +
      gridlines(count) +
      mine.map(blockHtml).join('') +
    '</div>';
  }

  function rulerRow(count) {
    var marks = [];
    var step = labelStep();
    var minors = pxPerPage() >= MINOR_MIN_PX;

    for (var page = 0; page < count; page += step) {
      var left = px(page).toFixed(1);
      if (page > 0) marks.push('<span class="ml-major" style="left:' + left + 'px"></span>');
      marks.push('<span class="ml-page-no" style="left:' + left + 'px">' + (page + 1) + '</span>');
      if (minors) {
        for (var m = 1; m < MINOR_PER_PAGE; m++) {
          marks.push('<span class="ml-minor" style="left:' +
            px(page + m / MINOR_PER_PAGE).toFixed(1) + 'px"></span>');
        }
      }
    }
    return '<div class="ml-row is-ruler" style="width:' + px(count).toFixed(1) + 'px">' +
      marks.join('') + '</div>';
  }

  function scriptRow(count) {
    var written = SW.estimatePageOf(elements);
    var last = written.length ? written[written.length - 1] : 1;

    var scenes = blocks.filter(function (b) { return b.type === 'scene_heading'; })
      .map(function (block) {
        var start = (written[block.index] || 1) - 1;
        var lines = 0;
        for (var j = block.index; j < block.end; j++) lines += SW.estimateLines(elements[j]);
        var span = Math.max(lines / 55, 0.06);
        return '<div class="ml-scene" data-index="' + block.index + '"' +
          ' style="left:' + px(start).toFixed(1) + 'px;width:' +
            Math.max(px(span), 4).toFixed(1) + 'px"' +
          ' title="' + escapeHtml(block.title || 'Scene ' + block.number) + '">' +
          '<span>' + block.number + '</span></div>';
      }).join('');

    return '<div class="ml-row is-script" style="width:' + px(count).toFixed(1) + 'px">' +
      gridlines(count) + scenes +
      '<span class="ml-script-end" style="left:' + px(last).toFixed(1) + 'px"></span>' +
    '</div>';
  }

  M.render = function () {
    if (!host || collapsed) return;

    if (!lanes.length) { host.innerHTML = ''; return; }

    if (SW.settleLanes(elements, lanes)) callbacks.onCommit('place', elements);
    blocks = SW.drawnBlocks(elements);
    selected = selected.filter(function (index) { return !!blockAt(index); });

    var count = totalPages();
    var head = playhead();

    /* Redrawing on every keystroke would be wasteful, so skip when nothing the
       strip actually draws has changed. */
    var signature = JSON.stringify({
      c: count,
      z: Math.round(pxPerPage() * 100),
      l: lanes.map(function (lane) { return lane.id + ' ' + lane.name; }),
      b: blocks.map(function (b) {
        return [b.index, b.type, b.number, b.el.lane, b.page, b.span, b.title,
                isSelected(b.index) ? 1 : 0].join('');
      }),
      w: SW.estimatePageOf(elements).join(','),
      h: head ? head.index + ':' + Math.round(head.page * 200) : ''
    });
    if (signature === lastSignature) return;
    lastSignature = signature;

    var previous = host.querySelector('.ml-scroll');
    var scrollLeft = previous ? previous.scrollLeft : 0;

    host.innerHTML =
      headsHtml() +
      '<div class="ml-scroll">' +
        '<div class="ml-grid" style="width:' + px(count).toFixed(1) + 'px">' +
          lanes.map(function (lane) { return laneRow(lane, count); }).join('') +
          rulerRow(count) +
          scriptRow(count) +
          (head ? '<span class="ml-playhead" style="left:' +
            px(head.page).toFixed(1) + 'px"></span>' : '') +
        '</div>' +
      '</div>';

    var scroll = host.querySelector('.ml-scroll');
    if (!scroll) return;
    scroll.scrollLeft = scrollLeft;

    /* Zoomed in, the strip follows the caret rather than making you chase it. */
    if (head && pagesSetting) {
      var at = px(head.page);
      var view = scroll.clientWidth;
      if (at < scroll.scrollLeft + view * 0.1 || at > scroll.scrollLeft + view * 0.9) {
        scroll.scrollLeft = Math.max(0, at - view / 2);
      }
    }
  };

  /* --- Marquee -------------------------------------------------------------- */

  function marqueeRect() {
    return {
      left: Math.min(marquee.startX, marquee.x),
      right: Math.max(marquee.startX, marquee.x),
      top: Math.min(marquee.startY, marquee.y),
      bottom: Math.max(marquee.startY, marquee.y)
    };
  }

  function drawMarquee() {
    var grid = host.querySelector('.ml-grid');
    if (!grid) return;
    if (!marqueeNode) {
      marqueeNode = document.createElement('div');
      marqueeNode.className = 'marquee';
      grid.appendChild(marqueeNode);
    }
    var box = marqueeRect();
    var gridBox = grid.getBoundingClientRect();
    marqueeNode.style.left = (box.left - gridBox.left) + 'px';
    marqueeNode.style.top = (box.top - gridBox.top) + 'px';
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
    Array.prototype.forEach.call(host.querySelectorAll('.ml-block'), function (node) {
      var r = node.getBoundingClientRect();
      if (r.bottom >= box.top && r.top <= box.bottom &&
          r.right >= box.left && r.left <= box.right) {
        hit.push(parseInt(node.getAttribute('data-index'), 10));
      }
    });
    setSelection(marquee.additive
      ? marquee.base.concat(hit.filter(function (i) { return marquee.base.indexOf(i) === -1; }))
      : hit);
  }

  /* --- Dragging and resizing ------------------------------------------------ */

  function onPointerDown(e) {
    if (e.button === 2) return;
    if (e.target.closest && e.target.closest('[contenteditable="true"]')) return;

    var node = e.target.closest ? e.target.closest('.ml-block') : null;

    if (!node) {
      /* Empty track: sweep to select. The ruler and the Script row are left
         alone so clicking a scene there still jumps into the script. */
      var row = e.target.closest ? e.target.closest('.ml-row.is-lane') : null;
      if (!row) return;
      marquee = {
        pointerId: e.pointerId,
        startX: e.clientX, startY: e.clientY,
        x: e.clientX, y: e.clientY,
        additive: e.metaKey || e.ctrlKey || e.shiftKey,
        base: selected.slice(),
        active: false
      };
      if (host.setPointerCapture) host.setPointerCapture(e.pointerId);
      return;
    }

    var block = blockAt(parseInt(node.getAttribute('data-index'), 10));
    if (!block) return;

    var handle = e.target.closest ? e.target.closest('[data-act="resize"]') : null;
    var width = viewportWidth();
    if (!width) return;

    e.preventDefault();
    node.classList.add('is-dragging');

    drag = {
      index: block.index,
      node: node,
      pointerId: e.pointerId,
      mode: handle ? 'resize' : 'move',
      startX: e.clientX,
      startY: e.clientY,
      originPage: block.page,
      originLast: block.lastPage,
      page: block.page,
      lastPage: block.lastPage,
      lane: block.el.lane,
      pagesPerPx: across() / width,
      additive: e.metaKey || e.ctrlKey || e.shiftKey,
      moved: false
    };

    if (node.setPointerCapture) node.setPointerCapture(e.pointerId);
  }

  function laneUnder(clientY) {
    var rows = host.querySelectorAll('.ml-row.is-lane[data-lane]');
    for (var i = 0; i < rows.length; i++) {
      var box = rows[i].getBoundingClientRect();
      if (clientY >= box.top && clientY <= box.bottom) {
        return rows[i].getAttribute('data-lane');
      }
    }
    return null;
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
    var block = blockAt(drag.index);
    if (!block) return;

    var dx = (e.clientX - drag.startX) * drag.pagesPerPx;
    if (Math.abs(e.clientX - drag.startX) > 2 || Math.abs(e.clientY - drag.startY) > 2) {
      drag.moved = true;
    }

    /* An act's right edge is where the act ends, which is where its End of Act
       goes in the script. */
    if (drag.mode === 'resize') {
      drag.lastPage = Math.max(drag.page, Math.round(drag.originLast + dx));
      drag.node.style.width =
        Math.max(px(drag.lastPage - drag.page + 1), 6).toFixed(1) + 'px';
      return;
    }

    drag.page = Math.max(1, Math.round(drag.originPage + dx));
    drag.node.style.left = px(drag.page - 1).toFixed(1) + 'px';

    var lane = laneUnder(e.clientY);
    if (lane && lane !== drag.lane && canHold(lane, block.type)) {
      drag.lane = lane;
      block.el.lane = lane;
      var row = host.querySelector('.ml-row.is-lane[data-lane="' + lane + '"]');
      if (row) row.appendChild(drag.node);
    }
  }

  /* The first lane belongs to the acts, exactly as it does in the Outline. */
  function canHold(laneId, type) {
    var isAct = type === 'new_act' || type === 'end_of_act';
    if (!lanes.length) return true;
    if (isAct) return laneId === lanes[0].id;
    return laneId !== lanes[0].id || !SW.hasActs(elements);
  }

  function onPointerUp(e) {
    if (marquee && e.pointerId === marquee.pointerId) {
      var swept = marquee;
      marquee = null;
      removeMarquee();
      if (!swept.active) clearSelection();
      return;
    }

    if (!drag || e.pointerId !== drag.pointerId) return;
    var moved = drag.moved;
    var mode = drag.mode;
    var index = drag.index;
    var additive = drag.additive;
    var dropped = { page: drag.page, lastPage: drag.lastPage };
    if (drag.node) drag.node.classList.remove('is-dragging');
    drag = null;

    if (!moved) {
      /* Modifier-click builds up a selection; a plain click goes to that point
         in the script, which is what the strip is mostly for. */
      if (additive) {
        setSelection(isSelected(index)
          ? selected.filter(function (i) { return i !== index; })
          : selected.concat([index]));
      } else {
        clearSelection();
        callbacks.onJump(index);
      }
      return;
    }

    /* Both gestures edit the screenplay, so the whole list goes back rather
       than a placement being written onto it. */
    if (mode === 'resize') SW.setActEnd(elements, index, dropped.lastPage);
    else SW.moveBlockToPage(elements, index, dropped.page);

    M.invalidate();
    callbacks.onStructure(elements);
  }

  /* --- Menu ----------------------------------------------------------------- */

  function blockMenu(block, x, y) {
    var many = selectedBlocks();
    var multi = many.length > 1 && isSelected(block.index);
    var targets = multi ? many : [block];

    var items = [{ heading: multi ? many.length + ' blocks selected' : 'Change to' }];
    if (multi) items.push({ heading: 'Change to' });

    TYPE_CHOICES.forEach(function (type) {
      items.push({
        label: SW.TYPE_LABEL[type],
        checked: targets.every(function (b) { return b.type === type; }),
        run: function () {
          targets.forEach(function (b) {
            var el = elements[b.index];
            if (!el) return;
            el.type = type;
            el.text = SW.normalizeText(type, el.text);
          });
          M.invalidate();
          callbacks.onStructure(elements);
        }
      });
    });

    items.push({ separator: true });
    items.push({
      label: 'Rename',
      disabled: multi,
      run: function () {
        var node = host.querySelector('.ml-block[data-index="' + block.index + '"]');
        if (node) beginEdit(node);
      }
    });
    items.push({
      label: 'Go to in script',
      disabled: multi,
      run: function () { callbacks.onJump(block.index); }
    });
    items.push({ label: 'Open the Outline', run: function () { callbacks.onOpenOutline(); } });
    items.push({ separator: true });
    items.push({
      label: multi ? 'Delete ' + many.length + ' blocks' : 'Delete',
      danger: true,
      hint: multi
        ? ''
        : (block.end - block.index > 1 ? '+ ' + (block.end - block.index - 1) + ' below' : ''),
      run: function () {
        if (!multi) setSelection([block.index]);
        deleteSelected();
      }
    });

    SW.contextMenu.open(x, y, items);
  }

  /* --- Init ----------------------------------------------------------------- */

  M.init = function (options) {
    host = options.host;
    callbacks = options;
    host.setAttribute('tabindex', '-1');

    host.addEventListener('pointerdown', onPointerDown);
    host.addEventListener('pointermove', onPointerMove);
    host.addEventListener('pointerup', onPointerUp);
    host.addEventListener('pointercancel', onPointerUp);

    host.addEventListener('contextmenu', function (e) {
      var node = e.target.closest ? e.target.closest('.ml-block') : null;
      if (!node) return;
      e.preventDefault();
      var index = parseInt(node.getAttribute('data-index'), 10);
      var block = blockAt(index);
      if (!block) return;
      if (!isSelected(index)) setSelection([index]);
      blockMenu(block, e.clientX, e.clientY);
    });

    host.addEventListener('click', function (e) {
      var scene = e.target.closest ? e.target.closest('.ml-scene') : null;
      if (scene) {
        callbacks.onJump(parseInt(scene.getAttribute('data-index'), 10));
        return;
      }

      var button = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!button) return;
      var act = button.getAttribute('data-act');

      if (act === 'lane-add') {
        lanes.push(SW.newLane('Outline ' + (lanes.length + 1)));
        callbacks.onLanes(lanes);
        M.invalidate();
        M.render();
      } else if (act === 'lane-remove') {
        if (lanes.length < 2) return;
        var id = button.closest('.ml-head').getAttribute('data-lane');
        var used = blocks.filter(function (b) { return b.el.lane === id; });
        if (used.length && !global.confirm('Remove this lane?\n\nIts ' + used.length +
            ' block' + (used.length === 1 ? '' : 's') + ' move to the first lane.')) return;
        lanes = lanes.filter(function (l) { return l.id !== id; });
        used.forEach(function (b) { b.el.lane = lanes[0].id; });
        callbacks.onLanes(lanes);
        callbacks.onCommit('place', elements);
        M.invalidate();
        M.render();
      }
    });

    /* Double-click a block to rename it where it sits. */
    host.addEventListener('dblclick', function (e) {
      var node = e.target.closest ? e.target.closest('.ml-block') : null;
      if (node) beginEdit(node);
    });

    host.addEventListener('input', function (e) {
      var name = e.target.closest ? e.target.closest('[data-act="lane-name"]') : null;
      if (!name) return;
      var lane = laneById(name.closest('.ml-head').getAttribute('data-lane'));
      if (!lane) return;
      lane.name = name.textContent || '';
      callbacks.onLanes(lanes);
    });

    host.addEventListener('focusout', function (e) {
      var title = e.target.closest ? e.target.closest('.ml-block-title') : null;
      if (title && editing >= 0) endEdit(title, true);
    });

    host.addEventListener('keydown', function (e) {
      var name = e.target.closest ? e.target.closest('[data-act="lane-name"]') : null;
      if (name && (e.key === 'Enter' || e.key === 'Escape')) {
        e.preventDefault();
        name.blur();
        return;
      }

      var title = e.target.closest ? e.target.closest('.ml-block-title') : null;
      if (title && editing >= 0) {
        if (e.key === 'Enter') { e.preventDefault(); endEdit(title, true); }
        else if (e.key === 'Escape') { e.preventDefault(); endEdit(title, false); }
        return;
      }

      /* The strip takes focus when blocks are selected, so these keys only
         reach here when the script itself isn't being typed into. */
      if (editing >= 0) return;
      if (e.key === 'Escape') { clearSelection(); return; }
      if (!selected.length) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelected();
      }
    });
  };

  M.setData = function (nextElements, nextLanes) {
    elements = nextElements || [];
    lanes = nextLanes || [];
  };

  M.setCaret = function (index) {
    currentIndex = index;
  };

  M.setCollapsed = function (value) {
    collapsed = !!value;
    if (host) host.classList.toggle('is-collapsed', collapsed);
  };

  M.isCollapsed = function () { return collapsed; };

  /* 0 fits the whole script across the window; anything else is the number of
     pages the strip shows before it starts scrolling. */
  M.setPagesVisible = function (pages) {
    var next = pages ? Math.max(2, Math.min(500, pages)) : 0;
    if (next === pagesSetting) return;
    pagesSetting = next;
    M.invalidate();
    M.render();
  };

  M.getPagesVisible = function () { return pagesSetting; };

  /* Force the next render to redraw — after a project change, or a resize that
     alters the pixels-per-page without changing the data. */
  M.invalidate = function () { lastSignature = null; };
})(window);
