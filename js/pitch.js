/* pitch.js — the pitch page: the document a script is sold with.

   It is a sheet rather than a form, because that is what leaves the room — a
   heading and a few paragraphs per section, laid out on the page it will be
   printed on. Under each heading sit the questions a producer will ask, which
   fade as soon as the section has been answered.

   The sections themselves live in model.js, along with the templates, which are
   only orderings of them; every section keeps whatever was written in it even
   while a template leaves it out, so changing template never costs work. */
(function (global) {
  'use strict';

  var SW = global.SW;
  var P = SW.pitch = {};

  var host = null;           /* the sheet the pitch is written on */
  var templateSelect = null;
  var promptsButton = null;
  var countLabel = null;
  var hintLabel = null;
  var callbacks = {};

  var pitch = SW.newPitch();
  var heading = { title: '', author: '' };
  var showPrompts = true;

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function template() {
    return SW.pitchTemplate(pitch.template);
  }

  /* --- Rendering ------------------------------------------------------------- */

  function sectionHtml(section) {
    var text = pitch.fields[section.id] || '';

    return '' +
      '<section class="pitch-section' + (text.trim() ? ' is-answered' : '') + '" ' +
              'data-id="' + escapeHtml(section.id) + '">' +
        '<h2 class="pitch-label">' + escapeHtml(section.label) +
          '<span class="pitch-hint-line">' + escapeHtml(section.hint) + '</span>' +
        '</h2>' +
        '<ul class="pitch-prompts">' +
          section.prompts.map(function (prompt) {
            return '<li>' + escapeHtml(prompt) + '</li>';
          }).join('') +
        '</ul>' +
        '<div class="pitch-field" contenteditable="true" data-field="' +
             escapeHtml(section.id) + '" data-placeholder="' +
             escapeHtml(section.placeholder) + '" role="textbox" aria-multiline="true" ' +
             'aria-label="' + escapeHtml(section.label) + '">' + escapeHtml(text) + '</div>' +
      '</section>';
  }

  P.render = function () {
    if (!host) return;

    var current = template();
    var title = (heading.title || '').trim();
    var author = (heading.author || '').trim();

    host.innerHTML = '' +
      '<header class="pitch-head">' +
        '<div class="pitch-kicker">Pitch</div>' +
        '<h1 class="pitch-title">' + escapeHtml(title || 'Untitled') + '</h1>' +
        (author ? '<div class="pitch-byline">by ' + escapeHtml(author) + '</div>' : '') +
      '</header>' +
      current.sections.map(function (id) {
        var section = SW.pitchSection(id);
        return section ? sectionHtml(section) : '';
      }).join('');

    host.classList.toggle('is-prompts-off', !showPrompts);
    if (hintLabel) hintLabel.textContent = current.hint;
    if (templateSelect) templateSelect.value = current.id;
    if (promptsButton) promptsButton.setAttribute('aria-pressed', String(showPrompts));
    updateCount();
  };

  function updateCount() {
    if (!countLabel) return;
    var stats = SW.pitchStats(pitch);
    countLabel.textContent = stats.answered + ' of ' + stats.total + ' · ' +
      stats.words + (stats.words === 1 ? ' word' : ' words');
  }

  function fieldNode(id) {
    return host.querySelector('.pitch-field[data-field="' + id + '"]');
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

  /* --- Changes ---------------------------------------------------------------- */

  function setTemplate(id) {
    pitch.template = SW.pitchTemplate(id).id;
    callbacks.onChange(pitch);
    P.render();
  }

  function setPrompts(next) {
    showPrompts = !!next;
    host.classList.toggle('is-prompts-off', !showPrompts);
    if (promptsButton) promptsButton.setAttribute('aria-pressed', String(showPrompts));
    try {
      global.localStorage.setItem('screenwriter.pitchPrompts', showPrompts ? '1' : '0');
    } catch (e) { /* ignore */ }
  }

  /* Fills in what the script already knows — who speaks, what the outline says
     happens, how long it runs — leaving anything already written alone. Says
     what it did, because a page that changes under you without a word is worse
     than one that does nothing. */
  function drawFromScript() {
    var found = callbacks.fromScript ? (callbacks.fromScript() || {}) : {};
    var asked = template().sections;
    var filled = [];
    var held = 0;

    asked.forEach(function (id) {
      if (found[id] == null) return;
      if ((pitch.fields[id] || '').trim()) { held++; return; }
      pitch.fields[id] = found[id];
      filled.push(SW.pitchSection(id).label);
    });

    if (filled.length) {
      callbacks.onChange(pitch);
      P.render();
    }

    if (!filled.length && !held) {
      return 'Nothing to bring over yet — write some scene summaries in the ' +
        'Outline, or a few scenes in the Script.';
    }
    if (!filled.length) {
      return 'Everything the script could fill in is already written.';
    }
    return 'Filled ' + filled.join(', ') + ' from the script' +
      (held ? ' — what was already written was left alone.' : '.');
  }

  /* --- The pitch as plain text -------------------------------------------------
     What goes into an email, and what the Copy button puts on the clipboard.
     Only the sections this template asks for, and only the ones with something
     in them: a heading with nothing under it reads as an omission. */
  P.toText = function () {
    var out = [];
    var title = (heading.title || 'Untitled').trim().toUpperCase();
    out.push(title);
    if ((heading.author || '').trim()) out.push('by ' + heading.author.trim());
    out.push('');
    out.push('PITCH');
    out.push('');

    template().sections.forEach(function (id) {
      var section = SW.pitchSection(id);
      var text = (pitch.fields[id] || '').trim();
      if (!section || !text) return;
      out.push('');
      out.push(section.label.toUpperCase());
      out.push('');
      out.push(text);
    });

    return out.join('\n') + '\n';
  };

  /* --- Init --------------------------------------------------------------------- */

  P.init = function (options) {
    host = options.host;
    templateSelect = options.template;
    promptsButton = options.prompts;
    countLabel = options.count;
    hintLabel = options.hint;
    callbacks = options;

    templateSelect.innerHTML = SW.PITCH_TEMPLATES.map(function (t) {
      return '<option value="' + t.id + '">' + escapeHtml(t.label) + '</option>';
    }).join('');

    templateSelect.addEventListener('change', function () {
      setTemplate(templateSelect.value);
    });

    /* innerText rather than textContent: a section is several paragraphs and
       the line breaks between them are the writer's, not the browser's. The
       non-breaking spaces contenteditable leaves behind go back to ordinary
       ones, so what is copied out of here is text and nothing else. */
    host.addEventListener('input', function (e) {
      var field = e.target.closest ? e.target.closest('[data-field]') : null;
      if (!field) return;
      var id = field.getAttribute('data-field');
      pitch.fields[id] = field.innerText.replace(/\u00a0/g, ' ');
      field.closest('.pitch-section')
        .classList.toggle('is-answered', !!pitch.fields[id].trim());
      updateCount();
      callbacks.onChange(pitch);
    });

    /* Pitches get written by pasting from somewhere else more often than not;
       what arrives has to come in as words rather than as somebody's markup. */
    host.addEventListener('paste', function (e) {
      var field = e.target.closest ? e.target.closest('[data-field]') : null;
      if (!field) return;
      e.preventDefault();
      var text = (e.clipboardData || global.clipboardData).getData('text/plain') || '';
      document.execCommand('insertText', false, text);
    });

    host.addEventListener('keydown', function (e) {
      var field = e.target.closest ? e.target.closest('[data-field]') : null;
      if (!field) return;
      if (e.key === 'Escape') { field.blur(); return; }

      /* Cmd+Enter drops to the next section, so a whole pitch can be written
         without reaching for the mouse. */
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        var order = template().sections;
        var next = order[order.indexOf(field.getAttribute('data-field')) + 1];
        if (next) focusField(fieldNode(next));
        else field.blur();
      }
    });

    try {
      showPrompts = global.localStorage.getItem('screenwriter.pitchPrompts') !== '0';
    } catch (e) { /* ignore */ }
  };

  P.togglePrompts = function () {
    setPrompts(!showPrompts);
  };

  P.drawFromScript = drawFromScript;

  /* The sheet heads with the script's own title and author rather than asking
     for them again — they are the title page's, and there is only one of them. */
  P.setHeading = function (title, author) {
    heading = { title: title || '', author: author || '' };
  };

  P.setPitch = function (next) {
    pitch = SW.newPitch(next);
  };

  P.getPitch = function () {
    return pitch;
  };

  P.focusFirst = function () {
    var first = template().sections[0];
    if (first) focusField(fieldNode(first));
  };
})(window);
