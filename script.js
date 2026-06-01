/* =============================================
   URBANFOOD — script.js
   SPA | Supabase | Leaflet/OSM | Mercado Pago
   Regra: cliente deve estar a ≤ 50m do vendedor
   ============================================= */

const { createClient } = supabase;
const sb = createClient(window.UF_CONFIG.SUPABASE_URL, window.UF_CONFIG.SUPABASE_KEY);

// ═══════════════════════════════════════════
// ESTADO GLOBAL
// ═══════════════════════════════════════════
let me = null;
let meProfile = null;
let meVendor = null;
let currentMode = localStorage.getItem('uf_mode') || 'cliente';
let currentVendorId = null;
let cart = [];
let checkoutTimer = null;
let chartFat = null, chartPed = null;
let allVendors = [], allPedidosCliente = [], allVPedidos = [];
let editingProdId = null;

// ═══════════════════════════════════════════
// GEOLOCALIZAÇÃO
// ═══════════════════════════════════════════
let userLat = null;
let userLng = null;
let geoWatchId = null;
let leafletMap = null;
let userMarker = null;
let vendorMarkers = [];

const GEO_MAX_DIST = 50; // metros

// Fórmula Haversine — distância real em metros
function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function fmtDist(m) {
  if (m === null || m === undefined) return '—';
  return m < 1000 ? `${Math.round(m)}m` : `${(m / 1000).toFixed(1)}km`;
}

// Distância do usuário para um vendedor (null se sem coordenadas)
function distToVendor(v) {
  if (userLat === null || !v.latitude || !v.longitude) return null;
  return haversine(userLat, userLng, v.latitude, v.longitude);
}

// Inicia rastreamento GPS
function initGeo() {
  if (!navigator.geolocation) { showGeoDenied(); return; }
  navigator.geolocation.getCurrentPosition(onGeoSuccess, onGeoError,
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 });
  if (geoWatchId !== null) navigator.geolocation.clearWatch(geoWatchId);
  geoWatchId = navigator.geolocation.watchPosition(onGeoSuccess, onGeoError,
    { enableHighAccuracy: true, maximumAge: 5000 });
}

function onGeoSuccess(pos) {
  userLat = pos.coords.latitude;
  userLng = pos.coords.longitude;
  const el = document.getElementById('dash-location');
  if (el) el.textContent = 'Sua localização atual';
  const banner = document.getElementById('geo-denied-banner');
  if (banner) banner.style.display = 'none';
  updateLeafletMapUser();
  updateLeafletMapVendors();
  filtrarVendedores();
}

function onGeoError(err) {
  const el = document.getElementById('dash-location');
  if (el) el.textContent = 'Localização não disponível';
  if (err.code === err.PERMISSION_DENIED) showGeoDenied();
}

function showGeoDenied() {
  const banner = document.getElementById('geo-denied-banner');
  if (banner) banner.style.display = 'flex';
}

function refreshUserLocation() {
  const el = document.getElementById('dash-location');
  if (el) el.textContent = 'Detectando localização...';
  initGeo();
}

// ═══════════════════════════════════════════
// MAPA LEAFLET / OPENSTREETMAP
// ═══════════════════════════════════════════
function initLeafletMap() {
  const container = document.getElementById('leaflet-map');
  if (!container || leafletMap) return;
  const lat = userLat || -23.5505;
  const lng = userLng || -46.6333;
  leafletMap = L.map('leaflet-map', { zoomControl: true }).setView([lat, lng], 16);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxZoom: 19
  }).addTo(leafletMap);
  setTimeout(() => leafletMap && leafletMap.invalidateSize(), 300);
}

function updateLeafletMapUser() {
  if (!leafletMap || userLat === null) return;
  const icon = L.divIcon({
    className: '', html: `<div class="lf-user-pin"></div>`,
    iconSize: [20, 20], iconAnchor: [10, 10]
  });
  if (userMarker) userMarker.setLatLng([userLat, userLng]);
  else userMarker = L.marker([userLat, userLng], { icon }).addTo(leafletMap)
    .bindPopup('<b>Você está aqui</b>');
  leafletMap.setView([userLat, userLng], 16);
}

function updateLeafletMapVendors() {
  if (!leafletMap) return;
  vendorMarkers.forEach(m => m.remove());
  vendorMarkers = [];
  allVendors.forEach(v => {
    if (!v.latitude || !v.longitude) return;
    const dist = distToVendor(v);
    const dentro = dist !== null && dist <= GEO_MAX_DIST;
    const icon = L.divIcon({
      className: '',
      html: `<div class="lf-vendor-pin ${v.online ? '' : 'offline'} ${dentro ? 'nearby' : ''}">${v.nome?.[0] || '🍽'}</div>`,
      iconSize: [32, 32], iconAnchor: [16, 16]
    });
    const distLabel = dist !== null ? `<br><small>${fmtDist(dist)} de distância</small>` : '';
    const marker = L.marker([v.latitude, v.longitude], { icon }).addTo(leafletMap)
      .bindPopup(`
        <b>${esc(v.nome)}</b>
        ${v.descricao ? `<br><small>${esc(v.descricao)}</small>` : ''}
        ${distLabel}
        <br><a href="#" onclick="navigate('vendedor/${v.id}');return false;" style="color:#FF6B35;font-weight:600">Ver cardápio →</a>
      `);
    vendorMarkers.push(marker);
  });
}

// ═══════════════════════════════════════════
// CARRINHO
// ═══════════════════════════════════════════
function loadCart() {
  try { cart = JSON.parse(localStorage.getItem('uf_cart') || '[]'); } catch { cart = []; }
}
function saveCart() { localStorage.setItem('uf_cart', JSON.stringify(cart)); }
function cartTotal() { return cart.reduce((s, i) => s + i.preco * i.qty, 0); }
function cartCount() { return cart.reduce((s, i) => s + i.qty, 0); }

function addToCart(item) {
  if (cart.length > 0 && cart[0].vendedor_id !== item.vendedor_id) {
    if (!confirm('Seu carrinho tem itens de outro vendedor. Deseja limpar e adicionar este?')) return false;
    cart = [];
  }
  const ex = cart.find(i => i.produto_id === item.produto_id);
  if (ex) ex.qty++;
  else cart.push({ ...item, qty: 1 });
  saveCart(); updateCartFab(); updateNavCartDot();
  showToast(item.nome, 'success', 'Adicionado ao carrinho');
  return true;
}

function removeFromCart(pid) {
  cart = cart.filter(i => i.produto_id !== pid);
  saveCart(); renderCart(); updateNavCartDot();
}

function changeQty(pid, delta) {
  const it = cart.find(i => i.produto_id === pid);
  if (!it) return;
  it.qty += delta;
  if (it.qty < 1) removeFromCart(pid);
  else { saveCart(); renderCart(); updateNavCartDot(); }
}

function updateCartFab() {
  const fab = document.getElementById('cart-fab');
  const cnt = document.getElementById('cart-fab-count');
  if (!fab || !cnt) return;
  const n = cartCount();
  fab.style.display = n > 0 ? 'flex' : 'none';
  cnt.textContent = n;
}

function updateNavCartDot() {
  const dot = document.getElementById('nav-cart-dot');
  if (!dot) return;
  const n = cartCount();
  dot.style.display = n > 0 ? 'flex' : 'none';
  dot.textContent = n > 9 ? '9+' : n;
}

