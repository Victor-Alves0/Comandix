# Comandix

Comandas digitais para bar e restaurante. O garçom lança os pedidos pelo celular, no navegador, e pode instalar o site como app na tela inicial.

- **api/**: backend em Go (só `net/http` da stdlib), banco SQLite em arquivo (`comandix.db`), sem CGO
- **web/**: frontend em React 19 + Vite + Tailwind 4, visual inspirado no site da FIAP (mesma base do Yaprova)

O build do frontend é embutido no executável Go: no restaurante roda **um programa só**, sem Node e sem
precisar de internet. Os celulares acessam pela rede Wi-Fi local.

## Rodando

Requisitos para desenvolver: Go 1.22+ e Node 20+.

```bash
cd web && npm install && cd ..
./dev.sh        # desenvolvimento: API em :8080 + Vite com recarga instantânea em :5173
./build.sh      # gera api/comandix-api com o site embutido (./build.sh windows gera também o .exe)
```

Para usar de verdade, rode só o executável gerado:

```bash
cd api && ./comandix-api     # abre em http://localhost:8080
```

Na primeira execução o banco é criado com 100 mesas, um cardápio de exemplo e o login **admin / admin123**
(troque a senha na tela Equipe).

### No celular

Com o celular no mesmo Wi-Fi, acesse `http://IP-DO-PC:8080` (ou `:5173` no modo dev). Para instalar como app:
- **Android/Chrome**: menu ⋮ → "Instalar app" / "Adicionar à tela inicial"
- **iPhone/Safari**: Compartilhar → "Adicionar à Tela de Início"

## Mesas

O salão não tem cadastro de mesa por mesa: o gerente define a **quantidade** (padrão 100, até 9999) na tela
Salão e as mesas são numeradas de 1 até ela. O garçom digita o número na tela inicial e já cai na comanda.
Não é possível reduzir o salão abaixo de uma mesa que esteja aberta.

## Cardápio e equipe

- Produto **desativado** some na hora da lista dos garçons, e a API recusa lançá-lo mesmo que alguma tela
  ainda esteja com a lista antiga. Itens já lançados guardam nome e preço do momento do pedido.
- Funcionário **desativado** perde o acesso na hora: a API confere o cadastro a cada requisição.

## Módulos

No PC (PDV) a navegação é uma barra lateral, que abre ao passar o mouse e pode ser fixada aberta. No
celular é uma barra embaixo com um botão Menu. Cada funcionário só vê o que a função dele usa.

| Módulo | Telas | Quem vê |
|--------|-------|---------|
| **Mesas** | Mesas (digitar o número e ir), Pedidos (o que falta servir), Contas (fechamento) | Mesas e Pedidos: gerente, caixa, garçom · Contas: gerente, caixa |
| **Gestão** | Produtos, Funcionários, Impressoras, Salão (quantidade de mesas) | gerente |
| **Relatórios** | Vendas, Metas (diária e mensal), Histórico de contas | gerente |
| **Cozinha** | Pedidos (novos) → Ordem (em preparo) → Entrega (prontos) | gerente, cozinha |

**Dados financeiros ficam com gerente e caixa.** A API não envia totais nem valores das comandas para
garçom e cozinha, e só caixa e gerente fecham contas (com forma de pagamento e troco). Produtos com
"vai para a cozinha" desligado (chopp, refrigerante) não aparecem na tela da cozinha.

## API

Todas as rotas (exceto login) pedem `Authorization: Bearer <token>`.

| Método | Rota | Descrição |
|--------|------|-----------|
| POST | `/api/auth/login` | `{username, password}` → `{token, user}` |
| GET | `/api/auth/me` | usuário logado |
| GET/POST | `/api/employees` | lista / cria funcionário (gerente) |
| PUT | `/api/employees/{id}` | edita, troca senha, desativa |
| GET/POST | `/api/products` | lista (`?all=1` inclui inativos) / cria |
| PUT | `/api/products/{id}` | edita |
| GET/PUT | `/api/settings` | `{table_count}`: quantidade de mesas do salão (PUT só gerente) |
| GET | `/api/tables` | `{count, open: [...]}`: total de mesas e as que estão em atendimento |
| GET | `/api/tables/{n}` | mesa `n` com a comanda aberta (ou `order: null`) |
| POST | `/api/tables/{n}/open` | abre comanda na mesa `n` (ou devolve a já aberta) |
| GET | `/api/orders?from&to` | contas fechadas no período (caixa/gerente) |
| GET | `/api/orders/{id}` | comanda com itens (valores só para caixa/gerente) |
| POST | `/api/orders/{id}/items` | `{items: [{product_id, quantity, notes}]}` |
| PATCH | `/api/orders/{id}/items/{itemId}` | `{status}`: pendente, preparando, pronto, entregue, cancelado |
| POST | `/api/orders/{id}/close` | `{payment_method}`: dinheiro, pix, credito, debito (caixa/gerente) |
| GET | `/api/items` | itens ainda não entregues das comandas abertas (`?kitchen=1`: só cozinha) |
| GET | `/api/reports/sales?from&to` | faturamento, ticket médio, por dia, produto, garçom e pagamento |
| GET/PUT | `/api/goals` | metas diária e mensal + vendido hoje e no mês |
| GET/POST/PUT | `/api/printers` | impressoras térmicas por setor (cozinha, bar, caixa) |

## Configuração

| Variável | Padrão | Descrição |
|----------|--------|-----------|
| `COMANDIX_ADDR` | `:8080` | endereço/porta do servidor |
| `COMANDIX_DB` | `comandix.db` | arquivo do banco SQLite |
