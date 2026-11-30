import { db } from './database';

async function migrate() {
  console.log(`Initializing database in ${db.mode} mode...`);
  await db.init();
  const orgId = await db.ensureDefaultOrg('Default Workspace');
  console.log(`Database initialized. Default organization ID: ${orgId}`);
  await db.close();
}

migrate().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
