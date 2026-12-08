-- ==========================================================================
-- SOLÉRIA — PRÉ-PEDIDOS COM RESERVA DE ESTOQUE E LINK ÚNICO (24h)
-- Execute no SQL Editor do Supabase DE CADA LOJA (o banco onde ficam
-- products e orders). Pode rodar mais de uma vez sem perder dados.
--
-- Compatível com bancos antigos: só exige as colunas básicas de orders
-- (order_number, customer_name, customer_phone, items, subtotal,
-- discount_amount, total_amount, status). As demais (payment_status,
-- amount_paid, balance_due, admin_notes, etc.) são preenchidas apenas se
-- existirem. Nenhuma coluna antiga é criada ou alterada.
--
-- Estoque:
--  * Depois de criar/cancelar, as funções conferem se algum gatilho já baixou
--    ou devolveu as peças. Se não, fazem a baixa/devolução elas mesmas
--    (sem duplicar quando o gatilho já fez).
-- ==========================================================================

-- 1. Colunas novas em orders (só as do pré-pedido)
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS reservation_token TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS reservation_expires_at TIMESTAMPTZ;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS reservation_stock_manual BOOLEAN DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_reservation_token
  ON public.orders(reservation_token) WHERE reservation_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_pre_pedido_expira
  ON public.orders(reservation_expires_at) WHERE status = 'pre_pedido';


-- 2. Funções internas (não são liberadas para o site)

-- 2.1 A coluna existe em orders?
CREATE OR REPLACE FUNCTION public._orders_has_col(p_col TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = p_col
  );
$$;

