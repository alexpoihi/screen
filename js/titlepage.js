/* titlepage.js — the optional title page. It is a separate sheet above the
   script, edited in place, and it prints on its own page ahead of page 1. It
   never counts towards the script's page total. */
(function (global) {
  'use strict';

  var SW = global.SW;
  var T = SW.titlePage = {};

  var sheet = null;      /* the .paper wrapper that can be hidden */
  var fields = {};       /* field name -> contenteditable div */
  var addEpisode = null; /* the screen-only button that puts the line back */
  var onChange = function () {};
  var visible = false;
  var hasEpisode = true;

  function markEmpty(node) {
    if ((node.textContent || '').trim().length === 0) node.classList.add('is-empty');
    else node.classList.remove('is-empty');
  }

  /* The episode line is the one field that can be taken off the sheet entirely
     — a feature has no episode. Backspace on the empty line removes it; the
     ghost button under the title puts it back. */
  function showEpisode(next, focusIt) {
    hasEpisode = !!next;
    if (fields.episode) fields.episode.hidden = !hasEpisode;
    if (addEpisode) addEpisode.hidden = hasEpisode;
    if (hasEpisode && focusIt) T.focusField('episode');
  }

  T.init = function (options) {
    sheet = options.sheet;
    onChange = options.onChange || onChange;
    addEpisode = options.addEpisode || null;

    if (addEpisode) {
      addEpisode.addEventListener('click', function () {
        showEpisode(true, true);
        onChange('episode', T.getField('episode'));
      });
    }

    Array.prototype.forEach.call(options.root.querySelectorAll('.tp-field'), function (node) {
      fields[node.getAttribute('data-field')] = node;
      markEmpty(node);

      node.addEventListener('input', function () {
        markEmpty(node);
        onChange(node.getAttribute('data-field'), node.textContent || '');
      });

      /* Keep these single-line: Enter moves on rather than splitting the box. */
      node.addEventListener('keydown', function (e) {
        var name = node.getAttribute('data-field');

        /* Backspace on the empty episode line deletes the line itself, the way
           it would in a word processor. */
        if (e.key === 'Backspace' && name === 'episode' &&
            (node.textContent || '').length === 0) {
          e.preventDefault();
          showEpisode(false);
          T.focusField('title');
          onChange('episode', '');
          return;
        }

        if (e.key === 'Enter') {
          e.preventDefault();
          var order = SW.TITLE_FIELDS;
          var i = order.indexOf(name) + 1;
          /* Skip over the episode line when it has been deleted. */
          while (order[i] === 'episode' && !hasEpisode) i++;
          var next = order[i];
          if (next && fields[next]) fields[next].focus();
          else node.blur();
        }
      });

      node.addEventListener('paste', function (e) {
        e.preventDefault();
        var text = (e.clipboardData || global.clipboardData).getData('text/plain') || '';
        document.execCommand('insertText', false, text.replace(/[\r\n]+/g, ' '));
      });
    });
  };

  T.isVisible = function () {
    return visible;
  };

  T.setVisible = function (next) {
    visible = !!next;
    sheet.hidden = !visible;
  };

  T.read = function () {
    var data = { show: visible, hasEpisode: hasEpisode };
    SW.TITLE_FIELDS.forEach(function (name) {
      data[name] = fields[name] ? (fields[name].textContent || '').trim() : '';
    });
    /* A deleted line carries no text with it. */
    if (!hasEpisode) data.episode = '';
    return data;
  };

  T.write = function (data) {
    data = data || SW.newTitlePage();
    SW.TITLE_FIELDS.forEach(function (name) {
      if (!fields[name]) return;
      fields[name].textContent = data[name] || '';
      markEmpty(fields[name]);
    });
    showEpisode(data.hasEpisode !== false);
    T.setVisible(data.show);
  };

  /* Writes one field from outside — how the toolbar's title and author boxes
     keep the sheet in step. Setting textContent raises no input event, so this
     never bounces back at whoever called it. */
  T.setField = function (name, value) {
    var node = fields[name];
    if (!node) return;
    if ((node.textContent || '') === value) return;
    node.textContent = value;
    markEmpty(node);
  };

  T.getField = function (name) {
    return fields[name] ? (fields[name].textContent || '') : '';
  };

  /* The toolbar's title and author are the title page's own, so the pair are
     kept identical rather than one seeding the other once. */
  T.syncFromDoc = function (title, author) {
    T.setField('title', title);
    T.setField('author', author);
    return true;
  };

  T.focusField = function (name) {
    var node = fields[name] || fields.title;
    if (!node) return;
    node.focus();
    var range = document.createRange();
    range.selectNodeContents(node);
    range.collapse(false);
    var sel = global.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  };

  T.focusFirst = function () {
    T.focusField('title');
  };
})(window);
