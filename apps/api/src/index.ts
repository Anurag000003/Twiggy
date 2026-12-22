import { createApp } from "./app.js";
import { config } from "./config/env.js";
import { openDatabase } from "./db/database.js";
import { seedDatabase } from "./db/seed.js";
import { OrderSimulator } from "./services/orderService.js";

const db = openDatabase(config.sqlitePath);

// Auto-seed if database is empty on first boot
const existing = db
  .prepare("SELECT COUNT(*) AS cnt FROM restaurants")
  .get() as { cnt: number };
if (existing.cnt === 0) {
  const seeded = seedDatabase(db);
  console.log(
    `Auto-seeded ${seeded.restaurants} restaurants and ${seeded.dishes} dishes.`
  );
}

const simulator = new OrderSimulator(db, config.orderSimulatorIntervalMs);
simulator.start();

const app = createApp(db);
const server = app.listen(config.port, () => {
  console.log(`Twiggy API listening on http://localhost:${config.port}`);
});

function shutdown() {
  simulator.stop();
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
