import { createServer } from "node:http";
import app from "./app.js";
import { attachRealtime } from "./lib/realtime.js";

const requiredEnv = [
  "PORT",
  "JWT_KEY",
  "JWT_EXPIRES_IN",
  "DB_HOST",
  "DB_USER",
  "DB_NAME",
];
const missingEnv = requiredEnv.filter((name) => !process.env[name]);
if (missingEnv.length > 0) {
  console.error("Variables d'environnement manquantes:", missingEnv.join(", "));
  process.exit(1);
}

// Un seul serveur HTTP pour l'API et Socket.io (même port)
const httpServer = createServer(app);
attachRealtime(httpServer);

httpServer.listen(process.env.PORT, () => {
  console.log("Server is running");
});
