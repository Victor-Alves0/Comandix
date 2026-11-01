import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// A telemetria mandaria medições pela rede a cada chamada da API.
vi.mock("../lib/telemetry", () => ({
  startTelemetry: () => {},
  trackPage: () => {},
  measure: () => Object.assign(() => {}, { id: "teste" }),
}));

Element.prototype.scrollIntoView = () => {};

afterEach(() => {
  cleanup();
  localStorage.clear();
});
