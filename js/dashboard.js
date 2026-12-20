/* dashboard.js — the project library: create, search, open, rename, duplicate
   and delete scripts. */
(function (global) {
  'use strict';

  var SW = global.SW;
  var Store = SW.store;
  var D = SW.dashboard = {};

  var root = null;
  var grid = null;
  var searchInput = null;
  var countLabel = null;
  var newMenu = null;      /* the New Script / Upload File drop-down */
  var newButton = null;
  var folderBar = null;    /* where the scripts are being kept */
  var driveBar = null;     /* and whether Google Drive has a copy */
  var listBar = null;      /* "Your scripts" and the cards/list switch */
  var listTitle = null;
  var emptyButton = null;  /* Empty Trash, only on the trash shelf */
  var trashLabel = null;
  var hero = null;         /* the greeting band — home only */
  var settingsPanel = null;
  var viewToggle = null;
  var callbacks = {};
  var query = '';

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* "2 hours ago", "Yesterday", "12 Mar 2026" */
  function relativeTime(stamp) {
    if (!stamp) return '';
    var diff = Date.now() - stamp;
    var minute = 60000, hour = 3600000, day = 86400000;
    if (diff < minute) return 'Just now';
    if (diff < hour) {
      var m = Math.floor(diff / minute);
      return m + (m === 1 ? ' minute ago' : ' minutes ago');
    }
    if (diff < day) {
      var h = Math.floor(diff / hour);
      return h + (h === 1 ? ' hour ago' : ' hours ago');
    }
    if (diff < day * 2) return 'Yesterday';
    if (diff < day * 7) return Math.floor(diff / day) + ' days ago';
    return new Date(stamp).toLocaleDateString(undefined, {
      day: 'numeric', month: 'short', year: 'numeric'
    });
  }

  /* Every script gets a colour of its own, so a shelf of them can be told
     apart before any of the titles are read. The hues are a fixed set rather
     than the whole wheel: any two scripts differ, but nothing clashes. */
  var HUES = [214, 266, 320, 8, 32, 96, 158, 190];

  function hueOf(project) {
    if (project && typeof project.hue === 'number') return project.hue;
    var id = String((project && project.id) || '');
    var sum = 0;
    for (var i = 0; i < id.length; i++) sum = (sum * 31 + id.charCodeAt(i)) % 100000;
    return HUES[sum % HUES.length];
  }

  /* The three things you can do to a script, drawn rather than spelled out:
     an I-beam for renaming, two sheets for copying, a bin for deleting. They
     are one line each at 16px, so they stay legible next to 10px type. */
  var ICONS = {
    rename: '<path d="M8 3.4v9.2M5.8 3.4h4.4M5.8 12.6h4.4"/>',
    duplicate: '<rect x="5.8" y="5.8" width="7.7" height="7.7" rx="1.6"/>' +
               '<path d="M10.4 3.2H4a1.3 1.3 0 0 0-1.3 1.3v6.4"/>',
    trash: '<path d="M3.2 4.6h9.6M6.4 4.6V3.2a.9.9 0 0 1 .9-.9h1.4a.9.9 0 0 1 .9.9v1.4"/>' +
           '<path d="M4.6 4.6l.5 8a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.5-8"/>',
    colour: '<circle cx="8" cy="8" r="5.6"/><path d="M8 2.4v11.2"/>' +
            '<path d="M3.2 5.2h9.6M3.2 10.8h9.6"/>'
  };

  function actionButton(act, label, paths, danger) {
    return '<button type="button" class="icon-button' + (danger ? ' is-danger' : '') + '" ' +
              'data-act="' + act + '" title="' + label + '" aria-label="' + label + '">' +
             '<svg class="act-icon" viewBox="0 0 16 16" aria-hidden="true" ' +
                  'focusable="false">' + paths + '</svg>' +
           '</button>';
  }

  /* One card shape for both shelves. In the trash there is nothing to open —
     the only two things left to do with a script are bring it back or lose it
     — so the face of the card stops being a button. */
  function card(project, inTrash) {
    var title = (project.title || '').trim() || 'Untitled';
    var author = (project.author || '').trim();
    var when = inTrash
      ? 'Deleted ' + relativeTime(project.trashedAt).toLowerCase()
      : relativeTime(project.updatedAt);

    var sheetLines = '' +
      '<span class="project-sheet-line is-heading"></span>' +
      '<span class="project-sheet-line"></span>' +
      '<span class="project-sheet-line is-short"></span>' +
      '<span class="project-sheet-line is-dialogue"></span>' +
      '<span class="project-sheet-line is-dialogue"></span>';

    /* In the list the sheet has shrunk to a dot and has been lifted out to be
       a control of its own, so the open button is only the words. */
    var liftSheet = mode === 'rows' && !inTrash;

    var face = '' +
      (liftSheet ? '' :
        '<span class="project-sheet" aria-hidden="true">' + sheetLines + '</span>') +
      '<span class="project-body">' +
        '<span class="project-title">' + escapeHtml(title) + '</span>' +
        '<span class="project-author">' + escapeHtml(author || '—') + '</span>' +
        '<span class="project-stats">' +
          '<span>' + project.pages + (project.pages === 1 ? ' pg' : ' pgs') + '</span>' +
          '<span>' + project.scenes + (project.scenes === 1 ? ' scene' : ' scenes') + '</span>' +
          (project.beats ? '<span>' + project.beats + ' beats</span>' : '') +
        '</span>' +
        '<span class="project-when">' + escapeHtml(when) + '</span>' +
      '</span>';

    var actions = inTrash
      ? '<button type="button" class="icon-button" data-act="untrash" ' +
                'title="Put this script back in the library">Put Back</button>' +
        '<button type="button" class="icon-button is-danger" data-act="purge" ' +
                'title="Delete this script for good">Delete Forever</button>'
      : (mode === 'rows' ? '' : actionButton('colour', 'Change colour', ICONS.colour)) +
        actionButton('rename', 'Rename', ICONS.rename) +
        actionButton('duplicate', 'Duplicate', ICONS.duplicate) +
        actionButton('delete', 'Move to the trash', ICONS.trash, true);

    /* The dot, lifted out of the open button so that clicking it can mean
       something of its own. Only in the list, and never in the trash. */
    var swatch = liftSheet
      ? '<button type="button" class="project-sheet project-swatch" data-act="colour" ' +
                'title="Change colour" aria-label="Change the colour of ' +
                escapeHtml(title) + '">' + sheetLines + '</button>'
      : '';

    return '' +
      '<article class="project-card' + (inTrash ? ' is-trashed' : '') + '"' +
              ' data-id="' + escapeHtml(project.id) + '"' +
              ' style="--card-hue: ' + hueOf(project) + '">' +
        swatch +
        (inTrash
          ? '<div class="project-open is-static">' + face + '</div>'
          : '<button type="button" class="project-open" data-act="open" ' +
                    'aria-label="Open ' + escapeHtml(title) + '">' + face + '</button>') +
        '<div class="project-actions">' + actions + '</div>' +
      '</article>';
  }

  /* --- The colour swatch --------------------------------------------------------
     Eight colours and a way back to none of them. It is built on demand and
     thrown away on close, so there is no stale panel holding a project id
     that has since been deleted. */

  var swatchPop = null;
  var swatchFor = null;

  function closeSwatch() {
    if (swatchPop && swatchPop.parentNode) swatchPop.parentNode.removeChild(swatchPop);
    swatchPop = null;
    swatchFor = null;
  }

  function openSwatch(anchorEl, id, current) {
    /* A second click on the same dot puts it away rather than reopening it. */
    if (swatchFor === id) { closeSwatch(); return; }
    closeSwatch();

    var pop = document.createElement('div');
    pop.className = 'swatch-pop';
    pop.innerHTML =
      '<div class="swatch-row">' +
        HUES.map(function (h) {
          return '<button type="button" class="swatch" data-hue="' + h + '"' +
                 (h === current ? ' aria-current="true"' : '') +
                 ' style="--card-hue: ' + h + '" aria-label="Colour ' + h + '"></button>';
        }).join('') +
      '</div>' +
      '<button type="button" class="swatch-auto" data-hue="auto">Automatic</button>';

    document.body.appendChild(pop);

    /* Under the dot, and nudged back inside the window if it would hang off
       the right-hand edge. */
    var box = anchorEl.getBoundingClientRect();
    var width = pop.offsetWidth;
    var left = Math.min(box.left, global.innerWidth - width - 10);
    pop.style.left = Math.max(10, left) + 'px';
    pop.style.top = (box.bottom + 7) + 'px';

    pop.addEventListener('click', function (e) {
      var picked = e.target.closest ? e.target.closest('[data-hue]') : null;
      if (!picked) return;
      var value = picked.getAttribute('data-hue');
      closeSwatch();
      callbacks.onColour(id, value === 'auto' ? null : parseInt(value, 10));
    });

    swatchPop = pop;
    swatchFor = id;
  }

  /* --- Cards or a list --------------------------------------------------------
     The same cards either way — only the grid changes shape — so the choice is
     a class on the container and nothing has to be re-rendered to switch. */

  var MODE_KEY = 'sw:library-view';
  var mode = 'grid';

  function loadMode() {
    try {
      var saved = global.localStorage.getItem(MODE_KEY);
      if (saved === 'rows' || saved === 'grid') mode = saved;
    } catch (e) { /* private browsing: the default is fine */ }
  }

  function applyMode() {
    if (grid) grid.classList.toggle('is-rows', mode === 'rows');
    if (!root) return;
    var buttons = root.querySelectorAll('[data-act="view-grid"], [data-act="view-rows"]');
    for (var i = 0; i < buttons.length; i++) {
      var wants = buttons[i].getAttribute('data-act') === 'view-rows' ? 'rows' : 'grid';
      buttons[i].setAttribute('aria-pressed', String(wants === mode));
    }
  }

  function setMode(next) {
    if (next === mode) return;
    mode = next;
    try { global.localStorage.setItem(MODE_KEY, mode); } catch (e) { /* no matter */ }
    applyMode();
    /* The dot is a button in the list and part of the thumbnail in the grid,
       so the cards are built again rather than only restyled. */
    D.render();
  }

  /* --- The two shelves ---------------------------------------------------------
     Home and Trash are the same panel showing a different list, so switching
     between them is a re-render rather than a route. */

  var section = 'home';

  function matches(project) {
    var q = (query || '').trim().toLowerCase();
    if (!q) return true;
    var hay = ((project.title || 'untitled') + ' ' + (project.author || '')).toLowerCase();
    return q.split(/\s+/).every(function (term) { return hay.indexOf(term) !== -1; });
  }

  var TITLES = { home: 'Your scripts', trash: 'Trash', settings: 'Settings' };
  var RAIL_ACTS = { 'go-home': 'home', 'go-trash': 'trash', 'go-settings': 'settings' };

  function applySection() {
    /* The greeting belongs over the scripts and nowhere else. */
    if (hero) hero.hidden = section !== 'home';
    if (listTitle) listTitle.textContent = TITLES[section] || TITLES.home;

    /* Settings is prose and buttons, not a shelf: no grid, and nothing to
       switch the shape of. */
    if (settingsPanel) settingsPanel.hidden = section !== 'settings';
    if (grid) grid.hidden = section === 'settings';
    if (viewToggle) viewToggle.hidden = section === 'settings';
    if (listBar) listBar.hidden = false;

    if (!root) return;

    var items = root.querySelectorAll('[data-act="go-home"], [data-act="go-trash"], ' +
                                      '[data-act="go-settings"]');
    for (var i = 0; i < items.length; i++) {
      var wants = RAIL_ACTS[items[i].getAttribute('data-act')] || 'home';
      items[i].classList.toggle('is-current', wants === section);
      if (wants === section) items[i].setAttribute('aria-current', 'page');
      else items[i].removeAttribute('aria-current');
    }
  }

  D.section = function () { return section; };

  D.setSection = function (next) {
    if (next !== 'trash' && next !== 'settings') next = 'home';
    if (next === section) return;
    section = next;
    /* A search typed on one shelf has nothing to say about the other. */
    D.clearSearch();
    applySection();
    D.render();
  };

  function renderTrash() {
    var all = Store.listTrash();
    var shown = all.filter(matches);

    if (listBar) listBar.hidden = false;
    if (emptyButton) emptyButton.hidden = !all.length;

    if (!all.length) {
      grid.innerHTML =
        '<div class="dashboard-empty">' +
          '<h2>The trash is empty</h2>' +
          '<p>Scripts you delete wait here until you empty it, so a change of ' +
            'mind costs nothing.</p>' +
        '</div>';
      return;
    }

    grid.innerHTML = shown.length
      ? shown.map(function (p) { return card(p, true); }).join('')
      : '<div class="dashboard-empty"><h2>Nothing matches “' +
          escapeHtml(query) + '”</h2><p>Try a different title or author.</p></div>';
  }

  function renderHome() {
    var all = Store.list();
    var shown = Store.search(query);

    /* Nothing to list means nothing to head or to switch the shape of. */
    if (listBar) listBar.hidden = !all.length;
    if (emptyButton) emptyButton.hidden = true;

    if (!all.length) {
      /* Drive is only offered once it has been set up. A button that cannot
         do anything is worse than one that is not there. */
      var fromDrive = SW.drive && SW.drive.pickable && SW.drive.pickable();

      grid.innerHTML =
        '<div class="dashboard-empty is-opening">' +
          '<h2 class="empty-head">No current projects.</h2>' +

          '<button type="button" class="empty-main" data-act="new-first">' +
            '<span class="empty-main-mark" aria-hidden="true">+</span>' +
            '<span>Create a new project</span>' +
          '</button>' +

          '<div class="empty-choices">' +
            '<button type="button" class="empty-tile" data-act="upload">' +
              '<svg class="empty-tile-icon" viewBox="0 0 24 24" aria-hidden="true">' +
                '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/>' +
                '<path d="M14 3v5h5"/>' +
                '<path d="M12 17v-5M9.6 14.4L12 12l2.4 2.4"/>' +
              '</svg>' +
              '<span class="empty-tile-name">Choose a file</span>' +
              '<span class="empty-tile-note">From this computer</span>' +
            '</button>' +

            (fromDrive
              ? '<span class="empty-or">or</span>' +
                '<button type="button" class="empty-tile" data-act="drive-pick">' +
                  '<svg class="empty-tile-icon" viewBox="0 0 24 24" aria-hidden="true">' +
                    '<path d="M17.5 18H7a4.5 4.5 0 0 1-.5-9 6 6 0 0 1 11.6 1.5' +
                            'A3.75 3.75 0 0 1 17.5 18z"/>' +
                    '<path d="M12 21v-7M9.6 16.4L12 14l2.4 2.4"/>' +
                  '</svg>' +
                  '<span class="empty-tile-name">Add from Drive</span>' +
                  '<span class="empty-tile-note">Already in Google Drive</span>' +
                '</button>'
              : '') +
          '</div>' +
        '</div>';
      return;
    }

    if (!shown.length) {
      grid.innerHTML = '<div class="dashboard-empty"><h2>Nothing matches “' +
        escapeHtml(query) + '”</h2><p>Try a different title or author.</p></div>';
      return;
    }

    grid.innerHTML = shown.map(function (p) { return card(p, false); }).join('');
  }

  /* The rail has room for a number, not a sentence. */
  function renderTallies() {
    var all = Store.list();
    var shown = Store.search(query);
    if (countLabel) {
      countLabel.textContent = !all.length ? ''
        : (section === 'home' && shown.length !== all.length)
          ? shown.length + '/' + all.length
          : String(all.length);
    }
    if (trashLabel) {
      var trashed = Store.listTrash().length;
      trashLabel.textContent = trashed ? String(trashed) : '';
    }
  }

  D.render = function () {
    if (section === 'settings') {
      if (emptyButton) emptyButton.hidden = true;
    } else if (section === 'trash') {
      renderTrash();
    } else {
      renderHome();
    }
    renderTallies();
  };

  /* --- Where the scripts are kept ---------------------------------------------
     A quiet strip in the head. It says what is true right now and offers the
     one thing worth doing about it — never more than one button. */

  /* The row's buttons, kept in one box. A wrapping flex row breaks its line on
     content width before it shrinks anything, so without this the last button
     ends up alone under the sentence. */
  function rowActions() {
    var parts = [].slice.call(arguments).filter(Boolean);
    return parts.length ? '<span class="folder-actions">' + parts.join('') + '</span>' : '';
  }

  D.renderFolder = function (info) {
    if (!folderBar) return;

    if (!info || info.state === 'unsupported') {
      folderBar.hidden = true;
      return;
    }
    folderBar.hidden = false;

    var html;
    if (info.state === 'on') {
      html = '<span class="folder-dot is-on" aria-hidden="true"></span>' +
        '<span class="folder-where">Saving to <strong>' + escapeHtml(info.name) + '</strong></span>' +
        rowActions('<button type="button" class="folder-action" data-act="folder-change" ' +
                'title="Keep the scripts somewhere else, or stop using a folder">Change…</button>');
    } else if (info.state === 'blocked') {
      html = '<span class="folder-dot is-warn" aria-hidden="true"></span>' +
        rowActions('<button type="button" class="folder-action is-primary" data-act="folder-reconnect">' +
          'Reconnect “' + escapeHtml(info.detail || 'your folder') + '”</button>');
    } else if (info.state === 'asking') {
      html = '<span class="folder-dot" aria-hidden="true"></span>' +
        '<span class="folder-where">Waiting for the folder…</span>';
    } else if (info.state === 'error') {
      html = '<span class="folder-dot is-warn" aria-hidden="true"></span>' +
        '<span class="folder-where">Folder trouble: ' + escapeHtml(info.detail) + '</span>' +
        rowActions('<button type="button" class="folder-action is-primary" ' +
                'data-act="folder-connect">Choose again…</button>');
    } else {
      html = rowActions('<button type="button" class="folder-action is-primary" data-act="folder-connect" ' +
                'title="Keep every script as a file in a folder you can see in Finder">' +
             'Save my scripts to a folder…</button>');
    }
    folderBar.innerHTML = html;
  };

  /* --- Google Drive ------------------------------------------------------------
     The same shape of status line as the folder above it: what is true now,
     and the one thing worth doing about it. */

  D.renderDrive = function (info) {
    if (!driveBar) return;

    if (!info || info.state === 'unsupported') {
      driveBar.hidden = true;
      return;
    }
    driveBar.hidden = false;

    var html;
    if (info.state === 'on') {
      /* Connected is not the same as holding anything, and the two used to
         look identical. The count is the difference. */
      var found;
      if (!info.seen) {
        found = 'not looked yet';
      } else if (info.seen.files === 0) {
        found = '<strong>no scripts</strong> of its own in there yet';
      } else {
        found = '<strong>' + info.seen.files +
                (info.seen.files === 1 ? '</strong> script' : '</strong> scripts') + ' in there';
      }

      /* A link to the folder itself, because there is no other way to be
         sure which folder of that name the app actually means. Move it
         wherever you like in Drive — the id, and so this link, follow it. */
      var where = info.folderId
        ? '<a class="link-button" target="_blank" rel="noopener" ' +
             'href="https://drive.google.com/drive/folders/' +
             encodeURIComponent(info.folderId) + '" ' +
             'title="Open this exact folder in Drive"><strong>' +
             escapeHtml(info.name) + '</strong></a>'
        : '<strong>' + escapeHtml(info.name) + '</strong>';

      html = '<span class="folder-dot is-on" aria-hidden="true"></span>' +
        '<span class="folder-where">Syncing to ' + where + ' · ' + found + '</span>' +
        rowActions(
          '<button type="button" class="folder-action" data-act="drive-check" ' +
                  'title="Look in the Drive folder again now">Check now</button>',
          info.canPick &&
            '<button type="button" class="folder-action is-primary" data-act="drive-pick" ' +
                    'title="Take a script already in your Drive into Screen">' +
            'Add from Drive…</button>',
          info.canPick &&
            '<button type="button" class="folder-action" data-act="drive-folder" ' +
                    'title="Keep the scripts in a different folder in your Drive">' +
            'Change folder…</button>',
          '<button type="button" class="folder-action is-danger" data-act="drive-change" ' +
                  'title="Stop syncing this browser to Google Drive">Stop…</button>');
    } else if (info.state === 'blocked') {
      html = '<span class="folder-dot is-warn" aria-hidden="true"></span>' +
        rowActions('<button type="button" class="folder-action is-primary" data-act="drive-connect">' +
          'Sign in to Google again</button>');
    } else if (info.state === 'asking') {
      html = '<span class="folder-dot" aria-hidden="true"></span>' +
        '<span class="folder-where">Waiting for Google…</span>';
    } else if (info.state === 'error') {
      html = '<span class="folder-dot is-warn" aria-hidden="true"></span>' +
        '<span class="folder-where">Drive trouble: ' + escapeHtml(info.detail) + '</span>' +
        rowActions('<button type="button" class="folder-action is-primary" ' +
                'data-act="drive-connect">Try again…</button>');
    } else {
      html = rowActions('<button type="button" class="folder-action is-primary" data-act="drive-connect" ' +
                'title="Keep every script in a folder in your Google Drive">' +
             'Sync with Google Drive…</button>');
    }
    driveBar.innerHTML = html;
  };

  /* --- The New Script menu ---------------------------------------------------- */

  function toggleNewMenu(force) {
    if (!newMenu || !newButton) return;
    var open = force != null ? force : newMenu.hidden;
    newMenu.hidden = !open;
    newButton.setAttribute('aria-expanded', String(open));
  }

  function closeNewMenu() {
    toggleNewMenu(false);
  }

  D.init = function (options) {
    root = options.root;
    grid = options.grid;
    searchInput = options.search;
    countLabel = options.count;
    callbacks = options;

    newMenu = options.newMenu || null;
    newButton = root.querySelector('[data-act="new-menu"]');
    folderBar = options.folderBar || null;
    driveBar = options.driveBar || null;
    trashLabel = options.trashCount || null;
    listBar = root.querySelector('.dash-listbar');
    listTitle = root.querySelector('#list-title');
    emptyButton = root.querySelector('[data-act="empty-trash"]');
    hero = root.querySelector('#dash-hero');
    settingsPanel = root.querySelector('#settings-panel');
    viewToggle = root.querySelector('.view-toggle');

    loadMode();
    applyMode();
    applySection();

    /* Anywhere outside the library — or Escape — puts the menu away. */
    document.addEventListener('click', function (e) {
      /* Clicks inside the swatch are the swatch's own business. */
      if (swatchPop && swatchPop.contains(e.target)) return;
      if (swatchPop && !(root.contains(e.target) &&
          e.target.closest && e.target.closest('[data-act="colour"]'))) {
        closeSwatch();
      }
      if (!newMenu || newMenu.hidden) return;
      if (root.contains(e.target)) return;
      closeNewMenu();
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closeNewMenu(); closeSwatch(); }
    });

    searchInput.addEventListener('input', function () {
      query = searchInput.value;
      D.render();
    });

    searchInput.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        searchInput.value = '';
        query = '';
        D.render();
      }
    });

    root.addEventListener('click', function (e) {
      var button = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!button) { closeNewMenu(); return; }
      var act = button.getAttribute('data-act');

      /* A script starts either from nothing or from a file, so the button is
         a short menu of the two. */
      if (act === 'new-menu') { toggleNewMenu(); return; }
      closeNewMenu();

      if (act === 'new' || act === 'new-first') {
        callbacks.onCreate();
        return;
      }

      if (act === 'view-grid') { setMode('grid'); return; }
      if (act === 'view-rows') { setMode('rows'); return; }
      if (act === 'go-home') { D.setSection('home'); return; }
      if (act === 'go-trash') { D.setSection('trash'); return; }
      if (act === 'go-settings') { D.setSection('settings'); return; }
      if (act === 'sync-cloud') { callbacks.onSyncCloud(); return; }

      /* Library-wide, so they run before any card is looked for. */
      if (act === 'empty-trash') { callbacks.onEmptyTrash(); return; }
      if (act === 'backup') { callbacks.onBackup(); return; }
      if (act === 'restore') { callbacks.onRestore(); return; }
      if (act === 'upload') { callbacks.onUpload(); return; }
      if (act === 'drive-connect') { callbacks.onDriveConnect(); return; }
      if (act === 'drive-check') { callbacks.onDriveCheck(); return; }
      if (act === 'drive-pick') { callbacks.onDrivePick(); return; }
      if (act === 'drive-folder') { callbacks.onDriveFolder(); return; }
      if (act === 'drive-change') { callbacks.onDriveChange(); return; }
      if (act === 'folder-connect') { callbacks.onFolderConnect(); return; }
      if (act === 'folder-reconnect') { callbacks.onFolderReconnect(); return; }
      if (act === 'folder-change') { callbacks.onFolderChange(); return; }

      var cardEl = button.closest('.project-card');
      if (!cardEl) return;
      var id = cardEl.getAttribute('data-id');

      if (act === 'colour') {
        var entry = Store.list().filter(function (p) { return p.id === id; })[0];
        openSwatch(button, id, entry && typeof entry.hue === 'number' ? entry.hue : null);
        return;
      }

      if (act === 'open') callbacks.onOpen(id);
      else if (act === 'rename') callbacks.onRename(id);
      else if (act === 'duplicate') callbacks.onDuplicate(id);
      else if (act === 'delete') callbacks.onDelete(id);
      else if (act === 'untrash') callbacks.onUntrash(id);
      else if (act === 'purge') callbacks.onPurge(id);
    });
  };

  D.focusSearch = function () {
    if (searchInput) searchInput.focus();
  };

  D.clearSearch = function () {
    query = '';
    if (searchInput) searchInput.value = '';
  };
})(window);
