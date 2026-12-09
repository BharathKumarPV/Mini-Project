/**
 * KisanConnect Seed Script
 * Seeds DEMO users, markets, commodities, products, shop reference prices and mandi price history.
 * - Every demo marketplace row has isDemo: true; every demo mandi price has source "demo-seed".
 * - Demo accounts are NEVER created when NODE_ENV=production unless BOTH ALLOW_DEMO_SEED_IN_PRODUCTION=true
 *   and SEED_DEMO_PASSWORD (min 8 chars) are set; SEED_DEMO_PASSWORD is then used for every demo account.
 * - Existing demo users keep their current password hashes unless SEED_RESET_PASSWORDS=true is set.
 */

import 'dotenv/config';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { toPaise } from './lib/money';
import { toKg } from './lib/units';
import { importAgmarknetCsv, AGMARKNET_RESOURCE_URL } from './services/syncService';

const prisma = new PrismaClient();

const DEMO_MARKETS = [
  { name: 'Azadpur Mandi', state: 'Delhi', district: 'North West Delhi', latitude: 28.7225, longitude: 77.1617 },
  { name: 'APMC Market Pune', state: 'Maharashtra', district: 'Pune', latitude: 18.5204, longitude: 73.8567 },
  { name: 'Koyambedu Market', state: 'Tamil Nadu', district: 'Chennai', latitude: 13.0715, longitude: 80.1880 },
  { name: 'Yeshwanthpur Market', state: 'Karnataka', district: 'Bangalore', latitude: 13.0302, longitude: 77.5513 },
  { name: 'Ghazipur Mandi', state: 'Uttar Pradesh', district: 'Ghazipur', latitude: 25.5858, longitude: 83.5630 },
  { name: 'Lasalgaon APMC', state: 'Maharashtra', district: 'Nashik', latitude: 20.1167, longitude: 74.0833 },
  { name: 'Khurja Mandi', state: 'Uttar Pradesh', district: 'Bulandshahr', latitude: 28.2510, longitude: 77.8560 },
  { name: 'Vashi APMC', state: 'Maharashtra', district: 'Navi Mumbai', latitude: 19.0658, longitude: 73.0005 },
  { name: 'Ahmedabad APMC', state: 'Gujarat', district: 'Ahmedabad', latitude: 23.0225, longitude: 72.5714 },
  { name: 'Jalandhar Grain Market', state: 'Punjab', district: 'Jalandhar', latitude: 31.3260, longitude: 75.5762 },
];

const DEMO_COMMODITIES = [
  { name: 'Tomato', normalizedName: 'tomato', category: 'VEGETABLE' },
  { name: 'Onion', normalizedName: 'onion', category: 'VEGETABLE' },
  { name: 'Potato', normalizedName: 'potato', category: 'VEGETABLE' },
  { name: 'Brinjal', normalizedName: 'brinjal', category: 'VEGETABLE' },
  { name: 'Capsicum', normalizedName: 'capsicum', category: 'VEGETABLE' },
  { name: 'Green Chilli', normalizedName: 'green_chilli', category: 'VEGETABLE' },
  { name: 'Cauliflower', normalizedName: 'cauliflower', category: 'VEGETABLE' },
  { name: 'Cabbage', normalizedName: 'cabbage', category: 'VEGETABLE' },
  { name: 'Carrot', normalizedName: 'carrot', category: 'VEGETABLE' },
  { name: 'Mango', normalizedName: 'mango', category: 'FRUIT' },
  { name: 'Banana', normalizedName: 'banana', category: 'FRUIT' },
  { name: 'Apple', normalizedName: 'apple', category: 'FRUIT' },
  { name: 'Grapes', normalizedName: 'grapes', category: 'FRUIT' },
  { name: 'Pomegranate', normalizedName: 'pomegranate', category: 'FRUIT' },
  { name: 'Wheat', normalizedName: 'wheat', category: 'GRAIN' },
  { name: 'Rice', normalizedName: 'rice', category: 'GRAIN' },
  { name: 'Maize', normalizedName: 'maize', category: 'GRAIN' },
  { name: 'Tur Dal', normalizedName: 'tur_dal', category: 'PULSE' },
  { name: 'Chana', normalizedName: 'chana', category: 'PULSE' },
  { name: 'Groundnut', normalizedName: 'groundnut', category: 'OILSEED' },
  { name: 'Mustard', normalizedName: 'mustard', category: 'OILSEED' },
  { name: 'Turmeric', normalizedName: 'turmeric', category: 'SPICE' },
  { name: 'Coriander', normalizedName: 'coriander', category: 'SPICE' },
  { name: 'Cumin', normalizedName: 'cumin', category: 'SPICE' },
];