// ═══════════════════════════════════════════
// ROUTER
// ═══════════════════════════════════════════
function navigate(page, pushState = true) {
  if (page.startsWith('vendedor/')) {
    currentVendorId = page.split('/').slice(1).join('/');
    page = 'vendedor';
  }
  const needClient = ['dashboard','vendedor','carrinho','checkout','pedidos','ativar-vendedor'];
  const needVendor = ['vendedor-dashboard','vendedor-produtos','vendedor-pedidos','vendedor-relatorios'];

  if (needClient.includes(page) && !me) { navigate('auth'); return; }
  if (needVendor.includes(page)) {
    if (!me) { navigate('auth'); return; }
    if (!meVendor) { navigate('ativar-vendedor'); return; }
  }

  document.querySelectorAll('.page').forEach(p => { p.style.display = 'none'; });
  const el = document.getElementById('page-' + page);
  if (el) { el.style.display = 'block'; window.scrollTo(0, 0); }
  if (pushState) history.pushState({ page, vid: currentVendorId }, '', '#' + page);

  switch (page) {
    case 'dashboard':           loadDashboard();          break;
    case 'vendedor':            loadVendedorPage();       break;
    case 'carrinho':            renderCart();             break;
    case 'checkout':            initCheckout();           break;
    case 'pedidos':             loadPedidos();            break;
    case 'vendedor-dashboard':  loadVendedorDashboard();  break;
    case 'vendedor-produtos':   loadVendedorProdutos();   break;
    case 'vendedor-pedidos':    loadVendedorPedidos();    break;
    case 'vendedor-relatorios': loadVendedorRelatorios(); break;
  }
}

window.addEventListener('popstate', e => {
  const p = e.state?.page || 'home';
  if (e.state?.vid) currentVendorId = e.state.vid;
  navigate(p, false);
});

// ═══════════════════════════════════════════
// NAVBAR
// ═══════════════════════════════════════════
function renderNavbar() {
  const right = document.getElementById('navbar-right');
  const badge = document.getElementById('navbar-mode-badge');
  if (!right) return;

  if (!me) {
    badge.innerHTML = '';
    right.innerHTML = `
      <button class="btn btn-ghost btn-sm" onclick="navigate('auth')">Entrar</button>
      <button class="btn btn-primary btn-sm" onclick="navigate('auth')">Cadastrar</button>`;
    return;
  }

  badge.innerHTML = `<span class="mode-badge">${currentMode === 'vendedor' ? '🏪 Modo Vendedor' : '👤 Modo Cliente'}</span>`;

  if (currentMode === 'cliente') {
    right.innerHTML = `
      <button class="btn btn-ghost btn-sm" style="position:relative" onclick="navigate('carrinho')" id="nav-cart-btn">
        🛒
        <span id="nav-cart-dot" style="display:none;position:absolute;top:1px;right:1px;width:17px;height:17px;background:#FF6B35;color:#fff;border-radius:50%;font-size:10px;font-weight:700;align-items:center;justify-content:center;line-height:1"></span>
      </button>
      <div class="dd-wrap">
        <button class="btn btn-ghost" style="padding:7px;border-radius:50%;background:#f3f4f6" onclick="toggleDD()">👤</button>
        <div class="dd-menu" id="dd-menu" style="display:none">
          <div style="padding:8px 13px 4px;font-size:12px;color:#6b7280">${esc(meProfile?.nome || me.email)}</div>
          <div class="dd-sep"></div>
          <button onclick="navigate('dashboard');closeDD()">🏠 Descobrir</button>
          <button onclick="navigate('pedidos');closeDD()">📦 Meus Pedidos</button>
          ${meVendor ? `<button onclick="switchMode();closeDD()">🏪 Modo Vendedor</button>` :
            `<button onclick="navigate('ativar-vendedor');closeDD()">🏪 Ativar Vendedor</button>`}
          <div class="dd-sep"></div>
          <button class="dd-danger" onclick="excluirConta()">❌ Excluir minha conta</button>
          <button class="dd-danger" onclick="doLogout()">Sair</button>
        </div>
      </div>`;
  } else {
    right.innerHTML = `
      <div class="dd-wrap">
        <button class="btn btn-ghost" style="padding:7px;border-radius:50%;background:#f3f4f6" onclick="toggleDD()">👤</button>
        <div class="dd-menu" id="dd-menu" style="display:none">
          <div style="padding:8px 13px 4px;font-size:12px;color:#6b7280">${esc(meVendor?.nome || me.email)}</div>
          <div class="dd-sep"></div>
          <button onclick="navigate('vendedor-dashboard');closeDD()">📊 Dashboard</button>
          <button onclick="navigate('vendedor-pedidos');closeDD()">📦 Pedidos</button>
          <button onclick="navigate('vendedor-produtos');closeDD()">🍽 Produtos</button>
          <button onclick="navigate('vendedor-relatorios');closeDD()">📈 Relatórios</button>
          <button onclick="abrirEditarLoja();closeDD()">✏️ Editar loja</button>
          <button onclick="switchMode();closeDD()">👤 Modo Cliente</button>
          <div class="dd-sep"></div>
          <button class="dd-danger" onclick="excluirLoja()">🗑 Excluir loja</button>
          <button class="dd-danger" onclick="excluirConta()">❌ Excluir conta</button>
          <button class="dd-danger" onclick="doLogout()">Sair</button>
        </div>
      </div>`;
  }
  updateNavCartDot();
}

function toggleDD() {
  const m = document.getElementById('dd-menu');
  if (m) m.style.display = m.style.display === 'none' ? 'block' : 'none';
}
function closeDD() {
  const m = document.getElementById('dd-menu');
  if (m) m.style.display = 'none';
}
document.addEventListener('click', e => { if (!e.target.closest('.dd-wrap')) closeDD(); });

// ═══════════════════════════════════════════
// MODO SWITCH
// ═══════════════════════════════════════════
async function switchMode() {
  if (currentMode === 'cliente') {
    if (!meVendor) { navigate('ativar-vendedor'); return; }
    currentMode = 'vendedor';
    localStorage.setItem('uf_mode', 'vendedor');
    renderNavbar();
    navigate('vendedor-dashboard');
  } else {
    currentMode = 'cliente';
    localStorage.setItem('uf_mode', 'cliente');
    renderNavbar();
    navigate('dashboard');
  }
}

// ═══════════════════════════════════════════
// AUTH
// ═══════════════════════════════════════════
async function initAuth() {
  const { data: { session } } = await sb.auth.getSession();
  if (session?.user) { me = session.user; await loadProfiles(); }

  sb.auth.onAuthStateChange(async (_ev, session) => {
    me = session?.user ?? null;
    if (me) await loadProfiles();
    else { meProfile = null; meVendor = null; currentMode = 'cliente'; }
    renderNavbar();
  });

  renderNavbar();
  initGeo(); // Solicita localização imediatamente

  const hash = location.hash.replace('#', '') || 'home';
  navigate(hash, false);
}

async function loadProfiles() {
  if (!me) return;
  const [cRes, vRes] = await Promise.all([
    sb.from('clientes').select('*').eq('id', me.id).maybeSingle(),
    sb.from('vendedores').select('*').eq('id', me.id).maybeSingle()
  ]);
  meProfile = cRes.data || null;
  meVendor = vRes.data || null;
  if (currentMode === 'vendedor' && !meVendor) {
    currentMode = 'cliente';
    localStorage.setItem('uf_mode', 'cliente');
  }
}

function switchTab(tab) {
  document.getElementById('tab-login').classList.toggle('active', tab === 'login');
  document.getElementById('tab-cad').classList.toggle('active', tab === 'cadastro');
  document.getElementById('form-login').style.display = tab === 'login' ? 'block' : 'none';
  document.getElementById('form-cadastro').style.display = tab === 'cadastro' ? 'block' : 'none';
}

async function fazerLogin() {
  const email = v('l-email'), pwd = v('l-senha');
  if (!email || !pwd) { showToast('Preencha email e senha', 'error'); return; }
  setBtn('btn-login', true, 'Entrando...');
  const { error } = await sb.auth.signInWithPassword({ email, password: pwd });
  setBtn('btn-login', false, 'Entrar na conta');
  if (error) { showToast(error.message, 'error'); return; }
  await loadProfiles();
  renderNavbar();
  showToast('Bem-vindo de volta!', 'success');
  if (currentMode === 'vendedor' && meVendor) navigate('vendedor-dashboard');
  else navigate('dashboard');
}

