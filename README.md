# Soléria — Haute Joaillerie & Accessoires

> **Plataforma web de alta joalheria:** Catálogo público de luxo para clientes com atendimento WhatsApp com a Carla integrado, acompanhado de um backoffice administrativo completo com gestão de insumos, precificação inteligente, cálculo de margem de lucro em tempo real e grade de aros para anéis.

---

## 📖 Visão Geral

O projeto **Soléria** foi desenvolvido com foco em performance extrema, elegância visual e autonomia total:
- **100% Vanilla (Sem dependências pesadas):** Construído exclusivamente com **HTML5 semântico, CSS3 moderno e JavaScript ES6+ puro**. Não utiliza Node.js no runtime, dispensando compilação, builds pesados ou vulnerabilidades de frameworks.
- **Backend-as-a-Service com Supabase:** Utiliza o Supabase para banco de dados relacional (PostgreSQL), autenticação segura de operadores (Supabase Auth) e armazenamento de fotos (Supabase Storage).
- **Pronto para Cloudflare Pages & Edge Hosting:** Como todo o código é estático, o deploy é instantâneo e possui custo zero de infraestrutura com tempo de resposta global ultra-rápido.

---

## 💎 Principais Funcionalidades

### 1. Catálogo Público de Peças ([`index.html`](index.html))
- **Estética Editorial de Alto Padrão:** Identidade visual sofisticada com paleta baseada em tons quentes, dourado nobre e terracota (`#AB5332`), tipografia clássica e micro-interações fluidas.
- **Filtros e Busca Instantânea:** Filtragem dinâmica por categorias (Anéis, Colares, Brincos, Pulseiras, etc.) e busca textual em tempo real por nome ou descrição.
- **Grade de Aros em Estoque (Anéis):** Exibe para o cliente **apenas os tamanhos (Aro 10 ao 20) que realmente possuem peças disponíveis** (`> 0`), indicando a quantidade de unidades restantes.
- **Modal de Detalhes & Galeria:** Visualização ampliada com suporte a até 6 fotos em alta resolução por peça e troca intuitiva de miniaturas.
- **Atendimento WhatsApp com a Carla:** Ao selecionar um aro e clicar no botão de atendimento, o cliente é direcionado ao WhatsApp da Carla com uma mensagem personalizada já preenchida contendo o nome da joia, valor e o aro selecionado.
- **Proteção Total de Dados Sensíveis:** O catálogo é estritamente restrito pela segurança do banco (RLS) — custos de fabricação, insumos e margem de lucro nunca são transmitidos ao navegador do cliente.

### 2. Dashboard 360° & Central de Inteligência ([`admin.html`](admin.html))
- **Acesso Restrito:** Autenticação bloqueante com e-mail e senha via **Supabase Auth**.
- **Painel Unificado:** Abas dinâmicas *"Visão Geral 360°"* e *"Posição de Estoque & Peças"*.
- **Indicadores Chave de Performance (KPIs em Tempo Real):**
  - **Faturamento Realizado:** Vendas aprovadas e entradas confirmadas.
  - **Vendas deste Mês & Ticket Médio:** Acompanhamento dinâmico de performance comercial.
  - **Capital Investido em Estoque:** $\sum (\text{Custo de Fabricação} + \text{Insumos}) \times \text{Quantidade em Estoque}$.
  - **Base Ativa de Clientes & Taxa de Conversão:** Monitoramento da carteira de compradores.
- **Alertas Financeiros:** Banner inteligente de **Pedidos com Saldo a Receber (Pagamento Parcial)** com botão direto para cobrança/recibo via WhatsApp.
- **Alertas de Estoque Crítico:** Monitoramento de peças esgotadas ou com 1 unidade.
- **Ranking de Clientes VIP:** Top compradoras para relacionamento ativo.
- **Tabela Consolidada de Estoque:** Consulta em tempo real com filtros por status (Ativo/Inativo), busca rápida por SKU ou nome, margens calculadas e exportação em CSV.

### 3. Gestão Completa de Pedidos & Baixa Parcial ([`admin-pedidos.html`](admin-pedidos.html))
- **Novo Pedido Presencial:** Emissão com pré-cadastro por CPF vinculado automaticamente à conta da cliente.
- **Controle de Pagamento & Baixa Parcial:**
  - Registro de entrada/sinal recebido com atalhos (*Zerar*, *50% Entrada*, *Quitar 100%*).
  - Cálculo instantâneo do Saldo Restante a acertar.
  - Status financeiro: `✓ Quitado 100%`, `🟡 Pagamento Parcial` e `Aguardando Pagamento`.
  - Recibo pré-formatado com protocolo e valores disparado no WhatsApp da cliente.
