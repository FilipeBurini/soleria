-- ==========================================================================
-- SOLÉRIA WHITE-LABEL — ATUALIZAÇÃO COMPLETA DO BANCO DA LOJA (SCRIPT ÚNICO)
-- ==========================================================================
-- Rode este arquivo inteiro no SQL Editor do Supabase de cada loja
-- (o banco onde ficam products e orders). Serve para:
--   • loja que JÁ está funcionando (atualiza sem perder nada);
--   • loja nova, depois do schema_completo_loja_nova.sql.
--
-- O QUE ELE GARANTE:
--   [x] Tabelas e colunas de catálogo, promoções, fornecedores, lotes e insumos
--   [x] Pedidos com pagamento parcial, rastreio, CPF e tipo de entrega
--   [x] Área da cliente: login, cadastro, pedidos, perfil e troca de senha
--   [x] Cupons com validação no banco
--   [x] Baixa e devolução automática de estoque (sem baixar em dobro)
--   [x] Pré-pedidos com reserva de peças e link único
--   [x] Bucket de fotos "Fotos Produtos"
--
-- SEGURANÇA DOS DADOS:
--   • NÃO apaga tabelas, colunas, produtos, clientes, pedidos ou cupons.
--   • Só cria o que falta (IF NOT EXISTS) e atualiza funções e gatilhos.
--   • NÃO insere dados de exemplo (cupons, fornecedores ou insumos de demonstração).
--   • Pode ser rodado várias vezes.
--   • Os únicos DROP são de itens sem dados: políticas de acesso, gatilhos,
--     a view products_financials (é só uma consulta) e a função de rastreio
--     (recriada na hora com o formato atual do site).
-- ==========================================================================


-- 1. HABILITA EXTENSÕES ESSENCIAIS DO POSTGRESQL
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ==========================================================================
-- 2. TABELA DE INSUMOS & BLINDAGEM DE COLUNAS
-- ==========================================================================
CREATE TABLE IF NOT EXISTS public.supplies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  unit_cost NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  unit TEXT NOT NULL DEFAULT 'un',
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.supplies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "allow_all_supplies" ON public.supplies;
CREATE POLICY "allow_all_supplies" ON public.supplies
  FOR ALL TO anon, authenticated
  USING (true) WITH CHECK (true);

-- ==========================================================================
-- 3. TABELA DE FORNECEDORES & LOTES DE COMPRA (CRIA SE NÃO EXISTIR)
-- ==========================================================================
CREATE TABLE IF NOT EXISTS public.vendors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  trade_name TEXT,
  document TEXT,
  phone TEXT,
  email TEXT,
  category TEXT DEFAULT 'Geral',
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_vendors_name ON public.vendors(name);
CREATE INDEX IF NOT EXISTS idx_vendors_category ON public.vendors(category);

ALTER TABLE public.vendors ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "allow_all_vendors" ON public.vendors;
CREATE POLICY "allow_all_vendors" ON public.vendors
  FOR ALL TO anon, authenticated
  USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.purchase_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_code TEXT UNIQUE NOT NULL,
  vendor_id UUID REFERENCES public.vendors(id) ON DELETE SET NULL,
  purchase_date DATE NOT NULL DEFAULT CURRENT_DATE,
  invoice_number TEXT,
  status TEXT NOT NULL DEFAULT 'recebido' CHECK (status IN ('recebido', 'pendente', 'em_transito', 'concluido')),
  total_cost NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  shipping_cost NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_purchase_batches_code ON public.purchase_batches(batch_code);
CREATE INDEX IF NOT EXISTS idx_purchase_batches_vendor ON public.purchase_batches(vendor_id);
CREATE INDEX IF NOT EXISTS idx_purchase_batches_date ON public.purchase_batches(purchase_date);

