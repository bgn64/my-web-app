import { createAuth } from "./auth.js";
import { loadDatabaseConfig } from "./config.js";
import { createPool } from "./db.js";

const database = loadDatabaseConfig();
const secret = process.env.BETTER_AUTH_SECRET ?? "";
if (secret.length < 32) throw new Error("BETTER_AUTH_SECRET must contain at least 32 characters.");
const publicOrigin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
export const auth = createAuth(createPool(database.database), { secret, publicOrigin });

