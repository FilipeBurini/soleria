/**
 * SOLÉRIA — HAUTE JOAILLERIE & ACCESSOIRES
 * Supabase Client Initialization & Shared Helper Functions
 * 
 * INSTRUÇÕES:
 * 1. Cole abaixo a URL do seu projeto Supabase e a anon public key.
 * 2. As permissões de acesso são protegidas pelas Políticas RLS no banco de dados.
 */

function getDynamicSupabaseUrl() {
  if (typeof window !== 'undefined' && window.TENANT_SUPABASE_URL) {
    return window.TENANT_SUPABASE_URL;
  }
  const isMasterHost = (typeof window !== 'undefined') && (
    ['localhost', '127.0.0.1', 'soleria.carlamota.com.br', ''].includes(window.location.hostname) ||
    window.location.protocol === 'file:'
  );
  return isMasterHost ? 'https://kgmkvskdhoficppjskgy.supabase.co' : null;
}

function getDynamicSupabaseAnonKey() {
  if (typeof window !== 'undefined' && window.TENANT_SUPABASE_ANON_KEY) {
    return window.TENANT_SUPABASE_ANON_KEY;
  }
  const isMasterHost = (typeof window !== 'undefined') && (
    ['localhost', '127.0.0.1', 'soleria.carlamota.com.br', ''].includes(window.location.hostname) ||
    window.location.protocol === 'file:'
  );
  return isMasterHost ? 'sb_publishable_P-XdBQaYxckZYoussxYHFA_ZW_ZSgmq' : null;
}

// Vincula SUPABASE_URL e SUPABASE_ANON_KEY dinamicamente a nível global
try {
  if (typeof window !== 'undefined') {
    Object.defineProperty(window, 'SUPABASE_URL', {
      get: getDynamicSupabaseUrl,
      configurable: true
    });
    Object.defineProperty(window, 'SUPABASE_ANON_KEY', {
      get: getDynamicSupabaseAnonKey,
      configurable: true
    });
  }
} catch (e) {
  window.SUPABASE_URL = getDynamicSupabaseUrl();
  window.SUPABASE_ANON_KEY = getDynamicSupabaseAnonKey();
}

let db = null;
let _cachedUrl = null;

function getSupabaseClient() {
  const targetUrl = getDynamicSupabaseUrl();
  const targetKey = getDynamicSupabaseAnonKey();

  if (!targetUrl || !targetKey) {
    return null;
  }

  if (db && _cachedUrl === targetUrl) {
    if (typeof window !== 'undefined') window.db = db;
    return db;
  }

  try {
    if (window.supabase && typeof window.supabase.createClient === 'function') {
      db = window.supabase.createClient(targetUrl, targetKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          lock: async (_name, _acquireTimeout, fn) => {
            return await fn();
          }
        }
      });
      _cachedUrl = targetUrl;
      if (typeof window !== 'undefined') window.db = db;
      return db;
    }
  } catch (e) {
    console.error('Erro ao inicializar Supabase:', e);
  }
  return db;
}

try {
  if (typeof window !== 'undefined') {
    Object.defineProperty(window, 'db', {
      get: () => getSupabaseClient(),
      configurable: true
    });
  }
} catch (e) {
  window.db = getSupabaseClient();
}

/**
 * Verifica se o usuário já preencheu a URL e chave do Supabase
 */
function isSupabaseConfigured() {
  const u = getDynamicSupabaseUrl();
  const k = getDynamicSupabaseAnonKey();
  return u && k && !u.includes('SUA-URL-AQUI') && !k.includes('SUA-ANON-KEY-AQUI');
}

/**
 * Notificação visual flutuante (Toast)
 */
