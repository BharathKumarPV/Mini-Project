import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import axios from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataGovProvider } from '../src/services/dataGovProvider';
import { importAgmarknetCsv, parseAgmarknetCsv } from '../src/services/syncService';

describe('AGMARKNET data.gov.in provider and CSV snapshot ingestion', () => {
  const originalKey = process.env.DATA_GOV_API_KEY;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalKey === undefined) delete process.env.DATA_GOV_API_KEY;
    else process.env.DATA_GOV_API_KEY = originalKey;
  });

  it('checks DATA_GOV_API_KEY dynamically and sends lowercase filters[state] to data.gov.in', async () => {
    delete process.env.DATA_GOV_API_KEY;
    const provider = new DataGovProvider();
    expect(provider.isConfigured()).toBe(false);

    process.env.DATA_GOV_API_KEY = 'test-key-from-env';
    expect(provider.isConfigured()).toBe(true);

    const getSpy = vi.spyOn(axios, 'get').mockResolvedValueOnce({
      data: {
        records: [
          {
            state: 'Karnataka',
            district: 'Dharwad',
            market: 'APMC Hubballi',
            commodity: 'Onion',
            variety: 'Red',
            grade: 'FAQ',
            arrival_date: '09/12/2026',
            min_price: 1100,
            max_price: 1600,
            modal_price: 1400,
          },
        ],
        total: 1,
        count: 1,
        offset: 0,
        limit: 500,
      },
    } as never);

    const res = await provider.fetchPrices({ state: 'Karnataka', district: 'Dharwad', commodity: 'Onion' });
    expect(res.total).toBe(1);
    expect(getSpy).toHaveBeenCalledTimes(1);
    const callConfig = getSpy.mock.calls[0]?.[1] as { params?: Record<string, unknown> };
    expect(callConfig.params?.['filters[state]']).toBe('Karnataka');
    expect(callConfig.params?.['filters[district]']).toBe('Dharwad');
    expect(callConfig.params?.['filters[commodity]']).toBe('Onion');
    expect(callConfig.params?.['filters[State]']).toBeUndefined();
  });

  it('normalizes both live JSON numeric records and CSV PascalCase string records', () => {
    const provider = new DataGovProvider();

    const fromJson = provider.normalizeRecord({
      state: 'Madhya Pradesh',
      district: 'Chhatarpur',
      market: 'Bijawar APMC',
      commodity: 'Black Gram(Urd Beans)(Whole)',
      variety: 'Urda/Urd',
      grade: 'Non-FAQ',
      arrival_date: '09/12/2026',
      min_price: 5850,
      max_price: 6000,
      modal_price: 5850,
    });
    expect(fromJson).toEqual({
      state: 'Madhya Pradesh',
      district: 'Chhatarpur',
      market: 'Bijawar APMC',
      commodity: 'Black Gram(Urd Beans)(Whole)',
      variety: 'Urda/Urd',
      grade: 'Non-FAQ',
      arrivalDate: '09/12/2026',
      minPrice: 5850,
      maxPrice: 6000,
      modalPrice: 5850,
    });

    const fromCsv = provider.normalizeRecord({
      State: 'Tamil Nadu',
      District: 'Karur',
      Market: 'Gandhigramam(Uzhavar Sandhai)',
      Commodity: 'Banana',
      Variety: 'Other',
      Grade: 'Local',
      Arrival_Date: '09/12/2026',
      Min_x0020_Price: '5500',
      Max_x0020_Price: '6000',
      Modal_x0020_Price: '5750',
    });
    expect(fromCsv).toMatchObject({
      state: 'Tamil Nadu',
      market: 'Gandhigramam(Uzhavar Sandhai)',
      commodity: 'Banana',
      minPrice: 5500,
      maxPrice: 6000,
      modalPrice: 5750,
    });
    expect(provider.parseDate(fromCsv.arrivalDate).toISOString()).toBe('2026-12-09T00:00:00.000Z');
  });

  it('parses quoted CSV rows and inserts deduplicated records with coordinates via importAgmarknetCsv', async () => {
    const csvSample = [
      'State,District,Market,Commodity,Variety,Grade,Arrival_Date,Min_x0020_Price,Max_x0020_Price,Modal_x0020_Price',
      '"Madhya Pradesh",Chhatarpur,"Bijawar APMC","Black Gram(Urd Beans)(Whole)",Urda/Urd,Non-FAQ,09/12/2026,5850,6000,5850',
      'Karnataka,"Bengaluru South","Ramanagara APMC",Brinjal,Other,Local,09/12/2026,2000,3000,2500',
      'Karnataka,Dharwad,"Broken Zero Row",Onion,Other,Local,09/12/2026,0,0,0',
    ].join('\n');

    const parsed = parseAgmarknetCsv(csvSample);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].state).toBe('Madhya Pradesh');
    expect(parsed[1].modalPrice).toBe(2500);

    const tmpCsv = path.join(os.tmpdir(), `kc-agmarknet-test-${Date.now()}.csv`);
    fs.writeFileSync(tmpCsv, csvSample, 'utf8');

    const createdMarkets: unknown[] = [];
    const createdPrices: unknown[] = [];
    const fakePrisma = {
      market: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'm1', name: 'Bijawar APMC', district: 'Chhatarpur', state: 'Madhya Pradesh' },
          { id: 'm2', name: 'Ramanagara APMC', district: 'Bengaluru South', state: 'Karnataka' },
        ]),
        createMany: vi.fn().mockImplementation(async ({ data }) => {
          createdMarkets.push(...data);
          return { count: data.length };
        }),
      },
      commodity: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'c1', normalizedName: 'black_gram(urd_beans)(whole)' },
          { id: 'c2', normalizedName: 'brinjal' },
        ]),
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      commodityVariety: {
        findMany: vi.fn().mockResolvedValue([{ id: 'v1', commodityId: 'c1', normalizedName: 'urda/urd' }]),
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      marketPrice: {
        findMany: vi.fn().mockResolvedValue([]),
        createMany: vi.fn().mockImplementation(async ({ data }) => {
          createdPrices.push(...data);
          return { count: data.length };
        }),
      },
    };

    try {
      const result = await importAgmarknetCsv(tmpCsv, fakePrisma as never);
      expect(result.imported).toBe(2);
      expect(result.latestDate?.toISOString()).toBe('2026-12-09T00:00:00.000Z');
      expect(createdPrices).toHaveLength(2);
      expect((createdPrices[0] as { source: string }).source).toBe('data.gov.in');
    } finally {
      fs.rmSync(tmpCsv, { force: true });
    }
  });
});
