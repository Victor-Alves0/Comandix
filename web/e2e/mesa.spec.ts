import { brl, employee, expect, launch, product, settled, test, watchErrors } from "./helpers";

test("lançar pedido pela tela abre a mesa e chega à produção", async ({ page, api, login }) => {
  const check = watchErrors(page);
  const area = (await api.get("/areas"))[0].id;
  const p = await product(api, "Prato Feito", 2500, [area]);
  const name = (await api.get("/products")).find((x: any) => x.id === p.id).name as string;
  await login(page);
  await page.goto("/mesa/7");
  await page.getByRole("button", { name: /Pedido|Lançar/ }).first().click();
  await page.getByPlaceholder("Buscar no cardápio").fill(name);
  await page.getByRole("button", { name: `Adicionar ${name}` }).click();
  await page.keyboard.press("Control+Enter"); // vai para Conferir levando o que está aberto
  await page.getByRole("button", { name: "Confirmar e lançar" }).click();
  await expect(page.getByText(name).first()).toBeVisible();
  const table = await api.get("/tables/7");
  expect(table.order.items).toHaveLength(1);
  expect(table.order.total_cents).toBe(2500);
  await page.goto("/cozinha/pedidos");
  await expect(page.getByText(name).first()).toBeVisible();
  check();
});

test("a tabela de pedidos: sem espaço sobrando e Status longe dos três pontinhos", async ({ page, api, login }) => {
  const p = await product(api, "Água", 500);
  await launch(api, 8, p);
  await login(page);
  await page.goto("/mesa/8");
  const dots = page.getByRole("button", { name: "Mais ações", exact: true }).first();
  await expect(dots).toBeVisible();
  await settled(page);
  // O fim do texto, não da coluna: é ele que ficava em cima dos três pontinhos.
  const end = await page.getByText("Status", { exact: true }).evaluate((el) => {
    const r = document.createRange();
    r.selectNodeContents(el);
    return r.getBoundingClientRect().right;
  });
  const d = (await dots.boundingBox())!;
  expect(d.x + d.width / 2 - end).toBeGreaterThan(24);
  const row = (await page.locator("ul li.entra").first().boundingBox())!;
  const bar = (await page.getByRole("button", { name: "Funções" }).boundingBox())!;
  expect(bar.y - (row.y + row.height)).toBeLessThan(25);
});

test("janela do item: bloqueio ao lado do X, valor do item e sem espaço vazio", async ({ page, api, login }) => {
  const p = await product(api, "Água", 700);
  const o = await launch(api, 9, { ...p, qty: 2 });
  await login(page);
  await page.goto("/mesa/9");
  await page.getByText(/Água/).first().click();
  const sheet = page.getByRole("dialog");
  const close = sheet.getByRole("button", { name: "Fechar" });
  const block = sheet.getByRole("button", { name: "Cancelar item" });
  await expect(block).toBeVisible();
  await settled(page);
  const [b, c] = [(await block.boundingBox())!, (await close.boundingBox())!];
  expect(b.y).toBeCloseTo(c.y, 0);
  expect(b.x).toBeLessThan(c.x);
  await expect(sheet.locator("dd").filter({ hasText: /^R\$/ })).toHaveText(brl("R$ 7,00"));
  await expect(sheet.getByText("cada")).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: /Cancelar \d/ })).toHaveCount(0);

  await block.click();
  await sheet.getByRole("button", { name: "Em falta" }).click();
  await sheet.getByRole("button", { name: /Cancelar 1 unidade/ }).click();
  await expect.poll(async () => (await api.get(`/orders/${o.id}`)).total_cents).toBe(700);
  expect((await api.get(`/orders/${o.id}`)).items[0].cancel_reason).toBe("Em falta");
});

test("cancelar mesa: só o campo de motivo, e não é obrigatório", async ({ page, api, login }) => {
  const check = watchErrors(page);
  const p = await product(api, "Água", 700);
  const o = await launch(api, 10, p);
  await login(page);
  await page.goto("/mesa/10");
  await page.getByRole("button", { name: "Funções" }).click();
  await page.getByText("Cancelar mesa").first().click();
  const sheet = page.getByRole("dialog", { name: "Cancelar mesa" });
  await expect(sheet.getByText("será cancelado")).toHaveCount(0);
  await expect(sheet.getByText("Cliente desistiu")).toHaveCount(0);
  await expect(sheet.getByPlaceholder("Opcional")).toBeVisible();
  await sheet.getByRole("button", { name: "Cancelar mesa 10" }).click();
  await expect(page).toHaveURL(/\/mesas$/);
  const closed = await api.get(`/orders/${o.id}`);
  expect(closed.status).toBe("closed");
  expect(closed.items[0].cancel_reason ?? "").toBe("");
  check();
});

