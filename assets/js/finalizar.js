/**
 * SOLÉRIA — Página do pré-pedido (finalizar.html?r=CODIGO)
 * Mostra as peças reservadas com contagem regressiva e abre o checkout em modo reserva.
 * Leitura e conclusão só pelas funções get_pre_order / finalize_pre_order (schema_atualizacao_loja_existente.sql).
 */
(function () {
  'use strict';

  var root = document.getElementById('reserva-root');
  if (!root) return;

  var token = new URLSearchParams(window.location.search).get('r') || '';
  var current = null;      // pré-pedido carregado
  var clockOffset = 0;     // diferença entre o relógio do servidor e o do aparelho
  var timer = null;

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(v) {
    return (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }
  function firstImage(img) {
    if (Array.isArray(img)) return img[0] || '';
    if (typeof img === 'string' && img.trim().charAt(0) === '[') {
      try { var arr = JSON.parse(img); return arr[0] || ''; } catch (e) { return ''; }
    }
    return img || '';
  }
  function safeImg(url) {
    var u = String(url || '').trim();
    return /^(https?:|data:image\/|assets\/)/i.test(u) ? u : 'assets/images/logo-simbolo.png';
  }
  function whatsappUrl(text) {
    var phone = window.TENANT_WHATSAPP || '5516997990729';
    return 'https://wa.me/' + phone + '?text=' + encodeURIComponent(text);
  }

  function renderMessage(icon, title, desc, actions) {
    stopTimer();
    root.innerHTML =
      '<div class="reserva-card reserva-card--msg">' +
        '<div class="reserva-msg-icon">' + icon + '</div>' +
        '<h1 class="mx-section-title">' + title + '</h1>' +
        '<p class="reserva-msg-desc">' + desc + '</p>' +
        '<div class="reserva-msg-actions">' + (actions || '') + '</div>' +
      '</div>';
  }

  function renderState(res) {
    var orderNum = res && res.order_number ? esc(res.order_number) : '';
    var talk = '<a class="mx-btn mx-btn-primary" target="_blank" rel="noopener" href="' +
      esc(whatsappUrl('Olá! Tenho uma dúvida sobre o meu pré-pedido ' + (res && res.order_number ? res.order_number : '') + '.')) +
      '">Falar no WhatsApp</a>';
    var catalog = '<a class="mx-btn mx-btn-ghost" href="index.html#colecoes">Ver o catálogo</a>';

    if (!res || res.state === 'nao_encontrado') {
      renderMessage('✦', 'Link de reserva <em>inválido</em>',
        'Não encontramos esta reserva. Confira se o link foi copiado inteiro ou fale com a gente.', talk + catalog);
    } else if (res.state === 'expirado') {
      renderMessage('⏳', 'Esta reserva <em>expirou</em>',
        'O prazo da reserva ' + orderNum + ' terminou e as peças voltaram para a vitrine. Se ainda quiser, fale com a gente que verificamos a disponibilidade.', talk + catalog);
    } else if (res.state === 'concluido') {
      renderMessage('✓', 'Pedido <em>concluído</em>',
        'A reserva ' + orderNum + ' já foi finalizada. Você pode acompanhar o pedido pela página de rastreio.',
        '<a class="mx-btn mx-btn-primary" href="rastreio.html">Acompanhar pedido</a>' + catalog);
    } else if (res.state === 'ativo') {
      renderActive(res);
    } else {
      renderMessage('!', 'Algo deu <em>errado</em>', 'Não conseguimos abrir a reserva agora. Tente novamente em instantes.', talk);
    }
  }

  function renderActive(res) {
    current = res;
    var items = Array.isArray(res.items) ? res.items : [];
    var logged = window.SoleriaCustomer && window.SoleriaCustomer.getCurrent ? window.SoleriaCustomer.getCurrent() : null;
    var greeting = res.customer_name ? 'Olá, ' + esc(String(res.customer_name).split(' ')[0]) + '! ' : '';

    var itemsHtml = items.map(function (it) {
      var qty = Math.max(1, Number(it.quantity) || 1);
      return '<div class="reserva-item">' +
        '<img src="' + esc(safeImg(firstImage(it.image))) + '" alt="" onerror="this.onerror=null;this.src=\'assets/images/logo-simbolo.png\'">' +
        '<div class="reserva-item-info">' +
          '<strong>' + esc(it.name) + '</strong>' +
          '<span>' + (it.size ? 'Aro ' + esc(it.size) + ' · ' : '') + qty + (qty > 1 ? ' unidades' : ' unidade') + '</span>' +
        '</div>' +
        '<div class="reserva-item-price">' + money((Number(it.price) || 0) * qty) + '</div>' +
      '</div>';
    }).join('');

    var accountHtml = logged
      ? '<div class="reserva-account is-logged">Você está conectado como <strong>' + esc(logged.name || 'cliente') + '</strong>. Seus dados já vêm preenchidos.</div>'
      : '<div class="reserva-account">' +
          '<p><strong>Já tem conta?</strong> Entre para usar seus dados salvos. Se ainda não tem, sua conta é criada automaticamente com o seu CPF quando você concluir.</p>' +
          '<form id="reserva-login" class="reserva-login" autocomplete="on">' +
            '<input type="text" id="reserva-login-cpf" class="form-input" placeholder="CPF" inputmode="numeric" maxlength="14" autocomplete="username">' +
            '<input type="password" id="reserva-login-pass" class="form-input" placeholder="Senha" autocomplete="current-password">' +
            '<button type="submit" class="mx-btn mx-btn-ghost">Entrar</button>' +
          '</form>' +
        '</div>';

    root.innerHTML =
      '<div class="reserva-card">' +
        '<div class="reserva-head">' +
          '<span class="mx-kicker">Reserva exclusiva · ' + esc(res.order_number) + '</span>' +
          '<h1 class="mx-section-title">' + greeting + 'Suas peças estão <em>reservadas</em></h1>' +
          '<div class="reserva-timer" aria-live="polite">' +
            '<span class="reserva-timer-label">A reserva termina em</span>' +
            '<span class="reserva-timer-val" id="reserva-timer">--:--:--</span>' +
          '</div>' +
        '</div>' +
        '<div class="reserva-items">' + itemsHtml + '</div>' +
        '<div class="reserva-totals">' +
          (Number(res.discount_amount) > 0
            ? '<div><span>Subtotal</span><span>' + money(res.subtotal) + '</span></div>' +
              '<div class="is-discount"><span>Desconto especial</span><span>-' + money(res.discount_amount) + '</span></div>'
            : '') +
          '<div class="is-total"><span>Total</span><span>' + money(res.total_amount) + '</span></div>' +
        '</div>' +
        accountHtml +
        '<button type="button" class="mx-btn mx-btn-primary reserva-cta" id="reserva-concluir">Concluir meu pedido</button>' +
        '<p class="reserva-foot">Depois do prazo, a reserva é cancelada automaticamente e as peças voltam para a vitrine.</p>' +
      '</div>';

    document.getElementById('reserva-concluir').addEventListener('click', openCheckout);

    var loginForm = document.getElementById('reserva-login');
    if (loginForm) {
      var cpfInput = document.getElementById('reserva-login-cpf');
      cpfInput.addEventListener('input', function () {
        if (window.SoleriaCustomer && window.SoleriaCustomer.formatCPF) cpfInput.value = window.SoleriaCustomer.formatCPF(cpfInput.value);
      });
      loginForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        var btn = loginForm.querySelector('button');
        btn.disabled = true;
        btn.textContent = 'Entrando...';
        try {
          await window.SoleriaCustomer.login(cpfInput.value, document.getElementById('reserva-login-pass').value);
          if (window.SoleriaCustomer.updateNav) window.SoleriaCustomer.updateNav();
          if (typeof showToast === 'function') showToast('Conta conectada!', 'success');
          renderActive(current);
        } catch (err) {
          if (typeof showToast === 'function') showToast(err.message || 'Não foi possível entrar.', 'error');
          btn.disabled = false;
          btn.textContent = 'Entrar';
        }
      });
    }

    startTimer(res.expires_at);
  }

  function openCheckout() {
    if (!current || !window.SoleriaCart || typeof window.SoleriaCart.startReservation !== 'function') return;
    window.SoleriaCart.startReservation({
      token: token,
      order_number: current.order_number,
      items: current.items,
      subtotal: current.subtotal,
      discount_amount: current.discount_amount,
      total_amount: current.total_amount,
      customer_name: current.customer_name,
      customer_phone: current.customer_phone
    });
  }

  function stopTimer() {
    if (timer) { clearInterval(timer); timer = null; }
  }

  function startTimer(expiresAt) {
    stopTimer();
    var end = new Date(expiresAt).getTime();
    function tick() {
      var left = end - (Date.now() + clockOffset);
      var el = document.getElementById('reserva-timer');
      if (left <= 0) {
        stopTimer();
        if (window.SoleriaCart && window.SoleriaCart.close) window.SoleriaCart.close();
        load(); // o banco confirma a expiração e devolve as peças
        return;
      }
      var h = Math.floor(left / 3600000);
      var m = Math.floor((left % 3600000) / 60000);
      var s = Math.floor((left % 60000) / 1000);
      if (el) {
        el.textContent = String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
        el.classList.toggle('is-urgent', left < 3600000);
      }
    }
    tick();
    timer = setInterval(tick, 1000);
  }

  async function load() {
    if (!token || token.length < 32) { renderState({ state: 'nao_encontrado' }); return; }
    if (window.TENANT_PROMISE) { try { await window.TENANT_PROMISE; } catch (e) {} }
    var client = typeof getSupabaseClient === 'function' ? getSupabaseClient() : null;
    if (!client) { renderState({ state: 'erro' }); return; }
    try {
      var r = await client.rpc('get_pre_order', { p_token: token });
      if (r.error) throw r.error;
      var res = r.data || { state: 'nao_encontrado' };
      if (res.server_now) clockOffset = new Date(res.server_now).getTime() - Date.now();
      renderState(res);
    } catch (err) {
      console.error('[Pré-pedido]', err);
      // Função ainda não criada no banco da loja (schema_atualizacao_loja_existente.sql não executado)
      if (err && (err.code === 'PGRST202' || /get_pre_order/.test(err.message || ''))) {
        renderMessage('!', 'Reservas ainda não <em>ativadas</em>',
          'A loja ainda não ativou as reservas por link. Fale com a gente pelo WhatsApp que garantimos sua peça.',
          '<a class="mx-btn mx-btn-primary" target="_blank" rel="noopener" href="' + esc(whatsappUrl('Olá! Recebi um link de reserva e não consegui abrir.')) + '">Falar no WhatsApp</a>');
        return;
      }
      renderState({ state: 'erro' });
    }
  }

  window.addEventListener('soleria-reservation-finalized', function (e) {
    var num = e.detail && e.detail.order ? e.detail.order.order_number : '';
    current = null;
    renderState({ state: 'concluido', order_number: num });
  });
  window.addEventListener('soleria-reservation-unavailable', function () { load(); });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load);
  else load();
})();
