import { readFile } from "node:fs/promises";
import pg from "pg";

if (!process.env.RECALL_DATABASE_URL) {
  console.error("Set RECALL_DATABASE_URL to the Recall Postgres database.");
  process.exit(1);
}
const client = new pg.Client({ connectionString: process.env.RECALL_DATABASE_URL });
try {
  const schema = await readFile(new URL("../demo-schema.sql", import.meta.url), "utf8");
  await client.connect();
  await client.query(schema);
  console.log("Recall demo schema applied.");
} catch (error) {
  console.error("Recall demo schema setup failed.", error.code ?? "");
  process.exitCode = 1;
} finally {
  await client.end();
}