- **Edição Flexível de Preços & Descontos:** Digitação livre no formato brasileiro (`350,00` ou `350.00`), seleção automática com 1 clique e botões de desconto rápido (-5%, -10%, -15%, Zerar).
- **Disparos Automáticos no WhatsApp da Carla:** Notificações em 1 clique para *Pagamento Aprovado*, *Envio & Rastreio*, *Pronto p/ Retirada* e *Pedido Entregue*.
- **Gestão de Rastreamento & Baixa de Estoque Atômica.**

### 4. Cadastro Inteligente de Produtos & Insumos ([`admin-produto.html`](admin-produto.html))
- **Geração Automática de SKU:** Padronização com base nas três primeiras letras da categoria seguidas de numeração sequencial (ex: `ANE-0001`, `COL-0002`).
- **Grade Dinâmica de Aros (Aros 10 ao 20):** Ao selecionar ou digitar a categoria "Anéis", a grade de aros se abre automaticamente. Ao preencher as unidades de cada aro, o **estoque total é somado em tempo real**.
- **Engenharia de Custos ao Vivo:** Permite vincular múltiplos insumos cadastrados à peça (ex: banho de ouro, embalagem de veludo, pedras). O sistema soma o custo da peça + insumos e calcula a margem de lucro unitária instantaneamente conforme o preço de venda é digitado.
- **Upload Automatizado de Imagens:** Envio direto para o **Supabase Storage** no bucket `Fotos Produtos`. O sistema cria e organiza automaticamente as imagens dentro de subpastas nomeadas com o **SKU do produto** (ex: `Fotos Produtos/AN5032/foto-1.jpg`). Também suporta inserção direta de links de imagem.

### 5. Gestão de Matérias-Primas e Insumos ([`admin-insumos.html`](admin-insumos.html))
- Cadastro centralizado de embalagens, metais, gemas e serviços terceirizados.
- Definição de custo unitário e unidade de medida (`un`, `g`, `cm`, `par`, `ml`, etc.).
- Atualização e exclusão com proteção relacional.

### 6. CRM de Clientes ([`admin-clientes.html`](admin-clientes.html))
- Base completa de clientes com histórico de compras, ticket total, endereço de entrega e contato no WhatsApp com a Carla.

---

## 📁 Estrutura do Repositório

```text
soleria/
├── index.html                    # Catálogo público (vitrine)
├── promocoes.html                # Vitrine de peças em promoção
├── rastreio.html                 # Acompanhamento de pedido sem login
├── finalizar.html                # Link do pré-pedido: cliente conclui a reserva em até 24h
├── minha-conta.html              # Área da cliente (CPF + senha)
├── admin.html                    # Login do painel + Dashboard 360° e estoque
├── admin-pedidos.html            # Gestão de pedidos e venda presencial
├── admin-clientes.html           # CRM de clientes
├── admin-produto.html            # Cadastro de produto
├── admin-editar-produto.html     # Edição de produto
├── admin-insumos.html            # Insumos / matérias-primas
├── admin-lotes.html              # Fornecedores e lotes de compra
├── admin-licencas.html           # Licenças white-label (somente no domínio Master)
├── assets/
│   ├── css/
│   │   ├── style.css             # Estilos base compartilhados
│   │   ├── modern.css            # Layout moderno das páginas públicas
│   │   └── admin-modern.css      # Layout moderno do painel
│   ├── js/
│   │   ├── tenant-config.js      # Bootloader white-label (licença, cores, banco da loja)
│   │   ├── supabase.js           # Cliente Supabase e utilitários globais
│   │   ├── layout.js             # Menu, header e WhatsApp das páginas públicas
│   │   ├── catalogo.js / promocoes.js / rastreio.js
│   │   ├── carrinho.js           # Sacola, checkout, PIX e criação de pedidos
│   │   ├── cliente.js            # Login/cadastro da cliente
│   │   ├── pagbank.js            # Cartão via PagBank (Edge Function)
│   │   ├── rich-editor.js        # Editor de descrição do produto
│   │   └── admin-*.js            # Lógica de cada página do painel
│   └── images/                   # logo-simbolo.png (favicon/emblema) e logo-sem-fundo.png
├── supabase/functions/pagbank-charge/  # Edge Function da cobrança no cartão
├── schema_completo_loja_nova.sql       # Banco de uma loja NOVA (white-label)
├── schema_atualizacao_loja_existente.sql # Atualiza o banco de uma loja que já existe
├── supabase_orders.sql                 # RPCs da área da cliente (ver observação abaixo)
├── schema_pre_pedidos.sql              # Pré-pedidos: reserva de estoque e link com validade
├── schema_master_licencas.sql          # Tabela de licenças (somente no Supabase Master)
├── MANUAL_IMPLANTACAO_WHITE_LABEL.md   # Passo a passo para implantar uma nova loja
├── _redirects / .htaccess              # URLs limpas (Cloudflare Pages / Apache)
└── Identidade visual/                  # Arquivos originais da marca
```