-- 2.2 Grava uma coluna opcional, se ela existir (valor em texto; o banco converte para o tipo da coluna)
CREATE OR REPLACE FUNCTION public._orders_set_opt(p_id UUID, p_col TEXT, p_val TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public._orders_has_col(p_col) THEN
    EXECUTE format('UPDATE public.orders SET %I = %L WHERE id = $1', p_col, p_val) USING p_id;
  END IF;
END;
$$;

-- 2.3 O gatilho existe em orders?
CREATE OR REPLACE FUNCTION public._orders_has_trigger(p_name TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM pg_trigger
     WHERE tgrelid = 'public.orders'::regclass AND tgname = p_name AND NOT tgisinternal
  );
$$;

-- 2.4 Movimenta o estoque das peças (p_sign = -1 baixa, +1 devolve). Respeita a grade de aros.
CREATE OR REPLACE FUNCTION public._pre_order_move_stock(p_items JSONB, p_sign INT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  item_rec JSONB;
  prod_id UUID;
  qty INT;
  sz TEXT;
  cur_stock INT;
  cur_sizes JSONB;
  aro_qty INT;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN RETURN; END IF;
  FOR item_rec IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    IF (item_rec->>'id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN CONTINUE; END IF;
    prod_id := (item_rec->>'id')::UUID;
    qty := GREATEST(1, COALESCE((item_rec->>'quantity')::INT, 1));
    sz := NULLIF(item_rec->>'size', '');

    SELECT stock, sizes INTO cur_stock, cur_sizes FROM public.products WHERE id = prod_id FOR UPDATE;
    IF NOT FOUND THEN CONTINUE; END IF;

    IF sz IS NOT NULL AND cur_sizes IS NOT NULL AND jsonb_typeof(cur_sizes) = 'object' AND cur_sizes ? sz THEN
      aro_qty := COALESCE((cur_sizes->>sz)::INT, 0);
      cur_sizes := jsonb_set(cur_sizes, ARRAY[sz], to_jsonb(GREATEST(0, aro_qty + p_sign * qty)));
      SELECT COALESCE(SUM((val)::INT), 0) INTO cur_stock
        FROM jsonb_each_text(cur_sizes) AS t(key, val)
       WHERE key NOT LIKE '\_%' AND val ~ '^-?[0-9]+$';
      UPDATE public.products SET sizes = cur_sizes, stock = cur_stock WHERE id = prod_id;
    ELSE
      UPDATE public.products SET stock = GREATEST(0, COALESCE(cur_stock, 0) + p_sign * qty) WHERE id = prod_id;
    END IF;
  END LOOP;
END;
$$;

-- 2.4b Foto do estoque das peças (para conferir se algum gatilho mexeu de verdade)
CREATE OR REPLACE FUNCTION public._pre_order_stock_snapshot(p_items JSONB)
RETURNS JSONB
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_array(p.id, p.stock, p.sizes) ORDER BY p.id), '[]'::jsonb)
    FROM public.products p
   WHERE p.id::TEXT IN (
     SELECT e->>'id' FROM jsonb_array_elements(
       CASE WHEN jsonb_typeof(p_items) = 'array' THEN p_items ELSE '[]'::jsonb END
     ) e
   );
$$;

-- 2.5 Cancela um pré-pedido e garante a devolução das peças
CREATE OR REPLACE FUNCTION public._pre_order_cancel(p_id UUID, p_note TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_before JSONB;
  v_snap   JSONB;
BEGIN
  SELECT to_jsonb(o) INTO v_before
    FROM public.orders o WHERE o.id = p_id AND o.status = 'pre_pedido' FOR UPDATE;
  IF v_before IS NULL THEN RETURN; END IF;

  v_snap := public._pre_order_stock_snapshot(v_before->'items');

  -- Muda o status (se o banco tem gatilho de devolução, ele pode devolver aqui)
  UPDATE public.orders SET status = 'cancelado' WHERE id = p_id;

  -- Se as peças foram reservadas e o estoque não mudou de fato, devolve por aqui
  IF ( COALESCE((v_before->>'reservation_stock_manual')::BOOLEAN, false)
       OR COALESCE((v_before->>'stock_deducted')::BOOLEAN, false) )
     AND public._pre_order_stock_snapshot(v_before->'items') = v_snap THEN
    PERFORM public._pre_order_move_stock(v_before->'items', 1);
  END IF;
  PERFORM public._orders_set_opt(p_id, 'stock_restored', 'true');
  PERFORM public._orders_set_opt(p_id, 'stock_deducted', 'false');

  PERFORM public._orders_set_opt(p_id, 'payment_status', 'cancelado');
  PERFORM public._orders_set_opt(p_id, 'updated_at', now()::TEXT);
  IF public._orders_has_col('admin_notes') THEN
    EXECUTE format(
      'UPDATE public.orders SET admin_notes = TRIM(BOTH E''\n'' FROM COALESCE(admin_notes, '''') || E''\n'' || %L) WHERE id = $1',
      p_note || ' em ' || to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') || '. Peças devolvidas ao estoque.'
    ) USING p_id;
  END IF;
END;
$$;


-- 3. Expira os pré-pedidos vencidos
CREATE OR REPLACE FUNCTION public.expire_pre_orders()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r RECORD;
  n INT := 0;
BEGIN
  FOR r IN
    SELECT id FROM public.orders
     WHERE status = 'pre_pedido'
       AND reservation_expires_at IS NOT NULL
       AND reservation_expires_at < now()
  LOOP
    PERFORM public._pre_order_cancel(r.id, 'Pré-pedido expirado');
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$$;


-- 4. Cancela um pré-pedido pelo painel (botão "Cancelar reserva")
CREATE OR REPLACE FUNCTION public.cancel_pre_order(p_order_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.orders WHERE id = p_order_id AND status = 'pre_pedido') THEN
    RETURN false;
  END IF;
  PERFORM public._pre_order_cancel(p_order_id, 'Reserva cancelada pelo painel');
  RETURN true;
END;
$$;


-- 5. Cria o pré-pedido (usado pelo painel)
--    p_items: [{ id, name, sku, image, size, quantity, price }]
--    Confere o estoque antes de reservar e gera um código de link imprevisível.
CREATE OR REPLACE FUNCTION public.create_pre_order(
  p_order_number   TEXT,
  p_items          JSONB,
  p_customer_name  TEXT,
  p_customer_phone TEXT,
  p_discount       NUMERIC DEFAULT 0,
  p_hours          INT DEFAULT 24,
  p_admin_notes    TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  item_rec   JSONB;
  prod       RECORD;
  qty        INT;
  sz         TEXT;
  available  INT;
  v_subtotal NUMERIC(12,2) := 0;
  v_discount NUMERIC(12,2) := GREATEST(0, COALESCE(p_discount, 0));
  v_total    NUMERIC(12,2);
  v_token    TEXT;
  v_expires  TIMESTAMPTZ;
  v_id       UUID;
  v_snap     JSONB;
  v_manual  BOOLEAN := NOT public._orders_has_trigger('trg_order_stock_deduction');
BEGIN
  PERFORM public.expire_pre_orders();

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Adicione pelo menos uma peça ao pré-pedido.';
  END IF;

  FOR item_rec IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    qty := GREATEST(1, COALESCE((item_rec->>'quantity')::INT, 1));
    sz  := NULLIF(item_rec->>'size', '');

    SELECT id, name, stock, sizes INTO prod
      FROM public.products
     WHERE id = (item_rec->>'id')::UUID;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Peça não encontrada no estoque.';
    END IF;

    IF sz IS NOT NULL AND prod.sizes IS NOT NULL AND jsonb_typeof(prod.sizes) = 'object' AND prod.sizes ? sz THEN
      available := COALESCE((prod.sizes->>sz)::INT, 0);
    ELSE
      available := COALESCE(prod.stock, 0);
    END IF;

    IF available < qty THEN
      RAISE EXCEPTION 'Estoque insuficiente para "%"%: disponível %, pedido %.',
        prod.name, CASE WHEN sz IS NOT NULL THEN ' (aro ' || sz || ')' ELSE '' END, available, qty;
    END IF;

    v_subtotal := v_subtotal + qty * GREATEST(0, COALESCE((item_rec->>'price')::NUMERIC, 0));
  END LOOP;

  v_total   := GREATEST(0, v_subtotal - v_discount);
  v_token   := replace(gen_random_uuid()::TEXT, '-', '') || replace(gen_random_uuid()::TEXT, '-', '');
  v_expires := now() + make_interval(hours => LEAST(GREATEST(COALESCE(p_hours, 24), 1), 168));

  v_snap := public._pre_order_stock_snapshot(p_items);

  -- Só colunas básicas (existem em todas as versões do banco)
  INSERT INTO public.orders (
    order_number, customer_name, customer_phone, items,
    subtotal, discount_amount, total_amount, status,
    reservation_token, reservation_expires_at, reservation_stock_manual
  ) VALUES (
    p_order_number,
    COALESCE(NULLIF(TRIM(p_customer_name), ''), 'Cliente (pré-pedido)'),
    COALESCE(NULLIF(TRIM(p_customer_phone), ''), '-'),
    p_items,
    v_subtotal, v_discount, v_total, 'pre_pedido',
    v_token, v_expires, v_manual
  )
  RETURNING id INTO v_id;

  -- Confere se algum gatilho baixou o estoque de fato; se não, reserva as peças aqui
  IF public._pre_order_stock_snapshot(p_items) = v_snap THEN
    PERFORM public._pre_order_move_stock(p_items, -1);
    UPDATE public.orders SET reservation_stock_manual = true WHERE id = v_id;
  END IF;
  PERFORM public._orders_set_opt(v_id, 'stock_deducted', 'true');

  -- Colunas opcionais (preenchidas só se existirem)
  PERFORM public._orders_set_opt(v_id, 'payment_status', 'aguardando_pagamento');
  PERFORM public._orders_set_opt(v_id, 'payment_method', 'pix');
  PERFORM public._orders_set_opt(v_id, 'amount_paid', '0');
  PERFORM public._orders_set_opt(v_id, 'balance_due', v_total::TEXT);
  PERFORM public._orders_set_opt(v_id, 'admin_notes', NULLIF(TRIM(COALESCE(p_admin_notes, '')), ''));

  RETURN jsonb_build_object(
    'id', v_id,
    'order_number', p_order_number,
    'token', v_token,
    'expires_at', v_expires,
    'total_amount', v_total
  );
END;
$$;


-- 6. Lê o pré-pedido pelo link (usado pela página finalizar.html)
--    Devolve só o necessário para o cliente concluir. Nunca expõe outros pedidos.
CREATE OR REPLACE FUNCTION public.get_pre_order(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  o RECORD;
BEGIN
  IF p_token IS NULL OR length(p_token) < 32 THEN
    RETURN jsonb_build_object('state', 'nao_encontrado');
  END IF;

  PERFORM public.expire_pre_orders();

  SELECT order_number, customer_name, customer_phone, items, subtotal, discount_amount,
         total_amount, status, reservation_expires_at
    INTO o
    FROM public.orders WHERE reservation_token = p_token;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'nao_encontrado');
  END IF;

  IF o.status = 'pre_pedido' THEN
    RETURN jsonb_build_object(
      'state', 'ativo',
      'order_number', o.order_number,
      'customer_name', CASE WHEN o.customer_name = 'Cliente (pré-pedido)' THEN '' ELSE o.customer_name END,
      'customer_phone', CASE WHEN o.customer_phone = '-' THEN '' ELSE o.customer_phone END,
      'items', o.items,
      'subtotal', o.subtotal,
      'discount_amount', o.discount_amount,
      'total_amount', o.total_amount,
      'expires_at', o.reservation_expires_at,
      'server_now', now()
    );
  ELSIF o.status = 'cancelado' THEN
    RETURN jsonb_build_object('state', 'expirado', 'order_number', o.order_number);
  ELSE
    RETURN jsonb_build_object('state', 'concluido', 'order_number', o.order_number);
  END IF;
END;
$$;


-- 7. Conclui o pré-pedido (checkout do cliente)
--    Valores e peças vêm do banco, não do navegador: o cliente não consegue alterar o preço.
--    O estoque não é baixado de novo (já foi reservado na criação).
CREATE OR REPLACE FUNCTION public.finalize_pre_order(p_token TEXT, p_data JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  o RECORD;
  v_method TEXT := COALESCE(NULLIF(p_data->>'payment_method', ''), 'pix');
  v_paid   BOOLEAN := v_method = 'credit_card' AND COALESCE((p_data->>'paid')::BOOLEAN, false);
BEGIN
  PERFORM public.expire_pre_orders();

  SELECT id, order_number, total_amount, items, status INTO o
    FROM public.orders WHERE reservation_token = p_token FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pré-pedido não encontrado.';
  END IF;
  IF o.status <> 'pre_pedido' THEN
    RAISE EXCEPTION 'Este pré-pedido não está mais disponível (expirado ou já concluído).';
  END IF;
  IF COALESCE(TRIM(p_data->>'customer_name'), '') = '' OR COALESCE(TRIM(p_data->>'customer_phone'), '') = '' THEN
    RAISE EXCEPTION 'Informe nome e WhatsApp para concluir.';
  END IF;

  -- Colunas básicas
  UPDATE public.orders SET
    customer_name = TRIM(p_data->>'customer_name'),
    customer_phone = TRIM(p_data->>'customer_phone'),
    -- Cartão só é marcado como pago quando a cobrança no PagBank foi aprovada
    status = CASE WHEN v_paid THEN 'pago' ELSE 'recebido' END,
    reservation_expires_at = NULL
  WHERE id = o.id;

  -- Colunas opcionais (preenchidas só se existirem)
  PERFORM public._orders_set_opt(o.id, 'customer_cpf', NULLIF(TRIM(COALESCE(p_data->>'customer_cpf', '')), ''));
  PERFORM public._orders_set_opt(o.id, 'customer_email', NULLIF(TRIM(COALESCE(p_data->>'customer_email', '')), ''));
  PERFORM public._orders_set_opt(o.id, 'delivery_type', COALESCE(NULLIF(p_data->>'delivery_type', ''), 'entrega'));
  PERFORM public._orders_set_opt(o.id, 'customer_address', COALESCE(p_data->'customer_address', '{}'::jsonb)::TEXT);
  PERFORM public._orders_set_opt(o.id, 'customer_notes', NULLIF(TRIM(COALESCE(p_data->>'customer_notes', '')), ''));
  PERFORM public._orders_set_opt(o.id, 'payment_method', v_method);
  PERFORM public._orders_set_opt(o.id, 'payment_status', CASE WHEN v_paid THEN 'pago' ELSE 'aguardando_pagamento' END);
  PERFORM public._orders_set_opt(o.id, 'amount_paid', CASE WHEN v_paid THEN o.total_amount ELSE 0 END::TEXT);
  PERFORM public._orders_set_opt(o.id, 'balance_due', CASE WHEN v_paid THEN 0 ELSE o.total_amount END::TEXT);
  PERFORM public._orders_set_opt(o.id, 'pagbank_card', COALESCE(p_data->'pagbank_card', '{}'::jsonb)::TEXT);
  PERFORM public._orders_set_opt(o.id, 'updated_at', now()::TEXT);

  RETURN jsonb_build_object(
    'order_number', o.order_number,
    'total_amount', o.total_amount,
    'items', o.items
  );
END;
$$;


-- 8. Permissões
--    Funções internas: só o próprio banco usa (não ficam expostas no site)
REVOKE ALL ON FUNCTION public._orders_set_opt(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._pre_order_move_stock(JSONB, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._pre_order_stock_snapshot(JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._pre_order_cancel(UUID, TEXT) FROM PUBLIC, anon, authenticated;
--    Funções usadas pelo site e pelo painel
GRANT EXECUTE ON FUNCTION public.expire_pre_orders() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_pre_order(UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_pre_order(TEXT, JSONB, TEXT, TEXT, NUMERIC, INT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_pre_order(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_pre_order(TEXT, JSONB) TO anon, authenticated;


-- 9. Limpeza automática a cada 15 minutos (opcional)
--    Só é agendada se a extensão pg_cron estiver ativa no projeto
--    (Supabase: Database > Extensions > pg_cron). Sem ela, os vencidos são
--    cancelados sempre que alguém abre um link ou o painel de pedidos.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'expirar-pre-pedidos';
    PERFORM cron.schedule('expirar-pre-pedidos', '*/15 * * * *', 'SELECT public.expire_pre_orders();');
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
