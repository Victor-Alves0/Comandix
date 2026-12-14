# Comandix

**Sistema de comandas digitais e gestão operacional para bares e restaurantes, com funcionamento em rede local.**

![Go](https://img.shields.io/badge/Go-backend-00ADD8)
![React](https://img.shields.io/badge/React-19-61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-frontend-3178C6)
![SQLite](https://img.shields.io/badge/SQLite-database-003B57)
![Testes](https://github.com/Victor-Alves0/Comandix/actions/workflows/testes.yml/badge.svg)

[Instalação](#rodando) · [Testes](#testes) · [Módulos](#módulos) · [API](#api) · [Segurança](SECURITY.md)

## Visão geral

O Comandix centraliza o atendimento, a produção e o fechamento de contas. O garçom registra pedidos pelo celular; a equipe de produção acompanha os itens e o caixa finaliza as comandas. O sistema não depende de internet durante a operação local.

### Funcionalidades

- Comandas digitais, mesas, cardápio e gestão de funcionários.
- Fluxo de produção por áreas e acompanhamento dos pedidos.
- Controle de acesso por função, caixa, relatórios e metas.
- Impressão térmica ESC/POS em rede, registro de falhas e reimpressão.
- Backups locais, diagnóstico e instaladores para Windows e Linux.
- Interface web responsiva instalável no celular (PWA).

## Arquitetura

```mermaid
flowchart LR
    A[Celular / navegador] -->|HTTP ou HTTPS local| B[Servidor Go]
    C[PDV / navegador] --> B
    B --> D[(SQLite)]
    B --> E[Impressoras ESC/POS]
    B --> F[Frontend React embutido]
```

| Camada | Tecnologias |
| --- | --- |
| Backend | Go, net/http, SQLite via modernc.org/sqlite |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4 |
| Testes | Go, Vitest, Playwright |
| Distribuição | GitHub Actions, scripts shell, instalador Windows |

O frontend compilado é incorporado ao executável Go. A instalação final não exige Node.js ou Go no computador do restaurante.

## Estrutura do repositório

```text
api/          Backend, persistência e testes
web/          Frontend e testes de navegador
deploy/       Instaladores e integração com o sistema operacional
.github/      Workflows de testes e releases
```

> Projeto destinado à operação em rede local confiável. Não exponha o servidor diretamente à internet. Consulte a [política de segurança](SECURITY.md) antes de instalar.

## Rodando

Requisitos para desenvolver: Go 1.27.3 (conforme api/go.mod) e Node.js 24 (versão usada no CI).

```bash
cd web && npm install && cd ..
./dev.sh        # desenvolvimento: API em :8080 + Vite com recarga instantânea em :5173
./build.sh      # gera api/comandix-api com o site embutido (./build.sh windows gera também o .exe)
```

### Instalar no computador do restaurante (Linux)

Para gerar uma versão nova: **Actions → Gerar release → Run workflow** no GitHub. A release sai com os
instaladores `Comandix-instalar-linux-amd64.run` e `-arm64` (Raspberry Pi). Para gerar aqui mesmo: `./empacotar.sh`.

Baixe o `.run` no outro computador e rode, sem sudo:

```bash
sh Comandix-instalar-linux-amd64.run
```

Ele instala para o usuário atual e não precisa de internet nem de Go/Node:

- **Comandix** no menu de aplicativos: liga o servidor e abre a tela numa janela própria (Chrome/Chromium,
  ou o navegador padrão). Com o botão direito no atalho: Reiniciar e Parar.
- Comando `comandix` no terminal: `comandix iniciar | parar | reiniciar | status | log | servidor | ajuda`.
  O `status` mostra o endereço para os celulares.
- Os dados (banco, backups automáticos e log) ficam em `~/.local/share/comandix/dados`. Rodar um
  instalador mais novo atualiza o programa e mantém os dados, e se estiver ligado ele volta ligado.
- Ligar junto com o computador é opcional e começa desligado: `comandix iniciar-sozinho ligar`
  (ou `desligar`). Usa o systemd do usuário, liga quando ele entra na sessão e volta se o programa cair.
- O gerente desliga pelo próprio sistema (Sair → Desligar sistema). Para ligar de novo: `comandix`.
- Outra porta: `PORTA=8081` em `~/.config/comandix/comandix.conf`.
- `comandix desinstalar` remove o programa e o atalho; os dados ficam.

Se o firewall estiver ativo, os celulares só acessam depois de liberar a porta 8080. O instalador
avisa e mostra o comando, mas não mexe no firewall.

Se a porta 8080 estiver com outro programa, o Comandix passa para a próxima livre (até 8099) e guarda
a escolha. Se quem está nela é o próprio Comandix, só abre a tela.

### Windows

Rode `Comandix-instalar-windows.exe` (Windows 10 ou mais novo, 64 bits). Não precisa de administrador.

- No Menu Iniciar: **Comandix** (liga e abre a tela), **Parar Comandix** e **Endereço para os celulares**.
- Os dados ficam em `%LOCALAPPDATA%\Comandix\dados`: atualizar ou desinstalar não apaga.
- Ligar junto com o Windows é opcional e começa desmarcado no instalador.
- Na primeira vez, o Windows pergunta se libera o acesso à rede: permita em **redes privadas** para os celulares acessarem.
- O instalador não é assinado: o SmartScreen pode avisar; use "Mais informações" → "Executar assim mesmo".

Para testar o executável direto, sem instalar: `cd api && ./comandix-api` (abre em http://localhost:8080).

Na primeira execução o banco é criado com 100 mesas, um cardápio de exemplo e o login **admin / admin123**
(altere imediatamente a senha na tela Equipe, antes de permitir acesso de outros dispositivos).

### No celular

Com o celular no mesmo Wi-Fi, acesse `https://IP-DO-PC:8080` (o `http://` segue funcionando na mesma porta) e aceite o aviso do certificado, que é local. Para instalar como app:
- **Android/Chrome**: menu ⋮ → "Instalar app" / "Adicionar à tela inicial"
- Se a instalação não aparecer ou o aviso incomodar: baixe `/comandix-ca.crt` e instale nas configurações do Android como certificado de CA. Ele só vale para endereços de rede local. Certificados ficam em `tls/`, ao lado do banco.
- **iPhone/Safari**: Compartilhar → "Adicionar à Tela de Início"

## Testes

```bash
./testar.sh          # tudo: API, front-end e navegador (uns 2 minutos)
./testar.sh rapido   # só API e front-end (uns 15 segundos)
./testar.sh corridas # API com o detector de corridas do Go
```

Os testes usam bancos temporários e nunca tocam nos dados reais. A cada envio para a `main`, o GitHub roda tudo em Actions → Testes.

- `api/*_test.go`: servidor e SQLite de verdade. Permissões lidas das próprias rotas, dinheiro, caixa, transferências, produção, impressora falsa por TCP, backup, HTTPS e concorrência.
- `web/src/**/*.test.*`: regras e componentes (Vitest).
- `web/e2e/`: fluxos completos no navegador, em computador e celular (Playwright).

## Debug

Em Gestão → Geral → Abrir o Debug (só gerente): tempo de cada endpoint no servidor e no aparelho, do clique até
a ação terminar, telas, impressões, histórico com filtros, erros e estado do sistema. Fica em `comandix-debug.db`,
ao lado do banco, guarda os últimos 300 mil registros e não grava o corpo das requisições (senhas ficam de fora).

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
| **Mesas** | Mesas (digitar o número e ir), Contas (fechamento) | Mesas: gerente, caixa, garçom · Contas: gerente, caixa |
| **Gestão** | Produtos, Funcionários, Impressoras, Salão (quantidade de mesas) | gerente |
| **Relatórios** | Vendas, Metas (diária e mensal), Histórico de contas, Transferências | gerente |
| **Produção** | Solicitados → Preparando → Histórico (ao ficar pronto, o garçom é avisado e marca a entrega na mesa); recusar item e chamar garçom. Áreas (Cozinha, Churrasqueira…) criadas em Geral, com produtos e funcionários atribuídos | gerente, produção |

**Dados financeiros ficam com gerente e caixa.** A API não envia totais nem valores das comandas para
garçom e produção, e só caixa e gerente fecham contas (com forma de pagamento e troco). Produtos com
sem "Local de produção" (chopp, refrigerante) não têm estados nem aparecem na tela de produção. Com vários locais (ex.: Cozinha + Churrasqueira), cada um faz a sua parte e o garçom é avisado quando todos terminam. Impressora e local são independentes.

## Impressoras

Impressoras térmicas de rede (ESC/POS: Elgin i7/i9, Bematech MP-4200, Epson TM-T20, Tanca…), cadastradas
pelo IP em **Gestão → Impressoras** (porta 9100 por padrão; papel de 58 ou 80 mm).

- **Pedidos:** cada produto escolhe em quais impressoras sai, uma ou várias (duas cozinhas, cozinha + bar…).
  A via de produção (estilo "Destaque") leva a área em faixa preta, a **mesa gigante**, data e hora, quem tirou,
  `quantidade PRODUTO` em altura dupla (sem negrito) e a
  **OBS** de cada item logo abaixo.
- **Contas:** impressoras marcadas para contas recebem a pré-conta (botão no fechamento) e o comprovante ao
  fechar a mesa.
- O pedido é salvo antes de imprimir: se uma impressora estiver fora do ar, o garçom é avisado na hora e pode
  **reimprimir**; todas as impressões ficam registradas na tela de Impressoras (com reimpressão).
- Acentos saem na página de código 850. O IP da impressora aparece na folha de autoteste (em geral, ligando-a
  com o botão de avanço de papel pressionado).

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
| POST | `/api/tables/{n}/items` | lança o primeiro pedido da mesa `n`: é ele que abre a comanda (ou entra na já aberta) |
| GET | `/api/orders?from&to` | contas fechadas no período (caixa/gerente) |
| GET | `/api/orders/{id}` | comanda com itens (valores só para caixa/gerente) |
| POST | `/api/orders/{id}/items` | `{items: [{product_id, quantity, notes}]}` |
| PATCH | `/api/orders/{id}/items/{itemId}` | `{status}`: pendente, preparando, pronto, entregue, cancelado |
| POST | `/api/orders/{id}/close` | `{payment_method}`: dinheiro, pix, credito, debito (caixa/gerente) |
| GET | `/api/items` | itens ainda não entregues das comandas abertas (`?kitchen=1`: só cozinha) |
| GET | `/api/reports/sales?from&to` | faturamento, ticket médio, por dia, produto, garçom e pagamento |
| GET/PUT | `/api/goals` | metas diária e mensal + vendido hoje e no mês |
| GET/POST/PUT | `/api/printers` | impressoras (IP, papel, pedidos/contas, `product_ids` que saem nela) |
| POST | `/api/printers/{id}/test` | imprime uma página de teste |
| GET | `/api/print-jobs` | últimas impressões (`?status=erro` só as falhas) |
| POST | `/api/print-jobs/{id}/retry` | reimprime um cupom |
| POST | `/api/orders/{id}/print-bill` | imprime a pré-conta |

## Configuração

| Variável | Padrão | Descrição |
|----------|--------|-----------|
| `COMANDIX_ADDR` | `:8080` | endereço/porta do servidor |
| `COMANDIX_DB` | `comandix.db` | arquivo do banco SQLite |

## Autor e contribuições

Desenvolvido por [Victor Alves](https://github.com/Victor-Alves0). Para sugestões e correções, consulte [CONTRIBUTING.md](CONTRIBUTING.md). Não inclua dados reais de restaurantes em exemplos, issues ou pull requests.

## Licença

A licença de distribuição do projeto ainda não foi definida. A visibilidade pública do código não implica autorização geral de reutilização ou redistribuição. As licenças de componentes de terceiros continuam aplicáveis.