async function loginGoogle() {
  await sb.auth.signInWithOAuth({ provider: 'google',
    options: { redirectTo: window.location.origin + window.location.pathname } });
}

async function fazerCadastro() {
  const nome = v('c-nome'), email = v('c-email'), pwd = v('c-senha');
  if (!nome || !email || !pwd) { showToast('Preencha todos os campos', 'error'); return; }
  if (pwd.length < 6) { showToast('Senha precisa ter mínimo 6 caracteres', 'error'); return; }
  setBtn('btn-cad', true, 'Criando conta...');
  const { data, error } = await sb.auth.signUp({ email, password: pwd });
  setBtn('btn-cad', false, 'Criar minha conta');
  if (error) { showToast(error.message, 'error'); return; }
  if (data.user) {
    await sb.from('clientes').insert({ id: data.user.id, nome, email });
    await loadProfiles();
  }
  renderNavbar();
  showToast('Conta criada! Bem-vindo ao UrbanFood 🎉', 'success');
  navigate('dashboard');
}

async function doLogout() {
  await sb.auth.signOut();
  me = null; meProfile = null; meVendor = null;
  cart = []; saveCart();
  currentMode = 'cliente'; localStorage.setItem('uf_mode', 'cliente');
  renderNavbar();
  navigate('home');
  showToast('Até logo!', 'info');
}

// ═══════════════════════════════════════════
// ATIVAR VENDEDOR (criar banca)
// ═══════════════════════════════════════════
async function ativarVendedor() {
  const nome = v('ov-nome'), desc = v('ov-desc'), foto = v('ov-foto');
  if (!nome) { showToast('Informe o nome da sua banca', 'error'); return; }

  setBtn('btn-ov', true, 'Obtendo localização...');
  let lat = null, lng = null;

  try {
    const pos = await new Promise((resolve, reject) => {
      if (!navigator.geolocation) { reject(new Error('GPS não disponível')); return; }
      navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 10000 });
    });
    lat = pos.coords.latitude; lng = pos.coords.longitude;
    userLat = lat; userLng = lng;
  } catch {
    showToast('Localização não obtida — recomendamos ativar o GPS', 'warn');
    if (userLat !== null) { lat = userLat; lng = userLng; }
  }

  // latitude/longitude são NOT NULL no banco — usa 0.0 como fallback se GPS indisponível
  if (lat === null) { lat = 0.0; lng = 0.0; }

  setBtn('btn-ov', true, 'Criando banca...');
  const { error } = await sb.from('vendedores').insert({
    id: me.id, nome, descricao: desc, foto_url: foto || null, online: true,
    latitude: lat, longitude: lng
  });
  setBtn('btn-ov', false, 'Criar minha banca →');
  if (error) { showToast(error.message, 'error'); return; }

  await loadProfiles();
  currentMode = 'vendedor'; localStorage.setItem('uf_mode', 'vendedor');
  renderNavbar();
  showToast('Banca criada com sucesso! 🏪', 'success');
  navigate('vendedor-dashboard');
}

// ═══════════════════════════════════════════
// GERENCIAMENTO DE LOJA — editar / excluir
// ═══════════════════════════════════════════

// Abre modal de edição preenchido com dados atuais
function abrirEditarLoja() {
  if (!meVendor) return;
  document.getElementById('el-nome').value = meVendor.nome || '';
  document.getElementById('el-desc').value = meVendor.descricao || '';
  document.getElementById('el-foto').value = meVendor.foto_url || '';
  document.getElementById('modal-editar-loja').style.display = 'flex';
}

// Salva alterações da loja no Supabase
async function salvarEdicaoLoja() {
  const nome = v('el-nome');
  if (!nome) { showToast('Informe o nome da banca', 'error'); return; }
  const desc = v('el-desc'), foto = v('el-foto');

  setBtn('btn-salvar-loja', true, 'Salvando...');
  const { error } = await sb.from('vendedores').update({
    nome, descricao: desc, foto_url: foto || null
  }).eq('id', meVendor.id);
  setBtn('btn-salvar-loja', false, 'Salvar alterações');

  if (error) { showToast(error.message, 'error'); return; }

  meVendor.nome = nome;
  meVendor.descricao = desc;
  meVendor.foto_url = foto || null;

  fecharModal('modal-editar-loja');
  showToast('Loja atualizada! 🏪', 'success');
  loadVendedorDashboard();
}

// Atualiza apenas a localização GPS do vendedor
async function atualizarLocalizacaoVendedor() {
  if (!meVendor) return;
  showToast('Obtendo localização GPS...', 'info');
  try {
    const pos = await new Promise((resolve, reject) => {
      if (!navigator.geolocation) { reject(new Error('GPS não disponível')); return; }
      navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 10000 });
    });
    const lat = pos.coords.latitude, lng = pos.coords.longitude;
    await sb.from('vendedores').update({
      latitude: lat, longitude: lng
    }).eq('id', meVendor.id);
    meVendor.latitude = lat; meVendor.longitude = lng;
    userLat = lat; userLng = lng;
    showToast('Localização atualizada! 📍', 'success');
  } catch {
    showToast('Não foi possível obter sua localização', 'error');
  }
}

// Exclui banca + produtos + pedidos relacionados (cascade manual)
async function excluirLoja() {
  if (!meVendor) return;
  if (!confirm('Tem certeza que deseja EXCLUIR sua banca?\n\nSerão removidos permanentemente:\n• Todos os produtos\n• Todos os pedidos\n• Seus dados de vendedor')) return;

  const vid = meVendor.id;
  showToast('Excluindo loja...', 'info');

  // 1. Busca produtos para deletar itens de pedido relacionados
  const { data: prods } = await sb.from('produtos').select('id').eq('vendedor_id', vid);
  const prodIds = (prods || []).map(p => p.id);
  if (prodIds.length > 0) {
    await sb.from('itens_pedido').delete().in('produto_id', prodIds);
  }

  // 2. Busca pedidos do vendedor para deletar itens
  const { data: pedidos } = await sb.from('pedidos').select('id').eq('vendedor_id', vid);
  const pedidoIds = (pedidos || []).map(p => p.id);
  if (pedidoIds.length > 0) {
    await sb.from('itens_pedido').delete().in('pedido_id', pedidoIds);
  }

  // 3. Deleta pedidos do vendedor
  await sb.from('pedidos').delete().eq('vendedor_id', vid);

  // 4. Deleta produtos
  await sb.from('produtos').delete().eq('vendedor_id', vid);

  // 5. Deleta vendedor
  const { error } = await sb.from('vendedores').delete().eq('id', vid);
  if (error) { showToast(error.message, 'error'); return; }

  meVendor = null;
  currentMode = 'cliente';
  localStorage.setItem('uf_mode', 'cliente');
  renderNavbar();
  showToast('Loja excluída com sucesso.', 'info');
  navigate('dashboard');
}

