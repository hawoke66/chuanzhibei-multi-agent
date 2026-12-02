'use client';

import type { AgentId, AgentStatus } from '../copy';
import { AGENT_IDS } from '../copy';
import { StarDot } from './ui';

const VIEW_W = 900;
const VIEW_H = 560;

// 北斗的四边斗身与三节斗柄。几何位置不随运行状态变化。
const NODES = [
  { id: 'dispatcher', star: '天枢', x: 606, y: 112, label: 'left' },
  { id: 'research', star: '天璇', x: 776, y: 92, label: 'right' },
  { id: 'writer', star: '天玑', x: 806, y: 252, label: 'bottom' },
  { id: 'coder', star: '天权', x: 616, y: 258, label: 'bottom' },
  { id: 'summarizer', star: '玉衡', x: 462, y: 306, label: 'bottom' },
  { id: 'qc', star: '开阳', x: 308, y: 372, label: 'bottom' },
  { id: 'reviser', star: '摇光', x: 152, y: 440, label: 'bottom' },
] as const;

const LABEL_CLASSES = {
  left: 'absolute right-full top-1/2 mr-3 -translate-y-1/2 text-right',
  right: 'absolute left-full top-1/2 ml-3 -translate-y-1/2 text-left',
  bottom: 'absolute left-1/2 top-full mt-1 -translate-x-1/2 text-center',
};

const EDGES = [[0, 1], [1, 2], [2, 3], [3, 0], [3, 4], [4, 5], [5, 6]] as const;

function edgePath(from: { x: number; y: number }, to: { x: number; y: number }) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const gapScale = 30 / Math.hypot(dx, dy);
  return `M ${from.x + dx * gapScale} ${from.y + dy * gapScale} L ${to.x - dx * gapScale} ${to.y - dy * gapScale}`;
}

export default function AgentDag({
  t,
  agentLabel,
  statusLabel,
  agentStatus,
}: {
  t: (key: string) => string;
  agentLabel: (id: AgentId) => string;
  statusLabel: (status: AgentStatus) => string;
  agentStatus: Record<AgentId, { status: AgentStatus; detail: string }>;
}) {
  const reached = (id: AgentId) => {
    const status = agentStatus[id].status;
    return status === 'running' || status === 'done';
  };

  return (
    <div className="flex flex-col">
      <ol className="order-2 mt-2 grid grid-cols-2 gap-2 sm:hidden">
        {AGENT_IDS.map((id) => {
          const { status } = agentStatus[id];
          return (
            <li key={id} className="agent-state-tile flex min-w-0 items-center gap-2" data-node={id} data-status={status}>
              <StarDot state={status} size={11} />
              <div className="caption-5 min-w-0 text-ink-2">
                <span className="block leading-tight">{agentLabel(id)}</span>
                <span className="agent-status-label block leading-tight">{statusLabel(status)}</span>
              </div>
            </li>
          );
        })}
      </ol>

      <div className="agent-map relative mx-auto mt-1 aspect-[900/560] w-full max-w-[770px]">
        <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} className="absolute inset-0 h-full w-full" aria-hidden="true">
          <defs>
            <radialGradient id="agent-node-glow">
              <stop offset="0" stopColor="#ad9aff" stopOpacity=".29" />
              <stop offset="1" stopColor="#ad9aff" stopOpacity="0" />
            </radialGradient>
          </defs>
          {EDGES.map(([fromIndex, toIndex]) => {
            const from = NODES[fromIndex];
            const to = NODES[toIndex];
            const path = edgePath(from, to);
            const active = reached(from.id) && reached(to.id);
            const live = active && (agentStatus[from.id].status === 'running' || agentStatus[to.id].status === 'running');
            return (
              <g key={`${from.id}-${to.id}`}>
                <path d={path} className="agent-link" data-reached={active} />
                {live && <path d={path} className="agent-link-live" />}
              </g>
            );
          })}
          {NODES.map(({ id, x, y }) => {
            const { status } = agentStatus[id];
            return (
              <g key={id} className="agent-marker" data-agent-marker={id} data-status={status} transform={`translate(${x}, ${y})`}>
                {reached(id) && <circle r="36" fill="url(#agent-node-glow)" />}
                <path d="M0 -24 20.8 -12 20.8 12 0 24 -20.8 12 -20.8 -12Z" className="agent-node-outline" />
                <path d="M0 -13Q1.8 -1.8 13 0 1.8 1.8 0 13 -1.8 1.8 -13 0 -1.8 -1.8 0 -13Z" className="agent-node-core" />
                {status === 'running' && <circle r="27" className="agent-node-pulse" />}
              </g>
            );
          })}
        </svg>

        {NODES.map(({ id, x, y, star, label }) => {
          const { status } = agentStatus[id];
          return (
            <div
              key={id}
              className="absolute hidden size-11 -translate-x-1/2 -translate-y-1/2 sm:block"
              style={{ left: `${(x / VIEW_W) * 100}%`, top: `${(y / VIEW_H) * 100}%` }}
              data-node={id}
              data-status={status}
            >
              <div className={LABEL_CLASSES[label]}>
                <p className="caption-5 whitespace-nowrap font-mono text-ink-3">{star}</p>
                <p className="title-4 whitespace-nowrap text-ink">{agentLabel(id)}</p>
                <p className="agent-status-label caption-5 whitespace-nowrap">
                  {status === 'inactive' ? t('expertInactive') : statusLabel(status)}
                </p>
              </div>
            </div>
          );
        })}
      </div>
      <p className="caption-5 mt-1 hidden text-center text-ink-3 sm:block">{t('expertFlowCaption')}</p>
    </div>
  );
}
