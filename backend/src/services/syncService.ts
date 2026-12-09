import fs from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { prisma as defaultPrisma } from '../lib/prisma';
import { districtCentroid } from '../lib/geo';
import { dataGovProvider, DataGovRecord, NormalizedDataGovRecord } from './dataGovProvider';

export const AGMARKNET_RESOURCE_URL = 'https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070';
export const AGMARKNET_PAGE_URL = 'https://data.gov.in/resource/current-daily-price-various-commodities-various-markets-mandi';

const INDIAN_STATES = [
  'Andhra Pradesh',
  'Karnataka',
  'Maharashtra',
  'Madhya Pradesh',
  'Uttar Pradesh',
  'Rajasthan',
  'Gujarat',
  'Punjab',
  'Haryana',
  'Tamil Nadu',
  'Telangana',
  'West Bengal',
];

function normalizeStr(str: string): string {
  return str.toLowerCase().trim().replace(/\s+/g, '_');
}

function categorizeCommodity(name: string): string {
  const n = name.toLowerCase();
  const vegetables = [
    'tomato', 'onion', 'potato', 'brinjal', 'ladyfinger', 'bhindi', 'cabbage', 'cauliflower',
    'carrot', 'radish', 'raddish', 'spinach', 'bitter gourd', 'bottle gourd', 'ridge', 'snake gourd',
    'drumstick', 'cucumber', 'chilli', 'capsicum', 'garlic', 'ginger', 'beans', 'peas', 'beetroot',
    'amaranthus', 'pumpkin', 'ashgourd', 'sweet corn',
  ];
  const fruits = [
    'mango', 'banana', 'apple', 'orange', 'grapes', 'papaya', 'watermelon', 'muskmelon',
    'pineapple', 'pomegranate', 'guava', 'coconut', 'lemon', 'lime', 'kinnow', 'sapota', 'mousambi',
  ];
  const grains = ['wheat', 'rice', 'maize', 'jowar', 'bajra', 'ragi', 'barley', 'paddy', 'dhan'];
  const pulses = ['tur', 'urad', 'urd', 'moong', 'masur', 'chana', 'gram', 'arhar', 'soyabean', 'lentil'];
  const spices = ['turmeric', 'chilli', 'coriander', 'cumin', 'pepper', 'cardamom', 'clove', 'ginger powder', 'fennel', 'fenugreek', 'ajwain'];
  const oilseeds = ['groundnut', 'mustard', 'sunflower', 'sesame', 'linseed', 'castor', 'safflower', 'copra'];

  if (vegetables.some((v) => n.includes(v))) return 'VEGETABLE';
  if (fruits.some((f) => n.includes(f))) return 'FRUIT';
  if (grains.some((g) => n.includes(g))) return 'GRAIN';
  if (pulses.some((p) => n.includes(p))) return 'PULSE';
  if (spices.some((s) => n.includes(s))) return 'SPICE';
  if (oilseeds.some((o) => n.includes(o))) return 'OILSEED';
  return 'OTHER';
}

function isIgnoredVariety(name: string): boolean {
  const trimmed = name.trim();
  const lower = trimmed.toLowerCase();
  return !trimmed || trimmed === 'Other' || trimmed === 'FAQ' || lower === 'unspecified';
}

export function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

export function parseAgmarknetCsv(csvContent: string): NormalizedDataGovRecord[] {
  const lines = csvContent.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  const records: NormalizedDataGovRecord[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length < headers.length) continue;
    const raw: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      raw[headers[j]] = cols[j] ?? '';
    }
    const normalized = dataGovProvider.normalizeRecord(raw as unknown as DataGovRecord);
    if (normalized.market && normalized.commodity && normalized.modalPrice > 0) {
      records.push(normalized);
    }
  }

  return records;
}

async function upsertMarket(name: string, state: string, district: string): Promise<string> {
  const existing = await defaultPrisma.market.findFirst({
    where: {
      name: { equals: name },
      district: { equals: district },
      state: { equals: state },
    },
  });

  const coords = districtCentroid(state, district);

  if (existing) {
    if ((existing.latitude == null || existing.longitude == null) && coords) {
      await defaultPrisma.market.update({
        where: { id: existing.id },
        data: { latitude: coords.lat, longitude: coords.lng },
      });
    }
    return existing.id;
  }

  const created = await defaultPrisma.market.create({
    data: {
      name,
      state,
      district,
      latitude: coords?.lat ?? null,
      longitude: coords?.lng ?? null,
    },
  });
  return created.id;
}

