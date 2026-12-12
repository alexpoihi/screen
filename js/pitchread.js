/* pitchread.js — reading the screenplay for the pitch.

   Everything the pitch page can answer for itself is worked out here: who the
   script is about, where and when it happens, what shape the story is in, and
   what it would take to shoot. It reads the same ordered element array the
   script, the outline and every export read, so nothing is ever kept twice.

   Nothing is invented. A character's line is the action that introduced them,
   the synopsis is what has actually been summarised or written, the scale is
   counting. Where the script cannot answer — genre, tone, comparables, why you
   — the section is left alone, which is the half of a pitch that no reading of
   the pages can do. */
(function (global) {
  'use strict';

  var SW = global.SW;

  var LEADS = 4;                /* characters a pitch can carry, most-spoken first */
  var SYNOPSIS_SCENES = 16;     /* scenes a drafted synopsis walks through */
  var SCENE_SUMMARY = 220;      /* characters of a scene worth carrying over */
  var WORLD_PLACES = 3;         /* locations named when describing the world */

  var NIGHT_RE = /\b(NIGHT|DUSK|EVENING|SUNSET|LATE)\b/;

  function tidy(text) {
    return String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  }

  function words(text) {
    var t = tidy(text);
    return t ? t.split(/\s+/).length : 0;
  }

  /* The first sentence of a passage — in action, one thing happening. */
  function sentence(text, max) {
    var t = tidy(text);
    if (!t) return '';
    var end = t.search(/[.!?](\s|$)/);
    return clip(end === -1 ? t : t.slice(0, end + 1), max);
  }

  /* Cut to length at the last sentence that fits, or at a word if no sentence
     ends in time. */
  function clip(text, max) {
    var t = tidy(text);
    if (!max || t.length <= max) return t;

    var cut = t.slice(0, max);
    var at = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    if (at > max * 0.4) return cut.slice(0, at + 1);
    return cut.replace(/\s+\S*$/, '') + '…';
  }

  function escapeRe(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function plural(n, one, many) {
    return n + ' ' + (n === 1 ? one : (many || one + 's'));
  }

  /* "A, B and C" — the way the sections themselves are written. */
  function listed(items) {
    if (items.length <= 1) return items[0] || '';
    return items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
  }

  /* --- The scenes ------------------------------------------------------------
     One pass over the script, because four of the pitch's sections are answered
     out of the same reading: where a scene happens, when, inside or out, how it
     opens, and what it shows. */

  function scenesOf(elements) {
    var scenes = [];
    var scene = null;
    var act = 0;

    elements.forEach(function (el) {
      if (el.type === 'new_act') { act++; return; }

      if (el.type === 'scene_heading') {
        var heading = tidy(el.text);
        /* A new project starts on one empty scene heading, and a writer leaves
           blank ones ahead of themselves; neither is a scene yet. */
        if (!heading) { scene = null; return; }

        var prefix = (heading.match(SW.SCENE_HEADING_RE) || [''])[0];
        var parts = heading.slice(prefix.length).split(/\s+[-–—]\s+/);

        scene = {
          act: act,
          heading: heading,
          where: tidy(parts[0]).toUpperCase(),
          when: parts.length > 1 ? tidy(parts[parts.length - 1]).toUpperCase() : '',
          kind: /^\s*(I\/E|INT\.?\s*\/\s*EXT|EXT\.?\s*\/\s*INT)/i.test(prefix) ? 'both'
            : /^\s*EXT/i.test(prefix) ? 'outside' : 'inside',
          opening: '',
          shows: ''
        };
        scenes.push(scene);
        return;
      }

      if (!scene || (el.type !== 'action' && el.type !== 'general')) return;

      var text = tidy(el.text);
      if (!text) return;
      /* The opening is the first shot; what the scene shows is as much of the
         action as a synopsis can carry. */
      if (!scene.opening) scene.opening = sentence(text, 150);
      if (scene.shows.length < SCENE_SUMMARY) {
        scene.shows = scene.shows ? scene.shows + ' ' + text : text;
      }
    });

    scenes.forEach(function (one) { one.shows = clip(one.shows, SCENE_SUMMARY); });
    return scenes;
  }

  /* --- Who it is about --------------------------------------------------------
     Ranked by how much they say, which is the nearest thing a script has to an
     opinion about whose story it is. */

  function castOf(elements) {
    var found = {};
    var order = [];

    elements.forEach(function (el, index) {
      if (el.type !== 'character') return;
      /* A cue carries (V.O.), (O.S.) or (CONT'D); the character is the name in
         front of it. */
      var name = tidy((el.text || '').replace(/\(.*$/, '')).toUpperCase();
      if (!name) return;

      if (!found[name]) {
        found[name] = { name: name, speeches: 0, said: 0, first: index };
        order.push(found[name]);
      }
      found[name].speeches++;

      /* Everything said under this cue, up to the next cue or the next scene. */
      for (var i = index + 1; i < elements.length; i++) {
        var next = elements[i];
        if (next.type === 'parenthetical') continue;
        if (next.type !== 'dialogue') break;
        found[name].said += words(next.text);
      }
    });

    order.sort(function (a, b) {
      if (b.said !== a.said) return b.said - a.said;
      if (b.speeches !== a.speeches) return b.speeches - a.speeches;
      return a.first - b.first;
    });

    return order;
  }

  /* A screenplay introduces a character by putting their name in capitals in
     the action the first time we see them, with the description a casting
     director would read: `MARA KEANE (32), hollow-eyed and precise, counts the
     cash.` That line is exactly what the pitch wants, so it is taken rather
     than written again.

     The cue is only ever the name they are called by, so the introduction is
     looked for twice: first for the name followed by the bracket or comma that
     opens a description — which is what catches the surname in front of it —
     and failing that for any mention at all. Returns the fuller name it found
     along with the description, since `MARA KEANE` is how a pitch would
     introduce her and `MARA` is only how the script cues her. */
  function introductionOf(name, elements) {
    var surnames = "(?:\\s+[A-Z][A-Z'’\\-]*){0,2}";
    var introduced = new RegExp('(^|[^A-Z])(' + escapeRe(name) + surnames + ')\\s*(?=[(,])');
    var mentioned = new RegExp("(^|[^A-Z])(" + escapeRe(name) + ")(?![A-Z'’\\-])");

    function read(re) {
      for (var i = 0; i < elements.length; i++) {
        var el = elements[i];
        if (el.type !== 'action' && el.type !== 'general') continue;

        var text = tidy(el.text);
        var at = re.exec(text);
        if (!at) continue;

        var from = at.index + at[1].length;
        var after = text.slice(from + at[2].length).replace(/^[\s,:;—–-]+/, '');
        var line = sentence(after, 150);

        /* A name at the end of its sentence describes nobody; in that case the
           sentence it stands in is the description. */
        if (line.length < 12) line = sentence(text.slice(from), 150);
        if (line.length > 4) return { name: at[2], line: line };
      }
      return null;
    }

    return read(introduced) || read(mentioned) || { name: name, line: '' };
  }

  /* The introduction read back as a sentence rather than as a field. */
  function introSentence(lead) {
    if (!lead.intro) return '';
    if (lead.intro.indexOf(lead.fullName) === 0) return lead.intro;
    return lead.fullName + (lead.intro.charAt(0) === '(' ? ' ' : ', ') + lead.intro;
  }

  /* --- What happens -----------------------------------------------------------
     The outline's own summaries are the best answer, because they were written
     to say what happens rather than to be shot. Failing those, the script is
     walked scene by scene — a rough spine to cut down, not a synopsis. */

  function summarised(elements) {
    var paragraphs = [];
    var current = [];

    SW.outlineBlocks(elements).forEach(function (block) {
      if (block.type === 'new_act' && current.length) {
        paragraphs.push(current.join(' '));
        current = [];
      }
      var summary = tidy(block.summary);
      if (summary) current.push(summary);
    });

    if (current.length) paragraphs.push(current.join(' '));
    return paragraphs.filter(Boolean).join('\n\n');
  }

  function drafted(scenes) {
    var walked = scenes.filter(function (scene) { return scene.shows; })
      .slice(0, SYNOPSIS_SCENES);
    if (walked.length < 2) return '';

    var paragraphs = [];
    var current = [];
    var act = walked[0].act;

    walked.forEach(function (scene) {
      if (scene.act !== act && current.length) {
        paragraphs.push(current.join(' '));
        current = [];
      }
      act = scene.act;
      current.push(scene.shows);
    });

    if (current.length) paragraphs.push(current.join(' '));
    return paragraphs.join('\n\n');
  }

  /* --- Where it happens -------------------------------------------------------- */

  function placesOf(scenes) {
    var counts = {};
    var order = [];

    scenes.forEach(function (scene) {
      if (!scene.where) return;
      if (counts[scene.where] == null) { counts[scene.where] = 0; order.push(scene.where); }
      counts[scene.where]++;
    });

    return {
      count: order.length,
      top: order.slice().sort(function (a, b) {
        if (counts[b] !== counts[a]) return counts[b] - counts[a];
        return order.indexOf(a) - order.indexOf(b);
      }).slice(0, WORLD_PLACES)
    };
  }

  /* --- What the script can fill in --------------------------------------------
     Returns a section id to text for everything it can answer honestly. The
     page decides what to do with them, and never writes over a section that
     already has something in it. */

  SW.pitchFromScript = function (doc) {
    var out = {};
    var elements = (doc && doc.elements) || [];
    if (!elements.length) return out;

    var titlePage = (doc && doc.titlePage) || {};
    var scenes = scenesOf(elements);
    var pages = SW.docStats(doc).pages;

    /* --- Who --- */
    var cast = castOf(elements);
    var leads = cast.slice(0, LEADS);
    leads.forEach(function (lead) {
      var found = introductionOf(lead.name, elements);
      lead.fullName = found.name;
      lead.intro = found.line;
    });

    if (leads.length) {
      out.characters = leads.map(function (lead) {
        return lead.fullName + ' — ' + lead.intro;
      }).join('\n');
    }

    /* --- How it opens --- */
    if (scenes.length) {
      var opening = ['Opens ' + scenes[0].heading + '.'];
      if (scenes[0].opening) opening.push(scenes[0].opening);

      /* The lead's introduction, unless the opening shot was already it. */
      var lead = leads[0];
      if (lead && lead.intro && opening.join(' ').indexOf(lead.name) === -1) {
        opening.push(introSentence(lead));
      }
      out.premise = opening.join(' ');
    }

    /* --- What happens --- */
    var synopsis = summarised(elements) || drafted(scenes);
    if (synopsis) out.synopsis = synopsis;

    /* --- Where --- */
    var places = placesOf(scenes);
    var night = scenes.filter(function (scene) { return NIGHT_RE.test(scene.when); }).length;
    var outside = scenes.filter(function (scene) { return scene.kind !== 'inside'; }).length;

    if (places.count) {
      out.world = 'Mostly ' + listed(places.top.map(function (place) {
        return place.toLowerCase();
      })) + '. ' + plural(places.count, 'location') + ' in all' +
        (outside ? ', ' + outside + ' of the scenes outdoors' : '') +
        (night ? ' and ' + night + ' of them at night' : '') + '.';
    }

    /* --- How long, and what it would take --- */
    var series = !!tidy(titlePage.episode);
    if (scenes.length) {
      out.genre = (series ? 'Television. ' : 'Feature. ') +
        'About ' + plural(pages, 'minute') + ' on screen. Genre: ';

      out.production = 'About ' + plural(pages, 'page') + ' — roughly ' +
        plural(pages, 'minute') + ' on screen. ' + plural(scenes.length, 'scene') +
        ' across ' + plural(places.count, 'location') +
        (outside ? ', ' + outside + ' of them outdoors' : '') +
        (night ? ' and ' + night + ' at night' : '') + '. ' +
        plural(cast.length, 'speaking part') + '.';
    }

    if (series) {
      out.episodes = tidy(titlePage.episode) + ', about ' + plural(pages, 'page') + '.';
    }

    var contact = tidy(titlePage.contact);
    if (contact) out.contact = contact;

    return out;
  };
})(window);