test("receber a conta com troco atualiza o caixa", async ({ page, api, login }) => {
  const check = watchErrors(page);
  const p = await product(api, "Prato", 3000);
  const o = await launch(api, 11, p);
  await login(page);
  await page.goto("/mesa/11");
  await page.getByLabel("Receber").click();
  await page.getByRole("button", { name: /Dinheiro/ }).click();
  await page.getByRole("spinbutton").or(page.locator("aside input[inputmode=decimal]")).last().fill("50,00");
  await expect(page.getByText("Troco").first()).toBeVisible();
  await expect(page.locator("aside").getByText(brl("R$ 20,00")).first()).toBeVisible();
  await page.keyboard.press("Control+Enter");
  await expect.poll(async () => (await api.get(`/orders/${o.id}`)).status).toBe("closed");
  const cash = (await api.get("/cash")).open;
  expect(cash.expected_cents).toBe(13000);
  expect(cash.sales_cents).toBe(3000);
  check();
});

test("garçom não vê valores na mesa", async ({ page, api, login, request }) => {
  const p = await product(api, "Prato Sigiloso", 4321);
  await launch(api, 12, p);
  const g = await employee(request, api, "garcom");
  await login(page, g);
  await page.goto("/mesa/12");
  await expect(page.getByText(/Prato Sigiloso/).first()).toBeVisible();
  await expect(page.getByText(/43,21/)).toHaveCount(0);
  await expect(page.getByLabel("Receber")).toHaveCount(0);
});

test("o mapa mostra a mesa aberta e abre a mesa ao clicar", async ({ page, api, login }) => {
  const p = await product(api, "Água", 100);
  await launch(api, 13, p);
  await login(page);
  await page.goto("/mesas");
  await page.locator('a[href="/mesa/13"]').last().click(); // o cartão em atendimento, à direita
  await expect(page).toHaveURL(/\/mesa\/13/);
});

// O cenário real: o servidor gravou, mas a resposta nunca chegou ao celular.
async function openOrder(page: import("@playwright/test").Page, table: number, name: string) {
  await page.goto(`/mesa/${table}`);
  await page.getByRole("button", { name: /Pedido|Lançar/ }).first().click();
  await page.getByPlaceholder("Buscar no cardápio").fill(name);
  await page.getByRole("button", { name: `Adicionar ${name}` }).click();
  await page.keyboard.press("Control+Enter");
}

function loseFirstAnswer(page: import("@playwright/test").Page, table: number) {
  let lost = false;
  return page.route(`**/api/tables/${table}/items`, async (route) => {
    if (lost) return route.continue();
    lost = true;
    await route.fetch(); // chega ao servidor...
    await route.abort("connectionreset"); // ...e a resposta se perde no Wi-Fi
  });
}

async function productName(api: Parameters<typeof product>[0], id: number) {
  return (await api.get("/products")).find((x: any) => x.id === id).name as string;
}

test("resposta perdida: enviar de novo não lança nem imprime em dobro", async ({ page, api, login }) => {
  const check = watchErrors(page);
  const p = await product(api, "Sem Dobro", 1500);
  const name = await productName(api, p.id);
  await loseFirstAnswer(page, 40);
  await login(page);
  await openOrder(page, 40, name);
  await page.getByRole("button", { name: "Confirmar e lançar" }).click();
  await expect(page.getByText(/Sem conexão/).first()).toBeVisible();
  expect((await api.get("/tables/40")).order.total_cents).toBe(1500); // o servidor gravou
  await page.getByRole("button", { name: "Confirmar e lançar" }).click();
  await expect(page.getByRole("button", { name: "Confirmar e lançar" })).toHaveCount(0);
  const order = (await api.get("/tables/40")).order;
  expect(order.items).toHaveLength(1);
  expect(order.total_cents).toBe(1500);
  check();
});

test("resposta perdida e tela recarregada: o código sobrevive no aparelho", async ({ page, api, login }) => {
  const p = await product(api, "Recarregado", 1500);
  const name = await productName(api, p.id);
  await loseFirstAnswer(page, 41);
  await login(page);
  await openOrder(page, 41, name);
  await page.getByRole("button", { name: "Confirmar e lançar" }).click();
  await expect(page.getByText(/Sem conexão/).first()).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /Pedido|Lançar/ }).first().click();
  await page.keyboard.press("Control+Enter");
  await page.getByRole("button", { name: "Confirmar e lançar" }).click();
  await expect(page.getByRole("button", { name: "Confirmar e lançar" })).toHaveCount(0);
  expect((await api.get("/tables/41")).order.items).toHaveLength(1);
});

