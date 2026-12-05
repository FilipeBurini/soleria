/**
 * SOLÉRIA — Editor da seção "Cuidados" da home (white-label)
 * Usado no personalizador da loja (admin.html) e no cadastro de licenças (admin-licencas.html).
 * Grava em licenses.care_section (JSONB) no Supabase Master.
 */
(function () {
  'use strict';

  var DEFAULTS = {
    enabled: true,
    kicker: 'Guia de cuidados',
    title: 'Para o brilho *durar mais*',
    items: [
      { title: 'Última a vestir', text: 'Coloque suas semijoias depois de perfumes, cremes e maquiagem. Assim o verniz protetor permanece intacto por muito mais tempo.' },
      { title: 'Longe da água', text: 'Retire antes do banho, piscina ou mar. Cloro e sal aceleram o desgaste do banho de ouro 18k.' },
      { title: 'Guarde separada', text: 'Use o saquinho ou porta-joias individual e limpe com flanela macia e seca. Nada de produtos abrasivos.' }
    ]
  };

  function $(prefix, id) { return document.getElementById(prefix + '-care-' + id); }

  function mount(containerId, prefix) {
    var box = document.getElementById(containerId);
    if (!box || box.dataset.mounted) return;
    box.dataset.mounted = '1';
    var cards = '';
    for (var i = 1; i <= 3; i++) {
      cards +=
        '<div class="care-editor-card">' +
          '<span class="care-editor-num">0' + i + '</span>' +
          '<input type="text" id="' + prefix + '-care-t' + i + '" class="form-input" maxlength="60" placeholder="Título do cuidado ' + i + '">' +
          '<textarea id="' + prefix + '-care-d' + i + '" class="form-input" rows="3" maxlength="260" style="resize: vertical;" placeholder="Texto do cuidado ' + i + '"></textarea>' +
        '</div>';
    }
    box.innerHTML =
      '<div style="background: #FFFFFF; border: 1px solid var(--border-subtle); border-radius: var(--radius-sm); padding: 1rem; margin-bottom: 1.5rem;">' +
        '<div style="display: flex; align-items: center; justify-content: space-between; gap: 1rem; margin-bottom: 0.75rem;">' +
          '<strong style="font-size: 0.82rem; text-transform: uppercase; color: var(--text-primary); display: flex; align-items: center; gap: 0.35rem;"><span>✨</span> Seção "Cuidados" da Página Inicial</strong>' +
          '<label style="display: flex; align-items: center; gap: 0.45rem; font-size: 0.78rem; color: var(--text-secondary); cursor: pointer;">' +
            '<input type="checkbox" id="' + prefix + '-care-enabled"> Exibir no site' +
          '</label>' +
        '</div>' +
        '<p id="' + prefix + '-care-note" style="display: none; background: #FFFBEB; border: 1px solid #FDE68A; color: #92400E; border-radius: 8px; padding: 0.6rem 0.8rem; font-size: 0.76rem; margin-bottom: 0.75rem;">' +
          'Para salvar esta seção, execute antes no Supabase Master: <code>ALTER TABLE public.licenses ADD COLUMN IF NOT EXISTS care_section JSONB;</code> (está em schema_master_licencas.sql). Os demais campos salvam normalmente.' +
        '</p>' +
        '<div class="care-editor-fields">' +
          '<div style="display: grid; grid-template-columns: 1fr 1.6fr; gap: 0.75rem; margin-bottom: 0.85rem;">' +
            '<div class="form-group"><label class="form-label">Chamada pequena</label><input type="text" id="' + prefix + '-care-kicker" class="form-input" maxlength="40" placeholder="Ex: Guia de cuidados"></div>' +
            '<div class="form-group"><label class="form-label">Título da seção</label><input type="text" id="' + prefix + '-care-title" class="form-input" maxlength="80" placeholder="Ex: Para o brilho *durar mais*"></div>' +
          '</div>' +
          '<p class="form-help-text" style="margin: -0.4rem 0 0.85rem;">Dica: escreva a palavra entre asteriscos (*assim*) para ela aparecer em itálico colorido. Deixe um cartão vazio para escondê-lo.</p>' +
          '<div class="care-editor-grid">' + cards + '</div>' +
        '</div>' +
      '</div>';

    var toggle = $(prefix, 'enabled');
    toggle.addEventListener('change', function () {
      box.querySelector('.care-editor-fields').style.opacity = toggle.checked ? '1' : '0.45';
    });
  }

  function fill(prefix, data) {
    var d = (data && typeof data === 'object') ? data : DEFAULTS;
    var items = Array.isArray(d.items) ? d.items : DEFAULTS.items;
    var toggle = $(prefix, 'enabled');
    if (!toggle) return;
    toggle.checked = d.enabled !== false;
    toggle.dispatchEvent(new Event('change'));
    $(prefix, 'kicker').value = d.kicker || '';
    $(prefix, 'title').value = d.title || '';
    for (var i = 1; i <= 3; i++) {
      var it = items[i - 1] || {};
      $(prefix, 't' + i).value = it.title || '';
      $(prefix, 'd' + i).value = it.text || '';
    }
  }

  function read(prefix) {
    var items = [];
    for (var i = 1; i <= 3; i++) {
      items.push({ title: $(prefix, 't' + i).value.trim(), text: $(prefix, 'd' + i).value.trim() });
    }
    return {
      enabled: $(prefix, 'enabled').checked,
      kicker: $(prefix, 'kicker').value.trim(),
      title: $(prefix, 'title').value.trim(),
      items: items
    };
  }

  // Avisa quando a coluna ainda não existe no banco Master (o campo não é enviado nesse caso)
  function setColumnReady(prefix, ready) {
    var note = $(prefix, 'note');
    if (note) note.style.display = ready ? 'none' : 'block';
  }

  window.SoleriaCareEditor = { DEFAULTS: DEFAULTS, mount: mount, fill: fill, read: read, setColumnReady: setColumnReady };
})();
