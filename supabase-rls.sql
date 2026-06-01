-- =============================================
-- URBAN FOOD — Políticas RLS do Supabase
-- Execute este SQL no Supabase:
-- Dashboard → SQL Editor → New Query → Cole e execute
-- =============================================

-- ─────────────────────────────────────────────
-- 1. HABILITAR RLS NAS TABELAS
-- ─────────────────────────────────────────────
alter table clientes    enable row level security;
alter table vendedores  enable row level security;
alter table produtos    enable row level security;
alter table pedidos     enable row level security;
alter table itens_pedido enable row level security;

-- ─────────────────────────────────────────────
-- 2. TABELA: clientes
-- ─────────────────────────────────────────────
-- Usuário pode criar seu próprio registro de cliente
create policy "clientes_insert" on clientes
  for insert to authenticated
  with check (id = auth.uid());

-- Usuário pode ver e atualizar apenas seus próprios dados
create policy "clientes_select" on clientes
  for select to authenticated
  using (id = auth.uid());

create policy "clientes_update" on clientes
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- ─────────────────────────────────────────────
-- 3. TABELA: vendedores
-- ─────────────────────────────────────────────
-- Qualquer pessoa autenticada pode visualizar vendedores (para o dashboard de clientes)
create policy "vendedores_select" on vendedores
  for select to authenticated
  using (true);

-- Vendedor pode criar apenas seu próprio perfil
create policy "vendedores_insert" on vendedores
  for insert to authenticated
  with check (id = auth.uid());

-- Vendedor pode atualizar apenas seu próprio perfil
create policy "vendedores_update" on vendedores
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- Vendedor pode excluir apenas seu próprio perfil
create policy "vendedores_delete" on vendedores
  for delete to authenticated
  using (id = auth.uid());

-- ─────────────────────────────────────────────
-- 4. TABELA: produtos
-- ─────────────────────────────────────────────
-- Qualquer pessoa autenticada pode ver produtos disponíveis
create policy "produtos_select" on produtos
  for select to authenticated
  using (true);

-- Vendedor pode inserir produtos apenas na sua própria banca
create policy "produtos_insert" on produtos
  for insert to authenticated
  with check (vendedor_id = auth.uid());

-- Vendedor pode atualizar apenas seus próprios produtos
create policy "produtos_update" on produtos
  for update to authenticated
  using (vendedor_id = auth.uid())
  with check (vendedor_id = auth.uid());

-- Vendedor pode excluir apenas seus próprios produtos
create policy "produtos_delete" on produtos
  for delete to authenticated
  using (vendedor_id = auth.uid());

-- ─────────────────────────────────────────────
-- 5. TABELA: pedidos
-- ─────────────────────────────────────────────
-- Cliente pode criar pedidos como ele mesmo
create policy "pedidos_insert" on pedidos
  for insert to authenticated
  with check (cliente_id = auth.uid());

-- Cliente vê seus próprios pedidos; vendedor vê pedidos recebidos na sua banca
create policy "pedidos_select" on pedidos
  for select to authenticated
  using (
    cliente_id = auth.uid()
    or vendedor_id = auth.uid()
  );

-- Cliente pode atualizar (ex: cancelar) seus próprios pedidos
-- Vendedor pode atualizar status de pedidos da sua banca
create policy "pedidos_update" on pedidos
  for update to authenticated
  using (
    cliente_id = auth.uid()
    or vendedor_id = auth.uid()
  );

-- Cliente pode excluir pedidos aguardando pagamento (limpeza de órfãos)
create policy "pedidos_delete" on pedidos
  for delete to authenticated
  using (cliente_id = auth.uid());

-- ─────────────────────────────────────────────
-- 6. TABELA: itens_pedido
-- ─────────────────────────────────────────────
-- Cliente pode inserir itens em pedidos que pertencem a ele
create policy "itens_pedido_insert" on itens_pedido
  for insert to authenticated
  with check (
    exists (
      select 1 from pedidos
      where pedidos.id = itens_pedido.pedido_id
        and pedidos.cliente_id = auth.uid()
    )
  );

-- Cliente e vendedor podem ver os itens dos pedidos deles
create policy "itens_pedido_select" on itens_pedido
  for select to authenticated
  using (
    exists (
      select 1 from pedidos
      where pedidos.id = itens_pedido.pedido_id
        and (pedidos.cliente_id = auth.uid() or pedidos.vendedor_id = auth.uid())
    )
  );

-- Cliente pode excluir itens dos seus próprios pedidos (limpeza de órfãos)
create policy "itens_pedido_delete" on itens_pedido
  for delete to authenticated
  using (
    exists (
      select 1 from pedidos
      where pedidos.id = itens_pedido.pedido_id
        and pedidos.cliente_id = auth.uid()
    )
  );

-- ─────────────────────────────────────────────
-- NOTA: O webhook do Mercado Pago usa a SUPABASE_SERVICE_ROLE_KEY
-- que tem permissão total e ignora o RLS — não precisa de política especial.
-- Confirme que a variável SUPABASE_SERVICE_ROLE_KEY está configurada
-- nas variáveis de ambiente do Netlify (nunca exponha ela no frontend).
-- ─────────────────────────────────────────────
