/**
 * Destaques da loja (licenses.home_highlights, JSON):
 * { announce: ['texto', ...], stats: [{ value, label }, ...3], trust: [{ title, text }, ...4] }
 * Barra de anúncios (todas as páginas públicas), números do topo e faixa de diferenciais da home.
 * Item vazio some do site.
 */
window.applyHomeHighlights = function (hl) {
  if (!hl || typeof hl !== 'object') return;
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const filled = v => typeof v === 'string' && v.trim() !== '';

  if (Array.isArray(hl.announce)) {
    const list = hl.announce.filter(filled);
    document.querySelectorAll('.mx-announce').forEach(bar => {
      const track = bar.querySelector('.mx-announce-track');
      if (!track) return;
      if (!list.length) { bar.style.display = 'none'; return; }
      bar.style.display = '';
      // A lista vai duas vezes para a animação contínua não ter "pulo"
      const html = list.map(t => `<span>${esc(t)}</span>`).join('');
      track.innerHTML = html + html;
    });
  }

  if (Array.isArray(hl.stats)) {
    const box = document.querySelector('.mx-hero-stats');
    if (box) {
      const items = box.querySelectorAll(':scope > div');
      items.forEach((el, i) => {
        const it = hl.stats[i] || {};
        const has = filled(it.value) || filled(it.label);
        el.style.display = has ? '' : 'none';
        const strong = el.querySelector('strong');
        const span = el.querySelector('span');
        if (strong) strong.textContent = it.value || '';
        if (span) span.textContent = it.label || '';
      });
      box.style.display = hl.stats.some(it => it && (filled(it.value) || filled(it.label))) ? '' : 'none';
    }
  }

  if (Array.isArray(hl.trust)) {
    const section = document.querySelector('.mx-trust');
    if (section) {
      section.querySelectorAll('.mx-trust-item').forEach((el, i) => {
        const it = hl.trust[i] || {};
        const has = filled(it.title) || filled(it.text);
        el.style.display = has ? '' : 'none';
        const strong = el.querySelector('strong');
        const span = el.querySelector('div > span');
        if (strong) strong.textContent = it.title || '';
        if (span) span.textContent = it.text || '';
      });
      section.style.display = hl.trust.some(it => it && (filled(it.title) || filled(it.text))) ? '' : 'none';
      const tGrid = section.querySelector('.mx-trust-grid');
      if (tGrid) tGrid.style.setProperty('--cols', Math.max(1, hl.trust.slice(0, 4).filter(it => it && (filled(it.title) || filled(it.text))).length));
    }
  }
};

/**
 * Seção "Cuidados" da home, vinda de licenses.care_section (JSON):
 * { enabled: true|false, kicker, title, items: [{ title, text }, ...3] }
 * No título, *palavra* vira itálico de destaque.
 */
window.applyCareSection = function (care) {
  if (!care || typeof care !== 'object') return;
  const section = document.getElementById('cuidados');
  const links = document.querySelectorAll('a[href$="#cuidados"]');
  if (care.enabled === false) {
    if (section) section.style.display = 'none';
    links.forEach(a => { a.style.display = 'none'; });
    return;
  }
  links.forEach(a => { a.style.display = ''; });
  if (!section) return;
  section.style.display = '';
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const kicker = section.querySelector('.mx-kicker');
  if (kicker && care.kicker) kicker.textContent = care.kicker;
  const title = section.querySelector('#cuidados-title');
  if (title && care.title) title.innerHTML = esc(care.title).replace(/\*([^*]+)\*/g, '<em>$1</em>');
  const items = Array.isArray(care.items) ? care.items : [];
  section.querySelectorAll('.mx-care-card').forEach((card, i) => {
    const it = items[i];
    if (!it) return;
    const has = (it.title && it.title.trim()) || (it.text && it.text.trim());
    card.style.display = has ? '' : 'none';
    const h = card.querySelector('h3');
    const p = card.querySelector('p');
    if (h) h.textContent = it.title || '';
    if (p) p.textContent = it.text || '';
  });
  const cGrid = section.querySelector('.mx-care-grid');
  if (cGrid) cGrid.style.setProperty('--cols', Math.max(1, [...section.querySelectorAll('.mx-care-card')].filter(c => c.style.display !== 'none').length));
};

