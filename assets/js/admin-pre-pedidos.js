/**
 * SOLÉRIA — Pré-pedidos no painel (admin-pedidos.html)
 * Cria a reserva (as peças saem do estoque), gera o link único com validade
 * e mostra, em cada pré-pedido da lista, o tempo restante e as ações
 * Copiar link / Enviar no WhatsApp / +24h / Cancelar reserva.
 * Depende das funções do schema_atualizacao_loja_existente.sql.
 */
(function () {
  'use strict';

  var products = [];
  var items = [];

  function db() {
    return typeof getSupabaseClient === 'function' ? getSupabaseClient() : null;
  }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(v) {
    return (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }
  function toast(msg, type) {
    if (typeof showToast === 'function') showToast(msg, type || 'success');
    else alert(msg);
  }
  function orderNumber() {
    var t = String(Date.now() % 100000).padStart(5, '0');
    var r = String(Math.floor(Math.random() * 1000)).padStart(3, '0');
    return 'SOL-' + t + r;
  }
  function parseSizes(raw) {
    var obj = raw;
    if (typeof raw === 'string') { try { obj = JSON.parse(raw); } catch (e) { obj = null; } }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
    var out = {};
    Object.keys(obj).forEach(function (k) {
      if (k.charAt(0) !== '_') out[k] = Number(obj[k]) || 0;
    });
    return out;
  }
  function firstImage(img) {
    if (Array.isArray(img)) return img[0] || '';
    if (typeof img === 'string' && img.trim().charAt(0) === '[') {
      try { return JSON.parse(img)[0] || ''; } catch (e) { return ''; }
    }
    return img || '';
  }
  function linkFor(token) {
    var base = window.location.href.split(/[?#]/)[0].replace(/[^/]*$/, '');
    return base + 'finalizar.html?r=' + encodeURIComponent(token);
  }
  function waUrl(phone, text) {
    var digits = String(phone || '').replace(/\D/g, '');
    if (digits && digits.length <= 11) digits = '55' + digits;
    return 'https://wa.me/' + digits + '?text=' + encodeURIComponent(text);
  }
  function inviteText(name, link, hours) {
    var store = window.TENANT_STORE_NAME || 'Soléria';
    return (name ? 'Olá, ' + String(name).split(' ')[0] + '! ' : 'Olá! ') +
      'Separei a(s) peça(s) que você pediu aqui na ' + store + '. ' +
      'Elas ficam reservadas para você por ' + hours + 'h. Para concluir o pedido, é só acessar: ' + link;
  }
  function timeLeft(expiresAt) {
    var ms = new Date(expiresAt).getTime() - Date.now();
    if (!(ms > 0)) return 'expirando...';
    var h = Math.floor(ms / 3600000);
    var m = Math.floor((ms % 3600000) / 60000);
    return (h > 0 ? h + 'h ' : '') + m + 'min';
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast('Link copiado!'); }
    catch (e) { window.prompt('Copie o link:', text); }
  }
  function reloadOrders() {
    window.dispatchEvent(new CustomEvent('soleria-orders-reload'));
  }

  // ------------------------------------------------------------------------
  // Faixa de reserva em cada pré-pedido da lista
  // ------------------------------------------------------------------------
  function stripHtml(order) {
    if (!order || order.status !== 'pre_pedido') return '';
    var hasToken = Boolean(order.reservation_token);
    return '<div class="pre-order-strip">' +
      '<span class="pre-order-strip-info">🔒 Peças reservadas · o link expira em <strong>' + esc(timeLeft(order.reservation_expires_at)) + '</strong></span>' +
      '<div class="pre-order-strip-actions">' +
        (hasToken ? '<button type="button" class="btn-secondary-action" data-pre="copy">Copiar link</button>' : '') +
        (hasToken && order.customer_phone && order.customer_phone !== '-' ? '<button type="button" class="btn-secondary-action" data-pre="send">Enviar no WhatsApp</button>' : '') +
        '<button type="button" class="btn-secondary-action" data-pre="renew">+24h</button>' +
        '<button type="button" class="btn-secondary-action" data-pre="cancel" style="color:#B91C1C;border-color:#FCA5A5;">Cancelar reserva</button>' +
      '</div>' +
    '</div>';
  }

  function bindStrip(card, order) {
    if (!card || !order || order.status !== 'pre_pedido') return;
    card.querySelectorAll('[data-pre]').forEach(function (btn) {
      btn.addEventListener('click', async function (e) {
        e.preventDefault();
        e.stopPropagation();
        var action = btn.dataset.pre;
        var link = order.reservation_token ? linkFor(order.reservation_token) : '';
        var client = db();
        if (action === 'copy') return copy(link);
        if (action === 'send') {
          var left = Math.max(1, Math.round((new Date(order.reservation_expires_at) - Date.now()) / 3600000));
          window.open(waUrl(order.customer_phone, inviteText(order.customer_name, link, left)), '_blank', 'noopener');
          return;
        }
        if (!client) return toast('Banco de dados não conectado.', 'error');
        if (action === 'renew') {
          var base = Math.max(Date.now(), new Date(order.reservation_expires_at).getTime() || 0);
          var r = await client.from('orders')
            .update({ reservation_expires_at: new Date(base + 24 * 3600000).toISOString() })
            .eq('id', order.id).eq('status', 'pre_pedido');
          if (r.error) return toast('Não foi possível renovar: ' + r.error.message, 'error');
          toast('Reserva renovada por mais 24h.');
          reloadOrders();
        }
        if (action === 'cancel') {
          if (!confirm('Cancelar a reserva ' + order.order_number + '? As peças voltam para o estoque e o link deixa de funcionar.')) return;
          // Função do banco: muda o status e garante a devolução das peças (com ou sem gatilho)
          var c = await client.rpc('cancel_pre_order', { p_order_id: order.id });
          if (c.error) return toast('Não foi possível cancelar: ' + c.error.message, 'error');
          toast('Reserva cancelada. Peças devolvidas ao estoque.');
          reloadOrders();
        }
      });
    });
  }

  // ------------------------------------------------------------------------
  // Modal "Novo pré-pedido"
  // ------------------------------------------------------------------------
  function buildModal() {
    if (document.getElementById('pre-order-modal')) return;
    var wrap = document.createElement('div');
    wrap.innerHTML =
      '<div class="modal-overlay" id="pre-order-modal" aria-hidden="true" role="dialog" aria-modal="true" aria-labelledby="pre-order-title">' +
        '<div class="modal-window pre-order-window">' +
          '<button type="button" class="modal-close-btn" id="pre-order-close" aria-label="Fechar">' +
            '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
          '</button>' +
          '<div class="pre-order-body" id="pre-order-form-view">' +
            '<h2 class="form-section-title" id="pre-order-title">Novo pré-pedido</h2>' +
            '<p class="form-section-desc">As peças ficam reservadas (saem do estoque) e o cliente recebe um link para concluir o pedido dentro do prazo. Se não concluir, elas voltam ao estoque sozinhas.</p>' +

            '<div class="pre-order-grid2">' +
              '<div class="form-group"><label class="form-label">Nome do cliente</label><input type="text" id="pre-name" class="form-input" placeholder="Ex: Mariana Souza"></div>' +
              '<div class="form-group"><label class="form-label">WhatsApp</label><input type="tel" id="pre-phone" class="form-input" placeholder="(16) 99999-0000"></div>' +
            '</div>' +

            '<label class="form-label" style="margin-top:1rem;display:block;">Peças</label>' +
            '<input type="search" id="pre-search" class="form-input" placeholder="Buscar por nome ou SKU..." autocomplete="off" style="margin-bottom:0.5rem;">' +
            '<div class="pre-order-picker">' +
              '<select id="pre-product" class="form-select"><option value="">Carregando peças...</option></select>' +
              '<select id="pre-size" class="form-select" disabled><option value="">Tamanho único</option></select>' +
              '<input type="number" id="pre-qty" class="form-input" value="1" min="1" max="99" title="Quantidade">' +
              '<input type="number" id="pre-price" class="form-input" step="0.01" min="0" placeholder="Preço" title="Preço unitário (pode ser especial)">' +
              '<button type="button" id="pre-add" class="btn-primary">Adicionar</button>' +
            '</div>' +
            '<div id="pre-stock-hint" class="form-help-text" style="margin-top:0.35rem;"></div>' +
            '<div id="pre-items" class="pre-order-items"></div>' +

            '<div class="pre-order-grid2" style="margin-top:1rem;">' +
              '<div class="form-group"><label class="form-label">Desconto no total (R$)</label><input type="number" id="pre-discount" class="form-input" step="0.01" min="0" value="0"></div>' +
              '<div class="form-group"><label class="form-label">Validade do link</label>' +
                '<select id="pre-hours" class="form-select">' +
                  '<option value="6">6 horas</option><option value="12">12 horas</option><option value="24" selected>24 horas</option><option value="48">48 horas</option><option value="72">72 horas</option>' +
                '</select></div>' +
            '</div>' +
            '<div class="form-group"><label class="form-label">Observação interna (opcional)</label><input type="text" id="pre-notes" class="form-input" placeholder="Ex: pediu pelo Instagram"></div>' +

            '<div class="pre-order-total"><span>Total para o cliente</span><strong id="pre-total">R$ 0,00</strong></div>' +
            '<div class="pre-order-actions">' +
              '<button type="button" class="btn-secondary" id="pre-cancel">Cancelar</button>' +
              '<button type="button" class="btn-primary" id="pre-submit">Reservar e gerar link</button>' +
            '</div>' +
          '</div>' +

          '<div class="pre-order-body" id="pre-order-done-view" style="display:none;">' +
            '<div class="pre-order-done-icon">✓</div>' +
            '<h2 class="form-section-title" style="text-align:center;">Peças reservadas</h2>' +
            '<p class="form-section-desc" style="text-align:center;border:0;" id="pre-done-desc"></p>' +
            '<div class="pre-order-link"><input type="text" id="pre-done-link" class="form-input" readonly><button type="button" class="btn-primary" id="pre-done-copy">Copiar</button></div>' +
            '<div class="pre-order-actions" style="justify-content:center;">' +
              '<a class="btn-secondary-action" id="pre-done-wa" target="_blank" rel="noopener" style="color:#16A34A;border-color:#86EFAC;">💬 Enviar no WhatsApp</a>' +
              '<button type="button" class="btn-secondary" id="pre-done-close">Fechar</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(wrap.firstChild);

    document.getElementById('pre-order-close').addEventListener('click', closeModal);
    document.getElementById('pre-cancel').addEventListener('click', closeModal);
    document.getElementById('pre-done-close').addEventListener('click', closeModal);
    document.getElementById('pre-order-modal').addEventListener('click', function (e) {
      if (e.target.id === 'pre-order-modal') closeModal();
    });
    document.getElementById('pre-search').addEventListener('input', fillProductSelect);
    document.getElementById('pre-product').addEventListener('change', onProductChange);
    document.getElementById('pre-size').addEventListener('change', updateStockHint);
    document.getElementById('pre-add').addEventListener('click', addItem);
    document.getElementById('pre-discount').addEventListener('input', renderItems);
    document.getElementById('pre-submit').addEventListener('click', submit);
    document.getElementById('pre-done-copy').addEventListener('click', function () {
      copy(document.getElementById('pre-done-link').value);
    });
  }

  function openModal() {
    buildModal();
    items = [];
    ['pre-name', 'pre-phone', 'pre-search', 'pre-notes'].forEach(function (id) { document.getElementById(id).value = ''; });
    document.getElementById('pre-discount').value = '0';
    document.getElementById('pre-hours').value = '24';
    document.getElementById('pre-order-form-view').style.display = '';
    document.getElementById('pre-order-done-view').style.display = 'none';
    renderItems();
    loadProducts();
    var m = document.getElementById('pre-order-modal');
    m.classList.add('active');
    m.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
  }

  function closeModal() {
    var m = document.getElementById('pre-order-modal');
    if (!m) return;
    m.classList.remove('active');
    m.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
  }

  async function loadProducts() {
    var client = db();
    var sel = document.getElementById('pre-product');
    if (!client) { sel.innerHTML = '<option value="">Banco não conectado</option>'; return; }
    var r = await client.from('products')
      .select('id, name, sku, sale_price, stock, sizes, images, status')
      .order('name', { ascending: true });
    if (r.error) { sel.innerHTML = '<option value="">Erro ao carregar peças</option>'; return; }
    products = (r.data || []).filter(function (p) { return (p.status || 'ativo') !== 'inativo'; });
    fillProductSelect();
  }

  function availableFor(p, size) {
    var sizes = parseSizes(p.sizes);
    var reserved = items.filter(function (it) { return it.id === p.id && (it.size || '') === (size || ''); })
      .reduce(function (a, it) { return a + it.quantity; }, 0);
    var base = size && sizes.hasOwnProperty(size) ? sizes[size] : (Number(p.stock) || 0);
    return Math.max(0, base - reserved);
  }

  function fillProductSelect() {
    var q = (document.getElementById('pre-search').value || '').trim().toLowerCase();
    var sel = document.getElementById('pre-product');
    var list = products.filter(function (p) {
      return !q || (p.name || '').toLowerCase().indexOf(q) !== -1 || (p.sku || '').toLowerCase().indexOf(q) !== -1;
    });
    sel.innerHTML = '<option value="">' + (list.length ? 'Selecione a peça (' + list.length + ')' : 'Nenhuma peça encontrada') + '</option>' +
      list.map(function (p) {
        var st = Number(p.stock) || 0;
        return '<option value="' + esc(p.id) + '"' + (st <= 0 ? ' disabled' : '') + '>' +
          esc(p.name) + (p.sku ? ' · ' + esc(p.sku) : '') + ' — ' + (st > 0 ? st + ' em estoque' : 'esgotado') + '</option>';
      }).join('');
    if (list.length === 1 && (Number(list[0].stock) || 0) > 0) { sel.value = list[0].id; onProductChange(); }
    else onProductChange();
  }

  function onProductChange() {
    var p = products.find(function (x) { return x.id === document.getElementById('pre-product').value; });
    var sizeSel = document.getElementById('pre-size');
    var price = document.getElementById('pre-price');
    if (!p) {
      sizeSel.innerHTML = '<option value="">Tamanho único</option>';
      sizeSel.disabled = true;
      price.value = '';
      updateStockHint();
      return;
    }
    var sizes = parseSizes(p.sizes);
    var keys = Object.keys(sizes).sort(function (a, b) { return Number(a) - Number(b); });
    if (keys.length) {
      sizeSel.disabled = false;
      sizeSel.innerHTML = keys.map(function (k) {
        return '<option value="' + esc(k) + '"' + (sizes[k] <= 0 ? ' disabled' : '') + '>Aro ' + esc(k) + ' (' + sizes[k] + ')</option>';
      }).join('');
      var firstOk = keys.find(function (k) { return sizes[k] > 0; });
      if (firstOk) sizeSel.value = firstOk;
    } else {
      sizeSel.disabled = true;
      sizeSel.innerHTML = '<option value="">Tamanho único</option>';
    }
    price.value = (Number(p.sale_price) || 0).toFixed(2);
    updateStockHint();
  }

  function updateStockHint() {
    var hint = document.getElementById('pre-stock-hint');
    var p = products.find(function (x) { return x.id === document.getElementById('pre-product').value; });
    if (!p) { hint.textContent = ''; return; }
    var size = document.getElementById('pre-size').disabled ? '' : document.getElementById('pre-size').value;
    hint.textContent = 'Disponível para reservar: ' + availableFor(p, size) + '. Preço do catálogo: ' + money(p.sale_price) + ' (pode ajustar).';
  }

  function addItem() {
    var p = products.find(function (x) { return x.id === document.getElementById('pre-product').value; });
    if (!p) return toast('Selecione uma peça.', 'warning');
    var sizeSel = document.getElementById('pre-size');
    var size = sizeSel.disabled ? '' : sizeSel.value;
    var qty = Math.max(1, parseInt(document.getElementById('pre-qty').value, 10) || 1);
    var price = Math.max(0, parseFloat(document.getElementById('pre-price').value));
    if (isNaN(price)) return toast('Informe o preço da peça.', 'warning');
    if (availableFor(p, size) < qty) return toast('Quantidade maior que o estoque disponível.', 'warning');
    var existing = items.find(function (it) { return it.id === p.id && (it.size || '') === size && it.price === price; });
    if (existing) existing.quantity += qty;
    else items.push({ id: p.id, name: p.name, sku: p.sku || '', image: firstImage(p.images), size: size || null, quantity: qty, price: price });
    document.getElementById('pre-qty').value = '1';
    renderItems();
    updateStockHint();
  }

  function subtotal() {
    return items.reduce(function (a, it) { return a + it.price * it.quantity; }, 0);
  }

  function renderItems() {
    var box = document.getElementById('pre-items');
    if (!box) return;
    if (!items.length) {
      box.innerHTML = '<div class="pre-order-empty">Nenhuma peça adicionada.</div>';
    } else {
      box.innerHTML = items.map(function (it, i) {
        return '<div class="pre-order-item">' +
          '<div><strong>' + esc(it.name) + '</strong><span>' + (it.size ? 'Aro ' + esc(it.size) + ' · ' : '') + it.quantity + 'x ' + money(it.price) + '</span></div>' +
          '<div class="pre-order-item-right"><strong>' + money(it.price * it.quantity) + '</strong>' +
          '<button type="button" class="btn-secondary-action" data-rm="' + i + '" aria-label="Remover">✕</button></div>' +
        '</div>';
      }).join('');
      box.querySelectorAll('[data-rm]').forEach(function (b) {
        b.addEventListener('click', function () { items.splice(Number(b.dataset.rm), 1); renderItems(); updateStockHint(); });
      });
    }
    var disc = Math.max(0, parseFloat(document.getElementById('pre-discount').value) || 0);
    document.getElementById('pre-total').textContent = money(Math.max(0, subtotal() - disc));
  }

  async function submit() {
    var client = db();
    if (!client) return toast('Banco de dados não conectado.', 'error');
    if (!items.length) return toast('Adicione pelo menos uma peça.', 'warning');
    var name = document.getElementById('pre-name').value.trim();
    var phone = document.getElementById('pre-phone').value.trim();
    var hours = parseInt(document.getElementById('pre-hours').value, 10) || 24;
    var disc = Math.max(0, parseFloat(document.getElementById('pre-discount').value) || 0);
    if (disc > subtotal()) return toast('O desconto não pode ser maior que o valor das peças.', 'warning');

    var btn = document.getElementById('pre-submit');
    btn.disabled = true;
    btn.textContent = 'Reservando...';
    var res = null, error = null;
    for (var attempt = 0; attempt < 3; attempt++) {
      var r = await client.rpc('create_pre_order', {
        p_order_number: orderNumber(),
        p_items: items,
        p_customer_name: name,
        p_customer_phone: phone,
        p_discount: disc,
        p_hours: hours,
        p_admin_notes: document.getElementById('pre-notes').value.trim() || null
      });
      res = r.data; error = r.error;
      if (!error || !/duplicate key|order_number/i.test(error.message || '')) break;
    }
    btn.disabled = false;
    btn.textContent = 'Reservar e gerar link';

    if (error) {
      var msg = error.code === 'PGRST202' || /create_pre_order/.test(error.message || '')
        ? 'Os pré-pedidos ainda não estão ativos neste banco. Execute o arquivo schema_atualizacao_loja_existente.sql no Supabase da loja.'
        : (error.message || 'Erro ao criar o pré-pedido.');
      return toast(msg, 'error');
    }

    var link = linkFor(res.token);
    document.getElementById('pre-done-link').value = link;
    document.getElementById('pre-done-desc').innerHTML =
      'Pré-pedido <strong>' + esc(res.order_number) + '</strong> · ' + money(res.total_amount) +
      '<br>O link vale até ' + esc(new Date(res.expires_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })) + '.';
    var wa = document.getElementById('pre-done-wa');
    wa.href = waUrl(phone, inviteText(name, link, hours));
    wa.style.display = phone ? '' : 'none';
    document.getElementById('pre-order-form-view').style.display = 'none';
    document.getElementById('pre-order-done-view').style.display = '';
    reloadOrders();
  }

  function init() {
    var btn = document.getElementById('btn-open-pre-order');
    if (btn) btn.addEventListener('click', openModal);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.SoleriaPreOrders = { stripHtml: stripHtml, bindStrip: bindStrip, open: openModal, linkFor: linkFor };
})();