---

## 🗄️ Banco de Dados (Supabase)

Os scripts SQL ficam na raiz do projeto. Siga o [MANUAL_IMPLANTACAO_WHITE_LABEL.md](MANUAL_IMPLANTACAO_WHITE_LABEL.md):

1. **Loja nova:** execute `schema_completo_loja_nova.sql` no SQL Editor do Supabase da cliente.
2. **Loja existente:** execute `schema_atualizacao_loja_existente.sql` (não apaga dados).
3. **Área da cliente:** execute também `supabase_orders.sql`. As funções `customer_register`, `customer_sync_checkout`, `customer_update_profile`, `customer_get_orders`, `customer_reset_password` e `record_coupon_usage` ainda **não** estão nos dois scripts acima.
4. **Pré-pedidos (reserva por link):** execute `schema_pre_pedidos.sql` no banco de cada loja.
5. **Supabase Master (licenças):** `schema_master_licencas.sql`, uma única vez.

> ⚠️ As políticas de segurança (RLS) desses scripts ainda estão abertas demais. Veja [RELATORIO_ANALISE_CATALOGO.md](RELATORIO_ANALISE_CATALOGO.md) antes de colocar uma nova loja em produção.

---

## ☁️ Configuração do Storage para Imagens

1. No painel do **Supabase**, abra o menu **Storage**.
2. Crie ou utilize o bucket com o nome: `Fotos Produtos`.
3. Defina o bucket como **Public Bucket** (permitindo que as imagens sejam carregadas diretamente nos navegadores via URL pública).
4. O sistema cria automaticamente a estrutura organizada por SKU durante o upload:
   ```text
   Fotos Produtos/
   ├── AN5032/
   │   ├── an5032_1.jpg
   │   └── an5032_2.jpg
   └── AN5172-3/
       ├── an5172-3_1.jpg
       └── an5172-3_2.jpg
   ```

---

## 🚀 Publicação no Cloudflare Pages

Por se tratar de uma aplicação puramente estática, a hospedagem no **Cloudflare Pages** leva menos de 2 minutos:

1. Acesse o [Cloudflare Dashboard](https://dash.cloudflare.com/) e vá em **Workers & Pages > Pages**.
2. Clique em **Connect to Git** e selecione o repositório `FilipeBurini/soleria`.
3. Defina as configurações de build:
   - **Framework preset:** `None` (ou deixe em branco).
   - **Build command:** *(deixe em branco)*.
   - **Build output directory:** `.` *(ou deixe em branco, pois os arquivos HTML estão na raiz)*.
4. Clique em **Save and Deploy**.
5. Seu site estará publicado mundialmente com HTTPS gratuito, proteção DDoS da Cloudflare e carregamento ultra-rápido.

---

## 🔒 Segurança e Melhores Práticas

- **Credenciais Seguras:** A chave utilizada no front-end (`SUPABASE_ANON_KEY`) é pública por design. Todas as proteções de dados críticos são feitas pelo **RLS no banco de dados**.
- **Sem Exposição de Custos:** As tabelas de `supplies`, `product_supplies` e a view `products_financials` são totalmente bloqueadas para visitantes anônimos.
- **Security Invoker:** A view financeira foi configurada com `security_invoker = true`, garantindo que o PostgreSQL valide a identidade do usuário antes de liberar os dados.

---

## 📄 Licença

Projeto desenvolvido para a marca **Soléria — Haute Joaillerie & Accessoires**. Todos os direitos reservados.