ALTER TABLE public.purchase_batches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "allow_all_purchase_batches" ON public.purchase_batches;
CREATE POLICY "allow_all_purchase_batches" ON public.purchase_batches
  FOR ALL TO anon, authenticated
  USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.batch_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES public.purchase_batches(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL CHECK (item_type IN ('produto', 'insumo')),
  product_id UUID,
  supply_id UUID REFERENCES public.supplies(id) ON DELETE SET NULL,
  item_name TEXT NOT NULL,
  quantity NUMERIC(10,2) NOT NULL DEFAULT 1,
  unit_cost NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  total_cost NUMERIC(12,2) GENERATED ALWAYS AS (quantity * unit_cost) STORED,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_batch_items_batch_id ON public.batch_items(batch_id);
CREATE INDEX IF NOT EXISTS idx_batch_items_product_id ON public.batch_items(product_id);
CREATE INDEX IF NOT EXISTS idx_batch_items_supply_id ON public.batch_items(supply_id);

ALTER TABLE public.batch_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "allow_all_batch_items" ON public.batch_items;
CREATE POLICY "allow_all_batch_items" ON public.batch_items
  FOR ALL TO anon, authenticated
  USING (true) WITH CHECK (true);

-- Vínculos opcionais em Insumos
ALTER TABLE public.supplies 
  ADD COLUMN IF NOT EXISTS vendor_id UUID REFERENCES public.vendors(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES public.purchase_batches(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_supplies_vendor_id ON public.supplies(vendor_id);
CREATE INDEX IF NOT EXISTS idx_supplies_batch_id ON public.supplies(batch_id);

-- ==========================================================================
-- 4. TABELA DE PRODUTOS & BLINDAGEM COMPLETA DE COLUNAS
-- ==========================================================================
CREATE TABLE IF NOT EXISTS public.products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sku TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT,
  images JSONB DEFAULT '[]'::jsonb,
  sizes JSONB DEFAULT '{}'::jsonb,
  product_cost NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  cost_price NUMERIC(10,2) DEFAULT 0.00,
  sale_price NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  original_price NUMERIC(10,2),
  is_promo BOOLEAN NOT NULL DEFAULT false,
  promo_price NUMERIC(10,2),
  stock INTEGER NOT NULL DEFAULT 0,
  stock_qty INTEGER DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo', 'inativo')),
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- BLINDAGEM DE COLUNAS EM PRODUTOS (Para tabelas que já existiam antes)
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS images JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS sizes JSONB DEFAULT '{}'::jsonb;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS product_cost NUMERIC(10,2) NOT NULL DEFAULT 0.00;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS cost_price NUMERIC(10,2) DEFAULT 0.00;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS original_price NUMERIC(10,2);
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS is_promo BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS promo_price NUMERIC(10,2);
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS stock_qty INTEGER DEFAULT 0;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'ativo';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS vendor_id UUID REFERENCES public.vendors(id) ON DELETE SET NULL;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES public.purchase_batches(id) ON DELETE SET NULL;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now());

-- Índices essenciais para consultas rápidas
CREATE INDEX IF NOT EXISTS idx_products_sku ON public.products(sku);
CREATE INDEX IF NOT EXISTS idx_products_category ON public.products(category);
CREATE INDEX IF NOT EXISTS idx_products_status ON public.products(status);
CREATE INDEX IF NOT EXISTS idx_products_is_promo ON public.products(is_promo);
CREATE INDEX IF NOT EXISTS idx_products_vendor_id ON public.products(vendor_id);
CREATE INDEX IF NOT EXISTS idx_products_batch_id ON public.products(batch_id);

-- Chave estrangeira em batch_items (garantida após tabela products existir)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'batch_items_product_id_fkey'
  ) THEN
    ALTER TABLE public.batch_items 
      ADD CONSTRAINT batch_items_product_id_fkey 
      FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE SET NULL;
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "allow_anon_read_products" ON public.products;
CREATE POLICY "allow_anon_read_products" ON public.products
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "allow_admin_manage_products" ON public.products;
CREATE POLICY "allow_admin_manage_products" ON public.products
  FOR ALL TO anon, authenticated
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "public_read_products" ON public.products;
DROP POLICY IF EXISTS "admin_manage_products" ON public.products;

-- ==========================================================================
-- 5. TABELA DE VÍNCULO: PRODUTO X INSUMOS
-- ==========================================================================
CREATE TABLE IF NOT EXISTS public.product_supplies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID REFERENCES public.products(id) ON DELETE CASCADE,
  supply_id UUID REFERENCES public.supplies(id) ON DELETE RESTRICT,
  quantity NUMERIC(10,4) NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_product_supplies_product_id ON public.product_supplies(product_id);
CREATE INDEX IF NOT EXISTS idx_product_supplies_supply_id ON public.product_supplies(supply_id);

ALTER TABLE public.product_supplies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "allow_all_product_supplies" ON public.product_supplies;
CREATE POLICY "allow_all_product_supplies" ON public.product_supplies
  FOR ALL TO anon, authenticated
  USING (true) WITH CHECK (true);

-- ==========================================================================
-- 6. VIEW CONSOLIDADA DE INDICADORES FINANCEIROS (LUCRO & MARGEM)
-- ==========================================================================
DROP VIEW IF EXISTS public.products_financials;
CREATE VIEW public.products_financials WITH (security_invoker = true) AS
SELECT
    p.id,
    p.sku,
    p.name,
    p.category,
    p.product_cost,
    COALESCE(SUM(s.unit_cost * ps.quantity), 0.00)::numeric(12,2) AS supplies_cost,
    (p.product_cost + COALESCE(SUM(s.unit_cost * ps.quantity), 0.00))::numeric(12,2) AS total_cost,
    p.sale_price,
    (p.sale_price - (p.product_cost + COALESCE(SUM(s.unit_cost * ps.quantity), 0.00)))::numeric(12,2) AS unit_profit,
    p.stock,
    ((p.sale_price - (p.product_cost + COALESCE(SUM(s.unit_cost * ps.quantity), 0.00))) * p.stock)::numeric(12,2) AS total_profit,
    p.status,
    p.sku AS "SKU",
    p.name AS "Nome",
    p.category AS "Categoria",
    p.product_cost AS "Custo produto",
    COALESCE(SUM(s.unit_cost * ps.quantity), 0.00)::numeric(12,2) AS "Custo insumos",
    (p.product_cost + COALESCE(SUM(s.unit_cost * ps.quantity), 0.00))::numeric(12,2) AS "Custo total",
    p.sale_price AS "Preço de venda",
    (p.sale_price - (p.product_cost + COALESCE(SUM(s.unit_cost * ps.quantity), 0.00)))::numeric(12,2) AS "Lucro unitário",
    p.stock AS "Estoque",
    ((p.sale_price - (p.product_cost + COALESCE(SUM(s.unit_cost * ps.quantity), 0.00))) * p.stock)::numeric(12,2) AS "Lucro total do item",
    p.status AS "Status"
FROM
    public.products p
LEFT JOIN
    public.product_supplies ps ON p.id = ps.product_id
LEFT JOIN
    public.supplies s ON ps.supply_id = s.id
GROUP BY
    p.id, p.sku, p.name, p.category, p.product_cost, p.sale_price, p.stock, p.status;

-- ==========================================================================
-- 7. TABELA DE PEDIDOS & BLINDAGEM COMPLETA DE COLUNAS
-- ==========================================================================
CREATE TABLE IF NOT EXISTS public.orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number TEXT UNIQUE NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_email TEXT,
  customer_cpf TEXT,
  delivery_type TEXT NOT NULL DEFAULT 'entrega',
  customer_address JSONB DEFAULT '{}'::jsonb,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  subtotal NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  discount_code TEXT,
  total_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  amount_paid NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  balance_due NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  status TEXT NOT NULL DEFAULT 'recebido',
  payment_method TEXT DEFAULT 'pix',
  payment_status TEXT DEFAULT 'aguardando_pagamento',
  pagbank_card JSONB DEFAULT '{}'::jsonb,
  tracking_code TEXT,
  customer_notes TEXT,
  admin_notes TEXT,
  stock_deducted BOOLEAN DEFAULT false,
  stock_restored BOOLEAN DEFAULT false,
  stock_reserved_in_db BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- BLINDAGEM DE COLUNAS EM ORDERS (Garante campos de baixa parcial, rastreio, CPF, etc.)
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_email TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_cpf TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_type TEXT NOT NULL DEFAULT 'entrega';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_address JSONB DEFAULT '{}'::jsonb;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS discount_code TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_method TEXT DEFAULT 'pix';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_status TEXT DEFAULT 'aguardando_pagamento';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS pagbank_card JSONB DEFAULT '{}'::jsonb;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS tracking_code TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_notes TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS admin_notes TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS stock_deducted BOOLEAN DEFAULT false;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS stock_restored BOOLEAN DEFAULT false;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS stock_reserved_in_db BOOLEAN DEFAULT false;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now());

