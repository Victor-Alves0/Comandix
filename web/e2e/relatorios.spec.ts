import { employee, expect, launch, product, test, watchErrors } from "./helpers";

test("Histórico: cards trocam contas, caixas e transferências", async ({ page, api, login }) => {
  const check = watchErrors(page);
  const p = await product(api, "Prato", 1000);
  const o = await launch(api, 21, p);
  await api.post(`/orders/${o.id}/transfer`, { table_number: 22 });
  const methods = await api.get("/payment-methods");
  await api.post(`/orders/${o.id}/close`, { payments: [{ method_id: methods[0].id, amount_cents: 1000 }] });
  await login(page);
  await page.goto("/relatorios/historico");
  await expect(page).toHaveURL(/historico\/contas$/);
  await expect(page.getByRole("heading", { name: "Histórico" })).toBeVisible();
  await expect(page.getByText(/\d+ contas?/).first()).toBeVisible();
  await page.getByRole("link", { name: "Caixas" }).click();
  await expect(page).toHaveURL(/historico\/caixas$/);
  await page.getByRole("link", { name: "Transferências", exact: true }).click();
  await expect(page).toHaveURL(/historico\/transferencias$/);
  await expect(page.getByText(/22/).first()).toBeVisible();
  check();
});

for (const [old, target] of [["/relatorios/caixas", "caixas"], ["/relatorios/transferencias", "transferencias"]]) {
  test(`${old} continua funcionando`, async ({ page, login }) => {
    await login(page);
    await page.goto(old);
    await expect(page).toHaveURL(new RegExp(`historico/${target}$`));
  });
}

test("caixa entra direto em Caixas e não abre Contas", async ({ page, api, login, request }) => {
  const c = await employee(request, api, "caixa");
  await login(page, c);
  await page.goto("/relatorios/historico");
  await expect(page).toHaveURL(/historico\/caixas$/);
  await expect(page.getByRole("link", { name: "Contas" })).toHaveCount(0);
  await page.goto("/relatorios/historico/contas");
  await expect(page).not.toHaveURL(/contas$/);
});

test("Gestão › Geral mantém a descrição combinada", async ({ page, login }) => {
  await login(page);
  await page.goto("/m/gestao");
  await expect(page.getByText("Configurações gerais do ambiente")).toBeVisible();
});

for (const path of ["/", "/relatorios/vendas", "/relatorios/metas", "/gestao/produtos", "/gestao/funcionarios", "/gestao/impressoras", "/gestao/geral", "/gestao/backups", "/gestao/debug", "/configuracoes", "/caixa", "/contas", "/cozinha/historico"]) {
  test(`${path} abre sem erro de JavaScript`, async ({ page, login }) => {
    const check = watchErrors(page);
    const failed: string[] = [];
    page.on("response", (r) => {
      if (r.url().includes("/api/") && r.status() >= 500) failed.push(`${r.status()} ${r.url()}`);
    });
    await login(page);
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await expect(page.locator("main, #root").first()).not.toBeEmpty();
    expect(failed, "erros 500 da API").toEqual([]);
    check();
  });
}
