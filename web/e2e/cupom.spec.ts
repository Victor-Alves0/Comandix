import { expect, settled, test, watchErrors } from "./helpers";

test("editor de cupom: arrastar para a folha, engrenagem e soltar fora", async ({ page, login }) => {
  const check = watchErrors(page);
  await login(page);
  await page.goto("/gestao/impressoras");
  await page.getByLabel("Nova impressora").click();
  await page.getByText("Estilo do cupom").click();
  await page.getByRole("radio", { name: "Personalizado" }).click();
  await settled(page);
  const sheet = page.getByRole("dialog").last();

  const card = sheet.getByRole("button", { name: "Texto", exact: true }).first();
  const itens = sheet.getByRole("button", { name: "Itens", exact: true }).last();
  const from = (await card.boundingBox())!;
  const to = (await itens.boundingBox())!;

  // Soltar fora da folha não muda nada.
  const rows = await sheet.getByRole("button", { name: "Texto", exact: true }).count();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 5, from.y + 5, { steps: 3 });
  await page.mouse.move(from.x + 10, 5, { steps: 3 });
  await page.mouse.up();
  await expect(sheet.getByRole("button", { name: "Texto", exact: true })).toHaveCount(rows);

  // Soltar logo acima dos itens coloca o bloco ali.
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + 2, { steps: 12 });
  await page.mouse.up();
  await expect(sheet.getByRole("button", { name: "Texto", exact: true })).toHaveCount(rows + 1);

  const placed = sheet.getByRole("button", { name: "Texto", exact: true }).last();
  const box = (await placed.boundingBox())!;
  const next = (await sheet.getByRole("button", { name: "Itens", exact: true }).last().boundingBox())!;
  expect(box.y).toBeLessThan(next.y);

  await placed.click();
  await sheet.getByRole("button", { name: "Configurar Texto" }).click();
  await expect(sheet.getByRole("radiogroup", { name: "Fonte" })).toBeVisible();
  await expect(sheet.getByRole("radiogroup", { name: "Tamanho" })).toBeVisible();
  await sheet.getByRole("button", { name: "Sublinhado" }).click();
  await expect(sheet.getByRole("button", { name: "Sublinhado" })).toHaveAttribute("aria-pressed", "true");
  check();
});

test("os botões de estilo do cupom cabem no texto", async ({ page, login }) => {
  await login(page);
  await page.goto("/gestao/impressoras");
  await page.getByLabel("Nova impressora").click();
  await page.getByText("Estilo do cupom").click();
  const button = page.getByRole("radio", { name: "Personalizado" });
  const fits = await button.evaluate((el) => el.scrollWidth <= el.clientWidth);
  expect(fits).toBe(true);
});
