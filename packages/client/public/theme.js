// Dark or light, before the first paint: this runs before the app's own code
// has loaded, so nobody sees the other look flash by. A file of its own as the
// Content-Security-Policy allows no scripts inside the page. src/theme.ts
// takes over from here and has to decide the same way (src/theme.test.ts).
(function () {
  var chosen = null;
  try {
    chosen = window.localStorage.getItem('dueltrack-theme');
  } catch (e) {
    // Storage is blocked: follow the phone.
  }
  var phone = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  var theme = chosen === 'light' || chosen === 'dark' ? chosen : phone;
  document.documentElement.dataset.theme = theme;
  // The colour of the empty page until the styles arrive.
  document.querySelector('meta[name=color-scheme]').content = theme;
})();
