# Relatório de análise do catálogo Soléria (04/12/2026)

Escopo: vitrine pública (`index.html`) e os scripts que ela usa: `tenant-config.js`, `supabase.js`, `cliente.js`, `pagbank.js`, `carrinho.js`, `catalogo.js`, além dos scripts SQL de referência.

**A ligação com o banco não foi alterada.** URLs, chaves, nomes de tabelas, colunas, RPCs e o formato dos dados gravados continuam iguais. Nenhum SQL foi executado.

---

## 1. Erros corrigidos (só no front-end)

| # | Arquivo | Problema | Impacto | Correção |
|---|---------|----------|---------|----------|
| 1 | `carrinho.js` | Os metadados de promoção guardados em `sizes` (`_is_promo`, `_promo_original_price`) entravam na soma do estoque | Uma peça **esgotada** com `_promo_original_price: 129.9` passava como se tivesse ~130 unidades e podia ser vendida | Chaves que começam com `_` agora são ignoradas, como o `catalogo.js` já fazia |
| 2 | `pagbank.js` | Se a Edge Function falhasse, o código devolvia `success: true, status: 'pago'` | Com o PagBank ativado, pedidos seriam marcados como **PAGOS sem cobrar o cartão** | Sem resposta do PagBank, agora retorna erro ("Nenhum valor foi cobrado") |
| 3 | `carrinho.js` | Protocolo `SOL-` com só 5 dígitos aleatórios (90 mil combinações), numa coluna `UNIQUE` | Numa colisão o INSERT falhava, o pedido ficava só no navegador e a loja **não recebia o pedido** | Protocolo com 8 dígitos (relógio + aleatório), mais até 3 novas tentativas em caso de duplicidade. O prefixo `SOL-` foi mantido, então rastreio e painel não mudam |
| 4 | `carrinho.js` | Se a gravação no banco falhasse, a tela mostrava "Pedido Registrado com Sucesso!" | A cliente achava que o pedido tinha sido feito | Agora mostra um aviso e pede para enviar o pedido pelo WhatsApp |
| 5 | `carrinho.js` | Os cupons fixos no código (`BEMVINDA10`, `LUZ15`, `FRETEGRATIS`, `SOLERIA50`) valiam sempre que o RPC `validate_coupon` falhasse | Desconto indevido em **todas as lojas white-label** | Com banco conectado, só o banco valida. Os cupons locais ficam apenas no modo demonstração (sem banco) |
| 6 | `carrinho.js` | Entrega em domicílio aceitava pedido sem CEP, rua ou número | Pedidos sem endereço | Validação obrigatória quando a opção é "Entrega" |
| 7 | `carrinho.js` | `images` em texto JSON (`'["url"]'`) virava o `src` inteiro da foto | Foto quebrada na sacola | Leitura correta de array, JSON ou URL avulsa |
| 8 | `catalogo.js` | `isRing = categoria.includes('an')` | **Gargantilhas**, Pingentes etc. sem aros cadastrados apareciam como "Peça Esgotada" no modal, mesmo com estoque | A peça só é tratada como anel quando tem aros cadastrados |
| 9 | `catalogo.js` | Nome, categoria, foto e descrição do banco eram inseridos sem escapar | XSS: um nome ou descrição com HTML/script executava na vitrine (e uma aspa quebrava o layout) | `escapeHtml` + `safeUrl`, e a descrição em rich text é sanitizada (mantém negrito, itálico, listas e subtítulos) |
| 10 | `catalogo.js` | A mensagem "Catálogo em Preparação" da loja nova era sobrescrita logo em seguida | A loja parceira sem peças via "Nenhuma peça encontrada" | A mensagem personalizada agora aparece |
| 11 | `catalogo.js` | A checagem de gestor logado rodava antes do tenant carregar | Em loja parceira, a sessão era consultada no banco **Master** em vez do banco da loja | Agora aguarda `TENANT_PROMISE` |
| 12 | `supabase.js` / `style.css` | `showToast(..., 'warning')` era usado em vários lugares, mas não tinha estilo | Avisos sem destaque visual | Classe `toast-warning` e `role` de acessibilidade |
| 13 | `catalogo.js` | Os produtos de demonstração não tinham `stock` | No modo demo, todas as peças sem aro apareciam esgotadas | `stock: 5` nos itens de demonstração |

Todos os arquivos passaram em `node --check`. O `index.html` original foi testado e continua carregando as 105 peças sem erros no console.

---

## 2. Riscos de segurança no BANCO (não alterados: precisam da sua decisão)

Encontrados nos scripts `schema_*.sql`. **Não executei nada.** Antes de aplicar qualquer mudança, confira as políticas que estão realmente ativas no Supabase.

### 2.1 CRÍTICO: tabela `licenses` (Supabase Master)
```sql
CREATE POLICY "Master admin full control licenses" ON public.licenses
  FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
```
A chave anon fica pública no `tenant-config.js`. Com ela, **qualquer pessoa pode alterar a `pix_key`, o `supabase_url` ou o `whatsapp_number` de qualquer loja**: o PIX de uma cliente poderia passar a cair na conta de um golpista. O `SELECT` aberto também expõe a lista de todas as lojas, com as chaves delas.