/**
 * ==========================================================================
 * SOLÉRIA SAAS — BOOTLOADER DINÂMICO DE TENANT & VALIDAÇÃO DE LICENÇA
 * Este script roda antes de qualquer outro arquivo na loja parceira.
 * Ele busca a configuração da loja no seu Supabase Master e aplica:
 * • Cores da marca (CSS Variables)
 * • Logo e Ícone da loja parceira
 * • Conexão do Supabase exclusivo dela
 * • WhatsApp da loja e nome da atendente
 * • Trava de segurança caso a mensalidade esteja vencida
 * ==========================================================================
 */

// CONFIGURAÇÃO DO SEU SERVIDOR MASTER (Onde ficam cadastradas as licenças)
const MASTER_CONFIG = {
  supabaseUrl: "https://kgmkvskdhoficppjskgy.supabase.co",
  supabaseAnonKey: "sb_publishable_P-XdBQaYxckZYoussxYHFA_ZW_ZSgmq"
};

// Carga instantânea síncrona (0ms) a partir de cache de sessão do domínio atual
const currentHost = (typeof window !== 'undefined' ? window.location.hostname.toLowerCase().replace(/^www\./, '') : '');
try {
  const cachedStr = sessionStorage.getItem('soleria_cfg_' + currentHost);
  if (cachedStr) {
    const cachedTenant = JSON.parse(cachedStr);
    if (cachedTenant && cachedTenant.supabase_url) {
      window.TENANT_SUPABASE_URL = cachedTenant.supabase_url;
      window.TENANT_SUPABASE_ANON_KEY = cachedTenant.supabase_anon_key;
      window.TENANT_STORE_NAME = cachedTenant.client_name;
      window.TENANT_CONFIG = cachedTenant;
    }
  }
} catch (e) {}

