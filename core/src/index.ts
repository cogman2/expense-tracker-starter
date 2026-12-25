// The core package: contracts shared by the client and the server. Everything
// here must stay runtime-agnostic — no Express, no React, no Prisma, no DOM —
// because both workspaces import it as source (see package.json exports).
export * from "./constants/users";
export * from "./constants/tickets";
export * from "./filters/tickets";
export * from "./schemas/users";
export * from "./schemas/tickets";
export * from "./responses/tickets";
export * from "./html";
