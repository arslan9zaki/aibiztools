/* AI Biz Tools — Light Premium Theme behaviour
   Scroll reveal, gentle card tilt (homepage tool cards),
   hero stat count-up, header shadow on scroll.
   Defensive throughout: if anything is missing, it quietly does nothing. */
(function () {
  'use strict';
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* Header shadow on scroll */
  try {
    var headers = document.querySelectorAll('.main-header, header');
    var onScroll = function () {
      for (var i = 0; i < headers.length; i++) {
        if (window.scrollY > 10) headers[i].classList.add('tl-scrolled');
        else headers[i].classList.remove('tl-scrolled');
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  } catch (e) { /* no-op */ }

  /* Scroll reveal for sections and blog cards (tool cards keep their own entrance) */
  try {
    var revealEls = document.querySelectorAll('section, .blog-card, .feature-item');
    if (!reduceMotion && 'IntersectionObserver' in window && revealEls.length) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting) { en.target.classList.add('tl-in'); io.unobserve(en.target); }
        });
      }, { threshold: 0.1 });
      revealEls.forEach(function (el) { el.classList.add('tl-reveal'); io.observe(el); });
      /* Safety: never leave anything hidden */
      setTimeout(function () {
        revealEls.forEach(function (el) { el.classList.add('tl-in'); });
      }, 2500);
    }
  } catch (e) { /* no-op */ }

  /* Gentle 3D tilt on homepage tool cards (pointer devices only) */
  try {
    if (!reduceMotion && window.matchMedia('(pointer: fine)').matches) {
      document.querySelectorAll('.tool-card').forEach(function (card) {
        card.addEventListener('mousemove', function (ev) {
          var r = card.getBoundingClientRect();
          var x = (ev.clientX - r.left) / r.width - 0.5;
          var y = (ev.clientY - r.top) / r.height - 0.5;
          card.style.transform = 'perspective(900px) rotateX(' + (-y * 6).toFixed(2) + 'deg) rotateY(' + (x * 6).toFixed(2) + 'deg) translateY(-4px)';
        });
        card.addEventListener('mouseleave', function () { card.style.transform = ''; });
      });
    }
  } catch (e) { /* no-op */ }

  /* Hero stat count-up, preserving prefixes/suffixes exactly */
  try {
    var nums = document.querySelectorAll('.hero-stats .num');
    if (nums.length && !reduceMotion && 'IntersectionObserver' in window) {
      var animate = function (el) {
        var original = el.textContent.trim();
        var m = original.match(/^(\D*)([\d,]*\.?\d+)(.*)$/);
        if (!m) return;
        var prefix = m[1], suffix = m[3];
        var target = parseFloat(m[2].replace(/,/g, ''));
        if (!isFinite(target) || target === 0) return;
        var decimals = (m[2].indexOf('.') > -1) ? 1 : 0;
        var hasComma = m[2].indexOf(',') > -1;
        var start = null, dur = 1400;
        var step = function (ts) {
          if (!start) start = ts;
          var p = Math.min((ts - start) / dur, 1);
          var eased = 1 - Math.pow(1 - p, 3);
          var val = target * eased;
          var text = decimals ? val.toFixed(1) : Math.round(val).toString();
          if (hasComma && !decimals) text = Number(text).toLocaleString('en-US');
          el.textContent = prefix + text + suffix;
          if (p < 1) requestAnimationFrame(step);
          else el.textContent = original;
        };
        requestAnimationFrame(step);
      };
      var io2 = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting) { animate(en.target); io2.unobserve(en.target); }
        });
      }, { threshold: 0.4 });
      nums.forEach(function (n) { io2.observe(n); });
    }
  } catch (e) { /* no-op */ }
})();
