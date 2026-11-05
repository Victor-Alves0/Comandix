import type { Locator, Page } from "@playwright/test";
import { expect, settled, test, watchErrors } from "./helpers";

// Com SHOT_DIR, guarda fotos do editor para conferir a aparência.
const shot = async (page: Page, name: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
};

async function dragTo(page: Page, from: Locator, to: { x: number; y: number }) {
  const a = (await from.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 8, a.y + a.height / 2 + 8, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 14 });
  await page.mouse.up();
}

async function openEditor(page: Page) {
  await page.goto("/gestao/impressoras");
  await page.getByLabel("Nova impressora").click();
  await page.getByText("Estilo do cupom").click();
  await page.getByRole("radio", { name: "Personalizado" }).click();
  await settled(page);
  return page.getByRole("dialog").last();
}

test("editor de cupom: linhas, colunas, divisa e soltar fora", async ({ page, login }) => {
  const check = watchErrors(page);
  await login(page);
  const sheet = await openEditor(page);
  const paper = sheet.getByLabel("Folha do cupom");
  await expect(paper.getByRole("button", { name: "Mesa" })).toBeVisible();
  await shot(page, "1-editor");

  const card = (name: string) => sheet.getByRole("complementary").getByRole("button", { name, exact: true });
  const blocks = (name: string) => paper.getByRole("button", { name, exact: true });

  // Soltar fora da folha não muda nada.
  const textos = await blocks("Texto").count();
  const c = (await card("Texto").boundingBox())!;
  await dragTo(page, card("Texto"), { x: c.x + 10, y: 4 });
  await expect(blocks("Texto")).toHaveCount(textos);

  // Na divisa entre a linha dupla e os itens: vira uma linha nova ali.
  const itens = (await blocks("Itens").boundingBox())!;
  await dragTo(page, card("Texto"), { x: itens.x + itens.width / 2, y: itens.y - 1 });
  await expect(blocks("Texto")).toHaveCount(textos + 1);
  const placed = (await blocks("Texto").last().boundingBox())!;
  expect(placed.y).toBeLessThan((await blocks("Itens").boundingBox())!.y);
  expect(placed.width).toBeGreaterThan(itens.width * 0.9); // linha inteira

  // Dentro da coluna da direita (hora, garçom, sequência): entra nela, embaixo da sequência.
  const seq = (await blocks("Sequência").boundingBox())!;
  await page.getByRole("button", { name: "Blocos" }).click();
  await dragTo(page, card("Área"), { x: seq.x + seq.width / 2, y: seq.y + seq.height - 2 });
  const area = (await blocks("Área").last().boundingBox())!;
  expect(area.x).toBeGreaterThan(seq.x - 2);
  expect(area.y).toBeGreaterThan(seq.y);
  await shot(page, "2-colunas");

  // A divisa entre a mesa e a coluna da direita: arrastar para a direita alarga a mesa.
  const divider = paper.getByRole("separator", { name: "Largura das colunas 1 e 2" });
  const before = Number(await divider.getAttribute("aria-valuenow"));
  const d = (await divider.boundingBox())!;
  await page.mouse.move(d.x + d.width / 2, d.y + d.height / 2);
  await page.mouse.down();
  await page.mouse.move(d.x + d.width / 2 + 40, d.y + d.height / 2, { steps: 8 });
  await expect(sheet.getByText(/\d+% \| \d+%/)).toBeVisible(); // as larguras aparecem enquanto arrasta
  await page.mouse.up();
  expect(Number(await divider.getAttribute("aria-valuenow"))).toBeGreaterThan(before);

  // Escolher a fonte pela busca, no bloco da mesa.
  await blocks("Mesa").click();
  const font = sheet.getByRole("combobox", { name: "Fonte" });
  await font.click();
  await font.fill("bebas");
  await page.getByRole("option", { name: /Bebas Neue/ }).click();
  await expect(font).toHaveValue("Bebas Neue");
  await sheet.getByRole("radiogroup", { name: "Tamanho da letra: prontos" }).getByRole("radio", { name: "XG" }).click();
  await shot(page, "3-fonte");

  // Como sai no papel: a imagem que vai para a impressora, na largura do papel de 80 mm.
  await sheet.getByRole("radio", { name: /Como sai no papel/ }).click();
  const img = sheet.getByRole("img", { name: "Como o cupom sai na impressora" });
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(576);
  await shot(page, "4-papel");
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