// ═══════════════════════════════════════════
// EXCLUIR CONTA (cascade completo)
// ═══════════════════════════════════════════
async function excluirConta() {
  if (!me) return;
  if (!confirm('Tem certeza que deseja EXCLUIR sua conta?\n\nEsta ação é IRREVERSÍVEL.\nTodos os seus dados serão removidos permanentemente.')) return;
  if (!confirm('Confirmação final: excluir conta e todos os dados?')) return;

  const uid = me.id;
  showToast('Excluindo conta...', 'info');

  // Se for vendedor, apaga tudo da loja primeiro
  if (meVendor) {
    const vid = meVendor.id;

    const { data: prods } = await sb.from('produtos').select('id').eq('vendedor_id', vid);
    const prodIds = (prods || []).map(p => p.id);
    if (prodIds.length > 0) await sb.from('itens_pedido').delete().in('produto_id', prodIds);

    const { data: pedVend } = await sb.from('pedidos').select('id').eq('vendedor_id', vid);
    const pedVendIds = (pedVend || []).map(p => p.id);
    if (pedVendIds.length > 0) await sb.from('itens_pedido').delete().in('pedido_id', pedVendIds);

    await sb.from('pedidos').delete().eq('vendedor_id', vid);
    await sb.from('produtos').delete().eq('vendedor_id', vid);
    await sb.from('vendedores').delete().eq('id', vid);
  }

  // Apaga pedidos como cliente
  const { data: pedsCli } = await sb.from('pedidos').select('id').eq('cliente_id', uid);
  const pedCliIds = (pedsCli || []).map(p => p.id);
  if (pedCliIds.length > 0) await sb.from('itens_pedido').delete().in('pedido_id', pedCliIds);
  await sb.from('pedidos').delete().eq('cliente_id', uid);

  // Apaga perfil de cliente
  await sb.from('clientes').delete().eq('id', uid);

  // Faz logout (o registro de auth.users só pode ser deletado com service role)
  await sb.auth.signOut();

  me = null; meProfile = null; meVendor = null;
  cart = []; saveCart();
  currentMode = 'cliente'; localStorage.setItem('uf_mode', 'cliente');
  renderNavbar();
  showToast('Conta excluída. Até mais! 👋', 'info');
  navigate('home');
}

function updateModeSwitchBtn() {
  const btn = document.getElementById('btn-mode-switch');
  if (!btn) return;
  btn.style.display = me ? 'block' : 'none';
  btn.textContent = meVendor ? '🏪 Modo Vendedor' : '🏪 Ativar Vendedor';
}

// ═══════════════════════════════════════════
// DASHBOARD CLIENTE
// ═══════════════════════════════════════════
async function loadDashboard() {
  updateModeSwitchBtn();
  initLeafletMap();
  if (userLat === null) initGeo();

  const grid = document.getElementById('vendors-grid');
  grid.innerHTML = skel(4, '190px');
  const { data, error: vErr } = await sb.from('vendedores').select('*').order('online', { ascending: false });
  if (vErr) { console.error('Erro ao carregar vendedores:', vErr.message); }
  allVendors = data || [];
  updateLeafletMapVendors();
  filtrarVendedores();
}

function detectLocation() { initGeo(); } // compatibilidade retroativa

let currentFilter = 'todos';
function filtrarPor(f, btn) {
  currentFilter = f;
  document.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
  btn.classList.add('active');
  filtrarVendedores();
}

function filtrarVendedores() {
  const q = (document.getElementById('dash-search')?.value || '').toLowerCase();
  let lista = allVendors.filter(v =>
    !q || v.nome.toLowerCase().includes(q) || (v.descricao || '').toLowerCase().includes(q)
  );
  if (currentFilter === 'online') lista = lista.filter(v => v.online);

  // Calcula distância real de cada vendedor
  lista = lista.map(v => ({ ...v, _dist: distToVendor(v) }));

  // Ordena por proximidade real quando filtro = proximo
  if (currentFilter === 'proximo') {
    lista.sort((a, b) => {
      if (a._dist === null && b._dist === null) return 0;
      if (a._dist === null) return 1;
      if (b._dist === null) return -1;
      return a._dist - b._dist;
    });
  }

  const grid = document.getElementById('vendors-grid');
  const cnt = document.getElementById('vendor-count');
  if (!grid) return;
  if (cnt) cnt.textContent = lista.length + ' encontrados';

  if (lista.length === 0) {
    grid.innerHTML = `<div class="empty" style="grid-column:1/-1">
      <div class="empty-ico">🔍</div><p class="empty-t">Nenhum vendedor encontrado</p>
      <p class="empty-s">Tente outro termo ou remova os filtros.</p></div>`;
    return;
  }

  grid.innerHTML = lista.map(v => {
    const distLabel = v._dist !== null
      ? `<span class="dist-badge ${v._dist <= GEO_MAX_DIST ? 'nearby' : ''}">📍 ${fmtDist(v._dist)}</span>`
      : `<span>📍 —</span>`;
    return `
    <div class="vendor-card" onclick="navigate('vendedor/${v.id}')">
      ${v.foto_url
        ? `<img class="vc-img" src="${esc(v.foto_url)}" alt="${esc(v.nome)}" />`
        : `<div class="vc-img">${v.nome?.[0] || '🍽'}</div>`}
      <div class="vc-body">
        <div class="vc-top">
          <p class="vc-name">${esc(v.nome)}</p>
          <span class="badge ${v.online ? 'badge-online' : 'badge-offline'}">${v.online ? '● Online' : '● Offline'}</span>
        </div>
        ${v.descricao ? `<p class="vc-desc">${esc(v.descricao)}</p>` : ''}
        <div class="vc-meta">
          ${distLabel}
          <span>⭐ ${(4.5 + Math.random() * 0.4).toFixed(1)}</span>
          ${v._dist !== null && v._dist <= GEO_MAX_DIST ? `<span class="nearby-badge">✓ Próximo</span>` : ''}
        </div>
      </div>
    </div>`;
  }).join('');
}

// ═══════════════════════════════════════════
// CARDÁPIO DO VENDEDOR — regra dos 50m
// ═══════════════════════════════════════════
async function loadVendedorPage() {
  if (!currentVendorId) { navigate('dashboard'); return; }

  const hdr = document.getElementById('vend-header');
  const geoBlock = document.getElementById('geo-block');
  const vendContent = document.getElementById('vend-content');

  hdr.innerHTML = skel(1, '160px');
  if (geoBlock) geoBlock.style.display = 'none';
  if (vendContent) vendContent.style.display = 'block';

  const [vRes, pRes] = await Promise.all([
    sb.from('vendedores').select('*').eq('id', currentVendorId).single(),
    sb.from('produtos').select('*').eq('vendedor_id', currentVendorId).eq('disponivel', true).order('nome')
  ]);

  const vend = vRes.data;
  const prods = pRes.data || [];

  hdr.innerHTML = vend ? `
    <div class="vend-detail-hd">
      <div class="vhd-cover">
        ${vend.foto_url ? `<img src="${esc(vend.foto_url)}" alt="${esc(vend.nome)}" />` : vend.nome?.[0] || '🍽'}
      </div>
      <div class="vhd-body">
        <div class="vhd-top">
          <p class="vhd-name">${esc(vend.nome)}</p>
          <span class="badge ${vend.online ? 'badge-online' : 'badge-offline'}">${vend.online ? '● Online' : '● Offline'}</span>
        </div>
        ${vend.descricao ? `<p style="color:#6b7280;font-size:13px;margin-bottom:8px">${esc(vend.descricao)}</p>` : ''}
        <div class="vhd-meta"><span id="vend-dist-badge">📍 Calculando...</span></div>
      </div>
    </div>` : '<p style="color:red">Vendedor não encontrado.</p>';

  await checkGeoAccessForVendor(vend, prods);
}

async function checkGeoAndLoad() {
  if (!currentVendorId) return;
  const [vRes, pRes] = await Promise.all([
    sb.from('vendedores').select('*').eq('id', currentVendorId).single(),
    sb.from('produtos').select('*').eq('vendedor_id', currentVendorId).eq('disponivel', true).order('nome')
  ]);
  await checkGeoAccessForVendor(vRes.data, pRes.data || []);
}

