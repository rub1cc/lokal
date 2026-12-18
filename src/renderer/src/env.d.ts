import type { LokalApi } from "@shared/types";

declare global {
  interface Window {
    lokal: LokalApi;
  }
}

export {};
