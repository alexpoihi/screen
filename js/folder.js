/* folder.js — keeping the library as real files in a folder the writer picks.

   The library still lives in localStorage: it is synchronous, it is fast, and
   the editor was built on it. This is a mirror over the top. Every save queues
   a write of that one script's file; every delete takes its file away. On
   startup the folder and the library are reconciled, so a folder inside
   Dropbox or Drive carries the work between machines.

   Only Chrome and Edge have the File System Access API, and only over https or
   localhost — never from a double-clicked file. Everywhere else this module
   stays quiet and the library behaves exactly as it did before.

   One rule the writer has to know, and the status line says it: scripts are
   deleted in the app, not in Finder. A file that disappears from the folder
   while a script is still in the library is written out again on the next
   reconcile — the library is what remembers, the folder is what it keeps. */
(function (global) {
  'use strict';

  var SW = global.SW;
  var Store = SW.store;
  var F = SW.folder = {};

  var DB_NAME = 'screenwriter.folder';
  var STORE_NAME = 'handles';
  var HANDLE_KEY = 'library';

  var WRITE_DELAY = 700;   /* let a burst of typing settle into one write */

  var handle = null;       /* FileSystemDirectoryHandle, once granted */
  var state = 'off';       /* off | asking | on | blocked | unsupported | error */
  var detail = '';         /* folder name, or what went wrong */
  var applying = false;    /* true while the folder writes into the library */
  var names = {};          /* project id -> the filename it lives under */
  var pending = {};        /* project id -> timer, so writes coalesce */
  var chain = Promise.resolve();  /* every write, one after another */
  var listeners = [];

  /* The protocol check is not belt and braces. A page opened straight off the
     disk reports itself as a secure context, so the picker can look available
     when it is not — offering a button that throws is worse than hiding it. */
  F.supported = typeof global.showDirectoryPicker === 'function' &&
                (global.location.protocol === 'https:' ||
                 global.location.protocol === 'http:');

  if (!F.supported) state = 'unsupported';

  /* --- Telling the app --------------------------------------------------- */

  F.onChange = function (fn) { if (typeof fn === 'function') listeners.push(fn); };

  F.state = function () {
    return { state: state, detail: detail, name: handle ? handle.name : '' };
  };

  function setState(next, why) {
    state = next;
    detail = why || '';
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](F.state()); } catch (e) { /* ignore */ }
    }
  }

  /* --- Remembering the folder across visits ------------------------------- */

  /* The handle itself is stored, not a path: a path would be meaningless to
     the browser, and only the handle carries the permission with it. */

  function db() {
    return new Promise(function (resolve, reject) {
      var req = global.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () {
        req.result.createObjectStore(STORE_NAME);
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function idb(mode, run) {
    return db().then(function (conn) {
      return new Promise(function (resolve, reject) {
        var tx = conn.transaction(STORE_NAME, mode);
        var req = run(tx.objectStore(STORE_NAME));
        tx.oncomplete = function () { conn.close(); resolve(req ? req.result : null); };
        tx.onerror = function () { conn.close(); reject(tx.error); };
      });
    });
  }

  function rememberHandle(dir) {
    return idb('readwrite', function (s) { return s.put(dir, HANDLE_KEY); })
      .catch(function () { /* the folder still works for this visit */ });
  }

  function recallHandle() {
    return idb('readonly', function (s) { return s.get(HANDLE_KEY); })
      .catch(function () { return null; });
  }

  function forgetHandle() {
    return idb('readwrite', function (s) { return s.delete(HANDLE_KEY); })
      .catch(function () { /* ignore */ });
  }

  /* --- Permission --------------------------------------------------------- */

  /* Chrome hands back a remembered folder without permission attached. Asking
     for it again needs a click, so a page that simply reloads goes to
     'blocked' and puts a Reconnect button up rather than dying quietly. */
  function permission(dir, ask) {
    var opts = { mode: 'readwrite' };
    if (!dir.queryPermission) return Promise.resolve(true);
    return dir.queryPermission(opts).then(function (status) {
      if (status === 'granted') return true;
      if (!ask || !dir.requestPermission) return false;
      return dir.requestPermission(opts).then(function (next) {
        return next === 'granted';
      });
    }).catch(function () { return false; });
  }

  /* --- Filenames ---------------------------------------------------------- */

  /* Named for the script, so the folder reads like a shelf rather than a
     database. Two scripts called the same thing get -2, -3 after them. */
  function fileNameFor(doc, taken) {
    var base = SW.slugify(SW.docTitleOrDefault(doc));
    var name = base + '.json';
    var n = 2;
    while (taken[name] && taken[name] !== doc.id) {
      name = base + '-' + n + '.json';
      n++;
    }
    return name;
  }

  function takenNames() {
    var taken = {};
    for (var id in names) {
      if (Object.prototype.hasOwnProperty.call(names, id)) taken[names[id]] = id;
    }
    return taken;
  }

  /* --- Reading the folder -------------------------------------------------- */

  function eachFile(dir, onFile) {
    var out = [];
    /* values() is an async iterator; kept as a plain recursive walk so this
       file stays ES5 like the rest of the app. */
    var it = dir.values();
    function step() {
      return it.next().then(function (res) {
        if (res.done) return out;
        var entry = res.value;
        if (entry.kind === 'file' && /\.json$/i.test(entry.name)) {
          return onFile(entry).then(function (item) {
            if (item) out.push(item);
            return step();
          });
        }
        return step();
      });
    }
    return step();
  }

  function readAll(dir) {
    return eachFile(dir, function (entry) {
      return entry.getFile()
        .then(function (file) { return file.text(); })
        .then(function (text) {
          var raw;
          try { raw = JSON.parse(text); } catch (e) { return null; }
          /* Only files this app wrote carry an id — anything else in the
             folder is left strictly alone. */
          if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') return null;
          return { name: entry.name, doc: raw };
        })
        .catch(function () { return null; });
    });
  }

  /* --- Writing ------------------------------------------------------------- */

  function writeDoc(doc) {
    if (!handle) return Promise.resolve(false);
    var taken = takenNames();
    var wanted = fileNameFor(doc, taken);
    var had = names[doc.id];

    return handle.getFileHandle(wanted, { create: true })
      .then(function (fh) {
        return fh.createWritable().then(function (w) {
          return w.write(JSON.stringify(doc, null, 2)).then(function () { return w.close(); });
        });
      })
      .then(function () {
        names[doc.id] = wanted;
        /* A retitled script moves to a new filename; the old one goes, so the
           folder never fills up with stale copies of the same work. */
        if (had && had !== wanted) {
          return handle.removeEntry(had).catch(function () { /* already gone */ });
        }
      })
      .then(function () { return true; })
      .catch(function (err) {
        setState('error', err && err.message ? err.message : 'could not write to the folder');
        return false;
      });
  }

  function deleteDoc(id) {
    if (!handle || !names[id]) return Promise.resolve(false);
    var name = names[id];
    delete names[id];
    return handle.removeEntry(name)
      .then(function () { return true; })
      .catch(function () { return false; });
  }

  function queue(run) {
    chain = chain.then(run, run);
    return chain;
  }

  /* --- Reconciling --------------------------------------------------------- */

  /* Newest wins, by the updatedAt each side already keeps. A script only in
     the folder is brought in; a script only in the library is written out. */
  F.reconcile = function () {
    if (!handle) return Promise.resolve(null);

    return readAll(handle).then(function (files) {
      var byId = {};
      names = {};
      files.forEach(function (item) {
        var id = item.doc.id;
        /* Two files claiming one script: the newer is kept as the real one. */
        if (byId[id] && (byId[id].doc.updatedAt || 0) >= (item.doc.updatedAt || 0)) return;
        byId[id] = item;
        names[id] = item.name;
      });

      var here = {};
      Store.list().forEach(function (entry) { here[entry.id] = entry; });

      var pulled = 0, pushed = 0;

      applying = true;
      try {
        Object.keys(byId).forEach(function (id) {
          var fileDoc = byId[id].doc;
          var mine = here[id];
          if (mine && (mine.updatedAt || 0) >= (fileDoc.updatedAt || 0)) return;
          /* Deleted here on purpose: a leftover file must not undo that. */
          if (Store.isTrashed(id)) return;
          var doc = SW.sanitizeDoc(fileDoc);
          doc.id = id;
          if (Store.save(doc, true)) pulled++;
        });
      } finally {
        applying = false;
      }

      var writes = [];
      Store.list().forEach(function (entry) {
        var fromFile = byId[entry.id];
        if (fromFile && (fromFile.doc.updatedAt || 0) >= (entry.updatedAt || 0)) return;
        var doc = Store.load(entry.id);
        if (!doc) return;
        pushed++;
        writes.push(function () { return writeDoc(doc); });
      });

      return writes.reduce(function (p, run) {
        return p.then(run);
      }, Promise.resolve()).then(function () {
        return { pulled: pulled, pushed: pushed, files: files.length };
      });
    }).catch(function (err) {
      setState('error', err && err.message ? err.message : 'could not read the folder');
      return null;
    });
  };

  /* --- Connecting ---------------------------------------------------------- */

  function begin(dir) {
    handle = dir;
    setState('on');
    return F.reconcile().then(function (result) {
      if (state === 'on') setState('on');
      return result;
    });
  }

  /* Needs a click behind it: browsers only open the picker for a real gesture. */
  F.connect = function () {
    if (!F.supported) return Promise.resolve(null);
    setState('asking');
    return global.showDirectoryPicker({ id: 'screenwriter-library', mode: 'readwrite' })
      .then(function (dir) {
        return permission(dir, true).then(function (ok) {
          if (!ok) { setState('off'); return null; }
          return rememberHandle(dir).then(function () { return begin(dir); });
        });
      })
      .catch(function (err) {
        /* Closing the picker is not a failure. */
        if (err && err.name === 'AbortError') { setState(handle ? 'on' : 'off'); return null; }
        setState('error', err && err.message ? err.message : 'the folder could not be opened');
        return null;
      });
  };

  /* Re-asking for a folder already chosen, after a reload dropped permission. */
  F.reconnect = function () {
    if (!F.supported) return Promise.resolve(null);
    return recallHandle().then(function (dir) {
      if (!dir) return F.connect();
      return permission(dir, true).then(function (ok) {
        if (!ok) { setState('blocked', dir.name); return null; }
        return begin(dir);
      });
    });
  };

  F.disconnect = function () {
    handle = null;
    names = {};
    return forgetHandle().then(function () {
      setState(F.supported ? 'off' : 'unsupported');
    });
  };

  /* Startup: silent. Permission is never demanded of someone who has just
     opened the page — if it has lapsed the button says Reconnect instead. */
  F.restore = function () {
    if (!F.supported) return Promise.resolve(null);
    return recallHandle().then(function (dir) {
      if (!dir) return null;
      return permission(dir, false).then(function (ok) {
        if (!ok) {
          handle = null;
          setState('blocked', dir.name);
          /* Held on to so Reconnect knows which folder it is asking about. */
          return null;
        }
        return begin(dir);
      });
    }).catch(function () { return null; });
  };

  /* --- Following the library ------------------------------------------------ */

  Store.watch(function (kind, payload) {
    if (!handle || applying) return;

    if (kind === 'remove') {
      var id = payload;
      if (pending[id]) { clearTimeout(pending[id]); delete pending[id]; }
      queue(function () { return deleteDoc(id); });
      return;
    }

    if (kind === 'save') {
      var doc = payload;
      if (pending[doc.id]) clearTimeout(pending[doc.id]);
      pending[doc.id] = setTimeout(function () {
        delete pending[doc.id];
        /* Read back from the library so the very latest text is written, not
           whatever the document looked like when the timer was set. */
        var fresh = Store.load(doc.id);
        if (fresh) queue(function () { return writeDoc(fresh); });
      }, WRITE_DELAY);
    }
  });

  /* Anything still waiting on its timer goes now — the tab may be closing. */
  F.flush = function () {
    var ids = Object.keys(pending);
    ids.forEach(function (id) {
      clearTimeout(pending[id]);
      delete pending[id];
      var doc = Store.load(id);
      if (doc) queue(function () { return writeDoc(doc); });
    });
    return chain;
  };

  F.pendingCount = function () { return Object.keys(pending).length; };
})(window);
