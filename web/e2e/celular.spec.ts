import { closeCash, expect, launch, product, test, watchErrors } from "./helpers";

const noSideScroll = (page: import("@playwright/test").Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test("login e navegação no celular", async ({ page, api }) => {
  void api;
  const check = watchErrors(page);
  await page.goto("/");
  await page.locator("#user").fill("admin");
  await page.locator("#pass").fill("admin123");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Administrador").first()).toBeVisible();
  expect(await noSideScroll(page)).toBe(true);
  check();
});

for (const path of ["/", "/mesas", "/caixa", "/relatorios/historico", "/relatorios/vendas", "/gestao/produtos", "/gestao/impressoras", "/gestao/geral", "/configuracoes", "/cozinha/pedidos"]) {
  test(`${path} sem rolagem de lado`, async ({ page, api, login }) => {
    void api;
    const check = watchErrors(page);
    await login(page);
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    expect(await noSideScroll(page)).toBe(true);
    check();
  });
}

test("Caixa fechado no celular", async ({ page, api, login }) => {
  await closeCash(api);
  await login(page);
  await page.goto("/mesas");
  await expect(page.getByRole("heading", { name: "Caixa fechado" })).toBeVisible();
  expect(await noSideScroll(page)).toBe(true);
});

test("o card Transferências cabe inteiro", async ({ page, api, login }) => {
  void api;
  await login(page);
  await page.goto("/relatorios/historico");
  const label = page.getByRole("link", { name: "Transferências" }).locator("span");
  expect(await label.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
});

test("mesa no celular: item abre e o bloqueio fica ao lado do X", async ({ page, api, login }) => {
  const check = watchErrors(page);
  const p = await product(api, "Água", 500);
  await launch(api, 30, p);
  await login(page);
  await page.goto("/mesa/30");
  await page.getByText(/Água/).first().click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("button", { name: "Cancelar item" })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Fechar" })).toBeVisible();
  expect(await noSideScroll(page)).toBe(true);
  check();
});
