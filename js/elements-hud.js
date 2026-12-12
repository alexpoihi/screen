/* elements-hud.js — hold Option (Alt on Windows and Linux: the same key, and
   the same `Alt` to the browser) to bring up the Elements list on the left,
   then press the bracketed key to switch the current line to that element.

   The panel only arms after the key has been held on its own for a moment, so a
   quick chord never sees it and once it is up its keys are consumed instead.
   Option is used rather than Cmd because Cmd is spoken for — ⌘S, ⌘P, ⌘Z — and
   because the same physical key does the job on every platform.

   Elements are a property of script lines, so the panel belongs to the script
   and nowhere else — `enabled` keeps it off the beat board, the outline, the
   notes and the library, where there is no line to change. */
(function (global) {
  'use strict';

  var SW = global.SW;
  var H = SW.elementsHud = {};

  var HOLD_MS = 380;

  var panel = null;
  var list = null;
  var onPick = function () {};
  var currentType = function () { return null; };
  var enabled = function () { return true; };

  var holdTimer = null;
  var open = false;
  var armed = false;      /* modifier is down and no other key has been pressed */

  function render() {
    list.innerHTML = SW.TYPES.map(function (type) {
      return '<li data-type="' + type + '"' +
        (SW.NON_PRINTING[type] ? ' class="is-nonprinting"' : '') + '>' +
        '<span class="elements-hud-key">[' + SW.TYPE_KEY[type] + ']</span>' +
        '<span class="elements-hud-name">' + SW.TYPE_LABEL[type] + '</span>' +
        '</li>';
    }).join('');
  }

  function highlight() {
    var type = currentType();
    Array.prototype.forEach.call(list.children, function (node) {
      node.classList.toggle('is-current', node.getAttribute('data-type') === type);
    });
  }

  function show() {
    if (open || !enabled()) return;
    open = true;
    panel.hidden = false;
    panel.setAttribute('aria-hidden', 'false');
    highlight();
  }

  function hide() {
    clearHold();
    armed = false;
    if (!open) return;
    open = false;
    panel.hidden = true;
    panel.setAttribute('aria-hidden', 'true');
  }

  function clearHold() {
    if (holdTimer) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
  }

  function isModifier(e) {
    return e.key === 'Alt';
  }

  /* Which key was struck, by its place on the keyboard rather than what it
     produced. Option+A on a Mac types "å", not "A", so the letter has to come
     from the key itself or none of the chords would match. */
  function struck(e) {
    var code = e.code || '';
    var letter = /^Key([A-Z])$/.exec(code);
    if (letter) return letter[1];
    var digit = /^Digit([0-9])$/.exec(code);
    if (digit) return digit[1];
    return (e.key || '').toUpperCase();
  }

  function onKeyDown(e) {
    if (isModifier(e)) {
      if (armed || open) return;        /* auto-repeat while held */
      if (!enabled()) return;           /* not the script: leave Option alone */
      armed = true;
      clearHold();
      holdTimer = setTimeout(function () {
        holdTimer = null;
        if (armed) show();
      }, HOLD_MS);
      return;
    }

    if (open) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        hide();
        return;
      }
      var type = SW.TYPE_BY_KEY[struck(e)];

      /* While the panel is up every key belongs to it. Letting one through
         would type the character Option makes of it — "ç", "ø" — into the
         script, which is never what holding the panel open was for. */
      e.preventDefault();
      e.stopPropagation();

      if (type) {
        hide();
        onPick(type);
      }
      return;
    }

    /* A key pressed before the panel appeared means this is an ordinary
       shortcut — stand down and let it through. */
    if (armed) {
      armed = false;
      clearHold();
    }
  }

  function onKeyUp(e) {
    if (isModifier(e)) hide();
  }

  H.init = function (options) {
    panel = options.panel;
    list = options.list;
    onPick = options.onPick || onPick;
    currentType = options.currentType || currentType;
    enabled = options.enabled || enabled;

    render();

    /* Capture phase, so the panel gets first refusal on the keystroke before
       the editor's own handlers see it. */
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('keyup', onKeyUp, true);
    global.addEventListener('blur', hide);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) hide();
    });

    list.addEventListener('mousedown', function (e) {
      var item = e.target.closest ? e.target.closest('li[data-type]') : null;
      if (!item) return;
      e.preventDefault();
      var type = item.getAttribute('data-type');
      hide();
      onPick(type);
    });
  };

  H.isOpen = function () {
    return open;
  };

  H.refresh = function () {
    if (open) highlight();
  };
})(window);
