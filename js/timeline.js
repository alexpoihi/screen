/* timeline.js — the outline laid out against the page ruler.

   Blocks sit in named lanes. Horizontal position is where the block starts in
   pages, width is how many pages it is planned to run, and the lane is yours to
   use however you like — act, plotline, character thread. Dragging sideways
   reorders the script; dragging up or down only changes the lane.

   Zoom is expressed as *pages visible across the window* rather than a
   percentage, from 10 pages (close in on a scene) out to 500 (a whole series
   bible at a glance).

   Right-click anywhere: a block to change its type or delete it, a lane to add
   or remove lanes. */
(function (global) {
  'use strict';

  var SW = global.SW;
  var T = SW.timeline = {};

  var LANE_MIN = 58;         /* one row's worth: a lane is never thinner */
  var RULER_HEIGHT = 34;     /* matches .tl-ruler in views.css */
  var ADD_LANE_HEIGHT = 34;  /* the ＋ Lane button pinned under the names */
  var HEADS_WIDTH = 132;     /* matches .tl-heads */
  var SNAP = 0.125;          /* an eighth of a page, the usual planning unit */
  var MIN_VISIBLE = 10;
  var MAX_VISIBLE = 500;
  var DENSE_PX = 34;         /* below this many px per page, labels are dropped */

  /* Types offered in the right-click "change to" list. */
  var TYPE_CHOICES = [
    'new_act', 'sequence', 'scene_heading',
    'outline_1', 'outline_2', 'outline_3', 'end_of_act'
  ];

  var host = null;
  var callbacks = {};
  var elements = [];
  var lanes = [];
  var blocks = [];
  var pagesVisible = 40;
  var drag = null;
  var selected = [];         /* element indices of the selected blocks */
  var marquee = null;
  var marqueeNode = null;
  var editing = -1;          /* element index whose title is being typed into */
  var redrawing = false;     /* guards the measure-and-draw-again pass */
  var card = null;           /* the opened block, over the lanes */
  var cardIndex = -1;

  /* The width one page is drawn against. Before the first draw there is no
     scroll box to measure, so it is worked out from the host less the lane
     labels — and the draw itself checks the guess and repeats if it was wrong,
     which is what stops the grid being laid out at a stale width and stopping
     short of the right-hand edge. */
  function viewportWidth() {
    var scroll = host && host.querySelector('.tl-scroll');
    if (scroll && scroll.clientWidth) return scroll.clientWidth;
    var heads = host && host.querySelector('.tl-heads');
    var labels = heads ? heads.offsetWidth : HEADS_WIDTH;
    var width = host ? host.clientWidth - (labels || HEADS_WIDTH) : 0;
    return width > 80 ? width : 1000;
  }

  /* How many pages are shown across the window: the zoom setting, or the whole
     story when it is set to fit. */
  function across() {
    if (pagesVisible) return pagesVisible;
    return Math.max(MIN_VISIBLE, Math.ceil(contentPages()));
  }

  function pxPerPage() {
    return viewportWidth() / across();
  }

  function px(pages) { return pages * pxPerPage(); }
  function pages(pixels) { return pixels / pxPerPage(); }
  function snap(value) { return Math.max(0, Math.round(value / SNAP) * SNAP); }

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function pagesLabel(value) {
    var rounded = Math.round(value * 8) / 8;
    if (Math.abs(rounded - Math.round(rounded)) < 0.001) {
      return Math.round(rounded) + (Math.round(rounded) === 1 ? ' pg' : ' pgs');
    }
    return rounded.toFixed(2).replace(/0$/, '') + ' pgs';
  }

  /* --- Deriving blocks ------------------------------------------------------ */

  /* Everything the lanes draw is read back off the script each time, so the
     bars can never drift out of step with the pages under them. The only thing
     stored is which lane a block was put in. */
  function buildBlocks() {
    var wasLanes = lanes.length;
    if (SW.settleLanes(elements, lanes)) {
      if (lanes.length !== wasLanes && callbacks.onLanes) callbacks.onLanes(lanes);
      if (callbacks.onChange) callbacks.onChange(elements);
    }
    blocks = SW.drawnBlocks(elements);
    return blocks;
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

  /* How long the script actually runs, which is what the ruler measures. */
  function contentPages() {
    var pageOf = SW.estimatePageOf(elements);
    return pageOf.length ? pageOf[pageOf.length - 1] : 1;
  }

  /* The ruler always spans at least the zoom width, so zooming out shows the
     empty pages ahead of you rather than stopping at the last block. */
  function totalPages() {
    return Math.max(Math.ceil(across()), Math.ceil(contentPages()) + 2);
  }

  /* --- Selection --------------------------------------------------------------- */

  function isSelected(index) {
    return selected.indexOf(index) !== -1;
  }

  function paintSelection() {
    Array.prototype.forEach.call(host.querySelectorAll('.tl-block'), function (node) {
      node.classList.toggle('is-selected',
        isSelected(parseInt(node.getAttribute('data-index'), 10)));
    });
  }

  function setSelection(next) {
    selected = next.slice();
    paintSelection();
  }

  function clearSelection() {
    if (!selected.length) return;
    selected = [];
    paintSelection();
  }

  function selectedBlocks() {
    return blocks.filter(function (block) { return isSelected(block.index); });
  }

  /* Blocks never nest, so the selected ranges are disjoint and can be spliced
     out from the bottom up. */
  function deleteSelected() {
    var chosen = selectedBlocks();
    if (!chosen.length) return;
    if (chosen.length === 1) { deleteBlock(chosen[0]); return; }

    var extra = chosen.reduce(function (sum, b) { return sum + (b.end - b.index - 1); }, 0);
    var message = 'Delete ' + chosen.length + ' blocks?' + (extra
      ? '\n\nThis also removes the ' + extra + ' element' + (extra === 1 ? '' : 's') +
        ' underneath them — the scenes\' action and dialogue.'
      : '');
    if (!global.confirm(message)) return;

    chosen.slice().sort(function (a, b) { return b.index - a.index; })
      .forEach(function (block) { elements.splice(block.index, block.end - block.index); });

    if (!elements.length) elements.push(SW.newElement('scene_heading', ''));
    clearSelection();
    callbacks.onChange(elements);
    T.render();
  }

  /* --- The open card -----------------------------------------------------------
     A block on the ruler can only ever show a line or two. Clicking one opens it
     over the lanes at a size worth reading: what it is, what it says, what it is
     planned to run and how much of that is written — with the title and the
     summary editable where they are, since that is what you came to change. */

  function summaryOf(block) {
    var next = elements[block.index + 1];
    return next && next.type === 'summary' ? (next.text || '') : '';
  }

  /* The Summary element under the heading is made the moment one is typed and
     taken away again when it is emptied. */
  function setSummary(block, text) {
    var next = elements[block.index + 1];
    var has = next && next.type === 'summary';
    var trimmed = text.trim();

    if (has && trimmed) next.text = text;
    else if (has) elements.splice(block.index + 1, 1);
    else if (trimmed) elements.splice(block.index + 1, 0, SW.newElement('summary', text));
    else return false;

    callbacks.onChange(elements);
    return true;
  }

  function cardHtml(block) {
    var el = block.el;
    var label = SW.TYPE_LABEL[block.type];
    if (block.type === 'scene_heading') label = 'Scene ' + block.number;

    var written = block.actual;
    var span = Math.max(1, block.span);
    var share = Math.round(Math.min(1, written / span) * 100);
    var under = block.end - block.index - 1;
    var isAct = block.type === 'new_act';

    return '' +
      '<div class="tl-card-head">' +
        '<span class="tl-card-kind" data-type="' + block.type + '">' +
          escapeHtml(label) + '</span>' +
        '<span class="tl-card-where">' + pageRange(block) + '</span>' +
        '<button type="button" class="tl-card-x" data-act="card-close" ' +
                'aria-label="Close">×</button>' +
      '</div>' +
      '<div class="tl-card-title" contenteditable="true" data-act="card-title" ' +
           'data-placeholder="' + escapeHtml(SW.PLACEHOLDER[block.type] || 'Title') + '" ' +
           'spellcheck="false">' + escapeHtml(el.text || '') + '</div>' +
      '<div class="tl-card-summary" contenteditable="true" data-act="card-summary" ' +
           'data-placeholder="What happens here…">' +
        escapeHtml(summaryOf(block)) + '</div>' +
      '<div class="tl-card-bar" title="' + share + '% of these pages is written">' +
        '<span style="width:' + share + '%"></span>' +
      '</div>' +
      '<div class="tl-card-meta">' +
        (isAct
          ? 'Runs ' + span + (span === 1 ? ' page' : ' pages') +
            (block.closer >= 0 ? '' : ' · no End of Act yet')
          : pagesLabel(written) + ' written') +
        (under ? ' · ' + under + ' element' + (under === 1 ? '' : 's') + ' under it' : '') +
      '</div>' +
      '<div class="tl-card-foot">' +
        '<button type="button" data-act="card-script">Open in script</button>' +
        '<button type="button" data-act="card-delete" class="is-danger">Delete</button>' +
      '</div>';
  }

  function openCard(index) {
    var block = blockAt(index);
    if (!block) return;

    if (!card) {
      card = document.createElement('div');
      card.className = 'tl-card';
      host.appendChild(card);
    }

    cardIndex = index;
    card.setAttribute('data-type', block.type);
    card.innerHTML = cardHtml(block);
    card.hidden = false;

    /* Beside the block it belongs to, kept inside the lanes. */
    var node = host.querySelector('.tl-block[data-index="' + index + '"]');
    var hostBox = host.getBoundingClientRect();
    var box = node ? node.getBoundingClientRect() : hostBox;
    var size = card.getBoundingClientRect();

    var left = box.left - hostBox.left;
    if (left + size.width > hostBox.width - 8) left = box.right - hostBox.left - size.width;
    var top = box.bottom - hostBox.top + 6;
    if (top + size.height > hostBox.height - 8) {
      top = box.top - hostBox.top - size.height - 6;
    }

    card.style.left = Math.max(8, Math.min(left, hostBox.width - size.width - 8)) + 'px';
    card.style.top = Math.max(RULER_HEIGHT + 4, top) + 'px';

    Array.prototype.forEach.call(host.querySelectorAll('.tl-block'), function (other) {
      other.classList.toggle('is-open',
        parseInt(other.getAttribute('data-index'), 10) === index);
    });
  }

  function closeCard() {
    cardIndex = -1;
    if (card) card.hidden = true;
    if (!host) return;
    Array.prototype.forEach.call(host.querySelectorAll('.tl-block.is-open'), function (node) {
      node.classList.remove('is-open');
    });
  }

  function cardIsOpen() {
    return !!card && !card.hidden;
  }

  /* --- Renaming in place -------------------------------------------------------- */

  function beginEdit(node) {
    var block = blockAt(parseInt(node.getAttribute('data-index'), 10));
    if (!block) return;
    var field = node.querySelector('.tl-block-title');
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
    var node = field.closest('.tl-block');
    if (node) node.classList.remove('is-editing');

    if (keep && elements[index]) {
      elements[index].text = SW.normalizeText(elements[index].type, field.textContent || '');
      callbacks.onChange(elements);
    }
    T.render();
  }

  /* --- Stacking ----------------------------------------------------------------
     A block of a page or less fills the page it sits on rather than a sliver of
     it, which is how a card on a corkboard behaves: six scenes on page three are
     six cards on page three, not six slivers. Blocks that would then sit on top
     of one another are stacked instead, each on its own row inside the lane, so
     nothing is ever hidden behind anything else. A block longer than a page
     keeps its true span and stacks the same way. */

  var ROW_HEIGHT = 44;       /* one stacked card, the same everywhere */
  var ROW_GAP = 4;
  var LANE_PAD = 5;

  /* Where a block is drawn: the page its heading falls on, running for as many
     whole pages as its material takes. An act runs to its End of Act. */
  function drawnSpan(block) {
    return { from: (block.page || 1) - 1, span: Math.max(1, block.span || 1) };
  }

  /* First row where this block doesn't run into anything already placed. */
  function packLane(laneBlocks) {
    var rows = [];

    laneBlocks.slice()
      .sort(function (a, b) { return a.draw.from - b.draw.from || a.index - b.index; })
      .forEach(function (block) {
        var from = block.draw.from;
        var to = from + block.draw.span;

        for (var r = 0; r < rows.length; r++) {
          var clear = rows[r].every(function (taken) {
            return from >= taken.to - 0.001 || to <= taken.from + 0.001;
          });
          if (clear) {
            rows[r].push({ from: from, to: to });
            block.row = r;
            return;
          }
        }
        rows.push([{ from: from, to: to }]);
        block.row = rows.length - 1;
      });

    return Math.max(1, rows.length);
  }

  /* Every lane's rows and height. A card is always the same size, so a lane is
     exactly as deep as the rows it holds and no deeper — it doesn't stretch to
     fill the window or squeeze when the window shrinks. The gridlines carry on
     past the last lane, so the view still covers the page. */
  function layoutLanes() {
    return lanes.map(function (lane) {
      var mine = blocks.filter(function (b) { return b.el.lane === lane.id; });
      mine.forEach(function (b) { b.draw = drawnSpan(b); });
      var rows = packLane(mine);
      return {
        id: lane.id,
        rows: rows,
        height: Math.max(LANE_MIN,
          LANE_PAD * 2 + rows * ROW_HEIGHT + (rows - 1) * ROW_GAP)
      };
    });
  }

  /* --- Rendering -------------------------------------------------------------- */

  /* At low zoom a number on every page is unreadable, so step the labels up. */
  function labelStep() {
    var steps = [1, 2, 5, 10, 25, 50, 100, 250];
    var perPage = pxPerPage();
    for (var i = 0; i < steps.length; i++) {
      if (steps[i] * perPage >= 44) return steps[i];
    }
    return steps[steps.length - 1];
  }

  function rulerHtml(count) {
    var step = labelStep();
    var out = ['<div class="tl-ruler" style="width:' + px(count) + 'px">'];
    for (var page = 0; page < count; page += step) {
      out.push('<div class="tl-page" style="left:' + px(page) + 'px">' +
        '<span class="tl-page-no">' + (page + 1) + '</span>' +
        '</div>');
    }
    out.push('</div>');
    return out.join('');
  }

  /* The card on the ruler carries its kind and its heading and nothing else:
     at this size a page count only crowds the heading. It is on the hover and
     in the opened card, which is where there is room to read it. */
  function blockHtml(block) {
    var el = block.el;
    var label = SW.TYPE_LABEL[block.type];
    if (block.type === 'scene_heading') label = 'Scene ' + block.number;

    var fill = Math.min(1, block.actual / Math.max(block.span, 0.125));
    var title = block.title || (block.type === 'scene_heading' ? '(untitled scene)' : label);
    var isAct = block.type === 'new_act';

    var top = LANE_PAD + block.row * (ROW_HEIGHT + ROW_GAP);

    return '' +
      '<div class="tl-block' + (isSelected(block.index) ? ' is-selected' : '') +
           '" data-index="' + block.index + '" data-type="' + block.type + '" ' +
           'style="left:' + px(block.draw.from) + 'px;width:' +
             Math.max(px(block.draw.span), 4) + 'px;' +
             'top:' + top + 'px;height:' + ROW_HEIGHT + 'px" ' +
           'title="' + escapeHtml(title) + ' · ' + pageRange(block) +
             ' — click to open">' +
        '<div class="tl-fill" style="width:' + (fill * 100).toFixed(1) + '%"></div>' +
        '<div class="tl-block-body">' +
          '<div class="tl-block-label">' + escapeHtml(label) + '</div>' +
          '<div class="tl-block-title" data-act="title" ' +
               'title="Double-click to rename">' + escapeHtml(title) + '</div>' +
        '</div>' +
        (isAct
          ? '<div class="tl-resize" data-act="resize" ' +
            'title="Drag to set where the act ends — this moves the ' +
            'End of Act in the script"></div>'
          : '') +
      '</div>';
  }

  /* "Page 4" or "Pages 4–6", which is all a block's extent ever amounts to now
     that it is measured off the script. */
  function pageRange(block) {
    return block.span > 1
      ? 'Pages ' + block.page + '–' + block.lastPage
      : 'Page ' + block.page;
  }

  function laneHtml(lane, count, plan) {
    var mine = blocks.filter(function (b) { return b.el.lane === lane.id; });
    return '' +
      '<div class="tl-lane" data-lane="' + escapeHtml(lane.id) + '" ' +
           'style="height:' + plan.height + 'px">' +
        '<div class="tl-lane-track" style="width:' + px(count) + 'px">' +
          mine.map(blockHtml).join('') +
        '</div>' +
      '</div>';
  }

  function laneHeadHtml(lane, height) {
    return '' +
      '<div class="tl-lane-head" data-lane="' + escapeHtml(lane.id) + '" ' +
           'style="height:' + height + 'px">' +
        '<span class="tl-lane-name" contenteditable="true" data-act="lane-name" ' +
              'spellcheck="false">' + escapeHtml(lane.name) + '</span>' +
        (lanes.length > 1
          ? '<button type="button" class="tl-lane-remove" data-act="lane-remove" ' +
            'title="Remove this lane">×</button>'
          : '') +
      '</div>';
  }

  /* The read-only track at the bottom: where the written script actually sits. */
  function scriptTrackHtml(count) {
    var written = SW.estimatePageOf(elements);
    var last = written.length ? written[written.length - 1] : 1;
    var scenes = blocks.filter(function (b) { return b.type === 'scene_heading'; });

    var marks = scenes.map(function (block) {
      var start = (written[block.index] || 1) - 1;
      var lines = 0;
      for (var j = block.index; j < block.end; j++) lines += SW.estimateLines(elements[j]);
      var span = Math.max(lines / 55, 0.08);
      return '<div class="tl-script-scene" data-index="' + block.index + '" ' +
        'style="left:' + px(start) + 'px;width:' + Math.max(px(span), 4) + 'px" title="' +
        escapeHtml(block.title || 'Scene ' + block.number) + '"><span>' +
        block.number + '</span></div>';
    }).join('');

    return '' +
      '<div class="tl-script" style="width:' + px(count) + 'px">' +
        marks +
        '<div class="tl-script-end" style="left:' + px(last) + 'px" ' +
             'title="End of the written script"></div>' +
      '</div>';
  }

  T.render = function () {
    if (!host) return;
    buildBlocks();
    selected = selected.filter(function (index) { return !!blockAt(index); });
    var count = totalPages();

    /* Gridlines follow the same step as the ruler numbers — a line per page
       becomes an unreadable hatch once you are zoomed out past ~40 pages. */
    host.style.setProperty('--page-px', (labelStep() * pxPerPage()) + 'px');
    host.classList.toggle('is-dense', pxPerPage() < DENSE_PX);

    /* Keep the horizontal scroll position across re-renders. */
    var previous = host.querySelector('.tl-scroll');
    var scrollLeft = previous ? previous.scrollLeft : 0;
    var scrollTop = previous ? previous.scrollTop : 0;
    var drawnAt = pxPerPage();
    var plans = layoutLanes();


    host.innerHTML = '' +
      '<div class="tl-heads">' +
        /* The corner stays put with the ruler it sits above; only the lane
           names below it travel with the grid when it scrolls. */
        '<div class="tl-corner"></div>' +
        '<div class="tl-heads-list">' +
          lanes.map(function (lane, i) {
            return laneHeadHtml(lane, plans[i].height);
          }).join('') +
          '<div class="tl-lane-head is-script" style="height:' + LANE_MIN + 'px">' +
            '<span class="tl-lane-name is-static">Script</span>' +
          '</div>' +
        '</div>' +
        /* Pinned below the names, so it is there however far the lanes run. */
        '<button type="button" class="tl-add-lane" data-act="lane-add">＋ Lane</button>' +
      '</div>' +
      '<div class="tl-scroll" id="tl-scroll">' +
        '<div class="tl-grid" style="width:' + px(count) + 'px">' +
          rulerHtml(count) +
          lanes.map(function (lane, i) {
            return laneHtml(lane, count, plans[i]);
          }).join('') +
          '<div class="tl-lane is-script" style="height:' + LANE_MIN + 'px">' +
            scriptTrackHtml(count) +
          '</div>' +
        '</div>' +
      '</div>';

    var scroll = host.querySelector('.tl-scroll');
    if (scroll) {
      scroll.scrollLeft = scrollLeft;
      scroll.scrollTop = scrollTop;
      var list = host.querySelector('.tl-heads-list');
      if (list) list.style.transform = 'translateY(' + -scrollTop + 'px)';
    }

    /* The first draw has to guess the width it is drawing against, because the
       box it measures does not exist until that draw has happened. Now that it
       does, check the guess: if it was wrong the grid would stop short of the
       right-hand edge, so draw it again against the real width. Once only —
       the second pass measures the box it just made. */
    if (!redrawing && scroll && Math.abs(pxPerPage() - drawnAt) > 0.5) {
      redrawing = true;
      T.render();
      redrawing = false;
      return;
    }

    /* innerHTML threw the card away with everything else; put it back on the
       block it was showing, as long as that block is still there. */
    card = null;
    if (cardIndex >= 0 && !redrawing) {
      if (blockAt(cardIndex)) openCard(cardIndex);
      else closeCard();
    }
  };

  /* --- Editing blocks ----------------------------------------------------------- */

  function changeType(block, type) {
    var el = elements[block.index];
    if (!el) return;
    el.type = type;
    el.text = SW.normalizeText(type, el.text);
    callbacks.onChange(elements);
    T.render();
  }

  function deleteBlock(block) {
    var count = block.end - block.index;
    var label = block.title.trim() || SW.TYPE_LABEL[block.type];
    var extra = count > 1
      ? '\n\nThis also removes the ' + (count - 1) + ' element' +
        (count === 2 ? '' : 's') + ' underneath it — the scene\'s action and dialogue.'
      : '';
    if (!global.confirm('Delete “' + label + '”?' + extra)) return;

    elements.splice(block.index, count);
    if (!elements.length) elements.push(SW.newElement('scene_heading', ''));
    callbacks.onChange(elements);
    T.render();
  }

  /* A block added from the lanes goes into the script at the page it was asked
     for, which is the only place it could mean. */
  function addBlock(type, startAt, laneId) {
    var el = SW.newElement(type, '');
    el.lane = laneId || (lanes[0] && lanes[0].id);
    elements.push(el);
    SW.moveBlockToPage(elements, elements.length - 1, Math.round((startAt || 0) + 1));
    callbacks.onChange(elements);
    T.render();
  }

  /* --- Menus --------------------------------------------------------------------- */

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
          callbacks.onChange(elements);
          T.render();
        }
      });
    });

    items.push({ separator: true });
    items.push({
      label: 'Rename',
      disabled: multi,
      run: function () {
        var node = host.querySelector('.tl-block[data-index="' + block.index + '"]');
        if (node) beginEdit(node);
      }
    });
    items.push({
      label: 'Open in script',
      disabled: multi,
      run: function () { callbacks.onOpenInScript(block.index); }
    });
    items.push({ separator: true });
    items.push({
      label: multi ? 'Delete ' + many.length + ' blocks' : 'Delete',
      danger: true,
      hint: multi
        ? ''
        : (block.end - block.index > 1 ? '+ ' + (block.end - block.index - 1) + ' below' : ''),
      run: function () { if (multi) deleteSelected(); else deleteBlock(block); }
    });

    SW.contextMenu.open(x, y, items);
  }

  function laneMenu(laneId, atPage, x, y) {
    var lane = laneById(laneId);
    var items = [{ heading: lane ? lane.name : 'Lane' }];

    if (lane && atPage != null) {
      items.push({ heading: 'Add here' });
      ['new_act', 'sequence', 'scene_heading', 'outline_2'].forEach(function (type) {
        items.push({
          label: SW.TYPE_LABEL[type],
          run: function () { addBlock(type, atPage, laneId); }
        });
      });
      items.push({ separator: true });
    }

    items.push({
      label: 'Add a lane',
      run: function () {
        lanes.push(SW.newLane('Outline ' + (lanes.length + 1)));
        callbacks.onLanes(lanes);
        T.render();
      }
    });

    if (lane) {
      items.push({
        label: 'Rename lane',
        run: function () {
          T.render();
          var field = host.querySelector('.tl-lane-head[data-lane="' + laneId + '"] .tl-lane-name');
          if (field) {
            field.focus();
            var range = document.createRange();
            range.selectNodeContents(field);
            var sel = global.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
          }
        }
      });
      items.push({
        label: 'Delete lane',
        danger: true,
        disabled: lanes.length < 2,
        run: function () { removeLane(laneId); }
      });
    }

    SW.contextMenu.open(x, y, items);
  }

  function removeLane(id) {
    if (lanes.length < 2) return;
    var used = blocks.filter(function (b) { return b.el.lane === id; });
    if (used.length && !global.confirm('Remove this lane?\n\nIts ' + used.length +
        ' block' + (used.length === 1 ? '' : 's') + ' move to the first lane.')) return;
    lanes = lanes.filter(function (l) { return l.id !== id; });
    used.forEach(function (b) { b.el.lane = lanes[0].id; });
    callbacks.onLanes(lanes);
    callbacks.onChange(elements);
    T.render();
  }

  /* --- Dragging and resizing --------------------------------------------------- */

  /* --- Marquee ------------------------------------------------------------------ */

  /* Sweeping across empty lane space selects every block the sweep touches. */
  function marqueeRect() {
    return {
      left: Math.min(marquee.startX, marquee.x),
      right: Math.max(marquee.startX, marquee.x),
      top: Math.min(marquee.startY, marquee.y),
      bottom: Math.max(marquee.startY, marquee.y)
    };
  }

  function drawMarquee() {
    var grid = host.querySelector('.tl-grid');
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
    Array.prototype.forEach.call(host.querySelectorAll('.tl-block'), function (node) {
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

  function onPointerDown(e) {
    if (e.button === 2) return;      /* right-click opens the menu instead */
    if (e.target.closest && e.target.closest('.tl-card')) return;
    if (e.target.closest && e.target.closest('[contenteditable="true"]')) return;
    var handle = e.target.closest ? e.target.closest('[data-act="resize"]') : null;
    var node = e.target.closest ? e.target.closest('.tl-block') : null;

    if (!node) {
      /* Empty lane space: start a sweep. */
      var track = e.target.closest ? e.target.closest('.tl-lane, .tl-grid') : null;
      if (!track) return;
      closeCard();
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

    e.preventDefault();
    closeCard();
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
      moved: false
    };

    var target = handle || node;
    if (target.setPointerCapture) target.setPointerCapture(e.pointerId);
  }

  function laneUnder(clientY) {
    var nodes = host.querySelectorAll('.tl-lane[data-lane]');
    for (var i = 0; i < nodes.length; i++) {
      var box = nodes[i].getBoundingClientRect();
      if (clientY >= box.top && clientY <= box.bottom) {
        return nodes[i].getAttribute('data-lane');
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

    var dx = pages(e.clientX - drag.startX);
    drag.moved = drag.moved || Math.abs(e.clientX - drag.startX) > 2 ||
      Math.abs(e.clientY - drag.startY) > 2;

    /* Dragging an act's right edge sets the page the act ends on. */
    if (drag.mode === 'resize') {
      drag.lastPage = Math.max(drag.page, Math.round(drag.originLast + dx));
      drag.node.style.width =
        Math.max(px(drag.lastPage - drag.page + 1), 4) + 'px';
      return;
    }

    /* Pages are whole things, so the bar steps between them as it is dragged
       and lands exactly where it was shown. */
    drag.page = Math.max(1, Math.round(drag.originPage + dx));
    drag.lastPage = drag.page + (drag.originLast - drag.originPage);
    drag.node.style.left = px(drag.page - 1) + 'px';

    var lane = laneUnder(e.clientY);
    if (lane && lane !== drag.lane && canHold(lane, block.type)) {
      drag.lane = lane;
      block.el.lane = lane;
      var track = host.querySelector('.tl-lane[data-lane="' + lane + '"] .tl-lane-track');
      if (track) track.appendChild(drag.node);
    }
  }

  /* The first lane is the acts' own: an act is the shape of a whole stretch of
     the script, and reading that shape only works if nothing else is in the way.
     A script with no acts has no such claim on it. */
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
    var dropped = { page: drag.page, lastPage: drag.lastPage };
    if (drag.node) drag.node.classList.remove('is-dragging');
    drag = null;

    /* A click rather than a drag opens the block; holding a modifier gathers a
       selection instead, which is what the sweep and Delete work on. */
    if (!moved) {
      if (e.metaKey || e.ctrlKey || e.shiftKey) {
        closeCard();
        setSelection(isSelected(index)
          ? selected.filter(function (i) { return i !== index; })
          : selected.concat([index]));
      } else {
        setSelection([index]);
        if (cardIndex === index) closeCard();
        else openCard(index);
      }
      return;
    }
    /* Both gestures are edits to the screenplay: a move takes the block through
       the story, and an act's edge carries its End of Act with it. */
    if (mode === 'resize') SW.setActEnd(elements, index, dropped.lastPage);
    else SW.moveBlockToPage(elements, index, dropped.page);

    callbacks.onChange(elements);
    T.render();
  }

  /* --- Init --------------------------------------------------------------------- */

  T.init = function (options) {
    host = options.host;
    callbacks = options;

    host.addEventListener('pointerdown', onPointerDown);
    host.addEventListener('pointermove', onPointerMove);
    host.addEventListener('pointerup', onPointerUp);
    host.addEventListener('pointercancel', onPointerUp);

    host.addEventListener('contextmenu', function (e) {
      var node = e.target.closest ? e.target.closest('.tl-block') : null;
      if (node) {
        e.preventDefault();
        var index = parseInt(node.getAttribute('data-index'), 10);
        var block = blockAt(index);
        if (!block) return;
        /* Right-clicking outside the selection moves it here first. */
        if (!isSelected(index)) setSelection([index]);
        blockMenu(block, e.clientX, e.clientY);
        return;
      }

      var head = e.target.closest ? e.target.closest('.tl-lane-head[data-lane]') : null;
      if (head) {
        e.preventDefault();
        laneMenu(head.getAttribute('data-lane'), null, e.clientX, e.clientY);
        return;
      }

      var track = e.target.closest ? e.target.closest('.tl-lane[data-lane]') : null;
      if (track) {
        e.preventDefault();
        var box = track.getBoundingClientRect();
        var atPage = snap(pages(e.clientX - box.left + track.scrollLeft));
        laneMenu(track.getAttribute('data-lane'), atPage, e.clientX, e.clientY);
        return;
      }

      /* Anywhere else in the timeline: at least offer a new lane. */
      if (host.contains(e.target)) {
        e.preventDefault();
        laneMenu(null, null, e.clientX, e.clientY);
      }
    });

    /* Double-click a block to rename it in place; the read-only Script track
       below still jumps into the script. */
    host.addEventListener('dblclick', function (e) {
      var scene = e.target.closest ? e.target.closest('.tl-script-scene') : null;
      if (scene) {
        callbacks.onOpenInScript(parseInt(scene.getAttribute('data-index'), 10));
        return;
      }
      var node = e.target.closest ? e.target.closest('.tl-block') : null;
      if (node) beginEdit(node);
    });

    host.addEventListener('click', function (e) {
      var button = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!button) return;
      var act = button.getAttribute('data-act');

      /* The open card's own buttons. */
      if (act === 'card-close') { closeCard(); return; }
      if (act === 'card-script') {
        var open = cardIndex;
        closeCard();
        callbacks.onOpenInScript(open);
        return;
      }
      if (act === 'card-delete') {
        var target = blockAt(cardIndex);
        closeCard();
        if (target) deleteBlock(target);
        return;
      }

      if (act === 'lane-add') {
        lanes.push(SW.newLane('Outline ' + (lanes.length + 1)));
        callbacks.onLanes(lanes);
        T.render();
      } else if (act === 'lane-remove') {
        removeLane(button.closest('.tl-lane-head').getAttribute('data-lane'));
      }
    });

    host.addEventListener('input', function (e) {
      var field = e.target.closest
        ? e.target.closest('[data-act="card-title"], [data-act="card-summary"]')
        : null;
      if (field) {
        var block = blockAt(cardIndex);
        if (!block) return;
        if (field.getAttribute('data-act') === 'card-title') {
          block.el.text = SW.normalizeText(block.type, field.textContent || '');
          callbacks.onChange(elements);
          /* Only the one label changes, so the lanes are left alone and the
             caret stays where it is. */
          var node = host.querySelector('.tl-block[data-index="' + cardIndex + '"] .tl-block-title');
          if (node) node.textContent = block.el.text || SW.TYPE_LABEL[block.type];
        } else {
          setSummary(block, field.textContent || '');
          buildBlocks();
        }
        return;
      }

      var name = e.target.closest ? e.target.closest('[data-act="lane-name"]') : null;
      if (!name) return;
      var lane = laneById(name.closest('.tl-lane-head').getAttribute('data-lane'));
      if (!lane) return;
      lane.name = name.textContent || '';
      callbacks.onLanes(lanes);
    });

    host.addEventListener('keydown', function (e) {
      var name = e.target.closest ? e.target.closest('[data-act="lane-name"]') : null;
      if (name && (e.key === 'Enter' || e.key === 'Escape')) {
        e.preventDefault();
        name.blur();
        return;
      }

      var cardField = e.target.closest
        ? e.target.closest('[data-act="card-title"], [data-act="card-summary"]')
        : null;
      if (cardField) {
        if (e.key === 'Enter' && cardField.getAttribute('data-act') === 'card-title') {
          e.preventDefault();
          var summary = card && card.querySelector('[data-act="card-summary"]');
          if (summary) summary.focus();
        }
        if (e.key === 'Escape') { e.preventDefault(); closeCard(); }
        return;
      }

      var title = e.target.closest ? e.target.closest('.tl-block-title') : null;
      if (title && editing >= 0) {
        if (e.key === 'Enter') { e.preventDefault(); endEdit(title, true); }
        else if (e.key === 'Escape') { e.preventDefault(); endEdit(title, false); }
      }
    });

    host.addEventListener('focusout', function (e) {
      var title = e.target.closest ? e.target.closest('.tl-block-title') : null;
      if (title && editing >= 0) endEdit(title, true);
    });

    /* Delete works on the selection while the lanes are the thing on screen. */
    document.addEventListener('keydown', function (e) {
      if (!host || !host.offsetParent || editing >= 0) return;
      var active = document.activeElement;
      if (active && (active.isContentEditable ||
          /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelection(blocks.map(function (block) { return block.index; }));
        return;
      }
      if (e.key === 'Escape' && cardIsOpen()) { closeCard(); return; }
      if (!selected.length) return;
      if (e.key === 'Escape') { clearSelection(); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelected();
      }
    });

    /* Anywhere outside the lanes puts the open card away. */
    document.addEventListener('mousedown', function (e) {
      if (!cardIsOpen()) return;
      if (host.contains(e.target)) return;
      closeCard();
    }, true);

    /* Keep the lane names level with the lanes as the grid scrolls under the
       ruler, which stays where it is. */
    host.addEventListener('scroll', function (e) {
      if (!e.target.classList || !e.target.classList.contains('tl-scroll')) return;
      var list = host.querySelector('.tl-heads-list');
      if (list) list.style.transform = 'translateY(' + -e.target.scrollTop + 'px)';
      /* The card is pinned to the window, not the grid, so scrolling would
         leave it pointing at nothing. */
      if (cardIsOpen()) closeCard();
    }, true);
  };

  T.setData = function (nextElements, nextLanes) {
    if (nextElements !== elements) closeCard();
    elements = nextElements;
    lanes = nextLanes;
  };

  /* Zoom is "pages across the window", 10 out to 500, or 0 to fit the whole
     story to the window. Shared with the lanes strip over the script, so the
     two always show the same span. */
  T.setPagesVisible = function (next) {
    pagesVisible = next ? Math.max(MIN_VISIBLE, Math.min(MAX_VISIBLE, next)) : 0;
    if (host && lanes.length) T.render();
  };

  T.getPagesVisible = function () { return pagesVisible; };

  /* What the ruler actually spans right now — the setting, or the length of
     the story when it is set to fit. */
  T.effectivePages = function () { return Math.round(across()); };
  T.MIN_VISIBLE = MIN_VISIBLE;
  T.MAX_VISIBLE = MAX_VISIBLE;

  /* Slider position (0-100) <-> pages, on a log scale so the close-in end
     isn't compressed into the first few pixels. */
  T.sliderToPages = function (value) {
    var ratio = Math.max(0, Math.min(100, value)) / 100;
    return Math.round(MIN_VISIBLE * Math.pow(MAX_VISIBLE / MIN_VISIBLE, ratio));
  };

  T.pagesToSlider = function (value) {
    var ratio = Math.log(value / MIN_VISIBLE) / Math.log(MAX_VISIBLE / MIN_VISIBLE);
    return Math.round(Math.max(0, Math.min(1, ratio)) * 100);
  };
})(window);
