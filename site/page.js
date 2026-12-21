/* Puts the publisher and contact email from config.js into the pages. */
(function () {
  var c = window.FARLAP || {};
  var email = /@/.test(c.contactEmail || '') ? c.contactEmail : '';
  var publisher = c.publisher && c.publisher.indexOf('YOUR_') !== 0 ? c.publisher : '';
  document.querySelectorAll('[data-publisher]').forEach(function (el) { if (publisher) el.textContent = publisher; });
  document.querySelectorAll('[data-email]').forEach(function (el) {
    if (!email) return;
    var a = document.createElement('a');
    var subject = el.getAttribute('data-email');
    a.href = 'mailto:' + email + (subject ? '?subject=' + encodeURIComponent(subject) : '');
    a.textContent = email;
    el.replaceWith(a);
  });
})();
