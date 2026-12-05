/**
 * SOLÉRIA — Interações do layout moderno (páginas públicas)
 * Header com sombra ao rolar, menu mobile, links de WhatsApp da loja (white-label),
 * foto do hero a partir do catálogo e animação de entrada ao rolar.
 */
(function () {
  'use strict';

  function init() {
    var header = document.getElementById('mx-header');
    var toggle = document.getElementById('mx-menu-toggle');
    var nav = document.getElementById('mx-nav');

    // Sombra no header ao rolar
    if (header) {
      var onScroll = function () { header.classList.toggle('is-scrolled', window.scrollY > 8); };
      window.addEventListener('scroll', onScroll, { passive: true });
      onScroll();
    }

    // Menu mobile
    if (header && toggle && nav) {
      var closeMenu = function () {
        header.classList.remove('menu-open');
        toggle.setAttribute('aria-expanded', 'false');
      };
      toggle.addEventListener('click', function () {
        var open = header.classList.toggle('menu-open');
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
      nav.querySelectorAll('a').forEach(function (a) { a.addEventListener('click', closeMenu); });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeMenu(); });
    }

    // Ano no rodapé
    var year = document.getElementById('current-year');
    if (year) year.textContent = new Date().getFullYear();

    // Links de WhatsApp com o número/atendente da loja (white-label)
    function applyWhatsapp() {
      var phone = window.TENANT_WHATSAPP || '5516997990729';
      var attendant = window.TENANT_ATTENDANT || 'Carla';
      var store = window.TENANT_STORE_NAME || 'Soléria';
      var url = 'https://wa.me/' + phone + '?text=' + encodeURIComponent('Olá, ' + attendant + '! Vim pelo catálogo ' + store + ' e gostaria de ajuda.');
      document.querySelectorAll('.js-whatsapp-link').forEach(function (a) { a.href = url; });
      if (window.TENANT_ATTENDANT) {
        document.querySelectorAll('.js-attendant-name').forEach(function (el) { el.textContent = window.TENANT_ATTENDANT; });
      }
    }
    applyWhatsapp();
    if (window.TENANT_PROMISE) window.TENANT_PROMISE.then(applyWhatsapp).catch(function () {});

    // Foto do hero: usa a primeira peça carregada no catálogo (só na home)
    var grid = document.getElementById('product-grid');
    var arch = document.getElementById('mx-arch');
    var heroPhoto = document.getElementById('mx-hero-photo');
    if (grid && arch && heroPhoto) {
      var obs = new MutationObserver(function () {
        var first = grid.querySelector('.product-card:not(.is-soldout) .product-card-img') || grid.querySelector('.product-card-img');
        if (first && first.getAttribute('src')) {
          heroPhoto.onload = function () { arch.classList.add('has-photo'); };
          heroPhoto.src = first.getAttribute('src');
          obs.disconnect();
        }
      });
      obs.observe(grid, { childList: true });
    }

    // Animação de entrada ao rolar
    var items = document.querySelectorAll('.mx-reveal');
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting) { en.target.classList.add('is-visible'); io.unobserve(en.target); }
        });
      }, { threshold: 0.12 });
      items.forEach(function (el) { io.observe(el); });
    } else {
      items.forEach(function (el) { el.classList.add('is-visible'); });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
