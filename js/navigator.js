/* navigator.js — the right-hand panel: every structural element in the script
   (acts, sequences, outline headings and scene headings) as a clickable list,
   with the page each one falls on. */
(function (global) {
  'use strict';

  var SW = global.SW;
  var N = SW.navigator = {};

  var panel = null;
  var list = null;
  var foot = null;
  var button = null;
  var onJump = function () {};
  var visible = false;
  var rows = [];         /* { index, depth, type, text, page } */

  N.init = function (options) {
    panel = options.panel;
    list = options.list;
    foot = options.foot;
    button = options.button;
    onJump = options.onJump || onJump;

    list.addEventListener('click', function (e) {
      var item = e.target.closest ? e.target.closest('.nav-item') : null;
      if (!item) return;
      onJump(parseInt(item.getAttribute('data-index'), 10));
    });
  };

  N.isVisible = function () {
    return visible;
  };

  N.setVisible = function (next) {
    visible = !!next;
    panel.hidden = !visible;
    if (button) button.setAttribute('aria-pressed', String(visible));
  };

  /* Builds the list from the element array plus the page map from the editor. */
  N.render = function (elements, pageOf) {
    rows = [];
    var sceneNumber = 0;

    elements.forEach(function (el, index) {
      var depth = SW.NAV_TYPES[el.type];
      if (depth === undefined) return;

      var label = (el.text || '').trim();
      if (el.type === 'scene_heading') {
        sceneNumber++;
        rows.push({
          index: index,
          depth: depth,
          type: el.type,
          number: String(sceneNumber),
          text: label || '(untitled scene)',
          page: pageOf[index] || 1
        });
      } else {
        rows.push({
          index: index,
          depth: depth,
          type: el.type,
          number: '',
          text: label || SW.TYPE_LABEL[el.type],
          page: pageOf[index] || 1
        });
      }
    });

    if (!visible) { updateFoot(elements, sceneNumber); return; }

    if (!rows.length) {
      list.innerHTML = '<div class="nav-empty">No scenes yet.<br>' +
        'Scene headings, acts and outline headings show up here as you write.</div>';
      updateFoot(elements, sceneNumber);
      return;
    }

    var html = rows.map(function (row) {
      var name = (row.number ? 'Scene ' + row.number + ', ' : '') +
        row.text + ', page ' + row.page;
      return '<button type="button" class="nav-item" data-index="' + row.index +
        '" data-depth="' + row.depth + '" aria-label="' + escapeHtml(name) + '">' +
        '<span class="nav-item-no">' + escapeHtml(row.number) + '</span>' +
        '<span class="nav-item-text">' + escapeHtml(row.text) + '</span>' +
        '<span class="nav-item-page">' + row.page + '</span>' +
        '</button>';
    }).join('');

    list.innerHTML = html;
    updateFoot(elements, sceneNumber);
  };

  function updateFoot(elements, scenes) {
    if (!foot) return;
    var words = 0;
    elements.forEach(function (el) {
      if (!SW.prints(el.type)) return;
      var t = (el.text || '').trim();
      if (t) words += t.split(/\s+/).length;
    });
    foot.textContent = scenes + (scenes === 1 ? ' scene' : ' scenes') +
      ' · ' + words.toLocaleString() + (words === 1 ? ' word' : ' words');
  }

  /* Highlights the row the caret is currently inside or below. */
  N.setCurrent = function (elementIndex) {
    if (!visible || !rows.length) return null;

    var current = null;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].index <= elementIndex) current = rows[i];
      else break;
    }

    Array.prototype.forEach.call(list.children, function (node) {
      if (!node.classList || !node.classList.contains('nav-item')) return;
      var isCurrent = current && parseInt(node.getAttribute('data-index'), 10) === current.index;
      node.classList.toggle('is-current', !!isCurrent);
    });

    return current;
  };

  /* The scene the caret sits in, for the story bar. Works whether or not the
     panel is open. */
  N.sceneAt = function (elements, elementIndex) {
    var number = 0;
    var found = null;
    for (var i = 0; i < elements.length; i++) {
      if (elements[i].type !== 'scene_heading') continue;
      if (i > elementIndex) break;
      number++;
      found = { number: number, text: (elements[i].text || '').trim(), index: i };
    }
    var total = number;
    for (var j = Math.max(elementIndex + 1, 0); j < elements.length; j++) {
      if (elements[j].type === 'scene_heading') total++;
    }
    return { current: found, total: total };
  };

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
})(window);