### 2.2 CRÍTICO: tabela `orders` (banco de cada loja)
```sql
CREATE POLICY "allow_all_manage_orders" ON public.orders
  FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
```
Qualquer pessoa pode **ler todos os pedidos** (nome, CPF, telefone, endereço, o que é um problema de LGPD), além de editar e apagar pedidos.

### 2.3 ALTO: tabela `products`
```sql
CREATE POLICY "allow_admin_manage_products" ON public.products
  FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
```
Qualquer pessoa pode mudar preços, estoque ou apagar produtos.

### Caminho sugerido (para testar antes em uma loja de homologação)
- `products`: `SELECT` para `anon`; `INSERT/UPDATE/DELETE` só para `authenticated` (o painel admin já usa login do Supabase Auth).
- `orders`: `INSERT` para `anon`; `SELECT/UPDATE/DELETE` só para `authenticated`. O rastreio e a "Minha Conta" já usam RPCs (`customer_get_orders`, busca por protocolo); confirme que elas são `SECURITY DEFINER` antes de fechar o `SELECT`.
- `licenses`: `SELECT` público só das colunas visuais, via uma *view* ou RPC que não devolva `notes` nem `monthly_fee`. Escrita só para `authenticated` do Master. A função `saveTenantSettingsToMaster` (que hoje grava com a chave anon) precisa passar a usar uma RPC com validação ou uma Edge Function.

### 2.4 Outros pontos de atenção
- **Senha inicial da cliente = 4 primeiros dígitos do CPF** (`cliente.js`), com hash SHA-256 de salt fixo feito no navegador. É fácil de adivinhar. O ideal é obrigar a troca da senha no primeiro acesso ou usar link mágico pelo WhatsApp ou e-mail.
- **O total do pedido é calculado no navegador.** Alguém pode gravar um pedido com o valor que quiser. Hoje isso é mitigado porque a Carla confere no WhatsApp, mas vale validar o total por trigger no banco.
- **O QR Code PIX é gerado por um serviço externo** (`api.qrserver.com`). Funciona, mas envia o código PIX para terceiros. Dá para gerar localmente com uma lib JS.
- **Botão de suporte com número fictício** em `tenant-config.js` (`5511999999999`, na tela de licença suspensa).

---

## 3. Layout novo (oficial)

O layout moderno agora é o oficial em **todas** as páginas. Nenhum ID ou classe usado pelo JavaScript ou pelo `tenant-config.js` foi renomeado, então a ligação com o banco e o white-label continuam iguais.

| Arquivo | O que mudou |
|---------|-------------|
| `index.html` | Substituído pelo layout novo (antigo `index-novo.html`) |
| `promocoes.html`, `rastreio.html`, `minha-conta.html` | Mesmo header, rodapé, barra de anúncios e WhatsApp flutuante da home |
| `admin*.html` (8 páginas) | Classe `mx-admin` + `admin-modern.css`: header escuro, menu em pílulas, cartões arredondados, tabelas, formulários e tela de login novos |
| `assets/css/modern.css` | Estilos das páginas públicas (só valem com `body.mx`) |
| `assets/css/admin-modern.css` | Estilos do painel (só valem com `body.mx-admin`) |
| `assets/js/layout.js` | Menu mobile, sombra do header, links de WhatsApp da loja e foto do hero |
| `promocoes.js` | Mesmas proteções contra HTML malicioso do `catalogo.js` e correção de "anel sem tamanho" |

### Novidades do layout
- Barra de anúncios animada, header translúcido fixo e menu hambúrguer no celular
- Hero editorial com a foto da peça mais recente do banco dentro de um arco, além de selos flutuantes
- Faixa de diferenciais (Ouro 18k, frete, 6x, atendimento)
- Barra de filtros fixa ao rolar, com busca, **ordenação** (recentes, menor/maior preço, A–Z), **contador de peças** e categorias roláveis
- Cards 4:5 com **troca para a 2ª foto no hover** e "Ver detalhes" sobre a imagem
- Skeleton de carregamento no lugar do spinner
- Seção "Cuidados com as joias", CTA de atendimento e rodapé em colunas
- WhatsApp flutuante usando o número e o nome da atendente de cada loja
- Acessibilidade: link "pular para conteúdo", foco visível e respeito a `prefers-reduced-motion`

---

## 4. Limpeza da pasta

Removidos por não serem usados pelo sistema:
- `apresentacao-catalogo.html`, `preview-fontes.html` e `assets/images/preview-sample.jpg`
- 6 logos duplicados em `assets/images/` (ficaram `logo-simbolo.png` e `logo-sem-fundo.png`, que são os usados)
- SQLs avulsos já incorporados aos schemas: `supabase_fix_orders_stock.sql`, `supabase_promocoes.sql`, `supabase_fix_products_permissions.sql` e `supabase_lotes_fornecedores.sql`
- `soleria_homologacao_pagbank.json` (log de homologação) e `PLANO_DE_AJUSTES_E_MELHORIAS.md` (plano antigo)

