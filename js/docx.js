/* docx.js — reading a Microsoft Word screenplay.

   A .docx is a zip of XML. Nothing here is a dependency: the archive is
   unpacked with the browser's own DecompressionStream, and `word/document.xml`
   is read with DOMParser.

   The point of the exercise is the *layout*. A screenplay written in Word is
   held together by its indents — dialogue sits an inch in, parentheticals a
   little further, character cues further still — so the left edge of each
   paragraph says what the paragraph is. Indent alone isn't enough, because one
   writer indents from a 1.5in binding margin and the next indents from 1in and
   a third lays it out with tabs and spaces, so the reader measures the document
   against itself: the commonest left edge is taken as the action column and
   everything else is read as an offset from it. Paragraph style names and the
   wording of the line itself settle what's left. */
(function (global) {
  'use strict';

  var SW = global.SW;
  var D = SW.docx = {};

  var W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  var CP_NS = 'http://purl.org/dc/elements/1.1/';

  var TWIPS_PER_INCH = 1440;
  var CHARS_PER_INCH = 10;      /* Courier 12pt, the screenplay measure */
  var TAB_INCHES = 0.5;

  /* --- Unzipping ------------------------------------------------------------ */

  function inflateRaw(bytes) {
    if (typeof global.DecompressionStream !== 'function') {
      return Promise.reject(new Error(
        'This browser cannot unpack .docx files. Chrome, Edge, or Safari 16.4 and ' +
        'later can — or save the document as plain text and open that instead.'));
    }
    var stream = new Blob([bytes]).stream()
      .pipeThrough(new global.DecompressionStream('deflate-raw'));
    return new Response(stream).arrayBuffer().then(function (buffer) {
      return new Uint8Array(buffer);
    });
  }

  /* The end-of-central-directory record is last in the file, after a comment of
     up to 64k, so it is found by scanning backwards for its signature. */
  function findEndRecord(view, length) {
    var floor = Math.max(0, length - 66000);
    for (var i = length - 22; i >= floor; i--) {
      if (view.getUint32(i, true) === 0x06054b50) return i;
    }
    return -1;
  }

  /* Returns { name: Uint8Array } for the entries the caller asks for. */
  function unzip(buffer, wanted) {
    var bytes = new Uint8Array(buffer);
    var view = new DataView(buffer);
    var end = findEndRecord(view, bytes.length);
    if (end < 0) throw new Error('That file is not a Word document (no zip directory).');

    var count = view.getUint16(end + 10, true);
    var offset = view.getUint32(end + 16, true);
    var jobs = [];
    var out = {};

    for (var i = 0; i < count && offset + 46 <= bytes.length; i++) {
      if (view.getUint32(offset, true) !== 0x02014b50) break;

      var method = view.getUint16(offset + 10, true);
      var compressed = view.getUint32(offset + 20, true);
      var nameLength = view.getUint16(offset + 28, true);
      var extraLength = view.getUint16(offset + 30, true);
      var commentLength = view.getUint16(offset + 32, true);
      var localAt = view.getUint32(offset + 42, true);
      var name = new TextDecoder('utf-8')
        .decode(bytes.subarray(offset + 46, offset + 46 + nameLength));

      offset += 46 + nameLength + extraLength + commentLength;

      if (wanted.indexOf(name) === -1) continue;
      if (view.getUint32(localAt, true) !== 0x04034b50) continue;

      var dataAt = localAt + 30 +
        view.getUint16(localAt + 26, true) + view.getUint16(localAt + 28, true);
      var slice = bytes.subarray(dataAt, dataAt + compressed);

      if (method === 0) {
        out[name] = slice;
      } else if (method === 8) {
        jobs.push(inflateRaw(slice).then((function (key) {
          return function (result) { out[key] = result; };
        })(name)));
      } else {
        throw new Error('That Word document uses a compression this reader ' +
          'does not know (method ' + method + ').');
      }
    }

    return Promise.all(jobs).then(function () { return out; });
  }

  /* --- Reading the XML ------------------------------------------------------ */

  function parseXml(bytes) {
    if (!bytes) return null;
    var text = new TextDecoder('utf-8').decode(bytes);
    var doc = new DOMParser().parseFromString(text, 'application/xml');
    return doc.getElementsByTagName('parsererror').length ? null : doc;
  }

  function attr(node, name) {
    if (!node) return null;
    return node.getAttributeNS(W_NS, name) || node.getAttribute('w:' + name);
  }

  function firstChild(parent, name) {
    if (!parent) return null;
    var found = parent.getElementsByTagNameNS(W_NS, name);
    return found.length ? found[0] : null;
  }

  /* Paragraph text in document order, with tabs kept — they are how a lot of
     Word screenplays do their indenting. */
  function paragraphText(node) {
    var out = '';
    (function walk(el) {
      for (var child = el.firstChild; child; child = child.nextSibling) {
        if (child.nodeType !== 1) continue;
        var local = child.localName;
        if (local === 't') out += child.textContent || '';
        else if (local === 'tab') out += '\t';
        else if (local === 'br' || local === 'cr') out += ' ';
        else if (local === 'pPr') continue;              /* properties, not text */
        else walk(child);
      }
    })(node);
    return out;
  }

  /* How far in the paragraph starts, in inches: the indent Word records, plus
     any leading tabs and spaces typed into the text itself. */
  function measure(node) {
    var pPr = firstChild(node, 'pPr');
    var ind = pPr ? firstChild(pPr, 'ind') : null;
    var jc = pPr ? firstChild(pPr, 'jc') : null;
    var style = pPr ? firstChild(pPr, 'pStyle') : null;

    var left = parseFloat(attr(ind, 'left') || attr(ind, 'start') || '0') || 0;
    var firstLine = parseFloat(attr(ind, 'firstLine') || '0') || 0;
    var hanging = parseFloat(attr(ind, 'hanging') || '0') || 0;
    var inches = (left + firstLine - hanging) / TWIPS_PER_INCH;

    var raw = paragraphText(node);
    var lead = /^[ \t]+/.exec(raw);
    if (lead) {
      for (var i = 0; i < lead[0].length; i++) {
        inches += lead[0].charAt(i) === '\t' ? TAB_INCHES : 1 / CHARS_PER_INCH;
      }
    }

    return {
      text: raw.replace(/\s+/g, ' ').trim(),
      indent: Math.max(0, inches),
      align: (attr(jc, 'val') || '').toLowerCase(),
      style: (attr(style, 'val') || '').toLowerCase().replace(/[^a-z]/g, '')
    };
  }

  /* --- Mapping layout onto element types ------------------------------------ */

  /* Word screenplay templates name their styles, and when they do the name is
     better evidence than any measurement. */
  var STYLE_TYPES = {
    sceneheading: 'scene_heading', slugline: 'scene_heading', heading: 'scene_heading',
    action: 'action', general: 'general', normal: null, bodytext: null,
    character: 'character', characters: 'character', cue: 'character',
    dialogue: 'dialogue', dialog: 'dialogue', speech: 'dialogue',
    parenthetical: 'parenthetical', paren: 'parenthetical', wryly: 'parenthetical',
    transition: 'transition', shot: 'shot', castlist: 'cast_list',
    act: 'new_act', newact: 'new_act', endofact: 'end_of_act',
    sequence: 'sequence', summary: 'summary', synopsis: 'summary', note: 'note',
    outline: 'outline_2'
  };

  /* The commonest left edge is the action column: measuring the document
     against itself makes the reader indifferent to the page margins. */
  function baseIndent(paragraphs) {
    var tally = {};
    var best = 0;
    var bestCount = 0;
    paragraphs.forEach(function (p) {
      if (!p.text) return;
      var key = (Math.round(p.indent * 8) / 8).toFixed(3);
      tally[key] = (tally[key] || 0) + 1;
      if (tally[key] > bestCount || (tally[key] === bestCount && parseFloat(key) < best)) {
        bestCount = tally[key];
        best = parseFloat(key);
      }
    });
    return best;
  }

  /* Which column an offset belongs to.

     The measure itself is read off the document rather than assumed. Every
     screenplay indents dialogue, then parentheticals a little further, then the
     character cue furthest of all — but by how much varies from template to
     template, and a reader that insisted on the classic 1.0/1.6/2.2 inches
     would mis-read a tighter one entirely. So the distinct left edges are
     gathered, the ones within a fifth of an inch of each other merged, and the
     roles handed out in order: the innermost column is dialogue, the outermost
     is the cue, anything between them is a parenthetical.

     Anything way out to the right is a transition whatever else is going on,
     and that is settled before the columns are counted so it can't be mistaken
     for the cue column. */
  var TRANSITION_AT = 3.4;
  var SAME_COLUMN = 0.2;

  function buildScale(paragraphs, base) {
    var levels = [];

    paragraphs.forEach(function (p) {
      if (!p.text) return;
      var offset = p.indent - base;
      if (offset < 0.35 || offset >= TRANSITION_AT) return;

      for (var i = 0; i < levels.length; i++) {
        if (Math.abs(levels[i].at - offset) <= SAME_COLUMN) {
          /* Keep the busiest reading of the column as its position. */
          levels[i].n++;
          if (offset < levels[i].at) levels[i].at = offset;
          return;
        }
      }
      levels.push({ at: offset, n: 1 });
    });

    levels.sort(function (a, b) { return a.at - b.at; });

    var roles = {};
    if (levels.length === 1) {
      /* One column and no way to tell a cue from what it says by position, so
         fall back on the usual measure: past about an inch and a third is too
         far in for dialogue. */
      roles[0] = levels[0].at >= 1.35 ? 'character' : 'dialogue';
    } else if (levels.length) {
      roles[0] = 'dialogue';
      roles[levels.length - 1] = 'character';
      for (var i = 1; i < levels.length - 1; i++) roles[i] = 'parenthetical';
    }

    return {
      column: function (offset) {
        if (offset < 0.35) return 'base';
        if (offset >= TRANSITION_AT) return 'transition';
        for (var i = 0; i < levels.length; i++) {
          if (Math.abs(levels[i].at - offset) <= SAME_COLUMN) return roles[i];
        }
        return offset >= 1.35 ? 'character' : 'dialogue';
      }
    };
  }

  function isUpper(text) {
    return text === text.toUpperCase() && /[A-Z]/.test(text);
  }

  function classify(scale, para, offset, prevType, nextPara, nextOffset) {
    var text = para.text;
    var styled = STYLE_TYPES[para.style];
    if (styled) return styled;

    /* Wording that is unambiguous whatever column it sits in. */
    if (SW.looksLikeSceneHeading(text)) return 'scene_heading';
    if (SW.looksLikeTransition(text)) return 'transition';

    var where = scale.column(offset);

    if (where === 'transition' || para.align === 'right') {
      return isUpper(text) ? 'transition' : 'action';
    }

    if (SW.looksLikeParenthetical(text)) {
      return (prevType === 'character' || prevType === 'dialogue' || where === 'parenthetical')
        ? 'parenthetical' : 'action';
    }

    if (where === 'parenthetical') return 'parenthetical';

    if (where === 'character') {
      /* A cue is followed by what it says; an indented line that isn't is
         being used as dialogue. */
      if (isUpper(text) && text.length <= 60) return 'character';
      return prevType === 'character' || prevType === 'parenthetical' ? 'dialogue' : 'character';
    }

    if (where === 'dialogue') {
      if (prevType === 'character' || prevType === 'parenthetical' || prevType === 'dialogue') {
        return 'dialogue';
      }
      /* Some templates put the cue in the dialogue column and only its capitals
         tell it apart — but only if something follows it to be said. */
      if (isUpper(text) && text.length <= 40 && !/[.!?"]$/.test(text) &&
          nextPara && nextPara.text && nextOffset >= 0.35) {
        return 'character';
      }
      return 'dialogue';
    }

    /* The action column. Centred capitals are how act and sequence breaks are
       written; everything else falls back to the shared text heuristic. */
    if (para.align === 'center' && isUpper(text)) {
      if (/^END OF\b/i.test(text)) return 'end_of_act';
      if (/^ACT\b/i.test(text)) return 'new_act';
      if (/^SEQUENCE\b/i.test(text)) return 'sequence';
    }
    if (isUpper(text) && text.length <= 40 && !/[.!?"]$/.test(text) &&
        nextPara && nextPara.text && nextOffset >= 0.35) {
      return 'character';
    }
    return SW.inferType(text, prevType);
  }

  /* --- The document --------------------------------------------------------- */

  D.toDoc = function (files) {
    var xml = parseXml(files['word/document.xml']);
    if (!xml) throw new Error('That Word document has no readable text in it.');

    var nodes = xml.getElementsByTagNameNS(W_NS, 'p');
    var paragraphs = Array.prototype.map.call(nodes, measure);
    var base = baseIndent(paragraphs);
    var scale = buildScale(paragraphs, base);

    var doc = SW.newDoc();
    doc.elements = [];

    var prevType = null;
    paragraphs.forEach(function (para, i) {
      if (!para.text) { prevType = null; return; }   /* a blank line ends a block */

      var next = null;
      var nextOffset = 0;
      for (var j = i + 1; j < paragraphs.length; j++) {
        if (paragraphs[j].text) {
          next = paragraphs[j];
          nextOffset = Math.max(0, paragraphs[j].indent - base);
          break;
        }
      }

      var offset = Math.max(0, para.indent - base);
      var type = classify(scale, para, offset, prevType, next, nextOffset);
      doc.elements.push(SW.newElement(type, para.text));
      prevType = type;
    });

    if (!doc.elements.length) doc.elements = [SW.newElement('scene_heading', '')];

    /* Word keeps the title and author in the file's own properties. */
    var core = parseXml(files['docProps/core.xml']);
    if (core) {
      var title = core.getElementsByTagNameNS(CP_NS, 'title')[0];
      var creator = core.getElementsByTagNameNS(CP_NS, 'creator')[0];
      if (title && title.textContent.trim()) {
        doc.title = title.textContent.trim();
        doc.titlePage.title = doc.title;
      }
      if (creator && creator.textContent.trim()) {
        doc.author = creator.textContent.trim();
        doc.titlePage.author = doc.author;
      }
    }

    return doc;
  };

  /* Reads a .docx ArrayBuffer and resolves to a document. */
  D.parse = function (buffer) {
    return Promise.resolve()
      .then(function () { return unzip(buffer, ['word/document.xml', 'docProps/core.xml']); })
      .then(function (files) { return D.toDoc(files); });
  };
})(window);
