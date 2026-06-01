// =============================================
// URBAN FOOD — netlify/functions/validar-proximidade.js
// Valida se o cliente está a ≤ 50m do vendedor
// =============================================

const { createClient } = require('@supabase/supabase-js');

const GEO_MAX_DIST = 50; // metros

function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

exports.handler = async function (event) {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ erro: 'Método não permitido' }) };
  }

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, body: JSON.stringify({ erro: 'JSON inválido' }) };
  }

  const { vendedor_id, cliente_lat, cliente_lng } = body;

  if (!vendedor_id) {
    return { statusCode: 400, body: JSON.stringify({ erro: 'vendedor_id obrigatório' }) };
  }
  if (typeof cliente_lat !== 'number' || typeof cliente_lng !== 'number') {
    return { statusCode: 400, body: JSON.stringify({ erro: 'cliente_lat e cliente_lng devem ser números' }) };
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !supabaseKey) {
    console.warn('[validar-proximidade] SUPABASE_SERVICE_ROLE_KEY não configurada');
    return {
      statusCode: 200,
      body: JSON.stringify({ permitido: true, distancia_metros: null, aviso: 'Validação de servidor indisponível' })
    };
  }

  const sb = createClient(supabaseUrl, supabaseKey);

  const { data: vendedor, error } = await sb
    .from('vendedores')
    .select('latitude, longitude, nome')
    .eq('id', vendedor_id)
    .maybeSingle();

  if (error) {
    console.error('[validar-proximidade] Erro Supabase:', error.message);
    return {
      statusCode: 200,
      body: JSON.stringify({ permitido: true, distancia_metros: null, aviso: 'Erro ao consultar localização do vendedor' })
    };
  }

  if (!vendedor) {
    return { statusCode: 404, body: JSON.stringify({ erro: 'Vendedor não encontrado' }) };
  }

  if (vendedor.latitude === null || vendedor.longitude === null) {
    return {
      statusCode: 200,
      body: JSON.stringify({ permitido: true, distancia_metros: null, aviso: 'Vendedor sem localização cadastrada' })
    };
  }

  const distancia = haversine(
    cliente_lat, cliente_lng,
    vendedor.latitude, vendedor.longitude
  );

  const permitido = distancia <= GEO_MAX_DIST;

  return {
    statusCode: 200,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      permitido,
      distancia_metros: Math.round(distancia),
      limite_metros: GEO_MAX_DIST,
      vendedor_nome: vendedor.nome || null
    })
  };
};
