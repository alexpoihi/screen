/* store.js — the project library. Each project is one localStorage record, with
   a separate index holding just the card data the dashboard needs, so listing
   projects never has to parse every script. */
(function (global) {
  'use strict';

  var SW = global.SW;
  var Store = SW.store = {};

  var INDEX_KEY = 'screenwriter.projects.v1';
  var TRASH_KEY = 'screenwriter.trash.v1';
  var PROJECT_PREFIX = 'screenwriter.project.';
  var LEGACY_KEY = 'screenwriter.doc.v1';
  var LAST_KEY = 'screenwriter.lastProject';

  function read(key) {
    try {
      var raw = global.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function write(key, value) {
    try {
      global.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  /* --- Watchers -------------------------------------------------------------- */

  /* Somewhere to hang the folder mirror without the library having to know it is
     there. A watcher that throws must never cost anyone their save. */

  var watchers = [];

  Store.watch = function (fn) {
    if (typeof fn === 'function') watchers.push(fn);
  };

  function announce(kind, payload) {
    for (var i = 0; i < watchers.length; i++) {
      try { watchers[i](kind, payload); } catch (e) { /* ignore */ }
    }
  }

  /* --- Index ---------------------------------------------------------------- */

  Store.list = function () {
    var index = read(INDEX_KEY);
    var projects = (index && Array.isArray(index.projects)) ? index.projects : [];
    return projects.slice().sort(function (a, b) {
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
  };

  function saveIndex(projects) {
    write(INDEX_KEY, { version: 1, projects: projects });
  }

  function indexEntry(doc) {
    var stats = SW.docStats(doc);
    return {
      id: doc.id,
      title: (doc.title || '').trim(),
      author: (doc.author || '').trim(),
      hue: typeof doc.hue === 'number' ? doc.hue : null,
      createdAt: doc.createdAt || Date.now(),
      updatedAt: doc.updatedAt || Date.now(),
      pages: stats.pages,
      scenes: stats.scenes,
      words: stats.words,
      beats: stats.beats
    };
  }

  function upsertIndex(doc) {
    var index = read(INDEX_KEY);
    var projects = (index && Array.isArray(index.projects)) ? index.projects : [];
    var entry = indexEntry(doc);
    var at = -1;
    for (var i = 0; i < projects.length; i++) {
      if (projects[i] && projects[i].id === doc.id) { at = i; break; }
    }
    if (at >= 0) projects[at] = entry;
    else projects.push(entry);
    saveIndex(projects);
    return entry;
  }

  /* --- Projects ------------------------------------------------------------- */

  Store.load = function (id) {
    var raw = read(PROJECT_PREFIX + id);
    if (!raw) return null;
    var doc = SW.sanitizeDoc(raw);
    doc.id = id;
    return doc;
  };

  /* keepTimes leaves updatedAt alone, so restoring a backup does not report
     every script as edited just now. */
  Store.save = function (doc, keepTimes) {
    if (!doc.id) doc.id = SW.uid('proj');
    if (!keepTimes || !doc.updatedAt) doc.updatedAt = Date.now();
    if (!doc.createdAt) doc.createdAt = doc.updatedAt;
    if (!write(PROJECT_PREFIX + doc.id, doc)) return false;
    upsertIndex(doc);
    announce('save', doc);
    return true;
  };

  Store.create = function (fields) {
    var doc = SW.newDoc();
    if (fields) {
      if (fields.title) { doc.title = fields.title; doc.titlePage.title = fields.title; }
      if (fields.author) { doc.author = fields.author; doc.titlePage.author = fields.author; }
    }
    Store.save(doc);
    return doc;
  };

  /* --- Trash -----------------------------------------------------------------
     Deleting a script takes it out of the library but not off the disk: the
     record stays exactly where it was and only its index entry moves, so
     putting it back is a move in the other direction rather than a rebuild.
     Emptying the trash is the only thing here that actually destroys work. */

  function trashList() {
    var index = read(TRASH_KEY);
    var projects = (index && Array.isArray(index.projects)) ? index.projects : [];
    return projects.slice().sort(function (a, b) {
      return (b.trashedAt || 0) - (a.trashedAt || 0);
    });
  }

  function saveTrash(projects) {
    write(TRASH_KEY, { version: 1, projects: projects });
  }

  Store.listTrash = trashList;

  Store.isTrashed = function (id) {
    return trashList().some(function (p) { return p.id === id; });
  };

  Store.trash = function (id) {
    var entry = null;
    var kept = Store.list().filter(function (p) {
      if (p.id !== id) return true;
      entry = p;
      return false;
    });
    if (!entry) return false;

    saveIndex(kept);
    entry.trashedAt = Date.now();
    saveTrash(trashList().concat([entry]));
    if (Store.lastOpened() === id) Store.setLastOpened(null);
    /* The library no longer holds it, so any mirror of the library shouldn't
       either — restoring writes it back out again. */
    announce('remove', id);
    return true;
  };

  Store.restore = function (id) {
    var entry = null;
    var kept = trashList().filter(function (p) {
      if (p.id !== id) return true;
      entry = p;
      return false;
    });
    if (!entry) return null;

    var doc = Store.load(id);
    saveTrash(kept);
    /* No record left to bring back — drop the entry rather than list a script
       that cannot be opened. */
    if (!doc) return null;

    Store.save(doc, true);
    return doc;
  };

  /* Gone for good: the record itself goes with the entry. */
  Store.purge = function (id) {
    try { global.localStorage.removeItem(PROJECT_PREFIX + id); } catch (e) { /* ignore */ }
    saveTrash(trashList().filter(function (p) { return p.id !== id; }));
    saveIndex(Store.list().filter(function (p) { return p.id !== id; }));
    if (Store.lastOpened() === id) Store.setLastOpened(null);
    announce('remove', id);
  };

  Store.emptyTrash = function () {
    var gone = 0;
    trashList().forEach(function (p) { Store.purge(p.id); gone++; });
    saveTrash([]);
    return gone;
  };

  Store.remove = Store.purge;

  Store.duplicate = function (id) {
    var doc = Store.load(id);
    if (!doc) return null;
    var copy = SW.sanitizeDoc(doc);
    copy.id = SW.uid('proj');
    copy.title = (doc.title || 'Untitled') + ' copy';
    copy.titlePage.title = copy.title;
    copy.createdAt = Date.now();
    Store.save(copy);
    return copy;
  };

  /* null puts it back to the colour the id works out to. Goes through save,
     so a colour travels to Drive and to the folder like any other edit. */
  Store.setHue = function (id, hue) {
    var doc = Store.load(id);
    if (!doc) return null;
    doc.hue = typeof hue === 'number' ? hue : null;
    Store.save(doc);
    return doc;
  };

  Store.rename = function (id, title) {
    var doc = Store.load(id);
    if (!doc) return null;
    doc.title = title;
    if (doc.titlePage) doc.titlePage.title = title;
    Store.save(doc);
    return doc;
  };

  /* --- Last opened ---------------------------------------------------------- */

  Store.lastOpened = function () {
    try { return global.localStorage.getItem(LAST_KEY); } catch (e) { return null; }
  };

  Store.setLastOpened = function (id) {
    try {
      if (id) global.localStorage.setItem(LAST_KEY, id);
      else global.localStorage.removeItem(LAST_KEY);
    } catch (e) { /* ignore */ }
  };

  /* --- Search --------------------------------------------------------------- */

  Store.search = function (query) {
    var all = Store.list();
    var q = (query || '').trim().toLowerCase();
    if (!q) return all;
    var terms = q.split(/\s+/);
    return all.filter(function (p) {
      var hay = ((p.title || 'untitled') + ' ' + (p.author || '')).toLowerCase();
      return terms.every(function (term) { return hay.indexOf(term) !== -1; });
    });
  };

  /* --- Backup --------------------------------------------------------------- */

  /* Nothing in this browser survives a cleared cache, so the whole library has
     to be able to leave as one file and come back on another machine. */

  var BACKUP_FORMAT = 'screenwriter-backup';

  Store.exportAll = function () {
    var projects = [];
    Store.list().forEach(function (entry) {
      var doc = Store.load(entry.id);
      if (doc) projects.push(doc);
    });
    return {
      format: BACKUP_FORMAT,
      version: 1,
      savedAt: Date.now(),
      projects: projects
    };
  };

  Store.isBackup = function (data) {
    return !!(data && data.format === BACKUP_FORMAT && Array.isArray(data.projects));
  };

  /* Restores alongside whatever is already here — never over it. A script whose
     id is already taken comes in under a fresh one, so a backup can be opened
     twice without a scrappy half-overwrite of the newer work. Returns
     { added, failed }; failed counts scripts localStorage had no room for. */
  Store.importAll = function (data) {
    if (!Store.isBackup(data)) return null;

    /* Trashed scripts still hold their records, so their ids are taken too —
       an import must never land on top of one. */
    var taken = {};
    Store.list().forEach(function (p) { taken[p.id] = true; });
    Store.listTrash().forEach(function (p) { taken[p.id] = true; });

    var added = 0;
    var failed = 0;
    data.projects.forEach(function (raw) {
      var doc = SW.sanitizeDoc(raw);
      if (!doc.id || taken[doc.id]) doc.id = SW.uid('proj');
      taken[doc.id] = true;
      if (Store.save(doc, true)) added++;
      else failed++;
    });
    return { added: added, failed: failed };
  };

  /* --- Migration ------------------------------------------------------------ */

  /* The single-document builds kept everything under one key. Move it into the
     library the first time this version runs, then leave the old key alone. */
  Store.migrateLegacy = function () {
    if (Store.list().length) return null;
    var legacy = read(LEGACY_KEY);
    if (!legacy || !legacy.doc) return null;

    var doc = SW.sanitizeDoc(legacy.doc);
    doc.id = SW.uid('proj');
    doc.createdAt = legacy.savedAt || Date.now();
    doc.updatedAt = legacy.savedAt || Date.now();
    if (!doc.title && legacy.fileName) {
      doc.title = String(legacy.fileName).replace(/\.[^.]+$/, '');
    }
    Store.save(doc);
    return doc;
  };
})(window);