async function checkGeoAccessForVendor(vend, prods) {
  const geoBlock = document.getElementById('geo-block');
  const vendContent = document.getElementById('vend-content');
  const distBadge = document.getElementById('vend-dist-badge');
  if (!vend) return;

  // Vendedor sem coordenadas → permite acesso sem restrição
  if (!vend.latitude || !vend.longitude) {
    if (distBadge) distBadge.textContent = '📍 Localização não cadastrada';
    renderProdutos(vend, prods); return;
  }

  // Aguarda localização do usuário se ainda não disponível
  if (userLat === null) {
    if (distBadge) distBadge.textContent = '📍 Aguardando sua localização...';
    try {
      await new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(
          pos => { userLat = pos.coords.latitude; userLng = pos.coords.longitude; resolve(); },
          reject, { enableHighAccuracy: true, timeout: 8000 }
        );
      });
    } catch {
      showGeoBlock(null, geoBlock, vendContent); return;
    }
  }

  const dist = haversine(userLat, userLng, vend.latitude, vend.longitude);
  if (distBadge) distBadge.textContent = `📍 ${fmtDist(dist)} de você`;

  if (dist <= GEO_MAX_DIST) {
    if (geoBlock) geoBlock.style.display = 'none';
    if (vendContent) vendContent.style.display = 'block';
    renderProdutos(vend, prods);
  } else {
    showGeoBlock(dist, geoBlock, vendContent);
  }
}

function showGeoBlock(dist, geoBlock, vendContent) {
  if (vendContent) vendContent.style.display = 'none';
  if (!geoBlock) return;
  geoBlock.style.display = 'flex';
  const distEl = document.getElementById('geo-block-dist');
  if (distEl) {
    distEl.textContent = dist !== null
      ? `Você está a ${fmtDist(dist)} — precisa estar a menos de ${GEO_MAX_DIST}m.`
      : 'Não foi possível determinar sua localização. Ative o GPS e tente novamente.';
  }
}

function renderProdutos(vend, prods) {
  const list = document.getElementById('vend-produtos');
  const cnt = document.getElementById('prod-count');
  if (cnt) cnt.textContent = prods.length + ' itens';

  if (prods.length === 0) {
    list.innerHTML = `<div class="empty"><div class="empty-ico">🛒</div>
      <p class="empty-t">Nenhum produto disponível</p>
      <p class="empty-s">Este vendedor ainda não tem produtos.</p></div>`;
    return;
  }
  list.innerHTML = `<div class="prod-list">` + prods.map(p => `
    <div class="prod-card">
      <div class="pc-img">${p.imagem_url ? `<img src="${esc(p.imagem_url)}" alt="${esc(p.nome)}" />` : '🍽'}</div>
      <div class="pc-info">
        <p class="pc-name">${esc(p.nome)}</p>
        ${p.descricao ? `<p class="pc-desc">${esc(p.descricao)}</p>` : ''}
        <p class="pc-price">R$ ${fmt(p.preco)}</p>
      </div>
      <button class="btn-add" id="add-${p.id}" onclick="handleAddCart('${p.id}','${esc(p.nome)}',${p.preco},'${esc(p.imagem_url||'')}','${currentVendorId}')">+</button>
    </div>`).join('') + `</div>`;
  updateCartFab();
}

function handleAddCart(pid, nome, preco, img, vid) {
  const ok = addToCart({ produto_id: pid, nome, preco, imagem_url: img, vendedor_id: vid });
  if (ok) {
    const btn = document.getElementById('add-' + pid);
    if (btn) {
      btn.textContent = '✓'; btn.classList.add('ok');
      setTimeout(() => { btn.textContent = '+'; btn.classList.remove('ok'); }, 900);
    }
  }
}

// ═══════════════════════════════════════════
// CARRINHO
// ═══════════════════════════════════════════
function renderCart() {
  const el = document.getElementById('cart-layout');
  if (!el) return;
  if (cart.length === 0) {
    el.innerHTML = `<div class="empty" style="grid-column:1/-1;padding:4rem 1rem">
      <div class="empty-ico">🛍</div><p class="empty-t">Carrinho vazio</p>
      <p class="empty-s">Adicione itens de um ambulante.</p>
      <button class="btn btn-primary" onclick="navigate('dashboard')">Descobrir ambulantes</button></div>`;
    return;
  }
  const total = cartTotal();
  el.innerHTML = `
    <div class="cart-items">
      ${cart.map(i => `
        <div class="ci">
          <div class="ci-img">${i.imagem_url ? `<img src="${esc(i.imagem_url)}" alt="${esc(i.nome)}" />` : '🍽'}</div>
          <div class="ci-info">
            <p class="ci-name">${esc(i.nome)}</p>
            <p class="ci-price">R$ ${fmt(i.preco)}</p>
            <div class="ci-qty">
              <button class="qbtn" onclick="changeQty('${i.produto_id}',-1)">−</button>
              <span class="qnum">${i.qty}</span>
              <button class="qbtn plus" onclick="changeQty('${i.produto_id}',1)">+</button>
            </div>
          </div>
          <button class="btn-rm" onclick="removeFromCart('${i.produto_id}')" title="Remover">🗑</button>
        </div>`).join('')}
    </div>
    <div class="order-summary">
      <p class="os-title">Resumo do pedido</p>
      <div class="os-rows">
        ${cart.map(i => `<div class="os-row"><span>${i.qty}× ${esc(i.nome)}</span><span>R$ ${fmt(i.preco*i.qty)}</span></div>`).join('')}
      </div>
      <div class="os-total"><span>Total</span><span class="os-total-val">R$ ${fmt(total)}</span></div>
      <button class="btn btn-primary btn-full" onclick="navigate('checkout')">Fazer Pedido — R$ ${fmt(total)}</button>
      <p class="os-note">Pagamento via Mercado Pago. Retire no local do vendedor.</p>
      <button class="btn btn-ghost btn-full" style="margin-top:6px;font-size:12px" onclick="cart=[];saveCart();renderCart();updateNavCartDot()">Limpar carrinho</button>
    </div>`;
}

// ═══════════════════════════════════════════
// CHECKOUT / MERCADO PAGO
// ═══════════════════════════════════════════
function initCheckout() {
  if (!me || cart.length === 0) { navigate('dashboard'); return; }
  clearInterval(checkoutTimer);
  let secsLeft = 300;
  renderCheckoutScreen(secsLeft);
  checkoutTimer = setInterval(() => {
    secsLeft--;
    const td = document.getElementById('cx-timer');
    if (!td) { clearInterval(checkoutTimer); return; }
    const m = Math.floor(secsLeft / 60), s = secsLeft % 60;
    td.textContent = `${m}:${s.toString().padStart(2,'0')}`;
    if (secsLeft < 60) td.classList.add('urgent');
    if (secsLeft <= 0) {
      clearInterval(checkoutTimer);
      const btn = document.getElementById('btn-pagar');
      if (btn) { btn.disabled = true; btn.textContent = 'Tempo expirado'; }
    }
  }, 1000);
}

function renderCheckoutScreen(secsLeft) {
  document.getElementById('checkout-body').innerHTML = `
    <div class="cx-card">
      <div class="timer-row">
        <div class="timer-ico">⏱</div>
        <div>
          <p class="timer-lbl">Tempo restante para pagar</p>
          <p class="timer-val" id="cx-timer">${Math.floor(secsLeft/60)}:${String(secsLeft%60).padStart(2,'0')}</p>
        </div>
      </div>
    </div>
    <div class="cx-card">
      <h3 style="font-weight:700;margin-bottom:11px">Resumo</h3>
      <div class="cx-items">
        ${cart.map(i => `<div class="cx-row"><span>${i.qty}× ${esc(i.nome)}</span><span>R$ ${fmt(i.preco*i.qty)}</span></div>`).join('')}
      </div>
      <div class="cx-total"><span>Total a pagar</span><span class="cx-total-val">R$ ${fmt(cartTotal())}</span></div>
    </div>
    <div class="cx-card">
      <div class="qr-wrap">
        <p class="qr-title">💳 Pagamento Mercado Pago</p>
        <p style="text-align:center;color:#6b7280;margin-top:10px;margin-bottom:15px;">Clique abaixo para abrir o checkout seguro do Mercado Pago.</p>
        <button class="btn btn-primary btn-full" id="btn-pagar" onclick="iniciarPagamentoMP()" style="margin-bottom:10px">💳 Pagar com Mercado Pago</button>
        <p class="cx-note">Você será redirecionado para o Mercado Pago.</p>
      </div>
    </div>`;
}

