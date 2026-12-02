/** Configures the server-side account/session adapter exposed by the existing auth HTTP route. */

import "server-only";

import { betterAuth } from "better-auth";
import { createAuthPool } from "../db";

export const auth = betterAuth({
	database: createAuthPool(),
	emailAndPassword: {
		enabled: true,
	},
});