-- Valor pago / saldo: se a coluna ainda não existe, cria e preenche com o que o
-- painel já mostrava (pedidos pagos continuam pagos, parciais continuam parciais).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'amount_paid') THEN
    ALTER TABLE public.orders ADD COLUMN amount_paid NUMERIC(12,2) NOT NULL DEFAULT 0.00;

    UPDATE public.orders SET amount_paid = COALESCE(total_amount, 0)
     WHERE lower(COALESCE(payment_status, '')) IN ('pago', 'quitado')
        OR lower(COALESCE(status, '')) IN ('confirmado', 'preparacao', 'enviado', 'entregue');

    UPDATE public.orders
       SET amount_paid = substring(admin_notes FROM '\[PAGAMENTO_PARCIAL:\s*pago=([0-9]+(\.[0-9]+)?)')::NUMERIC
     WHERE admin_notes ~* '\[PAGAMENTO_PARCIAL:\s*pago=[0-9]';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'balance_due') THEN
    ALTER TABLE public.orders ADD COLUMN balance_due NUMERIC(12,2) NOT NULL DEFAULT 0.00;

    UPDATE public.orders SET balance_due = GREATEST(0, COALESCE(total_amount, 0) - COALESCE(amount_paid, 0))
     WHERE lower(COALESCE(status, '')) <> 'cancelado';
  END IF;
END $$;


-- Índices de pedidos
CREATE INDEX IF NOT EXISTS idx_orders_order_number ON public.orders(order_number);
CREATE INDEX IF NOT EXISTS idx_orders_customer_phone ON public.orders(customer_phone);
CREATE INDEX IF NOT EXISTS idx_orders_customer_cpf ON public.orders(customer_cpf);
CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_payment_status ON public.orders(payment_status);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON public.orders(created_at DESC);

ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "allow_anon_insert_orders" ON public.orders;
CREATE POLICY "allow_anon_insert_orders" 
ON public.orders FOR INSERT 
TO anon, authenticated 
WITH CHECK (true);

DROP POLICY IF EXISTS "allow_all_manage_orders" ON public.orders;
CREATE POLICY "allow_all_manage_orders" 
ON public.orders FOR ALL 
TO anon, authenticated 
USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "allow_anon_select_orders" ON public.orders;
DROP POLICY IF EXISTS "allow_anon_update_orders" ON public.orders;
DROP POLICY IF EXISTS "admin_all_orders" ON public.orders;
DROP POLICY IF EXISTS "Enable insert for all users" ON public.orders;
DROP POLICY IF EXISTS "Enable read access for all users" ON public.orders;

