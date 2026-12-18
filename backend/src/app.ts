import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import Fastify from "fastify";

export function buildApp({ enableSwaggerUi = false } = {}) {
  const app = Fastify({ logger: true });

  if (enableSwaggerUi) {
    app.register(swagger, {
      openapi: {
        openapi: "3.1.0",
        info: {
          title: "Web App API",
          version: "0.1.0",
          description: "Sign in through the app first to try protected endpoints.",
        },
        servers: [{ url: "/" }],
      },
    });
    app.register(swaggerUi, { routePrefix: "/api/docs", validatorUrl: false });
  }

  app.register(async (routes) => {
    routes.get("/api/health", async () => ({ status: "ok" }));
  });

  return app;
}
