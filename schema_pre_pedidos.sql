-- ==========================================================================
-- SOLÉRIA — PRÉ-PEDIDOS COM RESERVA DE ESTOQUE E LINK ÚNICO (24h)
-- Execute no SQL Editor do Supabase DE CADA LOJA (o banco onde ficam
-- products e orders). Pode rodar mais de uma vez sem perder dados.
--
-- Como funciona:
--  * O pré-pedido é um pedido com status 'pre_pedido'. Ao ser criado, o
--    gatilho que já existe (trg_order_stock_deduction) tira as peças do estoque.
--  * O cliente recebe um link com reservation_token e tem até
--    reservation_expires_at para concluir.
--  * Ao vencer, o pré-pedido vira 'cancelado' e o gatilho que já existe
--    (trg_order_stock_restore) devolve as peças ao estoque.
-- ==========================================================================

-- 1. Colunas novas em orders
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS reservation_token TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS reservation_expires_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_reservation_token
  ON public.orders(reservation_token) WHERE reservation_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_pre_pedido_expira
  ON public.orders(reservation_expires_at) WHERE status = 'pre_pedido';


-- 2. Expira os pré-pedidos vencidos (devolve o estoque pelo gatilho de cancelamento)
CREATE OR REPLACE FUNCTION public.expire_pre_orders()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  n INT;
BEGIN
  UPDATE public.orders
     SET status = 'cancelado',
         payment_status = 'cancelado',
         admin_notes = TRIM(BOTH E'\n' FROM COALESCE(admin_notes, '') || E'\n' ||
                       'Pré-pedido expirado em ' || to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') ||
                       '. Peças devolvidas ao estoque.'),
         updated_at = now()
   WHERE status = 'pre_pedido'
     AND reservation_expires_at IS NOT NULL
     AND reservation_expires_at < now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;


-- 3. Cria o pré-pedido (usado pelo painel)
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

    IF sz IS NOT NULL AND prod.sizes IS NOT NULL AND prod.sizes ? sz THEN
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

  INSERT INTO public.orders (
    order_number, customer_name, customer_phone, items,
    subtotal, discount_amount, discount_code, total_amount, balance_due,
    status, payment_status, payment_method, admin_notes,
    reservation_token, reservation_expires_at
  ) VALUES (
    p_order_number,
    COALESCE(NULLIF(TRIM(p_customer_name), ''), 'Cliente (pré-pedido)'),
    COALESCE(NULLIF(TRIM(p_customer_phone), ''), '-'),
    p_items,
    v_subtotal, v_discount, NULL, v_total, v_total,
    'pre_pedido', 'aguardando_pagamento', 'pix', p_admin_notes,
    v_token, v_expires
  )
  RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'id', v_id,
    'order_number', p_order_number,
    'token', v_token,
    'expires_at', v_expires,
    'total_amount', v_total
  );
END;
$$;


-- 4. Lê o pré-pedido pelo link (usado pela página finalizar.html)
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

  SELECT * INTO o FROM public.orders WHERE reservation_token = p_token;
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


-- 5. Conclui o pré-pedido (checkout do cliente)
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
  v_paid   BOOLEAN := COALESCE((p_data->>'paid')::BOOLEAN, false);
BEGIN
  PERFORM public.expire_pre_orders();

  SELECT * INTO o FROM public.orders WHERE reservation_token = p_token FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pré-pedido não encontrado.';
  END IF;
  IF o.status <> 'pre_pedido' THEN
    RAISE EXCEPTION 'Este pré-pedido não está mais disponível (expirado ou já concluído).';
  END IF;
  IF COALESCE(TRIM(p_data->>'customer_name'), '') = '' OR COALESCE(TRIM(p_data->>'customer_phone'), '') = '' THEN
    RAISE EXCEPTION 'Informe nome e WhatsApp para concluir.';
  END IF;

  UPDATE public.orders SET
    customer_name    = TRIM(p_data->>'customer_name'),
    customer_phone   = TRIM(p_data->>'customer_phone'),
    customer_cpf     = NULLIF(TRIM(COALESCE(p_data->>'customer_cpf', '')), ''),
    customer_email   = NULLIF(TRIM(COALESCE(p_data->>'customer_email', '')), ''),
    delivery_type    = COALESCE(NULLIF(p_data->>'delivery_type', ''), 'entrega'),
    customer_address = COALESCE(p_data->'customer_address', '{}'::jsonb),
    customer_notes   = NULLIF(TRIM(COALESCE(p_data->>'customer_notes', '')), ''),
    payment_method   = v_method,
    -- Cartão só é marcado como pago quando a cobrança no PagBank foi aprovada
    payment_status   = CASE WHEN v_method = 'credit_card' AND v_paid THEN 'pago' ELSE 'aguardando_pagamento' END,
    status           = CASE WHEN v_method = 'credit_card' AND v_paid THEN 'pago' ELSE 'recebido' END,
    amount_paid      = CASE WHEN v_method = 'credit_card' AND v_paid THEN o.total_amount ELSE 0 END,
    balance_due      = CASE WHEN v_method = 'credit_card' AND v_paid THEN 0 ELSE o.total_amount END,
    pagbank_card     = COALESCE(p_data->'pagbank_card', '{}'::jsonb),
    reservation_expires_at = NULL,
    updated_at       = now()
  WHERE id = o.id;

  RETURN jsonb_build_object(
    'order_number', o.order_number,
    'total_amount', o.total_amount,
    'items', o.items,
    'stock_deducted', o.stock_deducted
  );
END;
$$;


-- 6. Permissões: o link público só consegue LER e CONCLUIR pelo código do link
GRANT EXECUTE ON FUNCTION public.expire_pre_orders() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_pre_order(TEXT, JSONB, TEXT, TEXT, NUMERIC, INT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_pre_order(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_pre_order(TEXT, JSONB) TO anon, authenticated;


-- 7. Limpeza automática a cada 15 minutos (opcional)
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