async function iniciarPagamentoMP() {
  if (!me) { showToast('Faça login primeiro', 'error'); return; }
  if (!cart || cart.length === 0) { showToast('Carrinho vazio', 'error'); return; }

  const btn = document.getElementById('btn-pagar');
  btn.disabled = true;
  btn.textContent = 'Validando localização...';

  // Validação de distância no BACKEND antes de criar pedido
  try {
    const vendedor_id = cart[0].vendedor_id;
    if (userLat !== null && userLng !== null) {
      const validRes = await fetch('/.netlify/functions/validar-proximidade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vendedor_id, cliente_lat: userLat, cliente_lng: userLng })
      });
      if (validRes.ok) {
        const validData = await validRes.json();
        if (!validData.permitido) {
          btn.disabled = false;
          btn.textContent = '💳 Pagar com Mercado Pago';
          showToast(
            `Você está a ${fmtDist(validData.distancia_metros)} do vendedor`,
            'error',
            `Precisa estar a até ${GEO_MAX_DIST}m para finalizar o pedido`
          );
          return;
        }
      }
    }
  } catch { /* validação de rede falhou — continua */ }

  btn.textContent = 'Gerando pagamento...';
  let pedidoId = null;

  try {
    const vendedor_id = cart[0].vendedor_id;
    const total = cartTotal();

    const { data: pedido, error: pedidoError } = await sb.from('pedidos')
      .insert({ cliente_id: me.id, vendedor_id, total, status: 'aguardando_pagamento' })
      .select().single();
    if (pedidoError) throw new Error(pedidoError.message);

    pedidoId = pedido.id;

    for (const item of cart) {
      const { error: itemError } = await sb.from('itens_pedido').insert({
        pedido_id: pedidoId, produto_id: item.produto_id,
        quantidade: item.qty, preco_unitario: item.preco
      });
      if (itemError) throw new Error(itemError.message);
    }

    const response = await fetch('/.netlify/functions/criar-pagamento', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pedido_id: pedidoId,
        itens: cart.map(i => ({ id: i.produto_id, nome: i.nome, quantidade: i.qty, preco: i.preco }))
      })
    });

    const texto = await response.text();
    let data;
    try { data = JSON.parse(texto); } catch { throw new Error('Resposta inválida do servidor'); }
    if (!response.ok) throw new Error(data.erro || 'Erro ao gerar pagamento');
    if (!data.url) throw new Error('Mercado Pago não retornou URL de pagamento');

    window.location.href = data.url;

  } catch (erro) {
    if (pedidoId) {
      await sb.from('itens_pedido').delete().eq('pedido_id', pedidoId);
      await sb.from('pedidos').delete().eq('id', pedidoId);
    }
    btn.disabled = false;
    btn.textContent = '💳 Pagar com Mercado Pago';
    showToast(erro.message || 'Erro ao gerar pagamento', 'error');
  }
}

// ═══════════════════════════════════════════
// PEDIDOS CLIENTE
// ═══════════════════════════════════════════
async function loadPedidos() {
  const el = document.getElementById('pedidos-list');
  el.innerHTML = skel(3, '80px');
  const { data } = await sb.from('pedidos')
    .select('*, vendedores(nome), itens_pedido(quantidade, preco_unitario, produtos(nome))')
    .eq('cliente_id', me.id).order('created_at', { ascending: false });
  allPedidosCliente = data || [];
  filterPedidos('todos', document.querySelector('.stab.active'));
}

function filterPedidos(filter, btn) {
  if (btn) { document.querySelectorAll('#status-tabs .stab').forEach(b => b.classList.remove('active')); btn.classList.add('active'); }
  const lista = filter === 'todos' ? allPedidosCliente : allPedidosCliente.filter(p => p.status === filter);
  const el = document.getElementById('pedidos-list');
  if (!el) return;
  if (lista.length === 0) {
    el.innerHTML = `<div class="empty"><div class="empty-ico">📋</div>
      <p class="empty-t">${filter === 'todos' ? 'Nenhum pedido ainda' : 'Nenhum pedido com este status'}</p>
      ${filter === 'todos' ? `<p class="empty-s">Explore os ambulantes e faça seu primeiro pedido!</p>
        <button class="btn btn-primary" onclick="navigate('dashboard')">Descobrir ambulantes</button>` : ''}
    </div>`;
    return;
  }
  el.innerHTML = lista.map(p => {
    const itens = (p.itens_pedido||[]).map(i => `${i.quantidade}× ${i.produtos?.nome||'Item'}`).join(', ');
    const steps = getSteps(p.status);
    return `
      <div class="pedido-card">
        <div class="ped-hd" onclick="togglePed('pd-${p.id}')">
          <div class="ped-info">
            <p class="ped-vendor">🏪 ${esc(p.vendedores?.nome||'Vendedor')}</p>
            <div class="ped-meta">
              <span class="badge badge-${p.status||'pendente'}">${statusLbl(p.status)}</span>
              <span class="ped-time">${timeAgo(p.created_at)}</span>
            </div>
          </div>
          <div class="ped-right"><span class="ped-total">R$ ${fmt(p.total)}</span><span style="color:#9ca3af">▾</span></div>
        </div>
        <div class="ped-body" id="pd-${p.id}">
          <div class="tracking-steps">${steps}</div>
          <p class="ped-items-lbl">Itens do pedido</p>
          ${(p.itens_pedido||[]).map(i => `
            <div class="ped-item-row">
              <span>${i.quantidade}× ${esc(i.produtos?.nome||'Produto')}</span>
              <span style="color:#6b7280">R$ ${fmt((i.preco_unitario||0)*i.quantidade)}</span>
            </div>`).join('')}
          <p style="font-size:11px;color:#9ca3af;margin-top:8px">${itens}</p>
        </div>
      </div>`;
  }).join('');
}

function getSteps(status) {
  const all = ['pendente','aceito','preparando','concluido'];
  const labels = { pendente:'Pedido feito', aceito:'Aceito', preparando:'Preparando', concluido:'Pronto ✓' };
  if (status === 'recusado') return `<div class="ts rejected"><div class="ts-dot">✕</div><div class="ts-lbl">Recusado</div></div>`;
  if (status === 'aguardando_pagamento') return `<div class="ts current"><div class="ts-dot">💳</div><div class="ts-lbl">Aguardando pagamento</div></div>`;
  if (status === 'pago') return `<div class="ts current"><div class="ts-dot">✓</div><div class="ts-lbl">Pagamento confirmado</div></div>`;
  const ci = all.indexOf(status);
  return all.map((s,i) => {
    const cls = i < ci ? 'done' : i === ci ? 'current' : '';
    return `<div class="ts ${cls}"><div class="ts-dot">${i < ci ? '✓' : i+1}</div><div class="ts-lbl">${labels[s]}</div></div>`;
  }).join('');
}

function togglePed(id) { const el = document.getElementById(id); if (el) el.classList.toggle('open'); }

