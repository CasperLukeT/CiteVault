import type { Request } from "./assess";

export const crossYear: Request = {
  item: "Monitor",
  price: "420",
  used: "120",
  purchase: "2025-12-30",
  invoice: "2026-01-03",
  filing: "2026-01-27",
  signed: false,
  issued: false,
};

export const standard: Request = {
  item: "Online course",
  price: "850",
  used: "0",
  purchase: "2026-03-01",
  invoice: "2026-03-04",
  filing: "2026-03-15",
  signed: false,
  issued: false,
};

export const noteExample =
  "I bought a field recorder for $495 on 2025-12-22. The invoice arrived on 2026-01-03. I filed on 2026-01-25 and already spent $310.";
