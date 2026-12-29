// Opens and closes the menu on small screens. Bootstrap's own script would
// need jQuery.
(function () {
  var button = document.querySelector('.navbar-toggler');
  button.addEventListener('click', function () {
    var isOpen = document.getElementById('menu').classList.toggle('show');
    button.setAttribute('aria-expanded', isOpen);
  });
})();
