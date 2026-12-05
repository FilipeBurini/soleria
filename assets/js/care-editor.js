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

/**
 * Editor dos destaques da loja (licenses.home_highlights, JSONB):
 * barra de anúncios, 3 números do topo da home e 4 diferenciais.
 */
(function () {
  'use strict';

  var DEFAULTS = {
    announce: ['Banhadas a Ouro 18k', 'Frete cortesia acima de R$ 350', 'Até 6x sem juros', 'Hipoalergênicas', 'Atendimento personalizado'],
    stats: [
      { value: '18k', label: 'Banho de ouro' },
      { value: '6x', label: 'Sem juros' },
      { value: '100%', label: 'Hipoalergênica' }
    ],
    trust: [
      { title: 'Banho Ouro 18k', text: 'Acabamento de joia' },
      { title: 'Frete cortesia', text: 'Acima de R$ 350' },
      { title: '6x sem juros', text: 'Ou PIX na hora' },
      { title: 'Atendimento', text: 'Personalizado no WhatsApp' }
    ]
  };
  var N_ANNOUNCE = 5, N_STATS = 3, N_TRUST = 4;

  function el(prefix, id) { return document.getElementById(prefix + '-hl-' + id); }
  function input(id, max, ph) {
    return '<input type="text" id="' + id + '" class="form-input" maxlength="' + max + '" placeholder="' + ph + '">';
  }
  function label(text) {
    return '<label class="form-label" style="margin: 0.9rem 0 0.4rem; display: block;">' + text + '</label>';
  }

  function mount(containerId, prefix) {
    var box = document.getElementById(containerId);
    if (!box || box.dataset.mounted) return;
    box.dataset.mounted = '1';
    var i, ann = '', stats = '', trust = '';
    for (i = 1; i <= N_ANNOUNCE; i++) ann += input(prefix + '-hl-a' + i, 50, 'Frase ' + i);
    for (i = 1; i <= N_STATS; i++) {
      stats += '<div class="hl-editor-pair">' + input(prefix + '-hl-sv' + i, 8, 'Ex: 100%') + input(prefix + '-hl-sl' + i, 30, 'Ex: Feito à mão') + '</div>';
    }
    for (i = 1; i <= N_TRUST; i++) {
      trust += '<div class="hl-editor-pair">' + input(prefix + '-hl-tt' + i, 30, 'Título ' + i) + input(prefix + '-hl-td' + i, 50, 'Complemento ' + i) + '</div>';
    }
    box.innerHTML =
      '<div style="background: #FFFFFF; border: 1px solid var(--border-subtle); border-radius: var(--radius-sm); padding: 1rem; margin-bottom: 1.5rem;">' +
        '<strong style="font-size: 0.82rem; text-transform: uppercase; color: var(--text-primary); display: flex; align-items: center; gap: 0.35rem;"><span>🏷️</span> Destaques da Loja</strong>' +
        '<p class="form-help-text" style="margin: 0.35rem 0 0;">Frases que falam do seu produto. Deixe um campo vazio para escondê-lo.</p>' +
        '<p id="' + prefix + '-hl-note" style="display: none; background: #FFFBEB; border: 1px solid #FDE68A; color: #92400E; border-radius: 8px; padding: 0.6rem 0.8rem; font-size: 0.76rem; margin-top: 0.75rem;">' +
          'Para salvar os destaques, execute antes no Supabase Master: <code>ALTER TABLE public.licenses ADD COLUMN IF NOT EXISTS home_highlights JSONB;</code> (está em schema_master_licencas.sql). Os demais campos salvam normalmente.' +
        '</p>' +
        label('Barra de anúncios (faixa animada no topo do site)') +
        '<div class="hl-editor-list">' + ann + '</div>' +
        label('Números do topo da página inicial (número + legenda)') +
        '<div class="hl-editor-list">' + stats + '</div>' +
        label('Diferenciais (faixa abaixo do topo: título + complemento)') +
        '<div class="hl-editor-list">' + trust + '</div>' +
      '</div>';
  }

  function fill(prefix, data) {
    var d = (data && typeof data === 'object') ? data : DEFAULTS;
    if (!el(prefix, 'a1')) return;
    var ann = Array.isArray(d.announce) ? d.announce : DEFAULTS.announce;
    var stats = Array.isArray(d.stats) ? d.stats : DEFAULTS.stats;
    var trust = Array.isArray(d.trust) ? d.trust : DEFAULTS.trust;
    var i;
    for (i = 1; i <= N_ANNOUNCE; i++) el(prefix, 'a' + i).value = ann[i - 1] || '';
    for (i = 1; i <= N_STATS; i++) {
      el(prefix, 'sv' + i).value = (stats[i - 1] || {}).value || '';
      el(prefix, 'sl' + i).value = (stats[i - 1] || {}).label || '';
    }
    for (i = 1; i <= N_TRUST; i++) {
      el(prefix, 'tt' + i).value = (trust[i - 1] || {}).title || '';
      el(prefix, 'td' + i).value = (trust[i - 1] || {}).text || '';
    }
  }

  function read(prefix) {
    var out = { announce: [], stats: [], trust: [] }, i;
    for (i = 1; i <= N_ANNOUNCE; i++) out.announce.push(el(prefix, 'a' + i).value.trim());
    for (i = 1; i <= N_STATS; i++) out.stats.push({ value: el(prefix, 'sv' + i).value.trim(), label: el(prefix, 'sl' + i).value.trim() });
    for (i = 1; i <= N_TRUST; i++) out.trust.push({ title: el(prefix, 'tt' + i).value.trim(), text: el(prefix, 'td' + i).value.trim() });
    return out;
  }

  function setColumnReady(prefix, ready) {
    var note = el(prefix, 'note');
    if (note) note.style.display = ready ? 'none' : 'block';
  }

  window.SoleriaHighlightsEditor = { DEFAULTS: DEFAULTS, mount: mount, fill: fill, read: read, setColumnReady: setColumnReady };
})();
