# VeloPDV — Sistema Completo de Ponto de Venda & Gestão

PDV completo, rápido e 100% offline com banco de dados **SQLite local** (`data/pdv.db`), zero dependências externas e pronto para uso imediato.

## Como Iniciar

### Opção 1 — Windows (Duplo Clique)
Dê um duplo clique em `iniciar-pdv.bat`. Ele inicia o servidor e abre automaticamente `http://localhost:3000`.

### Opção 2 — Terminal
```bash
npm start
# ou: node server.js
```
Acesse: **http://localhost:3000**

### Requisito
- **Node.js >= 22.5** (usa o módulo nativo `node:sqlite`, sem necessidade de `npm install`).

---

## Logins Padrão
| Perfil | Usuário | Senha | Permissões |
|---|---|---|---|
| **Administrador** | `admin` | `admin123` | Acesso total (configurações, usuários, exclusões, backup) |
| **Operador** | `caixa` | `1234` | PDV, caixa, vendas, clientes, consulta e movimentação |

---

## Funcionalidades Completas

1. **Dashboard Executivo** — Faturamento, ticket médio, lucro estimado do dia, saldo em caixa, alertas de estoque baixo, gráfico dos últimos 7 dias, formas de pagamento, top produtos e últimas vendas.
2. **Frente de Caixa (PDV)**
   - Busca instantânea e suporte a **leitor de código de barras USB**
   - Catálogo visual por categoria com cores
   - Quantidade fracionada (`KG`, `L`, `M`) e unitária
   - Desconto por item e desconto/acréscimo geral (R$ ou %)
   - **Split Payment** (múltiplas formas na mesma venda): Dinheiro (troco automático + atalhos), PIX (chave da loja), Débito, Crédito (1x–12x) e Crediário/Fiado (com limite!)
   - Suspender / recuperar vendas em espera
   - **Cupom não-fiscal** imprimível em **58mm**, **80mm** e **A4**
   - Atalhos: `F2` Buscar/Bipar • `F3` Cliente • `F4` Desconto • `F6` Suspender • `F7` Recuperar • `F8` Limpar • `F9` Finalizar
3. **Produtos & Estoque** — Cadastro completo, geração de **EAN-13 válido**, calculadora bidirecional custo/markup/venda, preço promocional, ajuste rápido, **Kardex completo** por produto, importação e exportação CSV (UTF-8).
4. **Etiquetas com Código de Barras** — Motor vetorial SVG 100% offline (`EAN-13`, `EAN-8`, `CODE-128`), modelos **A4 (Pimaco 3×10, 3×8, Gôndola 2×7)** e **Térmica/Rolo (100×50, 60×40, 50×30, 40×25 mm)**, pular etiquetas usadas na folha A4, pré-visualização em escala real e impressão limpa.
5. **Entradas & Saídas**
   - Lançamento em lote (NF/documento com vários produtos), recálculo de **custo médio ponderado**, lançamento automático no financeiro e atalho direto para **imprimir etiquetas da entrada**
   - Saídas (perda, avaria, vencimento, uso interno, devolução)
   - **Financeiro / Fluxo de Caixa** (receitas, despesas, contas pagas/pendentes, baixa em 1 clique)
   - **Sessões de Caixa** (abertura, sangria, suprimento, fechamento com conferência de quebra/sobra)
6. **Vendas** — Histórico filtrável, detalhes com lucro bruto, reimpressão de cupom e **cancelamento/estorno atômico** (devolve itens ao estoque e estorna financeiro/crediário).
7. **Clientes (Crediário), Fornecedores e Categorias** — Histórico de compras, limite de crédito, recebimento de fiado lançado automaticamente no caixa.
8. **Relatórios** — Faturamento, lucro e margem %, **Curva ABC** com exportação CSV, vendas por forma/categoria/operador, posição e valoração de estoque.
9. **Configurações & Backup** — Dados da loja/cupom, chave PIX, usuários, tema claro/escuro e backup/restauração (`.db` SQLite e `.json`).
