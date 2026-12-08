import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import type { PriceCompareItem } from '../../api/prices';

interface MandiCompareChartProps {
  data: PriceCompareItem[];
  height?: number;
}

export default function MandiCompareChart({ data, height = 320 }: MandiCompareChartProps) {
  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center h-48 bg-gray-50 rounded-lg text-gray-500 text-sm">
        No comparison data available
      </div>
    );
  }

  const chartData = data.map((item) => ({
    name: `${item.marketName}\n${item.state}`,
    shortName: item.marketName.length > 14 ? item.marketName.slice(0, 14) + '…' : item.marketName,
    min: item.minPrice,
    modal: item.modalPrice,
    max: item.maxPrice,
  }));

  return (
    <div>
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={chartData} margin={{ top: 8, right: 20, left: 10, bottom: 20 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
          <XAxis
            dataKey="shortName"
            tick={{ fontSize: 11, fill: '#6b7280' }}
            tickLine={false}
            interval={0}
            height={64}
            angle={-20}
            textAnchor="end"
          />
          <YAxis
            tick={{ fontSize: 11, fill: '#6b7280' }}
            tickLine={false}
            tickFormatter={(v) => `₹${(v / 1000).toFixed(1)}k`}
            width={55}
          />
          <Tooltip
            formatter={(value: number) => [`₹${value.toLocaleString('en-IN')}`, '']}
            contentStyle={{ borderRadius: 8, border: '1px solid #e5e7eb', fontSize: 12 }}
          />
          <Legend verticalAlign="top" height={32} iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="min" name="Min Price" fill="#d4d4d4" radius={[2, 2, 0, 0]} isAnimationActive={false} />
          <Bar dataKey="modal" name="Modal Price" fill="#15803d" radius={[2, 2, 0, 0]} isAnimationActive={false} />
          <Bar dataKey="max" name="Max Price" fill="#737373" radius={[2, 2, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
      <p className="text-xs text-[#737373] text-center mt-1">
        Wholesale APMC rates per quintal across markets.
      </p>
    </div>
  );
}