function showToast(message, type = 'info', duration = 3500) {
  let container = document.querySelector('.toast-container');
  if (!container) {
    container = document.createElement('div');
    container.className = 'toast-container';
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  toast.className = `toast ${type === 'error' ? 'toast-error' : (type === 'success' ? 'toast-success' : (type === 'warning' ? 'toast-warning' : ''))}`;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
  toast.textContent = message;

  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(12px)';
    toast.style.transition = 'all 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, duration);
}

/**
 * Formata valores numéricos para a moeda Real Brasileiro (BRL)
 */
function formatBRL(value) {
  const num = Number(value) || 0;
  return num.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

/**
 * Retorna o token JWT de autenticação atual do localStorage (se houver sessão ativa)
 */
function getAuthToken() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.startsWith('sb-') && key.endsWith('-auth-token'))) {
        const item = localStorage.getItem(key);
        if (item) {
          const parsed = JSON.parse(item);
          const token = parsed.access_token || parsed?.session?.access_token;
          if (token) return token;
        }
      }
    }
  } catch (e) {}
  return null;
}

/**
 * Retorna o usuário autenticado atualmente no projeto ativo, ou null se não houver sessão ativa
 */
async function getCurrentUser() {
  if (typeof window !== 'undefined' && window.TENANT_PROMISE) {
    try { await window.TENANT_PROMISE; } catch (e) {}
  }

  const targetUrl = getDynamicSupabaseUrl();
  if (!targetUrl) return null;

  // Extrai o ID do projeto atual (ex: 'nppvswphtiquqgscpgvj') para isolar a sessão
  const projectRef = targetUrl.split('//')[1]?.split('.')[0];
  const targetTokenKey = projectRef ? `sb-${projectRef}-auth-token` : null;

  // 1. Tenta recuperar estritamente do LocalStorage do projeto ativo (nunca de outro projeto!)
  if (targetTokenKey) {
    try {
      const item = localStorage.getItem(targetTokenKey);
      if (item) {
        const parsed = JSON.parse(item);
        const user = parsed.user || parsed?.session?.user;
        if (user) return user;
      }
    } catch (e) {}
  }

  const client = (typeof getSupabaseClient === 'function' ? getSupabaseClient() : db);
  if (!client || !isSupabaseConfigured()) return null;
  try {
    const sessionPromise = client.auth.getSession();
    const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout session')), 2000));
    const { data: { session }, error } = await Promise.race([sessionPromise, timeoutPromise]);
    if (error || !session) return null;
    return session.user;
  } catch (e) {
    return null;
  }
}

/**
 * Retorna a rota correta para a tela de autenticação / login do admin
 */
function getAdminLoginUrl() {
  if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
    return 'admin.html';
  }
  return '/admin';
}

/**
 * Identifica se a página atual é a tela principal do admin / login
 */
function isMainAdminPage() {
  if (typeof window === 'undefined') return false;
  const path = (window.location.pathname || '').toLowerCase();
  return path === '/admin' || 
         path.endsWith('/admin') || 
         path.endsWith('/admin.html') || 
         path.endsWith('\\admin.html') ||
         path === 'admin';
}

/**
 * Guarda de rota para páginas restritas do Admin.
 * Se o usuário não estiver autenticado no projeto ativo, redireciona para login
 */
async function requireAuth() {
  if (typeof window !== 'undefined' && window.TENANT_PROMISE) {
    try { await window.TENANT_PROMISE; } catch (e) {}
  }

  const loginUrl = getAdminLoginUrl();

  if (!isSupabaseConfigured()) {
    console.warn('Supabase não configurado para este domínio.');
    if (!isMainAdminPage()) {
      window.location.replace(loginUrl);
    }
    return null;
  }

  const user = await getCurrentUser();
  if (!user) {
    if (!isMainAdminPage()) {
      window.location.replace(loginUrl);
    }
    return null;
  }
  return user;
}

/**
 * Realiza logout do usuário e redireciona para tela de login com limpeza total de sessão
 */
