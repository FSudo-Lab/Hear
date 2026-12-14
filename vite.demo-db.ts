import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Plugin } from "vite";

/** Shares the Hear demo database across browsers on the local dev server. */
export function demoDbPlugin(): Plugin {
  const file = resolve(process.cwd(), ".demo-db.json");
  return {
    name: "hear-demo-db",
    enforce: "pre",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split("?")[0];
        if (path !== "/api/demo-db") return next();
        if (req.method === "GET") {
          let db = "";
          try {
            db = readFileSync(file, "utf8");
          } catch {
            db = "";
          }
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ db }));
          return;
        }
        if (req.method === "POST") {
          const chunks: Buffer[] = [];
          req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
          req.on("end", () => {
            try {
              mkdirSync(dirname(file), { recursive: true });
              writeFileSync(file, Buffer.concat(chunks).toString("utf8"));
              res.setHeader("content-type", "application/json");
              res.end("{}");
            } catch {
              res.statusCode = 500;
              res.end("{}");
            }
          });
          return;
        }
        res.statusCode = 405;
        res.end();
      });
    },
  };
}