// Demo prices (per quintal, INR) — realistic range
// [minPrice, maxPrice, modalPrice]
const COMMODITY_PRICES: Record<string, [number, number, number]> = {
  tomato: [800, 2400, 1600],
  onion: [600, 1800, 1200],
  potato: [500, 1200, 800],
  brinjal: [600, 1600, 1100],
  capsicum: [1500, 4000, 2800],
  green_chilli: [1000, 3500, 2200],
  cauliflower: [700, 1800, 1200],
  cabbage: [400, 1000, 700],
  carrot: [800, 2000, 1400],
  mango: [2000, 6000, 4000],
  banana: [800, 1800, 1200],
  apple: [4000, 9000, 6500],
  grapes: [3000, 8000, 5500],
  pomegranate: [5000, 12000, 8000],
  wheat: [2100, 2400, 2250],
  rice: [3000, 5000, 3800],
  maize: [1500, 2000, 1750],
  tur_dal: [8000, 12000, 9500],
  chana: [5000, 7000, 5800],
  groundnut: [5000, 7000, 6200],
  mustard: [5000, 6500, 5500],
  turmeric: [8000, 15000, 11000],
  coriander: [5000, 9000, 7000],
  cumin: [15000, 25000, 20000],
};

async function createDemoMarketPrices(
  marketId: string,
  commodityId: string,
  normalizedName: string,
  varietyId: string | null
) {
  const [baseMin, baseMax, baseModal] = COMMODITY_PRICES[normalizedName] ?? [1000, 2000, 1500];

  // Generate 90 days of historical prices with slight variation
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const existingCount = await prisma.marketPrice.count({ where: { marketId, commodityId } });
  if (existingCount > 0) return; // Skip if already seeded

  const priceRecords = [];
  for (let i = 90; i >= 0; i--) {
    const date = new Date(today);
    date.setDate(date.getDate() - i);

    // Skip ~20% of days (market closed / no arrivals)
    if (Math.random() < 0.2) continue;

    const variation = 0.8 + Math.random() * 0.4; // ±20% variation
    const seasonal = 1 + 0.1 * Math.sin((i / 90) * Math.PI * 2); // Slight seasonal

    const minPrice = Math.round(baseMin * variation * seasonal);
    const maxPrice = Math.round(baseMax * variation * seasonal);
    const modalPrice = Math.round(baseModal * variation * seasonal);

    priceRecords.push({
      marketId,
      commodityId,
      varietyId,
      minPrice,
      maxPrice,
      modalPrice,
      arrivals: Math.round(5 + Math.random() * 100), // tonnes
      priceDate: date,
      source: 'demo-seed',
      sourceUrl: null,
    });
  }

  await prisma.marketPrice.createMany({ data: priceRecords });
}

interface DemoFarmer {
  email: string; name: string; mobile: string; village: string; district: string; state: string; lat: number; lng: number;
  products: Array<{ key: string; title: string; description: string; quantity: number; unit: string; price: number }>;
}

