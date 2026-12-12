/* storage.js — local file open/save. Projects themselves live in store.js;
   this module only deals with files on disk.

   Uses the File System Access API where available (Chrome/Edge over http(s)),
   and falls back to a download + file picker everywhere else. */
(function (global) {
  'use strict';

  var SW = global.SW;

  var S = SW.storage = {
    fileHandle: null,
    fileName: null
  };

  S.hasFsAccess = typeof global.showSaveFilePicker === 'function' &&
                  typeof global.showOpenFilePicker === 'function';

  /* --- Downloads ---------------------------------------------------------- */

  function download(filename, text, mime) {
    var blob = new Blob([text], { type: (mime || 'text/plain') + ';charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  S.download = download;

  /* --- File save ---------------------------------------------------------- */

  var PICKER_TYPES = {
    json: { description: 'Screen. project', accept: { 'application/json': ['.json'] } },
    fountain: { description: 'Fountain screenplay', accept: { 'text/plain': ['.fountain'] } },
    txt: { description: 'Plain text', accept: { 'text/plain': ['.txt'] } }
  };

  var MIME = { json: 'application/json', fountain: 'text/plain', txt: 'text/plain' };

  function serialize(doc, ext) {
    if (ext === 'fountain') return SW.formats.toFountain(doc);
    if (ext === 'txt') return SW.formats.toPlainText(doc);
    return SW.formats.toJSON(doc);
  }

  S.serialize = serialize;

  /* Save to the handle we already own, if any. Returns a promise resolving to
     true when written, false when the caller should fall back to Save As. */
  S.save = function (doc) {
    if (!S.fileHandle) return Promise.resolve(false);
    var ext = /\.(fountain|txt|json)$/i.exec(S.fileName || '');
    ext = ext ? ext[1].toLowerCase() : 'json';
    return S.fileHandle.createWritable()
      .then(function (w) {
        return w.write(serialize(doc, ext)).then(function () { return w.close(); });
      })
      .then(function () { return true; })
      .catch(function () { return false; });
  };

  S.saveAs = function (doc, ext) {
    ext = ext || 'json';
    var suggested = SW.slugify(SW.docTitleOrDefault(doc)) + '.' + ext;

    if (S.hasFsAccess) {
      return global.showSaveFilePicker({
        suggestedName: suggested,
        types: [PICKER_TYPES[ext] || PICKER_TYPES.json]
      }).then(function (handle) {
        return handle.createWritable().then(function (w) {
          return w.write(serialize(doc, ext)).then(function () { return w.close(); });
        }).then(function () {
          if (ext === 'json' || ext === 'fountain') {
            S.fileHandle = handle;
            S.fileName = handle.name;
          }
          return true;
        });
      }).catch(function (err) {
        if (err && err.name === 'AbortError') return false;
        download(suggested, serialize(doc, ext), MIME[ext]);
        return true;
      });
    }

    download(suggested, serialize(doc, ext), MIME[ext]);
    S.fileName = suggested;
    return Promise.resolve(true);
  };

  /* --- File open ---------------------------------------------------------- */

  /* A Word document is a zip, so it comes back as bytes rather than text and
     never becomes the handle we save back to — there is no .docx writer. */
  function isBinary(name) {
    return /\.docx$/i.test(name || '');
  }

  S.open = function (fallbackInput) {
    if (S.hasFsAccess) {
      return global.showOpenFilePicker({
        types: [
          { description: 'Screenplays', accept: {
            'text/plain': ['.fountain', '.txt', '.spmd'],
            'application/json': ['.json'],
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx']
          } }
        ],
        multiple: false
      }).then(function (handles) {
        var handle = handles[0];
        return handle.getFile().then(function (file) {
          if (isBinary(file.name)) {
            return file.arrayBuffer().then(function (buffer) {
              S.fileHandle = null;
              S.fileName = file.name;
              return { name: file.name, buffer: buffer };
            });
          }
          return file.text().then(function (text) {
            S.fileHandle = handle;
            S.fileName = file.name;
            return { name: file.name, text: text };
          });
        });
      }).catch(function (err) {
        if (err && err.name === 'AbortError') return null;
        return openWithInput(fallbackInput);
      });
    }
    return openWithInput(fallbackInput);
  };

  /* --- Backup files -------------------------------------------------------- */

  /* Held apart from S.open: a backup is the whole library rather than the file
     the current script writes back to, so it must not claim fileHandle. */
  S.readBackup = function (input) {
    return new Promise(function (resolve, reject) {
      if (!input) { resolve(null); return; }
      input.value = '';
      var done = false;
      function handle() {
        if (done) return;
        done = true;
        input.removeEventListener('change', handle);
        var file = input.files && input.files[0];
        if (!file) { resolve(null); return; }
        var reader = new FileReader();
        reader.onload = function () {
          var data;
          try {
            data = JSON.parse(String(reader.result));
          } catch (e) {
            reject(new Error('that file is not a backup — it is not even JSON'));
            return;
          }
          resolve({ name: file.name, data: data });
        };
        reader.onerror = function () { reject(new Error('the file could not be read')); };
        reader.readAsText(file);
      }
      input.addEventListener('change', handle);
      input.click();
    });
  };

  function openWithInput(input) {
    return new Promise(function (resolve) {
      if (!input) { resolve(null); return; }
      input.value = '';
      var done = false;
      function handle() {
        if (done) return;
        done = true;
        input.removeEventListener('change', handle);
        var file = input.files && input.files[0];
        if (!file) { resolve(null); return; }
        var binary = isBinary(file.name);
        var reader = new FileReader();
        reader.onload = function () {
          S.fileHandle = null;
          S.fileName = file.name;
          resolve(binary
            ? { name: file.name, buffer: reader.result }
            : { name: file.name, text: String(reader.result) });
        };
        reader.onerror = function () { resolve(null); };
        if (binary) reader.readAsArrayBuffer(file);
        else reader.readAsText(file);
      }
      input.addEventListener('change', handle);
      input.click();
    });
  }
})(window);
