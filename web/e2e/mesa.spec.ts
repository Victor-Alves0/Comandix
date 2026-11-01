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
