import { fromNodeHeaders } from "better-auth/node";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Auth } from "./auth.js";

function forwardHeaders(reply: FastifyReply, headers: Headers) {
  headers.forEach((value, name) => {
    if (name !== "set-cookie") {
      reply.header(name, value);
    }
  });
  const cookies = headers.getSetCookie();
  if (cookies.length) {
    reply.header("set-cookie", cookies);
  }
  reply.header("cache-control", "no-store");
}

export async function requireSession(auth: Auth, request: FastifyRequest, reply: FastifyReply) {
  reply.header("cache-control", "no-store");
  const { response: session, headers } = await auth.api.getSession({
    headers: fromNodeHeaders(request.headers),
    returnHeaders: true,
  });
  forwardHeaders(reply, headers);
  if (!session) {
    reply.code(401).send({ error: "Unauthorized" });
    return null;
  }
  return session;
}

export function registerAuthRoutes(app: FastifyInstance, auth: Auth) {
  app.route({
    method: ["GET", "POST"],
    url: "/api/auth/*",
    schema: { hide: true },
    async handler(request, reply) {
      const response = await auth.handler(
        new Request(new URL(request.url, auth.options.baseURL), {
          method: request.method,
          headers: fromNodeHeaders(request.headers),
          ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
        }),
      );
      forwardHeaders(reply, response.headers);
      reply.code(response.status);
      return reply.send(response.body ? Buffer.from(await response.arrayBuffer()) : null);
    },
  });

  app.get("/api/me", async (request, reply) => {
    const session = await requireSession(auth, request, reply);
    if (!session) {
      return reply;
    }
    const { id, email, username } = session.user;
    return { user: { id, email, username } };
  });
}