// 10 farmers across 5 states (MH, KA, TN, UP, MP). Coordinates are approximate village-level points near each district.
const DEMO_FARMERS: DemoFarmer[] = [
  { email: 'farmer@demo.in', name: 'Ramesh Kumar', mobile: '9000000002', village: 'Rampur', district: 'Nashik', state: 'Maharashtra', lat: 20.0112, lng: 73.7605, products: [
    { key: 'onion', title: 'Red Onion, Lasalgaon origin', description: 'Red onions, high dry matter. 25 kg bags.', quantity: 200, unit: 'Quintal', price: 1400 },
    { key: 'tomato', title: 'Fresh Hybrid Tomatoes', description: 'Grade A hybrid tomatoes.', quantity: 50, unit: 'Quintal', price: 1800 },
    { key: 'grapes', title: 'Thompson Seedless Grapes', description: 'Uniform berry size.', quantity: 20, unit: 'Quintal', price: 6000 },
  ] },
  { email: 'farmer2@demo.in', name: 'Sunita Patil', mobile: '9000000012', village: 'Hadapsar', district: 'Pune', state: 'Maharashtra', lat: 18.4967, lng: 73.9417, products: [
    { key: 'onion', title: 'Pune Red Onion, small lots', description: 'Fresh from Pune district farms.', quantity: 80, unit: 'Quintal', price: 1550 },
    { key: 'tomato', title: 'Tomatoes, Pune district', description: 'Desi tomatoes.', quantity: 30, unit: 'Quintal', price: 1750 },
  ] },
  { email: 'farmer3@demo.in', name: 'Ganesh Jadhav', mobile: '9000000013', village: 'Tasgaon', district: 'Sangli', state: 'Maharashtra', lat: 17.0366, lng: 74.6046, products: [
    { key: 'onion', title: 'Sangli Onion, wholesale lot', description: 'Farm-direct Nashik-type red onions.', quantity: 150, unit: 'Quintal', price: 1250 },
    { key: 'grapes', title: 'Sangli Grapes', description: 'Export grade.', quantity: 25, unit: 'Quintal', price: 5800 },
  ] },
  { email: 'farmer4@demo.in', name: 'Lakshmi Gowda', mobile: '9000000014', village: 'Hunsur', district: 'Mysuru', state: 'Karnataka', lat: 12.3060, lng: 76.2897, products: [
    { key: 'tomato', title: 'Mysuru Tomatoes', description: 'Hybrid tomatoes.', quantity: 60, unit: 'Quintal', price: 1650 },
    { key: 'onion', title: 'Onion, Mysuru', description: 'Medium size onions.', quantity: 70, unit: 'Quintal', price: 1500 },
  ] },
  { email: 'farmer5@demo.in', name: 'Basavaraj Hiremath', mobile: '9000000015', village: 'Kalghatgi', district: 'Dharwad', state: 'Karnataka', lat: 15.1833, lng: 74.9667, products: [
    { key: 'onion', title: 'Dharwad Onion', description: 'Dry onions.', quantity: 120, unit: 'Quintal', price: 1450 },
    { key: 'potato', title: 'Potato, Dharwad', description: 'Table potato.', quantity: 40, unit: 'Quintal', price: 950 },
  ] },
  { email: 'farmer6@demo.in', name: 'Murugan S', mobile: '9000000016', village: 'Bhavani', district: 'Erode', state: 'Tamil Nadu', lat: 11.4455, lng: 77.6811, products: [
    { key: 'turmeric', title: 'Erode Turmeric Finger', description: 'Polished fingers. Curcumin 3.5%+.', quantity: 30, unit: 'Quintal', price: 12000 },
    { key: 'onion', title: 'Small Onion, Erode', description: 'Sambar onions.', quantity: 40, unit: 'Quintal', price: 1700 },
  ] },
  { email: 'farmer7@demo.in', name: 'Selvi Rajan', mobile: '9000000017', village: 'Pollachi', district: 'Coimbatore', state: 'Tamil Nadu', lat: 10.6609, lng: 77.0048, products: [
    { key: 'tomato', title: 'Coimbatore Tomatoes', description: 'Hybrid.', quantity: 45, unit: 'Quintal', price: 1900 },
    { key: 'banana', title: 'Robusta Banana', description: 'Green bunches.', quantity: 35, unit: 'Quintal', price: 1300 },
  ] },
  { email: 'farmer8@demo.in', name: 'Anil Yadav', mobile: '9000000018', village: 'Fatehabad', district: 'Agra', state: 'Uttar Pradesh', lat: 27.0197, lng: 78.3047, products: [
    { key: 'potato', title: 'Pukhraj Potato from Agra', description: 'Pukhraj variety, 35-50mm.', quantity: 100, unit: 'Quintal', price: 900 },
    { key: 'onion', title: 'Onion, Agra', description: 'Dry onions.', quantity: 60, unit: 'Quintal', price: 1350 },
  ] },
  { email: 'farmer9@demo.in', name: 'Rajesh Singh', mobile: '9000000019', village: 'Malihabad', district: 'Lucknow', state: 'Uttar Pradesh', lat: 26.9238, lng: 80.7123, products: [
    { key: 'wheat', title: 'Lucknow Wheat', description: 'Sharbati blend.', quantity: 300, unit: 'Quintal', price: 2300 },
    { key: 'potato', title: 'Potato, Lucknow', description: 'Fresh dug.', quantity: 80, unit: 'Quintal', price: 850 },
  ] },
  { email: 'farmer10@demo.in', name: 'Meena Verma', mobile: '9000000020', village: 'Sehore', district: 'Bhopal', state: 'Madhya Pradesh', lat: 23.2029, lng: 77.0851, products: [
    { key: 'wheat', title: 'Sharbati Wheat (Premium)', description: 'High gluten, ideal for atta mills.', quantity: 500, unit: 'Quintal', price: 2350 },
    { key: 'onion', title: 'Onion, Bhopal', description: 'Red onions.', quantity: 90, unit: 'Quintal', price: 1380 },
  ] },
];

