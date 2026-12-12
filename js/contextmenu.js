/* contextmenu.js — one right-click menu shared by the outline lanes, the
   lane headers, the beat board, the notepad and the script.

   Items are plain objects: { label, run } for an action, { separator: true }
   for a rule, `checked` to show a tick, `danger` to colour it as destructive,
   `disabled` to grey it out, and `hint` for a note down the right-hand side.

   An item with its own `items` array is a submenu: it opens a second panel
   beside itself on hover. Only one level deep, which is all any of these menus
   has ever needed. */
(function (global) {
  'use strict';

  var SW = global.SW;
  var M = SW.contextMenu = {};

  var node = null;
  var sub = null;
  var items = [];
  var subItems = [];
  var closeTimer = null;

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function rowsHtml(list) {
    return list.map(function (item, i) {
      if (item.separator) return '<div class="ctx-sep"></div>';
      if (item.heading) return '<div class="ctx-heading">' + escapeHtml(item.heading) + '</div>';
      return '<div class="ctx-item' +
        (item.disabled ? ' is-disabled' : '') +
        (item.danger ? ' is-danger' : '') +
        (item.checked ? ' is-checked' : '') +
        (item.items ? ' is-parent' : '') +
        '" data-i="' + i + '">' +
        '<span class="ctx-tick">' + (item.checked ? '✓' : '') + '</span>' +
        '<span class="ctx-label">' + escapeHtml(item.label) + '</span>' +
        (item.hint ? '<span class="ctx-hint">' + escapeHtml(item.hint) + '</span>' : '') +
        (item.items ? '<span class="ctx-arrow">›</span>' : '') +
        '</div>';
    }).join('');
  }

  /* Puts a panel where it was asked for, flipped back into the window at the
     edges rather than overflowing it. */
  function place(panel, left, top, flipLeft) {
    var box = panel.getBoundingClientRect();
    if (left + box.width > global.innerWidth - 8) left = flipLeft - box.width;
    if (top + box.height > global.innerHeight - 8) {
      top = global.innerHeight - box.height - 8;
    }
    panel.style.left = Math.max(8, left) + 'px';
    panel.style.top = Math.max(8, top) + 'px';
  }

  /* --- The submenu ---------------------------------------------------------- */

  function openSub(row, item) {
    cancelClose();
    if (sub.getAttribute('data-for') === row.getAttribute('data-i') && !sub.hidden) return;

    subItems = (item.items || []).filter(Boolean);
    if (!subItems.length) { closeSub(); return; }

    sub.setAttribute('data-for', row.getAttribute('data-i'));
    sub.innerHTML = rowsHtml(subItems);
    sub.hidden = false;

    Array.prototype.forEach.call(node.querySelectorAll('.is-open'), function (other) {
      other.classList.remove('is-open');
    });
    row.classList.add('is-open');

    /* Overlap the parent by a couple of pixels so the pointer never crosses a
       gap on its way across. */
    var box = row.getBoundingClientRect();
    place(sub, box.right - 2, box.top - 4, box.left + 2);
  }

  function closeSub() {
    cancelClose();
    if (!sub || sub.hidden) return;
    sub.hidden = true;
    sub.removeAttribute('data-for');
    subItems = [];
    Array.prototype.forEach.call(node.querySelectorAll('.is-open'), function (other) {
      other.classList.remove('is-open');
    });
  }

  /* Crossing a row or two on the way to the submenu shouldn't shut it, so the
     close waits a moment and anything landing back on either panel cancels it. */
  function closeSubSoon() {
    cancelClose();
    closeTimer = global.setTimeout(closeSub, 240);
  }

  function cancelClose() {
    if (closeTimer) { global.clearTimeout(closeTimer); closeTimer = null; }
  }

  /* --- Building ------------------------------------------------------------- */

  function panel(className) {
    var el = document.createElement('div');
    el.className = className;
    el.hidden = true;
    document.body.appendChild(el);
    return el;
  }

  function run(list, row) {
    var item = list[parseInt(row.getAttribute('data-i'), 10)];
    if (!item) return;
    if (item.items) return;            /* a parent is opened, never run */
    M.close();
    if (item.run) item.run();
  }

  function build() {
    if (node) return;
    node = panel('ctx-menu');
    sub = panel('ctx-menu ctx-sub');

    node.addEventListener('mousedown', function (e) {
      var row = e.target.closest ? e.target.closest('[data-i]') : null;
      if (!row || row.classList.contains('is-disabled')) return;
      e.preventDefault();
      var item = items[parseInt(row.getAttribute('data-i'), 10)];
      /* Clicking a parent opens it, for anyone who doesn't hover first. */
      if (item && item.items) { openSub(row, item); return; }
      run(items, row);
    });

    sub.addEventListener('mousedown', function (e) {
      var row = e.target.closest ? e.target.closest('[data-i]') : null;
      if (!row || row.classList.contains('is-disabled')) return;
      e.preventDefault();
      run(subItems, row);
    });

    node.addEventListener('mouseover', function (e) {
      var row = e.target.closest ? e.target.closest('[data-i]') : null;
      if (!row) return;
      var item = items[parseInt(row.getAttribute('data-i'), 10)];
      if (item && item.items) openSub(row, item);
      else closeSubSoon();
    });

    sub.addEventListener('mouseover', cancelClose);

    /* Close on anything that isn't a click inside either panel. */
    document.addEventListener('mousedown', function (e) {
      if (node.hidden) return;
      if (node.contains(e.target) || sub.contains(e.target)) return;
      M.close();
    }, true);

    document.addEventListener('keydown', function (e) {
      if (!node.hidden && e.key === 'Escape') {
        e.preventDefault();
        if (!sub.hidden) closeSub();
        else M.close();
      }
    });

    global.addEventListener('blur', M.close);
    global.addEventListener('resize', M.close);
    document.addEventListener('scroll', M.close, true);
  }

  M.open = function (x, y, list) {
    build();
    closeSub();
    items = (list || []).filter(Boolean);
    if (!items.length) return;

    node.innerHTML = rowsHtml(items);
    node.hidden = false;
    place(node, x, y, x);
  };

  M.close = function () {
    closeSub();
    if (node) node.hidden = true;
    items = [];
  };

  M.isOpen = function () {
    return !!node && !node.hidden;
  };
})(window);
