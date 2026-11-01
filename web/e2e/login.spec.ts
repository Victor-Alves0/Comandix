import { expect, test, watchErrors } from "./helpers";

test("senha errada mostra o erro; a certa entra; sair volta ao login", async ({ page, api }) => {
  void api;
  const check = watchErrors(page);
  await page.goto("/");
  await page.locator("#user").fill("admin");
  await page.locator("#pass").fill("errada");
  await page.keyboard.press("Enter");
  await expect(page.getByText("usuário ou senha inválidos")).toBeVisible();
  await page.locator("#pass").fill("admin123");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Administrador").first()).toBeVisible();
  await page.reload();
  await expect(page.getByText("Administrador").first()).toBeVisible();
  await page.getByRole("button", { name: /sair/i }).first().click();
  await page.getByRole("dialog", { name: "Sair" }).getByRole("button", { name: /sair/i }).first().click();
  await expect(page.locator("#user")).toBeVisible();
  check();
});

test("sem login, endereço interno cai no login", async ({ page }) => {
  await page.goto("/relatorios/historico");
  await expect(page.locator("#user")).toBeVisible();
});

test("token expirado leva ao login sem travar a tela", async ({ page, login }) => {
  await login(page, "token-invalido");
  await page.goto("/mesas");
  await expect(page.locator("#user")).toBeVisible();
});