window.TENANT_PROMISE = (async function initTenant() {
  try {
    // 1. Identifica a loja pelo domínio atual (normalizado sem www) ou pela meta tag
    const rawHost = window.location.hostname.toLowerCase();
    const cleanDomain = rawHost.replace(/^www\./, '');
    const currentDomain = cleanDomain;
    const metaLicenseKey = document.querySelector('meta[name="tenant-license-key"]')?.getAttribute('content');

    // Se estiver rodando localmente (localhost, 127.0.0.1 ou protocolo file:) e não tiver meta tag, usa modo padrão
    const isLocalOrFile = (cleanDomain === 'localhost' || cleanDomain === '127.0.0.1' || cleanDomain === '' || window.location.protocol === 'file:');
    if (isLocalOrFile && !metaLicenseKey) {
      console.log('⚡ Modo Desenvolvimento Local ativo (Banco Soléria Master).');
      return;
    }

    // 2. Consulta o Supabase Master para obter a configuração desta loja
    let queryParam = metaLicenseKey 
      ? `license_key=eq.${encodeURIComponent(metaLicenseKey)}`
      : `domain=ilike.*${encodeURIComponent(cleanDomain)}*`;

    const res = await fetch(`${MASTER_CONFIG.supabaseUrl}/rest/v1/licenses?${queryParam}&select=*`, {
      headers: {
        "apikey": MASTER_CONFIG.supabaseAnonKey,
        "Authorization": `Bearer ${MASTER_CONFIG.supabaseAnonKey}`
      }
    });

    if (!res.ok) throw new Error('Não foi possível verificar a licença.');
    const data = await res.json();
    const tenant = data && data[0];

    // 3. Se a loja não for encontrada
    const isMasterHost = ['localhost', '127.0.0.1', 'soleria.carlamota.com.br', ''].includes(currentDomain) || window.location.protocol === 'file:';
    if (!tenant) {
      if (!isMasterHost) {
        function showNotConfigured() {
          document.body.innerHTML = `
            <div style="min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #141312; color: #FAF8F5; font-family: system-ui, -apple-system, sans-serif; padding: 1.5rem; text-align: center;">
              <div style="max-width: 480px; width: 100%; background: #1E1C1A; border: 1.5px solid #AB5332; border-radius: 12px; padding: 2.5rem 2rem;">
                <div style="font-size: 3rem; margin-bottom: 1rem;">⚙️</div>
                <h2 style="font-size: 1.3rem; margin-bottom: 0.5rem; font-weight: 700;">Loja em Implantação</h2>
                <p style="font-size: 0.88rem; color: #B5B0A6; line-height: 1.6;">
                  O domínio <strong>${currentDomain}</strong> está apontado corretamente, mas os parâmetros da loja ainda não foram cadastrados no sistema Master.
                </p>
              </div>
            </div>
          `;
        }
        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', showNotConfigured);
        } else {
          showNotConfigured();
        }
        throw new Error('Domínio sem parâmetros configurados.');
      }
      return;
    }

    const today = new Date().toISOString().split('T')[0];
    const isExpired = tenant.valid_until && tenant.valid_until < today;
    const isSuspended = tenant.status !== 'active';

    // 4. Se for o painel administrativo e a licença estiver suspensa ou vencida: BLOQUEIA
    const isAdminPage = window.location.pathname.includes('admin');
    if (isAdminPage && (isExpired || isSuspended)) {
      function showBlockedScreen() {
        document.body.innerHTML = `
          <div style="min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #141312; color: #FAF8F5; font-family: system-ui, -apple-system, sans-serif; padding: 1.5rem; text-align: center;">
            <div style="max-width: 480px; width: 100%; background: #1E1C1A; border: 1.5px solid ${tenant.primary_color || '#AB5332'}; border-radius: 12px; padding: 2.5rem 2rem; box-shadow: 0 15px 40px rgba(0,0,0,0.6);">
              <div style="font-size: 3rem; margin-bottom: 1rem;">🔒</div>
              <h2 style="font-size: 1.4rem; color: #FAF8F5; margin-bottom: 0.5rem; font-weight: 700;">Painel de Gestão Suspenso</h2>
              <p style="font-size: 0.88rem; color: #B5B0A6; line-height: 1.6; margin-bottom: 1.5rem;">
                A licença da loja <strong>${tenant.client_name}</strong> está com a mensalidade pendente ou venceu em <strong>${tenant.valid_until || 'Data não definida'}</strong>.
              </p>
              <div style="background: rgba(255,255,255,0.04); border: 1px dashed rgba(255,255,255,0.15); border-radius: 8px; padding: 1rem; margin-bottom: 1.75rem; font-size: 0.82rem; color: #C5BFB5;">
                Para restabelecer o acesso ao estoque, pedidos e vendas, solicite a reativação pelo WhatsApp de suporte.
              </div>
              <a href="https://wa.me/5511999999999?text=${encodeURIComponent('Olá! Gostaria de renovar a mensalidade do sistema da loja ' + tenant.client_name)}" target="_blank" style="display: inline-block; width: 100%; box-sizing: border-box; background: ${tenant.primary_color || '#AB5332'}; color: #fff; text-decoration: none; padding: 0.85rem 1.5rem; border-radius: 6px; font-weight: 700; font-size: 0.95rem; box-shadow: 0 4px 14px rgba(0,0,0,0.3);">
                💬 Regularizar Mensalidade via WhatsApp
              </a>
            </div>
          </div>
        `;
      }
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', showBlockedScreen);
      } else {
        showBlockedScreen();
      }
      throw new Error('Acesso administrativo bloqueado por expiração de licença.');
    }

    // 5. SE A LICENÇA ESTÁ ATIVA: Aplica todas as configurações dinâmicas!

    // A) Injeta as Cores da Marca nos tokens CSS
    const root = document.documentElement;
    if (tenant.primary_color) {
      root.style.setProperty('--brand-terracotta', tenant.primary_color);
      root.style.setProperty('--brand-terracotta-hover', tenant.primary_color);
      root.style.setProperty('--brand-gradient', `linear-gradient(135deg, ${tenant.primary_color} 0%, ${tenant.secondary_color || '#C5A465'} 100%)`);
    }
    if (tenant.secondary_color) {
      root.style.setProperty('--gold-primary', tenant.secondary_color);
      root.style.setProperty('--gold-dark', tenant.secondary_color);
    }

    // B) Aplica a conexão do Supabase da Cliente
    if (tenant.supabase_url && tenant.supabase_anon_key) {
      window.TENANT_SUPABASE_URL = tenant.supabase_url;
      window.TENANT_SUPABASE_ANON_KEY = tenant.supabase_anon_key;
      // Reseta cliente em cache se houver
      window.db = null;
    }

    // C) Aplica Dados de Atendimento da Loja
    if (tenant.whatsapp_number) window.TENANT_WHATSAPP = tenant.whatsapp_number;
    if (tenant.attendant_name) window.TENANT_ATTENDANT = tenant.attendant_name;
    if (tenant.client_name) window.TENANT_STORE_NAME = tenant.client_name;
    window.TENANT_CONFIG = tenant;

    // Salva em cache de sessão para que abas e telas subsequentes tenham acesso síncrono instantâneo (0ms)
    try {
      sessionStorage.setItem('soleria_cfg_' + currentDomain, JSON.stringify(tenant));
    } catch (e) {}

    // Função global de sincronização bidirecional com o Master
    window.saveTenantSettingsToMaster = async function(fields) {
      if (!window.TENANT_CONFIG || !window.TENANT_CONFIG.id) {
        throw new Error('Configuração de loja não encontrada para este domínio.');
      }
      const response = await fetch(`${MASTER_CONFIG.supabaseUrl}/rest/v1/licenses?id=eq.${encodeURIComponent(window.TENANT_CONFIG.id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'apikey': MASTER_CONFIG.supabaseAnonKey,
          'Authorization': `Bearer ${MASTER_CONFIG.supabaseAnonKey}`,
          'Prefer': 'return=representation'
        },
        body: JSON.stringify(fields)
      });
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.message || 'Falha ao salvar no servidor Master.');
      }
      const rows = await response.json();
      if (rows && rows[0]) {
        window.TENANT_CONFIG = { ...window.TENANT_CONFIG, ...rows[0] };
        try {
          sessionStorage.setItem('soleria_cfg_' + currentDomain, JSON.stringify(window.TENANT_CONFIG));
        } catch (e) {}
        applyDOMChanges();
      }
      return rows;
    };

    // D) Aplica Logos, Títulos e Textos Customizáveis (Executa com segurança de ciclo de vida)
    function applyDOMChanges() {
      const activeTenant = window.TENANT_CONFIG || tenant || {};

      // 1. Atualiza o Título da Aba no Navegador, Metatags e Nome da Marca
      if (activeTenant.client_name) {
        const currentTitle = document.title;
        let finalTitle = currentTitle;

        const isHomePage = /^(Soléria|.*)\s*—\s*Joias que contam sua luz$/i.test(currentTitle.trim()) ||
                           window.location.pathname === '/' ||
                           window.location.pathname.endsWith('/index.html') ||
                           window.location.pathname.endsWith('/index') ||
                           window.location.pathname === '';

        if (isHomePage) {
          if (activeTenant.brand_subtitle && activeTenant.brand_subtitle.trim()) {
            finalTitle = `${activeTenant.client_name} — ${activeTenant.brand_subtitle.trim()}`;
          } else {
            finalTitle = activeTenant.client_name;
          }
        } else {
          finalTitle = currentTitle
            .replace(/\|\s*Joias que contam sua luz/gi, '')
            .replace(/—\s*Joias que contam sua luz/gi, '')
            .replace(/Joias que contam sua luz/gi, '')
            .replace(/Soléria Semijoias/gi, activeTenant.client_name)
            .replace(/Soléria/gi, activeTenant.client_name)
            .trim()
            .replace(/[\s—|-]+$/, '')
            .trim();
        }

        document.title = finalTitle;
        document.querySelectorAll('.brand-title').forEach(el => el.textContent = activeTenant.client_name);

        // Atualiza metatags OpenGraph / WhatsApp / Twitter
        document.querySelectorAll('meta[property="og:title"], meta[name="twitter:title"]').forEach(meta => {
          meta.setAttribute('content', finalTitle);
        });
      }

      // 2. Atualiza Slogan / Subtítulo da Marca
      if (activeTenant.brand_subtitle) {
        document.querySelectorAll('.brand-subtitle').forEach(el => el.textContent = activeTenant.brand_subtitle);
        if (activeTenant.client_name && document.title === activeTenant.client_name && activeTenant.brand_subtitle.trim()) {
          document.title = `${activeTenant.client_name} — ${activeTenant.brand_subtitle.trim()}`;
        }
      }

      // 3. Atualiza Destaque Superior do Banner (Eyebrow)
      if (activeTenant.hero_eyebrow) {
        const el = document.querySelector('.catalog-hero-eyebrow');
        if (el) el.textContent = activeTenant.hero_eyebrow;
      }

      // 4. Atualiza Título Principal do Banner
      if (activeTenant.hero_title) {
        const el = document.querySelector('.catalog-hero-title');
        if (el) el.textContent = activeTenant.hero_title;
      }

      // 5. Atualiza Texto Descritivo do Banner
      if (activeTenant.hero_desc) {
        const el = document.querySelector('.catalog-hero-desc');
        if (el) el.textContent = activeTenant.hero_desc;
      }

      // 6. Atualiza Texto "Sobre a Loja" no Rodapé
      if (activeTenant.about_text) {
        const el = document.querySelector('.site-footer .footer-top p');
        if (el) el.textContent = activeTenant.about_text;
      }

      // 7. Atualiza Nome da Atendente no botão do WhatsApp e rodapé
      if (activeTenant.attendant_name) {
        const btnWa = document.getElementById('modal-whatsapp-btn');
        if (btnWa && btnWa.textContent.includes('Carla')) {
          btnWa.innerHTML = btnWa.innerHTML.replace(/Carla/g, activeTenant.attendant_name);
        }
        const footerAtt = document.querySelector('.footer-bottom');
        if (footerAtt && footerAtt.textContent.includes('Carla')) {
          footerAtt.innerHTML = footerAtt.innerHTML.replace(/com a Carla/g, `com a ${activeTenant.attendant_name}`);
        }
      }

      // 8. Atualiza Imagem da Logo ou esconde logo genérica se cliente não tiver imagem ainda
      if (activeTenant.logo_url) {
        document.querySelectorAll('.header-brand-symbol, .header-logo-img, .admin-logo-img, img[alt*="Soléria"]').forEach(img => {
          img.src = activeTenant.logo_url;
        });
      } else if (activeTenant.client_name) {
        // Se a cliente não tem logo personalizada ainda, remove o símbolo do sol da Soléria
        document.querySelectorAll('.header-brand-symbol, .hero-emblem-wrap').forEach(el => {
          el.style.display = 'none';
        });
      }

      // 9. Atualiza Ícone / Favicon
      if (activeTenant.icon_url) {
        document.querySelectorAll('link[rel="icon"], .admin-logo-icon').forEach(el => {
          if (el.tagName === 'LINK') el.href = activeTenant.icon_url;
          if (el.tagName === 'IMG') el.src = activeTenant.icon_url;
        });
      }

      // 10a. Seção "Cuidados" da home (editável no painel; coluna care_section)
      if (typeof window.applyCareSection === 'function') window.applyCareSection(activeTenant.care_section);
      if (typeof window.applyHomeHighlights === 'function') window.applyHomeHighlights(activeTenant.home_highlights);

      // 10. Proteção: No domínio da cliente parceira, oculta acesso ao Master de Licenças
      const isMasterHost = ['localhost', '127.0.0.1', 'soleria.carlamota.com.br', ''].includes(window.location.hostname) || window.location.protocol === 'file:';
      if (!isMasterHost) {
        document.querySelectorAll('a[href*="admin-licencas"]').forEach(el => el.style.display = 'none');
        if (window.location.pathname.includes('admin-licencas')) {
          window.location.href = 'admin';
        }
      }
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', applyDOMChanges);
    } else {
      applyDOMChanges();
    }

  } catch (err) {
    console.warn('[Tenant Bootloader]', err.message || err);
  }
})();

// Compatibilidade Universal com navegação local via protocolo file:/// (adiciona automaticamente .html para arquivos locais)
if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a');
    if (!a) return;
    const href = a.getAttribute('href');
    if (!href || href.startsWith('#') || href.startsWith('http') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) return;
    
    // Se o link é relativo e não possui extensão (.html, .png, etc.)
    const [path, queryAndHash] = href.split(/(?=[?#])/);
    if (path && !path.includes('.') && !path.endsWith('/')) {
      e.preventDefault();
      window.location.href = path + '.html' + (queryAndHash || '');
    }
  }, true);
}
