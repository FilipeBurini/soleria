/**
 * SOLÉRIA — HAUTE JOAILLERIE & ACCESSOIRES
 * Módulo de Sacola de Compras, Checkout e Criação de Pedidos
 */

(function () {
  const CART_STORAGE_KEY = 'soleria_shopping_bag_v1';
  let cart = [];
  let isCheckoutStep = false;
  let selectedPaymentMethod = 'pix'; // 'pix' ou 'credit_card'

  // Pré-pedido aberto por link (finalizar.html): a sacola mostra só as peças reservadas,
  // sem cupom e sem salvar no navegador; a sacola normal da cliente é preservada.
  let reservation = null;
  let cartBeforeReservation = null;

  // Carrega carrinho do LocalStorage
  try {
    const saved = localStorage.getItem(CART_STORAGE_KEY);
    if (saved) cart = JSON.parse(saved);
  } catch (e) {
    cart = [];
  }

  function saveCart() {
    if (reservation) { updateHeaderBadge(); return; }
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
    } catch (e) {}
    updateHeaderBadge();
  }

  function updateHeaderBadge() {
    const count = cart.reduce((acc, item) => acc + (item.quantity || 1), 0);
    const badges = document.querySelectorAll('.header-cart-badge');
    badges.forEach(b => {
      b.textContent = count;
      b.classList.remove('bump');
      void b.offsetWidth; // trigger reflow
      b.classList.add('bump');
    });
  }

  function formatMoney(val) {
    return (Number(val) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  /**
   * Gera o protocolo do pedido. Mantém o prefixo "SOL-" (compatível com rastreio e painel),
   * mas usa 8 dígitos (relógio + aleatório) para evitar colisão com a coluna UNIQUE order_number.
   * Antes eram só 5 dígitos aleatórios: uma colisão fazia o INSERT falhar e o pedido ficava só no navegador.
   */
  function generateOrderNumber() {
    const timePart = String(Date.now() % 100000).padStart(5, '0');
    const randPart = String(Math.floor(Math.random() * 1000)).padStart(3, '0');
    return `SOL-${timePart}${randPart}`;
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Primeira imagem do produto (aceita Array, string JSON '["url"]' ou URL avulsa)
   */
  function getFirstImage(images) {
    if (Array.isArray(images)) return images.find(Boolean) || '';
    if (typeof images === 'string' && images.trim()) {
      const s = images.trim();
      if (s.startsWith('[')) {
        try {
          const parsed = JSON.parse(s);
          if (Array.isArray(parsed)) return parsed.find(Boolean) || '';
        } catch (e) {}
      }
      return s.split(/[\n,]/)[0].trim();
    }
    return '';
  }

  // ==========================================================================
  // FASE 5: CUPONS DE DESCONTO & PIX COPIA E COLA
  // ==========================================================================
  let appliedCoupon = null;

  // Cupons locais de contingência caso Supabase esteja temporariamente inacessível
  const LOCAL_COUPONS = {
    'BEMVINDA10': { code: 'BEMVINDA10', discount_type: 'percentage', discount_value: 10, min_order_value: 150 },
    'LUZ15': { code: 'LUZ15', discount_type: 'percentage', discount_value: 15, min_order_value: 300 },
    'FRETEGRATIS': { code: 'FRETEGRATIS', discount_type: 'fixed', discount_value: 30, min_order_value: 200 },
    'SOLERIA50': { code: 'SOLERIA50', discount_type: 'fixed', discount_value: 50, min_order_value: 500 }
  };

  /**
   * Cálculo CRC16-CCITT (Polinômio 0x1021, Init 0xFFFF) padrão Bacen para PIX
   */
  function crc16Pix(payload) {
    let crc = 0xFFFF;
    for (let i = 0; i < payload.length; i++) {
      crc ^= (payload.charCodeAt(i) << 8);
      for (let j = 0; j < 8; j++) {
        if ((crc & 0x8000) !== 0) {
          crc = ((crc << 1) ^ 0x1021) & 0xFFFF;
        } else {
          crc = (crc << 1) & 0xFFFF;
        }
      }
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
  }

  function emvFormat(id, value) {
    const strVal = String(value);
    const len = String(strVal.length).padStart(2, '0');
    return `${id}${len}${strVal}`;
  }

  function normalizePixKey(key) {
    if (!key) return 'carlamotasemijoias@gmail.com';
    const clean = key.trim();
    if (clean.includes('@') || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean)) {
      return clean;
    }
    const digits = clean.replace(/\D/g, '');
    if (digits.length === 10 || digits.length === 11) {
      return `+55${digits}`;
    }
    if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
      return `+${digits}`;
    }
    return clean;
  }

  /**
   * Gera o código padrão EMVCo do Banco Central para PIX Copia e Cola
   */
  function generatePixPayload({ key = 'carlamotasemijoias@gmail.com', name = 'SOLERIA JOIAS', city = 'FRANCA', amount = 0, txid = '***' }) {
    const cleanKey = normalizePixKey(key);
    const cleanName = (name || 'SOLERIA JOIAS').normalize('NFD').replace(/[\u0300-\u036f]/g, '').slice(0, 25).toUpperCase();
    const cleanCity = (city || 'FRANCA').normalize('NFD').replace(/[\u0300-\u036f]/g, '').slice(0, 15).toUpperCase();
    // No padrão Bacen para QR Code Estático, identificador sem PSP deve ser '***'
    const cleanTxId = (txid && txid !== 'SOLERIA' && !txid.startsWith('SOL')) ? txid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 25) : '***';
    const amountStr = Number(amount || 0).toFixed(2);

    const gui = emvFormat('00', 'br.gov.bcb.pix');
    const pixKey = emvFormat('01', cleanKey);
    const merchantAccountInfo = emvFormat('26', gui + pixKey);

    const refLabel = emvFormat('05', cleanTxId || '***');
    const additionalData = emvFormat('62', refLabel);

    let raw = 
      emvFormat('00', '01') +
      merchantAccountInfo +
      emvFormat('52', '0000') +
      emvFormat('53', '986') +
      (Number(amount) > 0 ? emvFormat('54', amountStr) : '') +
      emvFormat('58', 'BR') +
      emvFormat('59', cleanName) +
      emvFormat('60', cleanCity) +
      additionalData +
      '6304';

    const crc = crc16Pix(raw);
    return raw + crc;
  }

  /**
   * Validação de cupom de desconto com Supabase RPC e fallback local
   */
  async function applyCouponCode(code) {
    const cleanCode = (code || '').trim().toUpperCase();
    if (!cleanCode) {
      if (typeof showToast === 'function') showToast('Informe o código do cupom.', 'warning');
      return;
    }

    const subtotal = getCartSubtotal();
    if (subtotal <= 0) {
      if (typeof showToast === 'function') showToast('Sua sacola está vazia.', 'warning');
      return;
    }

    const client = (typeof getSupabaseClient === 'function' ? getSupabaseClient() : db) ||
                   (window.supabase && typeof window.supabase.createClient === 'function' && typeof SUPABASE_URL !== 'undefined' ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null);

    let result = null;
    if (client && isSupabaseConfigured()) {
      try {
        const { data, error } = await client.rpc('validate_coupon', {
          p_code: cleanCode,
          p_subtotal: subtotal
        });
        if (!error && data) {
          result = data;
        } else if (error) {
          console.warn('Falha ao validar cupom via RPC:', error);
        }
      } catch (e) {
        console.warn('Falha ao validar via RPC Supabase:', e);
      }
      // Com banco conectado, a validação é SEMPRE do banco. Antes, qualquer falha no RPC
      // liberava os cupons fixos do código (ex: SOLERIA50) em todas as lojas white-label.
      if (!result) {
        result = { valid: false, message: 'Não foi possível validar o cupom agora. Tente novamente.' };
      }
    }

    if (!result) {
      const local = LOCAL_COUPONS[cleanCode];
      if (local) {
        if (subtotal < local.min_order_value) {
          result = {
            valid: false,
            message: `Este cupom exige um pedido mínimo de ${formatMoney(local.min_order_value)}.`
          };
        } else {
          let disc = local.discount_type === 'percentage' 
            ? Math.round((subtotal * (local.discount_value / 100)) * 100) / 100 
            : local.discount_value;
          if (disc > subtotal) disc = subtotal;
          result = {
            valid: true,
            code: local.code,
            discount_type: local.discount_type,
            discount_value: local.discount_value,
            discount_amount: disc,
            final_total: subtotal - disc,
            message: `Cupom ${local.code} aplicado com sucesso!`
          };
        }
      } else {
        result = { valid: false, message: 'Cupom inválido ou expirado.' };
      }
    }

    if (result && result.valid) {
      appliedCoupon = {
        code: result.code,
        discount_type: result.discount_type,
        discount_value: result.discount_value,
        discount_amount: Number(result.discount_amount) || 0
      };
      if (typeof showToast === 'function') {
        showToast(result.message || 'Cupom aplicado com sucesso!', 'success');
      }
      renderCart();
    } else {
      if (typeof showToast === 'function') {
        showToast(result?.message || 'Cupom não pôde ser aplicado.', 'warning');
      }
    }
  }

  function removeCouponCode() {
    appliedCoupon = null;
    if (typeof showToast === 'function') {
      showToast('Cupom removido.', 'info');
    }
    renderCart();
  }


  /**
   * Lê os aros do produto ignorando metadados internos (_is_promo, _promo_original_price...).
   * Antes esses metadados entravam na soma do estoque: um "_promo_original_price: 129.9"
   * fazia uma peça ESGOTADA parecer ter 129 unidades na validação da sacola.
   */
  function parseItemSizes(raw) {
    let obj = {};
    if (!raw) return obj;
    if (typeof raw === 'object' && !Array.isArray(raw)) obj = raw;
    else if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) obj = parsed;
      } catch (e) { return {}; }
    }
    const clean = {};
    Object.keys(obj).forEach(k => { if (!k.startsWith('_')) clean[k] = obj[k]; });
    return clean;
  }

  function getProductAvailableStock(product, size = null) {
    if (!product) return 999;
    const sizes = parseItemSizes(product.sizes);
    if (size && typeof sizes === 'object' && sizes[size] !== undefined) {
      return Number(sizes[size]) || 0;
    }
    const sizesValues = Object.values(sizes);
    if (sizesValues.length > 0) {
      return sizesValues.reduce((a, b) => a + (Number(b) || 0), 0);
    }
    return Number(product.stock) || 0;
  }

  /**
   * Consulta o estoque real no Supabase em tempo real para evitar venda dupla
   */
  async function validateCartStockRealtime(items, supabaseClient) {
    if (!supabaseClient || !isSupabaseConfigured() || !Array.isArray(items) || items.length === 0) {
      return { valid: true, issues: [], stockMap: new Map() };
    }

    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const productIds = [...new Set(items.map(i => i.id).filter(id => id && uuidRegex.test(id)))];

    if (productIds.length === 0) {
      return { valid: true, issues: [], stockMap: new Map() };
    }

    try {
      const { data: dbProducts, error } = await supabaseClient
        .from('products')
        .select('id, name, stock, sizes, status')
        .in('id', productIds);

      if (error || !dbProducts) {
        console.warn('Aviso ao consultar estoque em tempo real:', error);
        return { valid: true, issues: [], stockMap: new Map() };
      }

      const stockMap = new Map();
      dbProducts.forEach(p => stockMap.set(p.id, p));

      const issues = [];

      for (const item of items) {
        const prod = stockMap.get(item.id);
        if (!prod) continue;

        if (prod.status && prod.status !== 'ativo') {
          issues.push({
            item,
            available: 0,
            message: `A peça "${item.name}" não está mais disponível no catálogo.`
          });
          continue;
        }

        const maxAvailable = getProductAvailableStock(prod, item.size);
        const reqQty = Number(item.quantity) || 1;

        if (maxAvailable < reqQty) {
          const sizeText = item.size ? ` (Aro ${item.size})` : '';
          issues.push({
            item,
            available: maxAvailable,
            message: maxAvailable <= 0
              ? `Ops! A peça "${item.name}"${sizeText} acabou de se esgotar no estoque enquanto você finalizava a compra.`
              : `A peça "${item.name}"${sizeText} possui apenas ${maxAvailable} unidade(s) disponível(is) no momento.`
          });
        }
      }

      return {
        valid: issues.length === 0,
        issues,
        stockMap
      };
    } catch (e) {
      console.warn('Erro ao validar estoque em tempo real:', e);
      return { valid: true, issues: [], stockMap: new Map() };
    }
  }

  /**
   * Sincroniza o array local do carrinho com o estoque atualizado do banco
   */
  function syncCartWithRealtimeStock(stockMap) {
    if (!stockMap || stockMap.size === 0) return false;
    let changed = false;

    for (let i = cart.length - 1; i >= 0; i--) {
      const item = cart[i];
      const prod = stockMap.get(item.id);
      if (!prod) continue;

      const currentAvailable = getProductAvailableStock(prod, item.size);
      item.maxStock = currentAvailable;

      if (currentAvailable <= 0 || (prod.status && prod.status !== 'ativo')) {
        cart.splice(i, 1);
        changed = true;
      } else if (item.quantity > currentAvailable) {
        item.quantity = currentAvailable;
        changed = true;
      }
    }

    if (changed) {
      saveCart();
      renderCart();
    }
    return changed;
  }

  /**
   * Adiciona um produto à sacola respeitando os limites de estoque
   */
  function addToCart(product, size = null, quantity = 1) {
    const price = Number(product.sale_price) || 0;
    const imgUrl = getFirstImage(product.images) || 'assets/images/logo-simbolo.png';

    const maxAvailable = getProductAvailableStock(product, size);
    if (maxAvailable <= 0) {
      if (typeof showToast === 'function') {
        const aroText = size ? ` no Aro ${size}` : '';
        showToast(`A peça "${product.name}"${aroText} está esgotada no momento.`, 'warning');
      }
      return;
    }

    // Verifica se já existe o mesmo item e mesmo aro na sacola
    const existingIndex = cart.findIndex(item => item.id === product.id && item.size === size);

    if (existingIndex > -1) {
      const targetQty = cart[existingIndex].quantity + quantity;
      if (targetQty > maxAvailable) {
        if (typeof showToast === 'function') {
          showToast(`Limite atingido: apenas ${maxAvailable} peça(s) disponível(is) no estoque.`, 'warning');
        }
        return;
      }
      cart[existingIndex].quantity = targetQty;
      cart[existingIndex].maxStock = maxAvailable;
    } else {
      if (quantity > maxAvailable) {
        quantity = maxAvailable;
      }
      cart.push({
        id: product.id,
        name: product.name,
        sku: product.sku || 'N/A',
        category: product.category || 'Semijoias',
        size: size,
        price: price,
        image: imgUrl,
        quantity: quantity,
        maxStock: maxAvailable
      });
    }

    saveCart();
    renderCart();
    openCart();

    if (typeof showToast === 'function') {
      const aroText = size ? ` (Aro ${size})` : '';
      showToast(`"${product.name}"${aroText} adicionado à sua sacola!`, 'success');
    }
  }

  function removeFromCart(index) {
    if (index >= 0 && index < cart.length) {
      const removed = cart.splice(index, 1);
      saveCart();
      renderCart();
      if (typeof showToast === 'function' && removed[0]) {
        showToast(`Item removido da sacola.`, 'info');
      }
    }
  }

  function updateQuantity(index, delta) {
    if (index >= 0 && index < cart.length) {
      if (delta > 0 && cart[index].maxStock && cart[index].quantity >= cart[index].maxStock) {
        if (typeof showToast === 'function') {
          showToast(`Limite máximo disponível no estoque atingido (${cart[index].maxStock} un).`, 'warning');
        }
        return;
      }
      cart[index].quantity += delta;
      if (cart[index].quantity <= 0) {
        removeFromCart(index);
        return;
      }
      saveCart();
      renderCart();
    }
  }

  function getCartSubtotal() {
    return cart.reduce((acc, item) => acc + (item.price * item.quantity), 0);
  }

  function openCart() {
    const overlay = document.getElementById('cart-drawer-overlay');
    if (overlay) {
      overlay.classList.add('active');
      document.body.style.overflow = 'hidden';
    }
  }

  function closeCart() {
    const overlay = document.getElementById('cart-drawer-overlay');
    if (overlay) {
      overlay.classList.remove('active');
      document.body.style.overflow = '';
      // Retorna para visualização de itens ao fechar
      isCheckoutStep = false;
      selectedPaymentMethod = 'pix';
      renderCart();
    }
  }

  /**
   * Renderiza a sacola ou tela de finalização de pedido
   */
  function renderCart() {
    const body = document.getElementById('cart-drawer-body');
    const footer = document.getElementById('cart-drawer-footer');
    const countElem = document.getElementById('cart-drawer-count');

    if (!body || !footer) return;
    if (reservation) isCheckoutStep = true;

    const totalItems = cart.reduce((acc, i) => acc + i.quantity, 0);
    if (countElem) countElem.textContent = `${totalItems} ${totalItems === 1 ? 'peça' : 'peças'}`;

    if (cart.length === 0) {
      body.innerHTML = `
        <div class="cart-empty-state">
          <div class="cart-empty-icon">✦</div>
          <h3 class="cart-empty-title">Sua sacola está vazia</h3>
          <p class="cart-empty-desc">Explore nossa coleção de semijoias banhadas a Ouro 18k e selecione suas peças favoritas.</p>
          <button type="button" class="btn-primary" onclick="window.SoleriaCart.close()" style="margin-top: 0.5rem;">
            Explorar Catálogo
          </button>
        </div>
      `;
      footer.style.display = 'none';
      return;
    }

    footer.style.display = 'flex';
    const subtotal = reservation ? (Number(reservation.subtotal) || getCartSubtotal()) : getCartSubtotal();

    // Recalcula valor do desconto caso itens da sacola tenham mudado
    let discountAmount = 0;
    if (appliedCoupon) {
      if (appliedCoupon.discount_type === 'percentage') {
        discountAmount = Math.round((subtotal * (appliedCoupon.discount_value / 100)) * 100) / 100;
      } else {
        discountAmount = appliedCoupon.discount_value;
      }
      if (discountAmount > subtotal) discountAmount = subtotal;
      appliedCoupon.discount_amount = discountAmount;
    }

    if (reservation) discountAmount = Number(reservation.discount_amount) || 0;
    const discountLabel = reservation ? 'Desconto especial' : (appliedCoupon ? `Desconto (${appliedCoupon.code})` : 'Desconto');

    const finalTotal = reservation ? (Number(reservation.total_amount) || 0) : Math.max(0, subtotal - discountAmount);
    const installmentVal = (finalTotal / 6).toFixed(2);

    // Bloco reutilizável de inserção do Cupom
    const couponHtml = reservation ? '' : `
      <div class="cart-coupon-box" style="margin: 0.85rem 0; padding: 0.75rem 0.85rem; background: #FAF8F5; border: 1px dashed #DFC9B4; border-radius: var(--radius-sm);">
        <div style="font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.08em; font-weight: 700; color: var(--text-muted); margin-bottom: 0.4rem; display: flex; align-items: center; gap: 0.35rem;">
          <span>✦</span> Cupom de Desconto
        </div>
        <div style="display: flex; gap: 0.4rem; align-items: center;">
          <input type="text" id="cart-coupon-input" class="form-input" placeholder="Ex: BEMVINDA10" value="${appliedCoupon ? escapeHtml(appliedCoupon.code) : ''}" ${appliedCoupon ? 'disabled' : ''} style="text-transform: uppercase; font-size: 0.78rem; padding: 0.4rem 0.6rem; letter-spacing: 0.05em; background: #fff;">
          ${appliedCoupon ? `
            <button type="button" class="btn-secondary-action" id="btn-remove-coupon" style="color: #dc2626; border-color: #fca5a5; font-size: 0.75rem; padding: 0.4rem 0.75rem; white-space: nowrap;">Remover</button>
          ` : `
            <button type="button" class="btn-secondary-action" id="btn-apply-coupon" style="font-size: 0.75rem; padding: 0.4rem 0.75rem; white-space: nowrap;">Aplicar</button>
          `}
        </div>
        ${appliedCoupon ? `
          <div style="font-size: 0.73rem; color: #059669; font-weight: 600; margin-top: 0.4rem; display: flex; align-items: center; gap: 0.3rem;">
            <span>✓ Desconto de ${formatMoney(discountAmount)} ativado (${appliedCoupon.code})</span>
          </div>
        ` : ''}
      </div>
    `;

    if (isCheckoutStep) {
      // Exibe formulário de Checkout Direto
      body.innerHTML = `
        <div class="checkout-view">
          ${reservation ? `
          <div class="reservation-items-box">
            <div class="checkout-section-title"><span>✦</span> Peças reservadas para você</div>
            ${cart.map(item => `
              <div class="reservation-item">
                <img src="${escapeHtml(getFirstImage(item.image) || 'assets/images/logo-simbolo.png')}" alt="" onerror="this.onerror=null;this.src='assets/images/logo-simbolo.png'">
                <div>
                  <strong>${escapeHtml(item.name)}</strong>
                  <span>${item.size ? `Aro ${escapeHtml(item.size)} · ` : ''}${item.quantity}x ${formatMoney(item.price)}</span>
                </div>
              </div>
            `).join('')}
          </div>
          ` : `
          <button type="button" class="btn-secondary-action" id="btn-back-to-items" style="align-self: flex-start; margin-bottom: 0.5rem; font-size: 0.75rem;">
            &larr; Voltar para as Peças
          </button>
          `}

          <div>
            <div class="checkout-section-title">
              <span>✦</span> Dados para Contato
            </div>
            <div class="form-group" style="margin-bottom: 0.65rem;">
              <label class="form-label">Seu Nome Completo <span class="required">*</span></label>
              <input type="text" id="order-customer-name" class="form-input" placeholder="Ex: Maria Luiza Sampaio" required>
            </div>
            <div class="form-group" style="margin-bottom: 0.65rem;">
              <label class="form-label">WhatsApp para Atendimento <span class="required">*</span></label>
              <input type="tel" id="order-customer-phone" class="form-input" placeholder="(16) 99799-0729" required>
            </div>
            <div class="form-group" style="margin-bottom: 0.65rem;">
              <label class="form-label">Seu CPF (para login e acompanhamento) <span class="required">*</span></label>
              <input type="text" id="order-customer-cpf" class="form-input" placeholder="000.000.000-00" maxlength="14" required inputmode="numeric">
              <span class="form-help-text">Seus pedidos e peças solicitadas ficarão vinculados ao seu CPF.</span>
            </div>
          </div>

          <div>
            <div class="checkout-section-title">
              <span>✦</span> Opção de Envio
            </div>
            <div class="delivery-options-grid">
              <button type="button" class="delivery-option-btn selected" data-delivery="entrega" id="opt-delivery-ship">
                🚚 Entrega em Domicílio
              </button>
              <button type="button" class="delivery-option-btn" data-delivery="retirada" id="opt-delivery-pickup">
                ✨ Retirada Exclusiva
              </button>
            </div>

            <!-- Avisos Transparentes sobre Política de Frete -->
            <div id="shipping-info-banner" style="margin-top: 0.65rem; background: #FFFBEB; border: 1px solid #FDE68A; border-radius: var(--radius-sm); padding: 0.65rem 0.85rem; font-size: 0.78rem; color: #92400E; display: flex; align-items: center; gap: 0.5rem;">
              <span>📦</span>
              <div>
                <strong>Envio Sob Medida:</strong> Frete Cortesia nas compras a partir de R$ 350,00 ou taxa calculada pelo CEP no WhatsApp.
              </div>
            </div>

            <div id="pickup-info-banner" style="display: none; margin-top: 0.65rem; background: #F0FDF4; border: 1px solid #BBF7D0; border-radius: var(--radius-sm); padding: 0.65rem 0.85rem; font-size: 0.78rem; color: #166534; align-items: center; gap: 0.5rem;">
              <span>✨</span>
              <div>
                <strong>Retirada Cortesia:</strong> Sem taxa de envio. Agendamos o horário e local exclusivo pelo WhatsApp.
              </div>
            </div>

            <div id="address-fields-box">
              <div class="form-group" style="margin-bottom: 0.65rem; margin-top: 0.85rem;">
                <label class="form-label">CEP <span class="required">*</span></label>
                <div class="input-with-button">
                  <input type="text" id="order-cep" class="form-input" placeholder="00000-000">
                  <button type="button" class="btn-secondary-action" id="btn-search-cep">Buscar</button>
                </div>
              </div>
              <div style="display: grid; grid-template-columns: 2fr 1fr; gap: 0.5rem; margin-bottom: 0.65rem;">
                <div class="form-group">
                  <label class="form-label">Rua / Logradouro</label>
                  <input type="text" id="order-street" class="form-input" placeholder="Av. Paulista">
                </div>
                <div class="form-group">
                  <label class="form-label">Número</label>
                  <input type="text" id="order-number" class="form-input" placeholder="1000">
                </div>
              </div>
              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; margin-bottom: 0.65rem;">
                <div class="form-group">
                  <label class="form-label">Bairro</label>
                  <input type="text" id="order-neighborhood" class="form-input" placeholder="Bela Vista">
                </div>
                <div class="form-group">
                  <label class="form-label">Cidade / UF</label>
                  <input type="text" id="order-city" class="form-input" placeholder="São Paulo - SP">
                </div>
              </div>
              <div class="form-group" style="margin-bottom: 0.65rem;">
                <label class="form-label">Complemento (opcional)</label>
                <input type="text" id="order-complement" class="form-input" placeholder="Apto 102, Bloco B">
              </div>
            </div>
          </div>

          <!-- FORMA DE PAGAMENTO (WHATSAPP POR PADRÃO, OU PAGBANK SE ATIVO) -->
          <div>
            <div class="checkout-section-title">
              <span>✦</span> Forma de Pagamento
            </div>
            ${(window.SoleriaPagBank && window.SoleriaPagBank.config && window.SoleriaPagBank.config.enabled) ? `
              <div class="payment-methods-grid">
                <button type="button" class="payment-method-btn ${selectedPaymentMethod === 'pix' ? 'selected' : ''}" data-payment="pix" id="opt-payment-pix">
                  <span class="pm-title">💠 PIX Instantâneo</span>
                  <span class="pm-sub">Aprovação imediata</span>
                </button>
                <button type="button" class="payment-method-btn ${selectedPaymentMethod === 'credit_card' ? 'selected' : ''}" data-payment="credit_card" id="opt-payment-card">
                  <span class="pm-title">💳 Cartão de Crédito</span>
                  <span class="pm-sub">Até 12x via PagBank</span>
                </button>
              </div>

              <!-- Bloco Informativo de PIX -->
              <div id="pix-payment-info-box" style="${selectedPaymentMethod === 'pix' ? 'display: block;' : 'display: none;'} background: #FAF8F5; border: 1px dashed #DFC9B4; border-radius: var(--radius-sm); padding: 0.75rem 0.85rem; font-size: 0.78rem; color: var(--text-secondary); margin-bottom: 0.85rem;">
                <span>💠</span> O QR Code oficial Bacen e o código Copia e Cola serão gerados na próxima tela com envio prioritário.
              </div>

              <!-- Formulário de Cartão de Crédito PagBank -->
              <div id="credit-card-fields-box" class="credit-card-form" style="${selectedPaymentMethod === 'credit_card' ? 'display: block;' : 'display: none;'}">
                <div class="form-group" style="margin-bottom: 0.65rem;">
                  <label class="form-label">Número do Cartão <span class="required">*</span></label>
                  <div class="card-input-with-brand">
                    <input type="text" id="order-card-number" class="form-input" placeholder="0000 0000 0000 0000" maxlength="19" inputmode="numeric">
                    <span id="card-brand-badge" class="card-brand-badge">CARTÃO</span>
                  </div>
                </div>

                <div class="form-group" style="margin-bottom: 0.65rem;">
                  <label class="form-label">Nome Impresso no Cartão <span class="required">*</span></label>
                  <input type="text" id="order-card-holder" class="form-input" placeholder="Ex: MARIA L SAMPAIO" style="text-transform: uppercase;">
                </div>

                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; margin-bottom: 0.65rem;">
                  <div class="form-group">
                    <label class="form-label">Validade (MM/AA) <span class="required">*</span></label>
                    <input type="text" id="order-card-expiry" class="form-input" placeholder="MM/AA" maxlength="5" inputmode="numeric">
                  </div>
                  <div class="form-group">
                    <label class="form-label">CVV <span class="required">*</span></label>
                    <input type="text" id="order-card-cvv" class="form-input" placeholder="123" maxlength="4" inputmode="numeric">
                  </div>
                </div>

                <div class="form-group" style="margin-bottom: 0.65rem;">
                  <label class="form-label">Opções de Parcelamento <span class="required">*</span></label>
                  <select id="order-card-installments" class="form-input" style="background: #fff; cursor: pointer; font-size: 0.8rem;">
                    <option value="1">1x de ${formatMoney(finalTotal)} à vista</option>
                  </select>
                </div>

                <div class="form-group" style="margin-bottom: 0.4rem;">
                  <label class="form-label">CPF do Titular do Cartão <span class="required">*</span></label>
                  <input type="text" id="order-card-cpf" class="form-input" placeholder="000.000.000-00" maxlength="14" inputmode="numeric">
                  <div style="margin-top: 0.4rem; display: flex; align-items: center; gap: 0.4rem;">
                    <input type="checkbox" id="chk-same-holder" checked style="accent-color: var(--brand-terracotta); cursor: pointer;">
                    <label for="chk-same-holder" style="font-size: 0.72rem; color: var(--text-secondary); cursor: pointer; user-select: none;">
                      Titular do cartão é o mesmo do cadastro acima
                    </label>
                  </div>
                </div>

                <div class="pagbank-security-badge">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm-2 16l-4-4 1.41-1.41L10 14.17l6.59-6.59L18 9l-8 8z"/>
                  </svg>
                  <span>Pagamento Blindado & Criptografado via <strong>PagBank</strong></span>
                </div>
              </div>
            ` : `
              <div style="background: #FAF8F5; border: 1.5px solid #EBE3DC; border-radius: var(--radius-sm); padding: 0.85rem 1rem; font-size: 0.82rem; color: var(--text-primary); margin-bottom: 0.85rem;">
                <div style="display: flex; align-items: center; gap: 0.5rem; margin-bottom: 0.35rem;">
                  <span style="font-size: 1.15rem; color: #16A34A;">💬</span>
                  <strong style="color: var(--brand-terracotta);">Atendimento & Pagamento via WhatsApp</strong>
                </div>
                <div style="font-size: 0.76rem; color: var(--text-secondary); line-height: 1.45;">
                  Finalize seu pedido e nossa equipe confirmará a disponibilidade das peças e combinará o pagamento (PIX ou Cartão em até 12x) diretamente com você no WhatsApp.
                </div>
              </div>
            `}
          </div>

          <div>
            <div class="checkout-section-title">
              <span>✦</span> Observações Especiais
            </div>
            <textarea id="order-notes" class="form-textarea" rows="2" placeholder="Deseja embalagem especial para presente ou alguma instrução de entrega?"></textarea>
          </div>

          ${couponHtml}
        </div>
      `;

      // Footer no passo de checkout com detalhamento de cupom e frete
      const isFreeShipping = subtotal >= 350;
      footer.innerHTML = `
        <div class="cart-summary-line">
          <span>Subtotal das Semijoias:</span>
          <span>${formatMoney(subtotal)}</span>
        </div>
        ${discountAmount > 0 ? `
          <div class="cart-summary-line" style="color: #059669; font-weight: 600;">
            <span>${escapeHtml(discountLabel)}:</span>
            <span>-${formatMoney(discountAmount)}</span>
          </div>
        ` : ''}
        <div class="cart-summary-line" id="summary-shipping-line">
          <span>Frete / Envio:</span>
          <span style="color: ${isFreeShipping ? '#059669' : '#92400E'}; font-weight: 600;" id="summary-shipping-val">
            ${isFreeShipping ? '✦ Frete Cortesia' : 'A combinar via WhatsApp'}
          </span>
        </div>
        <div class="cart-summary-line total">
          <span>Total do Pedido:</span>
          <span class="price">${formatMoney(finalTotal)}</span>
        </div>
        <div style="font-size: 0.75rem; color: var(--text-muted); text-align: center;">
          Até 6x de ${formatMoney(installmentVal)} sem juros ou via PIX com QR Code
        </div>
        <button type="button" class="btn-proceed-checkout" id="btn-submit-order">
          <span>${(window.SoleriaPagBank && window.SoleriaPagBank.config && window.SoleriaPagBank.config.enabled)
            ? (selectedPaymentMethod === 'credit_card' ? '✦ Pagar com Cartão via PagBank' : '✦ Finalizar Pedido & Gerar PIX')
            : '✦ Finalizar Pedido no WhatsApp'}</span>
        </button>
      `;

      setupCheckoutEvents();
    } else {
      // Exibe lista de itens da sacola
      let itemsHtml = '';
      cart.forEach((item, idx) => {
        itemsHtml += `
          <div class="cart-item">
            <img src="${escapeHtml(getFirstImage(item.image) || 'assets/images/logo-simbolo.png')}" alt="${escapeHtml(item.name)}" class="cart-item-img" onerror="this.onerror=null;this.src='assets/images/logo-simbolo.png'">
            <div class="cart-item-info">
              <div class="cart-item-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</div>
              ${item.size ? `<span class="cart-item-aro-tag">💍 Aro ${escapeHtml(item.size)}</span>` : ''}
              <div class="cart-item-price">${formatMoney(item.price)}</div>
            </div>
            <div class="cart-item-controls">
              <div class="cart-qty-selector">
                <button type="button" class="cart-qty-btn btn-qty-minus" data-idx="${idx}">-</button>
                <span class="cart-qty-val">${item.quantity}</span>
                <button type="button" class="cart-qty-btn btn-qty-plus" data-idx="${idx}">+</button>
              </div>
              <button type="button" class="cart-remove-btn btn-item-remove" data-idx="${idx}">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <polyline points="3 6 5 6 21 6"></polyline>
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                </svg>
                Remover
              </button>
            </div>
          </div>
        `;
      });

      body.innerHTML = itemsHtml + couponHtml;

      footer.innerHTML = `
        <div class="cart-summary-line">
          <span>Subtotal:</span>
          <span>${formatMoney(subtotal)}</span>
        </div>
        ${discountAmount > 0 ? `
          <div class="cart-summary-line" style="color: #059669; font-weight: 600;">
            <span>${escapeHtml(discountLabel)}:</span>
            <span>-${formatMoney(discountAmount)}</span>
          </div>
        ` : ''}
        <div class="cart-summary-line total">
          <span>Total:</span>
          <span class="price">${formatMoney(finalTotal)}</span>
        </div>
        <div style="font-size: 0.75rem; color: var(--text-muted); text-align: center;">
          Até 6x de ${formatMoney(installmentVal)} sem juros no cartão ou PIX
        </div>
        <button type="button" class="btn-proceed-checkout" id="btn-go-to-checkout">
          <span>Avançar para Entrega &rarr;</span>
        </button>
      `;

      // Event listeners dos botões de quantidade e exclusão
      body.querySelectorAll('.btn-qty-minus').forEach(b => {
        b.addEventListener('click', () => updateQuantity(Number(b.dataset.idx), -1));
      });
      body.querySelectorAll('.btn-qty-plus').forEach(b => {
        b.addEventListener('click', () => updateQuantity(Number(b.dataset.idx), 1));
      });
      body.querySelectorAll('.btn-item-remove').forEach(b => {
        b.addEventListener('click', () => removeFromCart(Number(b.dataset.idx)));
      });

      const btnGoCheckout = document.getElementById('btn-go-to-checkout');
      if (btnGoCheckout) {
        btnGoCheckout.addEventListener('click', async () => {
          const client = (typeof getSupabaseClient === 'function' ? getSupabaseClient() : db) ||
                         (window.supabase && typeof window.supabase.createClient === 'function' && typeof SUPABASE_URL !== 'undefined' ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null);
          if (client && isSupabaseConfigured()) {
            btnGoCheckout.disabled = true;
            btnGoCheckout.innerHTML = '<span>Verificando estoque...</span>';
            const check = await validateCartStockRealtime(cart, client);
            if (!check.valid) {
              btnGoCheckout.disabled = false;
              btnGoCheckout.innerHTML = '<span>Avançar para Entrega &rarr;</span>';
              if (check.issues[0]) {
                showToast(check.issues[0].message, 'warning');
              }
              syncCartWithRealtimeStock(check.stockMap);
              renderCart();
              return;
            }
          }
          isCheckoutStep = true;
          renderCart();
        });
      }
    }

    // Configuração dos botões de cupom (em ambas as visualizações)
    const btnApply = document.getElementById('btn-apply-coupon');
    const inputCoupon = document.getElementById('cart-coupon-input');
    if (btnApply && inputCoupon) {
      btnApply.addEventListener('click', () => {
        applyCouponCode(inputCoupon.value);
      });
      inputCoupon.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          applyCouponCode(inputCoupon.value);
        }
      });
    }

    const btnRemoveCoupon = document.getElementById('btn-remove-coupon');
    if (btnRemoveCoupon) {
      btnRemoveCoupon.addEventListener('click', () => {
        removeCouponCode();
      });
    }
  }

  /**
   * Configura eventos do formulário de checkout
   */
  function setupCheckoutEvents() {
    const btnBack = document.getElementById('btn-back-to-items');
    if (btnBack) {
      btnBack.addEventListener('click', () => {
        isCheckoutStep = false;
        renderCart();
      });
    }

    const optShip = document.getElementById('opt-delivery-ship');
    const optPickup = document.getElementById('opt-delivery-pickup');
    const addressBox = document.getElementById('address-fields-box');
    const shipBanner = document.getElementById('shipping-info-banner');
    const pickupBanner = document.getElementById('pickup-info-banner');
    const shipSummaryVal = document.getElementById('summary-shipping-val');
    let selectedDelivery = 'entrega';

    if (optShip && optPickup) {
      optShip.addEventListener('click', () => {
        optShip.classList.add('selected');
        optPickup.classList.remove('selected');
        selectedDelivery = 'entrega';
        if (addressBox) addressBox.style.display = 'block';
        if (shipBanner) shipBanner.style.display = 'flex';
        if (pickupBanner) pickupBanner.style.display = 'none';
        if (shipSummaryVal) {
          const sub = getCartSubtotal();
          const isFree = sub >= 350;
          shipSummaryVal.textContent = isFree ? '✦ Frete Cortesia' : 'A combinar via WhatsApp';
          shipSummaryVal.style.color = isFree ? '#059669' : '#92400E';
        }
      });

      optPickup.addEventListener('click', () => {
        optPickup.classList.add('selected');
        optShip.classList.remove('selected');
        selectedDelivery = 'retirada';
        if (addressBox) addressBox.style.display = 'none';
        if (shipBanner) shipBanner.style.display = 'none';
        if (pickupBanner) pickupBanner.style.display = 'flex';
        if (shipSummaryVal) {
          shipSummaryVal.textContent = '✦ Grátis (Retirada)';
          shipSummaryVal.style.color = '#059669';
        }
      });
    }

    // Preenche dados do cliente autenticado se houver (apenas para clientes normais, nunca para administradores em modo gestor)
    const isManagerActive = (typeof isAdmin !== 'undefined' && isAdmin) ||
                            (document.getElementById('catalog-admin-bar') && document.getElementById('catalog-admin-bar').style.display !== 'none');
    if (!isManagerActive && window.SoleriaCustomer && typeof window.SoleriaCustomer.getCurrent === 'function') {
      const activeCust = window.SoleriaCustomer.getCurrent();
      if (activeCust) {
        const nameInp = document.getElementById('order-customer-name');
        const phoneInp = document.getElementById('order-customer-phone');
        const cpfInp = document.getElementById('order-customer-cpf');
        if (nameInp && !nameInp.value) nameInp.value = activeCust.name || '';
        if (phoneInp && !phoneInp.value) phoneInp.value = activeCust.phone || '';
        if (cpfInp && !cpfInp.value && activeCust.cpf) cpfInp.value = window.SoleriaCustomer.formatCPF(activeCust.cpf);

        if (activeCust.address) {
          const cepInp = document.getElementById('order-cep');
          const streetInp = document.getElementById('order-street');
          const numInp = document.getElementById('order-number');
          const compInp = document.getElementById('order-complement');
          const neighInp = document.getElementById('order-neighborhood');
          const cityInp = document.getElementById('order-city');
          if (cepInp && !cepInp.value) cepInp.value = activeCust.address.cep || '';
          if (streetInp && !streetInp.value) streetInp.value = activeCust.address.street || '';
          if (numInp && !numInp.value) numInp.value = activeCust.address.number || '';
          if (compInp && !compInp.value) compInp.value = activeCust.address.complement || '';
          if (neighInp && !neighInp.value) neighInp.value = activeCust.address.neighborhood || '';
          if (cityInp && !cityInp.value) cityInp.value = activeCust.address.city || '';
        }
      }
    }

    // Controle de Forma de Pagamento (PIX vs Cartão PagBank)
    const optPix = document.getElementById('opt-payment-pix');
    const optCard = document.getElementById('opt-payment-card');
    const pixBox = document.getElementById('pix-payment-info-box');
    const cardBox = document.getElementById('credit-card-fields-box');
    const submitBtn = document.getElementById('btn-submit-order');

    function populateCardInstallments() {
      const select = document.getElementById('order-card-installments');
      if (!select) return;
      const subtotal = getCartSubtotal();
      const disc = (appliedCoupon && Number(appliedCoupon.discount_amount)) ? Number(appliedCoupon.discount_amount) : 0;
      const total = Math.max(0, subtotal - disc);

      if (window.SoleriaPagBank && typeof window.SoleriaPagBank.calculateInstallments === 'function') {
        const installments = window.SoleriaPagBank.calculateInstallments(total);
        select.innerHTML = installments.map(opt => `
          <option value="${opt.installments}">${opt.label}</option>
        `).join('');
      } else {
        select.innerHTML = `<option value="1">1x de ${formatMoney(total)} à vista</option>`;
      }
    }

    function switchPaymentMethod(method) {
      selectedPaymentMethod = method;
      if (method === 'pix') {
        if (optPix) optPix.classList.add('selected');
        if (optCard) optCard.classList.remove('selected');
        if (pixBox) pixBox.style.display = 'block';
        if (cardBox) cardBox.style.display = 'none';
        if (submitBtn) submitBtn.innerHTML = '<span>✦ Finalizar Pedido & Gerar PIX</span>';
      } else {
        if (optPix) optPix.classList.remove('selected');
        if (optCard) optCard.classList.add('selected');
        if (pixBox) pixBox.style.display = 'none';
        if (cardBox) cardBox.style.display = 'block';
        if (submitBtn) submitBtn.innerHTML = '<span>✦ Pagar com Cartão via PagBank</span>';
        populateCardInstallments();

        // Se marcado "mesmo titular", já preenche com os dados de contato
        const chkSame = document.getElementById('chk-same-holder');
        if (chkSame && chkSame.checked) {
          const custName = document.getElementById('order-customer-name')?.value || '';
          const custCpf = document.getElementById('order-customer-cpf')?.value || '';
          const cardHolder = document.getElementById('order-card-holder');
          const cardCpf = document.getElementById('order-card-cpf');
          if (cardHolder && !cardHolder.value && custName) cardHolder.value = custName.toUpperCase();
          if (cardCpf && !cardCpf.value && custCpf) cardCpf.value = custCpf;
        }
      }
    }

    if (optPix) optPix.addEventListener('click', () => switchPaymentMethod('pix'));
    if (optCard) optCard.addEventListener('click', () => switchPaymentMethod('credit_card'));

    // Formatação de Número do Cartão com Detecção de Bandeira
    const cardNumInp = document.getElementById('order-card-number');
    const brandBadge = document.getElementById('card-brand-badge');
    if (cardNumInp) {
      cardNumInp.addEventListener('input', (e) => {
        let v = e.target.value.replace(/\D/g, '').slice(0, 16);
        e.target.value = v.replace(/(\d{4})(?=\d)/g, '$1 ');
        if (window.SoleriaPagBank && typeof window.SoleriaPagBank.detectCardBrand === 'function') {
          const detected = window.SoleriaPagBank.detectCardBrand(v);
          if (brandBadge) brandBadge.textContent = detected.name || 'CARTÃO';
        }
      });
    }

    // Formatação de Validade (MM/AA)
    const cardExpInp = document.getElementById('order-card-expiry');
    if (cardExpInp) {
      cardExpInp.addEventListener('input', (e) => {
        let v = e.target.value.replace(/\D/g, '').slice(0, 4);
        if (v.length > 2) {
          e.target.value = `${v.slice(0, 2)}/${v.slice(2)}`;
        } else {
          e.target.value = v;
        }
      });
    }

    // Formatação de CVV
    const cardCvvInp = document.getElementById('order-card-cvv');
    if (cardCvvInp) {
      cardCvvInp.addEventListener('input', (e) => {
        e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4);
      });
    }

    // Formatação de CPF do Titular
    const cardCpfInp = document.getElementById('order-card-cpf');
    if (cardCpfInp) {
      cardCpfInp.addEventListener('input', (e) => {
        let v = e.target.value.replace(/\D/g, '').slice(0, 11);
        if (v.length > 9) e.target.value = v.replace(/(\d{3})(\d{3})(\d{3})(\d{1,2})/, '$1.$2.$3-$4');
        else if (v.length > 6) e.target.value = v.replace(/(\d{3})(\d{3})(\d{1,3})/, '$1.$2.$3');
        else if (v.length > 3) e.target.value = v.replace(/(\d{3})(\d{1,3})/, '$1.$2');
        else e.target.value = v;
      });
    }

    // Checkbox "Mesmo Titular"
    const chkSame = document.getElementById('chk-same-holder');
    if (chkSame) {
      chkSame.addEventListener('change', () => {
        if (chkSame.checked) {
          const custName = document.getElementById('order-customer-name')?.value || '';
          const custCpf = document.getElementById('order-customer-cpf')?.value || '';
          const cardHolder = document.getElementById('order-card-holder');
          if (cardHolder && custName) cardHolder.value = custName.toUpperCase();
          if (cardCpfInp && custCpf) cardCpfInp.value = custCpf;
        }
      });
    }

    // Inicializa parcelas se cartão já estiver selecionado
    if (selectedPaymentMethod === 'credit_card') {
      populateCardInstallments();
    }

    // Máscara de CPF
    const cpfInput = document.getElementById('order-customer-cpf');
    if (cpfInput) {
      cpfInput.addEventListener('input', (e) => {
        let v = e.target.value.replace(/\D/g, '');
        if (v.length > 11) v = v.slice(0, 11);
        if (v.length > 9) {
          e.target.value = v.replace(/(\d{3})(\d{3})(\d{3})(\d{1,2})/, '$1.$2.$3-$4');
        } else if (v.length > 6) {
          e.target.value = v.replace(/(\d{3})(\d{3})(\d{1,3})/, '$1.$2.$3');
        } else if (v.length > 3) {
          e.target.value = v.replace(/(\d{3})(\d{1,3})/, '$1.$2');
        } else {
          e.target.value = v;
        }
      });
    }

    // Máscara dinâmica de telefone WhatsApp (10 ou 11 dígitos)
    const phoneInput = document.getElementById('order-customer-phone');
    if (phoneInput) {
      phoneInput.addEventListener('input', (e) => {
        let v = e.target.value.replace(/\D/g, '');
        if (v.length > 11) v = v.slice(0, 11);
        if (v.length > 10) {
          e.target.value = `(${v.slice(0, 2)}) ${v.slice(2, 7)}-${v.slice(7)}`;
        } else if (v.length > 6) {
          e.target.value = `(${v.slice(0, 2)}) ${v.slice(2, 6)}-${v.slice(6)}`;
        } else if (v.length > 2) {
          e.target.value = `(${v.slice(0, 2)}) ${v.slice(2)}`;
        } else if (v.length > 0) {
          e.target.value = `(${v}`;
        }
      });
    }

    // Busca de CEP via ViaCEP com máscara
    const btnSearchCep = document.getElementById('btn-search-cep');
    const cepInput = document.getElementById('order-cep');
    if (cepInput) {
      cepInput.addEventListener('input', (e) => {
        let v = e.target.value.replace(/\D/g, '');
        if (v.length > 8) v = v.slice(0, 8);
        if (v.length > 5) {
          e.target.value = `${v.slice(0, 5)}-${v.slice(5)}`;
        } else {
          e.target.value = v;
        }
      });
    }

    if (btnSearchCep && cepInput) {
      btnSearchCep.addEventListener('click', async () => {
        const cleanCep = cepInput.value.replace(/\D/g, '');
        if (cleanCep.length === 8) {
          btnSearchCep.textContent = '...';
          try {
            const res = await fetch(`https://viacep.com.br/ws/${cleanCep}/json/`);
            const data = await res.json();
            if (!data.erro) {
              const street = document.getElementById('order-street');
              const neigh = document.getElementById('order-neighborhood');
              const city = document.getElementById('order-city');
              if (street) street.value = data.logradouro || '';
              if (neigh) neigh.value = data.bairro || '';
              if (city) city.value = `${data.localidade} - ${data.uf}`;
            } else {
              showToast('CEP não encontrado.', 'warning');
            }
          } catch (e) {
            showToast('Erro ao consultar CEP.', 'error');
          } finally {
            btnSearchCep.textContent = 'Buscar';
          }
        } else {
          showToast('Digite um CEP válido com 8 dígitos.', 'warning');
        }
      });
    }

    // Submissão do Pedido
    const btnSubmit = document.getElementById('btn-submit-order');
    if (btnSubmit) {
      btnSubmit.addEventListener('click', async () => {
        const nameInput = document.getElementById('order-customer-name');
        const phoneField = document.getElementById('order-customer-phone');
        const notesInput = document.getElementById('order-notes');

        const cpfField = document.getElementById('order-customer-cpf');
        const rawCpf = cpfField ? cpfField.value.replace(/\D/g, '') : '';

        if (!nameInput || !nameInput.value.trim()) {
          showToast('Por favor, informe seu nome completo.', 'warning');
          nameInput.focus();
          return;
        }

        if (!phoneField || !phoneField.value.trim() || phoneField.value.replace(/\D/g, '').length < 10) {
          showToast('Por favor, informe um WhatsApp válido com DDD.', 'warning');
          phoneField.focus();
          return;
        }

        if (!rawCpf || rawCpf.length !== 11) {
          showToast('Por favor, informe um CPF válido com 11 dígitos para vincular seu pedido.', 'warning');
          if (cpfField) cpfField.focus();
          return;
        }

        // Endereço obrigatório quando a opção é entrega (antes o pedido seguia sem CEP/rua)
        if (selectedDelivery === 'entrega') {
          const cepVal = (document.getElementById('order-cep')?.value || '').replace(/\D/g, '');
          const streetVal = (document.getElementById('order-street')?.value || '').trim();
          const numberVal = (document.getElementById('order-number')?.value || '').trim();
          if (cepVal.length !== 8) {
            showToast('Informe o CEP de entrega (8 dígitos) ou escolha Retirada.', 'warning');
            document.getElementById('order-cep')?.focus();
            return;
          }
          if (!streetVal || !numberVal) {
            showToast('Informe a rua e o número para entrega.', 'warning');
            document.getElementById(!streetVal ? 'order-street' : 'order-number')?.focus();
            return;
          }
        }

        const isPagBankActive = Boolean(window.SoleriaPagBank && window.SoleriaPagBank.config && window.SoleriaPagBank.config.enabled);
        const activePaymentMethod = isPagBankActive ? selectedPaymentMethod : 'whatsapp';

        // Validação adicional caso seja Cartão de Crédito
        let cardPayloadData = null;
        if (activePaymentMethod === 'credit_card') {
          const cardNum = document.getElementById('order-card-number')?.value.replace(/\D/g, '') || '';
          const cardHolder = document.getElementById('order-card-holder')?.value.trim() || '';
          const cardExp = document.getElementById('order-card-expiry')?.value.trim() || '';
          const cardCvv = document.getElementById('order-card-cvv')?.value.trim() || '';
          const cardHolderCpf = document.getElementById('order-card-cpf')?.value.replace(/\D/g, '') || '';
          const installmentsVal = parseInt(document.getElementById('order-card-installments')?.value, 10) || 1;

          if (cardNum.length < 13) {
            showToast('Por favor, informe o número completo do cartão de crédito.', 'warning');
            document.getElementById('order-card-number')?.focus();
            return;
          }
          if (cardHolder.length < 3) {
            showToast('Informe o nome do titular impresso no cartão.', 'warning');
            document.getElementById('order-card-holder')?.focus();
            return;
          }
          const expParts = cardExp.split('/');
          const expMonth = parseInt(expParts[0], 10);
          if (!expParts[1] || isNaN(expMonth) || expMonth < 1 || expMonth > 12) {
            showToast('Validade do cartão inválida. Use o formato MM/AA.', 'warning');
            document.getElementById('order-card-expiry')?.focus();
            return;
          }
          if (cardCvv.length < 3) {
            showToast('Código de segurança (CVV) do cartão incompleto.', 'warning');
            document.getElementById('order-card-cvv')?.focus();
            return;
          }
          if (cardHolderCpf.length !== 11) {
            showToast('Informe um CPF válido para o titular do cartão.', 'warning');
            document.getElementById('order-card-cpf')?.focus();
            return;
          }

          cardPayloadData = {
            cardNumber: cardNum,
            holderName: cardHolder,
            expMonth: expParts[0],
            expYear: expParts[1],
            cvv: cardCvv,
            holderCpf: cardHolderCpf,
            installments: installmentsVal
          };
        }

        const addressData = {
          delivery_type: selectedDelivery,
          cep: document.getElementById('order-cep')?.value || '',
          street: document.getElementById('order-street')?.value || '',
          number: document.getElementById('order-number')?.value || '',
          neighborhood: document.getElementById('order-neighborhood')?.value || '',
          city: document.getElementById('order-city')?.value || '',
          complement: document.getElementById('order-complement')?.value || ''
        };

        const subtotal = reservation ? Number(reservation.subtotal) || 0 : getCartSubtotal();
        const orderNumber = reservation ? reservation.order_number : generateOrderNumber();
        const itemsCopy = [...cart];

        btnSubmit.disabled = true;
        btnSubmit.innerHTML = `<span>${activePaymentMethod === 'credit_card' ? 'Processando com PagBank...' : 'Registrando seu pedido...'}</span>`;

        const client = (typeof getSupabaseClient === 'function' ? getSupabaseClient() : db) ||
                       (window.supabase && typeof window.supabase.createClient === 'function' && typeof SUPABASE_URL !== 'undefined' ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null);

        // 0a. Pré-pedido: as peças já estão reservadas; só confere se o link ainda vale
        if (reservation) {
          if (!client || !isSupabaseConfigured()) {
            showToast('Não foi possível conectar à loja para concluir a reserva. Tente novamente.', 'error');
            btnSubmit.disabled = false;
            renderCart();
            return;
          }
          const { data: resCheck } = await client.rpc('get_pre_order', { p_token: reservation.token });
          if (!resCheck || resCheck.state !== 'ativo') {
            showToast('Esta reserva expirou ou já foi concluída.', 'error', 8000);
            try { window.dispatchEvent(new CustomEvent('soleria-reservation-unavailable', { detail: resCheck || {} })); } catch (e) {}
            closeCart();
            return;
          }
        }

        // 0. Validação Relâmpago de Estoque em Tempo Real (Blindagem contra concorrência/overselling)
        if (client && isSupabaseConfigured() && !reservation) {
          btnSubmit.innerHTML = `<span>Verificando estoque...</span>`;
          const stockCheck = await validateCartStockRealtime(itemsCopy, client);
          if (!stockCheck.valid) {
            btnSubmit.disabled = false;
            btnSubmit.innerHTML = activePaymentMethod === 'credit_card'
              ? '<span>✦ Pagar com Cartão via PagBank</span>'
              : '<span>✦ Finalizar Pedido via WhatsApp</span>';

            const firstIssue = stockCheck.issues[0];
            showToast(firstIssue.message, 'warning');

            // Atualiza sacola removendo item esgotado ou ajustando quantidade
            syncCartWithRealtimeStock(stockCheck.stockMap);
            renderCart();
            return;
          }
          btnSubmit.innerHTML = `<span>${activePaymentMethod === 'credit_card' ? 'Processando com PagBank...' : 'Registrando seu pedido...'}</span>`;
        }

        // 1. Sincroniza ou cadastra automaticamente a cliente em customers
        let customerSyncResult = null;
        try {
          if (window.SoleriaCustomer && typeof window.SoleriaCustomer.syncFromCheckout === 'function') {
            const isManagerActive = (typeof isAdmin !== 'undefined' && isAdmin) || 
                                    (document.getElementById('catalog-admin-bar') && document.getElementById('catalog-admin-bar').style.display !== 'none');
            customerSyncResult = await window.SoleriaCustomer.syncFromCheckout({
              name: nameInput.value.trim(),
              cpf: rawCpf,
              phone: phoneField.value.trim(),
              address: addressData
            }, { autoLogin: !isManagerActive });
          }
        } catch (cErr) {
          console.warn('Aviso ao sincronizar cliente no checkout:', cErr);
        }

        // 2. Monta payload do pedido com suporte a cupons de desconto
        const discAmount = reservation
          ? (Number(reservation.discount_amount) || 0)
          : ((appliedCoupon && Number(appliedCoupon.discount_amount)) ? Number(appliedCoupon.discount_amount) : 0);
        const finalTotalOrder = reservation ? (Number(reservation.total_amount) || 0) : Math.max(0, subtotal - discAmount);
        const couponCode = (!reservation && appliedCoupon) ? appliedCoupon.code : null;

        let paymentStatus = activePaymentMethod === 'credit_card' ? 'pago' : 'recebido';
        let pagbankDetails = null;

        // Se for Cartão de Crédito e PagBank estiver ativo, processa cobrança no PagBank
        if (activePaymentMethod === 'credit_card' && isPagBankActive && window.SoleriaPagBank) {
          try {
            const payRes = await window.SoleriaPagBank.processOrderPayment({
              order: {
                order_number: orderNumber,
                customer_name: nameInput.value.trim(),
                customer_phone: phoneField.value.trim(),
                customer_cpf: rawCpf,
                total_amount: finalTotalOrder,
                items: itemsCopy
              },
              cardData: cardPayloadData,
              paymentMethod: 'CREDIT_CARD'
            });

            if (!payRes.success) {
              showToast(payRes.error || 'Cartão de crédito não autorizado pelo PagBank.', 'error');
              btnSubmit.disabled = false;
              btnSubmit.innerHTML = '<span>✦ Pagar com Cartão via PagBank</span>';
              return;
            }

            paymentStatus = 'pago';
            pagbankDetails = {
              brand: payRes.cardBrand || 'Cartão',
              last4: payRes.cardLast4 || '****',
              installments: cardPayloadData.installments
            };
          } catch (pErr) {
            console.error('Erro ao processar cartão PagBank:', pErr);
            showToast('Erro de comunicação com o PagBank. Tente novamente.', 'error');
            btnSubmit.disabled = false;
            btnSubmit.innerHTML = '<span>✦ Pagar com Cartão via PagBank</span>';
            return;
          }
        }

        const orderPayload = {
          order_number: orderNumber,
          customer_name: nameInput.value.trim(),
          customer_phone: phoneField.value.trim(),
          customer_cpf: rawCpf,
          delivery_type: selectedDelivery,
          customer_address: addressData,
          items: itemsCopy,
          subtotal: subtotal,
          discount_amount: discAmount,
          discount_code: couponCode,
          total_amount: finalTotalOrder,
          status: paymentStatus,
          payment_method: activePaymentMethod,
          payment_status: paymentStatus,
          pagbank_card: pagbankDetails,
          customer_notes: notesInput?.value.trim() || '',
          stock_deducted: false, // Atualizado para true automaticamente pela trigger do PostgreSQL ou confirmação admin
          created_at: new Date().toISOString()
        };

        let dbInsertSuccess = false;
        let stockExhaustedMsg = null;

        // Pré-pedido: conclui a reserva existente (o banco usa os próprios valores e não baixa o estoque de novo)
        if (reservation) {
          const { error: finErr } = await client.rpc('finalize_pre_order', {
            p_token: reservation.token,
            p_data: {
              customer_name: orderPayload.customer_name,
              customer_phone: orderPayload.customer_phone,
              customer_cpf: orderPayload.customer_cpf,
              delivery_type: orderPayload.delivery_type,
              customer_address: orderPayload.customer_address,
              customer_notes: orderPayload.customer_notes,
              payment_method: orderPayload.payment_method,
              paid: paymentStatus === 'pago',
              pagbank_card: orderPayload.pagbank_card || {}
            }
          });
          if (finErr) {
            console.error('Erro ao concluir pré-pedido:', finErr);
            showToast(finErr.message || 'Não foi possível concluir a reserva.', 'error', 9000);
            btnSubmit.disabled = false;
            renderCart();
            return;
          }
          orderPayload.stock_deducted = true;
          orderPayload.stock_reserved_in_db = true;
          orderPayload.sync_pending = false;
          saveOrderLocally(orderPayload);
          const finishedReservation = reservation;
          reservation = null;
          cart = cartBeforeReservation || [];
          cartBeforeReservation = null;
          selectedPaymentMethod = 'pix';
          saveCart();
          closeCart();
          showOrderSuccessModal(orderPayload, customerSyncResult);
          try { window.dispatchEvent(new CustomEvent('soleria-reservation-finalized', { detail: { order: orderPayload, reservation: finishedReservation } })); } catch (e) {}
          return;
        }

        try {
          if (client && isSupabaseConfigured()) {
            // Remove quaisquer campos internos que não são colunas do Supabase
            const dbPayload = { ...orderPayload };
            delete dbPayload.sync_pending;
            delete dbPayload.stock_reserved_in_db;

            let { data, error } = await client.from('orders').insert([dbPayload]).select();

            // Protocolo repetido (coluna UNIQUE): gera outro e tenta de novo, sem perder o pedido
            for (let attempt = 0; attempt < 3 && error && (error.code === '23505' || /duplicate key|order_number/i.test(error.message || '')); attempt++) {
              const newNumber = generateOrderNumber();
              orderPayload.order_number = newNumber;
              dbPayload.order_number = newNumber;
              ({ data, error } = await client.from('orders').insert([dbPayload]).select());
            }

            // Se o gatilho SQL recusou por falta de estoque atômico
            if (error && error.message && error.message.includes('ESTOQUE_INSUFICIENTE')) {
              stockExhaustedMsg = error.message.split('ESTOQUE_INSUFICIENTE:')[1]?.split('\n')[0]?.trim() || 'Estoque esgotado para um dos itens selecionados.';
              console.warn('Pedido recusado por falta de estoque no banco:', stockExhaustedMsg);
            } else if (error && (error.message?.includes('payment_status') || error.message?.includes('pagbank_card') || (error.message?.includes('column') && !/duplicate key/i.test(error.message)))) {
              // Fallback de compatibilidade caso as novas colunas ainda não tenham sido criadas no Supabase
              const fallbackPayload = { ...dbPayload };
              delete fallbackPayload.payment_status;
              delete fallbackPayload.pagbank_card;
              if (orderPayload.pagbank_card) {
                fallbackPayload.customer_notes = `${fallbackPayload.customer_notes || ''} [PagBank: ${orderPayload.pagbank_card.brand} final ${orderPayload.pagbank_card.last4} (${orderPayload.pagbank_card.installments}x)]`.trim();
              }
              const retry = await client.from('orders').insert([fallbackPayload]).select();
              if (retry.error) {
                if (retry.error.message && retry.error.message.includes('ESTOQUE_INSUFICIENTE')) {
                  stockExhaustedMsg = retry.error.message.split('ESTOQUE_INSUFICIENTE:')[1]?.split('\n')[0]?.trim() || 'Estoque esgotado para um dos itens selecionados.';
                } else {
                  console.error('Erro ao gravar pedido em orders (retry):', retry.error);
                }
              } else {
                dbInsertSuccess = true;
                if (retry.data && retry.data[0]) {
                  orderPayload.stock_deducted = retry.data[0].stock_deducted ?? false;
                  orderPayload.stock_reserved_in_db = retry.data[0].stock_deducted ?? false;
                }
              }
            } else if (!error) {
              dbInsertSuccess = true;
              if (data && data[0]) {
                orderPayload.stock_deducted = data[0].stock_deducted ?? false;
                orderPayload.stock_reserved_in_db = data[0].stock_deducted ?? false;
              }
            } else {
              console.error('Aviso ao gravar em orders (verifique as políticas RLS no Supabase):', error);
            }

            // Registra uso do cupom no Supabase se houver
            if (couponCode && dbInsertSuccess) {
              client.rpc('record_coupon_usage', { p_code: couponCode }).catch(() => {});
            }
          }
        } catch (err) {
          console.error('Erro ao registrar no Supabase:', err);
        }

        // Se o banco abortou a transação por falta de estoque atômico:
        if (stockExhaustedMsg) {
          btnSubmit.disabled = false;
          btnSubmit.innerHTML = activePaymentMethod === 'credit_card'
            ? '<span>✦ Pagar com Cartão via PagBank</span>'
            : '<span>✦ Finalizar Pedido via WhatsApp</span>';

          showToast(`⚠️ ${stockExhaustedMsg}`, 'warning');

          if (client) {
            const recheck = await validateCartStockRealtime(cart, client);
            syncCartWithRealtimeStock(recheck.stockMap);
            renderCart();
          }
          return;
        }

        orderPayload.sync_pending = !dbInsertSuccess;
        // Banco conectado mas a gravação falhou: avisa para a cliente enviar pelo WhatsApp
        // (antes a tela dizia "Pedido Registrado" e a loja nunca recebia o pedido no painel)
        if (!dbInsertSuccess && client && isSupabaseConfigured()) {
          showToast('Não conseguimos registrar o pedido no sistema. Envie o pedido pelo botão do WhatsApp para garantir seu atendimento.', 'error', 9000);
        }
        // Salva cópia de segurança em LocalStorage
        saveOrderLocally(orderPayload);
        cart = [];
        appliedCoupon = null; // Reseta cupom para próximas compras
        selectedPaymentMethod = 'pix'; // Reseta para próximas
        saveCart();
        closeCart();
        showOrderSuccessModal(orderPayload, customerSyncResult);

        // Notifica qualquer tela de catálogo aberta para atualizar estoque visual
        try {
          window.dispatchEvent(new CustomEvent('soleria-stock-updated', { detail: { order: orderPayload } }));
        } catch (e) {}
      });
    }
  }

  /**
   * Abate peças do estoque dos produtos no Supabase
   */
  async function deductStockFromProducts(items, client) {
    if (!Array.isArray(items) || items.length === 0 || !client) return false;
    let anySuccess = false;
    for (const item of items) {
      if (!item.id) continue;
      const qtyToDeduct = Number(item.quantity) || 1;
      try {
        const { data: prod, error } = await client
          .from('products')
          .select('id, stock, sizes')
          .eq('id', item.id)
          .single();

        if (error || !prod) continue;

        let newStock = Number(prod.stock) || 0;
        let newSizes = parseItemSizes(prod.sizes);

        if (item.size && newSizes && typeof newSizes === 'object') {
          const curAroQty = Number(newSizes[item.size]) || 0;
          newSizes[item.size] = Math.max(0, curAroQty - qtyToDeduct);
          newStock = Object.values(newSizes).reduce((acc, q) => acc + (Number(q) || 0), 0);
          const { error: updErr } = await client
            .from('products')
            .update({ sizes: newSizes, stock: newStock })
            .eq('id', item.id);
          if (!updErr) anySuccess = true;
        } else {
          newStock = Math.max(0, newStock - qtyToDeduct);
          const { error: updErr } = await client
            .from('products')
            .update({ stock: newStock })
            .eq('id', item.id);
          if (!updErr) anySuccess = true;
        }
      } catch (e) {
        console.warn('Erro ao abater produto:', item.id, e);
      }
    }
    return anySuccess;
  }

  function saveOrderLocally(order) {
    try {
      const existing = JSON.parse(localStorage.getItem('soleria_local_orders') || '[]');
      const filtered = existing.filter(o => o.order_number !== order.order_number);
      filtered.unshift(order);
      localStorage.setItem('soleria_local_orders', JSON.stringify(filtered));
    } catch (e) {}
  }

  /**
   * Exibe o modal elegante de confirmação de pedido com protocolo
   */
  function showOrderSuccessModal(order, customerSync = null) {
    let modal = document.getElementById('order-success-modal-overlay');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'order-success-modal-overlay';
      modal.className = 'modal-overlay';
      modal.innerHTML = `
        <div class="modal-window" style="max-width: 520px;">
          <button class="modal-close-btn" id="btn-close-order-success" aria-label="Fechar">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
          <div class="order-success-modal" id="order-success-content"></div>
        </div>
      `;
      document.body.appendChild(modal);

      modal.querySelector('#btn-close-order-success').addEventListener('click', () => {
        modal.classList.remove('active');
        document.body.style.overflow = '';
      });
    }

    const itemsSummary = order.items.map(i => {
      const aroStr = i.size ? ` (Aro ${i.size})` : '';
      return `• ${i.quantity}x ${i.name}${aroStr} — ${formatMoney(i.price * i.quantity)}`;
    }).join('\n');

    const discountSummary = order.discount_amount > 0 
      ? `\n*Desconto (${order.discount_code}):* -${formatMoney(order.discount_amount)}` 
      : '';

    const isCreditCard = order.payment_method === 'credit_card';
    const isWhatsApp = order.payment_method === 'whatsapp';

    const tenantCfg = (typeof window !== 'undefined' && window.TENANT_CONFIG) || {};
    const tenantPhone = tenantCfg.whatsapp_number || (typeof window !== 'undefined' && window.TENANT_WHATSAPP) || '5516997990729';
    const tenantAttendant = tenantCfg.attendant_name || 'Carla';
    const tenantPixKey = tenantCfg.pix_key || 'carlamotasemijoias@gmail.com';
    const tenantPixName = tenantCfg.pix_name || tenantCfg.client_name || 'SOLERIA JOIAS';
    const tenantPixCity = tenantCfg.pix_city || 'FRANCA';

    const whatsappText = `Olá, ${tenantAttendant}! Acabei de fazer o pedido *${order.order_number}* no catálogo:\n\n` +
      `*Cliente:* ${order.customer_name}\n` +
      `*Peças:*\n${itemsSummary}\n` +
      `${discountSummary}` +
      `*Total:* ${formatMoney(order.total_amount)}\n` +
      `*Forma de Pagamento:* ${isCreditCard ? 'Cartão de Crédito (PagBank)' : (isWhatsApp ? 'A combinar via WhatsApp (PIX ou Cartão)' : 'PIX Instantâneo')}\n` +
      `*Tipo:* ${order.delivery_type === 'retirada' ? 'Retirada Exclusiva' : 'Entrega em Domicílio'}\n\n` +
      (isCreditCard
        ? `Meu pagamento já foi aprovado no cartão via PagBank! Gostaria de acompanhar a preparação e envio das minhas peças.`
        : `Gostaria de confirmar o pedido e combinar o pagamento e envio das peças.`);

    const phone = tenantPhone;
    const waUrl = `https://wa.me/${phone}?text=${encodeURIComponent(whatsappText)}`;

    // Geração do Código PIX Copia e Cola Oficial Bacen e QR Code (se método for PIX)
    const pixPayload = generatePixPayload({
      key: tenantPixKey,
      name: tenantPixName,
      city: tenantPixCity,
      amount: order.total_amount,
      txid: '***'
    });

    const qrCodeUrl = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&margin=6&data=${encodeURIComponent(pixPayload)}`;

    const newAccountHtml = (customerSync && customerSync.isNew) ? `
      <div style="background: #FDF9F5; border: 1.5px dashed var(--gold-primary); border-radius: var(--radius-sm); padding: 0.85rem 1rem; margin: 1rem 0; text-align: left;">
        <span style="font-size: 0.72rem; text-transform: uppercase; color: var(--brand-terracotta); font-weight: 700; display: block; margin-bottom: 0.2rem;">
          ✨ Conta Criada com Sucesso!
        </span>
        <span style="font-size: 0.82rem; color: var(--text-primary); line-height: 1.4; display: block;">
          Seus pedidos e acervo agora estão vinculados ao seu CPF. Sua senha temporária é <strong>${customerSync.initialPassword}</strong> (4 primeiros dígitos do seu CPF).
        </span>
        <span style="font-size: 0.74rem; color: var(--text-muted); display: block; margin-top: 0.25rem;">
          Você já está conectada e pode alterar sua senha na aba <strong>Minha Conta</strong> a qualquer momento.
        </span>
      </div>
    ` : '';

    const paymentBoxHtml = isCreditCard ? `
      <!-- Módulo de Pagamento Aprovado no Cartão de Crédito via PagBank -->
      <div style="background: #F0FDF4; border: 1.5px solid #86EFAC; border-radius: var(--radius-md); padding: 1.25rem 1.15rem; margin: 1.1rem 0; text-align: center;">
        <div style="width: 48px; height: 48px; border-radius: 50%; background: #DCFCE7; color: #16A34A; display: inline-flex; align-items: center; justify-content: center; font-size: 1.6rem; margin: 0 auto 0.5rem auto;">
          ✓
        </div>
        <div style="font-family: var(--font-serif); font-size: 1.2rem; font-weight: 700; color: #166534; margin-bottom: 0.25rem;">
          Pagamento Aprovado com Sucesso!
        </div>
        <p style="font-size: 0.84rem; color: #15803D; margin-bottom: 0.85rem;">
          Cobrança aprovada via <strong>PagBank</strong> em <strong>${order.pagbank_card?.installments || 1}x de ${formatMoney(order.total_amount / (order.pagbank_card?.installments || 1))}</strong>.
        </p>

        <div style="background: #FFFFFF; border: 1px solid #BBF7D0; border-radius: 8px; padding: 0.65rem 0.95rem; display: inline-block; font-size: 0.78rem; color: var(--text-primary);">
          <span>💳 Cartão <strong>${order.pagbank_card?.brand || 'Crédito'}</strong> final <strong>•••• ${order.pagbank_card?.last4 || ''}</strong></span>
        </div>

        <div style="font-size: 0.73rem; color: var(--text-muted); margin-top: 0.85rem; line-height: 1.4;">
          ✦ Seu pedido já entrou em preparação na nossa oficina de joias.<br>
          Notificaremos você pelo WhatsApp assim que as peças forem embaladas.
        </div>
      </div>
    ` : `
      <!-- Módulo de Pagamento Instantâneo via PIX (Etapa 5.1) -->
      <div class="pix-payment-box" style="background: #FCFAF8; border: 1.5px solid #E8DFD8; border-radius: var(--radius-md); padding: 1.15rem; margin: 1.1rem 0; text-align: center;">
        <div style="display: flex; align-items: center; justify-content: center; gap: 0.5rem; margin-bottom: 0.5rem;">
          <span style="font-size: 1.1rem;">💠</span>
          <span style="font-family: var(--font-serif); font-size: 1.05rem; font-weight: 700; color: var(--text-primary); letter-spacing: 0.03em;">
            Pague com PIX Instantâneo
          </span>
        </div>

        <div style="font-size: 0.82rem; color: var(--text-secondary); margin-bottom: 0.85rem;">
          Valor a pagar: <strong style="font-size: 1.15rem; color: var(--brand-terracotta);">${formatMoney(order.total_amount)}</strong>
          ${order.discount_amount > 0 ? `<div style="font-size: 0.72rem; color: #059669; font-weight: 600;">(Desconto de ${formatMoney(order.discount_amount)} aplicado pelo cupom ${order.discount_code})</div>` : ''}
        </div>

        <!-- QR Code -->
        <div style="display: inline-block; background: #ffffff; padding: 10px; border-radius: 10px; box-shadow: 0 4px 14px rgba(0,0,0,0.06); margin-bottom: 0.85rem;">
          <img src="${qrCodeUrl}" alt="QR Code PIX Soléria" style="width: 170px; height: 170px; display: block;" onerror="this.style.display='none'">
        </div>

        <div style="text-align: left; margin-top: 0.4rem;">
          <label style="font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted); font-weight: 700; display: block; margin-bottom: 0.3rem;">
            Código PIX Copia e Cola
          </label>
          <div style="display: flex; gap: 0.35rem; width: 100%; align-items: stretch;">
            <input type="text" id="pix-copia-cola-input" readonly value="${pixPayload}" style="flex: 1; min-width: 0; font-family: monospace; font-size: 0.72rem; background: #fff; border: 1px solid #dcd3cb; padding: 0.55rem 0.6rem; border-radius: 6px; color: #444; box-sizing: border-box;">
            <button type="button" id="btn-copy-pix" class="btn-copy-pix-styled">
              Copiar PIX
            </button>
          </div>
          <div id="pix-copy-feedback" style="font-size: 0.72rem; color: #059669; font-weight: 600; display: none; margin-top: 0.35rem;">
            ✓ Código PIX copiado com sucesso! Abra o app do seu banco e escolha PIX Copia e Cola.
          </div>
        </div>

        <div style="font-size: 0.73rem; color: var(--text-muted); margin-top: 0.75rem; line-height: 1.4;">
          ✦ Chave PIX: <strong>${tenantPixKey}</strong> (${tenantPixName})<br>
          Após o pagamento, envie o comprovante no WhatsApp abaixo para priorizarmos seu envio.
        </div>
      </div>
    `;

    const content = modal.querySelector('#order-success-content');
    content.innerHTML = `
      <div class="order-success-icon">✓</div>
      <h2 style="font-family: var(--font-serif); font-size: 1.45rem; margin-bottom: 0.35rem; color: var(--text-primary);">
        ${isCreditCard ? 'Pedido Confirmado & Pago!' : (order.sync_pending ? 'Falta só enviar pelo WhatsApp' : 'Pedido Registrado com Sucesso!')}
      </h2>
      <p style="font-size: 0.84rem; color: var(--text-secondary); max-width: 400px; margin: 0 auto;">
        Olá, <strong>${escapeHtml(order.customer_name)}</strong>. ${order.sync_pending
          ? 'Houve uma instabilidade ao registrar no sistema. Toque no botão do WhatsApp abaixo para enviar seu pedido diretamente para nós.'
          : 'Guarde o protocolo para rastrear a confecção e envio das suas peças.'}
      </p>

      <div class="order-number-banner" style="margin: 0.85rem 0;">
        <span style="font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.08em; color: var(--text-muted); font-weight: 700;">
          Número do Seu Pedido (Protocolo de Rastreio)
        </span>
        <span class="order-number-val">${order.order_number}</span>
        <button type="button" class="btn-secondary-action" id="btn-copy-protocol" style="font-size: 0.75rem; padding: 0.3rem 0.7rem;">
          Copiar Protocolo
        </button>
      </div>

      ${newAccountHtml}
      ${paymentBoxHtml}

      <a href="${waUrl}" target="_blank" rel="noopener noreferrer" class="btn-whatsapp-order">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
          <path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2m.01 1.67c2.2 0 4.26.86 5.82 2.42a8.23 8.23 0 0 1 2.41 5.83c0 4.54-3.7 8.24-8.24 8.24-1.48 0-2.93-.4-4.2-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.19 8.19 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.24-8.24m4.52 11.63c-.25-.13-1.47-.72-1.7-.81-.23-.08-.39-.13-.56.13-.17.25-.64.81-.79.97-.14.17-.29.19-.54.06-.25-.13-1.06-.39-2.02-1.25-.75-.67-1.26-1.5-1.4-1.75-.15-.25-.02-.39.11-.51.11-.11.25-.29.38-.44.12-.14.17-.25.25-.42.08-.17.04-.31-.02-.44-.06-.13-.56-1.34-.76-1.84-.2-.48-.4-.42-.56-.43h-.47c-.17 0-.44.06-.67.31-.23.25-.88.86-.88 2.1 0 1.24.9 2.44 1.03 2.61.13.17 1.78 2.71 4.3 3.8 2.53 1.09 2.53.73 2.99.69.45-.05 1.47-.6 1.68-1.18.21-.59.21-1.09.15-1.19-.06-.1-.23-.17-.48-.29z"/>
        </svg>
        ${isCreditCard ? `Falar com ${tenantAttendant} no WhatsApp` : 'Enviar Pedido / Comprovante no WhatsApp'}
      </a>

      <a href="rastreio.html?pedido=${order.order_number}" class="btn-secondary" style="width: 100%; display: block; text-align: center; text-decoration: none; font-size: 0.82rem; padding: 0.65rem; margin-top: 0.6rem;">
        Acompanhar Status deste Pedido &rarr;
      </a>
    `;

    const btnCopy = content.querySelector('#btn-copy-protocol');
    if (btnCopy) {
      btnCopy.addEventListener('click', () => {
        navigator.clipboard.writeText(order.order_number).then(() => {
          btnCopy.textContent = 'Copiado!';
          setTimeout(() => { btnCopy.textContent = 'Copiar Protocolo'; }, 2000);
        });
      });
    }

    const btnCopyPix = content.querySelector('#btn-copy-pix');
    const pixFeedback = content.querySelector('#pix-copy-feedback');
    if (btnCopyPix) {
      btnCopyPix.addEventListener('click', () => {
        navigator.clipboard.writeText(pixPayload).then(() => {
          btnCopyPix.textContent = 'Copiado!';
          if (pixFeedback) pixFeedback.style.display = 'block';
          setTimeout(() => {
            btnCopyPix.textContent = 'Copiar PIX';
          }, 3000);
        }).catch(() => {
          const inputPix = content.querySelector('#pix-copia-cola-input');
          if (inputPix) {
            inputPix.select();
            document.execCommand('copy');
            btnCopyPix.textContent = 'Copiado!';
            if (pixFeedback) pixFeedback.style.display = 'block';
            setTimeout(() => { btnCopyPix.textContent = 'Copiar PIX'; }, 3000);
          }
        });
      });
    }

    modal.classList.add('active');
    document.body.style.overflow = 'hidden';
  }

  // Inicialização no DOM
  document.addEventListener('DOMContentLoaded', () => {
    updateHeaderBadge();

    // Eventos de abertura do carrinho
    document.querySelectorAll('.header-cart-btn, #btn-open-cart').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        renderCart();
        openCart();
      });
    });

    // Eventos de fechamento
    const btnClose = document.getElementById('cart-drawer-close');
    if (btnClose) btnClose.addEventListener('click', closeCart);

    const overlay = document.getElementById('cart-drawer-overlay');
    if (overlay) {
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closeCart();
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const ov = document.getElementById('cart-drawer-overlay');
        if (ov && ov.classList.contains('active')) closeCart();
      }
    });
  });

  /**
   * Exibe o modal dedicado para pagamento via PIX de qualquer pedido (área do cliente e rastreio)
   */
  function openPixPaymentModal(order) {
    if (!order) return;
    let modal = document.getElementById('pix-payment-modal-overlay');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'pix-payment-modal-overlay';
      modal.className = 'modal-overlay';
      modal.innerHTML = `
        <div class="modal-window pix-modal-window" style="position: relative;">
          <button class="modal-close-btn" id="btn-close-pix-modal" aria-label="Fechar">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
          <div id="pix-payment-modal-content"></div>
        </div>
      `;
      document.body.appendChild(modal);

      modal.querySelector('#btn-close-pix-modal').addEventListener('click', () => {
        modal.classList.remove('active');
        document.body.style.overflow = '';
      });

      modal.addEventListener('click', (e) => {
        if (e.target === modal) {
          modal.classList.remove('active');
          document.body.style.overflow = '';
        }
      });
    }

    const totalAmount = Number(order.total_amount) || 0;
    const orderNum = order.order_number || 'SOL-PEDIDO';
    const customerName = order.customer_name || 'Cliente Soléria';

    const tenantCfg = (typeof window !== 'undefined' && window.TENANT_CONFIG) || {};
    const tenantPhone = tenantCfg.whatsapp_number || (typeof window !== 'undefined' && window.TENANT_WHATSAPP) || '5516997990729';
    const tenantAttendant = tenantCfg.attendant_name || 'Carla';
    const tenantPixKey = tenantCfg.pix_key || 'carlamotasemijoias@gmail.com';
    const tenantPixName = tenantCfg.pix_name || tenantCfg.client_name || 'SOLERIA JOIAS';
    const tenantPixCity = tenantCfg.pix_city || 'FRANCA';

    // Geração do Código PIX Copia e Cola Oficial Bacen
    const pixPayload = generatePixPayload({
      key: tenantPixKey,
      name: tenantPixName,
      city: tenantPixCity,
      amount: totalAmount,
      txid: '***'
    });

    const qrCodeUrl = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=6&data=${encodeURIComponent(pixPayload)}`;

    const waMsg = `Olá, ${tenantAttendant}! Segue o comprovante de pagamento do pedido *${orderNum}* no valor de ${formatMoney(totalAmount)}.`;
    const waUrl = `https://wa.me/${tenantPhone}?text=${encodeURIComponent(waMsg)}`;

    const content = modal.querySelector('#pix-payment-modal-content');
    content.innerHTML = `
      <div style="text-align: center; box-sizing: border-box; width: 100%;">
        <div style="width: 40px; height: 40px; border-radius: 50%; background: #DCFCE7; color: #16A34A; display: inline-flex; align-items: center; justify-content: center; font-size: 1.3rem; margin-bottom: 0.4rem;">
          ✓
        </div>
        <h3 style="font-family: var(--font-serif); font-size: 1.25rem; color: var(--text-primary); margin-bottom: 0.15rem; line-height: 1.2;">
          Pague com PIX Instantâneo
        </h3>
        <p style="font-size: 0.78rem; color: var(--text-secondary); margin-bottom: 0.65rem;">
          Pedido <strong>${escapeHtml(orderNum)}</strong> • ${escapeHtml(customerName)}
        </p>

        <!-- Faixa de Valor a Pagar Compacta -->
        <div style="background: #FAF8F5; border: 1.5px dashed var(--gold-primary); border-radius: var(--radius-sm); padding: 0.5rem 0.85rem; margin-bottom: 0.85rem; display: flex; align-items: center; justify-content: space-between;">
          <span style="font-size: 0.72rem; text-transform: uppercase; color: var(--text-muted); font-weight: 700;">Valor a Pagar:</span>
          <span style="font-size: 1.25rem; font-weight: 700; color: var(--brand-terracotta);">${formatMoney(totalAmount)}</span>
        </div>

        <!-- Módulo PIX Copia e Cola (Destaque Principal para Celular) -->
        <div style="text-align: left; background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 10px; padding: 0.75rem; margin-bottom: 0.85rem; box-sizing: border-box;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.35rem;">
            <label style="font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em; color: #1E293B; font-weight: 700; display: block;">
              📱 PIX Copia e Cola (Celular)
            </label>
          </div>
          <div style="display: flex; gap: 0.35rem; align-items: stretch; width: 100%;">
            <input type="text" id="pix-direct-input" readonly value="${pixPayload}" style="flex: 1; min-width: 0; font-family: monospace; font-size: 0.74rem; background: #fff; border: 1px solid #CBD5E1; padding: 0.55rem 0.6rem; border-radius: 6px; color: #334155; box-sizing: border-box;">
            <button type="button" id="btn-copy-pix-direct" class="btn-copy-pix-styled">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
              <span>Copiar PIX</span>
            </button>
          </div>
          <div id="pix-direct-feedback" style="font-size: 0.72rem; color: #16A34A; font-weight: 600; display: none; margin-top: 0.4rem; line-height: 1.3;">
            ✓ Código PIX copiado com sucesso! Abra o app do seu banco e cole na opção PIX Copia e Cola.
          </div>
        </div>

        <!-- QR Code Compacto -->
        <div style="display: inline-block; background: #ffffff; padding: 8px; border: 1px solid #E2E8F0; border-radius: 10px; box-shadow: 0 2px 10px rgba(0,0,0,0.05); margin-bottom: 0.4rem;">
          <img src="${qrCodeUrl}" alt="QR Code PIX Soléria" style="width: 145px; height: 145px; display: block;" onerror="this.alt='Erro ao carregar QR Code'">
        </div>
        <div style="font-size: 0.7rem; color: var(--text-muted); margin-bottom: 0.75rem;">
          Aponte a câmera de outro celular para escanear
        </div>

        <div style="font-size: 0.74rem; color: var(--text-secondary); margin-bottom: 0.85rem; line-height: 1.35;">
          ✦ Chave PIX: <strong>${tenantPixKey}</strong> (${tenantPixName})<br>
          Após o pagamento, envie o comprovante no WhatsApp abaixo para priorizarmos o envio das suas peças.
        </div>

        <!-- Botões de Ação -->
        <div style="display: flex; flex-direction: column; gap: 0.45rem;">
          <a href="${waUrl}" target="_blank" rel="noopener noreferrer" class="btn-whatsapp-order" style="height: 42px; margin: 0; font-size: 0.84rem; justify-content: center; width: 100%;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2m.01 1.67c2.2 0 4.26.86 5.82 2.42a8.23 8.23 0 0 1 2.41 5.83c0 4.54-3.7 8.24-8.24 8.24-1.48 0-2.93-.4-4.2-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.19 8.19 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.24-8.24m4.52 11.63c-.25-.13-1.47-.72-1.7-.81-.23-.08-.39-.13-.56.13-.17.25-.64.81-.79.97-.14.17-.29.19-.54.06-.25-.13-1.06-.39-2.02-1.25-.75-.67-1.26-1.5-1.4-1.75-.15-.25-.02-.39.11-.51.11-.11.25-.29.38-.44.12-.14.17-.25.25-.42.08-.17.04-.31-.02-.44-.06-.13-.56-1.34-.76-1.84-.2-.48-.4-.42-.56-.43h-.47c-.17 0-.44.06-.67.31-.23.25-.88.86-.88 2.1 0 1.24.9 2.44 1.03 2.61.13.17 1.78 2.71 4.3 3.8 2.53 1.09 2.53.73 2.99.69.45-.05 1.47-.6 1.68-1.18.21-.59.21-1.09.15-1.19-.06-.1-.23-.17-.48-.29z"/>
            </svg>
            Enviar Comprovante no WhatsApp
          </a>

          <button type="button" class="btn-secondary-action" id="btn-close-pix-action" style="height: 38px; justify-content: center; font-size: 0.8rem; margin: 0; width: 100%;">
            Fechar Janela
          </button>
        </div>
      </div>
    `;

    const btnCopy = content.querySelector('#btn-copy-pix-direct');
    const feedback = content.querySelector('#pix-direct-feedback');
    if (btnCopy) {
      btnCopy.addEventListener('click', () => {
        navigator.clipboard.writeText(pixPayload).then(() => {
          btnCopy.textContent = 'Copiado!';
          if (feedback) feedback.style.display = 'block';
          setTimeout(() => {
            btnCopy.textContent = 'Copiar PIX';
          }, 3000);
        }).catch(() => {
          const input = content.querySelector('#pix-direct-input');
          if (input) {
            input.select();
            document.execCommand('copy');
            btnCopy.textContent = 'Copiado!';
            if (feedback) feedback.style.display = 'block';
            setTimeout(() => { btnCopy.textContent = 'Copiar PIX'; }, 3000);
          }
        });
      });
    }

    const btnCloseBottom = content.querySelector('#btn-close-pix-action');
    if (btnCloseBottom) {
      btnCloseBottom.addEventListener('click', () => {
        modal.classList.remove('active');
        document.body.style.overflow = '';
      });
    }

    modal.classList.add('active');
    document.body.style.overflow = 'hidden';
  }

  // Interface global
  /**
   * Abre o checkout de um pré-pedido (usado por finalizar.html)
   * res: { token, order_number, items, subtotal, discount_amount, total_amount, customer_name, customer_phone }
   */
  function startReservation(res) {
    if (!res || !res.token || !Array.isArray(res.items)) return;
    if (!reservation) cartBeforeReservation = cart.slice();
    reservation = res;
    appliedCoupon = null;
    cart = res.items.map(it => ({
      id: it.id,
      name: it.name,
      sku: it.sku || '',
      image: it.image || '',
      size: it.size || null,
      quantity: Math.max(1, Number(it.quantity) || 1),
      price: Number(it.price) || 0
    }));
    isCheckoutStep = true;
    renderCart();
    openCart();
    // Pré-preenche nome e WhatsApp informados no painel (sem sobrescrever o que a cliente já digitou)
    const nameEl = document.getElementById('order-customer-name');
    const phoneEl = document.getElementById('order-customer-phone');
    if (nameEl && !nameEl.value && res.customer_name) nameEl.value = res.customer_name;
    if (phoneEl && !phoneEl.value && res.customer_phone) phoneEl.value = res.customer_phone;
  }

  window.SoleriaCart = {
    startReservation: startReservation,
    add: addToCart,
    remove: removeFromCart,
    updateQty: updateQuantity,
    open: openCart,
    close: closeCart,
    render: renderCart,
    count: () => cart.reduce((acc, i) => acc + i.quantity, 0),
    items: () => cart
  };

  window.openPixPaymentModal = openPixPaymentModal;
  window.generatePixPayload = generatePixPayload;
})();
