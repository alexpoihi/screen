/* formats.js — import/export transforms over the element array.
   Supported: internal JSON, Fountain (.fountain) and plain text (.txt). */
(function (global) {
  'use strict';

  var SW = global.SW;
  var F = SW.formats = {};

  /* Blank lines emitted before each element, mirroring the CSS margins. */
  var LEAD_BLANKS = {
    general: 1,
    scene_heading: 2,
    action: 1,
    character: 1,
    parenthetical: 0,
    dialogue: 0,
    transition: 1,
    shot: 1,
    cast_list: 1,
    new_act: 2,
    sequence: 2,
    end_of_act: 2,
    summary: 1,
    outline_1: 2,
    outline_2: 1,
    outline_3: 0,
    note: 1
  };

  /* Plain-text layout at 10 characters per inch across a 6in text column. */
  var TEXT_LAYOUT = {
    general: { indent: 0, width: 60 },
    scene_heading: { indent: 0, width: 60 },
    action: { indent: 0, width: 60 },
    character: { indent: 22, width: 38 },
    parenthetical: { indent: 16, width: 20 },
    dialogue: { indent: 10, width: 35 },
    transition: { indent: 0, width: 60, align: 'right' },
    shot: { indent: 0, width: 60 },
    cast_list: { indent: 0, width: 60 },
    new_act: { indent: 0, width: 60, align: 'center' },
    sequence: { indent: 0, width: 60, align: 'center' },
    end_of_act: { indent: 0, width: 60, align: 'center' }
  };

  function spaces(n) {
    return n > 0 ? new Array(n + 1).join(' ') : '';
  }

  function wrap(text, width) {
    var words = String(text || '').split(/\s+/).filter(Boolean);
    if (!words.length) return [''];
    var lines = [];
    var line = '';
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (!line.length) {
        line = w;
      } else if (line.length + 1 + w.length <= width) {
        line += ' ' + w;
      } else {
        lines.push(line);
        line = w;
      }
      while (line.length > width) {          /* a single over-long word */
        lines.push(line.slice(0, width));
        line = line.slice(width);
      }
    }
    lines.push(line);
    return lines;
  }

  /* --- JSON --------------------------------------------------------------- */

  /* The project format is the lossless one — it has to carry everything the
     other formats can't: the title page, the beat board, the notepad, the
     pitch, the lanes, and each block's placement on the timeline. */
  F.toJSON = function (doc) {
    return JSON.stringify({
      version: 7,
      title: doc.title || '',
      author: doc.author || '',
      titlePage: doc.titlePage || SW.newTitlePage(),
      continueds: doc.continueds !== false,
      beats: doc.beats || [],
      beatLinks: doc.beatLinks || [],
      notes: doc.notes || [],
      lanes: doc.lanes || SW.defaultLanes(),
      pitch: SW.newPitch(doc.pitch),
      elements: (doc.elements || []).map(function (el) {
        var out = { type: el.type, text: el.text };
        if (el.lane) out.lane = el.lane;
        if (typeof el.start === 'number') out.start = el.start;
        if (typeof el.pages === 'number') out.pages = el.pages;
        if (el.note) out.note = el.note;
        return out;
      })
    }, null, 2);
  };

  F.fromJSON = function (text) {
    return SW.sanitizeDoc(JSON.parse(text));
  };

  /* --- Plain text --------------------------------------------------------- */

  F.toPlainText = function (doc) {
    var out = [];
    var title = (doc.title || '').trim();
    var author = (doc.author || '').trim();

    if (title) {
      out.push(spaces(Math.max(0, Math.floor((60 - title.length) / 2))) + title.toUpperCase());
      if (author) {
        var by = 'by ' + author;
        out.push('');
        out.push(spaces(Math.max(0, Math.floor((60 - by.length) / 2))) + by);
      }
      out.push('');
      out.push('');
    }

    /* Outline headings, summaries and notes are working material, so the
       plain-text script leaves them out just as the printed one does. */
    var printing = doc.elements.filter(function (el) { return SW.prints(el.type); });

    printing.forEach(function (el, i) {
      var layout = TEXT_LAYOUT[el.type] || TEXT_LAYOUT.action;
      var blanks = i === 0 ? 0 : (LEAD_BLANKS[el.type] || 0);
      for (var b = 0; b < blanks; b++) out.push('');

      var text = SW.CAPS_TYPES[el.type] ? (el.text || '').toUpperCase() : (el.text || '');
      wrap(text, layout.width).forEach(function (line) {
        if (!line) { out.push(''); return; }
        if (layout.align === 'right') {
          out.push(spaces(Math.max(0, 60 - line.length)) + line);
        } else if (layout.align === 'center') {
          out.push(spaces(Math.max(0, Math.floor((60 - line.length) / 2))) + line);
        } else {
          out.push(spaces(layout.indent) + line);
        }
      });
    });

    return out.join('\n') + '\n';
  };

  /* --- Fountain ----------------------------------------------------------- */

  F.toFountain = function (doc) {
    var out = [];
    var tp = doc.titlePage || {};
    var title = (tp.title || doc.title || '').trim();
    var author = (tp.author || doc.author || '').trim();

    if (title || author) {
      if (title) out.push('Title: ' + title);
      if ((tp.episode || '').trim()) out.push('Episode: ' + tp.episode.trim());
      if ((tp.credit || '').trim()) out.push('Credit: ' + tp.credit.trim());
      if (author) out.push('Author: ' + author);
      if ((tp.source || '').trim()) out.push('Source: ' + tp.source.trim());
      if ((tp.draft || '').trim()) out.push('Draft date: ' + tp.draft.trim());
      if ((tp.contact || '').trim()) out.push('Contact: ' + tp.contact.trim());
      out.push('');
    }

    doc.elements.forEach(function (el, i) {
      var text = (el.text || '').trim();
      var blanks = i === 0 ? 0 : (LEAD_BLANKS[el.type] || 0);
      /* Fountain needs at most one blank line to separate blocks; a character
         cue must sit directly above its dialogue with no blank between. */
      if (blanks > 0) out.push('');

      switch (el.type) {
        case 'scene_heading':
          text = text.toUpperCase();
          out.push(SW.looksLikeSceneHeading(text) ? text : '.' + text);
          break;

        case 'character':
          text = text.toUpperCase();
          /* Force the cue if it could be read as action. */
          out.push(/^[A-Z0-9 .()#'\-]+$/.test(text) ? text : '@' + text);
          break;

        case 'parenthetical':
          if (text && text.charAt(0) !== '(') text = '(' + text + ')';
          out.push(text);
          break;

        case 'dialogue':
          out.push(text || ' ');
          break;

        case 'transition':
          text = text.toUpperCase();
          /* Fountain reads an upper-case line ending in "TO:" as a transition
             on its own; anything else needs the forcing marker. */
          out.push(/TO:$/.test(text) ? text : '> ' + text);
          break;

        /* Fountain's own outline syntax: sections, synopses and notes. These
           round-trip exactly. */
        case 'outline_1':
          out.push('# ' + text);
          break;
        case 'outline_2':
          out.push('## ' + text);
          break;
        case 'outline_3':
          out.push('### ' + text);
          break;
        case 'summary':
          out.push('= ' + text);
          break;
        case 'note':
          out.push('[[' + text + ']]');
          break;

        /* Centred text is the closest Fountain has to an act or sequence break. */
        case 'new_act':
        case 'end_of_act':
        case 'sequence':
          out.push('> ' + text.toUpperCase() + ' <');
          break;

        /* Fountain has no Shot, Cast List or General element, so these go out
           as ordinary action and come back as Action. */
        case 'shot':
        case 'cast_list':
          out.push('!' + text.toUpperCase());
          break;

        default:
          /* An all-caps action line would otherwise parse as a character cue. */
          out.push(text && text === text.toUpperCase() && /[A-Z]/.test(text) ? '!' + text : text);
      }
    });

    return out.join('\n') + '\n';
  };

  F.fromFountain = function (source) {
    var doc = SW.newDoc();
    doc.elements = [];

    var lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
    var i = 0;

    /* Title page: "Key: value" lines before the first blank line. */
    if (/^[A-Za-z ]+:/.test(lines[0] || '')) {
      var sawTitlePage = false;
      while (i < lines.length && lines[i].trim() !== '') {
        var m = /^([A-Za-z ]+):\s*(.*)$/.exec(lines[i]);
        if (m) {
          var key = m[1].trim().toLowerCase();
          var value = m[2].trim();
          sawTitlePage = true;
          if (key === 'title') { doc.title = value; doc.titlePage.title = value; }
          else if (key === 'author' || key === 'authors' || key === 'written by') {
            doc.author = value;
            doc.titlePage.author = value;
          }
          else if (key === 'episode') doc.titlePage.episode = value;
          else if (key === 'credit') doc.titlePage.credit = value;
          else if (key === 'source') doc.titlePage.source = value;
          else if (key === 'draft date' || key === 'draft') doc.titlePage.draft = value;
          else if (key === 'contact') doc.titlePage.contact = value;
        }
        i++;
      }
      doc.titlePage.show = sawTitlePage;
    }

    var prevType = null;
    var prevBlank = true;

    for (; i < lines.length; i++) {
      var raw = lines[i];
      var line = raw.replace(/\s+$/, '');
      var trimmed = line.trim();

      if (!trimmed) {
        prevBlank = true;
        if (prevType === 'character' || prevType === 'parenthetical' || prevType === 'dialogue') {
          prevType = null;   /* dialogue block ends at a blank line */
        }
        continue;
      }

      var type, text = trimmed;

      /* Fountain's outline syntax maps onto the outline element types. */
      var section = /^(#{1,6})\s*(.*)$/.exec(trimmed);
      if (section) {
        type = 'outline_' + Math.min(section[1].length, 3);
        doc.elements.push(SW.newElement(type, section[2].trim()));
        prevType = null;
        prevBlank = false;
        continue;
      }
      if (/^=/.test(trimmed) && !/^={3,}$/.test(trimmed)) {
        doc.elements.push(SW.newElement('summary', trimmed.slice(1).trim()));
        prevType = null;
        prevBlank = false;
        continue;
      }
      if (/^\[\[.*\]\]$/.test(trimmed)) {
        doc.elements.push(SW.newElement('note', trimmed.slice(2, -2).trim()));
        prevType = null;
        prevBlank = false;
        continue;
      }
      if (/^\/\*/.test(trimmed)) {   /* boneyard: dropped */
        prevBlank = false;
        continue;
      }

      if (text.charAt(0) === '.' && text.charAt(1) !== '.') {
        type = 'scene_heading';
        text = text.slice(1).trim();
      } else if (text.charAt(0) === '@') {
        type = 'character';
        text = text.slice(1).trim();
      } else if (text.charAt(0) === '!') {
        type = 'action';
        text = text.slice(1);
      } else if (text.charAt(0) === '>' && text.charAt(text.length - 1) !== '<') {
        type = 'transition';
        text = text.slice(1).trim();
      } else if (text.charAt(0) === '>' && text.charAt(text.length - 1) === '<') {
        /* Centred text. Act and sequence breaks are written this way, so
           recognise those and treat anything else as centred action. */
        text = text.slice(1, -1).trim();
        if (/^END OF (ACT|SEQUENCE)\b/i.test(text)) type = 'end_of_act';
        else if (/^ACT\b/i.test(text)) type = 'new_act';
        else if (/^SEQUENCE\b/i.test(text)) type = 'sequence';
        else type = 'action';
      } else if (SW.looksLikeSceneHeading(text) && prevBlank) {
        type = 'scene_heading';
      } else if (SW.looksLikeParenthetical(text) &&
                 (prevType === 'character' || prevType === 'dialogue')) {
        type = 'parenthetical';
      } else if (prevType === 'character' || prevType === 'parenthetical' || prevType === 'dialogue') {
        type = 'dialogue';
      } else if (prevBlank && SW.looksLikeTransition(text)) {
        type = 'transition';
      } else if (prevBlank && text === text.toUpperCase() && /[A-Z]/.test(text) &&
                 !/[.!?"]$/.test(text) && text.length <= 40 &&
                 lines[i + 1] && lines[i + 1].trim() !== '') {
        type = 'character';
      } else {
        type = 'action';
      }

      /* Strip a dual-dialogue caret and character extension noise is kept. */
      if (type === 'character') text = text.replace(/\s*\^$/, '');

      doc.elements.push(SW.newElement(type, text));
      prevType = type;
      prevBlank = false;
    }

    if (!doc.elements.length) doc.elements = [SW.newElement('scene_heading', '')];
    return doc;
  };

  /* Plain text with no Fountain markers still imports usefully. */
  F.fromPlainText = function (source) {
    var doc = SW.newDoc();
    doc.elements = [];
    var lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
    var prevType = null;
    for (var i = 0; i < lines.length; i++) {
      var t = lines[i].trim();
      if (!t) { prevType = null; continue; }
      var type = SW.inferType(t, prevType);
      doc.elements.push(SW.newElement(type, t));
      prevType = type;
    }
    if (!doc.elements.length) doc.elements = [SW.newElement('scene_heading', '')];
    return doc;
  };

  F.parseFile = function (filename, text) {
    var name = (filename || '').toLowerCase();
    if (/\.json$/.test(name)) return F.fromJSON(text);
    if (/\.(fountain|spmd)$/.test(name)) return F.fromFountain(text);
    if (/\.txt$/.test(name)) return F.fromPlainText(text);
    /* Unknown extension: sniff for JSON, else treat as Fountain-ish text. */
    var head = text.replace(/^\s+/, '').charAt(0);
    if (head === '{') {
      try { return F.fromJSON(text); } catch (e) { /* fall through */ }
    }
    return F.fromFountain(text);
  };
})(window);
