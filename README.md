# Comandix

Comandas digitais para bar e restaurante. O garçom lança os pedidos pelo celular, no navegador, e pode instalar o site como app na tela inicial.

- **api/**: backend em Go (só `net/http` da stdlib), banco SQLite em arquivo (`comandix.db`), sem CGO
- **web/**: frontend em Next.js 16 + React 19 + Tailwind 4, visual inspirado no site da FIAP

## Rodando

Requisitos: Go 1.22+ e Node 20+.

```bash
cd web && npm install && cd ..
./dev.sh
```

Abra http://localhost:3000. Na primeira execução o banco é criado com 12 mesas, um cardápio de exemplo e o login **admin / admin123** (troque a senha na tela Equipe).

### No celular

Com o celular na mesma rede Wi-Fi, acesse `http://IP-DO-PC:3000` (descubra o IP com `ip addr`). Para instalar como app:
- **Android/Chrome**: menu ⋮ → "Instalar app" / "Adicionar à tela inicial"
- **iPhone/Safari**: Compartilhar → "Adicionar à Tela de Início"

## Funções

| Função  | Pode |
|---------|------|
| Gerente | tudo: equipe, cardápio, salão, comandas |
| Garçom  | abrir mesa, lançar pedido, marcar entregue, fechar conta |
| Caixa   | igual ao garçom |
| Cozinha | ver mesas/comandas e mudar status dos itens |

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
| GET/POST | `/api/tables` | mesas com resumo da comanda aberta / cria |
| PUT | `/api/tables/{id}` | edita |
| POST | `/api/tables/{id}/open` | abre comanda (ou devolve a já aberta) |
| GET | `/api/orders/{id}` | comanda com itens e total |
| POST | `/api/orders/{id}/items` | `{items: [{product_id, quantity, notes}]}` |
| PATCH | `/api/orders/{id}/items/{itemId}` | `{status}`: pendente, preparando, pronto, entregue, cancelado |
| POST | `/api/orders/{id}/close` | fecha a conta e libera a mesa |

## Configuração

| Variável | Padrão | Onde |
|----------|--------|------|
| `COMANDIX_ADDR` | `:8080` | API |
| `COMANDIX_DB` | `comandix.db` | API |
| `API_URL` | `http://localhost:8080` | web: para onde o Next repassa `/api/*`. **É lido no build**, então em produção defina antes de `npm run build`. |