// ═══════════════════════════════════════════
// DASHBOARD VENDEDOR
// ═══════════════════════════════════════════
async function loadVendedorDashboard() {
  if (!me || !meVendor) return;
  document.getElementById('vd-banca-nome').textContent = meVendor.nome;

  const today = new Date(); today.setHours(0,0,0,0);
  const { data: peds } = await sb.from('pedidos')
    .select('*, clientes(nome), itens_pedido(quantidade, produtos(nome))')
    .eq('vendedor_id', meVendor.id).gte('created_at', today.toISOString())
    .order('created_at', { ascending: false });

  const pedidos = peds || [];
  const total = pedidos.reduce((s,p) => s + (p.total||0), 0);
  const pendentes = pedidos.filter(p => p.status === 'pendente' || p.status === 'pago').length;
  const concluidos = pedidos.filter(p => p.status === 'concluido').length;

  document.getElementById('vd-status-row').innerHTML = `
    <div class="vd-status-row">
      <div class="vdsr-info">
        <h3>${meVendor.online ? '🟢 Sua banca está online' : '⚫ Sua banca está offline'}</h3>
        <p>${meVendor.online ? 'Clientes podem te encontrar e fazer pedidos' : 'Você não aparece para clientes'}</p>
        ${meVendor.latitude
          ? `<p style="font-size:11px;color:#9ca3af;margin-top:2px">📍 Localização cadastrada</p>`
          : `<p style="font-size:11px;color:#ef4444;margin-top:2px">⚠️ Localização não cadastrada — clique em "Editar loja" para definir</p>`}
      </div>
      <label class="toggle-label" style="margin:0">
        <input type="checkbox" id="vd-toggle" ${meVendor.online ? 'checked':''} onchange="toggleOnline(this.checked)" />
        <span class="toggle-track"></span>
      </label>
    </div>`;

  document.getElementById('vd-stats').innerHTML = `
    <div class="stat-card">
      <div class="st-ico orange">📦</div><p class="st-lbl">Pedidos hoje</p>
      <p class="st-val">${pedidos.length}</p>
      ${pendentes > 0 ? `<div class="st-badge">${pendentes}</div>` : ''}
    </div>
    <div class="stat-card">
      <div class="st-ico green">💰</div><p class="st-lbl">Faturamento</p>
      <p class="st-val" style="font-size:1rem">R$ ${fmt(total)}</p>
    </div>
    <div class="stat-card">
      <div class="st-ico yellow">✅</div><p class="st-lbl">Concluídos</p>
      <p class="st-val">${concluidos}</p>
    </div>`;

  const el = document.getElementById('vd-pedidos-hoje');
  if (pedidos.length === 0) {
    el.innerHTML = `<div class="empty" style="padding:1.5rem 0">
      <div class="empty-ico">📋</div><p class="empty-t">Nenhum pedido hoje</p></div>`;
  } else {
    el.innerHTML = pedidos.slice(0,5).map(p => renderOrderRow(p, true)).join('');
  }
}

async function toggleOnline(val) {
  await sb.from('vendedores').update({ online: val }).eq('id', meVendor.id);
  meVendor.online = val;
  showToast(val ? 'Banca online! Clientes podem te ver.' : 'Banca offline.', val ? 'success' : 'info');
}

// ═══════════════════════════════════════════
// VENDEDOR — PEDIDOS
// ═══════════════════════════════════════════
async function loadVendedorPedidos() {
  const el = document.getElementById('vped-list');
  el.innerHTML = skel(4, '80px');
  const { data } = await sb.from('pedidos')
    .select('*, clientes(nome), itens_pedido(quantidade, produtos(nome))')
    .eq('vendedor_id', meVendor.id).order('created_at', { ascending: false });
  allVPedidos = data || [];
  filterVPedidos('todos', document.querySelector('#page-vendedor-pedidos .stab'));
}

function filterVPedidos(filter, btn) {
  const tabs = document.querySelectorAll('#page-vendedor-pedidos .stab');
  tabs.forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  const lista = filter === 'todos' ? allVPedidos : allVPedidos.filter(p => p.status === filter);
  const el = document.getElementById('vped-list');
  if (!el) return;
  if (lista.length === 0) {
    el.innerHTML = `<div class="empty"><div class="empty-ico">📋</div>
      <p class="empty-t">${filter === 'todos' ? 'Nenhum pedido recebido' : 'Nenhum pedido com este status'}</p></div>`;
    return;
  }
  el.innerHTML = `<div class="card" style="padding:0 16px">` + lista.map(p => renderOrderRow(p, false)).join('') + `</div>`;
}

function renderOrderRow(p, compact) {
  const itens = (p.itens_pedido||[]).map(i => `${i.quantidade}× ${i.produtos?.nome||'Item'}`).join(', ');
  return `
    <div class="order-row">
      <div class="or-info">
        <div class="or-client">
          <span>👤 ${esc(p.clientes?.nome||'Cliente')}</span>
          <span class="badge badge-${p.status}">${statusLbl(p.status)}</span>
        </div>
        <p class="or-items">${esc(itens)}</p>
        <p class="or-time">${timeAgo(p.created_at)}</p>
      </div>
      <div class="or-right">
        <span class="or-total">R$ ${fmt(p.total)}</span>
        ${getVendorActions(p.id, p.status)}
      </div>
    </div>`;
}

function getVendorActions(id, status) {
  if (status === 'pago') return `
    <button class="btn btn-primary btn-sm" onclick="updatePedStatus('${id}','aceito')">Aceitar</button>
    <button class="btn btn-outline btn-sm" style="color:#ef4444;border-color:#fecaca" onclick="updatePedStatus('${id}','recusado')">Recusar</button>`;
  if (status === 'aceito') return `<button class="btn btn-primary btn-sm" onclick="updatePedStatus('${id}','preparando')">Preparando</button>`;
  if (status === 'preparando') return `<button class="btn btn-outline btn-sm" style="color:#15803d;border-color:#bbf7d0;background:#dcfce7" onclick="updatePedStatus('${id}','concluido')">✓ Concluído</button>`;
  return '';
}

async function updatePedStatus(id, status) {
  await sb.from('pedidos').update({ status }).eq('id', id);
  const msgs = { aceito:'Pedido aceito! 👍', preparando:'Marcado como preparando', concluido:'Pedido concluído! ✅', recusado:'Pedido recusado' };
  showToast(msgs[status] || 'Atualizado', status === 'recusado' ? 'warn' : 'success');
  allVPedidos = allVPedidos.map(p => p.id === id ? { ...p, status } : p);
  const activeTab = document.querySelector('#page-vendedor-pedidos .stab.active');
  filterVPedidos(activeTab?.dataset.filter || 'todos', activeTab);
  if (document.getElementById('page-vendedor-dashboard')?.style.display !== 'none') loadVendedorDashboard();
}

// ═══════════════════════════════════════════
// VENDEDOR — PRODUTOS
// ═══════════════════════════════════════════
async function loadVendedorProdutos() {
  const el = document.getElementById('vp-grid');
  el.innerHTML = skel(4, '195px');
  const { data } = await sb.from('produtos').select('*').eq('vendedor_id', meVendor.id).order('nome');
  const prods = data || [];
  if (prods.length === 0) {
    el.innerHTML = `<div class="empty" style="grid-column:1/-1">
      <div class="empty-ico">📦</div><p class="empty-t">Nenhum produto ainda</p>
      <p class="empty-s">Adicione seu primeiro produto ao cardápio.</p>
      <button class="btn btn-primary" onclick="abrirModalProduto(null)">+ Adicionar produto</button></div>`;
    return;
  }
  el.innerHTML = prods.map(p => `
    <div class="pa-card">
      <div class="pa-img">
        ${p.imagem_url ? `<img src="${esc(p.imagem_url)}" alt="${esc(p.nome)}" />` : '🍽'}
        ${!p.disponivel ? `<div class="pa-inactive"><span class="pa-inactive-lbl">Inativo</span></div>` : ''}
      </div>
      <div class="pa-body">
        <p class="pa-name">${esc(p.nome)}</p>
        ${p.descricao ? `<p class="pa-desc">${esc(p.descricao)}</p>` : ''}
        <p class="pa-price">R$ ${fmt(p.preco)}</p>
        <div class="pa-actions">
          <button class="pa-status-btn ${p.disponivel?'on':'off'}" onclick="toggleProd('${p.id}',${p.disponivel})">${p.disponivel?'Ativo':'Inativo'}</button>
          <button class="btn-edit-sm" onclick="abrirModalProduto(${jsonSafe(p)})" title="Editar">✎</button>
          <button class="btn-del-sm" onclick="deletarProd('${p.id}')" title="Excluir">🗑</button>
        </div>
      </div>
    </div>`).join('');
}