-- ==========================================================================
-- 8. TABELA DE CLIENTES (CRM E ÁREA DA CLIENTE)
-- ==========================================================================
CREATE TABLE IF NOT EXISTS public.customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cpf TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  password_hash TEXT NOT NULL,
  address JSONB DEFAULT '{}'::jsonb,
  session_token UUID DEFAULT gen_random_uuid(),
  total_orders INT DEFAULT 0,
  total_spent NUMERIC(12,2) DEFAULT 0.00,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Blindagem caso a tabela já existisse
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS address JSONB DEFAULT '{}'::jsonb;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS session_token UUID DEFAULT gen_random_uuid();
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS total_orders INT DEFAULT 0;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS total_spent NUMERIC(12,2) DEFAULT 0.00;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now());

CREATE INDEX IF NOT EXISTS idx_customers_cpf ON public.customers(cpf);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON public.customers(phone);
CREATE INDEX IF NOT EXISTS idx_customers_session_token ON public.customers(session_token);

ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "allow_all_manage_customers" ON public.customers;
CREATE POLICY "allow_all_manage_customers"
ON public.customers FOR ALL
TO anon, authenticated
USING (true) WITH CHECK (true);

-- ==========================================================================
-- 9. TABELA DE CUPONS DE DESCONTO
-- ==========================================================================
CREATE TABLE IF NOT EXISTS public.coupons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percentage', 'fixed')),
  discount_value NUMERIC(10,2) NOT NULL CHECK (discount_value > 0),
  min_order_value NUMERIC(10,2) DEFAULT 0.00,
  max_discount NUMERIC(10,2) DEFAULT NULL,
  usage_limit INT DEFAULT NULL,
  times_used INT DEFAULT 0,
  valid_from TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
  valid_until TIMESTAMPTZ DEFAULT NULL,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Blindagem caso a tabela já existisse
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS min_order_value NUMERIC(10,2) DEFAULT 0.00;
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS max_discount NUMERIC(10,2) DEFAULT NULL;
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS usage_limit INT DEFAULT NULL;
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS times_used INT DEFAULT 0;
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS valid_from TIMESTAMPTZ DEFAULT timezone('utc'::text, now());
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS valid_until TIMESTAMPTZ DEFAULT NULL;
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT true;

CREATE INDEX IF NOT EXISTS idx_coupons_code ON public.coupons(code);
CREATE INDEX IF NOT EXISTS idx_coupons_is_active ON public.coupons(is_active);

ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "allow_all_coupons" ON public.coupons;
CREATE POLICY "allow_all_coupons" ON public.coupons
  FOR ALL TO anon, authenticated
  USING (true) WITH CHECK (true);

-- ==========================================================================
-- 10. GATILHOS DE ESTOQUE (BAIXA AO CRIAR PEDIDO, DEVOLUÇÃO AO CANCELAR)
--     Regras para nunca mexer em dobro:
--     • Baixa só em pedido novo do site que ainda não teve baixa
--       (stock_deducted = false). Pré-pedido e pedido cancelado são ignorados.
--     • Devolve só se o pedido tinha baixa e ninguém devolveu ainda
--       (o painel marca stock_restored = true quando ele mesmo devolve).
-- ==========================================================================

