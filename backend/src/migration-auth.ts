import { createAuth } from "./auth.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db.js";

const config = loadConfig();
export const auth = createAuth(createPool(config.database), config);
