/* router.js — hash routing, so the app stays a static local page while still
   having real addresses for the dashboard and each project view.

     #/                       the project library
     #/p/<id>/script          the screenplay
     #/p/<id>/beats           the beat board
     #/p/<id>/outline         the outline editor
     #/p/<id>/pitch           the pitch document
*/
(function (global) {
  'use strict';

  var SW = global.SW;
  var R = SW.router = {};

  var handler = function () {};
  var current = { view: 'dashboard', projectId: null };

  R.VIEWS = ['dashboard', 'script', 'beats', 'outline', 'notes', 'pitch'];

  function parse(hash) {
    var path = String(hash || '').replace(/^#\/?/, '').replace(/\/+$/, '');
    if (!path) return { view: 'dashboard', projectId: null };

    var parts = path.split('/');
    if (parts[0] === 'p' && parts[1]) {
      var view = parts[2] || 'script';
      if (R.VIEWS.indexOf(view) === -1 || view === 'dashboard') view = 'script';
      return { view: view, projectId: parts[1] };
    }
    return { view: 'dashboard', projectId: null };
  }

  R.current = function () {
    return current;
  };

  R.path = function (view, projectId) {
    if (view === 'dashboard' || !projectId) return '#/';
    return '#/p/' + projectId + '/' + view;
  };

  R.go = function (view, projectId) {
    var next = R.path(view, projectId);
    if (global.location.hash === next) {
      resolve();          /* same address, re-render anyway */
      return;
    }
    global.location.hash = next;
  };

  R.replace = function (view, projectId) {
    var next = R.path(view, projectId);
    global.history.replaceState(null, '', next);
    resolve();
  };

  function resolve() {
    current = parse(global.location.hash);
    handler(current);
  }

  R.init = function (onRoute) {
    handler = onRoute || handler;
    global.addEventListener('hashchange', resolve);
    resolve();
  };
})(window);
