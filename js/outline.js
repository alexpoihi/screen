/* outline.js — the outline editor. One row per structural element, each with
   its own summary line underneath, indented by depth and reorderable by drag.

   It is a view over the same element array the script uses, not a second copy:
   a row's title is the element's text, and its summary is the Summary element
   sitting directly beneath it, created the moment you type one. Dragging a row
   moves the whole block it heads — for a scene, that is the scene's action and
   dialogue too. */
(function (global) {
  'use strict';

  var SW = global.SW;
  var O = SW.outline = {};

  /* Which element types head an outline row, and how they are labelled. */
  var ROW_TYPES = {
    new_act: { label: 'Act', depth: 0 },
    end_of_act: { label: 'Act End', depth: 0 },
    sequence: { label: 'Sequence', depth: 1 },
    outline_1: { label: 'Outline', depth: 1 },
    outline_2: { label: 'Outline', depth: 2 },
    outline_3: { label: 'Outline', depth: 3 },
    scene_heading: { label: 'Scene', depth: 2 }
  };

  var list = null;
  var scroller = null;
  var countLabel = null;
  var callbacks = {};
  var elements = [];
  var pageOf = [];
  var rows = [];
  var drag = null;

  /* Element indices of the selected rows, and the row a shift-click extends
     from. Selection is cleared whenever the indices move under it. */
  var selected = [];
  var anchor = -1;
  var marquee = null;
  var marqueeNode = null;

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* --- Building rows -------------------------------------------------------- */

  /* Each row owns the elements from its heading up to the next heading. */
  function buildRows() {
    rows = [];
    var sceneNumber = 0;

    elements.forEach(function (el, index) {
      if (!ROW_TYPES[el.type]) return;
      if (el.type === 'scene_heading') sceneNumber++;
      rows.push({
        index: index,
        type: el.type,
        depth: ROW_TYPES[el.type].depth,
        label: ROW_TYPES[el.type].label,
        number: el.type === 'scene_heading' ? sceneNumber : null,
        title: el.text || '',
        summaryIndex: -1,
        summary: '',
        end: elements.length
      });
    });

    rows.forEach(function (row, i) {
      row.end = i + 1 < rows.length ? rows[i + 1].index : elements.length;

      /* A Summary directly beneath the heading is this row's description. */
      var next = elements[row.index + 1];
      if (next && next.type === 'summary') {
        row.summaryIndex = row.index + 1;
        row.summary = next.text || '';
      }

      /* Everything else in the block counts as written material. */
      var written = 0;
      for (var j = row.index + 1; j < row.end; j++) {
        if (SW.prints(elements[j].type)) written++;
      }
      row.written = written;
    });

    return rows;
  }

  function rowHtml(row) {
    var page = pageOf[row.index];
    var title = row.title.trim();
    var placeholder = row.type === 'scene_heading' ? 'INT. LOCATION - DAY' : row.label;

    return '' +
      '<li class="outline-row' + (isSelected(row.index) ? ' is-selected' : '') +
          '" data-index="' + row.index + '" data-type="' + row.type +
          '" data-depth="' + row.depth + '">' +
        '<button type="button" class="outline-grip" data-act="drag" ' +
                'aria-label="Reorder" title="Drag to reorder">⋮⋮</button>' +
        '<div class="outline-main">' +
          '<div class="outline-kicker">' +
            '<span class="outline-badge" data-type="' + row.type + '">' +
              escapeHtml(row.label) + (row.number ? ' ' + row.number : '') +
            '</span>' +
            (page ? '<span class="outline-page">p.' + page + '</span>' : '') +
            (row.written ? '<span class="outline-written">' + row.written +
              (row.written === 1 ? ' line' : ' lines') + '</span>' : '') +
          '</div>' +
          '<div class="outline-title" contenteditable="true" data-field="title" ' +
               'data-placeholder="' + escapeHtml(placeholder) + '" spellcheck="false">' +
            escapeHtml(title) +
          '</div>' +
          '<div class="outline-summary" contenteditable="true" data-field="summary" ' +
               'data-placeholder="Summary">' + escapeHtml(row.summary) + '</div>' +
        '</div>' +
        '<div class="outline-actions">' +
          '<button type="button" class="icon-button" data-act="script" ' +
                  'title="Open this in the script">Script</button>' +
          '<button type="button" class="icon-button is-danger" data-act="delete" ' +
                  'title="Delete this and everything under it">Delete</button>' +
        '</div>' +
      '</li>';
  }

  /* --- Selection ------------------------------------------------------------- */

  function isSelected(index) {
    return selected.indexOf(index) !== -1;
  }

  function setSelection(next) {
    selected = next.slice();
    paintSelection();
  }

  function clearSelection() {
    if (!selected.length) return;
    selected = [];
    anchor = -1;
    paintSelection();
  }

  /* Selection is only a class, so it is painted rather than re-rendered — a
     redraw would take the caret out of whichever field is being typed in. */
  function paintSelection() {
    Array.prototype.forEach.call(list.querySelectorAll('.outline-row'), function (node) {
      node.classList.toggle('is-selected',
        isSelected(parseInt(node.getAttribute('data-index'), 10)));
    });
    if (callbacks.onSelect) callbacks.onSelect(selected.length);
  }

  /* Every row between two rows, in row order rather than index order. */
  function rangeBetween(fromIndex, toIndex) {
    var a = -1, b = -1;
    rows.forEach(function (row, i) {
      if (row.index === fromIndex) a = i;
      if (row.index === toIndex) b = i;
    });
    if (a < 0 || b < 0) return [toIndex];
    if (a > b) { var swap = a; a = b; b = swap; }
    return rows.slice(a, b + 1).map(function (row) { return row.index; });
  }

  function selectedRows() {
    return rows.filter(function (row) { return isSelected(row.index); });
  }

  O.selectionCount = function () { return selected.length; };

  /* Deletes every selected row and everything beneath each of them. Rows never
     nest, so the blocks are disjoint and can be spliced from the bottom up. */
  function deleteSelected() {
    var chosen = selectedRows();
    if (!chosen.length) return;
    if (chosen.length === 1) { deleteRow(chosen[0]); return; }

    var extra = chosen.reduce(function (sum, row) {
      return sum + (row.end - row.index - 1);
    }, 0);
    var message = 'Delete ' + chosen.length + ' rows?' + (extra
      ? '\n\nThis also removes the ' + extra + ' element' + (extra === 1 ? '' : 's') +
        ' underneath them.'
      : '');
    if (!global.confirm(message)) return;

    chosen.slice().sort(function (a, b) { return b.index - a.index; })
      .forEach(function (row) { elements.splice(row.index, row.end - row.index); });

    if (!elements.length) elements.push(SW.newElement('scene_heading', ''));
    clearSelection();
    commit();
  }

  O.render = function () {
    buildRows();

    /* Rows that are no longer there can't stay selected. */
    selected = selected.filter(function (index) { return !!rowAt(index); });

    if (!rows.length) {
      list.innerHTML = '<div class="board-empty">' +
        '<h2>No outline yet</h2>' +
        '<p>Add an act, a sequence or a scene to start shaping the story — or ' +
        'send beats over from the beat board.</p>' +
        '<button type="button" class="primary" data-act="add" data-type="scene_heading">' +
        'Add a scene</button></div>';
    } else {
      list.innerHTML = rows.map(rowHtml).join('');
    }

    if (countLabel) {
      var scenes = rows.filter(function (r) { return r.type === 'scene_heading'; }).length;
      countLabel.textContent = rows.length
        ? rows.length + (rows.length === 1 ? ' row' : ' rows') + ' · ' +
          scenes + (scenes === 1 ? ' scene' : ' scenes')
        : '';
    }
  };

  /* --- Editing --------------------------------------------------------------- */

  function rowAt(index) {
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].index === index) return rows[i];
    }
    return null;
  }

  function commit() {
    callbacks.onChange(elements);
    O.render();
  }

  /* Writes the summary back, adding or removing the Summary element as needed. */
  function setSummary(row, text) {
    var trimmed = text.trim();

    if (row.summaryIndex >= 0) {
      if (trimmed) {
        elements[row.summaryIndex].text = text;
      } else {
        elements.splice(row.summaryIndex, 1);
      }
    } else if (trimmed) {
      elements.splice(row.index + 1, 0, SW.newElement('summary', text));
    }
  }

  function addRow(type, afterRow) {
    var at = afterRow ? afterRow.end : elements.length;
    var fresh = [SW.newElement(type, '')];
    elements.splice.apply(elements, [at, 0].concat(fresh));
    callbacks.onChange(elements);
    O.render();

    var node = list.querySelector('.outline-row[data-index="' + at + '"]');
    if (node) {
      node.scrollIntoView({ block: 'nearest' });
      focusField(node.querySelector('[data-field="title"]'));
    }
  }

  function deleteRow(row) {
    var count = row.end - row.index;
    var label = row.title.trim() || row.label;
    var extra = count > 1 ? '\n\nThis also removes the ' + (count - 1) +
      ' element' + (count === 2 ? '' : 's') + ' underneath it.' : '';
    if (!global.confirm('Delete “' + label + '”?' + extra)) return;
    elements.splice(row.index, count);
    if (!elements.length) elements.push(SW.newElement('scene_heading', ''));
    commit();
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

  /* --- Reordering ------------------------------------------------------------ */

  /* Moves a row's whole block so it sits before the block that currently starts
     at `beforeRowIndex` (or to the end when that is null). */
  function moveBlock(row, beforeRow) {
    var block = elements.splice(row.index, row.end - row.index);

    var target;
    if (!beforeRow) {
      target = elements.length;
    } else {
      /* After the splice, indices past the removed block have shifted down. */
      target = beforeRow.index;
      if (beforeRow.index > row.index) target -= block.length;
    }

    elements.splice.apply(elements, [target, 0].concat(block));
    commit();
  }

  function clearDropMarkers() {
    Array.prototype.forEach.call(list.querySelectorAll('.outline-row'), function (node) {
      node.classList.remove('is-drop-before', 'is-drop-after', 'is-dragging');
    });
  }

  /* --- Marquee selection ------------------------------------------------------ */

  /* Sweeping the pointer across the rows selects them, the way a file list
     does. It starts anywhere that isn't a field or a button, so a plain click
     on a row selects it and a drag from the same place selects the sweep. */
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
      (scroller || list).appendChild(marqueeNode);
    }
    var box = marqueeRect();
    var host = (scroller || list).getBoundingClientRect();
    var offsetX = (scroller ? scroller.scrollLeft : 0) - host.left;
    var offsetY = (scroller ? scroller.scrollTop : 0) - host.top;
    marqueeNode.style.left = (box.left + offsetX) + 'px';
    marqueeNode.style.top = (box.top + offsetY) + 'px';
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
    Array.prototype.forEach.call(list.querySelectorAll('.outline-row'), function (node) {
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
    var grip = e.target.closest ? e.target.closest('[data-act="drag"]') : null;
    if (grip) {
      var node = grip.closest('.outline-row');
      if (!node) return;

      e.preventDefault();
      drag = {
        index: parseInt(node.getAttribute('data-index'), 10),
        pointerId: e.pointerId,
        target: null,
        atEnd: false
      };
      node.classList.add('is-dragging');
      grip.setPointerCapture(e.pointerId);
      return;
    }

    if (e.button === 2) return;                      /* right-click opens the menu */
    if (!e.target.closest) return;
    if (e.target.closest('[data-field], [data-act], button, input, select')) return;

    marquee = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      row: e.target.closest('.outline-row'),
      additive: e.metaKey || e.ctrlKey,
      shift: e.shiftKey,
      base: selected.slice(),
      active: false
    };
    if (list.setPointerCapture) list.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e) {
    if (marquee && e.pointerId === marquee.pointerId) {
      marquee.x = e.clientX;
      marquee.y = e.clientY;
      if (!marquee.active &&
          (Math.abs(marquee.x - marquee.startX) > 4 || Math.abs(marquee.y - marquee.startY) > 4)) {
        marquee.active = true;
      }
      if (marquee.active) {
        e.preventDefault();
        drawMarquee();
        applyMarquee();
      }
      return;
    }

    if (!drag || e.pointerId !== drag.pointerId) return;

    var nodes = Array.prototype.slice.call(list.querySelectorAll('.outline-row'));
    var dropBefore = null;

    for (var i = 0; i < nodes.length; i++) {
      var box = nodes[i].getBoundingClientRect();
      if (e.clientY < box.top + box.height / 2) {
        dropBefore = parseInt(nodes[i].getAttribute('data-index'), 10);
        break;
      }
    }

    drag.target = dropBefore;
    drag.atEnd = dropBefore === null;

    clearDropMarkers();
    var dragNode = list.querySelector('.outline-row[data-index="' + drag.index + '"]');
    if (dragNode) dragNode.classList.add('is-dragging');

    if (dropBefore !== null) {
      var marker = list.querySelector('.outline-row[data-index="' + dropBefore + '"]');
      if (marker) marker.classList.add('is-drop-before');
    } else if (nodes.length) {
      nodes[nodes.length - 1].classList.add('is-drop-after');
    }
  }

  function onPointerUp(e) {
    if (marquee && e.pointerId === marquee.pointerId) {
      var swept = marquee;
      marquee = null;
      removeMarquee();

      if (swept.active) {
        if (selected.length) anchor = selected[selected.length - 1];
        return;
      }

      /* A plain click: on a row it selects it, on empty list it clears. */
      var index = swept.row ? parseInt(swept.row.getAttribute('data-index'), 10) : -1;
      if (index < 0) { clearSelection(); return; }

      if (swept.shift && anchor >= 0) {
        setSelection(rangeBetween(anchor, index));
      } else if (swept.additive) {
        setSelection(isSelected(index)
          ? selected.filter(function (i) { return i !== index; })
          : selected.concat([index]));
        anchor = index;
      } else {
        setSelection([index]);
        anchor = index;
      }
      return;
    }

    if (!drag || e.pointerId !== drag.pointerId) return;
    var moved = drag;
    drag = null;
    clearDropMarkers();

    var row = rowAt(moved.index);
    if (!row) return;

    var beforeRow = moved.target === null ? null : rowAt(moved.target);
    if (beforeRow && beforeRow.index === row.index) return;      /* dropped on itself */
    /* Dropping just below itself is also a no-op. */
    if (beforeRow && beforeRow.index === row.end) return;

    moveBlock(row, beforeRow);
  }

  /* --- Init ------------------------------------------------------------------ */

  /* Right-click a row for the same actions the lanes view offers. With more
     than one row selected the menu acts on all of them. */
  function rowMenu(row, x, y) {
    var many = selectedRows();
    var multi = many.length > 1 && isSelected(row.index);
    var targets = multi ? many : [row];

    var items = [{ heading: multi ? many.length + ' rows selected' : 'Change to' }];
    if (multi) items.push({ heading: 'Change to' });

    ['new_act', 'sequence', 'scene_heading', 'outline_1', 'outline_2', 'outline_3', 'end_of_act']
      .forEach(function (type) {
        items.push({
          label: SW.TYPE_LABEL[type],
          checked: targets.every(function (r) { return r.type === type; }),
          run: function () {
            targets.forEach(function (r) {
              elements[r.index].type = type;
              elements[r.index].text = SW.normalizeText(type, elements[r.index].text);
            });
            callbacks.onChange(elements);
            O.render();
          }
        });
      });

    items.push({ separator: true });
    items.push({
      label: 'Open in script',
      disabled: multi,
      run: function () { callbacks.onOpenInScript(row.index); }
    });
    items.push({ separator: true });
    items.push({
      label: multi ? 'Delete ' + many.length + ' rows' : 'Delete',
      danger: true,
      hint: multi
        ? ''
        : (row.end - row.index > 1 ? '+ ' + (row.end - row.index - 1) + ' below' : ''),
      run: function () { if (multi) deleteSelected(); else deleteRow(row); }
    });

    SW.contextMenu.open(x, y, items);
  }

  O.init = function (options) {
    list = options.list;
    scroller = options.scroller || null;
    countLabel = options.count;
    callbacks = options;

    list.addEventListener('contextmenu', function (e) {
      var node = e.target.closest ? e.target.closest('.outline-row') : null;
      if (!node) return;
      e.preventDefault();
      var index = parseInt(node.getAttribute('data-index'), 10);
      var row = rowAt(index);
      if (!row) return;
      /* Right-clicking outside the selection moves it here first. */
      if (!isSelected(index)) { setSelection([index]); anchor = index; }
      rowMenu(row, e.clientX, e.clientY);
    });

    list.addEventListener('pointerdown', onPointerDown);
    list.addEventListener('pointermove', onPointerMove);
    list.addEventListener('pointerup', onPointerUp);
    list.addEventListener('pointercancel', onPointerUp);

    list.addEventListener('input', function (e) {
      var field = e.target.closest ? e.target.closest('[data-field]') : null;
      if (!field) return;
      var node = field.closest('.outline-row');
      var row = rowAt(parseInt(node.getAttribute('data-index'), 10));
      if (!row) return;

      if (field.getAttribute('data-field') === 'title') {
        elements[row.index].text = SW.normalizeText(row.type, field.textContent || '');
        row.title = elements[row.index].text;
        callbacks.onChange(elements);
      } else {
        setSummary(row, field.textContent || '');
        callbacks.onChange(elements);
        /* Re-derive indices without redrawing, so the caret stays put. */
        buildRows();
      }
    });

    list.addEventListener('keydown', function (e) {
      var field = e.target.closest ? e.target.closest('[data-field]') : null;
      if (!field) return;
      if (e.key === 'Escape') clearSelection();
      if (e.key === 'Enter') {
        e.preventDefault();
        if (field.getAttribute('data-field') === 'title') {
          focusField(field.closest('.outline-main').querySelector('[data-field="summary"]'));
        } else {
          field.blur();
        }
      }
      if (e.key === 'Escape') field.blur();
    });

    list.addEventListener('click', function (e) {
      var button = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!button) return;
      var act = button.getAttribute('data-act');
      if (act === 'drag') return;

      if (act === 'add') {
        addRow(button.getAttribute('data-type') || 'scene_heading', null);
        return;
      }

      var node = button.closest('.outline-row');
      if (!node) return;
      var row = rowAt(parseInt(node.getAttribute('data-index'), 10));
      if (!row) return;

      if (act === 'script') callbacks.onOpenInScript(row.index);
      else if (act === 'delete') deleteRow(row);
    });

    /* The list can't hold focus itself, so its keys are picked up on the
       document and only acted on while it is the thing on screen. */
    document.addEventListener('keydown', function (e) {
      if (!list || !list.offsetParent) return;
      var active = document.activeElement;
      if (active && (active.isContentEditable ||
          /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelection(rows.map(function (row) { return row.index; }));
        anchor = rows.length ? rows[rows.length - 1].index : -1;
        return;
      }
      if (!selected.length) return;
      if (e.key === 'Escape') { clearSelection(); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelected();
      }
    });
  };

  O.setData = function (nextElements, nextPageOf) {
    elements = nextElements;
    pageOf = nextPageOf || SW.estimatePageOf(nextElements);
  };

  O.addRowOfType = function (type) {
    addRow(type, rows.length ? rows[rows.length - 1] : null);
  };

  /* Beat board hand-off: an act card becomes an act heading, and a beat becomes
     an outline row with its summary under it. */
  O.appendFromBeat = function (beat) {
    if (beat.kind === 'act') {
      elements.push(SW.newElement('new_act', (beat.title || '').trim() || 'NEW ACT'));
      callbacks.onChange(elements);
      return;
    }

    var title = (beat.title || '').trim() || 'New beat';
    elements.push(SW.newElement('outline_2', title));
    if ((beat.text || '').trim()) {
      elements.push(SW.newElement('summary', beat.text.trim()));
    }
    callbacks.onChange(elements);
  };
})(window);
