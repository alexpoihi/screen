/* config.js — the handful of settings that belong to your copy of Screen
   rather than to the code.

   driveClientId is the OAuth client ID for Google Drive sync. It is not a
   secret: OAuth client IDs for browser apps are public by design, which is
   why Google makes you lock one to a list of origins instead. Leave it empty
   and the Drive option simply never appears.

   To fill it in, see "Google Drive sync" in README.md. */
(function (global) {
  'use strict';

  var SW = global.SW || (global.SW = {});

  SW.config = {
    /* e.g. '1234567890-abcdefg.apps.googleusercontent.com' */
    driveClientId: '74497061746-11q882mu0ct7k50asd3uph0o2r5vtl39.apps.googleusercontent.com',

    /* Lets you pick a script already sitting in Drive and hand it to Screen.
       A separate thing from the client ID above, and also public: it is
       restricted by the websites allowed to use it, not by being secret.
       Leave it empty and the button to do that never appears. */
    drivePickerApiKey: 'AIzaSyAtSJCj9GEb14NFjPYqavbE47N-3_lr8Yk',

    /* The folder Screen makes in your Drive and keeps the scripts in. */
    driveFolderName: 'Screen'
  };
})(window);
