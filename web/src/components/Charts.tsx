import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { compactMoney, money } from '../lib/format';

const axisStyle = { fontSize: 11, fill: '#8b89a0' };

export function ClaimsDonut({ data }: { data: { name: string; value: number; color: string }[] }) {
  const total = data.reduce((sum, item) => sum + item.value, 0);
  return (
    <div className="relative h-[220px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={data}
            dataKey="value"
            nameKey="name"
            innerRadius={68}
            outerRadius={92}
            paddingAngle={3}
            cornerRadius={8}
            stroke="none"
            startAngle={90}
            endAngle={-270}
          >
            {data.map((entry) => (
              <Cell key={entry.name} fill={entry.color} />
            ))}
          </Pie>
          <Tooltip
            contentStyle={{ borderRadius: 12, border: '1px solid #eceaf4', fontSize: 12, boxShadow: '0 12px 30px -20px rgba(25,23,49,.5)' }}
            formatter={(value: number, name: string) => [`${value} claims`, name]}
          />
        </PieChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-display text-2xl font-semibold leading-none">{total}</span>
        <span className="mt-1 text-[11px] text-muted">decisions</span>
      </div>
    </div>
  );
}

export function AmountTrend({ data }: { data: { day: string; average: number; median: number }[] }) {
  return (
    <div className="h-[260px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
          <defs>
            <linearGradient id="avgFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#5b3df5" stopOpacity={0.28} />
              <stop offset="100%" stopColor="#5b3df5" stopOpacity={0.02} />
            </linearGradient>
            <linearGradient id="medFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#e879f9" stopOpacity={0.3} />
              <stop offset="100%" stopColor="#e879f9" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="4 6" stroke="#f0eef7" vertical={false} />
          <XAxis dataKey="day" tick={axisStyle} axisLine={false} tickLine={false} dy={8} />
          <YAxis tick={axisStyle} axisLine={false} tickLine={false} tickFormatter={(value) => compactMoney(Number(value))} width={62} />
          <Tooltip
            contentStyle={{ borderRadius: 12, border: '1px solid #eceaf4', fontSize: 12, boxShadow: '0 12px 30px -20px rgba(25,23,49,.5)' }}
            formatter={(value: number, name: string) => [money(value), name === 'average' ? 'Average claim' : 'Median claim']}
            labelStyle={{ color: '#191731', fontWeight: 600 }}
          />
          <Area type="monotone" dataKey="average" stroke="#5b3df5" strokeWidth={2.5} fill="url(#avgFill)" activeDot={{ r: 5, strokeWidth: 2, stroke: '#fff' }} />
          <Area type="monotone" dataKey="median" stroke="#e879f9" strokeWidth={2.5} fill="url(#medFill)" activeDot={{ r: 5, strokeWidth: 2, stroke: '#fff' }} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ConsumptionList({ data }: { data: { name: string; value: number }[] }) {
  const max = Math.max(1, ...data.map((item) => item.value));
  const palette = ['#4c1d95', '#7c3aed', '#a78bfa', '#e879f9', '#f0abfc'];
  return (
    <div className="space-y-3.5">
      {data.slice(0, 5).map((item, index) => (
        <div key={item.name}>
          <div className="mb-1.5 flex items-center justify-between text-[12px]">
            <span className="flex items-center gap-2 font-medium text-ink">
              <span className="size-2 rounded-full" style={{ background: palette[index % palette.length] }} />
              {item.name}
            </span>
            <span className="font-semibold text-ink">{money(item.value)}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-[#f4f1fb]">
            <div className="h-full rounded-full" style={{ width: `${Math.round((item.value / max) * 100)}%`, background: palette[index % palette.length] }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function StageBars({ data }: { data: { stage: string; claims: number }[] }) {
  return (
    <div className="h-[280px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ left: 8, right: 16 }}>
          <CartesianGrid horizontal={false} stroke="#f0eef7" />
          <XAxis type="number" tick={axisStyle} axisLine={false} tickLine={false} allowDecimals={false} />
          <YAxis type="category" dataKey="stage" tick={axisStyle} axisLine={false} tickLine={false} width={120} />
          <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #eceaf4', fontSize: 12 }} cursor={{ fill: '#f8f6ff' }} />
          <Bar dataKey="claims" fill="#5b3df5" radius={[0, 8, 8, 0]} barSize={14} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function MiniTrend({ data }: { data: { value: number }[] }) {
  return (
    <div className="h-10 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data}>
          <Area type="monotone" dataKey="value" stroke="#5b3df5" strokeWidth={2} fill="#5b3df51a" />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