Mantidos para o white-label: `schema_completo_loja_nova.sql`, `schema_atualizacao_loja_existente.sql`, `schema_master_licencas.sql`, `supabase_orders.sql` e `MANUAL_IMPLANTACAO_WHITE_LABEL.md`.

> ⚠️ **Achado para a etapa de banco:** os dois schemas consolidados **não** têm as funções da área da cliente (`customer_register`, `customer_sync_checkout`, `customer_update_profile`, `customer_get_orders`, `customer_reset_password`, `record_coupon_usage`). Uma loja nova criada só com `schema_completo_loja_nova.sql` fica sem login de cliente. Por isso o `supabase_orders.sql` foi mantido e precisa ser executado também. Na etapa de segurança, o ideal é juntar tudo em um único script, revisando a `customer_authenticate`, que existe nos dois arquivos com versões diferentes.

---

## 5. Ajustes de 05/12/2026

- **Hero:** removidos os balões flutuantes ("Ouro 18k" e "Verniz protetor").
- **Janela da peça:** visual novo. A foto ocupa a coluna inteira, a descrição formatada perde os espaços extras e os botões ficam fixos embaixo.
- **Cadastro e edição de produto:** uma seção por cartão, resumo de lucro escuro e barra "Salvar / Cancelar" fixa no rodapé. IDs mantidos.
- **Paginação:** a vitrine mostra 20 peças por página. Filtro, busca e ordenação voltam para a página 1.
- **Seção "Cuidados" editável:** no personalizador da loja (`admin.html`) e no cadastro de licenças (`admin-licencas.html`). Dá para mudar a chamada, o título (`*palavra*` vira itálico), os 3 cartões ou desligar a seção. Fica salvo em `licenses.care_section`.

> ⚠️ **Para salvar a seção "Cuidados"**, execute uma vez no SQL Editor do Supabase **Master**:
> `ALTER TABLE public.licenses ADD COLUMN IF NOT EXISTS care_section JSONB;`
> Até lá, o editor mostra um aviso e os outros campos continuam salvando normalmente.
- **Destaques da loja editáveis:** barra de anúncios, os 3 números do topo e os 4 diferenciais. Ficam no personalizador e no cadastro de licenças, salvos em `licenses.home_highlights`. Item vazio some, e a grade se ajusta à quantidade de itens visíveis.

> ⚠️ **Para salvar os destaques**, execute também no Supabase **Master**:
> `ALTER TABLE public.licenses ADD COLUMN IF NOT EXISTS home_highlights JSONB;`

---

## 6. Pré-pedido com reserva por link (07/12/2026)

- **Painel de Pedidos → "🔒 Novo Pré-pedido (link)":** escolha as peças (aro, quantidade e preço especial), um desconto opcional e a validade (padrão 24h). As peças saem do estoque na hora, e o painel gera o link com botões "Copiar" e "Enviar no WhatsApp".
- **Cliente (`finalizar.html?r=...`):** vê as peças, o total e a contagem regressiva. Pode entrar na conta (CPF + senha) ou seguir sem senha, e a conta é criada pelo CPF no checkout. Conclui com o mesmo checkout do site (PIX, cartão PagBank ou WhatsApp). O preço vem do banco e o cliente não consegue alterar.
- **Expiração:** ao vencer, o pré-pedido vira "cancelado" e o gatilho existente devolve as peças. Os vencidos são cancelados sempre que alguém abre um link ou a tela de pedidos. Se a extensão `pg_cron` estiver ativa, também a cada 15 minutos.
- **Na lista de pedidos:** filtro "Pré-pedidos", tempo restante e ações "Copiar link", "Enviar no WhatsApp", "+24h" e "Cancelar reserva".
- **Dashboard:** pré-pedidos não contam como venda nem como valor a receber até serem concluídos.

> ⚠️ **Para ativar:** execute `schema_atualizacao_loja_existente.sql` (que agora inclui os pré-pedidos) no SQL Editor do Supabase **de cada loja** (o seu e o da cliente). Até lá, o botão avisa que o recurso não está ativo e o link mostra uma mensagem amigável.

---

## 7. Script único de banco (07/12/2026)

`supabase_orders.sql` e `schema_pre_pedidos.sql` foram incorporados ao `schema_atualizacao_loja_existente.sql`, que virou o script único para qualquer loja:

- Funções da área da cliente na versão usada pelo site (rastreio com `p_query`).
- Não insere mais cupons, fornecedores ou insumos de exemplo em lojas existentes.
- Ao criar `amount_paid`/`balance_due`, preenche com o que o painel já mostrava (pedidos pagos continuam pagos).
- Gatilhos de estoque reescritos para não baixar nem devolver em dobro: a baixa ignora pedidos já baixados, pré-pedidos e cancelados; a devolução ignora quando o painel já devolveu.
- Pedido presencial grava `stock_deducted = true` para o gatilho não baixar de novo (a baixa é do painel, só se marcada).
