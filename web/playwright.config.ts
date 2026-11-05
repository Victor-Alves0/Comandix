import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

// Sobe o Comandix de verdade, com banco novo numa pasta temporária: nunca toca nos dados reais.
const dir = process.env.COMANDIX_E2E_DIR ?? (process.env.COMANDIX_E2E_DIR = mkdtempSync(join(tmpdir(), "comandix-e2e-")));
const port = process.env.COMANDIX_E2E_PORT ?? "8297";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1, // um servidor e um caixa só: os testes acontecem um de cada vez
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  timeout: 30_000,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
  },
  webServer: {
    command: "npm run build && touch ../api/static/.gitkeep && cd ../api && go build -o \"$COMANDIX_E2E_DIR/comandix-api\" && \"$COMANDIX_E2E_DIR/comandix-api\"",
    url: `http://127.0.0.1:${port}/api/health`,
    reuseExistingServer: false,
    timeout: 180_000,
    // O servidor no mesmo fuso do navegador (timezoneId abaixo): no CI (UTC), entre 21h e meia-noite o
    // servidor já estaria no dia seguinte e o histórico "de hoje" viria vazio.
    env: { COMANDIX_DB: join(dir, "e2e.db"), COMANDIX_ADDR: `127.0.0.1:${port}`, COMANDIX_E2E_DIR: dir, TZ: "America/Sao_Paulo" },
  },
  projects: [
    { name: "computador", use: { ...devices["Desktop Chrome"], viewport: { width: 1400, height: 900 } }, testIgnore: /celular/ },
    { name: "celular", use: { ...devices["Pixel 7"] }, testMatch: /celular/ },
  ],
});
