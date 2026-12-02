import { PieChart, Pie, Cell, ResponsiveContainer } from 'recharts';
import type { EventAttendanceSummaryDto } from '@raid-ledger/contract';

interface EventAttendanceDonutProps {
    summary: EventAttendanceSummaryDto;
}

/** Outcome series on the theme's status tokens (ROK-2346), so all fifteen schemes remap them. */
const COLORS = {
    attended: 'var(--color-success)',
    noShow: 'var(--color-danger)',
    excused: 'var(--color-warning)',
    unmarked: 'var(--color-dim)',
};

function buildChartData(summary: EventAttendanceSummaryDto) {
    return [
        { name: 'Attended', value: summary.attended, color: COLORS.attended },
        { name: 'No-Show', value: summary.noShow, color: COLORS.noShow },
        { name: 'Excused', value: summary.excused, color: COLORS.excused },
        { name: 'Unmarked', value: summary.unmarked, color: COLORS.unmarked },
    ].filter((d) => d.value > 0);
}

function DonutChart({ chartData, ratePercent }: { chartData: { name: string; value: number; color: string }[]; ratePercent: number }) {
    return (
        <div className="relative w-48 h-48">
            <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                    <Pie data={chartData} cx="50%" cy="50%" innerRadius={50} outerRadius={80} paddingAngle={2} dataKey="value">
                        {chartData.map((entry, index) => (<Cell key={`cell-${index}`} fill={entry.color} />))}
                    </Pie>
                </PieChart>
            </ResponsiveContainer>
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <div className="flex flex-col items-center bg-surface/95 rounded-full px-4 py-2">
                    <span className="text-2xl font-bold text-foreground">{ratePercent}%</span>
                    <span className="text-xs text-muted">attended</span>
                </div>
            </div>
        </div>
    );
}

function StatsGrid({ summary }: { summary: EventAttendanceSummaryDto }) {
    return (
        <div className="grid grid-cols-2 gap-3 text-sm">
            <StatPill label="Attended" value={summary.attended} color="bg-success" />
            <StatPill label="No-Show" value={summary.noShow} color="bg-danger" />
            <StatPill label="Excused" value={summary.excused} color="bg-warning" />
            <StatPill label="Unmarked" value={summary.unmarked} color="bg-dim" />
            <div className="col-span-2 pt-2 border-t border-edge">
                <span className="text-muted">Total: {summary.total} signups</span>
            </div>
        </div>
    );
}

export function EventAttendanceDonut({ summary }: EventAttendanceDonutProps) {
    const chartData = buildChartData(summary);
    const ratePercent = Math.round(summary.attendanceRate * 100);

    return (
        <div className="bg-surface rounded-lg border border-edge p-6">
            <h3 className="text-lg font-semibold text-foreground mb-4">Attendance Summary</h3>
            <div className="flex flex-col sm:flex-row items-center gap-6">
                <DonutChart chartData={chartData} ratePercent={ratePercent} />
                <StatsGrid summary={summary} />
            </div>
        </div>
    );
}

function StatPill({
    label,
    value,
    color,
}: {
    label: string;
    value: number;
    color: string;
}) {
    return (
        <div className="flex items-center gap-2">
            <div className={`w-3 h-3 rounded-full ${color}`} />
            <span className="text-muted">{label}:</span>
            <span className="text-foreground font-semibold">{value}</span>
        </div>
    );
}