test("resposta perdida e pedido alterado: avisa em vez de somar sem ver", async ({ page, api, login }) => {
  const p = await product(api, "Alterado", 1500);
  const name = await productName(api, p.id);
  await loseFirstAnswer(page, 42);
  await login(page);
  await openOrder(page, 42, name);
  await page.getByRole("button", { name: "Confirmar e lançar" }).click();
  await expect(page.getByText(/Sem conexão/).first()).toBeVisible();
  await page.getByRole("button", { name: `Mais ${name}` }).first().click();
  await page.getByRole("button", { name: "Confirmar e lançar" }).click();
  await expect(page.getByText(/envio anterior já entrou/)).toBeVisible();
  expect((await api.get("/tables/42")).order.total_cents).toBe(1500);
  // Depois do aviso, enviar é decisão do garçom e vira pedido novo.
  await page.getByRole("button", { name: "Confirmar e lançar" }).click();
  await expect(page.getByRole("button", { name: "Confirmar e lançar" })).toHaveCount(0);
  expect((await api.get("/tables/42")).order.items).toHaveLength(2);
});

test("dois pedidos iguais de verdade continuam lançando", async ({ page, api, login }) => {
  const p = await product(api, "Mais Um", 1000);
  const name = await productName(api, p.id);
  await login(page);
  for (let i = 0; i < 2; i++) {
    await openOrder(page, 43, name);
    await page.getByRole("button", { name: "Confirmar e lançar" }).click();
    await expect(page.getByRole("button", { name: "Confirmar e lançar" })).toHaveCount(0);
  }
  expect((await api.get("/tables/43")).order.total_cents).toBe(2000);
});

function loseFirstAnswerOf(page: import("@playwright/test").Page, path: string) {
  let lost = false;
  return page.route(`**/api${path}`, async (route) => {
    if (lost) return route.continue();
    lost = true;
    await route.fetch();
    await route.abort("connectionreset");
  });
}

async function openAdvances(page: import("@playwright/test").Page, table: number) {
  await page.goto(`/mesa/${table}`);
  await expect(page.getByRole("button", { name: "Mais ações", exact: true }).first()).toBeVisible();
  await page.keyboard.press("a");
}

test("adiantamento com resposta perdida: repetir não recebe duas vezes", async ({ page, api, login }) => {
  const check = watchErrors(page);
  const p = await product(api, "Conta", 2000);
  const o = await launch(api, 44, { id: p.id });
  await loseFirstAnswerOf(page, `/orders/${o.id}/advances`);
  await login(page);
  await openAdvances(page, 44);
  await page.getByPlaceholder("Quem adiantou").fill("Ana");
  await page.locator('input[inputmode="decimal"]').fill("5,00");
  await page.getByRole("button", { name: /Receber adiantamento/ }).click();
  await expect(page.getByText(/Sem conexão/).first()).toBeVisible();
  await page.getByRole("button", { name: /Receber adiantamento/ }).click();
  await expect(page.getByText("Esse adiantamento já estava registrado")).toBeVisible();
  const order = (await api.get("/tables/44")).order;
  expect(order.paid_cents).toBe(500);
  expect(order.advances).toHaveLength(1);
  check();
});

test("adiantamento com resposta perdida e tela recarregada: o código sobrevive", async ({ page, api, login }) => {
  const p = await product(api, "Conta", 2000);
  const o = await launch(api, 45, { id: p.id });
  await loseFirstAnswerOf(page, `/orders/${o.id}/advances`);
  await login(page);
  await openAdvances(page, 45);
  await page.locator('input[inputmode="decimal"]').fill("5,00");
  await page.getByRole("button", { name: /Receber adiantamento/ }).click();
  await expect(page.getByText(/Sem conexão/).first()).toBeVisible();
  await openAdvances(page, 45);
  await page.locator('input[inputmode="decimal"]').fill("5,00");
  await page.getByRole("button", { name: /Receber adiantamento/ }).click();
  await expect(page.getByText("Esse adiantamento já estava registrado")).toBeVisible();
  expect((await api.get("/tables/45")).order.advances).toHaveLength(1);
  // Avisado, receber o mesmo valor de outro cliente é um adiantamento novo.
  await page.locator('input[inputmode="decimal"]').fill("5,00");
  await page.getByRole("button", { name: /Receber adiantamento/ }).click();
  await expect.poll(async () => (await api.get("/tables/45")).order.advances.length).toBe(2);
});