async function upsertCommodity(name: string): Promise<string> {
  const normalized = normalizeStr(name);
  const existing = await defaultPrisma.commodity.findUnique({
    where: { normalizedName: normalized },
  });

  if (existing) return existing.id;

  const category = categorizeCommodity(name);
  const created = await defaultPrisma.commodity.create({
    data: { name, normalizedName: normalized, category },
  });
  return created.id;
}

async function upsertVariety(commodityId: string, name: string): Promise<string | null> {
  if (isIgnoredVariety(name)) return null;

  const normalized = normalizeStr(name);
  const existing = await defaultPrisma.commodityVariety.findFirst({
    where: { commodityId, normalizedName: normalized },
  });

  if (existing) return existing.id;

  const created = await defaultPrisma.commodityVariety.create({
    data: { commodityId, name, normalizedName: normalized },
  });
  return created.id;
}

async function upsertDataSource(): Promise<string> {
  const source = await defaultPrisma.dataSource.upsert({
    where: { name: 'data.gov.in-agmarknet' },
    create: {
      name: 'data.gov.in-agmarknet',
      url: AGMARKNET_RESOURCE_URL,
      isActive: true,
    },
    update: {},
  });
  return source.id;
}

export async function syncMandiData(states?: string[]): Promise<{
  imported: number;
  errors: string[];
  duration: number;
}> {
  const startTime = Date.now();
  const errors: string[] = [];
  let totalImported = 0;

  const targetStates = states && states.length > 0 ? states : INDIAN_STATES;
  const sourceId = await upsertDataSource();

  const syncLog = await defaultPrisma.dataSyncLog.create({
    data: { dataSourceId: sourceId, status: 'RUNNING' },
  });

  await defaultPrisma.dataSource.update({
    where: { id: sourceId },
    data: { status: 'RUNNING' },
  });

  try {
    for (const state of targetStates) {
      try {
        console.log(`[SyncService] Fetching prices for ${state}...`);
        const rawRecords = await dataGovProvider.fetchAllPagesForState(state, 500);
        console.log(`[SyncService] Got ${rawRecords.length} records for ${state}`);

        let stateImported = 0;
        for (const raw of rawRecords) {
          const rec = dataGovProvider.normalizeRecord(raw);
          try {
            await processRecord(rec, raw);
            stateImported++;
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            errors.push(`${state}/${rec.market}/${rec.commodity}: ${msg}`);
          }
        }
        totalImported += stateImported;
        console.log(`[SyncService] Imported ${stateImported} records for ${state}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`Failed to fetch ${state}: ${msg}`);
        console.error(`[SyncService] Error for ${state}:`, msg);
      }
    }

    const duration = Date.now() - startTime;
    const finalStatus = errors.length === 0 ? 'SUCCESS' : totalImported > 0 ? 'PARTIAL' : 'FAILED';

    await defaultPrisma.dataSyncLog.update({
      where: { id: syncLog.id },
      data: {
        status: finalStatus,
        completedAt: new Date(),
        recordsImported: totalImported,
        errors: JSON.stringify(errors.slice(0, 100)),
        duration,
      },
    });

    await defaultPrisma.dataSource.update({
      where: { id: sourceId },
      data: {
        status: finalStatus,
        lastSyncAt: new Date(),
        recordsImported: { increment: totalImported },
        errorCount: { increment: errors.length },
      },
    });

    return { imported: totalImported, errors, duration };
  } catch (err) {
    const duration = Date.now() - startTime;
    const msg = err instanceof Error ? err.message : String(err);

    await defaultPrisma.dataSyncLog.update({
      where: { id: syncLog.id },
      data: {
        status: 'FAILED',
        completedAt: new Date(),
        errors: JSON.stringify([msg]),
        duration,
      },
    });

    await defaultPrisma.dataSource.update({
      where: { id: sourceId },
      data: { status: 'FAILED' },
    });

    throw err;
  }
}

async function processRecord(record: NormalizedDataGovRecord, rawPayload: DataGovRecord): Promise<void> {
  if (!record.market || !record.commodity || !record.state || record.modalPrice <= 0) return;

  const priceDate = dataGovProvider.parseDate(record.arrivalDate);
  if (Number.isNaN(priceDate.getTime())) return;

  const marketId = await upsertMarket(record.market, record.state, record.district);
  const commodityId = await upsertCommodity(record.commodity);
  const varietyId = await upsertVariety(commodityId, record.variety);

  const existing = await defaultPrisma.marketPrice.findFirst({
    where: {
      marketId,
      commodityId,
      varietyId: varietyId ?? null,
      priceDate,
    },
  });

  if (existing) {
    await defaultPrisma.marketPrice.update({
      where: { id: existing.id },
      data: {
        minPrice: record.minPrice,
        maxPrice: record.maxPrice,
        modalPrice: record.modalPrice,
        source: 'data.gov.in',
        sourceUrl: AGMARKNET_PAGE_URL,
        retrievedAt: new Date(),
        rawData: JSON.stringify(rawPayload),
      },
    });
  } else {
    await defaultPrisma.marketPrice.create({
      data: {
        marketId,
        commodityId,
        varietyId,
        minPrice: record.minPrice,
        maxPrice: record.maxPrice,
        modalPrice: record.modalPrice,
        priceDate,
        source: 'data.gov.in',
        sourceUrl: AGMARKNET_PAGE_URL,
        rawData: JSON.stringify(rawPayload),
      },
    });
  }
}

/**
 * Bulk-ingests a data.gov.in AGMARKNET CSV snapshot (e.g., backend/data/agmarknet-latest.csv)
 * in batches so seed runs complete in ~1-2 seconds while populating markets, commodities, and live prices.
 */
export async function importAgmarknetCsv(
  csvPath: string,
  client: PrismaClient = defaultPrisma
): Promise<{ imported: number; latestDate: Date | null }> {
  if (!fs.existsSync(csvPath)) {
    return { imported: 0, latestDate: null };
  }

  const content = fs.readFileSync(csvPath, 'utf8');
  const records = parseAgmarknetCsv(content);
  if (records.length === 0) {
    return { imported: 0, latestDate: null };
  }

  const marketKey = (name: string, district: string, state: string) =>
    `${name.toLowerCase()}|${district.toLowerCase()}|${state.toLowerCase()}`;

  // Pre-load existing markets and commodities
  const existingMarkets = await client.market.findMany({
    select: { id: true, name: true, district: true, state: true },
  });
  const marketIds = new Map<string, string>();
  for (const m of existingMarkets) {
    marketIds.set(marketKey(m.name, m.district, m.state), m.id);
  }

  const missingMarkets = new Map<string, { name: string; state: string; district: string; latitude: number | null; longitude: number | null }>();
  for (const r of records) {
    const key = marketKey(r.market, r.district, r.state);
    if (!marketIds.has(key) && !missingMarkets.has(key)) {
      const coords = districtCentroid(r.state, r.district);
      missingMarkets.set(key, {
        name: r.market,
        state: r.state,
        district: r.district,
        latitude: coords?.lat ?? null,
        longitude: coords?.lng ?? null,
      });
    }
  }
  const missingMarketRows = Array.from(missingMarkets.values());
  for (let i = 0; i < missingMarketRows.length; i += 100) {
    await client.market.createMany({ data: missingMarketRows.slice(i, i + 100) });
  }
  if (missingMarketRows.length > 0) {
    const allMarkets = await client.market.findMany({
      select: { id: true, name: true, district: true, state: true },
    });
    for (const m of allMarkets) {
      marketIds.set(marketKey(m.name, m.district, m.state), m.id);
    }
  }

  const existingCommodities = await client.commodity.findMany({
    select: { id: true, normalizedName: true },
  });
  const commodityIds = new Map<string, string>();
  for (const c of existingCommodities) {
    commodityIds.set(c.normalizedName, c.id);
  }
  const missingCommodities = new Map<string, { name: string; normalizedName: string; category: string }>();
  for (const r of records) {
    const norm = normalizeStr(r.commodity);
    if (!commodityIds.has(norm) && !missingCommodities.has(norm)) {
      missingCommodities.set(norm, {
        name: r.commodity,
        normalizedName: norm,
        category: categorizeCommodity(r.commodity),
      });
    }
  }
  const missingCommodityRows = Array.from(missingCommodities.values());
  for (let i = 0; i < missingCommodityRows.length; i += 100) {
    await client.commodity.createMany({ data: missingCommodityRows.slice(i, i + 100) });
  }
  if (missingCommodityRows.length > 0) {
    const allCommodities = await client.commodity.findMany({
      select: { id: true, normalizedName: true },
    });
    for (const c of allCommodities) {
      commodityIds.set(c.normalizedName, c.id);
    }
  }

  const existingVarieties = await client.commodityVariety.findMany({
    select: { id: true, commodityId: true, normalizedName: true },
  });
  const varietyIds = new Map<string, string>();
  for (const v of existingVarieties) {
    varietyIds.set(`${v.commodityId}|${v.normalizedName}`, v.id);
  }
  const missingVarieties = new Map<string, { commodityId: string; name: string; normalizedName: string }>();
  for (const r of records) {
    if (isIgnoredVariety(r.variety)) continue;
    const cId = commodityIds.get(normalizeStr(r.commodity));
    if (!cId) continue;
    const vNorm = normalizeStr(r.variety);
    const vKey = `${cId}|${vNorm}`;
    if (!varietyIds.has(vKey) && !missingVarieties.has(vKey)) {
      missingVarieties.set(vKey, { commodityId: cId, name: r.variety.trim(), normalizedName: vNorm });
    }
  }
  const missingVarietyRows = Array.from(missingVarieties.values());
  for (let i = 0; i < missingVarietyRows.length; i += 100) {
    await client.commodityVariety.createMany({ data: missingVarietyRows.slice(i, i + 100) });
  }
  if (missingVarietyRows.length > 0) {
    const allVarieties = await client.commodityVariety.findMany({
      select: { id: true, commodityId: true, normalizedName: true },
    });
    for (const v of allVarieties) {
      varietyIds.set(`${v.commodityId}|${v.normalizedName}`, v.id);
    }
  }

  // Deduplicate prices against existing records for dates in CSV
  const dates = Array.from(
    new Set(records.map((r) => dataGovProvider.parseDate(r.arrivalDate).getTime()).filter((t) => !Number.isNaN(t)))
  );
  const minDate = new Date(Math.min(...dates));
  const maxDate = new Date(Math.max(...dates));
  const existingPrices = await client.marketPrice.findMany({
    where: { priceDate: { gte: minDate, lte: maxDate } },
    select: { marketId: true, commodityId: true, varietyId: true, priceDate: true },
  });
  const seenKeys = new Set<string>();
  for (const p of existingPrices) {
    seenKeys.add(`${p.marketId}|${p.commodityId}|${p.varietyId ?? ''}|${p.priceDate.getTime()}`);
  }

  const toInsert: Array<{
    marketId: string;
    commodityId: string;
    varietyId: string | null;
    minPrice: number;
    maxPrice: number;
    modalPrice: number;
    priceDate: Date;
    source: string;
    sourceUrl: string;
  }> = [];

  let latestDate: Date | null = null;

  for (const r of records) {
    const mId = marketIds.get(marketKey(r.market, r.district, r.state));
    const cId = commodityIds.get(normalizeStr(r.commodity));
    if (!mId || !cId) continue;

    const pDate = dataGovProvider.parseDate(r.arrivalDate);
    if (Number.isNaN(pDate.getTime())) continue;
    if (!latestDate || pDate > latestDate) latestDate = pDate;

    const vId = isIgnoredVariety(r.variety)
      ? null
      : (varietyIds.get(`${cId}|${normalizeStr(r.variety)}`) ?? null);

    const pKey = `${mId}|${cId}|${vId ?? ''}|${pDate.getTime()}`;
    if (seenKeys.has(pKey)) continue;
    seenKeys.add(pKey);

    toInsert.push({
      marketId: mId,
      commodityId: cId,
      varietyId: vId,
      minPrice: r.minPrice,
      maxPrice: r.maxPrice,
      modalPrice: r.modalPrice,
      priceDate: pDate,
      source: 'data.gov.in',
      sourceUrl: AGMARKNET_PAGE_URL,
    });
  }

  for (let i = 0; i < toInsert.length; i += 100) {
    await client.marketPrice.createMany({ data: toInsert.slice(i, i + 100) });
  }

  return { imported: toInsert.length, latestDate };
}

export async function getSyncStatus(): Promise<{
  isConfigured: boolean;
  lastSync: Date | null;
  totalRecords: number;
  recentLogs: Array<{ status: string; recordsImported: number; startedAt: Date; duration: number | null }>;
}> {
  const source = await defaultPrisma.dataSource.findUnique({
    where: { name: 'data.gov.in-agmarknet' },
    include: {
      syncLogs: {
        orderBy: { startedAt: 'desc' },
        take: 5,
        select: {
          status: true,
          recordsImported: true,
          startedAt: true,
          duration: true,
        },
      },
    },
  });

  const totalRecords = await defaultPrisma.marketPrice.count();

  return {
    isConfigured: dataGovProvider.isConfigured(),
    lastSync: source?.lastSyncAt ?? null,
    totalRecords,
    recentLogs: (source?.syncLogs ?? []).map((l: NonNullable<typeof source>['syncLogs'][number]) => ({
      status: l.status,
      recordsImported: l.recordsImported,
      startedAt: l.startedAt,
      duration: l.duration,
    })),
  };
}