async function logoutAdmin() {
  // 1. Feedback visual imediato nos botões de logout
  try {
    const logoutBtns = document.querySelectorAll('#btn-logout, .btn-logout');
    logoutBtns.forEach(btn => {
      btn.disabled = true;
      btn.textContent = 'Saindo...';
      btn.style.opacity = '0.6';
      btn.style.cursor = 'not-allowed';
    });
  } catch (e) {}

  // 2. Chamada de signOut no Supabase com timeout de segurança (não trava em caso de oscilação de rede)
  const client = getSupabaseClient();
  if (client && client.auth) {
    try {
      const signOutPromise = client.auth.signOut();
      const timeoutPromise = new Promise(resolve => setTimeout(resolve, 1200));
      await Promise.race([signOutPromise, timeoutPromise]);
    } catch (e) {
      console.warn('Aviso durante signOut do Supabase:', e);
    }
  }

  // 3. Limpeza forçada e explícita de todos os tokens de autenticação no localStorage
  try {
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.startsWith('sb-') || key.includes('auth-token') || key.includes('supabase.auth'))) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach(k => localStorage.removeItem(k));
  } catch (e) {
    console.warn('Aviso ao limpar tokens do localStorage:', e);
  }

  // 4. Reseta instâncias e cache em memória
  db = null;
  _cachedUrl = null;
  if (typeof window !== 'undefined') {
    window.db = null;
  }

  const loginUrl = getAdminLoginUrl();

  // 5. Se já estiver na página principal do admin (/admin ou admin.html)
  if (isMainAdminPage()) {
    // Altera o DOM instantaneamente para garantir percepção imediata de logout
    const authSection = document.getElementById('auth-section');
    const adminApp = document.getElementById('admin-app');
    if (adminApp) adminApp.style.display = 'none';
    if (authSection) authSection.style.display = 'flex';

    // Limpa campos sensíveis do formulário de login
    const loginPass = document.getElementById('login-password');
    if (loginPass) loginPass.value = '';

    // Força o reload da página para garantir que todos os timers e listeners sejam descarregados
    window.location.replace(loginUrl);
    window.location.reload();
  } else {
    // Se estiver em outra página do painel (ex: pedidos, clientes, lotes), redireciona para a tela de login
    window.location.replace(loginUrl);
  }
}

/**
 * Utilitário para gerar o prefixo do SKU baseado no nome da categoria
 * Exemplo: 'Anéis' -> 'ANL', 'Brincos' -> 'BRN', 'Colares' -> 'COL', 'Pulseiras' -> 'PUL'
 */
function generateCategoryPrefix(categoryName) {
  if (!categoryName) return 'SLR';
  
  // Mapeamentos comuns para joalheria
  const map = {
    'anel': 'ANL',
    'aneis': 'ANL',
    'anéis': 'ANL',
    'brinco': 'BRN',
    'brincos': 'BRN',
    'colar': 'COL',
    'colares': 'COL',
    'pulseira': 'PUL',
    'pulseiras': 'PUL',
    'gargantilha': 'GAR',
    'gargantilhas': 'GAR',
    'pingente': 'PNG',
    'pingentes': 'PNG',
    'conjunto': 'CNJ',
    'conjuntos': 'CNJ',
    'bracelete': 'BRC',
    'braceletes': 'BRC',
    'piercing': 'PRC',
    'piercings': 'PRC',
    'tornozeleira': 'TRN',
    'tornozeleiras': 'TRN',
    'relogio': 'REL',
    'relógio': 'REL'
  };

  const clean = categoryName.toLowerCase().trim();
  if (map[clean]) return map[clean];

  // Regra geral: 3 primeiras consoantes/letras sem acentos
  const normalized = categoryName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z]/g, '');
  return (normalized.length >= 3 ? normalized.substring(0, 3) : normalized.padEnd(3, 'X'));
}

/**
 * Otimiza e comprime fotos de joias no próprio navegador antes do upload.
 * Reduz arquivos pesados de celular (5MB - 12MB) para ~150KB em WebP de alta definição,
 * economizando mais de 90% da cota gratuita do Supabase Storage.
 */
