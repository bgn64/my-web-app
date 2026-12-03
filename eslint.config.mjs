/** Enforces resource ownership and keeps database infrastructure out of web and shared modules. */

import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const databaseImports = {
	regex: "^pg(?:/|$)",
	message: "Access PostgreSQL through a server resource API.",
};
const serverInitialization = {
	regex: "^better-auth$",
	message: "Initialize Better Auth only in server/accounts.",
};
const appImports = {
	regex: "(?:^|/)app(?:/|$)",
	message: "Server and shared modules must not depend on application adapters.",
};
const serverInternals = {
	regex: "(?:^|/)server/(?:db(?:\\.[cm]?[jt]s)?$|[^/]+/_internal(?:/|$))",
	message: "Use a resource's public queries or commands instead of its database infrastructure.",
};
const accountInitialization = {
	regex: "(?:^|/)server/accounts/auth(?:\\.[cm]?[jt]s)?$",
	message: "Only the Better Auth HTTP adapter may import account initialization.",
};
const resources = ["accounts", "courses", "rounds", "feedback"];

const eslintConfig = defineConfig([
	...nextVitals,
	...nextTs,
	{
		files: ["app/**/*.{ts,tsx}"],
		ignores: ["app/api/auth/**"],
		rules: {
			"no-restricted-imports": ["error", {
				patterns: [databaseImports, serverInitialization, serverInternals, accountInitialization],
			}],
		},
	},
	{
		files: ["app/api/auth/**/*.{ts,tsx}"],
		rules: {
			"no-restricted-imports": ["error", {
				patterns: [databaseImports, serverInitialization, serverInternals],
			}],
		},
	},
	{
		files: ["server/**/*.{ts,tsx}"],
		rules: {
			"no-restricted-imports": ["error", {
				patterns: [appImports, serverInitialization],
			}],
		},
	},
	{
		files: ["shared/**/*.{ts,tsx}"],
		rules: {
			"no-restricted-imports": ["error", {
				patterns: [
					databaseImports,
					appImports,
					{
						regex: "(?:^|/)server(?:/|$)|^next(?:/|$)|^server-only$|^better-auth(?:/|$)",
						message: "Shared models and calculations must remain independent of server infrastructure.",
					},
				],
			}],
		},
	},
	...resources.map((resource) =>
	{
		const otherResources = resources.filter((name) => name !== resource).join("|");
		return {
			files: [`server/${resource}/**/*.{ts,tsx}`],
			rules: {
				"no-restricted-imports": ["error", {
					patterns: [
						appImports,
						{
							regex: `(?:^|/)(?:${otherResources})/_internal(?:/|$)`,
							message: "Use the other resource's public API rather than its internal implementation.",
						},
						...(resource === "accounts" ? [] : [serverInitialization]),
					],
				}],
			},
		};
	}),
	// Override default ignores of eslint-config-next.
	globalIgnores([
		// Default ignores of eslint-config-next:
		"**/.next/**",
		"out/**",
		"build/**",
		"next-env.d.ts",
	]),
]);

export default eslintConfig;