const DEMO_BUYERS = [
  { email: 'buyer@demo.in', name: 'Priya Traders', mobile: '9000000003', company: 'Priya Agro Traders', district: 'Pune', state: 'Maharashtra', lat: 18.5314, lng: 73.8446 },
  { email: 'buyer2@demo.in', name: 'Bangalore Fresh Mart', mobile: '9000000004', company: 'Bangalore Fresh Mart', district: 'Bangalore', state: 'Karnataka', lat: 12.9352, lng: 77.6245 },
  { email: 'buyer3@demo.in', name: 'Chennai Greens', mobile: '9000000005', company: 'Chennai Greens', district: 'Chennai', state: 'Tamil Nadu', lat: 13.0418, lng: 80.2341 },
];

async function main() {
  console.log('[Seed] Starting KisanConnect seed...');

  const isProd = process.env.NODE_ENV === 'production';
  const seedPw = process.env.SEED_DEMO_PASSWORD || undefined; // normalize empty string to undefined
  const allowProdSeed = process.env.ALLOW_DEMO_SEED_IN_PRODUCTION === 'true';
  const resetPasswords = process.env.SEED_RESET_PASSWORDS === 'true';
  if (isProd && (!allowProdSeed || !seedPw || seedPw.length < 8)) {
    throw new Error('Refusing to create demo accounts in production. Set ALLOW_DEMO_SEED_IN_PRODUCTION=true and SEED_DEMO_PASSWORD (min 8 chars) to override, or do not run the seed.');
  }
  if (seedPw && seedPw.length < 8) throw new Error('SEED_DEMO_PASSWORD must be at least 8 characters.');
  const pw = (fallback: string) => bcrypt.hash(seedPw ?? fallback, 12);

  // ─── Users ───────────────────────────────────────────────────────
  console.log('[Seed] Creating DEMO users...');
  const adminHash = await pw('admin123');
  const farmerHash = await pw('farmer123');
  const buyerHash = await pw('buyer123');

  await prisma.user.upsert({
    where: { email: 'admin@kisanconnect.in' },
    create: { name: 'Admin KisanConnect', email: 'admin@kisanconnect.in', mobile: '9000000001', passwordHash: adminHash, role: 'ADMIN' },
    update: resetPasswords ? { passwordHash: adminHash } : {},
  });

  const farmerIds: Record<string, string> = {};
  for (const f of DEMO_FARMERS) {
    const u = await prisma.user.upsert({
      where: { email: f.email },
      create: {
        name: f.name, email: f.email, mobile: f.mobile, passwordHash: farmerHash, role: 'FARMER',
        farmerProfile: { create: { village: f.village, district: f.district, state: f.state, latitude: f.lat, longitude: f.lng, farmSize: 5.5, farmSizeUnit: 'acres' } },
      },
      update: resetPasswords ? { passwordHash: farmerHash } : {},
    });
    farmerIds[f.email] = u.id;
    // Existing demo farmers created by an older seed get coordinates added without touching anything else.
    await prisma.farmerProfile.updateMany({ where: { userId: u.id, latitude: null }, data: { latitude: f.lat, longitude: f.lng } });
  }

  const buyerIds: Record<string, string> = {};
  for (const b of DEMO_BUYERS) {
    const u = await prisma.user.upsert({
      where: { email: b.email },
      create: {
        name: b.name, email: b.email, mobile: b.mobile, passwordHash: buyerHash, role: 'BUYER',
        buyerProfile: { create: { companyName: b.company, district: b.district, state: b.state, buyerType: 'TRADER', latitude: b.lat, longitude: b.lng } },
      },
      update: resetPasswords ? { passwordHash: buyerHash } : {},
    });
    buyerIds[b.email] = u.id;
    await prisma.buyerProfile.updateMany({ where: { userId: u.id, latitude: null }, data: { latitude: b.lat, longitude: b.lng } });
  }
  console.log(`[Seed] Users: 1 admin, ${DEMO_FARMERS.length} farmers, ${DEMO_BUYERS.length} buyers`);

  // ─── Markets ──────────────────────────────────────────────────────
  console.log('[Seed] Creating demo markets...');
  const marketIds: string[] = [];
  for (const m of DEMO_MARKETS) {
    const market = await prisma.market.upsert({
      where: { name_district_state: { name: m.name, district: m.district, state: m.state } },
      create: m,
      update: {},
    });
    marketIds.push(market.id);
  }

  // ─── Commodities ──────────────────────────────────────────────────
  console.log('[Seed] Creating commodities...');
  const commodityMap: Record<string, string> = {};
  for (const c of DEMO_COMMODITIES) {
    const commodity = await prisma.commodity.upsert({ where: { normalizedName: c.normalizedName }, create: c, update: {} });
    commodityMap[c.normalizedName] = commodity.id;
  }
  const varieties: Record<string, string[]> = { tomato: ['Hybrid', 'Desi', 'Cherry'], onion: ['Red', 'White', 'Pink'] };
  for (const [key, names] of Object.entries(varieties)) {
    const commodityId = commodityMap[key];
    if (!commodityId) continue;
    for (const v of names) {
      await prisma.commodityVariety.upsert({
        where: { commodityId_normalizedName: { commodityId, normalizedName: v.toLowerCase() } },
        create: { commodityId, name: v, normalizedName: v.toLowerCase() },
        update: {},
      });
    }
  }

  // ─── Demo Market Prices (source "demo-seed": must stay labelled DEMO in the UI) ──
  console.log('[Seed] Generating DEMO mandi prices (90-day history)...');
  for (const marketId of marketIds) {
    for (const commodity of DEMO_COMMODITIES) {
      const commodityId = commodityMap[commodity.normalizedName];
      if (commodityId) await createDemoMarketPrices(marketId, commodityId, commodity.normalizedName, null);
    }
  }

  // ─── Shop reference prices (DEMO ASSUMPTIONS, per kg) ─────────────
  // Onion Rs 70/kg matches the brief example (Rs 350 for 5 kg). Others are 2x the demo mandi modal price per kg: an assumption, not data.
  console.log('[Seed] Creating DEMO shop reference prices...');
  for (const c of DEMO_COMMODITIES) {
    const commodityId = commodityMap[c.normalizedName];
    if (!commodityId) continue;
    const modal = (COMMODITY_PRICES[c.normalizedName] ?? [0, 0, 1500])[2];
    const rupeesPerKg = c.normalizedName === 'onion' ? 70 : Math.round((modal / 100) * 2);
    const exists = await prisma.referencePrice.findFirst({ where: { commodityId, state: null, district: null } });
    if (!exists) {
      await prisma.referencePrice.create({
        data: { commodityId, pricePerKgPaise: toPaise(rupeesPerKg), source: 'demo-assumption', isDemo: true },
      });
    }
  }

  // ─── Demo Products ────────────────────────────────────────────────
  console.log('[Seed] Creating DEMO marketplace products...');
  for (const f of DEMO_FARMERS) {
    for (const dp of f.products) {
      const commodityId = commodityMap[dp.key];
      if (!commodityId) continue;
      const farmerId = farmerIds[f.email];
      const existing = await prisma.product.findFirst({ where: { title: dp.title, farmerId } });
      if (existing) continue;
      const kg = toKg(dp.quantity, dp.unit);
      await prisma.product.create({
        data: {
          farmerId, commodityId, title: dp.title, description: dp.description,
          quantity: dp.quantity, unit: dp.unit, price: dp.price, pricePaise: toPaise(dp.price),
          quantityKg: kg === null ? null : Math.round(kg * 1000) / 1000,
          location: `${f.district}, ${f.state}`, isDemo: true, isActive: true,
        },
      });
    }
  }

  // ─── Demo Order ───────────────────────────────────────────────────
  console.log('[Seed] Creating seeded order...');
  const demoBuyerId = buyerIds['buyer@demo.in'];
  const demoFarmerId = farmerIds['farmer@demo.in'];
  const firstProduct = await prisma.product.findFirst({ where: { farmerId: demoFarmerId, isDemo: true, isActive: true, unit: 'Quintal' } });
  if (firstProduct && !(await prisma.order.findFirst({ where: { buyerId: demoBuyerId, farmerId: demoFarmerId } }))) {
    const line = Math.round((firstProduct.pricePaise ?? toPaise(firstProduct.price)) * 0.1); // 10 kg = 0.1 quintal
    await prisma.order.create({
      data: {
        buyerId: demoBuyerId, farmerId: demoFarmerId, status: 'ACCEPTED', totalAmount: line / 100, totalPaise: line, farmTotalPaise: line,
        quantityKg: 10, fulfilment: 'SINGLE', notes: 'Standard wholesale order', isDemo: true,
        items: { create: { productId: firstProduct.id, quantity: 10, unit: 'KG', price: firstProduct.price, quantityKg: 10, pricePaise: firstProduct.pricePaise ?? toPaise(firstProduct.price), lineTotalPaise: line } },
      },
    });
  }

  // ─── Data Source & AGMARKNET Dataset Snapshot ─────────────────────
  const dataSource = await prisma.dataSource.upsert({
    where: { name: 'data.gov.in-agmarknet' },
    create: { name: 'data.gov.in-agmarknet', url: AGMARKNET_RESOURCE_URL, isActive: true, status: 'IDLE' },
    update: {},
  });

  const csvPath = path.resolve(__dirname, '../data/agmarknet-latest.csv');
  const csvResult = await importAgmarknetCsv(csvPath, prisma);
  if (csvResult.imported > 0) {
    const syncTime = csvResult.latestDate ?? new Date();
    await prisma.dataSource.update({
      where: { id: dataSource.id },
      data: {
        status: 'SUCCESS',
        lastSyncAt: syncTime,
        recordsImported: csvResult.imported,
      },
    });
    await prisma.dataSyncLog.create({
      data: {
        dataSourceId: dataSource.id,
        status: 'SUCCESS',
        completedAt: syncTime,
        recordsImported: csvResult.imported,
        duration: 1200,
      },
    });
    console.log(`[Seed] Imported ${csvResult.imported} live AGMARKNET records from snapshot.`);
  }

  console.log('[Seed] Seed complete.');
  if (seedPw) {
    console.log('[Seed] Accounts seeded using configured SEED_DEMO_PASSWORD.');
  } else {
    console.log('[Seed] Local test credentials ready (not used in production).');
  }
}

main()
  .catch((err) => {
    console.error('[Seed] Error:', err instanceof Error ? err.message : err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
