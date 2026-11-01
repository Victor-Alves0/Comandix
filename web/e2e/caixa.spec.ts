import { closeCash, employee, expect, launch, product, settled, test, watchErrors } from "./helpers";

test.describe("caixa fechado", () => {
  for (const path of ["/mesas", "/mesa/5", "/contas", "/cozinha/pedidos", "/cozinha/ordem"]) {
    test(`${path} mostra só CAIXA FECHADO`, async ({ page, api, login }) => {
      const check = watchErrors(page);
      await closeCash(api);
      await login(page);
      await page.goto(path);
      await expect(page.getByRole("heading", { name: "Caixa fechado" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Abrir caixa" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Pedido" })).toHaveCount(0);
      check();
    });
  }

  test("garçom vê o aviso, sem o botão de abrir", async ({ page, api, login, request }) => {
    const g = await employee(request, api, "garcom");
    await closeCash(api);
    await login(page, g);
    await page.goto("/mesas");
    await expect(page.getByRole("heading", { name: "Caixa fechado" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Abrir caixa" })).toHaveCount(0);
  });

  test("abrir o caixa pelo aviso libera o salão", async ({ page, api, login }) => {
    await closeCash(api);
    await login(page);
    await page.goto("/mesas");
    await page.getByRole("link", { name: "Abrir caixa" }).click();
    await expect(page).toHaveURL(/\/caixa$/);
    await expect(page.getByText("Quanto fica na gaveta")).toHaveCount(0);
    await page.getByLabel("Fundo de troco").fill("50,00");
    await page.getByRole("button", { name: /Abrir caixa/ }).last().click();
    await expect(page.getByLabel("Fechar caixa")).toBeVisible();
    expect((await api.get("/cash")).open.session.opening_cents).toBe(5000);
    await page.goto("/mesas");
    await expect(page.getByText("Caixa fechado")).toHaveCount(0);
  });

  test("fechar o caixa em outro aparelho trava a tela aberta sozinho", async ({ page, api, login }) => {
    await login(page);
    await page.goto("/mesas");
    await expect(page.getByText("Caixa fechado")).toHaveCount(0);
    await closeCash(api);
    await expect(page.getByRole("heading", { name: "Caixa fechado" })).toBeVisible({ timeout: 8000 });
  });
});

test.describe("fechar caixa", () => {
  test("sem mesas: compara o contado, sem os textos removidos", async ({ page, api, login }) => {
    const check = watchErrors(page);
    await login(page);
    await page.goto("/caixa");
    await page.getByLabel("Fechar caixa").click();
    const sheet = page.getByRole("dialog", { name: "Fechar caixa" });
    await expect(sheet.getByText("Em branco fecha")).toHaveCount(0);
    await expect(sheet.getByText("O relatório sai")).toHaveCount(0);
    await sheet.getByLabel("Dinheiro contado na gaveta").fill("90,00");
    await expect(sheet.getByText("Falta")).toBeVisible();
    await sheet.getByLabel("Dinheiro contado na gaveta").fill("100,00");
    await expect(sheet.getByText("Confere")).toBeVisible();
    await sheet.getByRole("button", { name: "Fechar e imprimir" }).click();
    await expect.poll(async () => (await api.get("/cash")).open).toBeNull();
    const last = (await api.get("/cash")).last;
    expect(last.session.counted_cents).toBe(10000);
    check();
  });

  test("com mesas: quadrados iguais e confirmação cancela as mesas", async ({ page, api, login }) => {
    const p = await product(api, "Água", 500);
    for (const t of [1, 15, 20, 100]) await launch(api, t, p);
    await login(page);
    await page.goto("/caixa");
    await page.getByLabel("Fechar caixa").click();
    const squares = page.locator('a[href*="acao=receber"]');
    await expect(squares).toHaveCount(4);
    await settled(page);
    const boxes = await squares.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => [r.width, r.height]));
    for (const [w, h] of boxes) {
      expect(w).toBeCloseTo(h, 1);
      expect(w).toBeCloseTo(boxes[0][0], 1);
    }
    await page.getByRole("button", { name: "Fechar mesmo assim" }).click();
    await page.getByRole("button", { name: "Fechar caixa" }).last().click();
    await expect.poll(async () => (await api.get("/cash")).open).toBeNull();
    expect((await api.get("/tables")).open).toEqual([]);
  });

  test("campo contado é 30% mais baixo que o de abertura", async ({ page, api, login }) => {
    await login(page);
    await page.goto("/caixa");
    await page.getByLabel("Fechar caixa").click();
    await settled(page);
    const counted = (await page.locator("label.card").filter({ hasText: "Dinheiro contado" }).boundingBox())!.height;
    await closeCash(api);
    await page.goto("/caixa");
    await expect(page.locator("label.card").filter({ hasText: "Fundo de troco" })).toBeVisible();
    await settled(page);
    const opening = (await page.locator("label.card").filter({ hasText: "Fundo de troco" }).boundingBox())!.height;
    expect(counted / opening).toBeGreaterThan(0.6);
    expect(counted / opening).toBeLessThan(0.75);
  });
});
