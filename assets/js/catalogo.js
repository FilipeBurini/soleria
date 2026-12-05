/**
 * SOLÉRIA — HAUTE JOAILLERIE & ACCESSOIRES
 * Catálogo Público: Consulta produtos ativos, filtragem e modal de detalhes
 */

document.addEventListener('DOMContentLoaded', () => {
  // Configura ano no rodapé
  const yearElem = document.getElementById('current-year');
  if (yearElem) yearElem.textContent = new Date().getFullYear();

  // Estado da aplicação
  let allProducts = [];
  let currentCategory = 'todas';
  let searchTerm = '';
  const PAGE_SIZE = 20; // peças por página na vitrine
  let currentPage = 1;
  let isAdmin = false;

  // Elementos DOM
  const grid = document.getElementById('product-grid');
  const spinner = document.getElementById('loading-spinner');
  const emptyState = document.getElementById('empty-state');
  const categoryFiltersContainer = document.getElementById('category-filters');
  const searchInput = document.getElementById('catalog-search');
  const resetFilterBtn = document.getElementById('btn-reset-filter');
  const catalogAdminBar = document.getElementById('catalog-admin-bar');

  // Mensagem personalizada quando a loja (tenant) ainda não tem peças cadastradas
  let emptyStoreMessage = null;

  /**
   * Escapa texto vindo do banco antes de inserir em HTML (evita XSS e layout quebrado por aspas/<>)
   */
  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Aceita apenas URLs http(s), relativas ou data:image para usar em src de imagens
   */
  function safeUrl(url) {
    const u = String(url || '').trim();
    if (/^(https?:)?\/\//i.test(u) || /^data:image\//i.test(u) || /^[\w./-]+$/.test(u)) return u;
    return '';
  }

  /**
   * Sanitiza a descrição em rich text (negrito, itálico, listas, subtítulos) mantendo só tags seguras
   */
  function sanitizeRichHtml(html) {
    const allowed = new Set(['P', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'UL', 'OL', 'LI', 'H2', 'H3', 'H4', 'SPAN', 'DIV', 'BLOCKQUOTE']);
    const tpl = document.createElement('template');
    tpl.innerHTML = String(html);
    const walk = (node) => {
      Array.from(node.childNodes).forEach(child => {
        if (child.nodeType === 1) {
          if (!allowed.has(child.tagName)) {
            // Remove tags perigosas (script, iframe, img com onerror...) preservando o texto
            if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED'].includes(child.tagName)) {
              child.remove();
              return;
            }
            const text = document.createTextNode(child.textContent || '');
            child.replaceWith(text);
            return;
          }
          Array.from(child.attributes).forEach(attr => child.removeAttribute(attr.name));
          walk(child);
        } else if (child.nodeType !== 3) {
          child.remove();
        }
      });
    };
    walk(tpl.content);
    return tpl.innerHTML;
  }

  // Checa se o usuário atual é um gestor autenticado no Supabase
  async function checkAdminSession() {
    try {
      // Aguarda o tenant (White-Label) para consultar a sessão no banco correto da loja
      if (window.TENANT_PROMISE) {
        try { await window.TENANT_PROMISE; } catch (e) {}
      }
      const client = (typeof getSupabaseClient === 'function' ? getSupabaseClient() : null);
      if (client && isSupabaseConfigured()) {
        const { data: { session } } = await client.auth.getSession();
        if (session && session.user) {
          isAdmin = true;
          if (catalogAdminBar) catalogAdminBar.style.display = 'block';
        }
      }
    } catch (e) {
      console.log('Sessão pública (cliente)');
    }
  }
  checkAdminSession();

  // Modal DOM
  const modal = document.getElementById('product-modal');
  const modalCloseBtn = document.getElementById('modal-close-btn');
  const modalMainImg = document.getElementById('modal-main-img');
  const modalMainImageWrap = document.getElementById('modal-main-image-wrap');
  const modalThumbnails = document.getElementById('modal-thumbnails');
  const modalTitle = document.getElementById('modal-title');
  const modalCategory = document.getElementById('modal-category');
  const modalPrice = document.getElementById('modal-price');
  const modalDesc = document.getElementById('modal-description');
  const modalWhatsappBtn = document.getElementById('modal-whatsapp-btn');
  const modalSizesWrapper = document.getElementById('modal-sizes-wrapper');
  const modalSizesList = document.getElementById('modal-sizes-list');

  // Lightbox DOM (Foto Ampliada)
  const lightboxModal = document.getElementById('image-lightbox-modal');
  const lightboxImg = document.getElementById('lightbox-img');
  const lightboxCloseBtn = document.getElementById('lightbox-close-btn');
  const lightboxCloseBottom = document.getElementById('lightbox-btn-close-bottom');
  const lightboxCounter = document.getElementById('lightbox-counter');
  const lightboxPrevBtn = document.getElementById('lightbox-prev');
  const lightboxNextBtn = document.getElementById('lightbox-next');
  const lightboxThumbnails = document.getElementById('lightbox-thumbnails');
  const lightboxImgWrapper = document.getElementById('lightbox-img-wrapper');

  // Estado da galeria do produto em exibição
  let currentProductGallery = [];
  let currentGalleryIndex = 0;

  // Dados de demonstração caso o banco ainda esteja vazio ou em configuração
  const DEMO_PRODUCTS = [
    {
      id: 'demo-1',
      name: 'Anel Éclat Solitaire Ouro 18k',
      category: 'Anéis',
      description: 'Uma celebração à pureza geométrica. Cravejado com zircônia cúbica lapidação brilhante de 2 quilates em aro maciço banhado a ouro 18k com acabamento polido espelhado.',
      sale_price: 680.00,
      sizes: { "14": 2, "16": 3, "18": 1 },
      images: [
        'https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=800&q=80',
        'https://images.unsplash.com/photo-1603561591411-07134e71a2a9?auto=format&fit=crop&w=800&q=80'
      ],
      stock: 5,
      status: 'ativo'
    },
    {
      id: 'demo-2',
      name: 'Colar Riviera Luminance',
      category: 'Colares',
      description: 'Design fluido e atemporal. Fio contínuo com pedras selecionadas individualmente, fecho gaveta com trava de segurança oculta e banho hipoalergênico.',
      sale_price: 1240.00,
      images: [
        'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?auto=format&fit=crop&w=800&q=80',
        'https://images.unsplash.com/photo-1515562141207-7a88fb7ce338?auto=format&fit=crop&w=800&q=80'
      ],
      stock: 5,
      status: 'ativo'
    },
    {
      id: 'demo-3',
      name: 'Brincos Cascata de Pérolas Barrocas',
      category: 'Brincos',
      description: 'Pérolas barrocas cultivadas de água doce, unidas por elos minimalistas banhados a Ouro 18k com acabamento polido. Peça leve de caimento gracioso.',
      sale_price: 490.00,
      images: [
        'https://images.unsplash.com/photo-1535632066927-ab7c9ab60908?auto=format&fit=crop&w=800&q=80'
      ],
      stock: 5,
      status: 'ativo'
    },
    {
      id: 'demo-4',
      name: 'Bracelete Tresse Royale',
      category: 'Pulseiras',
      description: 'Estrutura rígida articulada com trabalho texturizado feito à mão em técnica de corda nobre. Elegância imponente para ocasiões exclusivas.',
      sale_price: 890.00,
      images: [
        'https://images.unsplash.com/photo-1611591475152-478311396009?auto=format&fit=crop&w=800&q=80'
      ],
      stock: 5,
      status: 'ativo'
    }
  ];

  /**
   * Trata o campo de imagens (suporta Array nativo, JSON string ou URL avulsa)
   */
  function parseImages(imgField) {
    if (!imgField) return ['https://images.unsplash.com/photo-1515562141207-7a88fb7ce338?auto=format&fit=crop&w=800&q=80'];
    if (Array.isArray(imgField)) return imgField.filter(Boolean);
    if (typeof imgField === 'string') {
      try {
        const parsed = JSON.parse(imgField);
        if (Array.isArray(parsed)) return parsed.filter(Boolean);
      } catch (e) {
        // Se for string separada por quebra de linha ou vírgula
        const list = imgField.split(/[\n,]/).map(s => s.trim()).filter(Boolean);
        if (list.length > 0) return list;
        return [imgField.trim()];
      }
    }
    return ['https://images.unsplash.com/photo-1515562141207-7a88fb7ce338?auto=format&fit=crop&w=800&q=80'];
  }

  /**
   * Trata o campo de tamanhos/aros em estoque (suporta Objeto nativo ou JSON string)
   */
  function parseSizes(sizesField) {
    if (!sizesField) return {};
    let raw = {};
    if (typeof sizesField === 'object' && !Array.isArray(sizesField)) {
      raw = sizesField;
    } else if (typeof sizesField === 'string') {
      try {
        const parsed = JSON.parse(sizesField);
        if (typeof parsed === 'object' && !Array.isArray(parsed)) raw = parsed;
      } catch (e) {
        return {};
      }
    }
    // Remove qualquer metadado interno (que comece com _) para não vazar na vitrine ou aros
    const clean = {};
    for (const [k, v] of Object.entries(raw)) {
      if (!k.startsWith('_')) {
        clean[k] = v;
      }
    }
    return clean;
  }

  /**
   * Identifica se uma joia está marcada para promoção
   */
  function isProductInPromo(prod) {
    if (!prod) return false;
    if (prod.is_promo === true || prod.is_promo === 'true' || prod.is_promo === 1) return true;
    let rawSizes = prod.sizes;
    if (typeof rawSizes === 'string') {
      try { rawSizes = JSON.parse(rawSizes); } catch (e) { rawSizes = null; }
    }
    if (rawSizes && (rawSizes._is_promo === true || rawSizes._is_promo === 'true' || rawSizes._is_promo === 1)) return true;
    return false;
  }

  /**
   * Calcula o preço promocional original ("De:") e a porcentagem de desconto.
   * Respeita a marcação explícita de promoção feita pelo lojista no estoque.
   */
  function calculatePromotionalPricing(product) {
    const salePrice = Number(product.sale_price) || 0;
    if (salePrice <= 0) {
      return { salePrice: 0, oldPrice: 0, discountPct: 0, hasDiscount: false };
    }

    const inPromo = isProductInPromo(product);
    let oldPrice = 0;
    const customOriginal = Number(product.original_price || product.compare_price);
    let rawSizes = product.sizes;
    if (typeof rawSizes === 'string') {
      try { rawSizes = JSON.parse(rawSizes); } catch (e) { rawSizes = null; }
    }
    const sizesOldPrice = rawSizes && rawSizes._promo_original_price ? Number(rawSizes._promo_original_price) : 0;

    if (!isNaN(customOriginal) && customOriginal > salePrice) {
      oldPrice = customOriginal;
    } else if (sizesOldPrice > salePrice) {
      oldPrice = sizesOldPrice;
    } else if (inPromo) {
      // Se marcado como promo sem definir original_price, sugere 35% com final .90
      const rawPrice = salePrice * 1.35;
      const rounded = Math.ceil(rawPrice);
      oldPrice = rounded - 0.10;
      if (oldPrice <= salePrice) oldPrice = salePrice + 10;
    }

    const discountPct = oldPrice > salePrice ? Math.round(((oldPrice - salePrice) / oldPrice) * 100) : 0;

    return {
      salePrice,
      oldPrice,
      discountPct,
      hasDiscount: (inPromo || (!isNaN(customOriginal) && customOriginal > salePrice)) && oldPrice > salePrice && discountPct >= 5
    };
  }

  /**
   * Carrega os produtos do Supabase onde status = 'ativo'
   */
  async function fetchProducts() {
    spinner.style.display = 'block';
    grid.style.display = 'none';
    emptyState.style.display = 'none';

    // Aguarda o carregamento das credenciais do tenant (White-Label)
    if (window.TENANT_PROMISE) {
      try { await window.TENANT_PROMISE; } catch (e) {}
    }
    const client = (typeof getSupabaseClient === 'function' ? getSupabaseClient() : (window.db || null));
    const isTenant = Boolean(window.TENANT_CONFIG && window.TENANT_CONFIG.client_name);

    try {
      if (client && isSupabaseConfigured()) {
        const { data, error } = await client
          .from('products')
          .select('*')
          .eq('status', 'ativo')
          .order('created_at', { ascending: false });

        if (error) {
          console.error('Erro ao buscar produtos:', error);
          if (isTenant) {
            allProducts = [];
          } else {
            showToast('Não foi possível carregar o catálogo ao vivo. Exibindo acervo demonstrativo.', 'error');
            allProducts = DEMO_PRODUCTS;
          }
        } else if (data && data.length > 0) {
          // O estoque dos produtos já é mantido sincronizado atomicamente via triggers do banco
          allProducts = data;
        } else {
          // Loja sem produtos ativos cadastrados ainda
          if (isTenant) {
            allProducts = [];
            // Guardado para o renderCatalog (antes era sobrescrito logo em seguida e nunca aparecia)
            emptyStoreMessage = {
              title: 'Catálogo em Preparação',
              desc: `A loja ${window.TENANT_CONFIG.client_name} está cadastrando suas peças exclusivas. Em breve novidades!`
            };
          } else {
            allProducts = DEMO_PRODUCTS;
          }
        }
      } else {
        allProducts = isTenant ? [] : DEMO_PRODUCTS;
      }
    } catch (err) {
      console.error('Falha de conexão:', err);
      allProducts = isTenant ? [] : DEMO_PRODUCTS;
    } finally {
      spinner.style.display = 'none';
      setupCategoryFilters();
      renderCatalog();
    }
  }

  /**
   * Constrói dinamicamente os botões de filtro de categoria
   */
  function setupCategoryFilters() {
    // Extrai categorias únicas apenas das peças regulares (itens em promoção ficam na vitrine de promoções)
    const categories = new Set();
    allProducts.forEach(p => {
      if (!isProductInPromo(p) && p.category && p.category.trim()) {
        categories.add(p.category.trim());
      }
    });

    const promoCount = allProducts.filter(p => isProductInPromo(p)).length;
    let promoPillHtml = '';
    if (promoCount > 0) {
      promoPillHtml = `
        <a href="promocoes.html" class="category-pill pill-promo-highlight" data-category="promocoes" title="Ver Ofertas na Tela de Promoções">
          🔥 Promoções (${promoCount})
        </a>
      `;
    }

    // Mantém o botão "Todas" e inclui botão de Promoções caso haja itens
    categoryFiltersContainer.innerHTML = `
      <button class="category-pill ${currentCategory === 'todas' ? 'active' : ''}" data-category="todas">
        Todas as Peças
      </button>
      ${promoPillHtml}
    `;

    categories.forEach(cat => {
      const btn = document.createElement('button');
      btn.className = `category-pill ${currentCategory.toLowerCase() === cat.toLowerCase() ? 'active' : ''}`;
      btn.dataset.category = cat;
      btn.textContent = cat;
      categoryFiltersContainer.appendChild(btn);
    });

    // Adiciona event listeners nos pills
    categoryFiltersContainer.querySelectorAll('.category-pill').forEach(pill => {
      pill.addEventListener('click', (e) => {
        if (pill.dataset.category === 'promocoes' || pill.getAttribute('href') === 'promocoes.html') {
          // Navega diretamente para a tela de promoções conforme solicitado
          window.location.href = 'promocoes.html';
          return;
        }
        categoryFiltersContainer.querySelectorAll('.category-pill').forEach(b => b.classList.remove('active'));
        pill.classList.add('active');
        currentCategory = pill.dataset.category;
        renderCatalog();
      });
    });
  }

  /**
   * Renderiza os cards de produtos com base nos filtros ativos
   */
  function renderCatalog(page) {
    // Sem número de página (filtro, busca ou ordenação mudou) volta para a primeira
    currentPage = typeof page === 'number' ? page : 1;
    const filtered = allProducts.filter(p => {
      // Regra: Peças em promoção pertencem exclusivamente à tela /promocoes.html
      // Quando um item entra em promoção, ele sai automaticamente da tela principal de Coleções
      if (isProductInPromo(p)) {
        return false;
      }

      let matchesCategory = false;
      if (currentCategory === 'todas') {
        matchesCategory = true;
      } else {
        matchesCategory = (p.category && p.category.toLowerCase() === currentCategory.toLowerCase());
      }
      
      const q = searchTerm.toLowerCase();
      const matchesSearch = !q || 
        (p.name && p.name.toLowerCase().includes(q)) || 
        (p.sku && p.sku.toLowerCase().includes(q)) || 
        (p.category && p.category.toLowerCase().includes(q)) ||
        (p.description && p.description.toLowerCase().includes(q));

      return matchesCategory && matchesSearch;
    });

    // Ordenação opcional (só ativa se a página tiver o seletor #catalog-sort)
    const sortSelect = document.getElementById('catalog-sort');
    const sortMode = sortSelect ? sortSelect.value : 'recentes';
    if (sortMode === 'menor') filtered.sort((a, b) => (Number(a.sale_price) || 0) - (Number(b.sale_price) || 0));
    else if (sortMode === 'maior') filtered.sort((a, b) => (Number(b.sale_price) || 0) - (Number(a.sale_price) || 0));
    else if (sortMode === 'az') filtered.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR'));

    // Contador opcional de resultados (#catalog-count)
    const countEl = document.getElementById('catalog-count');
    if (countEl) countEl.textContent = `${filtered.length} ${filtered.length === 1 ? 'peça' : 'peças'}`;

    grid.innerHTML = '';
    renderPagination(0);

    if (filtered.length === 0) {
      grid.style.display = 'none';
      emptyState.style.display = 'block';

      const q = searchTerm.toLowerCase();
      const matchingPromo = q ? allProducts.filter(p => isProductInPromo(p) && (
        (p.name && p.name.toLowerCase().includes(q)) || 
        (p.sku && p.sku.toLowerCase().includes(q)) || 
        (p.category && p.category.toLowerCase().includes(q)) ||
        (p.description && p.description.toLowerCase().includes(q))
      )) : [];

      if (allProducts.length === 0 && emptyStoreMessage) {
        emptyState.innerHTML = `
          <div class="empty-state-icon">✦</div>
          <h3 class="empty-state-title">${escapeHtml(emptyStoreMessage.title)}</h3>
          <p class="empty-state-desc">${escapeHtml(emptyStoreMessage.desc)}</p>
        `;
      } else if (matchingPromo.length > 0) {
        emptyState.innerHTML = `
          <div class="empty-state-icon">🔥</div>
          <h3 class="empty-state-title">Esta peça está em Promoção!</h3>
          <p class="empty-state-desc" style="max-width: 440px; margin: 0 auto 1.25rem;">
            Encontramos ${matchingPromo.length} joia${matchingPromo.length > 1 ? 's' : ''} com preço especial na nossa vitrine exclusiva de promoções.
          </p>
          <a href="promocoes.html" class="btn btn-primary" style="display: inline-flex; align-items: center; gap: 0.5rem; text-decoration: none; padding: 0.65rem 1.4rem; font-size: 0.88rem;">
            <span>Conferir Oferta em Promoções</span> &rarr;
          </a>
        `;
      } else {
        emptyState.innerHTML = `
          <div class="empty-state-icon">✦</div>
          <h3 class="empty-state-title">Nenhuma peça encontrada</h3>
          <p class="empty-state-desc">Tente ajustar seus filtros de busca ou conferir nossas outras categorias.</p>
          <button type="button" class="btn btn-outline" id="btn-reset-filter" style="margin-top: 1rem;">Limpar Filtros</button>
        `;
        const newReset = document.getElementById('btn-reset-filter');
        if (newReset) {
          newReset.addEventListener('click', () => {
            currentCategory = 'todas';
            searchTerm = '';
            searchInput.value = '';
            categoryFiltersContainer.querySelectorAll('.category-pill').forEach((pill, idx) => {
              if (idx === 0) pill.classList.add('active');
              else pill.classList.remove('active');
            });
            renderCatalog();
          });
        }
      }
      return;
    }

    emptyState.style.display = 'none';
    grid.style.display = 'grid';

    // Paginação: só as peças da página atual entram no DOM (e só as fotos delas carregam)
    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (currentPage > totalPages) currentPage = totalPages;
    const pageItems = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
    if (countEl && totalPages > 1) {
      const from = (currentPage - 1) * PAGE_SIZE + 1;
      const to = from + pageItems.length - 1;
      countEl.textContent = `${from}–${to} de ${filtered.length} peças`;
    }
    renderPagination(totalPages);

    pageItems.forEach(product => {
      const images = parseImages(product.images);
      const mainImgUrl = images[0] || 'https://images.unsplash.com/photo-1515562141207-7a88fb7ce338?auto=format&fit=crop&w=800&q=80';

      const sizes = parseSizes(product.sizes);
      const sizesEntries = Object.entries(sizes);
      const availableSizesList = sizesEntries
        .filter(([_, qty]) => Number(qty) > 0)
        .sort((a, b) => Number(a[0]) - Number(b[0]))
        .map(([size]) => size);

      const totalStock = sizesEntries.length > 0
        ? sizesEntries.reduce((acc, [_, q]) => acc + (Number(q) || 0), 0)
        : (Number(product.stock) || 0);

      const isSoldOut = totalStock <= 0;

      const sizesPreviewHtml = availableSizesList.length > 0
        ? `<div class="card-sizes-preview">💍 Aros: ${availableSizesList.join(' · ')}</div>`
        : (isSoldOut ? `<div class="card-sizes-preview" style="color: #991B1B; font-weight: 600;">⚠️ Esgotado</div>` : '');

      const promo = calculatePromotionalPricing(product);

      const card = document.createElement('article');
      card.className = `product-card ${isSoldOut ? 'is-soldout' : ''}`;
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('aria-label', `Ver detalhes de ${product.name}`);

      card.innerHTML = `
        <div class="product-card-image-box">
          <img class="product-card-img" src="${escapeHtml(safeUrl(mainImgUrl))}" alt="${escapeHtml(product.name)}" loading="lazy">
          ${images[1] ? `<img class="product-card-img-alt" src="${escapeHtml(safeUrl(images[1]))}" alt="" aria-hidden="true" loading="lazy">` : ''}
          ${isSoldOut ? `<span class="product-card-badge-soldout">Esgotado</span>` : (product.category ? `<span class="product-card-category-badge">${escapeHtml(product.category)}</span>` : '')}
        </div>
        <div class="product-card-content">
          <h2 class="product-card-title">${escapeHtml(product.name)}</h2>
          <p class="product-card-desc">${escapeHtml(stripHtml(product.description || ''))}</p>
          ${sizesPreviewHtml}
          <div class="product-card-footer">
            <div class="product-card-pricing-block">
              <div class="product-card-price">
                ${formatBRL(product.sale_price)}
              </div>
            </div>
            <span class="product-card-action-hint">
              ${isSoldOut ? 'Esgotado &rarr;' : 'Detalhes &rarr;'}
            </span>
          </div>
        </div>
      `;

      // Abertura do modal ao clicar ou pressionar Enter
      card.addEventListener('click', () => openProductModal(product));
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') openProductModal(product);
      });

      grid.appendChild(card);
    });
  }

  /**
   * Botões de página abaixo da grade (criados aqui, não precisam existir no HTML)
   */
  function renderPagination(totalPages) {
    let nav = document.getElementById('catalog-pagination');
    if (!nav) {
      nav = document.createElement('nav');
      nav.id = 'catalog-pagination';
      nav.className = 'catalog-pagination';
      nav.setAttribute('aria-label', 'Páginas do catálogo');
      grid.insertAdjacentElement('afterend', nav);
      nav.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-page]');
        if (!btn || btn.disabled) return;
        renderCatalog(Number(btn.dataset.page));
        const anchor = document.getElementById('colecoes') || grid;
        const top = anchor.getBoundingClientRect().top + window.scrollY - 70;
        window.scrollTo({ top, behavior: 'smooth' });
      });
    }
    if (totalPages <= 1) {
      nav.innerHTML = '';
      nav.style.display = 'none';
      return;
    }
    // Números com reticências: 1 … 4 5 6 … 12
    const pages = [];
    for (let i = 1; i <= totalPages; i++) {
      if (i === 1 || i === totalPages || Math.abs(i - currentPage) <= 1) pages.push(i);
      else if (pages[pages.length - 1] !== '…') pages.push('…');
    }
    const arrowL = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>';
    const arrowR = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>';
    nav.innerHTML = `
      <button type="button" class="page-btn page-prev" data-page="${currentPage - 1}" ${currentPage === 1 ? 'disabled' : ''} aria-label="Página anterior">${arrowL}<span>Anterior</span></button>
      <div class="page-numbers">
        ${pages.map(p => p === '…'
          ? '<span class="page-gap">…</span>'
          : `<button type="button" class="page-btn page-num ${p === currentPage ? 'is-active' : ''}" data-page="${p}" ${p === currentPage ? 'aria-current="page"' : ''}>${p}</button>`
        ).join('')}
      </div>
      <button type="button" class="page-btn page-next" data-page="${currentPage + 1}" ${currentPage === totalPages ? 'disabled' : ''} aria-label="Próxima página"><span>Próxima</span>${arrowR}</button>
    `;
    nav.style.display = 'flex';
  }

  function stripHtml(html) {
    if (!html) return '';
    return String(html).replace(/<[^>]*>?/gm, ' ').replace(/\s+/g, ' ').trim();
  }

  function renderProductDescription(rawDesc) {
    if (!rawDesc) {
      return 'Semijoia de alta qualidade com banho nobre, verniz protetor e acabamento primoroso de joia.';
    }
    const str = String(rawDesc).trim();
    if (/<[a-z][\s\S]*>/i.test(str)) {
      return sanitizeRichHtml(str);
    }
    return str.split(/\r?\n\r?\n/).map(p => `<p style="margin-bottom: 0.65rem;">${escapeHtml(p).replace(/\r?\n/g, '<br>')}</p>`).join('');
  }

  /**
   * Abre o modal exibindo detalhes completos e galeria
   */
  function openProductModal(product) {
    const images = parseImages(product.images);
    currentProductGallery = images;
    currentGalleryIndex = 0;

    const promo = calculatePromotionalPricing(product);

    modalTitle.textContent = product.name;
    modalCategory.textContent = product.category || 'Semijoias';
    modalDesc.innerHTML = renderProductDescription(product.description);

    // Exibe SKU discreto abaixo do nome do item
    const modalSku = document.getElementById('modal-sku');
    const modalSkuVal = document.getElementById('modal-sku-val');
    if (modalSku && modalSkuVal) {
      if (product.sku && product.sku !== 'N/A') {
        modalSkuVal.textContent = product.sku;
        modalSku.style.display = 'block';
      } else {
        modalSku.style.display = 'none';
      }
    }

    // Na vitrine principal da home, o foco de promoção fica exclusivo na tela de promoções
    const modalPromoRow = document.getElementById('modal-promo-row');
    const modalPricePrefix = document.getElementById('modal-price-prefix');
    if (modalPromoRow) modalPromoRow.style.display = 'none';
    if (modalPricePrefix) modalPricePrefix.style.display = 'none';
    modalPrice.textContent = formatBRL(product.sale_price);

    // Define imagem principal
    modalMainImg.src = images[0];
    modalMainImg.alt = product.name;

    // Constrói miniaturas
    modalThumbnails.innerHTML = '';
    if (images.length > 1) {
      images.forEach((imgUrl, idx) => {
        const thumb = document.createElement('div');
        thumb.className = `modal-thumb ${idx === 0 ? 'active' : ''}`;
        thumb.innerHTML = `<img src="${escapeHtml(safeUrl(imgUrl))}" alt="Foto ${idx + 1} de ${escapeHtml(product.name)}">`;
        
        thumb.addEventListener('click', () => {
          modalThumbnails.querySelectorAll('.modal-thumb').forEach(t => t.classList.remove('active'));
          thumb.classList.add('active');
          modalMainImg.src = imgUrl;
          currentGalleryIndex = idx;
        });

        modalThumbnails.appendChild(thumb);
      });
      modalThumbnails.style.display = 'flex';
    } else {
      modalThumbnails.style.display = 'none';
    }

    // Configuração dos Aros / Tamanhos em Estoque
    let selectedSize = null;
    const sizes = parseSizes(product.sizes);
    const allSizesEntries = Object.entries(sizes).sort((a, b) => Number(a[0]) - Number(b[0]));
    const availableSizes = allSizesEntries.filter(([_, qty]) => Number(qty) > 0);
    const totalStockCount = allSizesEntries.length > 0 
      ? allSizesEntries.reduce((acc, [_, q]) => acc + (Number(q) || 0), 0)
      : (Number(product.stock) || 0);

    // Se houver apenas 1 aro disponível, pré-seleciona para facilitar
    if (availableSizes.length === 1) {
      selectedSize = availableSizes[0][0];
    }

    function updateWhatsappLink() {
      const phone = window.TENANT_WHATSAPP || '5516997990729';
      const attendant = window.TENANT_ATTENDANT || 'Carla';
      const storeName = window.TENANT_STORE_NAME || 'Soléria';
      let text = `Olá, ${attendant}! Gostaria de mais informações sobre a peça "${product.name}" (${formatBRL(product.sale_price)}) que visualizei no catálogo ${storeName}.`;
      if (selectedSize) {
        text += ` Tenho interesse no Aro ${selectedSize}.`;
      }
      modalWhatsappBtn.href = `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
    }



    if (modalSizesWrapper && modalSizesList) {
      if (allSizesEntries.length > 0) {
        modalSizesWrapper.style.display = 'block';
        modalSizesList.innerHTML = '';

        allSizesEntries.forEach(([size, qty]) => {
          const numQty = Number(qty) || 0;
          const isAroOutOfStock = numQty <= 0;
          const pill = document.createElement('button');
          pill.type = 'button';
          pill.className = `modal-size-pill ${selectedSize === size ? 'selected' : ''} ${isAroOutOfStock ? 'out-of-stock' : ''}`;
          
          if (isAroOutOfStock) {
            pill.disabled = true;
            pill.setAttribute('title', `Aro ${size} esgotado`);
            pill.innerHTML = `<span>Aro ${size}</span><span class="modal-size-stock">(Esgotado)</span>`;
          } else {
            pill.setAttribute('title', `${numQty} peça(s) disponível(is) no Aro ${size}`);
            pill.innerHTML = `<span>Aro ${size}</span><span class="modal-size-stock">(${numQty} un)</span>`;

            pill.addEventListener('click', () => {
              if (pill.classList.contains('selected')) {
                pill.classList.remove('selected');
                selectedSize = null;
              } else {
                modalSizesList.querySelectorAll('.modal-size-pill').forEach(p => p.classList.remove('selected'));
                pill.classList.add('selected');
                selectedSize = size;
              }
              updateWhatsappLink();
            });
          }

          modalSizesList.appendChild(pill);
        });
      } else {
        modalSizesWrapper.style.display = 'none';
        modalSizesList.innerHTML = '';
      }
    }

    // Configura botão de atendimento WhatsApp com a Carla
    updateWhatsappLink();

    // Configura Botão "Adicionar à Sacola"
    const btnAddToCart = document.getElementById('btn-modal-add-cart');
    if (btnAddToCart) {
      const freshCartBtn = btnAddToCart.cloneNode(true);
      btnAddToCart.parentNode.replaceChild(freshCartBtn, btnAddToCart);

      // Antes: category.includes('an') marcava "Gargantilhas", "Pingentes" etc. como anel e,
      // sem aros cadastrados, a peça aparecia como ESGOTADA mesmo com estoque.
      const isRing = allSizesEntries.length > 0;
      const isProductSoldOut = isRing ? (availableSizes.length === 0) : (totalStockCount <= 0);

      if (isProductSoldOut) {
        freshCartBtn.disabled = true;
        freshCartBtn.classList.add('btn-modal-soldout');
        freshCartBtn.innerHTML = '<span>✦ Peça Esgotada no Momento</span>';
      } else {
        freshCartBtn.disabled = false;
        freshCartBtn.classList.remove('btn-modal-soldout');
        freshCartBtn.innerHTML = '<span>Adicionar à Sacola</span>';

        freshCartBtn.addEventListener('click', () => {
          if (isRing && availableSizes.length > 0 && !selectedSize) {
            showToast('Por favor, selecione um Aro disponível acima antes de adicionar à sacola.', 'warning');
            return;
          }

          if (window.SoleriaCart) {
            window.SoleriaCart.add(product, selectedSize, 1);
          }
        });
      }
    }

    // Exibe modal
    modal.classList.add('active');
    modal.setAttribute('aria-hidden', 'false');
    const modalWin = modal.querySelector('.modal-window');
    if (modalWin) modalWin.scrollTop = 0;
    const modalLayout = modal.querySelector('.modal-product-layout');
    if (modalLayout) modalLayout.scrollTop = 0;
    document.body.style.overflow = 'hidden'; // Evita scroll do body
  }

  /**
   * Abre o lightbox de visualização da foto em tela cheia
   */
  function openLightbox(index = 0) {
    if (!lightboxModal || !lightboxImg) return;
    if (!currentProductGallery || currentProductGallery.length === 0) {
      if (modalMainImg && modalMainImg.src) {
        currentProductGallery = [modalMainImg.src];
      } else {
        return;
      }
    }

    currentGalleryIndex = Math.max(0, Math.min(index, currentProductGallery.length - 1));
    updateLightboxView();

    lightboxModal.classList.add('active');
    lightboxModal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
  }

  /**
   * Atualiza a imagem e controles do lightbox
   */
  function updateLightboxView() {
    if (!lightboxImg || !currentProductGallery[currentGalleryIndex]) return;

    lightboxImg.src = currentProductGallery[currentGalleryIndex];
    lightboxImg.alt = modalTitle ? modalTitle.textContent : 'Foto da joia ampliada';

    if (lightboxCounter) {
      if (currentProductGallery.length > 1) {
        lightboxCounter.textContent = `${currentGalleryIndex + 1} de ${currentProductGallery.length}`;
        lightboxCounter.style.display = 'inline-block';
      } else {
        lightboxCounter.textContent = '1 de 1';
        lightboxCounter.style.display = 'inline-block';
      }
    }

    if (currentProductGallery.length > 1) {
      if (lightboxPrevBtn) lightboxPrevBtn.style.display = 'flex';
      if (lightboxNextBtn) lightboxNextBtn.style.display = 'flex';
    } else {
      if (lightboxPrevBtn) lightboxPrevBtn.style.display = 'none';
      if (lightboxNextBtn) lightboxNextBtn.style.display = 'none';
    }

    if (lightboxThumbnails) {
      lightboxThumbnails.innerHTML = '';
      if (currentProductGallery.length > 1) {
        currentProductGallery.forEach((imgUrl, idx) => {
          const thumb = document.createElement('div');
          thumb.className = `lightbox-thumb ${idx === currentGalleryIndex ? 'active' : ''}`;
          thumb.innerHTML = `<img src="${escapeHtml(safeUrl(imgUrl))}" alt="Miniatura ${idx + 1}">`;
          thumb.addEventListener('click', (e) => {
            e.stopPropagation();
            currentGalleryIndex = idx;
            updateLightboxView();
            syncModalGallery();
          });
          lightboxThumbnails.appendChild(thumb);
        });
        lightboxThumbnails.style.display = 'flex';
      } else {
        lightboxThumbnails.style.display = 'none';
      }
    }
  }

  /**
   * Sincroniza a foto ativa de volta para o modal do produto
   */
  function syncModalGallery() {
    if (modalMainImg && currentProductGallery[currentGalleryIndex]) {
      modalMainImg.src = currentProductGallery[currentGalleryIndex];
    }
    if (modalThumbnails) {
      const thumbs = modalThumbnails.querySelectorAll('.modal-thumb');
      thumbs.forEach((t, i) => {
        if (i === currentGalleryIndex) t.classList.add('active');
        else t.classList.remove('active');
      });
    }
  }

  /**
   * Fecha o lightbox
   */
  function closeLightbox() {
    if (!lightboxModal) return;
    lightboxModal.classList.remove('active');
    lightboxModal.setAttribute('aria-hidden', 'true');
    syncModalGallery();
    // Se o modal do produto ainda estiver ativo, mantém body sem scroll
    if (modal && modal.classList.contains('active')) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
  }

  function nextLightboxImage() {
    if (currentProductGallery.length <= 1) return;
    currentGalleryIndex = (currentGalleryIndex + 1) % currentProductGallery.length;
    updateLightboxView();
    syncModalGallery();
  }

  function prevLightboxImage() {
    if (currentProductGallery.length <= 1) return;
    currentGalleryIndex = (currentGalleryIndex - 1 + currentProductGallery.length) % currentProductGallery.length;
    updateLightboxView();
    syncModalGallery();
  }

  /**
   * Fecha o modal do produto
   */
  function closeModal() {
    if (lightboxModal && lightboxModal.classList.contains('active')) {
      closeLightbox();
    }
    modal.classList.remove('active');
    modal.setAttribute('aria-hidden', 'true');
    const modalWin = modal.querySelector('.modal-window');
    if (modalWin) modalWin.scrollTop = 0;
    const modalLayout = modal.querySelector('.modal-product-layout');
    if (modalLayout) modalLayout.scrollTop = 0;
    document.body.style.overflow = '';
  }

  // Evento para abrir foto ampliada ao clicar na imagem do produto
  if (modalMainImageWrap) {
    modalMainImageWrap.addEventListener('click', () => {
      openLightbox(currentGalleryIndex);
    });
    modalMainImageWrap.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openLightbox(currentGalleryIndex);
      }
    });
  } else if (modalMainImg) {
    modalMainImg.addEventListener('click', () => {
      openLightbox(currentGalleryIndex);
    });
  }

  // Event Listeners de Fechamento e Controles do Lightbox
  if (lightboxCloseBtn) lightboxCloseBtn.addEventListener('click', closeLightbox);
  if (lightboxCloseBottom) lightboxCloseBottom.addEventListener('click', closeLightbox);
  if (lightboxPrevBtn) {
    lightboxPrevBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      prevLightboxImage();
    });
  }
  if (lightboxNextBtn) {
    lightboxNextBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      nextLightboxImage();
    });
  }
  if (lightboxModal) {
    lightboxModal.addEventListener('click', (e) => {
      if (e.target === lightboxModal || e.target === lightboxImgWrapper || e.target.id === 'lightbox-content') {
        closeLightbox();
      }
    });

    // Suporte a gestos touch (swipe lateral para trocar imagem)
    let touchStartX = 0;
    let touchStartY = 0;
    lightboxModal.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) {
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
      }
    }, { passive: true });

    lightboxModal.addEventListener('touchend', (e) => {
      if (e.changedTouches.length === 1) {
        const deltaX = e.changedTouches[0].clientX - touchStartX;
        const deltaY = e.changedTouches[0].clientY - touchStartY;
        if (Math.abs(deltaX) > 40 && Math.abs(deltaX) > Math.abs(deltaY)) {
          if (deltaX < 0) {
            nextLightboxImage();
          } else {
            prevLightboxImage();
          }
        }
      }
    }, { passive: true });
  }

  // Event Listeners de Fechamento do Modal de Produto
  modalCloseBtn.addEventListener('click', closeModal);
  const modalCloseSecondary = document.getElementById('btn-modal-close-secondary');
  if (modalCloseSecondary) {
    modalCloseSecondary.addEventListener('click', closeModal);
  }
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (lightboxModal && lightboxModal.classList.contains('active')) {
      if (e.key === 'Escape') {
        closeLightbox();
        return;
      }
      if (e.key === 'ArrowRight') {
        nextLightboxImage();
        return;
      }
      if (e.key === 'ArrowLeft') {
        prevLightboxImage();
        return;
      }
    }

    if (e.key === 'Escape' && modal.classList.contains('active')) {
      closeModal();
    }
  });

  // Busca em tempo real com debounce simples
  let searchTimeout;
  searchInput.addEventListener('input', (e) => {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(() => {
      searchTerm = e.target.value.trim();
      renderCatalog();
    }, 200);
  });

  // Botão resetar busca
  if (resetFilterBtn) resetFilterBtn.addEventListener('click', () => {
    currentCategory = 'todas';
    searchTerm = '';
    searchInput.value = '';
    categoryFiltersContainer.querySelectorAll('.category-pill').forEach((pill, idx) => {
      if (idx === 0) pill.classList.add('active');
      else pill.classList.remove('active');
    });
    renderCatalog();
  });



  const sortSelectEl = document.getElementById('catalog-sort');
  if (sortSelectEl) sortSelectEl.addEventListener('change', renderCatalog);

  // Escuta atualizações de estoque (ex: pedidos realizados na sacola)
  window.addEventListener('soleria-stock-updated', () => {
    fetchProducts();
  });

  // Inicializa carregando os dados
  fetchProducts();
});
