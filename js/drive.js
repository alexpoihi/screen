/* drive.js — keeping the library in a folder in Google Drive.

   The same idea as folder.js, over the network instead of the disk. The
   library still lives in localStorage; this is a mirror. Every save queues an
   upload of that one script; every delete trashes its file; on connect the
   two sides are reconciled, newest wins. Nothing else in the app knows Drive
   exists.

   Why this as well as folder.js: the folder mirror needs Drive for desktop
   running on the machine you are at. This works from any browser signed in to
   Google — the iPad, a borrowed laptop, the hosted copy at pages.dev.

   Scope is drive.file, the narrowest one Google offers: Screen can see the
   files it created and nothing else in your Drive. It cannot read the rest,
   and it is not asking to.

   The access token is kept in localStorage until it lapses, which is about an
   hour. The alternative — memory only — meant signing in again on every single
   refresh, because a browser app has no refresh token to fall back on and a
   silent renewal attempted at page load is just a popup, which browsers block
   when no click asked for it. An hour of quiet is worth more here than the
   difference between a token in this browser's storage and a token in this
   browser's memory. Disconnecting deletes it. */
(function (global) {
  'use strict';

  var SW = global.SW;
  var Store = SW.store;
  var D = SW.drive = {};

  var GIS_SRC = 'https://accounts.google.com/gsi/client';
  var GAPI_SRC = 'https://apis.google.com/js/api.js';
  var SCOPE = 'https://www.googleapis.com/auth/drive.file';
  var API = 'https://www.googleapis.com/drive/v3';
  var UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
  var FOLDER_MIME = 'application/vnd.google-apps.folder';

  /* Longer than the folder mirror's 700ms: every write here is a round trip,
     and nobody needs their half-typed sentence in the cloud that badly. */
  var WRITE_DELAY = 2000;

  var FILES_KEY = 'screenwriter.drive.files';    /* project id -> Drive file id */
  var FOLDER_KEY = 'screenwriter.drive.folderId';
  var CHOSEN_KEY = 'screenwriter.drive.folderChosen';  /* picked, not found */
  var ON_KEY = 'screenwriter.drive.on';          /* reconnect quietly next visit */
  var TOKEN_KEY = 'screenwriter.drive.token';    /* the access token, until it lapses */

  var cfg = (SW.config || {});
  var clientId = cfg.driveClientId || '';
  var folderName = cfg.driveFolderName || 'Screen';
  var pickerKey = cfg.drivePickerApiKey || '';

  var token = null;          /* { value: string, expires: ms epoch } */
  var tokenClient = null;
  var gisLoading = null;
  var folderId = null;
  var fileIds = {};
  var state = 'off';         /* off | asking | on | blocked | unsupported | error */
  var detail = '';
  var applying = false;      /* true while Drive writes into the library */
  var pending = {};
  var chain = Promise.resolve();
  var listeners = [];
  var busy = 0;             /* uploads in flight, for the cloud in the corner */
  var seen = null;          /* what the last look at the folder found */

  /* Google will not run OAuth from a page served off the disk, and localhost
     is the one insecure origin it makes an exception for. */
  var loc = global.location;
  var secure = loc.protocol === 'https:' ||
               loc.hostname === 'localhost' || loc.hostname === '127.0.0.1';

  D.supported = secure && !!clientId;
  if (!D.supported) state = 'unsupported';

  /* Picking needs a key of its own, so it can be configured — or not —
     separately from sync itself. */
  D.canPick = function () { return D.supported && !!pickerKey && state === 'on'; };

  /* Set up for picking, whether or not the connection is live yet. The empty
     library offers it before anyone has signed in, and signs in on the way. */
  D.pickable = function () { return D.supported && !!pickerKey; };

  /* --- Telling the app ------------------------------------------------------ */

  D.onChange = function (fn) { if (typeof fn === 'function') listeners.push(fn); };

  D.state = function () {
    return {
      state: state, detail: detail, name: folderName, busy: busy > 0,
      /* null until the folder has been looked in. A count of 0 is a fact
         worth reporting, and quite different from not having looked. */
      seen: seen,
      canPick: D.canPick(),
      /* Drive keeps a folder's id when it is moved, so this link stays true
         wherever the writer decides the folder should live. */
      folderId: folderId
    };
  };

  function tell() {
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](D.state()); } catch (e) { /* a watcher must not break a save */ }
    }
  }

  /* Work in flight, said out loud. Not a state change — the arrangement with
     Drive is the same mid-upload as it is between them — so it goes round the
     listeners without touching `state`. */
  function working(delta) {
    var was = busy > 0;
    busy = Math.max(0, busy + delta);
    if (was !== (busy > 0)) tell();
  }

  function setState(next, why) {
    state = next;
    detail = why || '';
    tell();
  }

  /* --- Remembering ---------------------------------------------------------- */

  function readJson(key, fallback) {
    try {
      var raw = global.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }

  function writeJson(key, value) {
    try { global.localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* full */ }
  }

  function forget(key) {
    try { global.localStorage.removeItem(key); } catch (e) { /* ignore */ }
  }

  function saveFileIds() { writeJson(FILES_KEY, fileIds); }

  /* --- Signing in ----------------------------------------------------------- */

  function loadGis() {
    if (global.google && global.google.accounts && global.google.accounts.oauth2) {
      return Promise.resolve();
    }
    if (gisLoading) return gisLoading;

    gisLoading = new Promise(function (resolve, reject) {
      var tag = document.createElement('script');
      tag.src = GIS_SRC;
      tag.async = true;
      tag.onload = function () { resolve(); };
      tag.onerror = function () { reject(new Error('Google sign-in could not be loaded')); };
      document.head.appendChild(tag);
    });
    return gisLoading;
  }

  function fresh() {
    /* A minute's grace, so a token cannot lapse midway through an upload. */
    return token && token.expires - Date.now() > 60000;
  }

  function rememberToken(value, seconds) {
    token = { value: value, expires: Date.now() + ((seconds || 3600) * 1000) };
    writeJson(TOKEN_KEY, token);
    return token.value;
  }

  function recallToken() {
    var saved = readJson(TOKEN_KEY, null);
    if (saved && saved.value) token = saved;
    return fresh();
  }

  function dropToken() {
    token = null;
    forget(TOKEN_KEY);
  }

  /* Always prompt: '' — Google shows the account chooser the first time and
     skips it afterwards, which is the difference between signing in once and
     signing in on every visit. Needs a click behind it either way. */
  function requestToken() {
    if (fresh()) return Promise.resolve(token.value);

    return loadGis().then(function () {
      return new Promise(function (resolve, reject) {
        if (!tokenClient) {
          tokenClient = global.google.accounts.oauth2.initTokenClient({
            client_id: clientId,
            scope: SCOPE,
            callback: function () { /* replaced per request, below */ }
          });
        }

        tokenClient.callback = function (res) {
          if (res && res.access_token) {
            resolve(rememberToken(res.access_token, res.expires_in));
            return;
          }
          reject(new Error((res && res.error) || 'Google did not return access'));
        };

        tokenClient.error_callback = function (err) {
          reject(new Error((err && err.type) || 'the Google window was closed'));
        };

        try {
          tokenClient.requestAccessToken({ prompt: '' });
        } catch (err) {
          reject(err);
        }
      });
    });
  }

  /* --- Talking to Drive ------------------------------------------------------ */

  function call(url, options, retried) {
    var opts = options || {};
    return requestToken().then(function (access) {
      var headers = {};
      for (var k in (opts.headers || {})) {
        if (Object.prototype.hasOwnProperty.call(opts.headers, k)) headers[k] = opts.headers[k];
      }
      headers.Authorization = 'Bearer ' + access;

      return fetch(url, {
        method: opts.method || 'GET',
        headers: headers,
        body: opts.body
      });
    }).then(function (res) {
      /* The token went stale early, or was revoked: drop it and try once more
         before giving up and asking. */
      if ((res.status === 401 || res.status === 403) && !retried) {
        dropToken();
        return call(url, options, true);
      }
      if (!res.ok) {
        return res.text().then(function (text) {
          var message = 'Drive said ' + res.status;
          try {
            var parsed = JSON.parse(text);
            if (parsed.error && parsed.error.message) message = parsed.error.message;
          } catch (e) { /* the status will do */ }
          throw new Error(message);
        });
      }
      if (opts.raw) return res;
      return res.status === 204 ? null : res.json();
    });
  }

  function query(q, fields) {
    return call(API + '/files?q=' + encodeURIComponent(q) +
                '&fields=' + encodeURIComponent(fields) +
                '&pageSize=1000&spaces=drive');
  }

  /* Find the folder, or make it. The id is remembered, but checked — a folder
     the writer dragged to the bin should not take the next month of work with
     it in silence. */
  /* Of several folders wearing the same name, the one with the most scripts
     in it. A tie goes to the first, which is the oldest. */
  function pickFullest(files) {
    return files.reduce(function (chain, f) {
      return chain.then(function (best) {
        return query("'" + f.id + "' in parents and trashed=false", 'files(id)')
          .then(function (res) {
            var n = ((res && res.files) || []).length;
            return (!best || n > best.n) ? { id: f.id, n: n } : best;
          })
          .catch(function () { return best; });
      });
    }, Promise.resolve(null)).then(function (best) {
      return best ? best.id : files[0].id;
    });
  }

  function ensureFolder() {
    var known = readJson(FOLDER_KEY, null);
    var chosen = readJson(CHOSEN_KEY, false);

    var check = known
      ? call(API + '/files/' + encodeURIComponent(known) + '?fields=id,trashed')
          .then(function (f) { return (f && !f.trashed) ? f.id : null; })
          .catch(function () { return null; })
      : Promise.resolve(null);

    return check.then(function (id) {
      if (id) { folderId = id; return id; }

      /* A folder that was chosen and has since gone is a question for the
         writer, not something to paper over by making another one and
         syncing into it as though nothing had happened. */
      if (chosen) {
        throw new Error('the folder you chose is gone — choose another in Settings');
      }

      return query("mimeType='" + FOLDER_MIME + "' and name='" +
                   folderName.replace(/'/g, "\\'") + "' and trashed=false",
                   'files(id,name)')
        .then(function (res) {
          var files = (res && res.files) || [];
          /* More than one of its own folders by this name should not happen,
             but if it has, the one holding scripts is the real one. */
          if (files.length === 1) return files[0].id;
          if (files.length > 1) return pickFullest(files);

          return call(API + '/files?fields=id', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: folderName, mimeType: FOLDER_MIME })
          }).then(function (made) { return made.id; });
        })
        .then(function (id) {
          folderId = id;
          writeJson(FOLDER_KEY, id);
          return id;
        });
    });
  }

  /* --- Writing --------------------------------------------------------------- */

  function fileNameFor(doc) {
    return SW.slugify(SW.docTitleOrDefault(doc)) + '.json';
  }

  function multipart(metadata, body) {
    var boundary = 'screen-' + Date.now();
    return {
      type: 'multipart/related; boundary=' + boundary,
      payload: '--' + boundary + '\r\n' +
        'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
        JSON.stringify(metadata) + '\r\n' +
        '--' + boundary + '\r\n' +
        'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
        body + '\r\n' +
        '--' + boundary + '--'
    };
  }

  function writeDoc(doc) {
    if (!folderId) return Promise.resolve(false);

    var existing = fileIds[doc.id];
    var metadata = {
      name: fileNameFor(doc),
      /* The id of the script, carried on the file itself, so the two sides can
         still be matched up after a rename on either of them. */
      appProperties: { screenId: doc.id }
    };
    if (!existing) metadata.parents = [folderId];

    var part = multipart(metadata, JSON.stringify(doc, null, 2));
    var url = existing
      ? UPLOAD + '/files/' + encodeURIComponent(existing) + '?uploadType=multipart&fields=id'
      : UPLOAD + '/files?uploadType=multipart&fields=id';

    return call(url, {
      method: existing ? 'PATCH' : 'POST',
      headers: { 'Content-Type': part.type },
      body: part.payload
    }).then(function (res) {
      if (res && res.id) {
        fileIds[doc.id] = res.id;
        saveFileIds();
      }
      if (state === 'error') setState('on');
      return true;
    }).catch(function (err) {
      /* The file was deleted in Drive: forget it and let the next save remake it. */
      if (existing && /not found|File not found/i.test(err.message || '')) {
        delete fileIds[doc.id];
        saveFileIds();
      }
      setState('error', err && err.message ? err.message : 'could not save to Drive');
      return false;
    });
  }

  /* Trashed, not destroyed. Drive's own bin is a better safety net than
     anything this app could offer, and Screen has its own trash besides. */
  function deleteDoc(id) {
    var fileId = fileIds[id];
    if (!fileId) return Promise.resolve(false);
    delete fileIds[id];
    saveFileIds();

    return call(API + '/files/' + encodeURIComponent(fileId), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true })
    }).then(function () { return true; })
      .catch(function () { return false; });
  }

  function queue(run) {
    working(1);
    chain = chain.then(run, run).then(function (result) {
      working(-1);
      return result;
    });
    return chain;
  }

  /* --- Reconciling ------------------------------------------------------------ */

  D.reconcile = function () {
    if (!folderId) return Promise.resolve(null);

    return query("'" + folderId + "' in parents and trashed=false",
                 'files(id,name,appProperties,modifiedTime)')
      .then(function (res) {
        var files = (res && res.files) || [];

        /* Only files Screen wrote. Anything else the writer has put in the
           folder is theirs, and is left alone. */
        var mine = files.filter(function (f) {
          return f.appProperties && f.appProperties.screenId;
        });

        var here = {};
        Store.list().forEach(function (entry) { here[entry.id] = entry; });

        var reads = mine.map(function (f) {
          return function () {
            var id = f.appProperties.screenId;
            fileIds[id] = f.id;

            var local = here[id];
            /* Deleted here on purpose: a file left behind must not undo that. */
            if (Store.isTrashed(id)) return Promise.resolve(0);
            /* Drive's modifiedTime is enough to rule a read out, and saves
               fetching the body of every script on every connect. */
            if (local && new Date(f.modifiedTime).getTime() <= (local.updatedAt || 0)) {
              return Promise.resolve(0);
            }

            return call(API + '/files/' + encodeURIComponent(f.id) + '?alt=media', { raw: true })
              .then(function (response) { return response.json(); })
              .then(function (raw) {
                if (!raw || typeof raw !== 'object') return 0;
                var local2 = here[id];
                if (local2 && (local2.updatedAt || 0) >= (raw.updatedAt || 0)) return 0;

                var doc = SW.sanitizeDoc(raw);
                doc.id = id;
                applying = true;
                try { return Store.save(doc, true) ? 1 : 0; }
                finally { applying = false; }
              })
              .catch(function () { return 0; });
          };
        });

        return reads.reduce(function (p, run) {
          return p.then(function (count) {
            return run().then(function (n) { return count + n; });
          });
        }, Promise.resolve(0)).then(function (pulled) {
          saveFileIds();

          /* Anything here that Drive has not got, or has an older copy of. */
          var writes = [];
          Store.list().forEach(function (entry) {
            var f = mine.filter(function (x) {
              return x.appProperties.screenId === entry.id;
            })[0];
            if (f && new Date(f.modifiedTime).getTime() >= (entry.updatedAt || 0)) return;
            var doc = Store.load(entry.id);
            if (!doc) return;
            writes.push(function () { return writeDoc(doc); });
          });

          var pushed = writes.length;
          return writes.reduce(function (p, run) { return p.then(run); }, Promise.resolve())
            .then(function () {
              seen = { files: mine.length, at: Date.now() };
              tell();
              return { pulled: pulled, pushed: pushed, files: mine.length };
            });
        });
      })
      .catch(function (err) {
        setState('error', err && err.message ? err.message : 'could not read the Drive folder');
        return null;
      });
  };

  /* --- Adopting a script already in Drive ---------------------------------------
     drive.file grants access to two kinds of file: the ones this app made, and
     the ones the writer hands it through Google's own picker. Everything above
     is about the first kind. This is the second, and it is the only way a file
     put in the folder by hand can ever be read — short of asking to read the
     whole of someone's Drive, which is not a trade worth making for this.

     Picking is only half of it. The file is then stamped as ours and moved
     into the Screen folder, so from that moment it is an ordinary member of
     the library: saved over in place rather than copied, and found by the
     reconcile on every other machine. */

  function loadPicker() {
    if (global.google && global.google.picker) return Promise.resolve();

    return new Promise(function (resolve, reject) {
      function ready() {
        global.gapi.load('picker', {
          callback: function () { resolve(); },
          onerror: function () { reject(new Error('the Drive picker could not start')); }
        });
      }
      if (global.gapi && global.gapi.load) { ready(); return; }

      var tag = document.createElement('script');
      tag.src = GAPI_SRC;
      tag.async = true;
      tag.onload = ready;
      tag.onerror = function () { reject(new Error('the Drive picker could not be loaded')); };
      document.head.appendChild(tag);
    });
  }

  /* Resolves with the ids the writer chose, or an empty list if they closed
     it. Needs a click behind it, like everything else Google opens. */
  D.pick = function () {
    if (!D.canPick()) return Promise.resolve([]);

    return requestToken().then(function (access) {
      return loadPicker().then(function () {
        return new Promise(function (resolve) {
          /* Neither a type filter nor a starting folder, and both for the
             same reason: either one can hide the very file being looked for.

             Drive does not reliably record a .json as application/json — how
             it was put there decides, and text/plain and
             application/octet-stream are both common — so filtering on that
             empties the picker.

             The folder is worse. Under drive.file the app can only see what
             it made, so a Screen folder created by hand is invisible to it
             and it will have quietly made a second one of its own. Opening
             the picker in that folder shows the empty one. Picking anywhere
             in Drive and letting adopt move the file in is what untangles
             that, so the whole of Drive is offered. */
          var view = new global.google.picker.DocsView(global.google.picker.ViewId.DOCS)
            .setIncludeFolders(true)
            .setSelectFolderEnabled(false);

          var picker = new global.google.picker.PickerBuilder()
            .addView(view)
            .enableFeature(global.google.picker.Feature.MULTISELECT_ENABLED)
            .setOAuthToken(access)
            .setDeveloperKey(pickerKey)
            .setTitle('Choose a script to add to Screen')
            .setCallback(function (data) {
              var action = data[global.google.picker.Response.ACTION];
              if (action === global.google.picker.Action.PICKED) {
                resolve((data[global.google.picker.Response.DOCUMENTS] || [])
                  .map(function (d) { return d[global.google.picker.Document.ID]; }));
              } else if (action === global.google.picker.Action.CANCEL) {
                resolve([]);
              }
            })
            .build();

          picker.setVisible(true);
        });
      });
    }).catch(function (err) {
      setState('error', err && err.message ? err.message : 'the picker would not open');
      return [];
    });
  };

  /* One picked file, taken into the library and claimed in Drive. */
  function adoptOne(fileId) {
    return call(API + '/files/' + encodeURIComponent(fileId) +
                '?fields=id,name,parents')
      .then(function (meta) {
        return call(API + '/files/' + encodeURIComponent(fileId) + '?alt=media', { raw: true })
          .then(function (response) { return response.json(); })
          .then(function (raw) {
            if (!raw || typeof raw !== 'object') {
              throw new Error((meta.name || 'That file') + ' is not a Screen script');
            }

            var doc = SW.sanitizeDoc(raw);

            /* Keep the script's own identity where it can be kept: a file
               written by Screen elsewhere is the same script coming home, not
               a second copy of it. A collision with something already here
               gets a new id instead of overwriting it. */
            var taken = {};
            Store.list().forEach(function (p) { taken[p.id] = true; });
            Store.listTrash().forEach(function (p) { taken[p.id] = true; });
            if (!doc.id || taken[doc.id]) doc.id = SW.uid('proj');

            /* Claim it, and bring it in with the others. */
            var move = folderId && meta.parents && meta.parents.indexOf(folderId) === -1
              ? '&addParents=' + encodeURIComponent(folderId) +
                '&removeParents=' + encodeURIComponent(meta.parents.join(','))
              : '';

            return call(API + '/files/' + encodeURIComponent(fileId) + '?fields=id' + move, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ appProperties: { screenId: doc.id } })
            }).then(function () {
              fileIds[doc.id] = fileId;
              saveFileIds();
              /* Already in Drive and already stamped, so this must not bounce
                 straight back out as a fresh upload. */
              applying = true;
              try { Store.save(doc, true); } finally { applying = false; }
              return doc;
            });
          });
      });
  }

  /* Returns { added, failed, titles }. One bad file does not stop the rest. */
  D.adopt = function (ids) {
    var added = [], failed = 0;

    return (ids || []).reduce(function (chain, id) {
      return chain.then(function () {
        return adoptOne(id)
          .then(function (doc) { added.push(SW.docTitleOrDefault(doc)); })
          .catch(function () { failed++; });
      });
    }, Promise.resolve()).then(function () {
      if (added.length) { seen = null; tell(); }
      return { added: added.length, failed: failed, titles: added };
    });
  };

  /* --- Choosing where the scripts live -------------------------------------------
     Picking a folder is the only way to point the app at one it did not make
     itself: under drive.file a folder created by hand is invisible, so it
     cannot be searched for by name, only handed over. Google grants access to
     what is picked, which is enough to write into it.

     What it does not grant is sight of what is already in there — a picked
     folder's contents are not covered. Files that were there before still
     have to come in one at a time through Add from Drive. */

  function pickFolder() {
    return requestToken().then(function (access) {
      return loadPicker().then(function () {
        return new Promise(function (resolve) {
          var view = new global.google.picker.DocsView(
                       global.google.picker.ViewId.FOLDERS)
            .setIncludeFolders(true)
            .setSelectFolderEnabled(true)
            .setMimeTypes(FOLDER_MIME);

          var picker = new global.google.picker.PickerBuilder()
            .addView(view)
            .setOAuthToken(access)
            .setDeveloperKey(pickerKey)
            .setTitle('Choose the folder Screen should keep scripts in')
            .setCallback(function (data) {
              var action = data[global.google.picker.Response.ACTION];
              if (action === global.google.picker.Action.PICKED) {
                var doc = (data[global.google.picker.Response.DOCUMENTS] || [])[0];
                resolve(doc ? {
                  id: doc[global.google.picker.Document.ID],
                  name: doc[global.google.picker.Document.NAME]
                } : null);
              } else if (action === global.google.picker.Action.CANCEL) {
                resolve(null);
              }
            })
            .build();

          picker.setVisible(true);
        });
      });
    });
  }

  /* Everything the app already keeps in Drive follows the library to its new
     home, so one folder holds the lot rather than the scripts being split
     across wherever each of them happened to be written. */
  function moveLibraryTo(target) {
    var ids = Object.keys(fileIds);

    return ids.reduce(function (chain, projectId) {
      var fileId = fileIds[projectId];
      return chain.then(function (moved) {
        return call(API + '/files/' + encodeURIComponent(fileId) + '?fields=parents')
          .then(function (meta) {
            var parents = meta.parents || [];
            if (parents.indexOf(target) !== -1) return moved;
            return call(API + '/files/' + encodeURIComponent(fileId) +
                        '?fields=id&addParents=' + encodeURIComponent(target) +
                        (parents.length
                          ? '&removeParents=' + encodeURIComponent(parents.join(','))
                          : ''),
                        { method: 'PATCH' })
              .then(function () { return moved + 1; });
          })
          .catch(function () { return moved; });
      });
    }, Promise.resolve(0));
  }

  /* Resolves with { name, moved } once the move is done, or null if the
     writer closed the picker. */
  D.chooseFolder = function () {
    if (!D.canPick()) return Promise.resolve(null);

    return pickFolder().then(function (choice) {
      if (!choice) return null;

      folderName = choice.name || folderName;
      folderId = choice.id;
      writeJson(FOLDER_KEY, folderId);
      writeJson(CHOSEN_KEY, true);

      return moveLibraryTo(folderId).then(function (moved) {
        seen = null;
        setState('on');
        return { name: folderName, moved: moved };
      });
    }).catch(function (err) {
      setState('error', err && err.message ? err.message : 'the folder could not be set');
      return null;
    });
  };

  /* --- Connecting -------------------------------------------------------------- */

  function begin() {
    fileIds = readJson(FILES_KEY, {});
    return ensureFolder().then(function () {
      setState('on');
      try { global.localStorage.setItem(ON_KEY, '1'); } catch (e) { /* ignore */ }
      return D.reconcile();
    });
  }

  /* Needs a click behind it: Google's window only opens for a real gesture. */
  D.connect = function () {
    if (!D.supported) return Promise.resolve(null);
    setState('asking');

    return requestToken()
      .then(function () { return begin(); })
      .catch(function (err) {
        var why = (err && err.message) || 'sign-in did not finish';
        /* Closing the Google window is a decision, not a fault. */
        if (/closed|popup|abort/i.test(why)) { setState('off'); return null; }
        setState('error', why);
        return null;
      });
  };

  D.reconnect = function () { return D.connect(); };

  /* The scripts stay in Drive. Disconnecting is about this browser only, so
     the file ids are kept — reconnecting then picks the same files back up
     instead of writing a second copy of everything. */
  D.disconnect = function () {
    dropToken();
    folderId = null;
    seen = null;
    forget(CHOSEN_KEY);
    forget(ON_KEY);
    setState(D.supported ? 'off' : 'unsupported');
    return Promise.resolve();
  };

  /* Startup: silent. A popup nobody asked for is worse than a button. */
  D.restore = function () {
    if (!D.supported) return Promise.resolve(null);
    var wanted = false;
    try { wanted = global.localStorage.getItem(ON_KEY) === '1'; } catch (e) { /* ignore */ }
    if (!wanted) return Promise.resolve(null);

    /* Last visit's token, if it has not lapsed. No sign-in window is opened
       here: nothing on a page load has a click behind it, so the browser
       would block it and the writer would see nothing but a failure. */
    if (!recallToken()) {
      setState('blocked', folderName);
      return Promise.resolve(null);
    }

    return begin().catch(function () {
      setState('blocked', folderName);
      return null;
    });
  };

  /* --- Following the library ----------------------------------------------------- */

  Store.watch(function (kind, payload) {
    if (state !== 'on' || applying) return;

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
        var latest = Store.load(doc.id);
        if (latest) queue(function () { return writeDoc(latest); });
      }, WRITE_DELAY);
    }
  });

  /* Anything still waiting on its timer goes now — the tab may be closing. */
  D.flush = function () {
    Object.keys(pending).forEach(function (id) {
      clearTimeout(pending[id]);
      delete pending[id];
      var doc = Store.load(id);
      if (doc) queue(function () { return writeDoc(doc); });
    });
    return chain;
  };

  D.pendingCount = function () { return Object.keys(pending).length; };
})(window);
