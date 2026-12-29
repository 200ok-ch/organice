// Runs in the head of the landing page, before anything is drawn. Signed-in
// users opened `/` to get to their files, so send them to the app. The app
// stores the sync service in localStorage when signing in, and the string
// 'null' or nothing when signed out (src/util/settings_persister.js).
(function () {
  try {
    var service = localStorage.getItem('authenticatedSyncService');
    if (service && service !== 'null') {
      location.replace('/index.html' + location.hash);
    }
  } catch (e) {
    // Without localStorage nobody is signed in.
  }
})();
