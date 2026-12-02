/** Adapts authenticated resource operations to the existing HTTP interface. */

import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "../../../../server/accounts/auth";

export const { GET, POST } = toNextJsHandler(auth);