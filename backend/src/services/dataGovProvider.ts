import axios from 'axios';

const DATA_GOV_BASE_URL = 'https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070';

export interface DataGovRecord {
  state?: string;
  district?: string;
  market?: string;
  commodity?: string;
  variety?: string;
  grade?: string;
  arrival_date?: string;
  min_price?: string | number;
  max_price?: string | number;
  modal_price?: string | number;
  // CSV download headers from data.gov.in
  State?: string;
  District?: string;
  Market?: string;
  Commodity?: string;
  Variety?: string;
  Grade?: string;
  Arrival_Date?: string;
  'Min_x0020_Price'?: string | number;
  'Max_x0020_Price'?: string | number;
  'Modal_x0020_Price'?: string | number;
}

export interface NormalizedDataGovRecord {
  state: string;
  district: string;
  market: string;
  commodity: string;
  variety: string;
  grade: string;
  arrivalDate: string;
  minPrice: number;
  maxPrice: number;
  modalPrice: number;
}

export interface DataGovResponse {
  records: DataGovRecord[];
  total: number;
  count: number;
  offset: number;
  limit: number;
}

export interface FetchOptions {
  state?: string;
  district?: string;
  market?: string;
  commodity?: string;
  variety?: string;
  limit?: number;
  offset?: number;
}

export class DataGovProvider {
  private getApiKey(): string | null {
    const key = (process.env.DATA_GOV_API_KEY ?? '').trim();
    return key.length > 0 ? key : null;
  }

  isConfigured(): boolean {
    return this.getApiKey() !== null;
  }

  async fetchPrices(options: FetchOptions = {}): Promise<DataGovResponse> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new Error('DATA_GOV_API_KEY is not configured');
    }

    const params: Record<string, string | number> = {
      'api-key': apiKey,
      format: 'json',
      limit: options.limit ?? 500,
      offset: options.offset ?? 0,
    };

    // data.gov.in JSON resource endpoint expects lowercase field filter keys.
    if (options.state) params['filters[state]'] = options.state;
    if (options.district) params['filters[district]'] = options.district;
    if (options.market) params['filters[market]'] = options.market;
    if (options.commodity) params['filters[commodity]'] = options.commodity;
    if (options.variety) params['filters[variety]'] = options.variety;

    const response = await axios.get<DataGovResponse>(DATA_GOV_BASE_URL, {
      params,
      timeout: 30000,
    });

    return response.data;
  }

  async fetchAllPagesForState(state: string, maxRecords = 2000): Promise<DataGovRecord[]> {
    const allRecords: DataGovRecord[] = [];
    let offset = 0;
    const limit = Math.min(500, maxRecords);

    for (;;) {
      const data = await this.fetchPrices({ state, limit, offset });
      const batch = Array.isArray(data.records) ? data.records : [];
      allRecords.push(...batch);

      if (allRecords.length >= data.total || allRecords.length >= maxRecords || batch.length < limit) {
        break;
      }

      offset += limit;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    return allRecords.slice(0, maxRecords);
  }

  normalizeRecord(raw: DataGovRecord): NormalizedDataGovRecord {
    return {
      state: String(raw.state ?? raw.State ?? '').trim(),
      district: String(raw.district ?? raw.District ?? '').trim(),
      market: String(raw.market ?? raw.Market ?? '').trim(),
      commodity: String(raw.commodity ?? raw.Commodity ?? '').trim(),
      variety: String(raw.variety ?? raw.Variety ?? '').trim(),
      grade: String(raw.grade ?? raw.Grade ?? '').trim(),
      arrivalDate: String(raw.arrival_date ?? raw.Arrival_Date ?? '').trim(),
      minPrice: this.parsePrice(raw.min_price ?? raw['Min_x0020_Price']),
      maxPrice: this.parsePrice(raw.max_price ?? raw['Max_x0020_Price']),
      modalPrice: this.parsePrice(raw.modal_price ?? raw['Modal_x0020_Price']),
    };
  }

  parseDate(dateStr: string): Date {
    const trimmed = String(dateStr ?? '').trim();
    const parts = trimmed.split('/');
    if (parts.length === 3) {
      const [day, month, year] = parts;
      return new Date(`${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T00:00:00.000Z`);
    }
    return new Date(trimmed);
  }

  parsePrice(priceVal: string | number | null | undefined): number {
    if (typeof priceVal === 'number') {
      return Number.isFinite(priceVal) ? priceVal : 0;
    }
    const cleaned = String(priceVal ?? '').replace(/[^0-9.]/g, '');
    const val = parseFloat(cleaned);
    return Number.isFinite(val) ? val : 0;
  }
}

export const dataGovProvider = new DataGovProvider();
