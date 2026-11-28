'use client';

import { Area, AreaChart, ResponsiveContainer } from 'recharts';

const NET_COLOR = '#22c55e';

export type SpeedPoint = { t: number; net: number };

export function SpeedChart({ data }: { data: SpeedPoint[] }) {
  return (
    <div className="pointer-events-none h-10 w-full pt-1">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data}>
          <defs>
            <linearGradient id="netFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={NET_COLOR} stopOpacity={0.25} />
              <stop offset="100%" stopColor={NET_COLOR} stopOpacity={0} />
            </linearGradient>
          </defs>

          <Area
            type="monotone"
            dataKey="net"
            stroke={NET_COLOR}
            fill="url(#netFill)"
            strokeWidth={1.75}
            dot={false}
            activeDot={false}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