async function compressImageFile(file, maxWidth = 1400, quality = 0.85) {
  if (!file || !file.type || !file.type.startsWith('image/')) {
    return file;
  }
  // Não comprime vetores (SVG) ou animações (GIF)
  if (file.type === 'image/svg+xml' || file.type === 'image/gif') {
    return file;
  }

  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve(file);
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => resolve(file);
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        // Se a imagem for maior que maxWidth, reduz mantendo a proporção
        if (width > maxWidth || height > maxWidth) {
          if (width > height) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          } else {
            width = Math.round((width * maxWidth) / height);
            height = maxWidth;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(file);

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob((blob) => {
          if (!blob || blob.size >= file.size) {
            return resolve(file);
          }
          const baseName = file.name.substring(0, file.name.lastIndexOf('.')) || 'foto';
          const compressedFile = new File([blob], `${baseName}.webp`, {
            type: 'image/webp',
            lastModified: Date.now()
          });
          resolve(compressedFile);
        }, 'image/webp', quality);
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Upload de imagem para o bucket do Supabase Storage ('Fotos Produtos')
 * Organiza os arquivos em subpastas pelo SKU do produto (ex: Fotos Produtos/AN5032/foto.jpg)
 */
async function uploadImageToStorage(file, folderName = '', bucket = 'Fotos Produtos') {
  const client = (typeof getSupabaseClient === 'function' ? getSupabaseClient() : db) || (typeof window !== 'undefined' ? window.db : null);
  if (!client || !isSupabaseConfigured()) {
    throw new Error('Supabase não configurado para upload de arquivos.');
  }

  // Sanitiza o nome da pasta (usando o SKU, sem caracteres especiais que quebrem URLs)
  let cleanFolder = (folderName || 'geral')
    .trim()
    .replace(/[\\/:\*\?"<>\|]/g, '-')
    .replace(/\s+/g, '-');

  // Comprime e otimiza a foto no navegador antes do upload
  let fileToUpload = file;
  try {
    fileToUpload = await compressImageFile(file);
  } catch (compErr) {
    console.warn('[Image Optimizer] Fallback para arquivo original:', compErr);
  }

  // Gera nome único para o arquivo
  const fileExt = fileToUpload.name.split('.').pop().toLowerCase();
  const fileBaseName = fileToUpload.name.substring(0, fileToUpload.name.lastIndexOf('.')).replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = `${Date.now()}_${fileBaseName}.${fileExt}`;
  
  // Caminho final dentro do bucket: SKU/arquivo.ext
  const filePath = `${cleanFolder}/${fileName}`;

  const { data, error } = await client.storage
    .from(bucket)
    .upload(filePath, fileToUpload, {
      cacheControl: '3600',
      contentType: fileToUpload.type || 'image/webp',
      upsert: true
    });

  if (error) {
    throw error;
  }

  // Obtém a URL pública do arquivo
  const { data: publicData } = client.storage
    .from(bucket)
    .getPublicUrl(filePath);

  return publicData.publicUrl;
}

// Banner discreto apenas em modo de desenvolvimento se as credenciais não forem configuradas
document.addEventListener('DOMContentLoaded', async () => {
  if (typeof window !== 'undefined' && window.TENANT_PROMISE) {
    try { await window.TENANT_PROMISE; } catch (e) {}
  }

  const isMasterDev = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  if (!isSupabaseConfigured() && isMasterDev) {
    const notice = document.createElement('div');
    notice.style.cssText = `
      background-color: #FFF9ED;
      color: #92580C;
      font-size: 0.78rem;
      padding: 0.6rem 1rem;
      text-align: center;
      border-bottom: 1px solid #FFE7B3;
      position: sticky;
      top: 0;
      z-index: 99999;
      font-family: var(--font-sans);
    `;
    notice.innerHTML = `
      <strong>Atenção:</strong> Supabase ainda não configurado. Edite o arquivo <code>assets/js/supabase.js</code> e insira sua <em>SUPABASE_URL</em> e <em>SUPABASE_ANON_KEY</em>.
    `;
    document.body.prepend(notice);
  }
});

// Garante que qualquer botão de logout na interface execute logoutAdmin de forma infalível
if (typeof document !== 'undefined') {
  const attachGlobalLogoutHandlers = () => {
    const logoutBtns = document.querySelectorAll('#btn-logout, .btn-logout');
    logoutBtns.forEach(btn => {
      if (!btn.dataset.globalLogoutBound) {
        btn.dataset.globalLogoutBound = 'true';
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          logoutAdmin();
        });
      }
    });
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', attachGlobalLogoutHandlers);
  } else {
    attachGlobalLogoutHandlers();
  }
  // Fallback após carregamento assíncrono de componentes
  setTimeout(attachGlobalLogoutHandlers, 500);
}