test("transferência com resposta perdida: repetir não move duas vezes", async ({ page, api, login }) => {
  const check = watchErrors(page);
  const p = await product(api, "Chope", 1000);
  const name = await productName(api, p.id);
  const o = await launch(api, 46, { id: p.id, qty: 3 });
  await loseFirstAnswerOf(page, `/orders/${o.id}/transfer`);
  await login(page);
  await page.goto("/mesa/46");
  await expect(page.getByRole("button", { name: "Mais ações", exact: true }).first()).toBeVisible();
  await page.keyboard.press("t");
  await page.getByLabel("Número da mesa").last().fill("47");

  const pickOne = async () => {
    await page.locator("button[aria-pressed]", { hasText: name }).first().click();
    const one = page.getByRole("button", { name: /^Transferir 1/ });
    for (let i = 0; i < 3 && !(await one.count()); i++) await page.getByRole("button", { name: `Menos ${name}` }).first().click();
    await one.click();
  };
  await pickOne();
  await expect(page.getByText(/Sem conexão/).first()).toBeVisible();
  await expect.poll(async () => (await api.get("/tables/47")).order?.total_cents).toBe(1000);
  await pickOne();
  await expect(page.getByText("Essa transferência já tinha sido feita")).toBeVisible();
  expect((await api.get("/tables/46")).order.total_cents).toBe(2000);
  expect((await api.get("/tables/47")).order.total_cents).toBe(1000);
  // Avisado, transferir mais um é uma transferência nova.
  await pickOne();
  await expect.poll(async () => (await api.get("/tables/47")).order.total_cents).toBe(2000);
  check();
});

test("tocar no + já põe no Conferir e a tela continua no Lançar", async ({ page, api, login }) => {
  const check = watchErrors(page);
  const p = await product(api, "Direto", 900);
  const name = await productName(api, p.id);
  await login(page);
  await page.goto("/mesa/45");
  await page.getByRole("button", { name: /Pedido|Lançar/ }).first().click();
  await page.getByPlaceholder("Buscar no cardápio").fill(name);
  await page.getByRole("button", { name: `Adicionar ${name}` }).click();
  await page.getByRole("button", { name: `Adicionar ${name}` }).click();
  // Sem "Salvar": continua no Lançar, e o Conferir já conta os dois.
  await expect(page.getByRole("button", { name: /^Salvar/ })).toHaveCount(0);
  await expect(page.getByPlaceholder("Buscar no cardápio")).toBeVisible();
  await expect(page.getByRole("button", { name: /Conferir · 2 itens/ })).toBeVisible();
  await page.getByRole("tab", { name: /Conferir/ }).click();
  await expect(page.getByText("2×")).toBeVisible();
  await page.getByRole("button", { name: "Confirmar e lançar" }).click();
  await expect(page.getByRole("button", { name: "Confirmar e lançar" })).toHaveCount(0);
  const order = (await api.get("/tables/45")).order;
  expect(order.items).toHaveLength(1);
  expect(order.items[0].quantity).toBe(2);
  check();
});

test("observação no submenu das opções, embaixo dos tamanhos", async ({ page, api, login }) => {
  const check = watchErrors(page);
  const p = await api.post("/products", {
    name: `Fava ${Date.now()}`,
    category: "E2E",
    price_cents: 0,
    area_ids: [],
    groups: [{ id: 0, name: "Tamanho", min: 1, max: 1, price_mode: "real", same_price: false, price_cents: 0, options: [{ id: 0, name: "Pequena", price_cents: 1500 }, { id: 0, name: "Grande", price_cents: 2500 }] }],
  });
  const name = await productName(api, p.id);
  await login(page);
  await page.goto("/mesa/46");
  await page.getByRole("button", { name: /Pedido|Lançar/ }).first().click();
  await page.getByPlaceholder("Buscar no cardápio").fill(name);
  await page.getByRole("button", { name: `Adicionar ${name}` }).click();
  await page.getByRole("radio", { name: /Grande/ }).click();
  const obs = page.getByLabel(`Observação de ${name}`);
  await expect(obs).toBeVisible();
  // Fica embaixo das opções.
  expect((await obs.boundingBox())!.y).toBeGreaterThan((await page.getByRole("radio", { name: /Grande/ }).boundingBox())!.y);
  await obs.fill("bem passada");
  await page.getByRole("button", { name: /^Adicionar/ }).last().click();
  // Voltou para o Lançar, com o item já no pedido.
  await expect(page.getByPlaceholder("Buscar no cardápio")).toBeVisible();
  await expect(page.getByRole("button", { name: /Conferir · 1 item/ })).toBeVisible();
  await page.getByRole("tab", { name: /Conferir/ }).click();
  await expect(page.getByText("bem passada")).toBeVisible();
  await page.getByRole("button", { name: "Confirmar e lançar" }).click();
  await expect(page.getByRole("button", { name: "Confirmar e lançar" })).toHaveCount(0);
  const item = (await api.get("/tables/46")).order.items[0];
  expect(item.notes).toBe("bem passada");
  expect(item.options).toContain("Grande");
  check();
});