-- 10.1 Movimenta o estoque de uma lista de itens (sinal -1 baixa, +1 devolve)
CREATE OR REPLACE FUNCTION public._order_items_move_stock(p_items JSONB, p_sign INT)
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
    BEGIN
      IF COALESCE(item_rec->>'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN CONTINUE; END IF;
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
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Estoque não ajustado para o item %: %', item_rec->>'id', SQLERRM;
    END;
  END LOOP;
END;
$$;

-- 10.2 Baixa automática ao inserir pedido
CREATE OR REPLACE FUNCTION public.handle_new_order_stock_deduction()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(NEW.stock_deducted, false)
     OR COALESCE(NEW.status, '') IN ('cancelado', 'pre_pedido')
     OR NEW.items IS NULL OR jsonb_typeof(NEW.items) <> 'array' OR jsonb_array_length(NEW.items) = 0 THEN
    RETURN NEW;
  END IF;

  PERFORM public._order_items_move_stock(NEW.items, -1);
  NEW.stock_deducted := true;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_order_stock_deduction ON public.orders;
CREATE TRIGGER trg_order_stock_deduction
BEFORE INSERT ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.handle_new_order_stock_deduction();

-- 10.3 Devolução automática ao cancelar pedido
CREATE OR REPLACE FUNCTION public.handle_order_stock_restoration()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'cancelado'
     AND COALESCE(OLD.status, '') <> 'cancelado'
     AND COALESCE(OLD.stock_deducted, false)
     AND NOT COALESCE(OLD.stock_restored, false)
     AND NOT COALESCE(NEW.stock_restored, false) THEN
    PERFORM public._order_items_move_stock(OLD.items, 1);
    NEW.stock_restored := true;
    NEW.stock_deducted := false;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_order_stock_restore ON public.orders;
CREATE TRIGGER trg_order_stock_restore
BEFORE UPDATE ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.handle_order_stock_restoration();


-- ==========================================================================
-- 11. FUNÇÕES DA ÁREA DA CLIENTE, RASTREIO E CUPONS (usadas pelo site)
-- ==========================================================================

-- O rastreio mudou o nome do parâmetro (p_search -> p_query): recria a função
DROP FUNCTION IF EXISTS public.get_order_tracking(TEXT);

-- 8.1 Autenticação Segura de Cliente (Retorna dados protegidos e session_token sem vazar password_hash)
CREATE OR REPLACE FUNCTION customer_authenticate(
  p_cpf TEXT,
  p_password_hash TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  clean_num TEXT;
  cust RECORD;
  new_token UUID;
BEGIN
  clean_num := regexp_replace(COALESCE(p_cpf, ''), '\D', '', 'g');
  
  IF length(clean_num) != 11 THEN
    RETURN jsonb_build_object('success', false, 'message', 'CPF deve conter 11 dígitos.');
  END IF;

  SELECT * INTO cust FROM customers WHERE cpf = clean_num;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'CPF não encontrado. Crie seu cadastro gratuitamente em instantes!');
  END IF;

  IF cust.password_hash <> p_password_hash THEN
    RETURN jsonb_build_object('success', false, 'message', 'Senha incorreta para o CPF informado.');
  END IF;

  new_token := gen_random_uuid();
  UPDATE customers SET session_token = new_token, updated_at = now() WHERE id = cust.id;

  RETURN jsonb_build_object(
    'success', true,
    'session_token', new_token,
    'customer', jsonb_build_object(
      'id', cust.id,
      'cpf', cust.cpf,
      'name', cust.name,
      'phone', cust.phone,
      'email', COALESCE(cust.email, ''),
      'address', COALESCE(cust.address, '{}'::jsonb),
      'created_at', cust.created_at
    )
  );
END;
$$;

-- 8.2 Cadastro Seguro de Novo Cliente
CREATE OR REPLACE FUNCTION customer_register(
  p_name TEXT,
  p_cpf TEXT,
  p_phone TEXT,
  p_email TEXT,
  p_password_hash TEXT,
  p_address JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  clean_num TEXT;
  new_token UUID;
  created_cust RECORD;
  existing RECORD;
BEGIN
  clean_num := regexp_replace(COALESCE(p_cpf, ''), '\D', '', 'g');

  IF length(clean_num) != 11 THEN
    RETURN jsonb_build_object('success', false, 'message', 'CPF deve conter 11 dígitos.');
  END IF;

  IF length(trim(COALESCE(p_name, ''))) < 3 THEN
    RETURN jsonb_build_object('success', false, 'message', 'Informe seu nome completo.');
  END IF;

  SELECT * INTO existing FROM customers WHERE cpf = clean_num;

  new_token := gen_random_uuid();

  IF FOUND THEN
    -- Atualiza o pré-cadastro existente (gerado presencialmente no admin ou no checkout) com os dados e a senha escolhida pelo cliente
    UPDATE customers SET
      name = trim(p_name),
      phone = trim(COALESCE(p_phone, phone)),
      email = lower(trim(COALESCE(p_email, email))),
      password_hash = p_password_hash,
      address = CASE 
        WHEN p_address IS NOT NULL AND p_address != '{}'::jsonb THEN p_address 
        ELSE address 
      END,
      session_token = new_token,
      updated_at = now()
    WHERE id = existing.id
    RETURNING * INTO created_cust;

    RETURN jsonb_build_object(
      'success', true,
      'is_upgrade', true,
      'message', 'Seu pré-cadastro foi ativado e atualizado com sucesso!',
      'session_token', new_token,
      'customer', jsonb_build_object(
        'id', created_cust.id,
        'cpf', created_cust.cpf,
        'name', created_cust.name,
        'phone', created_cust.phone,
        'email', created_cust.email,
        'address', created_cust.address,
        'created_at', created_cust.created_at
      )
    );
  ELSE
    -- Novo cadastro direto
    INSERT INTO customers (cpf, name, phone, email, password_hash, address, session_token)
    VALUES (
      clean_num,
      trim(p_name),
      trim(COALESCE(p_phone, '')),
      lower(trim(COALESCE(p_email, ''))),
      p_password_hash,
      COALESCE(p_address, '{}'::jsonb),
      new_token
    )
    RETURNING * INTO created_cust;

    RETURN jsonb_build_object(
      'success', true,
      'is_upgrade', false,
      'session_token', new_token,
      'customer', jsonb_build_object(
        'id', created_cust.id,
        'cpf', created_cust.cpf,
        'name', created_cust.name,
        'phone', created_cust.phone,
        'email', created_cust.email,
        'address', created_cust.address,
        'created_at', created_cust.created_at
      )
    );
  END IF;
END;
$$;

-- 8.3 Sincronização Segura a partir do Checkout (Cria ou Atualiza)
CREATE OR REPLACE FUNCTION customer_sync_checkout(
  p_name TEXT,
  p_cpf TEXT,
  p_phone TEXT,
  p_email TEXT,
  p_default_password_hash TEXT,
  p_address JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  clean_num TEXT;
  existing RECORD;
  new_token UUID;
  res_cust RECORD;
  is_new_cust BOOLEAN := false;
BEGIN
  clean_num := regexp_replace(COALESCE(p_cpf, ''), '\D', '', 'g');

  IF length(clean_num) != 11 THEN
    RETURN jsonb_build_object('success', false, 'message', 'CPF inválido.');
  END IF;

  new_token := gen_random_uuid();
  SELECT * INTO existing FROM customers WHERE cpf = clean_num;

  IF FOUND THEN
    UPDATE customers SET
      name = COALESCE(NULLIF(trim(p_name), ''), name),
      phone = COALESCE(NULLIF(trim(p_phone), ''), phone),
      email = COALESCE(NULLIF(lower(trim(p_email)), ''), email),
      address = CASE 
        WHEN p_address IS NOT NULL AND p_address != '{}'::jsonb THEN p_address 
        ELSE address 
      END,
      session_token = new_token,
      updated_at = now()
    WHERE id = existing.id
    RETURNING * INTO res_cust;
  ELSE
    is_new_cust := true;
    INSERT INTO customers (cpf, name, phone, email, password_hash, address, session_token)
    VALUES (
      clean_num,
      COALESCE(NULLIF(trim(p_name), ''), 'Cliente Soléria'),
      trim(COALESCE(p_phone, '')),
      lower(trim(COALESCE(p_email, ''))),
      p_default_password_hash,
      COALESCE(p_address, '{}'::jsonb),
      new_token
    )
    RETURNING * INTO res_cust;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'is_new', is_new_cust,
    'session_token', new_token,
    'customer', jsonb_build_object(
      'id', res_cust.id,
      'cpf', res_cust.cpf,
      'name', res_cust.name,
      'phone', res_cust.phone,
      'email', res_cust.email,
      'address', res_cust.address
    )
  );
END;
$$;

-- 8.4 Busca de Pedidos Autenticada por Sessão da Cliente
CREATE OR REPLACE FUNCTION customer_get_orders(
  p_cpf TEXT,
  p_session_token UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  clean_num TEXT;
  cust RECORD;
  orders_arr JSONB;
  clean_phone TEXT;
BEGIN
  clean_num := regexp_replace(COALESCE(p_cpf, ''), '\D', '', 'g');

  SELECT * INTO cust FROM customers WHERE cpf = clean_num AND session_token = p_session_token;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'Sessão inválida ou expirada.', 'orders', '[]'::jsonb);
  END IF;

  clean_phone := regexp_replace(COALESCE(cust.phone, ''), '\D', '', 'g');

  SELECT COALESCE(jsonb_agg(to_jsonb(o) ORDER BY o.created_at DESC), '[]'::jsonb)
  INTO orders_arr
  FROM orders o
  WHERE o.customer_cpf = clean_num
     OR (length(clean_phone) >= 8 AND regexp_replace(o.customer_phone, '\D', '', 'g') LIKE '%' || right(clean_phone, 8));

  RETURN jsonb_build_object('success', true, 'orders', orders_arr);
END;
$$;

-- 8.5 Atualização Segura de Perfil do Cliente
CREATE OR REPLACE FUNCTION customer_update_profile(
  p_cpf TEXT,
  p_session_token UUID,
  p_name TEXT DEFAULT NULL,
  p_phone TEXT DEFAULT NULL,
  p_email TEXT DEFAULT NULL,
  p_address JSONB DEFAULT NULL,
  p_new_password_hash TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  clean_num TEXT;
  cust RECORD;
  updated_cust RECORD;
BEGIN
  clean_num := regexp_replace(COALESCE(p_cpf, ''), '\D', '', 'g');

  SELECT * INTO cust FROM customers WHERE cpf = clean_num AND session_token = p_session_token;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'Sessão inválida ou expirada.');
  END IF;

  UPDATE customers SET
    name = COALESCE(NULLIF(trim(p_name), ''), name),
    phone = COALESCE(NULLIF(trim(p_phone), ''), phone),
    email = COALESCE(NULLIF(lower(trim(p_email)), ''), email),
    address = COALESCE(p_address, address),
    password_hash = COALESCE(NULLIF(p_new_password_hash, ''), password_hash),
    updated_at = now()
  WHERE id = cust.id
  RETURNING * INTO updated_cust;

  RETURN jsonb_build_object(
    'success', true,
    'customer', jsonb_build_object(
      'id', updated_cust.id,
      'cpf', updated_cust.cpf,
      'name', updated_cust.name,
      'phone', updated_cust.phone,
      'email', updated_cust.email,
      'address', updated_cust.address
    )
  );
END;
$$;

-- 8.6 Consulta Segura de Rastreamento Público (Sem vazar dados sensíveis / LGPD)
CREATE OR REPLACE FUNCTION get_order_tracking(
  p_query TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  clean_q TEXT;
  clean_digits TEXT;
  results JSONB;
BEGIN
  clean_q := upper(trim(COALESCE(p_query, '')));
  clean_digits := regexp_replace(clean_q, '\D', '', 'g');

  IF clean_q = '' THEN
    RETURN jsonb_build_object('success', false, 'orders', '[]'::jsonb);
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'order_number', o.order_number,
        'status', o.status,
        'delivery_type', o.delivery_type,
        'tracking_code', o.tracking_code,
        'items', o.items,
        'subtotal', o.subtotal,
        'discount_amount', o.discount_amount,
        'total_amount', o.total_amount,
        'created_at', o.created_at,
        'updated_at', o.updated_at,
        -- LGPD: Ofusca nome e telefone para proteger privacidade da cliente
        'customer_name', regexp_replace(o.customer_name, '(?<=\b\w{2})\w+', '***', 'g'),
        'customer_phone', CASE 
          WHEN length(regexp_replace(o.customer_phone, '\D', '', 'g')) >= 10 THEN
            '(' || substr(regexp_replace(o.customer_phone, '\D', '', 'g'), 1, 2) || ') *****-' || right(regexp_replace(o.customer_phone, '\D', '', 'g'), 4)
          ELSE 'Protegido'
        END,
        -- Exibe apenas Cidade/Bairro no rastreio público, omitindo rua, número residencial e CPF
        'delivery_city', COALESCE(o.customer_address->>'city', ''),
        'delivery_neighborhood', COALESCE(o.customer_address->>'neighborhood', ''),
        'customer_address', jsonb_build_object(
          'city', COALESCE(o.customer_address->>'city', ''),
          'neighborhood', COALESCE(o.customer_address->>'neighborhood', ''),
          'street', 'Endereço protegido por privacidade',
          'number', '***'
        ),
        'customer_notes', o.customer_notes
      )
      ORDER BY o.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO results
  FROM orders o
  WHERE (clean_q != '' AND (o.order_number ILIKE '%' || clean_q || '%' OR o.tracking_code ILIKE '%' || clean_q || '%'))
     OR (length(clean_digits) >= 8 AND regexp_replace(o.customer_phone, '\D', '', 'g') LIKE '%' || right(clean_digits, 8));

  RETURN jsonb_build_object('success', true, 'orders', results);
END;
$$;

-- 8.7 Redefinição Segura de Senha (mediante validação de CPF e Telefone cadastrado)
CREATE OR REPLACE FUNCTION customer_reset_password(
  p_cpf TEXT,
  p_phone TEXT,
  p_new_password_hash TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  clean_cpf TEXT;
  clean_phone TEXT;
  cust RECORD;
  new_token UUID;
BEGIN
  clean_cpf := regexp_replace(COALESCE(p_cpf, ''), '\D', '', 'g');
  clean_phone := regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g');

  IF length(clean_cpf) != 11 THEN
    RETURN jsonb_build_object('success', false, 'message', 'CPF deve conter 11 dígitos.');
  END IF;

  IF length(clean_phone) < 8 THEN
    RETURN jsonb_build_object('success', false, 'message', 'Informe o WhatsApp ou telefone cadastrado para confirmação de identidade.');
  END IF;

  SELECT * INTO cust FROM customers WHERE cpf = clean_cpf;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'CPF não encontrado. Se você é novo cliente, sua senha padrão são os 4 primeiros dígitos do CPF.');
  END IF;

  -- Valida se os últimos 8 dígitos do telefone conferem com o cadastro
  IF right(regexp_replace(COALESCE(cust.phone, ''), '\D', '', 'g'), 8) <> right(clean_phone, 8) THEN
    RETURN jsonb_build_object('success', false, 'message', 'O telefone informado não confere com o cadastrado neste CPF. Solicite suporte via WhatsApp.');
  END IF;

  new_token := gen_random_uuid();
  UPDATE customers 
  SET password_hash = p_new_password_hash, session_token = new_token, updated_at = now()
  WHERE id = cust.id;

  RETURN jsonb_build_object(
    'success', true,
    'message', 'Senha redefinida com sucesso! Você já pode acessar sua conta com a nova senha.',
    'session_token', new_token
  );
END;
$$;

-- Função RPC para validação e cálculo atômico de cupom
CREATE OR REPLACE FUNCTION validate_coupon(
  p_code TEXT,
  p_subtotal NUMERIC
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_code TEXT;
  v_coupon RECORD;
  v_discount NUMERIC(10,2) := 0.00;
  v_final_total NUMERIC(10,2) := 0.00;
BEGIN
  v_code := upper(trim(COALESCE(p_code, '')));

  IF v_code = '' THEN
    RETURN jsonb_build_object('valid', false, 'message', 'Informe um código de cupom.');
  END IF;

  SELECT * INTO v_coupon 
  FROM coupons 
  WHERE upper(code) = v_code;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', false, 'message', 'Cupom inválido ou não encontrado.');
  END IF;

  IF NOT v_coupon.is_active THEN
    RETURN jsonb_build_object('valid', false, 'message', 'Este cupom não está mais ativo.');
  END IF;

  IF v_coupon.valid_from IS NOT NULL AND now() < v_coupon.valid_from THEN
    RETURN jsonb_build_object('valid', false, 'message', 'Este cupom ainda não é válido.');
  END IF;

  IF v_coupon.valid_until IS NOT NULL AND now() > v_coupon.valid_until THEN
    RETURN jsonb_build_object('valid', false, 'message', 'Este cupom expirou.');
  END IF;

  IF v_coupon.usage_limit IS NOT NULL AND v_coupon.times_used >= v_coupon.usage_limit THEN
    RETURN jsonb_build_object('valid', false, 'message', 'O limite de utilizações deste cupom foi atingido.');
  END IF;

  IF p_subtotal < v_coupon.min_order_value THEN
    RETURN jsonb_build_object(
      'valid', false, 
      'message', format('Este cupom exige um pedido mínimo de R$ %s.', to_char(v_coupon.min_order_value, 'FM999G999D00'))
    );
  END IF;

  IF v_coupon.discount_type = 'percentage' THEN
    v_discount := round((p_subtotal * (v_coupon.discount_value / 100.0)), 2);
    IF v_coupon.max_discount IS NOT NULL AND v_discount > v_coupon.max_discount THEN
      v_discount := v_coupon.max_discount;
    END IF;
  ELSE
    v_discount := v_coupon.discount_value;
  END IF;

  IF v_discount > p_subtotal THEN
    v_discount := p_subtotal;
  END IF;

  v_final_total := p_subtotal - v_discount;

  RETURN jsonb_build_object(
    'valid', true,
    'code', v_coupon.code,
    'discount_type', v_coupon.discount_type,
    'discount_value', v_coupon.discount_value,
    'discount_amount', v_discount,
    'subtotal', p_subtotal,
    'final_total', v_final_total,
    'message', format('Cupom %s aplicado! Desconto de R$ %s concedido.', v_coupon.code, to_char(v_discount, 'FM999G999D00'))
  );
END;
$$;

-- Função RPC para computar uso do cupom após inserção do pedido
CREATE OR REPLACE FUNCTION record_coupon_usage(p_code TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF p_code IS NOT NULL AND trim(p_code) <> '' THEN
    UPDATE coupons 
    SET times_used = times_used + 1 
    WHERE upper(code) = upper(trim(p_code));
  END IF;
END;
$$;

-- Permissões
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL ROUTINES IN SCHEMA public TO anon, authenticated, service_role;


GRANT EXECUTE ON FUNCTION customer_authenticate(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION customer_register(TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION customer_sync_checkout(TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION customer_get_orders(TEXT, UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION customer_update_profile(TEXT, UUID, TEXT, TEXT, TEXT, JSONB, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION get_order_tracking(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION customer_reset_password(TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION validate_coupon(TEXT, NUMERIC) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION record_coupon_usage(TEXT) TO anon, authenticated;
REVOKE ALL ON FUNCTION public._order_items_move_stock(JSONB, INT) FROM PUBLIC, anon, authenticated;

-- ==========================================================================
-- 12. CONFIGURAÇÃO DO BUCKET DE FOTOS NO SUPABASE STORAGE
-- ==========================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'Fotos Produtos',
  'Fotos Produtos',
  true,
  52428800, -- 50MB
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml']
)
ON CONFLICT (id) DO UPDATE SET 
  public = true,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml'];

DROP POLICY IF EXISTS "Public Access Fotos Produtos" ON storage.objects;
CREATE POLICY "Public Access Fotos Produtos"
ON storage.objects FOR SELECT
TO anon, authenticated
USING (bucket_id = 'Fotos Produtos');

DROP POLICY IF EXISTS "Allow Upload Fotos Produtos" ON storage.objects;
CREATE POLICY "Allow Upload Fotos Produtos"
ON storage.objects FOR INSERT
TO anon, authenticated
WITH CHECK (bucket_id = 'Fotos Produtos');

DROP POLICY IF EXISTS "Allow Update Fotos Produtos" ON storage.objects;
CREATE POLICY "Allow Update Fotos Produtos"
ON storage.objects FOR UPDATE
TO anon, authenticated
USING (bucket_id = 'Fotos Produtos');

DROP POLICY IF EXISTS "Allow Delete Fotos Produtos" ON storage.objects;
CREATE POLICY "Allow Delete Fotos Produtos"
ON storage.objects FOR DELETE
TO anon, authenticated
USING (bucket_id = 'Fotos Produtos');

-- ==========================================================================
-- 13. PRÉ-PEDIDOS COM RESERVA DE PEÇAS E LINK ÚNICO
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


-- ==========================================================================
-- PRONTO! Banco atualizado sem apagar nenhum dado.
-- ==========================================================================
