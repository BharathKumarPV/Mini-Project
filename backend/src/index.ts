import 'dotenv/config';
import cron from 'node-cron';

import { createApp } from './app';
import { syncMandiData } from './services/syncService';
import { checkAndTriggerAlerts } from './services/priceAlertService';
import { dataGovProvider } from './services/dataGovProvider';
import { lockDueBatches } from './services/batching';
import { backfillProducts } from './services/backfill';
import { prisma } from './lib/prisma';

const PORT = process.env.PORT || 3000;
const SYNC_INTERVAL_HOURS = parseInt(process.env.SYNC_INTERVAL_HOURS || '6');

async function main() {
  let app;
  try {
    app = createApp(); // throws in production if JWT_SECRET is missing / an example value
  } catch (err) {
    console.error('[Fatal]', (err as Error).message);
    process.exit(1);
  }

  try {
    await prisma.$connect();
    console.log('[DB] Connected');
    const filled = await backfillProducts();
    if (filled > 0) console.log(`[DB] Backfilled paise/kg columns on ${filled} product(s)`);

    const cronEnabled = process.env.ENABLE_CRON !== 'false';
    if (cronEnabled) {
      // Price alerts run on a schedule whether or not DATA_GOV_API_KEY is set. Alerts that fire on demo data are labelled DEMO.
      cron.schedule('0 * * * *', () => {
        checkAndTriggerAlerts().catch((err) => console.error('[Cron] Alert check failed:', err));
      });
      // Lock batches whose cutoff has passed.
      cron.schedule('*/5 * * * *', () => {
        lockDueBatches().catch((err) => console.error('[Cron] Batch lock failed:', err));
      });

      if (dataGovProvider.isConfigured()) {
        cron.schedule(`0 */${SYNC_INTERVAL_HOURS} * * *`, () => {
          console.log('[Cron] Starting scheduled mandi data sync...');
          syncMandiData().catch((err) => console.error('[Cron] Sync failed:', err));
        });
        console.log(`[Cron] Mandi sync scheduled every ${SYNC_INTERVAL_HOURS} hours`);
      }
    } else {
      console.log('[Cron] Scheduled jobs disabled (ENABLE_CRON=false)');
    }

    if (!dataGovProvider.isConfigured()) {
      console.log('[Config] DATA_GOV_API_KEY not set: live sync disabled. Prices shown are DEMO seed data.');
    }

    app.listen(PORT, () => {
      console.log(`[Server] KisanConnect backend running on http://localhost:${PORT}`);
      console.log(`[Server] Health: http://localhost:${PORT}/health`);
    });
  } catch (err) {
    console.error('[Fatal] Failed to start:', err);
    process.exit(1);
  }
}

main();
