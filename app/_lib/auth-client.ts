/** Exposes the browser-side account client without importing server configuration. */

"use client";

import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient();