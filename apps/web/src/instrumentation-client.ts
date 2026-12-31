import { config } from "zod";

// Configure the parser before any generated schema is initialized. Zod's
// dynamic-code probe triggers a CSP violation even when it catches the error.
config({ jitless: true });