function abrirModalProduto(prod) {
  editingProdId = prod?.id || null;
  document.getElementById('mp-titulo').textContent = prod ? 'Editar Produto' : 'Novo Produto';
  document.getElementById('mp-nome').value = prod?.nome || '';
  document.getElementById('mp-desc').value = prod?.descricao || '';
  document.getElementById('mp-preco').value = prod?.preco || '';
  document.getElementById('mp-img').value = prod?.imagem_url || '';
  document.getElementById('mp-disponivel').checked = prod ? prod.disponivel : true;
  document.getElementById('modal-produto').style.display = 'flex';
}

async function salvarProduto() {
  const nome = v('mp-nome'), preco = parseFloat(v('mp-preco'));
  if (!nome || isNaN(preco)) { showToast('Preencha nome e preço', 'error'); return; }
  const payload = { nome, descricao: v('mp-desc'), preco, imagem_url: v('mp-img')||null, disponivel: document.getElementById('mp-disponivel').checked };
  if (editingProdId) {
    const { error } = await sb.from('produtos').update(payload).eq('id', editingProdId);
    if (error) { showToast(error.message,'error'); return; }
    showToast('Produto atualizado!','success');
  } else {
    const { error } = await sb.from('produtos').insert({ ...payload, vendedor_id: meVendor.id });
    if (error) { showToast(error.message,'error'); return; }
    showToast('Produto criado!','success');
  }
  fecharModal('modal-produto'); loadVendedorProdutos();
}

async function toggleProd(id, atual) {
  await sb.from('produtos').update({ disponivel: !atual }).eq('id', id);
  loadVendedorProdutos();
}

async function deletarProd(id) {
  if (!confirm('Remover este produto do cardápio?')) return;
  await sb.from('itens_pedido').delete().eq('produto_id', id);
  const { error } = await sb.from('produtos').delete().eq('id', id);
  if (error) { showToast(error.message, 'error'); return; }
  showToast('Produto removido', 'info');
  loadVendedorProdutos();
}

// ═══════════════════════════════════════════
// RELATÓRIOS
// ═══════════════════════════════════════════
async function loadVendedorRelatorios() {
  const dias = parseInt(document.getElementById('rel-periodo')?.value || '7');
  const statsEl = document.getElementById('rel-stats');
  statsEl.innerHTML = skel(4, '88px');

  const since = new Date(); since.setDate(since.getDate() - (dias-1)); since.setHours(0,0,0,0);
  const { data } = await sb.from('pedidos')
    .select('*, itens_pedido(quantidade, produtos(nome))')
    .eq('vendedor_id', meVendor.id).eq('status', 'concluido').gte('created_at', since.toISOString());
  const peds = data || [];

  const totalRev = peds.reduce((s,p) => s+(p.total||0), 0);
  const totalOrd = peds.length;
  const avg = totalOrd > 0 ? totalRev/totalOrd : 0;
  const prodCounts = {};
  peds.forEach(p => (p.itens_pedido||[]).forEach(i => {
    const n = i.produtos?.nome||'Produto';
    prodCounts[n] = (prodCounts[n]||0) + i.quantidade;
  }));
  const top = Object.entries(prodCounts).sort((a,b)=>b[1]-a[1])[0]?.[0]||'—';

  statsEl.innerHTML = `
    <div class="stat-card"><div class="st-ico green">💰</div><p class="st-lbl">Faturamento</p><p class="st-val" style="font-size:.95rem">R$ ${fmt(totalRev)}</p></div>
    <div class="stat-card"><div class="st-ico orange">📦</div><p class="st-lbl">Pedidos</p><p class="st-val">${totalOrd}</p></div>
    <div class="stat-card"><div class="st-ico blue">📈</div><p class="st-lbl">Ticket Médio</p><p class="st-val" style="font-size:.95rem">R$ ${fmt(avg)}</p></div>
    <div class="stat-card"><div class="st-ico yellow">⭐</div><p class="st-lbl">+ Vendido</p><p class="st-val" style="font-size:.85rem;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">${esc(top)}</p></div>`;

  const days = [];
  for (let i = dias-1; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate()-i); d.setHours(0,0,0,0);
    const str = d.toISOString().split('T')[0];
    const dp = peds.filter(p => p.created_at.split('T')[0] === str);
    days.push({ lbl: d.toLocaleDateString('pt-BR',{weekday:'short',day:'numeric'}), fat: dp.reduce((s,p)=>s+(p.total||0),0), cnt: dp.length });
  }

  if (chartFat) { chartFat.destroy(); chartFat=null; }
  if (chartPed) { chartPed.destroy(); chartPed=null; }
  chartFat = new Chart(document.getElementById('chart-fat'), {
    type:'bar',
    data:{ labels:days.map(d=>d.lbl), datasets:[{ label:'R$', data:days.map(d=>d.fat), backgroundColor:'#FF6B35', borderRadius:7 }] },
    options:{ responsive:true, plugins:{legend:{display:false}}, scales:{y:{ticks:{callback:v=>'R$'+v.toFixed(0)},beginAtZero:true}} }
  });
  chartPed = new Chart(document.getElementById('chart-ped'), {
    type:'line',
    data:{ labels:days.map(d=>d.lbl), datasets:[{ label:'Pedidos', data:days.map(d=>d.cnt), borderColor:'#FF6B35', backgroundColor:'rgba(255,107,53,.1)', fill:true, tension:.4, pointBackgroundColor:'#FF6B35', pointRadius:4 }] },
    options:{ responsive:true, plugins:{legend:{display:false}}, scales:{y:{beginAtZero:true,ticks:{stepSize:1}}} }
  });
}

// ═══════════════════════════════════════════
// HELPERS UI
// ═══════════════════════════════════════════
function showToast(title, type='info', sub='') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<div><p class="t-title">${esc(title)}</p>${sub?`<p class="t-sub">${esc(sub)}</p>`:''}</div>`;
  document.getElementById('toast-wrap').appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

function fecharModal(id) { document.getElementById(id).style.display='none'; editingProdId=null; }
document.addEventListener('keydown', e => {
  if (e.key==='Escape') { fecharModal('modal-produto'); fecharModal('modal-editar-loja'); }
});

function setBtn(id, loading, lbl) {
  const b = document.getElementById(id);
  if (!b) return;
  b.disabled = loading; b.textContent = lbl;
}

function togglePwd(id, btn) {
  const inp = document.getElementById(id);
  inp.type = inp.type==='password' ? 'text' : 'password';
  btn.style.opacity = inp.type==='text' ? '1' : '.5';
}

function v(id) { return (document.getElementById(id)?.value||'').trim(); }

function esc(s) {
  if (!s) return '';
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function fmt(n) { return (parseFloat(n)||0).toFixed(2).replace('.',','); }

function statusLbl(s) {
  return { pendente:'⏳ Pendente', aguardando_pagamento:'💳 Aguardando pagamento', pago:'✅ Pago',
    aceito:'✓ Aceito', preparando:'🍳 Preparando', concluido:'✅ Pronto p/ retirar', recusado:'✕ Recusado' }[s] || s || 'Pendente';
}

function timeAgo(iso) {
  if (!iso) return '';
  const d = (Date.now()-new Date(iso).getTime())/1000;
  if (d < 60) return 'Agora mesmo';
  if (d < 3600) return `${Math.floor(d/60)} min atrás`;
  if (d < 86400) return `${Math.floor(d/3600)}h atrás`;
  return new Date(iso).toLocaleDateString('pt-BR',{day:'2-digit',month:'short'});
}

function skel(n, h) {
  return Array.from({length:n},()=>`<div class="skel" style="height:${h};margin-bottom:10px;border-radius:14px"></div>`).join('');
}

function jsonSafe(obj) {
  return JSON.stringify(obj).replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

// ═══════════════════════════════════════════
// INIT
// ═══════════════════════════════════════════
loadCart();
initAuth();
